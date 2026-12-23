"""여러 날 일정 — plate 배양을 며칠 동안 돌릴 때 날마다 무엇을 하고, 로봇 시간·소모품·사람 손이 얼마나 드는지 계산한다.

- 작업 시간과 팁 수: 앞에서 만든 시뮬레이션 결과(scenarios.json, qpcr.json)에서 읽는다.
- 증식: 파종 밀도 20,000 cells/cm²(가정)와 D7 수율 가정(8.0e6 / 100 mm dish, 배양 경험값)을 잇는 지수 증식. 배가 시간은 여기서 나온다.
- 가정: 매일 배지 교체, 계대 기준 밀도, 주말 근무 없음, 콜로니 QC 보류 비율(공개 데이터 교차검증 269장 중 77장).
- Flex는 인큐베이터와 연결돼 있지 않다. 그래서 로봇 작업마다 사람이 plate를 덱에 올리고 내려야 한다.
"""
import json, math, pathlib

HERE = pathlib.Path(__file__).parent
SC = {s["id"]: s for s in json.loads((HERE / "out/scenarios.json").read_text(encoding="utf-8"))["scenarios"]}
QP = {r["id"]: r for r in json.loads((HERE / "out/qpcr.json").read_text(encoding="utf-8"))["runs"]}
MC_MIN_PER_PLATE = SC["mc4_well"]["summary"]["dur"] / 60 / 4          # 배지 교체, well 하나씩 (문제 없던 순서)
MC_TIPS_PER_RUN = lambda n: 1 + n                                      # 시약 팁 1 + plate마다 폐액 팁 1
PS_MIN = SC["ps_meas"]["summary"]["dur"] / 60                          # 계대 1장 (측정 판단·시료 채취 포함, 3 well 기준)
PS_TIPS = SC["ps_meas"]["summary"]["tips"]
QPCR_MIN, QPCR_TIPS = QP["q_ok"]["summary"]["dur"] / 60, QP["q_ok"]["summary"]["tips"]
SEED, D7 = 2.0e4, 8.0e6 / 55.0
TD = 7 * math.log(2) / math.log(D7 / SEED)                             # 배가 시간(일)
PASS_AT = 1.0e5                                                        # 계대 기준 밀도 cells/cm² (가정)
PASS_DAY = math.ceil(TD * math.log2(PASS_AT / SEED))
DECK_PLATES, QC_HOLD = 4, 77 / 269
WD = "월화수목금토일"


def plan(sc):
    days, lines = sc.get("days", 14), sc["lines"]
    out = []
    for d in range(days):
        wd = (sc["start_wd"] + d) % 7
        weekend = wd >= 5
        tasks, robot, media, tips, human, flags = [], 0.0, 0.0, 0, [], []
        feed_plates = 0
        for ln in lines:
            age = d - ln["offset"]
            if age < 0:
                continue
            cyc = age % PASS_DAY
            n = ln["plates"]
            if cyc == 0 and age > 0:                               # 계대하는 날
                tasks.append(f"{ln['name']}: 콜로니 QC 촬영 → 계대 {n}장 → 분석 시료 채취")
                robot += PS_MIN * n; tips += PS_TIPS * n; media += n * (6 * 2.0 + 3 * 1.5)
                human.append(f"{ln['name']} 계대: plate·시약 올리기, 박리율 확인, cell counting")
                human.append(f"{ln['name']} QC 보류 well 확인 (6 well 중 평균 {6 * QC_HOLD:.1f}개 예상)")
                flags.append(("warn", f"{ln['name']} 계대는 plate당 {PS_MIN:.0f}분 동안 인큐베이터 밖"))
                if sc.get("qpcr"):
                    ln.setdefault("qpcr_days", []).append(d + 2)
            elif not (weekend and sc.get("skip_weekend_feed")) and age > 0:
                feed_plates += n
            elif age == 0:
                tasks.append(f"{ln['name']}: 시작 (파종된 plate {n}장)")
            if d in ln.get("qpcr_days", []):
                tasks.append(f"{ln['name']}: qPCR plate 구성 (RNA 추출·cDNA 합성은 사람이 먼저)")
                robot += QPCR_MIN; tips += QPCR_TIPS
                human.append(f"{ln['name']} RNA 추출·cDNA 합성, qPCR 장비 돌리기")
        if feed_plates:
            runs = math.ceil(feed_plates / DECK_PLATES)
            tasks.append(f"배지 교체 {feed_plates}장 (덱에 {DECK_PLATES}장씩 {runs}회)")
            robot += MC_MIN_PER_PLATE * feed_plates; tips += sum(MC_TIPS_PER_RUN(min(DECK_PLATES, feed_plates - i * DECK_PLATES)) for i in range(runs))
            media += feed_plates * 6 * 2.0
            human.append(f"배지 교체: plate를 인큐베이터에서 꺼내 덱에 올리고 다시 넣기 {runs}회")
        if weekend and human:
            flags.append(("bad", f"{WD[wd]}요일에 사람 손이 {len(human)}건 필요"))
        if robot > 8 * 60:
            flags.append(("bad", f"로봇 작업 {robot / 60:.1f}시간. 하루 근무 시간(8시간)을 넘김"))
        out.append(dict(day=d, wd=WD[wd], weekend=weekend, tasks=tasks, robot_min=round(robot), media_ml=round(media), tips=tips, human=human, flags=flags))
    tot = dict(robot_h=round(sum(x["robot_min"] for x in out) / 60, 1), media_l=round(sum(x["media_ml"] for x in out) / 1000, 2), tips=sum(x["tips"] for x in out),
               human=sum(len(x["human"]) for x in out), human_days=sum(1 for x in out if x["human"]), weekend_human=sum(1 for x in out if x["weekend"] and x["human"]),
               bad=sum(1 for x in out for f in x["flags"] if f[0] == "bad"), peak_min=max(x["robot_min"] for x in out))
    return dict(id=sc["id"], title=sc["title"], note=sc.get("note", ""), days=out, total=tot)


