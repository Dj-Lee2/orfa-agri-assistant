"""유기농업자재 공개 API.

Farmer-facing endpoints intentionally expose only low-risk summary fields.
They avoid representative names, phone numbers, detailed addresses, legal-dong
codes, and other internal/personally identifying fields from upstream APIs.
"""

from __future__ import annotations

import json
import os
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Query

from backend.api import price_store
from backend.api.cache import materials_cache

router = APIRouter(prefix="/api/organic", tags=["organic-public-data"])


MAX_ROWS = 20


def _compact(value: Any) -> str:
    return str(value or "").strip()


MATERIALS_SEARCH_SOURCE = "국립농산물품질관리원 유기농업자재 공시현황(일간 스냅샷)"


def _snapshot_material_public(item: dict[str, Any]) -> dict[str, Any]:
    """스냅샷 아이템 → 구 keyless 검색과 같은 공개 응답 형태(필드명 호환)."""
    return {
        "notice_id": _compact(item.get("disclosure_id")),
        "notice_number": _compact(item.get("disclosure_no")),
        "material_type": _compact(item.get("category")),
        "material_name": _compact(item.get("material_type")),
        "product_name": _compact(item.get("brand_name")),
        "company_name": _compact(item.get("producer")),
        "notice_registered_on": _compact(item.get("registered_at")),
        "notice_started_on": _compact(item.get("valid_from")),
        "public_status": "유기농업자재 공시·품질인증 공개자료",
    }


@router.get("/materials")
def search_organic_materials(
    q: str = Query(..., min_length=1, description="자재명, 상표명 또는 공시번호"),
    limit: int = Query(10, ge=1, le=MAX_ROWS),
) -> dict[str, Any]:
    """유기농업자재 공시 검색 — 일간 수집 스냅샷 기반.

    과거에는 농식품공공데이터포털 keyless 내보내기(getDataFile.do)를 요청 경로에서
    직접 호출했으나 수시 지연·장애가 잦았고, 검색어 필수 + 5,000건 초과 다운로드
    거부 로직 때문에 전량 조회도 불가능했다. 지금은 Grid OpenAPI 일간 스냅샷
    (아래 카탈로그와 같은 데이터)을 검색해 외부 의존 없이 응답한다.
    응답 형태(필드명)는 구 버전과 호환을 유지한다.
    """
    catalog = _materials_catalog()
    items: list[dict[str, Any]] = catalog["items"]
    if not items:
        return {
            "status": "snapshot_unavailable",
            "message": "유기농업자재 공시 데이터를 지금 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.",
            "query": q,
            "total_count": 0,
            "items": [],
            "source": MATERIALS_SEARCH_SOURCE,
        }

    query = q.strip().casefold()
    disclosure_query = bool(
        re.fullmatch(r"\s*(?:공시|품질인증)?\s*-?\s*\d+(?:\s*-\s*\d+){1,3}\s*", q)
    )
    has_digit = bool(re.search(r"\d", q))
    searched_by = "PBLNTF_NO" if disclosure_query else ("ALL" if has_digit else "PRODUCT_NM")
    matched: list[dict[str, Any]] = []
    for item in items:
        if disclosure_query:
            haystack = " ".join(
                _compact(item.get(field)) for field in ("disclosure_no", "disclosure_id")
            ).casefold()
        else:
            haystack = " ".join(
                _compact(item.get(field))
                for field in ("brand_name", "material_type", "producer", "disclosure_no", "disclosure_id")
            ).casefold()
        if query in haystack:
            matched.append(item)
    matched.sort(key=lambda x: x.get("registered_at") or "", reverse=True)

    return {
        "status": "ok",
        "source": MATERIALS_SEARCH_SOURCE,
        "searched_by": searched_by,
        "query": q,
        "limit": limit,
        "data_date": catalog.get("data_date", ""),
        "total_count": len(matched),
        "items": [_snapshot_material_public(item) for item in matched[:limit]],
        "display_note": "사용 가능 여부는 공시·품질인증 상태와 유효기간을 실제 제품 라벨과 함께 확인해야 합니다.",
    }


# ---------- 유기농업자재 공시 카탈로그 (일간 스냅샷) ----------
#
# 원천: 농식품공공데이터포털 「유기농업자재 공시현황」 Grid OpenAPI 전량 덤프.
# 일간 수집기(scripts/collect_organic_materials_snapshot.py)가 개인정보 필드
# (대표자명·사업장주소)를 뺀 스냅샷을 스냅샷 저장소(가격 스냅샷과 같은 루트)
# latest/organic-materials.json 에 쓰고, 여기서는 스냅샷 우선 → 저장소 내장
# 로컬 파일 폴백으로 읽는다(배포 없이 매일 갱신 + 우아한 열화).
# 용도(usage_type) 두 계열 모두 공시 유효기간·가격을 보유한다:
#   - soil: 토양개량 및 작물생육용
#   - pest: 병해충 관리용 — 구세대(연간 CSV) 스냅샷만 유효기간 없이
#     data_reference_date("기준일 현재 유효")를 실었다. 폴백 해석만 남긴다.

