"""Hamilton STAR용 PyLabRobot 스크립트를 기록 전용 백엔드로 돌리고, Flex 판과 같은 배양 상태 모델로 재생한다.
- 진짜: PyLabRobot이 받아들인 동작 순서(팁 집기·흡인·분주, 두 채널 동시)와 덱 위 좌표
- 추정: 시간. Flex 판과 같은 식(이동 1.2 s + 거리/350 mm/s, 부피/유속 + 0.4 s, 팁 집기 3.5 s, 되돌리기 3 s)을 써서 채널 수 차이만 드러나게 했다. STAR의 실제 속도가 아니다.
- 화면의 덱 배치는 도식이다(실제 STAR는 레일에 캐리어를 꽂는 방식).
"""
import asyncio, contextlib, io, json, math, pathlib, sys
from pylabrobot.liquid_handling.backends import LiquidHandlerChatterboxBackend
sys.path.insert(0, str(pathlib.Path(__file__).parent / "hamilton"))
import media_change_star as proto

HERE = pathlib.Path(__file__).parent
THR = dict(dry_warn=60, dry_bad=180, out_warn=15 * 60, out_bad=30 * 60)
SLOT = {"plate1": "D1", "plate2": "D2", "plate3": "C1", "plate4": "C2", "media": "B2", "waste": "B3", "tips": "D3"}
COLX, ROWY = {"1": 0, "2": 164, "3": 328}, {"D": 0, "C": 107, "B": 214, "A": 321}


class Recorder(LiquidHandlerChatterboxBackend):
    def __init__(self):
        super().__init__(num_channels=8); self.log = []
    def note(self, text):
        self.log.append(("phase", text))
    async def pick_up_tips(self, ops, use_channels, **kw):
        self.log.append(("pick", [o.resource for o in ops])); await super().pick_up_tips(ops, use_channels, **kw)
    async def drop_tips(self, ops, use_channels, **kw):
        self.log.append(("return", [o.resource for o in ops])); await super().drop_tips(ops, use_channels, **kw)
    async def aspirate(self, ops, use_channels, **kw):
        self.log.append(("asp", [(o.resource, o.volume, o.flow_rate) for o in ops])); await super().aspirate(ops, use_channels, **kw)
    async def dispense(self, ops, use_channels, **kw):
        self.log.append(("disp", [(o.resource, o.volume, o.flow_rate) for o in ops])); await super().dispense(ops, use_channels, **kw)


