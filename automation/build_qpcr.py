"""qPCR plate 구성 프로토콜을 Opentrons 시뮬레이터로 돌리고, 실행 기록에서 well별 내용물과 팁 접촉을 추적해 문제를 찾는다.
- 진짜: 팁 순서, 부피, 위치 (opentrons.simulate 실행 기록)
- 추정: 시간 (이동 1.2 s + 거리/350 mm/s, 흡인·분주 부피/35 µL/s + 0.6 s, 팁 집기 3.5 s, 버리기 2.5 s)
- 가정: 튜브 바닥에 남아 못 쓰는 양 10 µL, plate를 열어 둘 수 있는 시간 30분
- 교차 오염은 '닿았는가'로만 판정한다. 실제로 얼마나 옮겨 가는지는 모의하지 않는다.
"""
import json, math, io, contextlib, pathlib, re
import opentrons.simulate as sim
from build import well_of

HERE = pathlib.Path(__file__).parent
SRC = (HERE / "protocols/qpcr_setup.py").read_text(encoding="utf-8")
FLOW, DEAD_UL, OPEN_WARN_S = 35.0, 10.0, 30 * 60
BASE = dict(targets=["GAPDH", "PAX6", "NESTIN", "SOX1", "OTX2"], samples=["NC", "iPSC", "NPC"], reps=3, mm_ul=18, tpl_ul=2,
            tpl_tips="fresh", tpl_order="ntc_first", overage=0.10, tpl_stock_ul=60)
SCENARIOS = [
    dict(id="q_ok", title="well마다 새 팁, 음성 대조 먼저"),
    dict(id="q_per_sample", title="시료마다 팁 하나로 모든 타깃에", tpl_tips="per_sample"),
    dict(id="q_one_tip", title="팁 하나로 전부, 음성 대조를 마지막에", tpl_tips="one", tpl_order="ntc_last"),
    dict(id="q_short", title="master mix를 여유분 없이 준비", overage=0.0),
]