MATERIALS_SNAPSHOT_PATH = Path(__file__).resolve().parents[1] / "data" / "organic_materials_snapshot.json"
MATERIALS_SNAPSHOT_KIND = "organic-materials"
_MATERIALS_CACHE_KEY = "materials:catalog"
MATERIALS_CATALOG_MAX_LIMIT = 100
KST = timezone(timedelta(hours=9))

MATERIALS_SCOPE_LABELS = {
    "soil": "토양개량 및 작물생육용 공시자재",
    "pest": "병해충 관리용 공시자재",
    "all": "토양개량·작물생육 및 병해충 관리용 공시자재",
}

# 자재구분 6가지(친환경농어업법 시행규칙). Grid 원천의 category는 두 계열뿐이지만
# 공시번호 `공시-{기관}-{구분}-{일련}`의 구분 숫자가 법정 자재구분이다
# (NAQS 연간 CSV 2,598행 대조에서 100% 일치, 2026-10-22).
MATERIAL_KINDS: dict[str, tuple[str, str]] = {
    # 코드: (구분 숫자, 화면 이름)
    "soil-amend": ("1", "토양개량용"),
    "crop-growth": ("2", "작물생육용"),
    "soil-crop": ("3", "토양개량 및 작물생육용"),
    "disease": ("4", "병해관리용"),
    "insect": ("5", "충해관리용"),
    "disease-insect": ("6", "병해충관리용"),
}
_KIND_BY_DIGIT = {digit: code for code, (digit, _label) in MATERIAL_KINDS.items()}
_KIND_USAGE = {
    "soil-amend": "soil", "crop-growth": "soil", "soil-crop": "soil",
    "disease": "pest", "insect": "pest", "disease-insect": "pest",
}
_DISCLOSURE_KIND_RE = re.compile(r"공시-\d+-([1-6])-\d+")


def _read_local_materials_snapshot() -> dict[str, Any] | None:
    try:
        with MATERIALS_SNAPSHOT_PATH.open(encoding="utf-8") as f:
            payload = json.load(f)
    except Exception:  # noqa: BLE001 — 파일 부재·훼손이면 폴백 체인 종료
        return None
    if not isinstance(payload, dict) or not isinstance(payload.get("items"), list) or not payload["items"]:
        return None
    return payload


def _valid_materials_store_snapshot(payload: dict[str, Any]) -> bool:
    """Remote-updated materials snapshots must carry a dated official schema."""
    data_date = _compact(payload.get("data_date"))
    try:
        datetime.strptime(data_date, "%Y-%m-%d")
    except ValueError:
        return False
    if not _compact(payload.get("source")):
        return False
    items = payload.get("items")
    if not isinstance(items, list) or not items:
        return False
    for item in items:
        if not isinstance(item, dict):
            return False
        raw_usage = _compact(item.get("usage_type"))
        if not raw_usage:
            raw_usage = "pest" if "병해충" in _compact(item.get("category")) else "soil"
        if raw_usage not in {"soil", "pest"}:
            return False
        if not (_compact(item.get("disclosure_no")) or _compact(item.get("disclosure_id"))):
            return False
        if not (_compact(item.get("brand_name")) or _compact(item.get("material_type"))):
            return False
    return True


def _materials_catalog() -> dict[str, Any]:
    """카탈로그 스냅샷 — Storage 우선(TTL 캐시), 실패 시 저장소 내장본 폴백.

    성공 결과만 캐시한다 — 미수집·Storage 장애를 캐시하면 복구 뒤에도 TTL 동안
    낡은 화면이 유지된다. ORFA_PRICE_STORE_DISABLE 킬스위치는 Storage 경로만
    끄고 로컬 폴백은 남긴다(스냅샷 오염 시 저장소 내장본으로 즉시 복귀용).
    """
    cached = materials_cache.get(_MATERIALS_CACHE_KEY)
    if cached is not None:
        return cached
    if os.getenv("ORFA_PRICE_STORE_DISABLE", "").strip().lower() not in ("1", "true", "yes"):
        loaded = price_store.load_snapshot(MATERIALS_SNAPSHOT_KIND)
        if loaded:
            data, _saved_at = loaded
            if _valid_materials_store_snapshot(data):
                materials_cache.set(_MATERIALS_CACHE_KEY, data)
                return data
    local = _read_local_materials_snapshot()
    if local:
        materials_cache.set(_MATERIALS_CACHE_KEY, local)
        return local
    return {"data_date": "", "source": "", "items": []}


