"""iPSC 6-well 배지 교체 — Hamilton STAR용 (PyLabRobot).

Flex 판(protocols/ipsc_common.py)과 같은 작업을 채널 2개로 한다.
STAR는 채널 간격을 바꿀 수 있어서 6-well의 한 열(A행·B행, 약 39 mm 간격)을 두 채널이 동시에 처리한다 → plate 한 장에 3번 이동.
같은 스크립트가 백엔드만 바꾸면 Tecan EVO에서도 돈다(덱 정의는 따로 필요, 여기서는 실행해 보지 않음).
실제 기기에서는 backend=STARBackend() 로 바꾼다. 여기서는 기록만 하는 백엔드로 돌린다.
"""
from pylabrobot.liquid_handling import LiquidHandler
from pylabrobot.resources import (STARLetDeck, TIP_CAR_480_A00, PLT_CAR_L5AC_A00, hamilton_96_tiprack_1000uL_filter,
                                  CellTreat_6_wellplate_16300ul_Fb, AGenBio_1_troughplate_190000uL_Fl)

CH = [0, 1]                       # 쓰는 채널 2개 (0번이 뒤쪽 = A행)
ASP_CELLS, DISP_CELLS, ASP_STOCK = 180.0, 215.0, 500.0     # µL/s. Flex 판과 같은 값(세포 위 흡인·분주), 원액 흡인은 가정


def build_deck(n_plates):
    deck = STARLetDeck()
    tip_car = TIP_CAR_480_A00(name="tip_carrier"); tip_car[0] = tips = hamilton_96_tiprack_1000uL_filter(name="tips")
    deck.assign_child_resource(tip_car, rails=1)
    car = PLT_CAR_L5AC_A00(name="plate_carrier")
    plates = []
    for i in range(n_plates):
        car[i] = pl = CellTreat_6_wellplate_16300ul_Fb(name=f"plate{i + 1}"); plates.append(pl)
    deck.assign_child_resource(car, rails=8)
    car2 = PLT_CAR_L5AC_A00(name="reagent_carrier")
    car2[0] = media = AGenBio_1_troughplate_190000uL_Fl(name="media")
    car2[1] = waste = AGenBio_1_troughplate_190000uL_Fl(name="waste")
    deck.assign_child_resource(car2, rails=15)
    return deck, plates, media, waste, tips


async def run(backend, n_plates=4, vol=2000.0, order="column"):
    deck, plates, media, waste, tips = build_deck(n_plates)
    lh = LiquidHandler(backend=backend, deck=deck)
    await lh.setup()
    m, w = media.get_item("A1"), waste.get_item("A1")
    held = {"now": None}
    pair = lambda col: [tips.get_item(f"A{col}"), tips.get_item(f"B{col}")]

    async def use(spots, kind):                       # 든 팁을 제자리에 돌려놓고 다른 쌍을 듦
        if held["now"] == kind:
            return
        if held["now"]:
            await lh.return_tips()
        await lh.pick_up_tips(spots, use_channels=CH)
        held["now"] = kind

    async def remove(wells):                          # 두 well의 배지를 동시에 폐액통으로
        left = vol
        while left > 0:
            v = min(1000.0, left)
            await lh.aspirate(wells, vols=[v, v], use_channels=CH, flow_rates=[ASP_CELLS] * 2, liquid_height=[1.0, 1.0])
            await lh.dispense([w, w], vols=[v, v], use_channels=CH, liquid_height=[30.0, 30.0])
            left -= v

    async def add(wells):                             # 새 배지를 두 well에 동시에, 액체에 닿지 않는 높이에서
        left = vol
        while left > 0:
            v = min(1000.0, left)
            await lh.aspirate([m, m], vols=[v, v], use_channels=CH, flow_rates=[ASP_STOCK] * 2, liquid_height=[2.0, 2.0])
            await lh.dispense(wells, vols=[v, v], use_channels=CH, flow_rates=[DISP_CELLS] * 2, liquid_height=[14.0, 14.0])
            left -= v

    cols = [[f"A{c}", f"B{c}"] for c in (1, 2, 3)]
    if order == "column":                             # 한 열(2 well)씩: 빼고 바로 넣기
        for i, pl in enumerate(plates):
            backend.note(f"한 열씩 제거 후 바로 분주 · plate{i + 1}")
            for names in cols:
                wells = [pl.get_item(n) for n in names]
                await use(pair(i + 2), f"dirty{i}")   # plate마다 폐액 팁 쌍을 새로
                await remove(wells)
                await use(pair(1), "clean")
                await add(wells)
    else:                                             # 전부 빼고 나서 전부 넣기 (나쁜 예)
        for i, pl in enumerate(plates):
            backend.note(f"배지 제거 · plate{i + 1}")
            await use(pair(i + 2), f"dirty{i}")
            for names in cols:
                await remove([pl.get_item(n) for n in names])
        backend.note("새 배지 분주")
        await use(pair(1), "clean")
        for pl in plates:
            for names in cols:
                await add([pl.get_item(n) for n in names])
    await lh.return_tips()
    backend.note("끝")
    await lh.stop()
