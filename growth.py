# growth.py — 파종 밀도와 일차로 면적 비율을 예측하는 간단한 성장 모델(시뮬레이터)
# 모델: C(t, N) = 1 − exp(−N · κ(t)),  κ(t) = κ_ref · g^(t − t_ref)
#   N: 파종 밀도(cells/cm²), κ(t): 세포 하나가 t일차까지 만드는 콜로니 면적 × 부착 효율, g: κ의 하루 증가 배수
# 근거와 한계:
#   - κ_ref: single cell culture, 1×10³ cells/cm², D7의 면적 비율 중앙값 약 39%(클론 14개, plate·날짜 92건)에서 계산
#   - g: 같은 자료의 D6→D7에서 약 1.3배, 다른 세포주(2021년)에서 1.5~1.7배 → 한 값으로 정할 수 없어 범위(1.3~1.7)로 계산
#   - 밀도를 바꿔 본 실측은 D3 한 시점(8배 차이)에서만 맞는 것을 확인. 그 밖은 외삽
#   - 파종 직후(부착·ROCK inhibitor 기간)는 이 식이 맞지 않으므로 D2 이전은 예측하지 않음
#   - 실제 plate의 관찰값(일차, 면적 비율)을 넣으면 그 값을 기준점으로 삼아 예측을 그 plate에 맞춤
import math

REF = {"day": 7.0, "conf": 0.39, "density": 1000.0}    # 기준점(기본값)
G_RANGE = (1.3, 1.5, 1.7)                               # κ의 하루 증가 배수: 낮음, 중간, 높음
MIN_DAY = 2.0


def kappa_ref(anchor=None):
    a = anchor or REF
    c = min(max(a["conf"], 0.005), 0.97)
    return -math.log(1 - c) / a["density"], a["day"]


def confluency(day, density, g=G_RANGE[1], anchor=None):
    k, t0 = kappa_ref(anchor)
    return 1 - math.exp(-density * k * g ** (day - t0))


def day_to_reach(target, density, g=G_RANGE[1], anchor=None):
    """면적 비율 target에 도달하는 일차. D2 이전으로 계산되면 MIN_DAY를 돌려줌"""
    k, t0 = kappa_ref(anchor)
    need = -math.log(1 - target) / density
    return max(MIN_DAY, t0 + math.log(need / k) / math.log(g))


def curve(density, days=range(2, 11), anchor=None):
    """일차별 (낮은 성장, 중간, 높은 성장) 면적 비율 예측. 기준점보다 앞 날짜는 g가 클수록 값이 작아지므로 최소·최대로 정리"""
    rows = []
    for d in days:
        v = sorted(confluency(d, density, g, anchor) for g in G_RANGE)
        rows.append({"day": d, "low": v[0], "mid": confluency(d, density, G_RANGE[1], anchor), "high": v[2]})
    return rows


def passage_window(density, lo=0.60, hi=0.80, anchor=None):
    """허용 범위 [lo, hi]에 들어가는 일차 구간을 성장률 범위로 계산 → dict(first, central, last)"""
    enter = [day_to_reach(lo, density, g, anchor) for g in G_RANGE]
    leave = [day_to_reach(hi, density, g, anchor) for g in G_RANGE]
    return {"enter": (min(enter), enter[1], max(enter)), "leave": (min(leave), leave[1], max(leave))}


def density_for_day(day, target=0.70, anchor=None):
    """day일차에 target에 도달하려면 필요한 파종 밀도 (성장률 범위별) → (최소, 중간, 최대)"""
    k, t0 = kappa_ref(anchor)
    v = [-math.log(1 - target) / (k * g ** (day - t0)) for g in G_RANGE]
    return min(v), v[1], max(v)


def in_range(density, anchor=None, day=None):
    """예측을 믿을 만한 범위인가.
    - 기준점과 같은 날(±1일)의 밀도 환산: 밀도 비 1/8~8배까지 (8배 차이에서 D3 실측과 맞는 것을 확인한 범위. 계대일 구간은 미검증)
    - 날짜까지 옮기는 예측: 밀도 비 0.4~3배까지. 그 밖은 외삽
      (예: 기준 1×10³에서 만든 모델을 1×10⁴ 이상에 쓰면 D2에 이미 허용 범위라는 결과가 나오는데, 문헌의 3~5일 주기와 맞지 않음)"""
    a = anchor or REF
    r = density / a["density"]
    if day is not None and abs(day - a["day"]) <= 1:
        return 0.125 <= r <= 8.0
    return 0.4 <= r <= 3.0
