# scheduler.py — 한 plate의 배양 일정표(모의 실행 로그) 생성
# 규칙(연구자 기준): 배지 교체는 매일 · seeding 때 ROCK inhibitor(Y-27632) 포함, 24시간 뒤 교체 때 제거
#   · 72시간(D3)까지는 세포 모양으로 좋고 나쁨을 판정하지 않고 부착 밀도만 확인
#   · 계대: 37°C DPBS 세척 2회 → TrypLE Select 처리 → 회수·세포 수 측정 → ROCK inhibitor 포함 배지로 seeding
# 시간·농도·부피처럼 연구자가 정해 주지 않은 값은 넣지 않고 '기관 SOP'로 표시한다. plate 규격은 고정하지 않고 면적으로 받는다.
# 실행: python scheduler.py --start 2026-12-01 --method single --density 1000 --area 56.7
import sys
import argparse
import datetime as dt

import growth as G
from advisor import DEFAULTS, load_settings

AREAS = {"6-well(1 well)": 9.6, "12-well(1 well)": 3.8, "24-well(1 well)": 1.9, "60 mm": 21.0, "100 mm": 56.7, "T25": 25.0, "T75": 75.0}
PASSAGE_STEPS = ["사용한 배지 흡인", "37°C DPBS 세척 1회", "37°C DPBS 세척 2회", "TrypLE Select 처리 (시간·부피: 기관 SOP)",
                 "세포 회수, 세포 수 측정", "ROCK inhibitor(Y-27632) 포함 배지로 seeding"]


