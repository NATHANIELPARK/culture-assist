"""iPSC 6-well 배양 자동화 — Opentrons Flex 프로토콜 공통부.

이 파일의 run()은 실제 Flex에서 돌릴 수 있는 Python Protocol API 코드입니다.
PARAMS만 바꿔 media change와 계대 시나리오를 만듭니다 (build.py가 PARAMS를 채워 파일을 생성).
주석 '@...' 은 시뮬레이터가 단계 이름으로 읽는 표시입니다.
"""
from opentrons import protocol_api

requirements = {"robotType": "Flex", "apiLevel": "2.20"}
PARAMS = {}  # build.py가 채움

SRC_SLOTS = ["D1", "D2", "C1", "C2"]          # 유지 중인 plate
WELLS = ["A1", "A2", "A3", "B1", "B2", "B3"]


def run(p: protocol_api.ProtocolContext):
    P = PARAMS
    plates = [p.load_labware("corning_6_wellplate_16.8ml_flat", SRC_SLOTS[i], label=f"plate{i + 1}") for i in range(P["n_plates"])]
    new_plate = p.load_labware("corning_6_wellplate_16.8ml_flat", "B1", label="new_plate") if P["mode"] == "passage" else None
    media = p.load_labware("nest_1_reservoir_290ml", "B2", label="media")["A1"]
    waste = p.load_labware("nest_1_reservoir_290ml", "B3", label="waste")["A1"]
    sample_rack = p.load_labware("opentrons_24_tuberack_nest_1.5ml_snapcap", "A1", label="samples") if P.get("sample_ul") else None   # 분석 시료(qPCR용) 튜브
    small = p.load_labware("nest_12_reservoir_15ml", "A2", label="reagents")
    dpbs, tryple = small["A1"], small["A12"]
    racks = [p.load_labware("opentrons_flex_96_tiprack_1000ul", s) for s in ("D3", "C3")]
    p.load_trash_bin("A3")
    pip = p.load_instrument("flex_1channel_1000", "left", tip_racks=racks)

    SLOW = P.get("asp_rate_cells", 0.25)       # 세포 위에서 빨아들일 때 속도 배율 (716 µL/s 기준)
    GENTLE = P.get("disp_rate_cells", 0.3)     # 세포 위로 넣을 때 속도 배율

    # 팁 두 개를 번갈아 쓰기: clean(시약 전용, well 안에 안 들어감) / dirty(폐액 전용)
    park = {"clean": racks[1]["A1"], "dirty": racks[1]["A2"]}
    held = {"now": None}

    def use(kind):                             # 지금 든 팁을 제자리에 돌려놓고 다른 팁을 듦
        if held["now"] == kind:
            return
        if held["now"]:
            pip.return_tip()
        pip.pick_up_tip(park[kind])
        held["now"] = kind

    def done():
        if held["now"]:
            pip.return_tip()
            held["now"] = None

    def remove(well, vol):                     # well의 액체를 폐액통으로
        left = vol
        while left > 0:
            v = min(1000, left)
            pip.aspirate(v, well.bottom(1.0), rate=SLOW)
            pip.dispense(v, waste.top(-2))
            left -= v

    def add(src, well, vol):                   # 시약을 well 벽 쪽 위에서 천천히 (팁이 액체에 닿지 않음)
        left = vol
        while left > 0:
            v = min(1000, left)
            pip.aspirate(v, src.bottom(2.0))
            pip.dispense(v, well.top(-3), rate=GENTLE)
            left -= v

    # ---------------- media change ----------------
    if P["mode"] == "media_change":
        vol = P["media_ul"]
        if P["order"] == "batch":              # 전부 빼고 나서 전부 넣기
            for i, pl in enumerate(plates):
                p.comment(f"@phase|배지 제거|plate{i + 1}")
                pip.pick_up_tip()
                for w in WELLS:
                    remove(pl[w], vol)
                pip.drop_tip()
            p.comment("@phase|새 배지 분주|all")
            pip.pick_up_tip()
            for pl in plates:
                for w in WELLS:
                    add(media, pl[w], vol)
            pip.drop_tip()
        elif P["order"] == "well":             # well 하나씩: 빼고 바로 넣기 (팁 두 개 번갈아)
            for i, pl in enumerate(plates):
                p.comment(f"@phase|well마다 제거 후 바로 분주|plate{i + 1}")
                done()
                park["dirty"] = racks[1].wells()[i + 1]   # plate마다 폐액 팁을 새로 (plate 간 교차 오염 방지)
                for w in WELLS:
                    use("dirty")
                    remove(pl[w], vol)
                    use("clean")
                    add(media, pl[w], vol)
            done()
        else:                                  # plate 하나씩: 빼고 바로 넣기
            for i, pl in enumerate(plates):
                p.comment(f"@phase|배지 제거|plate{i + 1}")
                pip.pick_up_tip()
                for w in WELLS:
                    remove(pl[w], vol)
                pip.drop_tip()
                p.comment(f"@phase|새 배지 분주|plate{i + 1}")
                pip.pick_up_tip()
                for w in WELLS:
                    add(media, pl[w], vol)
                pip.drop_tip()

    # ---------------- 계대 (TrypLE, 원심분리 없이 희석) ----------------
    if P["mode"] == "passage":
        src = plates[0]
        wells = P.get("wells") or WELLS[: P["n_wells"]]   # 콜로니 QC를 통과한 well만 (없으면 앞에서부터 n_wells개)
        p.comment("@phase|새 plate에 배지 미리 분주|new_plate")
        pip.pick_up_tip()
        for w in WELLS:
            add(media, new_plate[w], P["seed_media_ul"])
        pip.drop_tip()

        def wash_and_tryple(w):
            if P["tips"] == "shared":          # 팁 하나로 제거와 시약 흡인을 모두 함 (나쁜 예)
                pip.pick_up_tip()
                p.comment(f"@phase|배지 제거|{w}")
                remove(src[w], P["media_ul"])
                for k in range(2):
                    p.comment(f"@phase|DPBS 세척 {k + 1}/2|{w}")
                    pip.aspirate(P["dpbs_ul"], dpbs.bottom(2.0))
                    pip.dispense(P["dpbs_ul"], src[w].top(-3), rate=GENTLE)
                    pip.aspirate(P["dpbs_ul"], src[w].bottom(1.0), rate=SLOW)
                    pip.dispense(P["dpbs_ul"], waste.top(-2))
                pip.drop_tip()
                p.comment(f"@phase|TrypLE 넣기|{w}")
                pip.pick_up_tip()
                pip.aspirate(P["tryple_ul"], tryple.bottom(2.0))
                pip.dispense(P["tryple_ul"], src[w].top(-3), rate=GENTLE)
                pip.drop_tip()
                return
            p.comment(f"@phase|배지 제거|{w}")
            use("dirty")
            remove(src[w], P["media_ul"])
            for k in range(2):
                p.comment(f"@phase|DPBS 세척 {k + 1}/2|{w}")
                use("clean")
                add(dpbs, src[w], P["dpbs_ul"])
                use("dirty")
                remove(src[w], P["dpbs_ul"])
            p.comment(f"@phase|TrypLE 넣기|{w}")
            use("clean")
            add(tryple, src[w], P["tryple_ul"])
            done()

        def wait_tryple(w):
            """TrypLE 반응을 기다린다. 박리 확인이 설정돼 있으면 목표 시각에 맞춰 촬영하고, 판정에 따라 연장한다.
            실제 Flex에서는 측정값을 실행 중에 넣을 수 없어 '촬영 전까지 / 촬영 후' 두 번의 실행으로 나뉜다. 여기서는 판정 결과를 PARAMS로 받아 이어서 돈다."""
            d = P.get("detach", {}).get(w)
            if not d:
                p.delay(minutes=P["tryple_min"], msg="@wait|TrypLE 반응")
                return True
            p.delay(minutes=P["tryple_min"] - P["img_min"], msg="@wait|TrypLE 반응")
            for k in range(d["checks"]):
                p.delay(minutes=P["img_min"], msg=f"@wait|박리 확인 촬영 {k + 1}회차")
                if k < d["checks"] - 1:
                    p.delay(minutes=d["extend_min"], msg="@wait|TrypLE 연장")
            return d["action"] == "proceed"

        def harvest_and_seed(w, dest, ok=True):
            p.comment(f"@phase|배지로 중화|{w}")
            pip.pick_up_tip()
            add(media, src[w], P["neutral_ul"])
            seed_ul = P.get("seed_ul_by_well", {}).get(w, P["seed_ul"])
            if not ok:                         # 박리 기준 미달로 보류: TrypLE에 두지 않도록 중화까지만 하고 사람에게 넘김
                p.comment(f"@phase|보류: 중화만 하고 멈춤|{w}")
                pip.drop_tip()
                return
            p.comment(f"@phase|풀어 주기 (pipetting)|{w}")
            for _ in range(P["mix_n"]):
                pip.aspirate(800, src[w].bottom(1.0), rate=0.5)
                pip.dispense(800, src[w].bottom(3.0), rate=0.5)
            if P.get("count_min"):
                p.delay(minutes=P["count_min"], msg="@wait|cell counting (세포 수·생존율)")
            if seed_ul <= 0:                   # 생존율 기준 미달로 보류: 파종하지 않음
                p.comment(f"@phase|보류: 파종하지 않음|{w}")
                pip.drop_tip()
                return
            p.comment(f"@phase|새 plate에 파종|{w}")
            pip.aspirate(seed_ul, src[w].bottom(1.5), rate=0.5)
            pip.dispense(seed_ul, new_plate[dest].top(-3), rate=GENTLE)
            if sample_rack:                    # 남은 현탁액에서 분석 시료를 튜브로 (이후 RNA 추출·cDNA 합성은 덱 밖)
                p.comment(f"@phase|분석 시료 채취|{w} → 튜브 {dest}")
                pip.aspirate(P["sample_ul"], src[w].bottom(1.5), rate=0.5)
                pip.dispense(P["sample_ul"], sample_rack[dest].top(-3), rate=GENTLE)
            pip.drop_tip()

        if P["order"] == "batch":              # 모든 well에 TrypLE → 기다림 → 하나씩 수확
            for w in wells:
                wash_and_tryple(w)
            p.delay(minutes=P["tryple_min"], msg="@wait|TrypLE 반응")
            for i, w in enumerate(wells):
                harvest_and_seed(w, WELLS[i])
        else:                                  # well 하나씩 끝까지
            for i, w in enumerate(wells):
                wash_and_tryple(w)
                ok = wait_tryple(w)
                harvest_and_seed(w, WELLS[i], ok)
    p.comment("@phase|끝|all")
