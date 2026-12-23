"""생산 규모 비교 + 교반식 바이오리액터(현탁 응집체 배양) 공정 제어·모의.

진짜와 가정의 구분
- 진짜(출처 있음): 용기 면적, 배지 포도당 농도(DMEM/F12 기반 17.5 mM), 문헌에 보고된 현탁 배양 밀도 범위.
- 가정: 아래 BASE의 반응 속도 상수 전부와 경보 기준. 실제 공정 데이터로 맞춰야 한다.
- 모델 구조는 포도당·젖산·pH·용존산소·응집체 크기가 증식을 제한한다는 일반적인 Monod형 가정을 따른다.
"""
import json, math, pathlib

HERE = pathlib.Path(__file__).parent

# 사람 iPSC 배양 기준 (인큐베이터 표준 조건)
ENV = dict(temp=37.0, co2=5.0, ph_set=7.2, do_set=40.0, ambient=22.0)

# ---------------------------------------------------------------- 1. 규모 비교
MEDIA_PER_CM2 = 0.2          # mL/cm² (6-well 2 mL, T175 35 mL와 같은 비율)
YIELD_2D = 8.0e6 / 55.0      # cells/cm² — 가정(배양 경험값): 100 mm dish(55 cm²)에서 D7에 8.0e6
VESSELS_2D = [
    dict(id="w6", name="6-well plate", area=9.5 * 6, opens=6, robot="피펫 로봇 (Flex, Hamilton 등)"),
    dict(id="t175", name="T175 flask", area=175.0, opens=1, robot="flask를 집고 뚜껑을 여는 로봇 팔 장비"),
    dict(id="cs10", name="10단 적층 용기", area=636.0 * 10, opens=1, robot="펌프·튜브 연결 (닫힌 계)"),
    dict(id="hs36", name="36단 적층 용기", area=500.0 * 36, opens=1, robot="펌프·튜브 연결 (닫힌 계)"),
]
SUSPENSION = [
    dict(id="stbr_lo", name="교반식 바이오리액터 · 보수적 밀도", dens=2.0e6),
    dict(id="stbr_hi", name="교반식 바이오리액터 · 관류 고밀도", dens=3.5e7),
]
TARGETS = [1e8, 1e9, 1e10, 1e11]


def scale_table():
    rows = []
    for tgt in TARGETS:
        for v in VESSELS_2D:
            n = math.ceil(tgt / (v["area"] * YIELD_2D))
            rows.append(dict(target=tgt, id=v["id"], name=v["name"], kind="2D", units=n, opens=n * v["opens"],
                             media_l=round(n * v["area"] * MEDIA_PER_CM2 / 1000, 2), robot=v["robot"]))
        for s in SUSPENSION:
            vol = tgt / s["dens"] / 1000
            rows.append(dict(target=tgt, id=s["id"], name=s["name"], kind="3D", units=1, opens=0,
                             media_l=round(vol, 2), robot="공정 제어 소프트웨어 (센서·펌프)"))
    return rows


# ---------------------------------------------------------------- 2. 판단 규칙 (측정값이 들어오는 자리)
RULES = dict(viab_min=90.0, detach_min=0.90, detach_extend_min=1, detach_max_extra=3, agg_warn=350.0, agg_bad=450.0)


def detach_decision(fraction, extra_done=0):
    """TrypLE 후 현미경 이미지에서 잰 박리율(0~1)로 다음 행동을 정한다. 박리율은 이미지 분석이 넣어 준다."""
    if fraction >= RULES["detach_min"]:
        return dict(action="proceed", why=f"박리율 {fraction:.0%} ≥ 기준 {RULES['detach_min']:.0%}")
    if extra_done < RULES["detach_max_extra"]:
        return dict(action="extend", minutes=RULES["detach_extend_min"], why=f"박리율 {fraction:.0%} < 기준. {RULES['detach_extend_min']}분 연장 후 재촬영")
    return dict(action="hold", why=f"연장 {extra_done}회 후에도 박리율 {fraction:.0%}. 사람 확인 필요")