def run(sc):
    P = {**BASE, **sc}
    n_wells = len(P["samples"]) * P["reps"]
    P["mm_stock_ul"] = round(P["mm_ul"] * n_wells * (1 + P["overage"]) + (DEAD_UL if P["overage"] else 0), 1)
    src = SRC.replace("PARAMS = {}  # build_qpcr.py가 채움", "PARAMS = " + repr({k: v for k, v in P.items() if k not in ("id", "title")}))
    path = HERE / "out" / f"{sc['id']}.py"; path.write_text(src, encoding="utf-8")
    with contextlib.redirect_stderr(io.StringIO()):
        runlog, _ = sim.simulate(open(path), file_name=path.name)
    rows = "ABCDEFGH"
    want = {}                                            # plate well → (타깃, 시료)
    assert len(P["targets"]) <= 8 and len(P["samples"]) * P["reps"] <= 12, "96-well 한 장을 넘음: 시료를 나눠 plate를 추가해야 함"
    for ti, tg in enumerate(P["targets"]):
        for si, s in enumerate(P["samples"]):
            for r in range(P["reps"]):
                want[f"{rows[ti]}{si * P['reps'] + r + 1}"] = (tg, s)
    stock = {}
    for i, tg in enumerate(P["targets"]):
        stock[("master_mix", f"{'ABCD'[i % 4]}{i // 4 + 1}")] = dict(vol=P["mm_stock_ul"], comp={"mm:" + tg}, label="master mix " + tg)
    for i, s in enumerate(P["samples"]):
        stock[("templates", f"{'ABCD'[i % 4]}{i // 4 + 1}")] = dict(vol=float(P["tpl_stock_ul"]), comp={"tpl:" + s}, label=("물 (음성 대조)" if s == "NC" else "cDNA " + s))
    wells = {w: dict(vol=0.0, comp=set(), foreign=set()) for w in want}
    t, pos, tip, tips, events, issues, seen, phase, first_disp = 0.0, (350.0, 350.0), None, 0, [], [], set(), "", None

    def issue(level, code, text, key):
        if (code, key) in seen:
            return
        seen.add((code, key)); issues.append(dict(t=round(t, 1), level=level, code=code, text=text))

    def name(c):
        k, v = c.split(":"); return ("프라이머 " if k == "mm" else "주형 ") + v

    for e in runlog:
        pl = e["payload"]; text = pl.get("text", "")
        if e["level"] != 0:
            continue
        if text.startswith("@phase|"):
            _, a, b = text.split("|"); phase = a + (" · " + b if b != "all" else ""); events.append(dict(t=round(t, 1), k="phase", text=phase)); continue
        if text.startswith("Picking up tip"):
            t += 3.5; tips += 1; tip = dict(vol=0.0, comp=set(), touched=set()); continue
        if text.startswith("Dropping tip"):
            t += 2.5; tip = None; continue
        if not (text.startswith("Aspirating") or text.startswith("Dispensing")):
            continue
        loc = pl["location"]; w = well_of(loc); lab = w.parent.name; wn = w.well_name; vol = float(pl["volume"])
        d = math.hypot(loc.point.x - pos[0], loc.point.y - pos[1]); t += 1.2 + d / 350.0 + vol / FLOW + 0.6; pos = (loc.point.x, loc.point.y)
        if text.startswith("Aspirating"):
            s = stock[(lab, wn)]
            bad = tip["touched"] - s["comp"]
            if bad:
                issue("bad", "stock", f"{s['label']} 원액 오염: {', '.join(sorted(name(c) for c in bad))}에 닿았던 팁이 원액에 들어감. 이후 이 원액을 쓰는 모든 well에 영향", (lab, wn))
                s["comp"] = s["comp"] | bad
            avail = max(0.0, s["vol"] - DEAD_UL)
            got = min(vol, avail)
            if got < vol - 1e-6:
                issue("bad", "short", f"{s['label']} 부족: {vol:.0f} µL를 뽑아야 하는데 쓸 수 있는 양이 {avail:.1f} µL (튜브 바닥에 못 쓰는 {DEAD_UL:.0f} µL 가정)", (lab, wn))
            s["vol"] -= got; tip["vol"] = got; tip["comp"] = set(s["comp"]); tip["touched"] |= s["comp"]
            events.append(dict(t=round(t, 1), k="asp", lab=lab, w=wn, text=f"{s['label']}에서 {vol:.0f} µL"))
        else:
            s = wells[wn]; tg, smp = want[wn]; allowed = {"mm:" + tg, "tpl:" + smp}
            if first_disp is None:
                first_disp = t
            carried = (tip["comp"] | (tip["touched"] if s["vol"] > 0 else set())) - allowed      # 액체가 있는 well에 넣으면 팁이 닿는다
            if carried:
                s["foreign"] |= carried
                kind = "주형" if any(c.startswith("tpl:") for c in carried) else "프라이머"
                issue("bad", "cross", f"{wn} ({tg} · {smp}) 교차 오염: {', '.join(sorted(name(c) for c in carried))}에 닿았던 팁이 들어옴" + (" → 음성 대조가 의미를 잃음" if smp == "NC" and kind == "주형" else ""), wn)
            if s["vol"] > 0:
                tip["touched"] |= s["comp"]
            if tip["vol"] < vol - 1e-6:
                s["short"] = True
            s["vol"] += tip["vol"]; s["comp"] |= tip["comp"]; tip["vol"] = 0.0
            events.append(dict(t=round(t, 1), k="disp", w=wn, v=round(s["vol"], 1), mm=("mm:" + tg) in s["comp"], tpl=("tpl:" + smp) in s["comp"], bad=bool(s["foreign"] or s.get("short")), text=f"{wn}에 {vol:.0f} µL ({tg} · {smp})"))
    full = P["mm_ul"] + P["tpl_ul"]
    for wn, s in wells.items():
        if abs(s["vol"] - full) > 0.05:
            issue("bad", "vol", f"{wn} ({want[wn][0]} · {want[wn][1]}): 최종 부피 {s['vol']:.1f} µL (목표 {full} µL)", ("v", wn))
    open_s = t - (first_disp or 0)
    if open_s > OPEN_WARN_S:
        issue("warn", "open", f"plate가 {open_s / 60:.0f}분 동안 열려 있음 (가정 기준 30분). 20 µL 반응액은 증발에 민감", "open")
    issue("info", "acc", f"주형 {P['tpl_ul']} µL는 50 µL 피펫이 다루는 범위의 아래쪽 끝. 실제 정확도는 기기에서 확인해야 함", "acc")
    layout = [["Well", "Sample Name", "Target Name", "Task"]] + [[wn, smp, tg, "NTC" if smp == "NC" else "UNKNOWN"] for wn, (tg, smp) in want.items()]
    summary = dict(dur=math.ceil(t), tips=tips, wells=len(wells), bad=sum(i["level"] == "bad" for i in issues), warn=sum(i["level"] == "warn" for i in issues),
                   bad_wells=sum(1 for s in wells.values() if s["foreign"] or abs(s["vol"] - full) > 0.05), mm_stock_ul=P["mm_stock_ul"])
    return dict(id=sc["id"], title=sc["title"], targets=P["targets"], samples=P["samples"], reps=P["reps"], events=events, issues=issues, summary=summary, layout=layout, code=src)


if __name__ == "__main__":
    runs = [run(s) for s in SCENARIOS]
    for r in runs:
        m = r["summary"]; print(f"{r['id']:13s} {m['dur'] / 60:5.1f}분 팁 {m['tips']:2d} 문제 well {m['bad_wells']:2d}/{m['wells']} bad{m['bad']} warn{m['warn']} mm {m['mm_stock_ul']}")
        for i in r["issues"][:4]:
            print("    ", i["t"], i["level"], i["text"][:120])
    (HERE / "out/qpcr.json").write_text(json.dumps(dict(runs=runs), ensure_ascii=False), encoding="utf-8")
    print("bytes", (HERE / "out/qpcr.json").stat().st_size)
