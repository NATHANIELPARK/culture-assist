# advisor.py — 계대일 면적 비율 점검 + 다음 파종 밀도 제안
# 구조: 계대 시점은 고정 주기(single cell 7일 / clump 5일). 면적 비율은 '그날 목표(70~80%)에 도달했는가'를 보는 점검 지표.
#       허용 범위(기본 60~80%, settings.json에서 변경)를 벗어나면 경고하고 다음 passage의 파종 밀도를 제안한다.
# 파종 밀도 환산 모델(가정): 콜로니가 바닥에 무작위로 놓이고 서로 독립적으로 자란다면
#       면적 비율 C = 1 − exp(−k·N)   (N: 파종 밀도, k: 세포 하나가 계대일까지 만드는 콜로니 면적 × 부착 효율)
#   → 관측(N₀에서 C₀)으로 k를 구하고 목표 C*에 필요한 N* = N₀ · ln(1−C*) / ln(1−C₀)
#   한계: 밀도가 달라도 콜로니 하나의 성장이 같다는 가정. 고밀도에서 증식이 느려지면 실제로는 더 많이 심어야 한다. 밀도를 바꿔 본 자료로 검증하지 못했다.
# 실행: python advisor.py --images "<계대일 4X 사진 폴더>" --seeded 1000 --method single --day 7
import os
import sys
import glob
import json
import math
import argparse

import numpy as np

DEFAULTS = {
    "target_low": 0.60,        # 계대일 면적 비율 허용 범위 하한 — 이 미만이면 경고
    "target_high": 0.80,       # 허용 범위 상한 — 넘으면 과밀 경고
    "cycle_single": 7,         # single cell culture 계대 주기(일)
    "cycle_clump": 5,          # clump culture 계대 주기(일)
    "min_images": 2,           # 이보다 적으면 판단 보류
    "spread_warn": 0.20,       # 사진 간 최대−최소가 이보다 크면 '고르지 않음' 경고
    "eye_offset": 0.0,         # 측정값에 더하는 보정. 처음 8장에서는 측정이 3~8%p 낮아 0.05를 넣었으나, 검증 12장에서 치우침이 +1.4%p로 나와 0으로 되돌림
    "step_min": 0.5,           # 한 번에 바꾸는 파종 밀도의 하한 배수
    "step_max": 3.0,           # 상한 배수 (환산 모델을 계대일 구간에서 검증하지 못했으므로 큰 변경을 막음. 0이면 제한 없음)
    "density_min": 1.0e4,      # 일반적인 iPSC 파종 밀도 범위(cells/cm²) — 벗어나면 안내만 함. 기관 내규에 맞게 수정
    "density_max": 4.0e4,
    "plan_target": 0.75,       # 일정표를 짤 때 계대일에 맞추려는 면적 비율 (허용 범위 상한 80%에서 여유를 둠)
    "max_days_single": 7,      # 배양 일수 상한 = 계대 주기. 더 오래 키우면 비특이적 분화 위험(연구자 기준: 10일이면 전부 분화)
    "max_days_clump": 5,
}
SETTINGS_FILE = "settings.json"   # 기관마다 기준이 다르므로 여기서 바꿈. 없으면 위 기본값


def load_settings(path=SETTINGS_FILE):
    s = dict(DEFAULTS)
    if os.path.exists(path):
        try:
            user = json.load(open(path, encoding="utf-8"))
        except (OSError, ValueError) as e:
            sys.exit(f"{path} 읽기 실패: {e}")
        bad = [k for k in user if k not in DEFAULTS]
        if bad:
            sys.exit(f"{path}에 모르는 항목: {bad}")
        s.update(user)
    if not 0 < s["target_low"] < s["target_high"] < 1:
        sys.exit("target_low < target_high 이고 둘 다 0~1 사이여야 함")
    return s


def density_for(c_obs, n_obs, c_target):
    """관측 면적 비율·파종 밀도 → 목표 면적 비율에 필요한 파종 밀도 (무작위 배치 모델)"""
    c_obs = min(max(c_obs, 0.01), 0.97)
    return n_obs * math.log(1 - c_target) / math.log(1 - c_obs)


