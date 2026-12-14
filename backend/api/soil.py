"""
국립농업과학원 토양검정 화학성 정보V2 API 클라이언트
- 법정동/리별 토양검정 화학성 목록 조회 (getSoilExamList)
- API: https://apis.data.go.kr/1390802/SoilEnviron/SoilExam/V2
- 응답형식: XML만 지원
"""
import json
import os
import re
from functools import lru_cache
from pathlib import Path
from urllib.parse import quote
from backend.api import safe_xml as ET
from backend.api.cache import soil_cache
from backend.api.external_http import get_with_retries
from backend.api.public_errors import safe_external_api_message


BASE_URL = "https://apis.data.go.kr/1390802/SoilEnviron/SoilExam/V2/getSoilExamList"
SOIL_API_PAGE_SIZE_MAX = 200
SOIL_FETCH_ALL_MAX_PAGES = 25
SOIL_STDG_ALIASES_PATH = Path(__file__).parent / "data" / "soil_stdg_aliases.json"


@lru_cache(maxsize=1)
def _soil_stdg_aliases() -> dict[str, str]:
    try:
        payload = json.loads(SOIL_STDG_ALIASES_PATH.read_text())
        aliases = payload.get("aliases") if isinstance(payload, dict) else None
        if isinstance(aliases, dict):
            return {str(key): str(value) for key, value in aliases.items()}
    except (OSError, ValueError, TypeError):
        pass
    return {}


def resolve_soil_stdg_cd(stdg_cd: str) -> str:
    """현재 코드에 대응하는 개편 전 코드(없으면 그대로)."""
    return _soil_stdg_aliases().get(stdg_cd, stdg_cd)


def soil_provider_codes(stdg_cd: str) -> list[str]:
    """제공처에 물어볼 법정동코드 순서 — 현재 코드 먼저, 자료가 없으면 개편 전 코드.

    2026-07 전남·광주 통합 직후 SoilEnviron은 개편 전 코드(46·29)만 받았지만,
    2026-10 실측으로는 현재 코드(12)로만 자료가 나온다. 제공처 전환 시점이 다시
    어긋나도 끊기지 않게 두 코드를 차례로 시도한다.
    """
    legacy = resolve_soil_stdg_cd(stdg_cd)
    return [stdg_cd] if legacy == stdg_cd else [stdg_cd, legacy]


SOIL_NO_DATA_CODE = "301"
SOIL_NO_DATA_MESSAGE = "이 지역에 등록된 토양검정 자료가 없습니다."

# 경지구분 코드
EXAM_TYPE_MAP = {
    "1": "논",
    "2": "밭",
    "3": "시설재배지",
    "4": "과수원",
    "5": "간척지(논)",
    "6": "간척지(밭)",
    "7": "임야",
    "8": "기타",
}


def derive_pnu_code(stdg_cd: str, address: str) -> str:
    """법정동코드와 지번주소 끝의 본번/부번으로 19자리 PNU를 구성한다.

    SoilExam V2의 법정동/리 목록 API는 PNU_Cd를 내려주지 않지만,
    FrtlzrUse 처방 API는 PNU_Code를 요구한다.
    PNU = 법정동코드 10자리 + 산/일반 1자리(일반=1, 산=2) + 본번 4자리 + 부번 4자리.
    """
    if not stdg_cd or len(stdg_cd) != 10 or not stdg_cd.isdigit():
        return ""
    tail_match = re.search(r"(?:^|\s)(산\s*)?(\d+)(?:-(\d+))?(?:\s*번지)?\s*$", address or "")
    if not tail_match:
        return ""
    mountain_flag = "2" if tail_match.group(1) else "1"
    main_raw = tail_match.group(2)
    sub_raw = tail_match.group(3) or "0"
    if len(main_raw) > 4 or len(sub_raw) > 4:
        return ""
    main_no = main_raw.zfill(4)
    sub_no = sub_raw.zfill(4)
    return f"{stdg_cd}{mountain_flag}{main_no}{sub_no}"


