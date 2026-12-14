"""
국립농업과학원 비료사용처방 정보 API 클라이언트 (V2)
- 토양검정 지번코드(PNU) + 작물코드로 맞춤 처방량 조회
- 상세 처방 API: https://apis.data.go.kr/1390802/SoilEnviron_FrtlzrUse_V2
  · 벼(일반답, crop_Code=00000): getSoilFrtlzrExamRiceInfo (rice_Qlt_Code 필수)
  · 그 외 작물: getSoilFrtlzrExamInfo
- 작물코드표: 흙토람 작물코드 목록 API(SoilEnviron_cropInfo/getCropInfo) 원천을
  backend/api/data/frtlzr_crop_codes.json 으로 동기화해 사용
  (재동기화: python -m backend.scripts.sync_frtlzr_crop_codes)
- 응답형식: XML만 지원
"""
import json
import logging
import os
import re
from pathlib import Path
import requests
from urllib.parse import quote
from backend.api import safe_xml as ET
from backend.api.cache import fertilizer_cache
from backend.api.external_http import get_with_retries
from backend.api.public_errors import safe_external_api_message


logger = logging.getLogger(__name__)

PRESCRIPTION_BASE_URL = "https://apis.data.go.kr/1390802/SoilEnviron_FrtlzrUse_V2"
CROP_CODES_DATA_PATH = Path(__file__).with_name("data") / "frtlzr_crop_codes.json"

# V2 작물코드표 기준 벼(일반답). 벼 전용 오퍼레이션(getSoilFrtlzrExamRiceInfo)은
# 기술명세서상 이 코드만 허용한다(밭벼·염해답 벼는 일반 오퍼레이션 사용).
RICE_CROP_CODE = "00000"

# 가축분(퇴비) 혼합비율 기본값 — V2 기술명세서 Default (우분/돈분/계분/톱밥)
DEFAULT_ANIMIX_CATTL = 25
DEFAULT_ANIMIX_PIG = 14
DEFAULT_ANIMIX_CHICK = 26
DEFAULT_ANIMIX_SAWDUST = 21


def _load_crop_categories() -> dict[str, list[dict]]:
    """흙토람 작물코드 원천 스냅샷(frtlzr_crop_codes.json)에서 작물 코드표를 읽는다.

    2026-07 흙토람 비료처방 V2 개편으로 작물코드 체계가 전면 교체됐다.
    구 하드코딩 252 코드표는 원천과 어긋나 다른 작물 처방이 노출될 수 있어(F1)
    하드코딩 대신 원천 동기화 파일을 단일 소스로 사용한다.
    """
    try:
        data = json.loads(CROP_CODES_DATA_PATH.read_text(encoding="utf-8"))
        return {
            category["name"]: [
                {"code": crop["code"], "name": crop["name"]}
                for crop in category.get("crops", [])
            ]
            for category in data.get("categories", [])
        }
    except Exception:
        logger.exception("작물코드표 로드 실패: %s", CROP_CODES_DATA_PATH)
        return {}


CROP_CATEGORIES = _load_crop_categories()

# FrtlzrUse는 지번(PNU)에 따라 응답 가능 여부가 달라질 수 있어, 목록 단계에서는
# 기술명세서의 전체 작물을 노출하고 실제 조회 결과에서 “요청 데이터 없음”을 안내한다.
def _is_supported_crop(crop: dict) -> bool:
    return True

def _supported_crops_by_category() -> dict[str, list[dict]]:
    return {
        cat: [crop for crop in crops if _is_supported_crop(crop)]
        for cat, crops in CROP_CATEGORIES.items()
    }


def get_crop_categories() -> dict:
    """흙토람 작물코드 원천(getCropInfo) 기준 작물 카테고리 목록 반환."""
    supported = _supported_crops_by_category()
    return {
        "status": "ok",
        "categories": {
            cat: [c["name"] for c in crops]
            for cat, crops in supported.items()
            if crops
        },
        "source": "국립농업과학원 흙토람 작물코드 목록 API",
    }