def run(sc):
    be = Recorder()
    with contextlib.redirect_stdout(io.StringIO()):
        asyncio.run(proto.run(be, n_plates=sc["n_plates"], order=sc["order"]))
    lab, pos_cache = {}, {}

    def lw_of(res):                                    # well·팁 자리 → (labware 이름, well 이름, 도식 좌표)
        parent = res.parent
        nm, wn = parent.name, parent.get_child_identifier(res) if hasattr(parent, "get_child_identifier") else res.name.split("_")[-1]
        if nm not in lab:
            slot = SLOT[nm]; ox, oy = COLX[slot[1]], ROWY[slot[0]]
            ws = []
            for c in parent.children:
                cn = parent.get_child_identifier(c); ctr = c.get_location_wrt(parent) ; sx, sy = c.get_size_x(), c.get_size_y()
                x, y = ox + ctr.x + sx / 2, oy + ctr.y + sy / 2
                tip = "tip" in nm
                ws.append(dict(n=cn, x=round(x, 1), y=round(y, 1), d=None if nm in ("media", "waste") else round(min(sx, sy), 1), l=round(sx, 1), w=round(sy, 1)))
                pos_cache[(nm, cn)] = (x, y)
            lab[nm] = dict(name="tips D3" if nm == "tips" else nm, load="tiprack" if nm == "tips" else nm, slot=slot, wells=ws)
        return nm, wn, pos_cache[(nm, wn)]

    wells, stock = {}, {"media": sc.get("media_stock_ml", 120) * 1000.0, "waste": 0.0}
    def W(nm, wn):
        return wells.setdefault((nm, wn), dict(vol=2000.0, media=2000.0, dry_since=None, dry_max=0.0))
    t, pos, events, issues, seen, phase, tips_used, tip = 0.0, (350.0, 350.0), [], [], set(), "", 0, None
    parked = {}

    def issue(level, code, text, key=None):
        if (code, key) in seen: return
        seen.add((code, key)); issues.append(dict(t=round(t, 1), level=level, code=code, text=text))
    def move(p):
        nonlocal t, pos
        t += 1.2 + math.hypot(p[0] - pos[0], p[1] - pos[1]) / 350.0; pos = p
    def tipd():
        return None if tip is None else dict(v=round(tip["vol"]), c=tip["main"], dirty=bool(tip["contact"]))
    def ev(kind, text, nm=None, wn=None, xy=None, extra=None):
        e = dict(t=round(t, 2), k=kind, x=round((xy or pos)[0], 1), y=round((xy or pos)[1], 1), text=text, ph=phase, tip=tipd())
        if nm:
            e["lw"], e["w"] = ("tips D3" if nm == "tips" else nm), wn
            if (nm, wn) in wells:
                s = wells[(nm, wn)]; e["s"] = dict(v=round(s["vol"]), m=round(s["media"]), d=0, tr=0, att=True, sus=0)
            if nm in stock: e["stock"] = round(stock[nm])
        if extra: e.update(extra)
        events.append(e)
    def dry(s, key):
        if s["vol"] < 50:
            if s["dry_since"] is None: s["dry_since"] = t
        elif s["dry_since"] is not None:
            dur = t - s["dry_since"]; s["dry_max"] = max(s["dry_max"], dur); s["dry_since"] = None
            if dur > THR["dry_bad"]: issue("bad", "dry", f"{key[0]} {key[1]}: 세포가 액체 없이 {dur:.0f}초 있었음 (가정 기준 {THR['dry_bad']}초 초과)", key)
            elif dur > THR["dry_warn"]: issue("warn", "dry", f"{key[0]} {key[1]}: 세포가 액체 없이 {dur:.0f}초 있었음 (가정 기준 {THR['dry_warn']}초 초과)", key)

    for kind, data in be.log:
        if kind == "phase":
            phase = data; ev("phase", phase); continue
        if kind in ("pick", "return"):
            locs = [lw_of(r) for r in data]; mid = (sum(l[2][0] for l in locs) / len(locs), sum(l[2][1] for l in locs) / len(locs))
            move(mid); t += 3.5 if kind == "pick" else 3.0
            key = tuple((l[0], l[1]) for l in locs)
            if kind == "pick":
                if key in parked: tip = parked.pop(key)
                else: tip = dict(vol=0.0, main="", contact=set(), home=key); tips_used += len(locs)
            for nm, wn, _ in locs:
                ev(kind, ("팁 2개 집기 " if kind == "pick" else "팁 2개 제자리에 ") + wn, nm, wn, mid)
            if kind == "return":
                parked[tip["home"]] = tip; tip = None
            continue
        locs = [lw_of(r) for r, _, _ in data]; vol = data[0][1]; flow = data[0][2] or 250.0
        mid = (sum(l[2][0] for l in locs) / len(locs), sum(l[2][1] for l in locs) / len(locs))
        move(mid); t += vol / flow + 0.4                               # 두 채널이 동시에 움직이므로 시간은 한 번만 든다
        for nm, wn, _ in locs:
            if nm in stock:
                if kind == "asp":
                    if stock[nm] < vol: issue("bad", "stock", f"{nm} 부족: {vol:.0f} µL를 뽑아야 하는데 {stock[nm]:.0f} µL 남음", nm)
                    stock[nm] -= min(vol, stock[nm]); tip["main"] = "media"
                else:
                    stock[nm] += vol
            else:
                s = W(nm, wn); key = (nm, wn)
                if kind == "asp":
                    other = {p for p, _ in tip["contact"]} - {nm}
                    if other: issue("bad", "xplate", f"{nm} {wn}: {', '.join(sorted(other))}에 들어갔던 팁이 들어옴 (plate 간 교차 오염)", key)
                    tip["contact"].add(key); s["vol"] = max(0.0, s["vol"] - vol); s["media"] = max(0.0, s["media"] - vol); tip["main"] = "waste"
                    dry(s, key)
                else:
                    s["vol"] += vol; s["media"] += vol; dry(s, key)
            ev(kind, f"{nm} {wn} {'에서' if kind == 'asp' else '에'} {vol:.0f} µL × 2채널", nm, wn, mid)
        if tip: tip["vol"] = vol if kind == "asp" else 0.0
    for key, s in wells.items():
        if s["dry_since"] is not None:
            s["dry_max"] = max(s["dry_max"], t - s["dry_since"]); issue("bad", "dry", f"{key[0]} {key[1]}: 끝날 때까지 배지가 다시 들어가지 않음", key)
    if t > THR["out_bad"]: issue("bad", "out", f"plate가 인큐베이터 밖에 {t / 60:.0f}분 있음 (가정 기준 30분 초과)")
    elif t > THR["out_warn"]: issue("warn", "out", f"plate가 인큐베이터 밖에 {t / 60:.0f}분 있음 (가정 기준 15분 초과)")
    issue("info", "model", "시간은 Flex 판과 같은 식으로 추정해 채널 수 차이만 본 것. STAR의 실제 속도가 아님. 덱 배치는 도식")
    summary = dict(dur=math.ceil(t), tips=tips_used, media_left=round(stock["media"]), bad=sum(i["level"] == "bad" for i in issues), warn=sum(i["level"] == "warn" for i in issues),
                   dry_max=round(max(s["dry_max"] for s in wells.values())), tryple=[], seeds=[])
    for i in issues: i["t"] = min(i["t"], math.floor(t))
    code = (HERE / "hamilton/media_change_star.py").read_text(encoding="utf-8")
    return dict(id=sc["id"], title=sc["title"], params=dict(mode="media_change", media_stock_ml=sc.get("media_stock_ml", 120), n_plates=sc["n_plates"]), labware=list(lab.values()), events=events, issues=issues, summary=summary, failed=False, code=code)


