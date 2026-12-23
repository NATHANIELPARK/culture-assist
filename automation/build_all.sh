#!/usr/bin/env bash
# 모든 시나리오를 다시 돌려 ../docs/automation 을 갱신한다. Python 3.12, requirements.txt 설치 후 실행.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p out
python build.py          # Flex: 배지 교체·계대 (Opentrons 시뮬레이터)
python build_qpcr.py     # Flex: qPCR plate 구성
python production.py     # 생산 규모 비교, 바이오리액터 공정 모의
python build_star.py     # Hamilton STAR 2채널 (PyLabRobot), scenarios.json 에 추가
python schedule.py       # 14일 일정 (위 결과를 읽음)
python measure.py        # 판단 규칙 자체 점검
cp viewer.html ../docs/automation/index.html
cp out/*.json ../docs/automation/
echo "완료: docs/automation"