def get_crop_list(category: str = "", keyword: str = "") -> dict:
    """작물 목록 조회 (카테고리 필터 + 키워드 검색)."""
    results = []
    normalized_keyword = keyword.strip()
    for cat, crops in _supported_crops_by_category().items():
        if category and cat != category:
            continue
        for crop in crops:
            if normalized_keyword and normalized_keyword not in crop["name"]:
                continue
            results.append({"code": crop["code"], "name": crop["name"], "category": cat})

    return {
        "status": "ok",
        "items": results,
        "source": "국립농업과학원 흙토람 작물코드 목록 API",
    }


def _find_crop_name(crop_code: str) -> str:
    for crops in CROP_CATEGORIES.values():
        for crop in crops:
            if crop["code"] == crop_code:
                return crop["name"]
    return crop_code


def _normalize_crop_name(value: str) -> str:
    """작물명 비교용 정규화 — 공백·괄호 표기 차이('벼(일반답)' vs '벼')를 흡수한다."""
    base = re.sub(r"\([^)]*\)", "", value or "")
    return re.sub(r"\s+", "", base)


def _crop_names_match(local_name: str, api_name: str) -> bool:
    a, b = _normalize_crop_name(local_name), _normalize_crop_name(api_name)
    if not a or not b:
        return True  # 비교 불능이면 차단하지 않는다(보수적)
    return a in b or b in a


def _is_zero_or_blank(value: str) -> bool:
    text = (value or "").strip()
    if not text:
        return True
    try:
        return float(text.replace(",", "")) == 0.0
    except ValueError:
        return False


def _build_prescription_url(
    pnu_code: str,
    crop_code: str,
    rice_qlt_code: str = "1",
    animix_ratio_cattl: int = DEFAULT_ANIMIX_CATTL,
    animix_ratio_pig: int = DEFAULT_ANIMIX_PIG,
    animix_ratio_chick: int = DEFAULT_ANIMIX_CHICK,
    animix_ratio_sawdust: int = DEFAULT_ANIMIX_SAWDUST,
) -> str:
    api_key = os.getenv("DATA_GO_KR_API_KEY", "")
    encoded_key = quote(api_key, safe='')
    endpoint = (
        "getSoilFrtlzrExamRiceInfo"
        if crop_code == RICE_CROP_CODE
        else "getSoilFrtlzrExamInfo"
    )
    url = (
        f"{PRESCRIPTION_BASE_URL}/{endpoint}"
        f"?serviceKey={encoded_key}"
        f"&PNU_Code={quote(pnu_code, safe='')}"
        f"&crop_Code={quote(crop_code, safe='')}"
        f"&animix_Ratio_Cattl={animix_ratio_cattl}"
        f"&animix_Ratio_Pig={animix_ratio_pig}"
        f"&animix_Ratio_Chick={animix_ratio_chick}"
        f"&animix_Ratio_Sawdust={animix_ratio_sawdust}"
    )
    if crop_code == RICE_CROP_CODE:
        url += f"&rice_Qlt_Code={quote(rice_qlt_code or '1', safe='')}"
    return url