def best_start(base):
    """주말에 사람 손이 가장 적게 드는 시작 요일을 고른다."""
    res = [(plan({**base, "start_wd": w, "lines": [dict(l) for l in base["lines"]]})["total"], w) for w in range(7)]
    return min(res, key=lambda r: (r[0]["weekend_human"], r[0]["bad"], r[1]))[1]


L1 = [dict(name="라인 A", plates=4, offset=0)]
L3 = [dict(name="라인 A", plates=4, offset=0), dict(name="라인 B", plates=4, offset=2), dict(name="라인 C", plates=4, offset=4)]
SCENARIOS = [
    dict(id="s_mon", title="1개 라인 · plate 4장 · 월요일 시작", lines=L1, start_wd=0, qpcr=True),
    dict(id="s_free", title="1개 라인 · 주말 배지 교체 생략", lines=L1, start_wd=0, qpcr=True, skip_weekend_feed=True, note="주말에 배지를 갈지 않아도 되는 배지를 쓴다고 가정한 경우. 배지가 그걸 견디는지는 확인이 필요."),
    dict(id="s_3", title="3개 라인 · plate 12장 · 이틀 간격", lines=L3, start_wd=0, qpcr=True),
]

if __name__ == "__main__":
    runs = []
    for s in SCENARIOS:
        s = {**s, "lines": [dict(l) for l in s["lines"]]}
        if s["id"] == "s_free":
            s["start_wd"] = best_start(s); s["title"] += f" · {WD[s['start_wd']]}요일 시작(자동 선택)"
        r = plan(s); runs.append(r); t = r["total"]
        print(f"{r['id']:7s} 로봇 {t['robot_h']}h 최대 {t['peak_min']}분/일 배지 {t['media_l']}L 팁 {t['tips']} 사람 {t['human']}건/{t['human_days']}일 주말 {t['weekend_human']}일 bad {t['bad']}")
    print(f"배가 시간 {TD:.2f}일, 계대 주기 {PASS_DAY}일, 배지 교체 {MC_MIN_PER_PLATE:.1f}분/장, 계대 {PS_MIN:.1f}분/장, qPCR {QPCR_MIN:.1f}분")
    meta = dict(td=round(TD, 2), pass_day=PASS_DAY, pass_at=PASS_AT, seed=SEED, mc_min=round(MC_MIN_PER_PLATE, 1), ps_min=round(PS_MIN, 1), qpcr_min=round(QPCR_MIN, 1), qc_hold=round(QC_HOLD, 2), deck=DECK_PLATES)
    (HERE / "out/schedule.json").write_text(json.dumps(dict(meta=meta, runs=runs), ensure_ascii=False), encoding="utf-8")
