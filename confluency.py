# confluency.py — 4X 위상차 사진의 면적 비율(confluency) 측정
# 앞 프로젝트(colony-qc)의 콜로니 검출을 그대로 쓰되 두 가지를 고침:
#   1) 콜로니로 둘러싸인 큰 빈 공간은 채우지 않는다 (채우면 꽉 찬 사진에서 면적 비율이 실제보다 높게 나옴)
#   2) 사진에 찍힌 스케일 바 길이로 배율을 판별한다 (파일명에 배율이 없는 사진용)
# 실행: python confluency.py --images "<폴더>" [--out confluency.csv]
import os
import sys
import glob
import argparse

import numpy as np

try:
    import torch
    from PIL import Image
    from scipy import ndimage as ndi
    import colony_lowmag as C
    import colony_unet as U
except ImportError as e:
    sys.exit(f"패키지/파일 누락: {e}")

TEX_WIN, TEX_REL = 25, 0.5   # 질감을 평균하는 창(px, 약 43µm)과 콜로니 질감 대비 하한
TEX_BG_TRIG, TEX_BG = 2.5, 2.0   # 예측 영역의 질감 기준(상위 25% 지점)이 배경의 2.5배 미만이면 → 예측의 대부분이 빈 바닥이라는 뜻 → 배경의 2배를 하한으로 추가
                            # 공개 후 사례(2026-12-02): 콜로니가 드문 사진에서 빈 바닥이 예측의 4분의 3을 차지해 기준 자체가 배경 수준(1.55배)으로 내려감 → 바닥이 콜로니로 남음(약 24% → 실제 약 5%)
                            # 그 사진의 실제 콜로니 질감은 배경의 6.5~8배, 잘못 잡힌 바닥은 1.0~1.3배. 기존 사진 195장은 이 비율이 2.93 이상이라 결과가 바뀌지 않음
LEAK_WARN = 0.15            # 모델 예측에서 이만큼(면적 비율) 넘게 깎였으면 '배경이 고르지 않은 사진'으로 경고
PIECE_UM2 = 10000.0      # 이보다 작은 덩어리(지름 약 113µm)는 콜로니로 세지 않음. 부유물 뭉치를 콜로니로 잡은 사례(약 6,000µm²)를 보고 5,000에서 올림
HOLE_UM2 = 5000.0        # 이보다 작은 구멍(지름 약 80µm)만 콜로니 내부로 보고 채움
BAR = {4: (200 / C.FIELD_UM[4], 500 / C.FIELD_UM[4]), 10: (100 / C.FIELD_UM[10],)}   # 배율별 스케일 바 길이 ÷ 사진 가로
_S = {}


def model():
    if "m" not in _S:
        _S["dev"] = "cuda" if torch.cuda.is_available() else "cpu"
        _S["m"] = U.load_model(_S["dev"])
    return _S["m"], _S["dev"]