def get_fertilizer_prescription(
    pnu_code: str,
    crop_code: str,
    rice_qlt_code: str = "1",
    animix_ratio_cattl: int = DEFAULT_ANIMIX_CATTL,
    animix_ratio_pig: int = DEFAULT_ANIMIX_PIG,
    animix_ratio_chick: int = DEFAULT_ANIMIX_CHICK,
    animix_ratio_sawdust: int = DEFAULT_ANIMIX_SAWDUST,
) -> dict:
    """토양검정 PNU + 작물코드로 상세 비료사용처방량을 조회한다."""
    if not pnu_code or len(pnu_code) != 19 or not pnu_code.isdigit():
        return {"status": "error", "message": "선택한 토양검정 필지 정보를 확인할 수 없습니다.", "item": None}
    if not crop_code:
        return {"status": "error", "message": "작물을 먼저 선택하세요.", "item": None}

    ratios = [animix_ratio_cattl, animix_ratio_pig, animix_ratio_chick, animix_ratio_sawdust]
    if any(r < 0 or r > 99 for r in ratios):
        return {"status": "error", "message": "가축분혼합비율은 0~99 사이여야 합니다.", "item": None}

    cache_key = (
        f"fert:prescription:v2:{pnu_code}:{crop_code}:{rice_qlt_code}"
        f":{animix_ratio_cattl}:{animix_ratio_pig}:{animix_ratio_chick}:{animix_ratio_sawdust}"
    )
    cached = fertilizer_cache.get(cache_key)
    if cached:
        return cached

    api_key = os.getenv("DATA_GO_KR_API_KEY", "")
    if not api_key or "여기에" in api_key:
        return {"status": "error", "message": "비료사용처방 자료가 연결되지 않았습니다.", "item": None}

    try:
        url = _build_prescription_url(
            pnu_code,
            crop_code,
            rice_qlt_code,
            animix_ratio_cattl,
            animix_ratio_pig,
            animix_ratio_chick,
            animix_ratio_sawdust,
        )
        resp = get_with_retries(url, timeout=15)
        resp.raise_for_status()

        root = ET.fromstring(resp.text)
        common_error_code = _get_text(root, ".//returnReasonCode")
        common_error_message = (
            _get_text(root, ".//returnAuthMsg")
            or _get_text(root, ".//errMsg")
            or common_error_code
        )
        if common_error_code:
            return {
                "status": "error",
                "code": common_error_code,
                "message": safe_external_api_message(
                    common_error_message,
                    fallback="공공데이터포털 인증 또는 게이트웨이 오류로 비료처방 자료를 조회하지 못했습니다.",
                ),
                "item": None,
                "source": "국립농업과학원 비료사용처방 정보 API",
            }

        result_code = _get_text(root, ".//result_Code")
        result_msg = _get_text(root, ".//result_Msg")

        if result_code and result_code != "200":
            status = "unsupported" if result_code == "301" or "요청 데이터 없음" in result_msg else "error"
            fallback_message = (
                "요청 데이터 없음: 선택한 토양검정 지번과 작물 조합의 처방 자료가 없습니다."
                if status == "unsupported"
                else "비료사용처방 API 조회 실패"
            )
            result = {
                "status": status,
                "code": result_code,
                "message": safe_external_api_message(result_msg, fallback=fallback_message),
                "item": None,
                "source": "국립농업과학원 비료사용처방 정보 API",
            }
            fertilizer_cache.set(cache_key, result)
            return result

        item = root.find(".//item")
        if item is None:
            result = {
                "status": "unsupported",
                "message": "요청 데이터 없음: 선택한 토양검정 지번과 작물 조합의 처방 자료가 없습니다.",
                "item": None,
                "source": "국립농업과학원 비료사용처방 정보 API",
            }
            fertilizer_cache.set(cache_key, result)
            return result

        # ── 데이터 품질 가드 (2026-07-22 API 감사 F1/F2) ──────────────────────
        # F1: 흙토람 작물코드 개편으로 로컬 코드표와 원천 코드표가 어긋날 수 있다.
        #     실증: crop_Code=01005(로컬 표 '콩') → 응답 crop_Nm '노니'(나주 실필지),
        #     표준사용량 API는 같은 코드를 '맥주보리(도복강)'로 반환. 응답 작물명이
        #     요청 작물명과 다르면 다른 작물의 처방일 수 있어 노출을 차단한다.
        api_crop_name = _get_text(item, "crop_Nm")
        local_crop_name = _find_crop_name(crop_code)
        if api_crop_name and local_crop_name and not _crop_names_match(local_crop_name, api_crop_name):
            logger.warning(
                "비료처방 작물명 불일치: code=%s 로컬='%s' 원천='%s' — 코드표 재동기화 필요",
                crop_code, local_crop_name, api_crop_name,
            )
            result = {
                "status": "unsupported",
                "code": "crop_name_mismatch",
                "message": (
                    f"작물 코드 확인 필요: '{local_crop_name}' 처방을 요청했지만 원천이 "
                    f"'{api_crop_name}' 자료를 반환했습니다. 잘못된 처방 노출을 막기 위해 "
                    "표시하지 않습니다. 흙토람(soil.rda.go.kr)에서 직접 확인해 주세요."
                ),
                "item": None,
                "source": "국립농업과학원 비료사용처방 정보 API",
            }
            fertilizer_cache.set(cache_key, result)
            return result

        # F2: 처방 수치 전부가 0/빈값인데 정상코드(200)로 오는 조합이 있다(실증).
        #     0kg 처방서를 정상처럼 보여주지 않도록 자료 없음으로 안내한다.
        core_values = [
            _get_text(item, tag)
            for tag in ("pre_Fert_N", "pre_Fert_P", "pre_Fert_K", "post_Fert_N", "post_Fert_P", "post_Fert_K")
        ]
        if core_values and all(_is_zero_or_blank(value) for value in core_values):
            result = {
                "status": "unsupported",
                "code": "all_zero_prescription",
                "message": (
                    "원천이 모든 처방 수치를 0으로 반환했습니다. 이 필지·작물 조합은 "
                    "처방 자료가 없는 것으로 판단해 표시하지 않습니다."
                ),
                "item": None,
                "source": "국립농업과학원 비료사용처방 정보 API",
            }
            fertilizer_cache.set(cache_key, result)
            return result

        result = {
            "status": "ok",
            "source": "국립농업과학원 비료사용처방 정보 API",
            "unit": "kg/10a",
            "item": {
                "pnu_code": _get_text(item, "pnu_Code") or pnu_code,
                "address": _get_text(item, "addr"),
                "crop_code": _get_text(item, "crop_Code") or crop_code,
                "crop_name": _get_text(item, "crop_Nm") or _find_crop_name(crop_code),
                "rice_qlt_code": _get_text(item, "rice_Qlt_Code") or (rice_qlt_code if crop_code == RICE_CROP_CODE else ""),
                "rice_qlt_name": _get_text(item, "rice_Qlt_Nm"),
                "pre_n": _get_text(item, "pre_Fert_N"),
                "pre_p": _get_text(item, "pre_Fert_P"),
                "pre_k": _get_text(item, "pre_Fert_K"),
                "post_n": _get_text(item, "post_Fert_N"),
                "post_p": _get_text(item, "post_Fert_P"),
                "post_k": _get_text(item, "post_Fert_K"),
                "compost_cattl": _get_text(item, "pre_Compost_Cattl"),
                "compost_pig": _get_text(item, "pre_Compost_Pig"),
                "compost_chick": _get_text(item, "pre_Compost_Chick"),
                "compost_mix": _get_text(item, "pre_Compost_Mix"),
                "animix_ratio_cattl": str(animix_ratio_cattl),
                "animix_ratio_pig": str(animix_ratio_pig),
                "animix_ratio_chick": str(animix_ratio_chick),
                "animix_ratio_sawdust": str(animix_ratio_sawdust),
            },
        }
        fertilizer_cache.set(cache_key, result)
        return result

    except ET.ParseError as e:
        message = safe_external_api_message(e, fallback="비료 처방 응답을 읽지 못했습니다.")
        return {"status": "error", "message": message, "item": None}
    except requests.exceptions.HTTPError as e:
        if e.response is not None and e.response.status_code == 429:
            return {"status": "error", "message": "일별 API 트래픽 제한 초과 (자정 이후 초기화)", "item": None}
        message = safe_external_api_message(e, fallback="비료 처방 자료 조회 중 오류가 발생했습니다.")
        return {"status": "error", "message": message, "item": None}
    except Exception as e:
        message = safe_external_api_message(e, fallback="비료 처방 자료 조회 중 오류가 발생했습니다.")
        return {"status": "error", "message": message, "item": None}


def _get_text(element, tag: str) -> str:
    el = element.find(tag)
    return el.text.strip() if el is not None and el.text else ""