# ---------- 공시 상세 (국립농산물품질관리원 공시현황 조회, 일간 스냅샷) ----------
#
# 수집기 backend/scripts/collect_organic_details.py 가 latest/organic-details.json 에 쓴다.
# 카탈로그(Grid API)와 공시번호 키(`공시-기관-구분-일련`)로 잇는다. 없으면(수집 전·장애) 카탈로그만
# 예전처럼 동작한다 — 상세는 덧붙는 정보일 뿐 필수가 아니다.

DETAILS_SNAPSHOT_KIND = "organic-details"
_DETAILS_CACHE_KEY = "materials:details"
_DISCLOSURE_KEY_RE = re.compile(r"공시-\d+-\d+-\d+")
# 상세 스냅샷이 이보다 오래되면 '공시 해제' 판정에 쓰지 않는다(수집이 멈췄을 때 멀쩡한 자재를 숨기지 않게).
DETAILS_WITHDRAW_MAX_AGE_DAYS = 3
# 농관원 공시 목록에 없더라도 등재된 지 이 날수 안이면 해제로 보지 않는다(새 등재가 늦게 실리는 경우).
DETAILS_NEW_GRACE_DAYS = 7
DETAIL_PUBLIC_FIELDS = (
    "key", "disclosure_no", "kind_label", "brand_name", "material_name", "ingredients", "usage",
    "effect_detail", "display", "registration", "precautions", "note", "insurance", "producer",
    "contact", "factory_address", "agency", "registered_at", "valid_from", "valid_to", "price",
)


def _disclosure_key(value: Any) -> str:
    match = _DISCLOSURE_KEY_RE.search(_compact(value))
    return match.group(0) if match else _compact(value)


def _materials_details() -> dict[str, Any]:
    """{'data_date', 'items': {키: 상세}, 'withdrawn': set, 'active': set} — 없으면 빈 값."""
    cached = materials_cache.get(_DETAILS_CACHE_KEY)
    if cached is not None:
        return cached
    empty: dict[str, Any] = {"data_date": "", "source": "", "items": {}, "withdrawn": set(), "active": set()}
    if os.getenv("ORFA_PRICE_STORE_DISABLE", "").strip().lower() in ("1", "true", "yes"):
        return empty
    loaded = price_store.load_snapshot(DETAILS_SNAPSHOT_KIND)
    if not loaded:
        return empty
    data, _saved_at = loaded
    items = {
        _compact(item.get("key")): item
        for item in data.get("items", [])
        if isinstance(item, dict) and _compact(item.get("key"))
    }
    result = {
        "data_date": _compact(data.get("data_date")),
        "source": _compact(data.get("source")),
        "items": items,
        "withdrawn": {_compact(x) for x in data.get("withdrawn", []) if _compact(x)},
        "active": set(items),
    }
    materials_cache.set(_DETAILS_CACHE_KEY, result)
    return result


def _details_fresh(details: dict[str, Any], today: str) -> bool:
    try:
        collected = datetime.strptime(details.get("data_date", ""), "%Y-%m-%d")
        now = datetime.strptime(today, "%Y%m%d")
    except ValueError:
        return False
    return (now - collected).days <= DETAILS_WITHDRAW_MAX_AGE_DAYS


def _material_withdrawn(item: dict[str, Any], details: dict[str, Any], today: str) -> bool:
    """Grid API에는 유효로 남았지만 농관원 공시현황에서는 해제(기타 상태·목록에 없음)된 공시인지.

    2026-11-09 대조: Grid 유효 2,037 중 8건이 농관원 공시 목록에 없다 — 4건은 '기타'(취소 등) 상태, 4건은
    어느 상태에도 없음. 상세 스냅샷이 신선할 때만 판정하고, 막 등재된 공시는 봐준다.
    """
    if not details["active"] or not _details_fresh(details, today):
        return False
    key = _disclosure_key(item.get("disclosure_no"))
    if key in details["active"]:
        return False
    if key in details["withdrawn"]:
        return True
    registered = _compact(item.get("registered_at"))
    if len(registered) != 8:
        return False
    grace = (datetime.strptime(today, "%Y%m%d") - timedelta(days=DETAILS_NEW_GRACE_DAYS)).strftime("%Y%m%d")
    return registered < grace


