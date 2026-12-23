"""측정값이 들어오는 자리 — 계대 전 콜로니 QC 판정, TrypLE 후 박리율, cell counting.

- 콜로니 QC: colony-qc 프로젝트의 모델(DINOv2 ViT-S 고정 특징 + 로지스틱 회귀)이 내는 '양호 확률'을 받아
  통과 / 보류 / 불량으로 나눈다. 구간은 그 모델에 저장된 보류 구간(0.35~0.65)을 그대로 쓴다.
- 박리율과 생존율: 값을 받아 판단하는 규칙만 있다(production.py). 박리율을 이미지에서 재는 모델은 아직 없다.
  콜로니 QC 모델은 '콜로니 상태가 좋은가'를 답하는 모델이라 박리율을 재지 못한다.
"""
import csv, pathlib

BAND = (0.35, 0.65)                  # colony-qc models/colony_qc_meta.json 의 band
COL = "dinov2_vits14|global"         # 공개 모델과 같은 구성의 교차검증(학습에 쓰지 않은 fold) 예측값


def qc_gate(prob_good):
    """양호 확률 → 계대 대상 여부."""
    if prob_good >= BAND[1]:
        return dict(verdict="pass", passage=True, why=f"양호 확률 {prob_good:.2f} ≥ {BAND[1]}")
    if prob_good < BAND[0]:
        return dict(verdict="fail", passage=False, why=f"양호 확률 {prob_good:.2f} < {BAND[0]}. 계대 제외")
    return dict(verdict="hold", passage=False, why=f"양호 확률 {prob_good:.2f} (보류 구간 {BAND[0]}~{BAND[1]}). 사람이 보고 결정")


def demo_wells(preds_csv, picks):
    """공개 H9 데이터의 실제 예측값에서 예시 6장을 골라 6 well에 배정한다. picks = {well: 파일 이름}"""
    rows = {pathlib.Path(r["path"]).name: r for r in csv.DictReader(open(preds_csv, encoding="utf-8"))}
    out = {}
    for well, name in picks.items():
        r = rows[name]
        g = qc_gate(float(r[COL]))
        out[well] = dict(image=name, prob=round(float(r[COL]), 3), truth="good" if r["label"] == "1" else "bad", **g)
    return out


if __name__ == "__main__":
    assert qc_gate(0.8)["verdict"] == "pass" and qc_gate(0.5)["verdict"] == "hold" and qc_gate(0.2)["verdict"] == "fail"
    assert qc_gate(0.65)["passage"] and not qc_gate(0.6499)["passage"]
    print("ok")