def plan(start, method="single", density=1000.0, area=56.7, cfg=None, anchor=None, adjust=None, target=None):
    """한 plate의 일정표.
    adjust=None      : 입력한 밀도와 설정의 주기를 그대로 사용
    adjust="density" : 배양 일수(주기)를 고정하고, 계대일에 target이 되도록 파종 밀도를 바꿈
    adjust="days"    : 파종 밀도를 고정하고, target에 도달하는 날을 계대일로 잡음
    → (일차별 일정 목록, 요약)"""
    cfg = cfg or DEFAULTS
    cyc = int(cfg["cycle_" + method])
    lo, hi = cfg["target_low"], cfg["target_high"]
    target = target or cfg.get("plan_target", 0.75)
    info = {"adjust": adjust, "target": target, "input_density": density, "input_cycle": cyc}
    if adjust == "density":
        dl, dm, dh = G.density_for_day(cyc, target, anchor)
        info["density_range"] = (dl, dh)
        density = dm
    elif adjust == "days":
        days = [G.day_to_reach(target, density, g, anchor) for g in G.G_RANGE]
        info["day_range"] = (min(days), max(days))
        want = max(int(round(days[1])), 3)                     # 중간 성장률 기준으로 반올림. 72시간 이내에는 계대하지 않음
        cap = int(cfg.get("max_days_" + method, cyc))      # 오래 키우면 비특이적 분화로 빠지므로 상한을 둠
        info["wanted_day"], info["capped"] = want, want > cap
        cyc = min(want, cap)
    rows = []
    for d in range(0, cyc + 1):
        date = start + dt.timedelta(days=d)
        if d == 0:
            act, steps = "seeding", [f"세포 {density * area:,.0f}개 ({density:,.0f} cells/cm² × {area:g} cm²)", "ROCK inhibitor(Y-27632) 포함 배지"]
            note = ""
        elif d == cyc:
            act, steps, note = "계대", list(PASSAGE_STEPS), "계대 전 4X 사진 4장 이상 → 면적 비율 점검 → 다음 파종 밀도 결정"
        else:
            act, steps = "배지 교체", ["사용한 배지 흡인", "37°C 배지 첨가"]
            note = "ROCK inhibitor 없는 배지로 교체 (seeding 24시간 후 제거)" if d == 1 else ""
            if d == 1:
                note += " · 4X로 부착 밀도 확인"
            elif d <= 3:
                note = "관찰만: 세포 모양으로 좋고 나쁨을 판정하지 않는 기간(72시간)"
            elif d >= cyc - 2:
                note = "4X 사진으로 면적 비율 확인 → 예측과 다르면 계대일 조정"
        pred = None
        if d >= G.MIN_DAY:
            v = sorted(G.confluency(d, density, g, anchor) for g in G.G_RANGE)
            pred = (v[0], v[2])
            if d < cyc and v[0] >= hi:
                note = (note + " · " if note else "") + "예측상 이미 허용 범위 상한 초과 → 사진으로 확인하고 계대를 당길지 검토"
        rows.append({"day": d, "date": date, "action": act, "steps": steps, "note": note, "pred": pred})
    info.update({"cycle": cyc, "density": density, "window": G.passage_window(density, lo, hi, anchor), "at_cycle": rows[-1]["pred"],
                 "density_for_cycle": G.density_for_day(cyc, target, anchor), "density_for_std": G.density_for_day(info["input_cycle"], target, anchor), "reliable": bool(anchor) or (G.in_range(density, None, cyc) if adjust == "density" else G.in_range(density)),
                 "clump_note": method == "clump"})
    return rows, info


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", required=True, help="seeding 날짜 YYYY-MM-DD")
    ap.add_argument("--method", choices=["single", "clump"], default="single")
    ap.add_argument("--density", type=float, default=1000.0, help="파종 밀도 cells/cm²")
    ap.add_argument("--area", type=float, default=56.7, help="배양 면적 cm² (100 mm plate = 56.7)")
    ap.add_argument("--adjust", choices=["density", "days"], default=None,
                    help="계대일 면적 비율을 목표에 맞추는 방법: density=배양 일수 고정·파종 밀도 조절, days=파종 밀도 고정·배양 일수 조절")
    ap.add_argument("--target", type=float, default=None, help="계대일 목표 면적 비율 (0~1, 기본 0.75)")
    ap.add_argument("--settings", default="settings.json")
    a = ap.parse_args()
    try:
        start = dt.date.fromisoformat(a.start)
    except ValueError:
        sys.exit("--start 는 YYYY-MM-DD 형식")
    cfg = load_settings(a.settings)
    rows, s = plan(start, a.method, a.density, a.area, cfg, adjust=a.adjust, target=a.target)
    for r in rows:
        p = f" | 예측 면적 {r['pred'][0]*100:.0f}~{r['pred'][1]*100:.0f}%" if r["pred"] else ""
        print(f"D{r['day']} {r['date']} [{r['action']}]{p}")
        for st in r["steps"]:
            print("    -", st)
        if r["note"]:
            print("    ※", r["note"])
    print(f"\n계대일 D{s['cycle']} · 파종 밀도 {s['density']:,.0f} cells/cm² · 계대일 예측 면적 비율 {s['at_cycle'][0]*100:.0f}~{s['at_cycle'][1]*100:.0f}% (목표 {s['target']*100:.0f}%)")
    if s["adjust"] == "density":
        print(f"  → 배양 일수 D{s['cycle']} 고정, 파종 밀도를 {s['input_density']:,.0f} → {s['density']:,.0f}로 조절 (성장률 범위에 따라 {s['density_range'][0]:,.0f}~{s['density_range'][1]:,.0f})")
    elif s["adjust"] == "days" and s["capped"]:
        print(f"  → 이 파종 밀도로는 목표에 도달하려면 D{s['wanted_day']}까지 키워야 하는데, 배양 일수 상한(D{s['cycle']})을 넘음 → 비특이적 분화 위험")
        print(f"    D{s['cycle']}에 계대하고, 다음 passage는 D{s['input_cycle']} 기준으로 파종 밀도를 약 {s['density_for_std'][1]:,.0f} cells/cm²로 올릴 것")
    elif s["adjust"] == "days":
        print(f"  → 파종 밀도 고정, 계대일을 D{s['input_cycle']} → D{s['cycle']}로 조절 (성장률 범위에 따라 D{s['day_range'][0]:.1f}~D{s['day_range'][1]:.1f})")
    if not s["reliable"]:
        print(f"⚠ 파종 밀도 {s['density']:,.0f}는 모델을 만든 밀도({G.REF['density']:,.0f})의 0.4~3배 밖 → 예측을 믿기 어려움. D2~D3 사진의 면적 비율로 다시 맞출 것")
    print("※ 예측은 한 파종 밀도의 자료에서 만든 모델. 실제 사진으로 확인하며 조정할 것")


if __name__ == "__main__":
    main()
