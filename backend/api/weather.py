"""
기상청 단기예보 조회서비스 2.0
- getUltraSrtNcst : 초단기실황 (지금 시각의 관측값, 매시 정각 발표 + ~40분 후 제공)
- getUltraSrtFcst : 초단기예보 (6시간 이내, 매시 30분 발표)
- getVilageFcst   : 단기예보 (3일치, 02·05·08·11·14·17·20·23시 발표 + ~10분 후 제공)
- 격자(nx,ny) 좌표는 weather_grid.json (xlsx 변환본)에서 시/구/동 단위로 lookup
"""
import json
import math
import os
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from decimal import Decimal
from pathlib import Path

from backend.api.cache import weather_cache
from backend.api.external_http import get_with_retries
from backend.api.public_errors import safe_external_api_message
from backend.api.weather_locations import (
    list_dong as list_official_dong,
    list_ri as list_official_ri,
    list_sido as list_official_sido,
    list_sigungu as list_official_sigungu,
    lookup_location,
    resolve_warning_region as resolve_official_warning_region,
    search_locations,
)


def _get_api_key() -> str:
    """settings 우선, 실패 시 환경변수 fallback."""
    try:
        from backend.config import settings
        if settings.data_go_kr_api_key:
            return settings.data_go_kr_api_key
    except Exception:
        pass
    return os.getenv("DATA_GO_KR_API_KEY", "")


BASE_URL = "https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0"
GRID_PATH = Path(__file__).parent / "data" / "weather_grid.json"

SKY_STATUS = {"1": "맑음", "3": "구름많음", "4": "흐림"}
PTY_SHORT = {"0": "없음", "1": "비", "2": "비/눈", "3": "눈", "4": "소나기"}
PTY_ULTRA = {
    "0": "없음", "1": "비", "2": "비/눈", "3": "눈",
    "5": "빗방울", "6": "빗방울눈날림", "7": "눈날림",
}

WIND_DIRS = ["북", "북북동", "북동", "동북동", "동", "동남동", "남동", "남남동",
             "남", "남남서", "남서", "서남서", "서", "서북서", "북서", "북북서"]


