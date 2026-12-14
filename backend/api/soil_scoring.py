"""토양검정 화학성 데이터 점수화 시스템.

5개 지표(pH, EC, 유기물, 유효인산, K)를 점수 표 기준으로 평가한다.
점수 표는 개발 중이며, 아래 SCORE_TABLE을 수정하면 바로 반영된다.

여기서 내는 값은 'ORFA 점수 기준'이다. field_scores의 status(optimal/low/high)는 점수 80점 문턱일 뿐
'적정 범위'가 아니다 — 화면의 적정 범위·적정/부족/높음 표시는 농촌진흥청 고시 「농업자원과 농업환경의
실태조사 및 평가 기준」 별표 4의 토지이용별 범위로 따로 판단한다(frontend/src/lib/soil-field-display.ts).
"""


# ── 점수 표 ──
# 각 지표별 (점수, 조건) 리스트. 높은 점수부터 매칭.
# type: "range_center" = 최적 범위 중심 위아래 감점
#        "lower_better" = 낮을수록 좋음
#        "higher_better" = 높을수록 좋음

SCORE_TABLE = {
    "acid": {
        "label": "pH",
        "type": "range_center",
        # (점수, 하한, 상한) — 100점이 최적 범위
        "bands": [
            (100, 6.0, 7.0),
            (80,  5.9, 6.0),    # 아래쪽만
            (60,  5.8, 5.9),    # 아래쪽만
            (40,  5.1, 5.8),    # 아래: 5.1~5.8, 위: 7.0~7.5
            (20,  4.8, 5.1),    # 아래: 4.8~5.1, 위: 7.5~7.8
        ],
        "bands_upper": [
            # 위쪽은 80/60 구간 없이 바로 40점
            (40, 7.0, 7.5),
            (20, 7.5, 7.8),
        ],
    },
    "elcd": {
        "label": "EC",
        "type": "lower_better",
        # (점수, 상한) — 이 값 이하이면 해당 점수
        "thresholds": [
            (100, 0.01),
            (80,  0.21),
            (60,  0.34),
            (40,  0.55),
            (20,  0.92),
        ],
    },
    "om": {
        "label": "유기물",
        "type": "higher_better",
        # (점수, 하한) — 이 값 이상이면 해당 점수
        "thresholds": [
            (100, 83),
            (80,  55),
            (60,  39),
            (40,  26),
            (20,  16),
        ],
    },
    "vldpha": {
        "label": "유효인산",
        "type": "range_center",
        "bands": [
            (100, 300, 550),
            (80,  290, 300),
            (60,  203, 290),
            (40,  80,  203),
            (20,  45,  80),
        ],
        "bands_upper": [
            (80,  550, 558),
            (60,  558, 635),
            (40,  635, 904),
            (20,  904, 1104),
        ],
    },
    "k": {
        "label": "K",
        "type": "higher_better",
        "thresholds": [
            (100, 2.91),
            (80,  1.01),
            (60,  0.60),
            (40,  0.35),
            (20,  0.22),
        ],
    },
}

# 균등 가중치 (5개 지표, 각 20%)
WEIGHTS = {key: 0.20 for key in SCORE_TABLE}


def _score_field(value_str: str, config: dict) -> dict:
    """개별 항목 점수 산출 (0~100)."""
    if not value_str or value_str == "-":
        return {"score": None, "status": "no_data"}

    try:
        value = float(value_str)
    except (ValueError, TypeError):
        return {"score": None, "status": "no_data"}

    score_type = config["type"]

    if score_type == "lower_better":
        for pts, upper in config["thresholds"]:
            if value <= upper:
                return {"score": pts, "status": "optimal" if pts >= 80 else "low", "value": value}
        return {"score": 0, "status": "high", "value": value}

    if score_type == "higher_better":
        for pts, lower in config["thresholds"]:
            if value >= lower:
                return {"score": pts, "status": "optimal" if pts >= 80 else "low", "value": value}
        return {"score": 0, "status": "low", "value": value}

    if score_type == "range_center":
        # 최적 범위 (100점 밴드)
        _, opt_low, opt_high = config["bands"][0]
        if opt_low <= value <= opt_high:
            return {"score": 100, "status": "optimal", "value": value}

        # 아래쪽
        if value < opt_low:
            for pts, low, high in config["bands"][1:]:
                if low <= value < high:
                    return {"score": pts, "status": "low", "value": value}
            return {"score": 0, "status": "low", "value": value}

        # 위쪽
        for pts, low, high in config.get("bands_upper", []):
            if low < value <= high:
                return {"score": pts, "status": "high", "value": value}
        return {"score": 0, "status": "high", "value": value}

    return {"score": None, "status": "no_data"}


def score_single_item(item: dict) -> dict:
    """단일 토양검정 결과에 점수를 매긴다."""
    field_scores = {}
    weighted_sum = 0
    weight_total = 0

    for field, config in SCORE_TABLE.items():
        result = _score_field(item.get(field, ""), config)
        field_scores[field] = result

        if result["score"] is not None:
            weighted_sum += result["score"] * WEIGHTS[field]
            weight_total += WEIGHTS[field]

    overall = round(weighted_sum / weight_total, 1) if weight_total > 0 else None

    return {
        **item,
        "field_scores": field_scores,
        "overall_score": overall,
    }


def score_soil_items(items: list[dict]) -> tuple[list[dict], dict]:
    """토양검정 목록 전체에 점수를 매기고 요약 통계를 반환한다."""
    scored = [score_single_item(item) for item in items]

    scores = [s["overall_score"] for s in scored if s["overall_score"] is not None]

    if not scores:
        return scored, None

    summary = {
        "count": len(scores),
        "avg_score": round(sum(scores) / len(scores), 1),
        "min_score": min(scores),
        "max_score": max(scores),
        "grade": _get_grade(sum(scores) / len(scores)),
        "field_averages": _field_averages(scored),
    }

    return scored, summary


def _get_grade(score: float) -> str:
    if score >= 90:
        return "매우 우수"
    elif score >= 75:
        return "우수"
    elif score >= 60:
        return "보통"
    elif score >= 40:
        return "주의"
    else:
        return "개선 필요"


def _field_averages(scored_items: list[dict]) -> dict:
    """항목별 평균 점수 계산 (레이더 차트용)."""
    averages = {}
    for field, config in SCORE_TABLE.items():
        scores = []
        for item in scored_items:
            fs = item.get("field_scores", {}).get(field, {})
            if fs.get("score") is not None:
                scores.append(fs["score"])
        if scores:
            averages[field] = {
                "label": config["label"],
                "avg_score": round(sum(scores) / len(scores), 1),
            }

    return averages