def get_soil_by_region(stdg_cd: str, page_size: int = 50, page_no: int = 1) -> dict:
    """법정동코드로 토양검정 화학성 목록 조회"""
    cache_key = f"soil:{stdg_cd}:{page_size}:{page_no}"
    cached = soil_cache.get(cache_key)
    if cached:
        return cached

    api_key = os.getenv("DATA_GO_KR_API_KEY", "")
    if not api_key or "여기에" in api_key:
        return {
            "status": "error",
            "stdg_cd": stdg_cd,
            "message": "토양검정 자료가 연결되지 않았습니다.",
            "total": 0,
            "page_no": page_no,
            "items": [],
        }

    encoded_key = quote(api_key, safe='')
    candidates = soil_provider_codes(stdg_cd)
    result: dict = {}
    for provider_stdg_cd in candidates:
        url = f"{BASE_URL}?serviceKey={encoded_key}&Page_Size={page_size}&Page_No={page_no}&STDG_CD={provider_stdg_cd}"
        result = _fetch_soil_page(url, stdg_cd, provider_stdg_cd, page_no)
        if result.get("code") != SOIL_NO_DATA_CODE:
            break

    if result.get("code") == SOIL_NO_DATA_CODE:
        # 제공처의 '요청 데이터 없음'은 장애가 아니라 빈 결과다 — 화면은 '자료 없음'으로 안내한다.
        result = {
            "status": "ok",
            "code": SOIL_NO_DATA_CODE,
            "message": SOIL_NO_DATA_MESSAGE,
            "stdg_cd": stdg_cd,
            "total": 0,
            "page_no": page_no,
            "items": [],
        }
    if result.get("status") == "ok":
        soil_cache.set(cache_key, result)
    return result


def _fetch_soil_page(url: str, stdg_cd: str, provider_stdg_cd: str, page_no: int) -> dict:
    try:
        resp = get_with_retries(url, timeout=15)
        resp.raise_for_status()

        root = ET.fromstring(resp.text)

        common_error_code = _get_text(root, ".//returnReasonCode")
        common_error_message = (
            _get_text(root, ".//returnAuthMsg")
            or _get_text(root, ".//returnReasonCode")
            or _get_text(root, ".//errMsg")
        )
        if common_error_code:
            return {
                "status": "error",
                "code": common_error_code,
                "message": safe_external_api_message(
                    common_error_message,
                    fallback="공공데이터포털 인증 또는 게이트웨이 오류로 토양검정 자료를 조회하지 못했습니다.",
                ),
                "items": [],
            }

        # 결과 코드 확인
        result_code = _get_text(root, ".//Result_Code")
        result_msg = _get_text(root, ".//Result_Msg")
        total_count = _get_text(root, ".//Total_Count")

        if result_code and result_code not in ("200", "20"):
            message = safe_external_api_message(
                result_msg,
                fallback="토양검정 자료 조회 중 오류가 발생했습니다.",
            )
            return {"status": "error", "code": result_code, "message": message, "items": []}

        # 아이템 파싱
        items_el = root.findall(".//item")
        items = []
        for item in items_el:
            address = _get_text(item, "PNU_Nm") or _get_text(item, "Pnu_Nm")
            item_stdg_cd = _get_text(item, "Stdg_Cd") or provider_stdg_cd
            items.append({
                "pnu_code": _get_text(item, "PNU_Cd") or derive_pnu_code(item_stdg_cd, address),
                "stdg_cd": item_stdg_cd,
                "address": address,
                "year": _get_text(item, "Any_Year"),
                "exam_day": _get_text(item, "Exam_Day"),
                "exam_type": EXAM_TYPE_MAP.get(_get_text(item, "Exam_Type"), _get_text(item, "Exam_Type")),
                "acid": _get_text(item, "ACID"),
                "vldpha": _get_text(item, "VLDPHA"),
                "vldsia": _get_text(item, "VLDSIA"),
                "om": _get_text(item, "OM"),
                "mg": _get_text(item, "POSIFERT_MG"),
                "k": _get_text(item, "POSIFERT_K"),
                "ca": _get_text(item, "POSIFERT_CA"),
                "elcd": _get_text(item, "ELCD"),
            })

        return {
            "status": "ok",
            "stdg_cd": stdg_cd,
            "total": int(total_count) if total_count else len(items),
            "page_no": page_no,
            "items": items,
        }

    except ET.ParseError as e:
        message = safe_external_api_message(e, fallback="토양검정 응답을 읽지 못했습니다.")
        return {"status": "error", "message": message, "items": []}
    except Exception as e:
        message = safe_external_api_message(e, fallback="토양검정 자료 조회 중 오류가 발생했습니다.")
        return {"status": "error", "message": message, "items": []}