def vec_to_dir(deg_str: str | int | float | None) -> str:
    if deg_str is None:
        return ""
    try:
        deg = float(deg_str)
    except (TypeError, ValueError):
        return ""
    if not math.isfinite(deg) or not 0 <= deg <= 360:
        return ""
    idx = int((deg + 11.25) // 22.5) % 16
    return WIND_DIRS[idx]


def lgt_to_label(val: str) -> str:
    """초단기예보 LGT(낙뢰) 원시값 → 의미 라벨. KMA 문서상 단위는 kA(킬로암페어), 0이면 낙뢰 없음."""
    try:
        strength = float(val)
    except (TypeError, ValueError):
        return ""
    if not math.isfinite(strength) or abs(strength) >= 900:
        return ""
    if strength <= 0:
        return "없음"
    return f"낙뢰 {strength:g}kA"


def bounded_kma_value(value: object, lower: float, upper: float) -> str | None:
    """KMA numeric field를 범위 검증해 900/-900 sentinel을 자료없음으로 바꾼다."""
    text = "" if value is None else str(value).strip()
    try:
        numeric = float(text)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(numeric) or numeric < lower or numeric > upper:
        return None
    return text


PRECIPITATION_NUMBER = r"-?\d+(?:\.\d+)?"
PRECIPITATION_MISSING_LABELS = {"", "-", "자료 없음", "자료없음", "관측 없음", "관측없음", "미제공"}

_DecimalTerm = tuple[int, int]
_MAX_RAW_DECIMAL_DIGITS = 512
_MAX_DECIMAL_EXPONENT = 1024
_MAX_SAFE_PRECIPITATION_INTEGER = (2**53) - 1
_MAX_SAFE_PRECIPITATION_MM = float(_MAX_SAFE_PRECIPITATION_INTEGER)
_MAX_SAFE_PRECIPITATION_TERM: _DecimalTerm = (_MAX_SAFE_PRECIPITATION_INTEGER, 0)
_MAX_STRUCTURED_DECIMAL_DIGITS = len(str(_MAX_SAFE_PRECIPITATION_INTEGER)) + _MAX_DECIMAL_EXPONENT
_PRECIPITATION_AGGREGATION_OVERFLOW_LABEL = "강수량 집계 범위 초과"
_PRECIPITATION_AGGREGATION_UPPER_OVERFLOW_PREFIX = "강수량 집계 상한 범위 초과 · 최소 "
_PRECIPITATION_AGGREGATION_UPPER_OVERFLOW_SUFFIX = "mm 확인"
_PRECIPITATION_MEASUREMENT_KEYS = frozenset({
    "label",
    "value_mm",
    "lower_bound_mm",
    "upper_bound_mm",
    "qualifier",
    "is_missing",
})


def _normalize_decimal_term(coefficient: int, exponent: int) -> _DecimalTerm:
    if coefficient == 0:
        return (0, 0)
    while coefficient % 10 == 0:
        coefficient //= 10
        exponent += 1
    return (coefficient, exponent)


def _decimal_term(value: float | None) -> _DecimalTerm | None:
    if value is None or not math.isfinite(value) or value < 0:
        return None
    return _decimal_term_from_text(str(value))


def _decimal_term_from_text(
    text: str,
    *,
    max_digits: int = _MAX_RAW_DECIMAL_DIGITS,
) -> _DecimalTerm | None:
    text = text.strip().lower()
    matched = re.fullmatch(r"(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?", text)
    if not matched:
        return None
    integer, fraction, exponent_text = matched.group(1), matched.group(2) or "", matched.group(3)
    if len(integer) + len(fraction) > max_digits:
        return None
    if exponent_text is not None and len(exponent_text.lstrip("+-")) > 4:
        return None
    coefficient = int(f"{integer}{fraction}")
    exponent = int(exponent_text or 0) - len(fraction)
    if abs(exponent) > _MAX_DECIMAL_EXPONENT:
        return None
    return _normalize_decimal_term(coefficient, exponent)


def _decimal_term_to_float(term: _DecimalTerm) -> float | None:
    if _compare_decimal_terms(term, _MAX_SAFE_PRECIPITATION_TERM) > 0:
        return None
    coefficient, exponent = term
    try:
        value = float(f"{coefficient}e{exponent}")
    except (OverflowError, ValueError):
        return None
    if (
        not math.isfinite(value)
        or value < 0
        or value > _MAX_SAFE_PRECIPITATION_MM
        or (coefficient != 0 and value == 0)
    ):
        return None
    return value


def _decimal_term_to_text(term: _DecimalTerm) -> str:
    coefficient, exponent = _normalize_decimal_term(*term)
    if coefficient == 0:
        return "0"
    digits = str(coefficient)
    decimal_index = len(digits) + exponent
    if decimal_index <= 0:
        return f"0.{('0' * -decimal_index)}{digits}"
    if decimal_index >= len(digits):
        return f"{digits}{'0' * (decimal_index - len(digits))}"
    return f"{digits[:decimal_index]}.{digits[decimal_index:]}"


def _decimal_term_text_digit_count(term: _DecimalTerm) -> int:
    return sum(character.isdigit() for character in _decimal_term_to_text(term))


def _compare_decimal_terms(left: _DecimalTerm, right: _DecimalTerm) -> int:
    minimum_exponent = min(left[1], right[1])
    left_coefficient = left[0] * (10 ** (left[1] - minimum_exponent))
    right_coefficient = right[0] * (10 ** (right[1] - minimum_exponent))
    return -1 if left_coefficient < right_coefficient else 1 if left_coefficient > right_coefficient else 0


def _sum_decimal_terms(terms: list[_DecimalTerm]) -> tuple[float, _DecimalTerm] | None:
    if not terms:
        return None
    minimum_exponent = min(exponent for _, exponent in terms)
    coefficient = sum(
        value * (10 ** (exponent - minimum_exponent))
        for value, exponent in terms
    )
    total_term = _normalize_decimal_term(coefficient, minimum_exponent)
    if _decimal_term_text_digit_count(total_term) > _MAX_STRUCTURED_DECIMAL_DIGITS:
        return None
    total = _decimal_term_to_float(total_term)
    return (total, total_term) if total is not None else None


def _precipitation_measurement(
    label: str,
    value_mm: float | None,
    lower_bound_mm: float | None,
    upper_bound_mm: float | None,
    qualifier: str,
    is_missing: bool,
) -> dict:
    return {
        "label": label,
        "value_mm": value_mm,
        "lower_bound_mm": lower_bound_mm,
        "upper_bound_mm": upper_bound_mm,
        "qualifier": qualifier,
        "is_missing": is_missing,
    }


def _precipitation_aggregation_overflow() -> dict:
    return _precipitation_measurement(
        _PRECIPITATION_AGGREGATION_OVERFLOW_LABEL,
        None,
        None,
        None,
        "missing",
        True,
    )


def _precipitation_aggregation_upper_overflow(lower_term: _DecimalTerm) -> dict:
    return _precipitation_measurement(
        (
            f"{_PRECIPITATION_AGGREGATION_UPPER_OVERFLOW_PREFIX}"
            f"{_decimal_term_to_text(lower_term)}"
            f"{_PRECIPITATION_AGGREGATION_UPPER_OVERFLOW_SUFFIX}"
        ),
        None,
        None,
        None,
        "missing",
        True,
    )


def _is_precipitation_aggregation_overflow(item: dict) -> bool:
    return (
        frozenset(item) == _PRECIPITATION_MEASUREMENT_KEYS
        and item.get("label") == _PRECIPITATION_AGGREGATION_OVERFLOW_LABEL
        and item.get("qualifier") == "missing"
        and item.get("is_missing") is True
        and item.get("value_mm") is None
        and item.get("lower_bound_mm") is None
        and item.get("upper_bound_mm") is None
    )


def _precipitation_upper_overflow_lower_term(item: dict) -> _DecimalTerm | None:
    if (
        frozenset(item) != _PRECIPITATION_MEASUREMENT_KEYS
        or item.get("qualifier") != "missing"
        or item.get("is_missing") is not True
        or item.get("value_mm") is not None
        or item.get("lower_bound_mm") is not None
        or item.get("upper_bound_mm") is not None
    ):
        return None
    label = item.get("label")
    if not isinstance(label, str):
        return None
    matched = re.fullmatch(
        re.escape(_PRECIPITATION_AGGREGATION_UPPER_OVERFLOW_PREFIX)
        + rf"({PRECIPITATION_NUMBER})"
        + re.escape(_PRECIPITATION_AGGREGATION_UPPER_OVERFLOW_SUFFIX),
        label,
    )
    if not matched:
        return None
    term = _decimal_term_from_text(
        matched.group(1),
        max_digits=_MAX_STRUCTURED_DECIMAL_DIGITS,
    )
    return term if term is not None and _decimal_term_to_float(term) is not None else None


def _is_precipitation_aggregation_upper_overflow(item: dict) -> bool:
    return _precipitation_upper_overflow_lower_term(item) is not None


def _safe_invalid_precipitation_label(value: object) -> str:
    try:
        return str(value)
    except (OverflowError, TypeError, ValueError):
        return "숫자 범위 초과"


# 단기예보 연장일(02~14시 발표는 +4일, 17~23시 발표는 +5일 — 발표일을 +1일로 센다)의 강수량·눈의양·풍속은
# 숫자가 아니라 정성 코드다(기상청 「단기예보 서비스 개선에 따른 API 변경사항」 2024-11-28).
EXTENDED_RAIN_LEVEL = {"1": "약한 비", "2": "보통 비", "3": "강한 비"}
EXTENDED_SNOW_LEVEL = {"1": "보통 눈", "2": "많은 눈"}
EXTENDED_WIND_LEVEL = {"1": "약한 바람", "2": "약간 강한 바람", "3": "강한 바람"}
# 풍속 코드의 하한(m/s) — 약한 바람은 4m/s '미만'까지 포함하므로 하한 없음
EXTENDED_WIND_LOWER = {"1": None, "2": 4.0, "3": 9.0}


def extended_forecast_date(base_date: str, base_time: str) -> str:
    """정성 코드로 오는 연장일(YYYYMMDD)."""
    base = datetime.strptime(base_date, "%Y%m%d")
    offset = 4 if int(base_time[:2] or 0) >= 17 else 3
    return (base + timedelta(days=offset)).strftime("%Y%m%d")


def parse_snow_cm(val: str | int | float | None) -> float | None:
    """단기예보 SNO(신적설) → cm 하한. '적설없음'·0 → 0, '1cm 미만' → 0.5, '1.0cm' → 1.0, '5.0cm 이상' → 5.0.
    알 수 없으면 None(연장일의 정성 코드는 get_daily에서 따로 읽는다)."""
    if val is None:
        return None
    text = re.sub(r"\s+", "", str(val))
    if text in {"", "-"}:
        return None
    if text in {"적설없음", "0", "0.0", "0cm"}:
        return 0.0
    if text.endswith("cm미만"):
        return 0.5
    match = re.fullmatch(r"(\d+(?:\.\d+)?)cm(?:이상)?", text)
    if match:
        return float(match.group(1))
    return None


def parse_precipitation(val: str | int | float | None) -> dict:
    """KMA 강수 원문을 손실 없는 구조로 정규화한다.

    ``강수없음``과 KMA가 실황에서 쓰는 명시적 숫자 0은 무강수다.
    범위·상하한과 자료 누락은 단일 수치로 축약하지 않아, 차트와 작업
    판단이 불확실성을 0mm로 오인하지 않게 한다.
    """
    if isinstance(val, bool):
        return _precipitation_measurement(str(val), None, None, None, "invalid", True)
    if isinstance(val, (int, float)):
        try:
            numeric = float(val)
        except (OverflowError, TypeError, ValueError):
            return _precipitation_measurement(
                _safe_invalid_precipitation_label(val),
                None,
                None,
                None,
                "invalid",
                True,
            )
        if numeric == 0:
            numeric = 0.0
        numeric_term = _decimal_term(numeric)
        numeric_label = (
            f"{_decimal_term_to_text(numeric_term)}mm"
            if numeric_term is not None and math.isfinite(numeric) and numeric >= 0
            else _safe_invalid_precipitation_label(val)
        )
        if (
            not math.isfinite(numeric)
            or numeric < 0
            or numeric > _MAX_SAFE_PRECIPITATION_MM
            or (isinstance(val, int) and int(numeric) != val)
        ):
            return _precipitation_measurement(numeric_label, None, None, None, "invalid", True)
        term = numeric_term
        if term is None or _decimal_term_to_float(term) != numeric:
            return _precipitation_measurement(numeric_label, None, None, None, "invalid", True)
        label = f"{_decimal_term_to_text(term)}mm"
        qualifier = "none" if numeric == 0 else "exact"
        return _precipitation_measurement(label, numeric, numeric, numeric, qualifier, False)

    label = "" if val is None else str(val).strip()
    compact = re.sub(r"\s+", "", label)

    if compact == "강수없음":
        return _precipitation_measurement(label or "강수없음", 0.0, 0.0, 0.0, "none", False)
    if compact in {"0", "0mm", "0.0", "0.0mm"}:
        return _precipitation_measurement(label, 0.0, 0.0, 0.0, "none", False)
    if compact in {re.sub(r"\s+", "", item) for item in PRECIPITATION_MISSING_LABELS}:
        return _precipitation_measurement(label, None, None, None, "missing", True)

    less_than = re.fullmatch(rf"({PRECIPITATION_NUMBER})(?:mm|㎜)?미만", compact, re.IGNORECASE)
    if less_than:
        upper = float(less_than.group(1))
        upper_term = _decimal_term_from_text(less_than.group(1))
        if (
            math.isfinite(upper)
            and upper > 0
            and upper_term is not None
            and _decimal_term_to_float(upper_term) == upper
        ):
            return _precipitation_measurement(
                label,
                None,
                0.0,
                upper,
                "less_than",
                False,
            )

    ranged = re.fullmatch(
        rf"({PRECIPITATION_NUMBER})\s*[~～-]\s*({PRECIPITATION_NUMBER})(?:mm|㎜)?",
        compact,
        re.IGNORECASE,
    )
    if ranged:
        lower, upper = float(ranged.group(1)), float(ranged.group(2))
        lower_term = _decimal_term_from_text(ranged.group(1))
        upper_term = _decimal_term_from_text(ranged.group(2))
        if (
            math.isfinite(lower)
            and math.isfinite(upper)
            and lower >= 0
            and upper >= 0
            and lower <= upper
            and lower_term is not None
            and upper_term is not None
            and _compare_decimal_terms(lower_term, upper_term) <= 0
            and _decimal_term_to_float(lower_term) == lower
            and _decimal_term_to_float(upper_term) == upper
        ):
            return _precipitation_measurement(
                label,
                None,
                lower,
                upper,
                "range",
                False,
            )

    at_least = re.fullmatch(rf"({PRECIPITATION_NUMBER})(?:mm|㎜)?이상", compact, re.IGNORECASE)
    if at_least:
        lower = float(at_least.group(1))
        lower_term = _decimal_term_from_text(at_least.group(1))
        if (
            math.isfinite(lower)
            and lower >= 0
            and lower_term is not None
            and _decimal_term_to_float(lower_term) == lower
        ):
            return _precipitation_measurement(
                label,
                None,
                lower,
                None,
                "at_least",
                False,
            )

    exact = re.fullmatch(rf"({PRECIPITATION_NUMBER})(?:mm|㎜)?", compact, re.IGNORECASE)
    if exact:
        value = float(exact.group(1))
        term = _decimal_term_from_text(exact.group(1))
        if (
            math.isfinite(value)
            and value >= 0
            and term is not None
            and _decimal_term_to_float(term) == value
        ):
            return _precipitation_measurement(
                label,
                value,
                value,
                value,
                "exact",
                False,
            )

    return _precipitation_measurement(label, None, None, None, "invalid", True)


def format_precipitation_mm_value(value: float) -> str:
    normalized = _normalize_mm(value)
    text = format(Decimal(str(normalized)), "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return "0" if text in {"", "-0"} else text


def _normalize_mm(value: float) -> float:
    """유한 강수값의 언어 공통 최단 10진 표현을 유지한다."""
    return float(value)


def _finite_mm(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    try:
        numeric = float(value)
    except (OverflowError, TypeError, ValueError):
        return None
    return (
        numeric
        if math.isfinite(numeric) and 0 <= numeric <= _MAX_SAFE_PRECIPITATION_MM
        else None
    )


def _term_matching_value(text: str, value: float | None) -> _DecimalTerm | None:
    if value is None:
        return None
    term = _decimal_term_from_text(
        text,
        max_digits=_MAX_STRUCTURED_DECIMAL_DIGITS,
    )
    return term if term is not None and _decimal_term_to_float(term) == value else None


def _label_decimal_terms(
    label: str,
    qualifier: object,
    is_missing: bool,
    value: float | None,
    lower: float | None,
    upper: float | None,
) -> dict[str, _DecimalTerm | None]:
    terms: dict[str, _DecimalTerm | None] = {
        "value_mm": None,
        "lower_bound_mm": None,
        "upper_bound_mm": None,
    }
    compact = re.sub(r"\s+", "", label)
    number = r"(\d+(?:\.\d+)?)"

    if is_missing:
        matched = re.fullmatch(rf"최소{number}(?:mm|㎜)?확인·일부자료없음", compact, re.IGNORECASE)
        if matched:
            terms["lower_bound_mm"] = _term_matching_value(matched.group(1), lower)
        return terms

    if qualifier in {"none", "exact"}:
        if compact == "강수없음" and value == lower == upper == 0:
            term = (0, 0)
        else:
            matched = re.fullmatch(rf"{number}(?:mm|㎜)?", compact, re.IGNORECASE)
            term = _term_matching_value(matched.group(1), value) if matched else None
        if term is not None and _decimal_term_to_float(term) == lower == upper:
            terms = {"value_mm": term, "lower_bound_mm": term, "upper_bound_mm": term}
        return terms

    if qualifier == "less_than":
        matched = re.fullmatch(rf"{number}(?:mm|㎜)?미만", compact, re.IGNORECASE)
        term = _term_matching_value(matched.group(1), upper) if matched else None
        if lower == 0 and term is not None:
            terms["lower_bound_mm"] = (0, 0)
            terms["upper_bound_mm"] = term
        return terms

    if qualifier == "range":
        matched = re.fullmatch(rf"{number}[~～-]{number}(?:mm|㎜)?", compact, re.IGNORECASE)
        if matched:
            lower_term = _term_matching_value(matched.group(1), lower)
            upper_term = _term_matching_value(matched.group(2), upper)
            if (
                lower_term is not None
                and upper_term is not None
                and _compare_decimal_terms(lower_term, upper_term) <= 0
            ):
                terms["lower_bound_mm"] = lower_term
                terms["upper_bound_mm"] = upper_term
        return terms

    if qualifier == "at_least":
        matched = re.fullmatch(rf"{number}(?:mm|㎜)?이상", compact, re.IGNORECASE)
        if matched:
            terms["lower_bound_mm"] = _term_matching_value(matched.group(1), lower)
    return terms


def _measurement_decimal_term(
    item: dict,
    field: str,
) -> _DecimalTerm | None:
    value = item.get(field)
    if value is None:
        return None
    label_terms = _label_decimal_terms(
        str(item.get("label") or ""),
        item.get("qualifier"),
        item.get("is_missing") is True,
        _finite_mm(item.get("value_mm")),
        _finite_mm(item.get("lower_bound_mm")),
        _finite_mm(item.get("upper_bound_mm")),
    )
    label_term = label_terms.get(field)
    if label_term is not None and _decimal_term_to_float(label_term) == value:
        return label_term
    return _decimal_term(float(value))


def _sum_measurement_field(items: list[dict], field: str) -> tuple[float, _DecimalTerm] | None:
    terms = [_measurement_decimal_term(item, field) for item in items]
    if any(term is None for term in terms):
        return None
    return _sum_decimal_terms([term for term in terms if term is not None])


def _sanitize_precipitation_measurement(item: object) -> dict:
    if not isinstance(item, dict):
        return _precipitation_measurement("", None, None, None, "invalid", True)

    raw_label = item.get("label")
    label = raw_label if isinstance(raw_label, str) else ""
    qualifier = item.get("qualifier")
    raw_is_missing = item.get("is_missing")
    looks_like_overflow = (
        label == _PRECIPITATION_AGGREGATION_OVERFLOW_LABEL
        and qualifier == "missing"
        and raw_is_missing is True
        and item.get("value_mm") is None
        and item.get("lower_bound_mm") is None
        and item.get("upper_bound_mm") is None
    )
    if looks_like_overflow:
        return (
            _precipitation_aggregation_overflow()
            if frozenset(item) == _PRECIPITATION_MEASUREMENT_KEYS
            else _precipitation_measurement("자료 없음", None, None, None, "missing", True)
        )
    upper_overflow_term = _precipitation_upper_overflow_lower_term(item)
    if upper_overflow_term is not None:
        return _precipitation_aggregation_upper_overflow(upper_overflow_term)
    if (
        label == _PRECIPITATION_AGGREGATION_OVERFLOW_LABEL
        or label.startswith(_PRECIPITATION_AGGREGATION_UPPER_OVERFLOW_PREFIX)
    ):
        label = "자료 없음"
    if not isinstance(raw_is_missing, bool):
        return _precipitation_measurement(label, None, None, None, "invalid", True)
    is_missing = raw_is_missing
    value = _finite_mm(item.get("value_mm"))
    lower = _finite_mm(item.get("lower_bound_mm"))
    upper = _finite_mm(item.get("upper_bound_mm"))
    label_terms = _label_decimal_terms(label, qualifier, is_missing, value, lower, upper)
    range_label_order: int | None = None
    if qualifier == "range" and lower is not None and upper is not None:
        compact = re.sub(r"\s+", "", label)
        matched = re.fullmatch(r"(\d+(?:\.\d+)?)[~～-](\d+(?:\.\d+)?)(?:mm|㎜)?", compact, re.IGNORECASE)
        if matched:
            lower_term = _term_matching_value(matched.group(1), lower)
            upper_term = _term_matching_value(matched.group(2), upper)
            if lower_term is not None and upper_term is not None:
                range_label_order = _compare_decimal_terms(lower_term, upper_term)

    if is_missing:
        return _precipitation_measurement(label, None, lower, None, "missing", True)
    if qualifier == "invalid":
        return _precipitation_measurement(label, None, None, None, "invalid", True)
    if (
        qualifier == "none"
        and value == lower == upper == 0
        and label_terms["value_mm"] is not None
    ):
        return _precipitation_measurement(label, 0.0, 0.0, 0.0, "none", False)
    if (
        qualifier == "exact"
        and value is not None
        and lower == value
        and upper == value
        and label_terms["value_mm"] is not None
        and label_terms["lower_bound_mm"] is not None
        and label_terms["upper_bound_mm"] is not None
    ):
        return _precipitation_measurement(label, value, lower, upper, "exact", False)
    if (
        qualifier == "less_than"
        and value is None
        and lower == 0
        and upper is not None
        and upper > 0
        and label_terms["lower_bound_mm"] is not None
        and label_terms["upper_bound_mm"] is not None
    ):
        return _precipitation_measurement(label, None, 0.0, upper, "less_than", False)
    if (
        qualifier == "range"
        and value is None
        and lower is not None
        and upper is not None
        and lower <= upper
        and range_label_order != 1
        and label_terms["lower_bound_mm"] is not None
        and label_terms["upper_bound_mm"] is not None
    ):
        return _precipitation_measurement(label, None, lower, upper, "range", False)
    if (
        qualifier == "at_least"
        and value is None
        and lower is not None
        and upper is None
        and label_terms["lower_bound_mm"] is not None
    ):
        return _precipitation_measurement(label, None, lower, None, "at_least", False)
    return _precipitation_measurement(label, None, None, None, "invalid", True)


def aggregate_precipitation(measurements: list[dict]) -> dict:
    """슬롯별 강수 구조를 합산하되 불확실성·결측을 보존한다."""
    if not measurements:
        return _precipitation_measurement("자료 없음", None, None, None, "missing", True)
    normalized = [_sanitize_precipitation_measurement(item) for item in measurements]
    if any(_is_precipitation_aggregation_overflow(item) for item in normalized):
        return _precipitation_aggregation_overflow()

    upper_overflow_terms = [
        term
        for item in normalized
        if (term := _precipitation_upper_overflow_lower_term(item)) is not None
    ]
    ordinary = [
        item for item in normalized if not _is_precipitation_aggregation_upper_overflow(item)
    ]

    value_items = [item for item in ordinary if item["value_mm"] is not None]
    known_value_result = _sum_measurement_field(value_items, "value_mm") if value_items else None
    if value_items and known_value_result is None:
        return _precipitation_aggregation_overflow()

    lower_items = [item for item in ordinary if item["lower_bound_mm"] is not None]
    lower_terms = [_measurement_decimal_term(item, "lower_bound_mm") for item in lower_items]
    if any(term is None for term in lower_terms):
        return _precipitation_aggregation_overflow()
    all_lower_terms = upper_overflow_terms + [
        term for term in lower_terms if term is not None
    ]
    known_lower_result = _sum_decimal_terms(all_lower_terms) if all_lower_terms else None
    if all_lower_terms and known_lower_result is None:
        return _precipitation_aggregation_overflow()

    upper_items = [item for item in ordinary if item["upper_bound_mm"] is not None]
    known_upper_result = _sum_measurement_field(upper_items, "upper_bound_mm") if upper_items else None
    local_upper_overflow = bool(upper_items and known_upper_result is None)

    ordinary_missing = any(item["is_missing"] for item in ordinary)
    if ordinary_missing:
        if known_lower_result is None:
            known_lower = None
            label = "자료 없음"
        else:
            known_lower, known_lower_term = known_lower_result
            label = (
                f"최소 {_decimal_term_to_text(known_lower_term)}mm 확인 · 일부 자료 없음"
                if known_lower > 0
                else "일부 자료 없음"
            )
        return _precipitation_measurement(
            label,
            None,
            known_lower,
            None,
            "missing",
            True,
        )

    if known_lower_result is None:
        return _precipitation_aggregation_overflow()
    lower, lower_term = known_lower_result
    has_unknown_upper = any(item["upper_bound_mm"] is None for item in ordinary)
    if has_unknown_upper:
        return _precipitation_measurement(
            f"{_decimal_term_to_text(lower_term)}mm 이상",
            None,
            lower,
            None,
            "at_least",
            False,
        )

    if upper_overflow_terms or local_upper_overflow:
        return _precipitation_aggregation_upper_overflow(lower_term)

    exact_values = [item["value_mm"] for item in ordinary]
    if exact_values and all(value is not None for value in exact_values):
        total_result = _sum_measurement_field(ordinary, "value_mm")
        if total_result is None:
            return _precipitation_aggregation_overflow()
        total, total_term = total_result
        qualifier = "none" if total == 0 else "exact"
        label = "강수없음" if total == 0 else f"{_decimal_term_to_text(total_term)}mm"
        return _precipitation_measurement(
            label,
            total,
            total,
            total,
            qualifier,
            False,
        )

    upper_values = [item["upper_bound_mm"] for item in ordinary]
    upper_result = _sum_measurement_field(ordinary, "upper_bound_mm")
    if upper_values and all(value is not None for value in upper_values) and upper_result is None:
        return _precipitation_aggregation_upper_overflow(lower_term)
    if upper_result is None:
        return _precipitation_aggregation_overflow()
    upper, upper_term = upper_result
    qualifier = "less_than" if lower == 0 and any(item["qualifier"] == "less_than" for item in ordinary) else "range"
    label = (
        f"{_decimal_term_to_text(upper_term)}mm 미만"
        if qualifier == "less_than"
        else f"{_decimal_term_to_text(lower_term)}~{_decimal_term_to_text(upper_term)}mm"
    )
    return _precipitation_measurement(
        label,
        None,
        lower,
        upper,
        qualifier,
        False,
    )


_grid: dict | None = None

# 최신 법정주소는 weather_locations의 행안부 전수 색인에서 처리한다. 아래 1건은
# 2026-07 통합 전 시도명으로 저장된 기존 농장 프로필을 위한 호환 경로다.
WEATHER_LEGAL_DONG_ALIASES: dict[tuple[str, str, str], str] = {
    ("전라남도", "나주시", "토계동"): "송월동",
}


def _load_grid() -> dict:
    global _grid
    if _grid is None:
        with open(GRID_PATH, encoding="utf-8") as f:
            _grid = json.load(f)
    return _grid


def list_sido() -> list[str]:
    """현재 행정안전부 주소체계의 시도만 반환한다(이어도 등 비주소 지점 제외)."""
    return list_official_sido()


def list_sigungu(sido: str) -> list[str]:
    return list_official_sigungu(sido)


def list_dong(sido: str, sigungu: str) -> list[str]:
    return list_official_dong(sido, sigungu)


def list_ri(sido: str, sigungu: str, dong: str) -> list[str]:
    return list_official_ri(sido, sigungu, dong)


def search_grid(query: str, limit: int = 12) -> list[dict]:
    """현재 법정동·리와 익숙한 행정동 이름을 검색한다.

    검색 응답에는 법정동코드나 KMA nx/ny 같은 내부 식별자를 싣지 않는다.
    실제 격자는 조회 시 서버에서 지역명으로 다시 해석한다.
    """
    return search_locations(query, limit)


def lookup_grid(
    sido: str,
    sigungu: str = "",
    dong: str = "",
    ri: str = "",
    forecast_area: str = "",
) -> dict | None:
    """현재 법정주소 또는 기존 행정동 이름을 KMA 격자로 해석한다."""
    if sido and sigungu and dong:
        official = lookup_location(sido, sigungu, dong, ri, forecast_area)
        if official:
            return official
        if ri:
            return None

    tree = _load_grid()["tree"]
    sd = tree.get(sido)
    if not sd:
        return None
    if sigungu:
        sg = sd.get("sigungu", {}).get(sigungu)
        if not sg:
            return {"nx": sd["nx"], "ny": sd["ny"], "code": sd["code"], "label": sido, "grid_level": "sido", "is_representative": True}
        if dong:
            lookup_dong = WEATHER_LEGAL_DONG_ALIASES.get((sido, sigungu, dong), dong)
            dn = sg.get("dong", {}).get(lookup_dong)
            if dn:
                is_alias = lookup_dong != dong
                return {
                    "nx": dn["nx"],
                    "ny": dn["ny"],
                    "code": dn["code"],
                    "label": f"{sido} {sigungu} {lookup_dong}",
                    "requested_label": f"{sido} {sigungu} {dong}",
                    "grid_level": "dong",
                    "is_representative": is_alias,
                    "matched_as": "legal_dong_alias" if is_alias else "exact",
                }
        return {"nx": sg["nx"], "ny": sg["ny"], "code": sg["code"], "label": f"{sido} {sigungu}", "grid_level": "sigungu", "is_representative": True}
    return {"nx": sd["nx"], "ny": sd["ny"], "code": sd["code"], "label": sido, "grid_level": "sido", "is_representative": True}


def resolve_warning_region(sido: str, sigungu: str) -> dict[str, str]:
    """현재 주소명을 기상청 특보 통보문의 기반 지역명으로 변환한다."""
    return resolve_official_warning_region(sido, sigungu)


# ---------- 발표시각 계산 ----------

ULTRA_NCST_DELAY_MIN = 45  # 초단기실황이 실제 응답 가능해지는 보수적 지연
VILLAGE_DELAY_MIN = 15
VILLAGE_BASE_HOURS = [2, 5, 8, 11, 14, 17, 20, 23]


def _ultra_ncst_base(now: datetime) -> tuple[str, str]:
    """초단기실황 base (정시 발표). now-45분 보정."""
    t = now - timedelta(minutes=ULTRA_NCST_DELAY_MIN)
    return t.strftime("%Y%m%d"), f"{t.hour:02d}00"


def _ultra_fcst_base_candidates(now: datetime) -> list[tuple[str, str]]:
    """현재 발표분과 직전 발표분을 최신순으로 반환한다.

    공급자는 새 발표분이 준비되기 전에는 직전 발표분을 제공하지만, 새 발표분이
    준비된 뒤에는 한 시간 전 발표분에 ``03/NO_DATA``를 돌려줄 수 있다. 고정
    45분을 빼면 준비된 최신 발표분 대신 이미 내려간 직전 발표분을 고르게 되므로,
    두 후보를 최신순으로 조회하고 실제 데이터가 있는 첫 발표분을 사용한다.
    """
    first = now.replace(minute=30, second=0, microsecond=0)
    if now.minute < 30:
        first -= timedelta(hours=1)
    previous = first - timedelta(hours=1)
    return [
        (first.strftime("%Y%m%d"), first.strftime("%H30")),
        (previous.strftime("%Y%m%d"), previous.strftime("%H30")),
    ]


def _village_base(now: datetime) -> tuple[str, str]:
    t = now - timedelta(minutes=VILLAGE_DELAY_MIN)
    candidates = [h for h in VILLAGE_BASE_HOURS if h <= t.hour]
    if candidates:
        return t.strftime("%Y%m%d"), f"{candidates[-1]:02d}00"
    # 0~1시: 전날 23시 발표
    yesterday = (t - timedelta(days=1)).strftime("%Y%m%d")
    return yesterday, "2300"


# ---------- API 호출 ----------


class WeatherProviderError(RuntimeError):
    """기상청이 정상/자료없음 이외의 결과코드를 반환한 경우."""

    def __init__(self, result_code: str):
        self.result_code = result_code
        super().__init__(f"weather provider error ({result_code or 'unknown'})")


def _fetch(endpoint: str, params: dict) -> list[dict]:
    api_key = _get_api_key()
    if not api_key or "여기에" in api_key:
        return []
    full = {**params, "serviceKey": api_key, "dataType": "JSON", "pageNo": "1"}
    resp = get_with_retries(f"{BASE_URL}/{endpoint}", params=full, timeout=10)
    resp.raise_for_status()
    response = resp.json().get("response", {}) or {}
    header = response.get("header", {}) or {}
    result_code = str(header.get("resultCode") or "").strip()
    if result_code in {"03", "NO_DATA"}:
        return []
    if result_code and result_code not in {"0", "00"}:
        raise WeatherProviderError(result_code)
    body = response.get("body", {}) or {}
    items = body.get("items", {}) or {}
    rows = items.get("item", []) if isinstance(items, dict) else []
    return rows if isinstance(rows, list) else [rows]


def get_now(nx: int, ny: int) -> dict:
    """초단기실황 — 지금 이 시각의 관측값."""
    cache_key = f"now:{nx}:{ny}"
    cached = weather_cache.get(cache_key)
    if cached:
        return cached

    base_date, base_time = _ultra_ncst_base(datetime.now())
    items = _fetch("getUltraSrtNcst", {
        "numOfRows": "10",
        "base_date": base_date,
        "base_time": base_time,
        "nx": nx, "ny": ny,
    })
    if not items:
        return {"status": "no_data", "base_date": base_date, "base_time": base_time, "data": {}}

    data = {}
    for it in items:
        cat = it.get("category")
        v = it.get("obsrValue", "")
        if cat == "PTY":
            v = PTY_ULTRA.get(v, v)
        data[cat] = v

    result = {
        "status": "ok",
        "base_date": base_date,
        "base_time": base_time,
        "data": data,
    }
    weather_cache.set(cache_key, result)
    return result


def get_hourly(nx: int, ny: int) -> dict:
    """초단기예보 — 다음 6시간 시간별."""
    cache_key = f"hourly:{nx}:{ny}"
    cached = weather_cache.get(cache_key)
    if cached:
        return cached

    items: list[dict] = []
    candidates = _ultra_fcst_base_candidates(datetime.now())
    base_date, base_time = candidates[0]
    for candidate_date, candidate_time in candidates:
        base_date, base_time = candidate_date, candidate_time
        items = _fetch("getUltraSrtFcst", {
            "numOfRows": "200",
            "base_date": base_date,
            "base_time": base_time,
            "nx": nx, "ny": ny,
        })
        if items:
            break
    if not items:
        return {"status": "no_data", "base_date": base_date, "base_time": base_time, "items": []}

    by_time: dict[str, dict] = {}
    for it in items:
        ft = it.get("fcstTime", "")
        fd = it.get("fcstDate", "")
        if not ft or not fd:
            continue
        key = f"{fd}-{ft}"
        slot = by_time.setdefault(key, {"date": fd, "time": ft})
        cat = it.get("category")
        val = it.get("fcstValue", "")
        if cat == "SKY":
            slot["sky"] = SKY_STATUS.get(val, val)
        elif cat == "PTY":
            slot["pty"] = PTY_ULTRA.get(val, val)
        elif cat == "T1H":
            slot["temp"] = bounded_kma_value(val, -90, 60)
        elif cat == "REH":
            slot["humidity"] = bounded_kma_value(val, 0, 100)
        elif cat == "WSD":
            slot["wind"] = bounded_kma_value(val, 0, 100)
        elif cat == "RN1":
            slot["rain1h"] = val
            slot["rain1h_measurement"] = parse_precipitation(val)
        elif cat == "VEC":
            slot["vec"] = bounded_kma_value(val, 0, 360)
            slot["vec_label"] = vec_to_dir(slot["vec"])
        elif cat == "LGT":
            slot["lgt"] = val
            slot["lgt_label"] = lgt_to_label(val)

    for slot in by_time.values():
        if "rain1h_measurement" not in slot:
            measurement = parse_precipitation(None)
            slot["rain1h"] = None
            slot["rain1h_measurement"] = measurement

    sorted_slots = [by_time[k] for k in sorted(by_time)]
    result = {
        "status": "ok",
        "base_date": base_date,
        "base_time": base_time,
        "items": sorted_slots,
    }
    weather_cache.set(cache_key, result)
    return result


def get_daily(nx: int, ny: int) -> dict:
    """단기예보 — 향후 5일 일별 요약 (TMN/TMX/POP/대표 SKY·PTY/적설)."""
    cache_key = f"daily:{nx}:{ny}"
    cached = weather_cache.get(cache_key)
    if cached:
        return cached

    base_date, base_time = _village_base(datetime.now())
    items = _fetch("getVilageFcst", {
        "numOfRows": "1000",
        "base_date": base_date,
        "base_time": base_time,
        "nx": nx, "ny": ny,
    })
    if not items:
        return {"status": "no_data", "base_date": base_date, "base_time": base_time, "days": []}

    extended_date = extended_forecast_date(base_date, base_time)
    # 날짜 → 시간 → 슬롯
    by_date: dict[str, dict] = {}
    for it in items:
        fd = it.get("fcstDate", "")
        ft = it.get("fcstTime", "")
        cat = it.get("category")
        val = it.get("fcstValue", "")
        if not fd or not cat:
            continue
        day = by_date.setdefault(fd, {
            "date": fd, "tmn": None, "tmx": None,
            "sky_noon": None, "pty_noon": None,
            "temp_pm": None, "slots": {},
        })
        slot = day["slots"].setdefault(ft, {"time": ft})
        # 연장일 00시 칸은 전날 1시간 예보의 끝이라 아직 숫자다(10-02 실측: 00시 WSD 2.7, 03시부터 1·2 코드)
        extended = fd == extended_date and ft != "0000"
        if extended and cat in {"PCP", "SNO", "WSD"}:
            code = str(val).strip()
            if cat == "PCP":
                level = EXTENDED_RAIN_LEVEL.get(code)
                slot["rain_level"] = level
                slot["pcp_label"] = level or "강수없음"
                measurement = (
                    _precipitation_measurement(level, None, 0.1, None, "at_least", False)
                    if level else parse_precipitation("강수없음")
                )
                slot["pcp"] = measurement["value_mm"]
                slot["pcp_measurement"] = measurement
            elif cat == "SNO":
                slot["snow_level"] = EXTENDED_SNOW_LEVEL.get(code)
                slot["sno"] = slot["snow_level"] or "적설없음"
                slot["sno_cm"] = 0.0 if code in {"0", "적설없음"} else None
            else:
                slot["wind_level"] = EXTENDED_WIND_LEVEL.get(code)
                lower = EXTENDED_WIND_LOWER.get(code)
                if lower is not None:
                    slot["wsd"] = str(lower)
            continue

        if cat == "TMN":
            day["tmn"] = bounded_kma_value(val, -90, 60)
        elif cat == "TMX":
            day["tmx"] = bounded_kma_value(val, -90, 60)
        elif cat == "TMP":
            slot["temp"] = bounded_kma_value(val, -90, 60)
            if ft == "1500":
                day["temp_pm"] = slot["temp"]
        elif cat == "POP":
            slot["pop"] = bounded_kma_value(val, 0, 100)
        elif cat == "PCP":
            measurement = parse_precipitation(val)
            slot["pcp_label"] = val
            slot["pcp"] = measurement["value_mm"]
            slot["pcp_measurement"] = measurement
        elif cat == "REH":
            slot["reh"] = bounded_kma_value(val, 0, 100)
        elif cat == "WSD":
            slot["wsd"] = bounded_kma_value(val, 0, 100)
        elif cat == "VEC":
            slot["vec"] = bounded_kma_value(val, 0, 360)
            slot["vec_label"] = vec_to_dir(slot["vec"])
        elif cat == "SKY":
            slot["sky"] = SKY_STATUS.get(val, val)
            if ft == "1200":
                day["sky_noon"] = SKY_STATUS.get(val, val)
        elif cat == "PTY":
            slot["pty"] = PTY_SHORT.get(val, val)
            if ft == "1200":
                day["pty_noon"] = PTY_SHORT.get(val, val)
        elif cat == "SNO":
            slot["sno"] = val
            snow_cm = parse_snow_cm(val)
            if snow_cm is not None:
                slot["sno_cm"] = snow_cm

    days = []
    for fd in sorted(by_date.keys())[:5]:  # 2024-11-28부터 단기예보 최대 5일(연장일은 3시간 간격)
        d = by_date[fd]
        slot_list = [d["slots"][t] for t in sorted(d["slots"].keys())]
        for slot in slot_list:
            if "pcp_measurement" not in slot:
                measurement = parse_precipitation(None)
                slot["pcp_label"] = ""
                slot["pcp"] = None
                slot["pcp_measurement"] = measurement

        # 일별 집계
        temps = [float(s["temp"]) for s in slot_list if s.get("temp") not in (None, "")]
        pops = [int(s["pop"]) for s in slot_list if s.get("pop") not in (None, "")]
        rehs = [int(s["reh"]) for s in slot_list if s.get("reh") not in (None, "")]
        wsds = [float(s["wsd"]) for s in slot_list if s.get("wsd") not in (None, "")]
        pcp_measurements = [s["pcp_measurement"] for s in slot_list]

        if d["tmn"] is None and temps:
            d["tmn"] = str(round(min(temps)))
        if d["tmx"] is None and temps:
            d["tmx"] = str(round(max(temps)))

        d["pop_max"] = max(pops) if pops else None
        d["reh_avg"] = round(sum(rehs) / len(rehs)) if rehs else None
        d["wsd_avg"] = round(sum(wsds) / len(wsds), 1) if wsds else None
        d["wsd_max"] = round(max(wsds), 1) if wsds else None
        pcp_total_measurement = aggregate_precipitation(pcp_measurements)
        d["pcp_total"] = pcp_total_measurement["value_mm"]
        d["pcp_total_label"] = (
            "자료 없음"
            if _is_precipitation_aggregation_overflow(pcp_total_measurement)
            or _precipitation_upper_overflow_lower_term(pcp_total_measurement) is not None
            else pcp_total_measurement["label"]
        )
        d["pcp_total_measurement"] = pcp_total_measurement

        snow = [s["sno_cm"] for s in slot_list if s.get("sno_cm") is not None]
        d["sno_total_cm"] = round(sum(snow), 1) if snow else None
        if fd == extended_date:
            # 연장일은 양 대신 정도(약한 비·보통 눈·강한 바람)만 있다 — 가장 센 것 하나를 하루 값으로
            d["extended"] = True
            for field, order in (("rain_level", EXTENDED_RAIN_LEVEL), ("snow_level", EXTENDED_SNOW_LEVEL), ("wind_level", EXTENDED_WIND_LEVEL)):
                levels = [s.get(field) for s in slot_list if s.get(field)]
                ranks = list(order.values())
                d[field] = max(levels, key=ranks.index) if levels else None
            # 강수량 합계도 정도로만 — 코드가 하나라도 온 칸만 본다(마지막 21시 칸은 강수 코드가 비어 온다)
            coded = [s for s in slot_list if "rain_level" in s]
            if coded:
                total = (
                    _precipitation_measurement(d["rain_level"], None, 0.1, None, "at_least", False)
                    if d.get("rain_level") else parse_precipitation("강수없음")
                )
                d["pcp_total"] = total["value_mm"]
                d["pcp_total_label"] = total["label"]
                d["pcp_total_measurement"] = total

        d["slots"] = slot_list
        days.append(d)

    result = {
        "status": "ok",
        "base_date": base_date,
        "base_time": base_time,
        "days": days,
    }
    weather_cache.set(cache_key, result)
    return result


def get_weather_all(
    nx: int,
    ny: int,
    label: str = "",
    grid_level: str = "custom",
    is_representative: bool = False,
    requested_label: str | None = None,
    matched_as: str | None = None,
    forecast_area: str | None = None,
    resolved_from_multiple: bool = False,
) -> dict:
    """3개 엔드포인트를 병렬 호출해 한 번에 반환."""
    with ThreadPoolExecutor(max_workers=3) as pool:
        f_now = pool.submit(get_now, nx, ny)
        f_hourly = pool.submit(get_hourly, nx, ny)
        f_daily = pool.submit(get_daily, nx, ny)
        try:
            now = f_now.result()
        except Exception as e:
            now = {
                "status": "error",
                "message": safe_external_api_message(e, fallback="현재 날씨를 불러오지 못했습니다."),
                "data": {},
            }
        try:
            hourly = f_hourly.result()
        except Exception as e:
            hourly = {
                "status": "error",
                "message": safe_external_api_message(e, fallback="시간별 예보를 불러오지 못했습니다."),
                "items": [],
            }
        try:
            daily = f_daily.result()
        except Exception as e:
            daily = {
                "status": "error",
                "message": safe_external_api_message(e, fallback="일별 예보를 불러오지 못했습니다."),
                "days": [],
            }

    # 초단기예보에는 POP가 없으므로 같은 요청에서 이미 받은 단기예보 slot을
    # date/time으로 합쳐 시간별 강수확률을 보강한다. 추가 공급자 호출은 없다.
    pop_by_time = {
        (str(day.get("date") or ""), str(slot.get("time") or "")): slot.get("pop")
        for day in daily.get("days", [])
        for slot in day.get("slots", [])
        if slot.get("pop") is not None
    }
    if hourly.get("status") == "ok":
        hourly = {
            **hourly,
            "items": [
                {**item, "pop": pop_by_time.get((str(item.get("date") or ""), str(item.get("time") or "")))}
                for item in hourly.get("items", [])
            ],
        }

    api_key = _get_api_key()
    status = "ok" if (api_key and "여기에" not in api_key) else "error"
    return {
        "status": status,
        "label": label,
        "nx": nx,
        "ny": ny,
        "grid_level": grid_level,
        "is_representative": is_representative,
        "requested_label": requested_label,
        "matched_as": matched_as,
        "forecast_area": forecast_area,
        "resolved_from_multiple": resolved_from_multiple,
        "now": now,
        "hourly": hourly,
        "daily": daily,
    }