def advise(confs, seeded, method="single", day=None, warns=0, cfg=None):
    """confs: 같은 plate를 같은 날 찍은 사진들의 면적 비율(0~1) 목록 → dict"""
    cfg = cfg or DEFAULTS
    TARGET = (cfg["target_low"], cfg["target_high"])
    MIN_IMAGES, SPREAD_WARN, EYE_OFFSET = cfg["min_images"], cfg["spread_warn"], cfg["eye_offset"]
    STEP_LIMIT = (cfg["step_min"], cfg["step_max"] or float("inf"))
    confs = [c for c in confs if c is not None]
    cyc = cfg["cycle_" + method]
    out = {"n": len(confs), "notes": [], "action": None}
    if len(confs) < MIN_IMAGES:
        out["action"] = "판단 보류"
        out["notes"].append(f"사진이 {len(confs)}장 — 최소 {MIN_IMAGES}장(권장 4장 이상) 필요. 같은 plate에서도 사진마다 12%p 안팎 차이가 남")
        if not confs:
            return out
    m = float(np.mean(confs)) + EYE_OFFSET
    sp = float(max(confs) - min(confs)) if len(confs) > 1 else None
    se = float(np.std(confs, ddof=1) / math.sqrt(len(confs))) if len(confs) > 1 else None
    out.update({"mean": m, "spread": sp, "se": se})
    if sp is not None and sp > SPREAD_WARN:
        out["notes"].append(f"사진 간 차이 {sp*100:.0f}%p — 세포가 고르게 퍼지지 않았거나 촬영 위치가 치우침. 평균의 신뢰도 낮음")
    if warns:
        out["notes"].append(f"{warns}장은 배경이 고르지 않아 측정 오차가 클 수 있음")
    if day is not None and day < cyc:
        out["action"] = out["action"] or f"배지 교체 (계대 예정일 D{cyc}까지 {cyc - day:g}일)"
        if m >= TARGET[1]:
            out["action"] = "연구자 확인: 예정일 전에 목표 상한 도달"
            out["notes"].append(f"D{day:g}에 이미 {m*100:.0f}% — 계대를 당길지 확인. 다음에는 파종 밀도를 낮출 것")
        return out
    lo, hi = TARGET
    status = "허용 범위" if lo <= m <= hi else ("경고: 허용 범위 미달" if m < lo else "경고: 허용 범위 초과(과밀)")
    out["status"] = status
    out["action"] = out["action"] or "계대"
    if seeded:
        mid = density_for(m, seeded, min(max(cfg.get("plan_target", (lo + hi) / 2), lo), hi))   # 일정표와 같은 목표(기본 75%)에 맞춤
        rng = sorted((density_for(m, seeded, lo), density_for(m, seeded, hi)))
        if se:                                             # 측정 불확실성(표준오차 ±1) 반영
            rng = [min(rng[0], density_for(min(m + se, 0.97), seeded, lo)), max(rng[1], density_for(max(m - se, 0.01), seeded, hi))]
        f = mid / seeded
        capped = min(max(f, STEP_LIMIT[0]), STEP_LIMIT[1])
        out.update({"next_density": seeded * capped, "model_density": mid, "model_range": rng, "factor": f})
        if status == "허용 범위":
            out["notes"].append("다음 passage도 같은 파종 밀도 유지")
            out["next_density"] = seeded
        else:
            out["notes"].append(f"모델 계산으로는 {mid:,.0f} cells/cm² (현재의 {f:.1f}배, 범위 {rng[0]:,.0f}~{rng[1]:,.0f})")
            if capped != f:
                out["notes"].append(f"한 번에 {STEP_LIMIT[1]:g}배 넘게 바꾸지 않도록 {seeded*capped:,.0f} cells/cm²로 제한 — 결과를 보고 다시 조정")
            out["notes"].append("이 환산은 '밀도가 달라도 콜로니 성장은 같다'는 가정에 기반함. D3 한 시점에서만 실측과 맞는 것을 확인했고 계대일 구간은 미검증")
        nd = out["next_density"]
        if not cfg["density_min"] <= nd <= cfg["density_max"]:
            out["notes"].append(f"제안 밀도 {nd:,.0f}는 설정된 일반 범위({cfg['density_min']:,.0f}~{cfg['density_max']:,.0f} cells/cm²) 밖 — "
                                f"이 범위로 심으면 {cyc}일보다 일찍 허용 범위에 도달할 수 있으니 계대 주기도 함께 검토")
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--images", required=True)
    ap.add_argument("--seeded", type=float, default=None, help="이번 passage의 파종 밀도 (cells/cm²)")
    ap.add_argument("--method", choices=["single", "clump"], default="single")
    ap.add_argument("--day", type=float, default=None, help="seeding 후 일차. 비우면 계대일로 봄")
    ap.add_argument("--settings", default=SETTINGS_FILE)
    a = ap.parse_args()
    cfg = load_settings(a.settings)
    import confluency as F
    files = sorted(f for f in glob.glob(os.path.join(a.images, "*")) if f.lower().endswith((".tif", ".tiff", ".jpg", ".jpeg", ".png")))
    confs, warns = [], 0
    for f in files:
        try:
            r = F.measure(f)
        except Exception as e:
            print(f"건너뜀 {os.path.basename(f)}: {e}")
            continue
        if r["mag"] != 4:
            continue
        confs.append(r["conf"])
        warns += int(r["warn"])
        print(f"{os.path.basename(f)[:40]:<40} {r['conf']*100:5.1f}%{' ⚠배경' if r['warn'] else ''}")
    o = advise(confs, a.seeded, a.method, a.day, warns, cfg)
    if "mean" in o:
        print(f"\n면적 비율 평균 {o['mean']*100:.0f}% (사진 {o['n']}장" + (f", 사진 간 차이 {o['spread']*100:.0f}%p)" if o["spread"] is not None else ")"))
    print(f"판단: {o['action']}" + (f" — {o['status']}" if o.get("status") else ""))
    if o.get("next_density"):
        print(f"다음 파종 밀도 제안: {o['next_density']:,.0f} cells/cm²")
    for n in o["notes"]:
        print(" -", n)


if __name__ == "__main__":
    main()