def seeding_plan(total_cells, viability_pct, target_density, area_cm2, n_vessels, susp_ml):
    """cell counting 결과(총 세포 수, 생존율)로 파종 부피를 계산한다. 생존율이 기준 미만이면 진행을 멈춘다."""
    if viability_pct < RULES["viab_min"]:
        return dict(action="hold", why=f"생존율 {viability_pct:.1f}% < 기준 {RULES['viab_min']:.0f}%. 사람 확인 필요")
    viable = total_cells * viability_pct / 100
    need = target_density * area_cm2 * n_vessels
    if viable < need:
        n_ok = int(viable // (target_density * area_cm2))
        return dict(action="reduce", vessels=n_ok, why=f"생존 세포 {viable:.2e}개로는 {n_vessels}개 중 {n_ok}개만 파종 가능")
    return dict(action="seed", per_vessel_ml=round(target_density * area_cm2 / (viable / susp_ml), 3), why=f"생존 세포 {viable:.2e}개, 필요 {need:.2e}개")


# ---------------------------------------------------------------- 3. 바이오리액터 공정
BASE = dict(
    vol_ml=1000.0, seed=5.0e5, seed_viab=100.0, target=1.0e7, hours=168, G0=17.5,
    mumax=0.040, Kg=1.0, Kl=25.0, qg=0.14, ylac=1.7, kd0=0.0012,          # 가정: 속도 상수
    ph0=7.4, ph_per_lac=0.035, base_cap=0.25,                             # 가정: 젖산 1 mM당 pH 하강, 염기 보정 한계
    o2_cap=1.6e7, rpm=80.0, rpm_lo=70.0, rpm_hi=110.0, kfuse=0.06, kshear=0.02, auto_rpm=True,
    cells_per_agg0=50.0, d_cell=15.0, tau_temp_h=3.0,
    mode="perfusion", perf_max=3.0, perf_step=0.25, g_low=8.0, l_high=10.0, exchange_frac=0.7,
    sample_every=24, faults=[],
)
ALARM = dict(temp_warn=0.5, temp_bad=2.0, ph_warn=6.9, ph_bad=6.7, do_warn=20.0, do_bad=5.0, g_warn=3.0, g_bad=0.5)


def simulate(sc):
    p = {**BASE, **sc.get("p", {})}
    dt = 0.1
    X, Xd, G, L, T, rpm, perf = p["seed"], p["seed"] * (100 - p["seed_viab"]) / p["seed_viab"], p["G0"], 0.0, ENV["temp"], p["rpm"], 0.0
    nagg = p["seed"] / p["cells_per_agg0"]
    media_ml = p["vol_ml"]
    series, samples, issues, seen = [], [], [], set()
    harvest = None

    def issue(t, level, code, text, how):
        if (code, level) in seen:
            return
        seen.add((code, level))
        issues.append(dict(t=round(t, 1), level=level, code=code, text=text, how=how))

    def fault(kind, t):
        return any(f["kind"] == kind and f["from"] <= t < f["to"] for f in p["faults"])

    for i in range(int(p["hours"] / dt) + 1):
        t = i * dt
        # --- 온도: 설정 37 °C. 히터가 꺼지면 실온으로 식는다
        tgt = ENV["ambient"] if fault("heater", t) else ENV["temp"]
        T += (tgt - T) * dt / p["tau_temp_h"]
        # --- 응집체 크기
        n_per = max(1.0, (X + Xd) / nagg)
        d = p["d_cell"] * (n_per / 0.7) ** (1 / 3)
        if rpm < p["rpm_lo"]:
            nagg -= p["kfuse"] * (p["rpm_lo"] - rpm) / p["rpm_lo"] * nagg * dt
        # --- pH: 젖산이 쌓이면 내려가고, 제어기가 CO2를 줄이고 염기를 넣어 한계까지 보정
        ph_raw = p["ph0"] - p["ph_per_lac"] * L
        pH = ph_raw if ph_raw >= ENV["ph_set"] else min(ENV["ph_set"], ph_raw + p["base_cap"])
        # --- 용존산소: 세포가 늘면 수요가 늘고, 공급 한계는 교반 속도에 비례
        f = X / (p["o2_cap"] * rpm / 80.0)
        DO = max(ENV["do_set"], 100 * (1 - f)) if f <= 1 else max(0.0, ENV["do_set"] * (2 - f))
        # --- 증식과 사멸
        fG, fL = G / (p["Kg"] + G), p["Kl"] / (p["Kl"] + L)
        fpH = min(1.0, max(0.0, (pH - 6.6) / 0.4))
        fT = math.exp(-((T - ENV["temp"]) / 4.0) ** 2)
        fO = DO / (5.0 + DO)
        fd = 1.0 if d < 300 else max(0.0, 1 - (d - 300) / 300)
        mu = p["mumax"] * fG * fL * fpH * fT * fO * fd
        kd = p["kd0"]
        if rpm > p["rpm_hi"]:
            kd += p["kshear"] * (rpm - p["rpm_hi"]) / p["rpm_hi"]
        if G < 0.5:
            kd += 0.02
        if pH < 6.8:
            kd += 0.01 * (6.8 - pH) / 0.2
        if d > 400:
            kd += 0.004 * (d - 400) / 100
        X, Xd = X + (mu - kd) * X * dt, Xd + kd * X * dt
        # --- 대사와 배지 공급
        use = p["qg"] * fG * X * 1e-6 * dt
        G, L = max(0.0, G - use), L + p["ylac"] * use
        pump_ok = not fault("pump", t)
        if p["mode"] == "perfusion" and t >= 24:
            if abs(t - round(t)) < 1e-6:                         # 1시간마다 관류 속도 조정 (모델 추정 포도당·젖산 기준)
                if G < p["g_low"] or L > p["l_high"]:
                    perf = min(p["perf_max"], perf + p["perf_step"])
                elif G > 12 and L < 6:
                    perf = max(0.0, perf - p["perf_step"])
            D = (perf if pump_ok else 0.0) / 24.0
            G, L = G + D * (p["G0"] - G) * dt, L - D * L * dt
            media_ml += D * p["vol_ml"] * dt
        elif p["mode"] == "exchange" and t >= 24 and abs(t / 24 - round(t / 24)) < 1e-6:
            fr = p["exchange_frac"]
            G, L = G * (1 - fr) + p["G0"] * fr, L * (1 - fr)
            media_ml += fr * p["vol_ml"]
        viab = 100 * X / (X + Xd) if X + Xd else 100.0
        # --- 온라인 센서 경보 (즉시 알 수 있는 것)
        dT = abs(T - ENV["temp"])
        if dT > ALARM["temp_bad"]:
            issue(t, "bad", "temp", f"온도 {T:.1f} °C (기준 37 ± {ALARM['temp_bad']} °C 이탈)", "온라인 센서")
        elif dT > ALARM["temp_warn"]:
            issue(t, "warn", "temp", f"온도 {T:.1f} °C (기준 37 ± {ALARM['temp_warn']} °C 이탈)", "온라인 센서")
        if pH < ALARM["ph_bad"]:
            issue(t, "bad", "ph", f"pH {pH:.2f} (경보 기준 {ALARM['ph_bad']} 미만). 젖산 축적", "온라인 센서")
        elif pH < ALARM["ph_warn"]:
            issue(t, "warn", "ph", f"pH {pH:.2f} (주의 기준 {ALARM['ph_warn']} 미만)", "온라인 센서")
        if DO < ALARM["do_bad"]:
            issue(t, "bad", "do", f"용존산소 {DO:.0f}% (경보 기준 {ALARM['do_bad']:.0f}% 미만)", "온라인 센서")
        elif DO < ALARM["do_warn"]:
            issue(t, "warn", "do", f"용존산소 {DO:.0f}% (주의 기준 {ALARM['do_warn']:.0f}% 미만)", "온라인 센서")
        # --- 시료 채취 (하루 1회): 세포 수·생존율·응집체 크기·포도당은 시료를 떠야 알 수 있다
        if t >= 24 and abs(t / p["sample_every"] - round(t / p["sample_every"])) < 1e-6:
            s = dict(t=round(t), X=round(X), viab=round(viab, 1), d=round(d), G=round(G, 1), L=round(L, 1), act=[])
            if viab < RULES["viab_min"]:
                issue(t, "bad", "viab", f"생존율 {viab:.1f}% (기준 {RULES['viab_min']:.0f}% 미만)", "시료 계수")
                s["act"].append("생존율 기준 미달: 보류, 사람 확인")
            if G < ALARM["g_bad"]:
                issue(t, "bad", "glc", f"포도당 {G:.1f} mM. 고갈", "시료 분석")
            elif G < ALARM["g_warn"]:
                issue(t, "warn", "glc", f"포도당 {G:.1f} mM (주의 기준 {ALARM['g_warn']} mM 미만)", "시료 분석")
            if d > RULES["agg_bad"]:
                issue(t, "bad", "agg", f"응집체 지름 {d:.0f} µm (경보 기준 {RULES['agg_bad']:.0f} µm 초과). 중심부 괴사 위험", "시료 이미지")
            elif d > RULES["agg_warn"]:
                issue(t, "warn", "agg", f"응집체 지름 {d:.0f} µm (주의 기준 {RULES['agg_warn']:.0f} µm 초과)", "시료 이미지")
            if d > RULES["agg_warn"] and p["auto_rpm"] and rpm < p["rpm_hi"]:
                rpm = min(p["rpm_hi"], rpm + 10)
                s["act"].append(f"응집체가 커서 교반 {rpm:.0f} rpm으로 올림")
            if X >= p["target"] and viab >= RULES["viab_min"]:
                s["act"].append("목표 밀도 도달: 수확")
                harvest = t
            samples.append(s)
        if i % 10 == 0:
            series.append(dict(t=round(t), X=round(X), viab=round(viab, 1), G=round(G, 2), L=round(L, 2), pH=round(pH, 2),
                               DO=round(DO, 1), T=round(T, 2), d=round(d), perf=round(perf if pump_ok else 0.0, 2), rpm=round(rpm)))
        if harvest is not None:
            break
    end = series[-1]
    if harvest is None:
        if end["X"] >= p["target"]:
            issues.append(dict(t=end["t"], level="warn", code="target", text=f"밀도는 목표 {p['target']:.1e} cells/mL를 넘었지만 생존율이 기준 미달이라 수확하지 못함", how="시료 계수"))
        else:
            issues.append(dict(t=end["t"], level="warn", code="target", text=f"{p['hours'] // 24}일 안에 목표 밀도 {p['target']:.1e} cells/mL에 도달하지 못함 (도달 {end['X']:.1e})", how="시료 계수"))
    summary = dict(hours=end["t"], X=end["X"], total=round(end["X"] * p["vol_ml"]), viab=end["viab"], media_l=round(media_ml / 1000, 2),
                   harvest=harvest is not None, d=end["d"], bad=sum(i["level"] == "bad" for i in issues), warn=sum(i["level"] == "warn" for i in issues),
                   fold=round(end["X"] / p["seed"], 1))
    return dict(id=sc["id"], title=sc["title"], note=sc.get("note", ""), faults=p["faults"], series=series, samples=samples,
                issues=sorted(issues, key=lambda i: i["t"]), summary=summary, vol_ml=p["vol_ml"], target=p["target"])


SCENARIOS = [
    dict(id="br_ok", title="관류 + 자동 교반 조정", note="포도당·젖산 추정값에 맞춰 관류 속도를 올리고, 응집체가 커지면 교반을 올린다."),
    dict(id="br_exchange", title="관류 없이 하루 1회 70% 교체", p=dict(mode="exchange"), note="plate에서 하던 방식 그대로 옮긴 경우."),
    dict(id="br_pump", title="관류 펌프가 4일차에 24시간 멈춤", p=dict(faults=[dict(kind="pump", **{"from": 96, "to": 120})]), note="펌프 유량 센서가 없다고 가정. 무엇으로 먼저 알게 되는지 본다."),
    dict(id="br_slow", title="교반이 너무 느림 (40 rpm 고정)", p=dict(rpm=40.0, auto_rpm=False), note="응집체가 서로 붙어 커진다."),
    dict(id="br_fast", title="교반이 너무 빠름 (140 rpm 고정)", p=dict(rpm=140.0, auto_rpm=False), note="전단력으로 세포가 죽는다."),
    dict(id="br_heater", title="히터가 3일차에 4시간 꺼짐", p=dict(faults=[dict(kind="heater", **{"from": 72, "to": 76})]), note="온도는 온라인 센서라 바로 잡힌다."),
]

# ---------------------------------------------------------------- 4. 생산 1회 전체: 작은 리액터 → 계대 → 큰 리액터 → 수확
PASS = dict(diss_min=10, diss_tau=4.0, diss_extend=2, diss_max_extra=3, diss_min_frac=RULES["detach_min"],   # 해리율 기준은 박리율과 같은 90%를 적용 (가정)
            viab_loss_per_min=0.3, diss_recovery=0.90, wash_recovery=0.85, min_fill=0.4,
            settle_min=15, wash_min=10, neutral_min=5, count_min=10, transfer_min=15, conc_min=45)
GOAL = 1.0e10                                                                    # 1회 생산 목표 (생존 세포 수)


def inoculation_plan(viable, density, vessel_ml):
    """계수 결과로 다음 리액터 접종을 정한다: 전량 / 부피 축소 / 보류."""
    need = density * vessel_ml
    if viable >= need:
        return dict(action="seed", vol_ml=vessel_ml, why=f"생존 세포 {viable:.2e}개 ≥ 필요 {need:.2e}개. {vessel_ml:.0f} mL 전량 접종")
    vol = viable / density
    if vol >= PASS["min_fill"] * vessel_ml:
        return dict(action="reduce", vol_ml=round(vol), why=f"생존 세포 {viable:.2e}개 < 필요 {need:.2e}개. 접종 밀도를 지키려고 {vol:.0f} mL로 줄임")
    return dict(action="hold", vol_ml=0, why=f"생존 세포 {viable:.2e}개로는 최소 운전 부피({PASS['min_fill'] * vessel_ml:.0f} mL)도 못 채움. 사람 확인 필요")


def dissociate(run, k):
    """응집체를 리액터 안에서 낱개 세포로 푼다. 해리율은 시료 이미지로, 세포 수와 생존율은 cell counting으로 잰다고 가정."""
    m, steps, extra = run["summary"], [], 0
    steps.append(dict(name="관류 정지, 응집체 가라앉히기", min=k["settle_min"], level="ok"))
    steps.append(dict(name="배지 제거 후 DPBS 세척", min=k["wash_min"], level="ok"))
    t_enz = k["diss_min"]
    while True:
        frac = 1 - math.exp(-t_enz / k["diss_tau"])
        d = detach_decision(frac, extra)
        if d["action"] == "extend":
            steps.append(dict(name=f"해리 효소 {t_enz}분 후 시료 촬영", min=k["diss_min"] if extra == 0 else k["diss_extend"], level="warn", detail=f"해리율 {frac:.0%} < 기준 {k['diss_min_frac']:.0%}. {k['diss_extend']}분 연장"))
            extra += 1; t_enz += k["diss_extend"]
            continue
        steps.append(dict(name=f"해리 효소 {t_enz}분 후 시료 촬영", min=k["diss_min"] if extra == 0 else k["diss_extend"], level="ok" if d["action"] == "proceed" else "bad", detail=d["why"].replace("박리율", "해리율")))
        break
    ok = d["action"] == "proceed"
    viab = m["viab"] - k["viab_loss_per_min"] * t_enz
    total = m["X"] / (m["viab"] / 100) * run["vol_ml"] * k["diss_recovery"] * (frac if ok else 1)
    steps.append(dict(name="배지로 중화·희석", min=k["neutral_min"], level="ok"))
    cnt_ok = viab >= RULES["viab_min"]
    steps.append(dict(name="시료 cell counting", min=k["count_min"], level="ok" if cnt_ok else "bad",
                      detail=f"총 {total:.2e}개, 생존율 {viab:.1f}% ({'기준 ' + str(int(RULES['viab_min'])) + '% 이상' if cnt_ok else '기준 ' + str(int(RULES['viab_min'])) + '% 미만: 보류, 사람 확인'})"))
    return dict(steps=steps, ok=ok and cnt_ok, viab=round(viab, 1), total=total, viable=total * viab / 100, enz_min=t_enz)


def campaign(c):
    k = {**PASS, **c.get("k", {})}
    out = dict(id=c["id"], title=c["title"], note=c.get("note", ""), stages=[], blocks=[], goal=GOAL)
    s1 = simulate(dict(id=c["id"] + "_s1", title=f"1단계 리액터 {c.get('v1', 100):.0f} mL", p=dict(vol_ml=c.get("v1", 100.0), **c.get("p1", {}))))
    out["stages"].append(s1)
    out["blocks"].append(dict(kind="stage", title=s1["title"], run=0, level="ok" if s1["summary"]["harvest"] else "bad",
                              detail=f"{s1['summary']['hours'] / 24:.0f}일, {s1['summary']['X'] / 1e6:.1f}백만 cells/mL, 생존율 {s1['summary']['viab']}%" + ("" if s1["summary"]["harvest"] else ". 목표 밀도·생존율 미달")))
    hours, final, stop = s1["summary"]["hours"], 0.0, None
    if not s1["summary"]["harvest"]:
        stop = "1단계가 수확 조건을 채우지 못해 다음 단계로 넘기지 않음"
    else:
        d1 = dissociate(s1, k)
        out["blocks"].append(dict(kind="steps", title="계대: 응집체를 풀어 큰 리액터로", steps=d1["steps"]))
        hours += sum(x["min"] for x in d1["steps"]) / 60
        if not d1["ok"]:
            stop = "계대 중 기준 미달로 보류"
        else:
            plan = inoculation_plan(d1["viable"], BASE["seed"], c.get("v2", 1000.0))
            out["blocks"][-1]["steps"].append(dict(name="접종 계획", min=k["transfer_min"], level={"seed": "ok", "reduce": "warn", "hold": "bad"}[plan["action"]], detail=plan["why"]))
            hours += k["transfer_min"] / 60
            if plan["action"] == "hold":
                stop = "접종할 세포가 부족해 보류"
            else:
                s2 = simulate(dict(id=c["id"] + "_s2", title=f"2단계 리액터 {plan['vol_ml']:.0f} mL", p=dict(vol_ml=float(plan["vol_ml"]), seed_viab=d1["viab"], **c.get("p2", {}))))
                out["stages"].append(s2)
                out["blocks"].append(dict(kind="stage", title=s2["title"], run=1, level="ok" if s2["summary"]["harvest"] else "bad",
                                          detail=f"{s2['summary']['hours'] / 24:.0f}일, {s2['summary']['X'] / 1e6:.1f}백만 cells/mL, 생존율 {s2['summary']['viab']}%" + ("" if s2["summary"]["harvest"] else ". 목표 밀도·생존율 미달")))
                hours += s2["summary"]["hours"]
                if not s2["summary"]["harvest"]:
                    stop = "2단계가 수확 조건을 채우지 못함"
                else:
                    d2 = dissociate(s2, {**k, "diss_recovery": PASS["diss_recovery"]})   # 계대 손실 가정은 수확에 넘기지 않음
                    hours += sum(x["min"] for x in d2["steps"]) / 60
                    if d2["ok"]:
                        final = d2["viable"] * k["wash_recovery"]
                        d2["steps"].append(dict(name="농축·세척", min=k["conc_min"], level="ok", detail=f"회수율 {k['wash_recovery']:.0%} 가정 → 생존 세포 {final:.2e}개"))
                        hours += k["conc_min"] / 60
                    else:
                        stop = "수확 중 기준 미달로 보류"
                    out["blocks"].append(dict(kind="steps", title="수확", steps=d2["steps"]))
    met = final >= GOAL
    out["summary"] = dict(days=round(hours / 24, 1), final=final, met=met, stop=stop,
                          media_l=round(sum(s["summary"]["media_l"] for s in out["stages"]), 1),
                          verdict="목표 달성" if met else (stop or f"수확은 했지만 목표의 {final / GOAL:.0%}"))
    return out


CAMPAIGNS = [
    dict(id="c_base", title="100 mL → 1 L, 고장 없음", note="리액터 안의 세포 수만 보고 1 L로 잡은 경우."),
    dict(id="c_sized", title="100 mL → 1.4 L, 손실을 감안한 크기", v2=1400.0, v1=140.0, note="해리·세척에서 잃는 양을 미리 더해 크기를 정한 경우."),
    dict(id="c_slowdiss", title="응집체가 잘 안 풀림", v2=1400.0, v1=140.0, k=dict(diss_tau=5.5), note="같은 효소 시간에 해리율이 낮게 나오는 lot."),
    dict(id="c_pump", title="1단계에서 관류 펌프 24시간 정지", v2=1400.0, v1=140.0, p1=dict(faults=[dict(kind="pump", **{"from": 72, "to": 96})]), note="앞 단계의 문제가 뒤로 어떻게 이어지는지 본다."),
    dict(id="c_loss", title="계대에서 세포를 많이 잃음 (회수율 40%)", v2=1400.0, v1=140.0, k=dict(diss_recovery=0.40), note="접종할 세포가 모자랄 때의 판단."),
]

if __name__ == "__main__":
    runs = [simulate(s) for s in SCENARIOS]
    for r in runs:
        m = r["summary"]
        print(f"{r['id']:12s} {m['hours']:4d}h X={m['X']:.2e} x{m['fold']:5.1f} viab={m['viab']:5.1f} d={m['d']:4d} media={m['media_l']:.2f}L harvest={m['harvest']} bad={m['bad']} warn={m['warn']}")
        for i in r["issues"]:
            print("    ", i["t"], i["level"], i["text"], "/", i["how"])
    # 판단 규칙 자체 점검
    assert detach_decision(0.95)["action"] == "proceed" and detach_decision(0.7)["action"] == "extend" and detach_decision(0.7, 3)["action"] == "hold"
    assert seeding_plan(1e7, 88, 2e4, 57, 4, 10)["action"] == "hold"
    assert seeding_plan(1e7, 95, 2e4, 57, 4, 10)["action"] == "seed" and seeding_plan(2e6, 95, 2e4, 57, 4, 10)["action"] == "reduce"
    camps = [campaign(c) for c in CAMPAIGNS]
    for c in camps:
        m = c["summary"]
        print(f"{c['id']:11s} {m['days']:5.1f}일 최종 {m['final']:.2e} 배지 {m['media_l']}L → {m['verdict']}")
        for b in c["blocks"]:
            if b["kind"] == "steps":
                for st in b["steps"]:
                    if st.get("detail"):
                        print("      ", st["level"], st["name"], "|", st["detail"])
    assert inoculation_plan(6e8, 5e5, 1000)["action"] == "seed" and inoculation_plan(3e8, 5e5, 1000)["action"] == "reduce" and inoculation_plan(1e8, 5e5, 1000)["action"] == "hold"
    out = dict(campaigns=camps, goal=GOAL, passk=PASS, env=ENV, rules=RULES, alarm=ALARM, base={k: v for k, v in BASE.items() if k != "faults"}, yield_2d=round(YIELD_2D), media_per_cm2=MEDIA_PER_CM2,
               scale=scale_table(), runs=runs)
    (HERE / "out/production.json").write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    print("bytes", (HERE / "out/production.json").stat().st_size)
