# 배양 자동화 프로토콜과 시뮬레이터 (시리즈 Part 5)

기존 배양 자동화 기기에 올릴 코드를 미리 써 보고, 그 코드로 돌렸을 때 생기는 문제를 **기기를 사기 전에** 화면으로 확인하는 도구입니다.

- 화면: https://nathanielpark.github.io/culture-assist/automation/
- 이어지는 작업: [colony-qc](https://github.com/NATHANIELPARK/colony-qc)(Part 1, 콜로니 판정) → [culture-assist](../README.md)(Part 2, 계대 판단) → [qpcr-assist](https://github.com/NATHANIELPARK/qpcr-assist)(Part 3, qPCR 판정) → [ipsc-workbench](https://github.com/NATHANIELPARK/ipsc-workbench)(Part 4, 배치 기록과 프로토콜 생성) → 이 폴더(Part 5, 프로토콜을 돌렸을 때의 문제를 미리 보기)

**기기 없이 만든 모의 실행입니다. 실제 세포나 실제 기기로 검증한 결과가 아닙니다.**

## 무엇을 하나

| 화면 | 내용 | 실행 방식 |
|---|---|---|
| plate 로봇 작업 | 6-well 배지 교체, TrypLE 계대, 분석 시료 채취 | Opentrons Flex 프로토콜을 공식 시뮬레이터로 실행하고 그 기록을 재생 |
| 〃 | 같은 배지 교체를 Hamilton STAR 2채널로 | PyLabRobot 스크립트를 기록 전용 백엔드로 실행 |
| 생산 규모 · 바이오리액터 | 용기별 규모 비교, 교반식 바이오리액터 7일 공정, 계대·수확까지 생산 1회 | 계산 모델 |
| 분석 · qPCR plate | 96-well qPCR plate 구성과 교차 오염 점검 | Opentrons Flex 프로토콜 |
| 여러 날 일정 | 14일 동안 로봇 시간, 소모품, 사람 손이 필요한 날 | 위 결과를 읽어 계산 |

## 진짜, 추정, 가정

이 구분이 이 프로젝트에서 가장 중요합니다.

- **진짜**: 팁 순서, 흡인·분주 부피, 덱 위 좌표, 팁 용량 초과 같은 오류. Opentrons 시뮬레이터(opentrons 10.2.0)와 PyLabRobot(0.2.2)이 판정합니다.
- **추정**: 시간. 이동 1.2 s + 거리 ÷ 350 mm/s, 흡인·분주는 부피 ÷ 유속, 팁 집기 3.5 s로 계산했습니다. 기기에서 잰 값이 아닙니다. STAR 판도 같은 식을 써서 채널 수 차이만 보이게 했습니다.
- **가정**: 세포에 문제가 되는 기준(건조 60 s 주의·180 s 경보, 인큐베이터 밖 15분·30분, TrypLE 초과 1분·5분), 바이오리액터 모델의 속도 상수 전부, 회수율, 촬영 1.5분·계수 5분, 수율(100 mm dish D7에 8.0 × 10⁶개, 배양 경험값). 문헌 값이 아닙니다.
- **기준으로 둔 값**: 37 °C, CO₂ 5%(바이오리액터는 pH 7.2), 생존율 90%, 박리율 90%.
- **측정값**: 콜로니 QC 확률은 공개 H9 데이터에 대한 colony-qc 모델의 교차검증 예측값(`data/colony_qc_oof_preds.csv`)입니다. 박리율, 세포 수, 생존율은 시나리오에 적어 넣은 가상의 값입니다. 박리율을 이미지에서 재는 모델은 없습니다.

## 시뮬레이션에서 드러난 것

1. **작업 순서가 세포를 말립니다.** plate 4장의 배지를 전부 빼고 나서 넣으면 모든 well이 8~10분 말라 있습니다. well 하나씩 하면 24초입니다.
2. **팁을 아끼면 오염됩니다.** 폐액 팁 하나로 plate 4장을 돌면 plate 간 교차 오염, 팁 하나로 계대하면 DPBS 원액 오염, qPCR에서 시료마다 팁 하나를 쓰면 45 well 중 36 well이 오염됩니다.
3. **단일 채널로는 계대의 두 조건을 함께 못 맞춥니다.** 한꺼번에 TrypLE를 넣으면 노출이 11~17분(목표 5분)이고, 하나씩 하면 plate가 53분 동안 인큐베이터 밖에 있습니다.
4. **확인하고 연장하는 방식은 촬영이 느리면 해롭습니다.** 박리 확인 한 번이 1.5분이면 연장 1회가 2.5분이 되어, 두 번 연장한 well은 TrypLE에 10분 노출됩니다.
5. **리액터 안의 세포 수로 크기를 정하면 모자랍니다.** 10¹⁰개 목표에 1 L(1 × 10⁷ cells/mL)로 잡으면 해리·세척 손실로 72%만 남습니다. 가정한 회수율에서는 1.4 L가 필요합니다.
6. **병목은 로봇이 아니라 사람입니다.** Flex는 인큐베이터와 연결돼 있지 않아 14일 중 13일은 사람이 plate를 옮겨야 합니다. 로봇은 가장 바쁜 날에도 4시간 안에 끝납니다.
7. **2채널은 시간을 절반 가까이 줄입니다.** plate 4장 배지 교체가 25.2분에서 14.0분으로 줄어듭니다(같은 시간 식 기준).

개발 중에 시뮬레이터가 제 코드의 오류도 잡았습니다. 1,000 µL 팁으로 1,500 µL를 흡인하려던 것은 Opentrons가 실행을 거부했고, 폐액 팁 하나가 plate 사이를 오가던 것은 상태 모델이 잡았습니다.

## 기기에 연결하면 바로 되나

아니요.

| 부분 | 상태 | 남은 일 |
|---|---|---|
| Flex 프로토콜 | 올려서 실행할 수 있는 실제 코드 | 덱 위치 보정, 흡인 높이·유속 조정, 물로 시운전, 무균 환경, 측정값 입력을 위한 실행 분할 |
| STAR 스크립트 | PyLabRobot이 받아들이는 실제 코드 | 백엔드를 `STARBackend`로 바꾸고 덱·액체 설정을 기기에 맞춤. Tecan은 덱 정의부터 필요(실행해 보지 않음) |
| 측정값 판단 규칙 | 계산은 그대로 쓸 수 있음 | 현미경·cell counter에서 값을 받아 오는 연결 |
| 바이오리액터 | 모의와 판단 규칙뿐 | 실제 제어기와 통신하는 코드 |
| 일정 | 계산만 함 | 로봇을 실제로 시작시키는 연결 |

## 파일

| 파일 | 역할 |
|---|---|
| `protocols/ipsc_common.py` | Flex 프로토콜: 배지 교체(3가지 순서), TrypLE 계대(순서·팁 정책·측정 판단·시료 채취) |
| `protocols/qpcr_setup.py` | Flex 프로토콜: qPCR plate 구성 |
| `hamilton/media_change_star.py` | Hamilton STAR용 PyLabRobot 스크립트(2채널 동시) |
| `build.py`, `build_qpcr.py`, `build_star.py` | 프로토콜을 돌리고 실행 기록에 배양 상태 모델을 얹어 문제를 찾음 |
| `production.py` | 규모 비교, 바이오리액터 공정, 계대·수확, 판단 규칙(박리·생존율·접종) |
| `measure.py` | 콜로니 QC 확률 → 통과 / 보류 / 불량 |
| `schedule.py` | 14일 일정 |
| `viewer.html` | 화면(자료 파일은 `docs/automation/`의 json) |

## 실행

Python 3.12가 필요합니다(opentrons가 3.13에서 설치되지 않았습니다).

```bash
cd automation
python3.12 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
./build_all.sh          # 모든 시나리오 실행 후 ../docs/automation 갱신
```

## 한계

- 실제 기기, 실제 세포로 돌려 본 적이 없습니다.
- 세포 반응(실제 박리율, 생존율, 콜로니 손상), 증발, 무균은 모델에 없습니다.
- 계대는 원심분리 없이 중화 후 희석하는 방식만 구현했습니다.
- 생산 규모에 쓴 기준점(10 L 리액터에서 1회 10¹⁰개 이상)은 문헌의 한 사례이고, 업계 평균이 아닙니다.
- RNA 추출과 cDNA 합성은 범위 밖입니다.

## 참고

- Opentrons Python Protocol API: https://docs.opentrons.com/v2/
- PyLabRobot: https://docs.pylabrobot.org/
- Manstein F. et al. (2021) High density bioprocessing of human pluripotent stem cells by metabolic control and in silico modeling. *Stem Cells Transl Med*. (관류 150 mL, 3.5 × 10⁷ cells/mL)
- 콜로니 이미지 데이터: Mamaeva et al. 2022, Zenodo 7316404, CC BY 4.0
