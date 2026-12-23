"""qPCR plate 구성 — Opentrons Flex 프로토콜.

계대 때 떠 둔 분석 시료에서 RNA 추출·cDNA 합성은 이 덱 밖에서 한다(이 프로토콜 범위가 아님).
여기서는 cDNA와 타깃별 master mix(프라이머 포함)를 96-well PCR plate에 나눠 담는다.
배치는 qpcr-assist가 읽는 형식과 같다: 행 = 타깃, 열 = 시료별 3반복.
"""
from opentrons import protocol_api

requirements = {"robotType": "Flex", "apiLevel": "2.20"}
PARAMS = {}  # build_qpcr.py가 채움
ROWS = "ABCDEFGH"


def run(p: protocol_api.ProtocolContext):
    P = PARAMS
    plate = p.load_labware("nest_96_wellplate_100ul_pcr_full_skirt", "C2", label="pcr_plate")
    mm_rack = p.load_labware("opentrons_24_tuberack_nest_1.5ml_snapcap", "C1", label="master_mix")
    tpl_rack = p.load_labware("opentrons_24_tuberack_nest_1.5ml_snapcap", "B2", label="templates")
    racks = [p.load_labware("opentrons_flex_96_tiprack_50ul", s) for s in ("C3", "B3")]
    p.load_trash_bin("A3")
    pip = p.load_instrument("flex_1channel_50", "left", tip_racks=racks)

    targets, samples, n = P["targets"], P["samples"], P["reps"]
    mm = {t: mm_rack.wells()[i] for i, t in enumerate(targets)}
    tpl = {s: tpl_rack.wells()[i] for i, s in enumerate(samples)}
    well = lambda ti, si, r: plate[f"{ROWS[ti]}{si * n + r + 1}"]

    # 1) master mix: 타깃마다 팁 하나. 빈 well 바닥에 넣으므로 팁이 다른 액체에 닿지 않는다
    for ti, t in enumerate(targets):
        p.comment(f"@phase|master mix 분주|{t}")
        pip.pick_up_tip()
        for si in range(len(samples)):
            for r in range(n):
                pip.aspirate(P["mm_ul"], mm[t].bottom(1.0))
                pip.dispense(P["mm_ul"], well(ti, si, r).bottom(1.0))
        pip.drop_tip()

    # 2) 주형(cDNA): 음성 대조(물)를 먼저, 그다음 시료. master mix 안에 넣으므로 팁이 액체에 닿는다
    order = samples if P["tpl_order"] == "ntc_first" else samples[1:] + samples[:1]
    if P["tpl_tips"] == "one":
        pip.pick_up_tip()
    for s in order:
        si = samples.index(s)
        p.comment(f"@phase|주형 넣기|{s}")
        if P["tpl_tips"] == "per_sample":
            pip.pick_up_tip()
        for ti in range(len(targets)):
            for r in range(n):
                if P["tpl_tips"] == "fresh":
                    pip.pick_up_tip()
                pip.aspirate(P["tpl_ul"], tpl[s].bottom(1.0))
                pip.dispense(P["tpl_ul"], well(ti, si, r).bottom(1.0))
                if P["tpl_tips"] == "fresh":
                    pip.drop_tip()
        if P["tpl_tips"] == "per_sample":
            pip.drop_tip()
    if P["tpl_tips"] == "one":
        pip.drop_tip()
    p.comment("@phase|끝: 필름 붙이고 원심 후 장비로|all")