def _detail_search_texts(detail: dict[str, Any] | None) -> tuple[str, list[str]]:
    """검색에 더할 상세 글 — (자재명·주성분, 사용 방법 줄마다 '작물 적용병해충')."""
    if not detail:
        return "", []
    parts = [_compact(detail.get("material_name"))]
    parts += [_compact(x.get("name")) for x in detail.get("ingredients", []) if isinstance(x, dict)]
    rows = [
        f"{_compact(row.get('crops'))} {_compact(row.get('pests'))}"
        for row in detail.get("usage", [])
        if isinstance(row, dict)
    ]
    return " ".join(p for p in parts if p), rows


def _query_matches(words: list[str], base: str, rows: list[str]) -> bool:
    """낱말이 모두 기본 글에 있거나, 사용 방법 한 줄(작물+병해충)과 기본 글을 합친 데 있어야 한다.

    '고추 탄저병'이 고추 줄의 탄저병만 잡게 — 고추는 다른 줄, 탄저병은 딸기 줄인 자재는 빼낸다.
    """
    if all(word in base for word in words):
        return True
    return any(all(word in f"{base} {row}".casefold() for word in words) for row in rows)


@router.get("/materials/detail")
def material_detail(
    key: str = Query(..., min_length=5, max_length=40, description="공시번호(예: 공시-2-5-365)"),
) -> dict[str, Any]:
    """공시 하나의 상세 — 주성분·작물별 사용 방법·효능·주의사항·연락처(국립농산물품질관리원 공시현황)."""
    details = _materials_details()
    detail = details["items"].get(_disclosure_key(key))
    if not detail:
        return {"status": "not_found", "key": key, "source": details.get("source", ""), "data_date": details.get("data_date", "")}
    return {
        "status": "ok",
        "source": details.get("source", ""),
        "data_date": details.get("data_date", ""),
        "has_usage": "usage" in detail,
        "item": {field: detail.get(field, [] if field in ("ingredients", "usage") else "") for field in DETAIL_PUBLIC_FIELDS},
    }


def _material_usage(item: dict[str, Any]) -> str:
    # 공시번호 구분 숫자가 있으면 그것이 우선이다 — 원천 category가 번호와 어긋난
    # 행이 있고(2026-10-22 유효 9건, 예: 메타알데하이드 '팽다이' 공시-3-5-059가
    # 토양개량 계열로 실림), NAQS 연간 CSV의 자재구분은 번호 쪽과 일치했다.
    kind = _material_kind(item)
    if kind:
        return _KIND_USAGE[kind]
    return "pest" if _compact(item.get("usage_type")) == "pest" else "soil"


def _material_kind(item: dict[str, Any]) -> str:
    """공시번호의 구분 숫자 → 자재구분 코드. 옛 번호 체계(`09-유기-…`·품질인증)는 빈 값."""
    match = _DISCLOSURE_KIND_RE.match(_compact(item.get("disclosure_no")))
    return _KIND_BY_DIGIT[match.group(1)] if match else ""


def _material_renewed_ahead(item: dict[str, Any], today: str) -> bool:
    """만료 전에 미리 갱신된 공시인지.

    Grid 원천은 공시 1건당 최신 유효기간만 싣는다. 기간 만료 전에 갱신되면
    새 기간(시작일이 미래)으로 덮여, 지금 유효한 자재가 '아직 시작 전'처럼 보인다.
    최초 등재일이 오늘 이전이고 새 기간 시작일이 미래면 지금 기간이 이어지는
    중으로 본다(2026-10-22 실측: 미래 시작 26건 모두 등재일이 과거, 강원대
    공시기관 목록에는 현재 유효로 올라 있음).
    """
    start = _compact(item.get("valid_from"))
    registered = _compact(item.get("registered_at"))
    return len(start) == 8 and start > today and len(registered) == 8 and registered <= today


def _material_is_valid(item: dict[str, Any], today: str) -> bool:
    start = _compact(item.get("valid_from"))
    end = _compact(item.get("valid_to"))
    if len(end) == 8:
        # Grid 원천 실기간 검사. 시작일이 비어 있는 극소수 행은 종료일만 본다.
        if today > end:
            return False
        return len(start) != 8 or start <= today or _material_renewed_ahead(item, today)
    if _material_usage(item) == "pest" and _compact(item.get("data_reference_date")):
        # 구세대(연간 CSV) pest 폴백: 유효기간 컬럼 없이 "데이터 기준일 현재
        # 유효" 건만 수록되므로 기준일 유효로 취급한다.
        return True
    return False