def get_all_soil_by_region(
    stdg_cd: str,
    page_size: int = SOIL_API_PAGE_SIZE_MAX,
    max_pages: int = SOIL_FETCH_ALL_MAX_PAGES,
) -> dict:
    """법정동/리 단위 조회 결과를 페이지 단위로 모아 필지 목록 전체를 반환한다.

    공공데이터 SoilExam V2는 한 번에 200건까지 안정적으로 반환한다.
    ORFA 화면은 농민이 실제 필지를 골라야 하므로 기본 50건 첫 페이지만
    보여주지 않고 200건 단위로 필요한 페이지를 이어서 수집한다.
    """
    safe_page_size = min(max(1, int(page_size or SOIL_API_PAGE_SIZE_MAX)), SOIL_API_PAGE_SIZE_MAX)
    safe_max_pages = max(1, int(max_pages or SOIL_FETCH_ALL_MAX_PAGES))
    cache_key = f"soil-all:{stdg_cd}:{safe_page_size}:{safe_max_pages}"
    cached = soil_cache.get(cache_key)
    if cached:
        return cached

    first_page = get_soil_by_region(stdg_cd, safe_page_size, 1)
    status = first_page.get("status")
    items = list(first_page.get("items") or [])
    total = _to_int(first_page.get("total"), len(items))

    if status == "error" or not items or total <= len(items):
        result = {
            **first_page,
            "total": total,
            "page_no": 1,
            "page_size": safe_page_size,
            "pages_fetched": 1,
            "fetched_count": len(items),
            "partial": False,
            "has_more": False,
            "items": items,
        }
        soil_cache.set(cache_key, result)
        return result

    page_no = 1
    while len(items) < total and page_no < safe_max_pages:
        page_no += 1
        next_page = get_soil_by_region(stdg_cd, safe_page_size, page_no)
        if next_page.get("status") == "error":
            result = {
                **next_page,
                "status": "error",
                "total": total,
                "page_no": 1,
                "page_size": safe_page_size,
                "pages_fetched": page_no - 1,
                "fetched_count": len(items),
                "partial": bool(items),
                "has_more": len(items) < total,
                "items": items,
                "message": next_page.get("message") or "토양검정 다음 페이지를 불러오지 못했습니다.",
            }
            soil_cache.set(cache_key, result)
            return result

        page_items = list(next_page.get("items") or [])
        if not page_items:
            break
        items.extend(page_items)
        if len(page_items) < safe_page_size:
            break

    partial = len(items) < total
    result = {
        **first_page,
        "status": "partial" if partial else "ok",
        "total": total,
        "page_no": 1,
        "page_size": safe_page_size,
        "pages_fetched": page_no,
        "fetched_count": len(items),
        "partial": partial,
        "has_more": partial,
        "items": items,
    }
    if partial:
        result["message"] = (
            f"토양검정 전체 {total}건 중 {len(items)}건까지만 안전 한도 내에서 불러왔습니다. "
            "정확한 필지 선택은 비료 페이지에서 지역을 더 좁혀 확인해 주세요."
        )
    soil_cache.set(cache_key, result)
    return result


def _to_int(value, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _get_text(element, tag: str) -> str:
    el = element.find(tag)
    return el.text.strip() if el is not None and el.text else ""


