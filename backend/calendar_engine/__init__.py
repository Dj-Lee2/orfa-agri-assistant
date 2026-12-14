"""작기 캘린더 엔진 패키지 — Farmdure GDD 생물계절 계산기의 순수 파이썬 이식본.

- engine.py: 원본 farmdurecore 계산 로직의 충실한 재현 (버그 포함, HANDOFF D1)
- service.py: /api/calendar 응답 조립 (날짜 변환, basis 태깅, meta 구성)
- parameters.yaml: 연구팀 원본 파라미터 (수정 금지)
- data/: 전국 대표 평년(1991-2020) 기온 곡선 + 출처 문서
"""