SCENARIOS = [
    dict(id="star_mc1", title="Hamilton STAR 2채널 · 배지 교체 · plate 1개 · 한 열씩", n_plates=1, order="column"),
    dict(id="star_mc4", title="Hamilton STAR 2채널 · 배지 교체 · plate 4개 · 한 열씩", n_plates=4, order="column"),
    dict(id="star_mc4_batch", title="Hamilton STAR 2채널 · 배지 교체 · plate 4개 · 전부 빼고 나서 넣기", n_plates=4, order="batch"),
]

if __name__ == "__main__":
    p = HERE / "out/scenarios.json"; d = json.loads(p.read_text(encoding="utf-8"))
    d["scenarios"] = [s for s in d["scenarios"] if not s["id"].startswith("star_")]
    flex = {s["id"]: s["summary"] for s in d["scenarios"]}
    for sc in SCENARIOS:
        r = run(sc); d["scenarios"].append(r); m = r["summary"]
        print(f"{r['id']:15s} {m['dur'] / 60:5.1f}분 팁 {m['tips']:2d} 최대건조 {m['dry_max']:3d}s bad{m['bad']} warn{m['warn']} 이벤트 {len(r['events'])}")
    for a, b in (("mc1", "star_mc1"), ("mc4_well", "star_mc4"), ("mc4_batch", "star_mc4_batch")):
        s = next(x["summary"] for x in d["scenarios"] if x["id"] == b)
        print(f"  {a}: Flex {flex[a]['dur'] / 60:.1f}분 건조 {flex[a]['dry_max']}s → STAR {s['dur'] / 60:.1f}분 건조 {s['dry_max']}s")
    p.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