def bar_fraction(a):
    """사진에 찍힌 스케일 바(순검정/순백 가로 막대)의 길이 ÷ 사진 가로. 못 찾으면 None"""
    H, W = a.shape
    best = None
    for m in (a <= a.min() + 12, a >= a.max() - 12):
        m = ndi.binary_opening(m, structure=np.ones((3, max(20, W // 30)), bool))
        lab, n = ndi.label(m)
        for sl in ndi.find_objects(lab):
            h, w = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start
            if h <= H * 0.02 and w >= 6 * h and sl[0].start > H * 0.5 and (best is None or w > best):
                best = w
    return None if best is None else best / W


def guess_mag(a):
    """스케일 바 길이로 배율 추정 → (배율 또는 None, 측정한 비율)"""
    f = bar_fraction(a)
    if f is None:
        return None, None
    for mag, fr in BAR.items():
        if any(abs(f - x) / x < 0.08 for x in fr):
            return mag, f
    return None, f


def measure(path, mag=None):
    """→ dict(conf: 면적 비율 0~1, raw: 보정 전 모델 예측, warn: 배경 누출 경고, mag, mag_src, n: 덩어리 수)"""
    raw = np.asarray(Image.open(path).convert("L"), dtype=np.float32) if not path.lower().endswith((".tif", ".tiff")) else C.load(path)[0]
    r8 = (raw - raw.min()) / (np.ptp(raw) + 1e-6) * 255
    gm, frac = guess_mag(r8)
    src = "지정" if mag else ("스케일 바" if gm else "없음")
    mag = mag or gm
    is_tif = path.lower().endswith((".tif", ".tiff"))
    if mag is None and not is_tif:
        raise ValueError(f"배율을 알 수 없음 (스케일 바 비율 {frac})")
    m, dev = model()
    g, um = C.load(path, None if (is_tif and C.load(path)[1]) else mag)
    gs = C.to_scale(g, um)
    g8 = np.clip((gs - gs.min()) / (np.ptp(gs) + 1e-6) * 255, 0, 255).astype(np.float32)
    body = U.predict(m, g8, dev) > 0.5                 # 모델의 원래 예측 (구멍을 채우지 않음)
    zone = U.scalebar_zone(g8)
    den = (~zone).sum()
    raw_frac = float((body & ~zone).sum() / den)
    # 배경 누출 보정: 부유물·바닥 무늬가 많은 사진에서 모델이 콜로니 옆 배경까지 콜로니로 잡는다(연구자 눈 추정 40%인 사진을 68%로 측정).
    # 콜로니 안은 세포 경계 때문에 질감이 강하므로, 예측 영역 안에서 주변 질감이 '그 사진의 콜로니 질감(상위 25% 지점)'의 절반 미만인 곳을 뺀다.
    keep = body.copy()
    if body.sum() > 100:
        _, sd = C.segment(gs, return_texture=True)
        sm = ndi.uniform_filter(sd, TEX_WIN)
        ref = float(np.percentile(sm[body], 75))
        thr = TEX_REL * ref
        out = ~body & ~zone
        if out.mean() > 0.05:                                  # 배경이 충분히 보일 때만 배경과 비교
            bg = float(np.median(sm[out]))
            if ref < TEX_BG_TRIG * bg:
                thr = max(thr, TEX_BG * bg)
        keep = body & (sm >= thr)
        keep = ndi.binary_closing(ndi.binary_opening(keep, iterations=4), iterations=3)
    holes = ndi.binary_fill_holes(keep) & ~keep                # 콜로니 안의 작은 구멍만 채움
    lab, n = ndi.label(holes)
    if n:
        keep |= np.isin(lab, np.where(ndi.sum(holes, lab, np.arange(1, n + 1)) * C.UM ** 2 < HOLE_UM2)[0] + 1)
    keep &= ~zone
    lab, n = ndi.label(keep)                                   # 작은 조각(부유물 뭉치 등) 제거
    if n:
        keep &= ~np.isin(lab, np.where(ndi.sum(keep, lab, np.arange(1, n + 1)) * C.UM ** 2 < PIECE_UM2)[0] + 1)
    final = keep & ~zone
    conf = float(final.sum() / den)
    return {"conf": conf, "raw": raw_frac, "leak": raw_frac - conf, "warn": raw_frac - conf > LEAK_WARN, "mag": mag, "mag_src": src,
            "bar_frac": frac, "n": int(ndi.label(final)[1]), "mask": final, "gs": gs}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--images", required=True)
    ap.add_argument("--out", default="confluency.csv")
    ap.add_argument("--list", default=None, help="측정할 파일 경로 목록(한 줄에 하나). 없으면 폴더 전체")
    a = ap.parse_args()
    files = [l.strip() for l in open(a.list, encoding="utf-8")] if a.list else sorted(
        f for f in glob.glob(os.path.join(a.images, "**", "*"), recursive=True) if f.lower().endswith((".tif", ".tiff", ".jpg", ".jpeg", ".png")))
    rows = ["file,mag,mag_src,bar_frac,confluency,raw_model,warn,n_colonies"]
    for f in files:
        rel = os.path.relpath(f, a.images)
        try:
            r = measure(f)
        except Exception as e:
            print(f"건너뜀 {rel}: {e}", flush=True)
            rows.append(f"\"{rel}\",,,,,,")
            continue
        bf = "" if r["bar_frac"] is None else f"{r['bar_frac']:.4f}"
        rows.append(f"\"{rel}\",{r['mag']},{r['mag_src']},{bf},{r['conf']:.4f},{r['raw']:.4f},{int(r['warn'])},{r['n']}")
        print(f"{rel[:60]:<60} {r['mag']}X({r['mag_src']}) 면적 {r['conf']*100:5.1f}% (모델 원값 {r['raw']*100:5.1f}%){' ⚠배경' if r['warn'] else ''} 콜로니 {r['n']}", flush=True)
        open(a.out, "w", encoding="utf-8-sig").write("\n".join(rows))
    print(f"저장: {a.out}")


if __name__ == "__main__":
    main()