@router.get("/materials/catalog")
def browse_materials_catalog(
    q: str = Query("", description="상표명·자재명칭·제조업체·공시번호 검색"),
    valid_only: bool = Query(True, description="공시 유효기간 내 자재만"),
    usage: str = Query("soil", pattern="^(all|soil|pest)$", description="용도: soil=토양개량·작물생육, pest=병해충 관리, all=전체"),
    kind: str = Query(
        "",
        pattern="^(|soil-amend|crop-growth|soil-crop|disease|insect|disease-insect)$",
        description="자재구분(공시번호 구분 숫자): soil-amend=토양개량용, crop-growth=작물생육용, soil-crop=토양개량 및 작물생육용, disease=병해관리용, insect=충해관리용, disease-insect=병해충관리용",
    ),
    offset: int = Query(0, ge=0),
    limit: int = Query(30, ge=1, le=MATERIALS_CATALOG_MAX_LIMIT),
) -> dict[str, Any]:
    catalog = _materials_catalog()
    items: list[dict[str, Any]] = catalog["items"]
    today = datetime.now(KST).strftime("%Y%m%d")

    query = q.strip().casefold()
    matched: list[dict[str, Any]] = []
    scope_total = 0
    # 용도·자재구분 알약 옆 건수: 검색어와 유효 체크를 반영하고 용도·구분 선택과는 무관(2026-11 —
    # 예전엔 검색어를 무시해 '유황' 검색 결과 23건 옆에 '전체 2,037'이 붙어 서로 맞지 않았다).
    usage_counts = {"soil": 0, "pest": 0}
    kind_counts = {code: 0 for code in MATERIAL_KINDS}
    details = _materials_details()
    detail_items: dict[str, Any] = details["items"]
    for item in items:
        item_usage = _material_usage(item)
        item_kind = _material_kind(item)
        in_scope = (usage == "all" or item_usage == usage) and (not kind or item_kind == kind)
        if in_scope:
            scope_total += 1
        withdrawn = _material_withdrawn(item, details, today)
        is_valid = _material_is_valid(item, today) and not withdrawn
        if valid_only and not is_valid:
            continue
        detail = detail_items.get(_disclosure_key(item.get("disclosure_no")))
        if query:
            # 상세가 있으면 주성분·시험작물·적용병해충으로도 찾는다(예: '고추 탄저병', '님추출물').
            extra, rows = _detail_search_texts(detail)
            base = " ".join(
                [_compact(item.get(field)) for field in ("brand_name", "material_type", "producer", "disclosure_no")]
                + [extra]
            ).casefold()
            if not _query_matches(query.split(), base, rows):
                continue
        usage_counts[item_usage] += 1
        if item_kind:
            kind_counts[item_kind] += 1
        if not in_scope:
            continue
        matched.append({
            **item,
            "usage_type": item_usage,
            "material_kind": item_kind,
            "material_kind_label": MATERIAL_KINDS[item_kind][1] if item_kind else "",
            "renewed_ahead": is_valid and _material_renewed_ahead(item, today),
            "is_valid": is_valid,
            "withdrawn": withdrawn,
            "has_detail": bool(detail),
            "ingredients_summary": ", ".join(
                _compact(x.get("name")) for x in (detail or {}).get("ingredients", [])[:3] if isinstance(x, dict)
            ),
        })

    # 최신 등재 공시가 위로 오도록 정렬, 같으면(등재일 없는 pest 계열 포함) 상표명 가나다.
    matched.sort(key=lambda x: _compact(x.get("brand_name")))
    matched.sort(key=lambda x: x.get("registered_at") or "", reverse=True)
    page = matched[offset : offset + limit]

    # 구세대 스냅샷은 pest 계열만 별도 기준일(pest_data_date)을 가졌다.
    # 일간 스냅샷은 단일 원천이라 data_date 하나로 수렴한다.
    data_date = catalog.get("data_date", "")
    if usage == "pest":
        data_date = catalog.get("pest_data_date") or data_date
    return {
        "status": "ok" if items else "snapshot_unavailable",
        "data_date": data_date,
        "source": catalog.get("source", ""),
        "scope": MATERIALS_SCOPE_LABELS[usage],
        "usage": usage,
        "usage_counts": usage_counts,
        "kind": kind,
        "kind_counts": kind_counts,
        "kind_labels": {code: label for code, (_digit, label) in MATERIAL_KINDS.items()},
        "total": scope_total,
        "matched": len(matched),
        "offset": offset,
        "limit": limit,
        "has_more": offset + limit < len(matched),
        "items": page,
        "display_note": "실제 구매·사용 전 제품 라벨의 공시번호와 유효기간을 반드시 확인하세요.",
        "details_date": details.get("data_date", ""),
    }
