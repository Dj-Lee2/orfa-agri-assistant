"""
KAMIS 농산물유통정보 API 클라이언트
- 일반 농산물 도매/소매 가격 (부류별)
- 친환경 농산물 가격
- API 문서: https://www.kamis.or.kr/customer/reference/openapi_list.do
"""
import os
import ssl
import json
import logging
import re
import time
import requests
from collections import Counter, defaultdict
from pathlib import Path
from datetime import datetime, timedelta, timezone
from concurrent.futures import ThreadPoolExecutor
from requests.adapters import HTTPAdapter
from backend.api.cache import price_cache
from backend.api import price_store
from backend.api.external_http import get_with_retries
from backend.api.public_errors import safe_external_api_message

logger = logging.getLogger(__name__)

_KST = timezone(timedelta(hours=9))


def _now_kst() -> datetime:
    try:
        current = datetime.now(_KST)
    except TypeError:
        # Deterministic test clocks in this module historically expose now()
        # without the optional timezone argument.
        current = datetime.now()
    if current.tzinfo is None:
        return current.replace(tzinfo=_KST)
    return current.astimezone(_KST)


KAMIS_BASE_URL = "https://www.kamis.or.kr/service/price/xml.do"
KAMIS_REQUEST_TIMEOUT_SECONDS = 10
KAMIS_LIVE_BUDGET_SECONDS = 60


class _KamisSSLAdapter(HTTPAdapter):
    """KAMIS 전용 TLS 완화 어댑터.

    일부 KAMIS 서버 암호군과 호환하기 위해 OpenSSL 보안 레벨만 낮춘다.
    인증서 검증과 호스트명 검증은 유지해 p_cert_key/id가 MITM에 노출되지
    않도록 한다.
    """

    def init_poolmanager(self, *args, **kwargs):
        ctx = ssl.create_default_context()
        ctx.set_ciphers("DEFAULT:@SECLEVEL=1")
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        kwargs["ssl_context"] = ctx
        return super().init_poolmanager(*args, **kwargs)


def _get_session() -> requests.Session:
    s = requests.Session()
    s.mount("https://www.kamis.or.kr/", _KamisSSLAdapter())
    return s


def _safe_kamis_log_message(exc: Exception) -> str:
    safe_message = safe_external_api_message(exc, fallback="upstream request failed")
    return f"{type(exc).__name__}: {safe_message}"

# API 실패 시 폴백용 마지막 성공 데이터
# 메모리 + 파일 스냅샷을 함께 써서 프로세스 재시작 뒤에도 최근 정상 가격을 보여준다.
_last_success: dict[str, dict] = {}
PRICE_SNAPSHOT_DIR_ENV = "ORFA_PRICE_SNAPSHOT_DIR"
PRICE_SNAPSHOT_MESSAGE = "마지막 정상 수신 가격 스냅샷입니다. KAMIS 원천 연결이 복구되면 다시 불러오기로 최신 가격을 확인해 주세요."


def _price_snapshot_dir() -> Path:
    """가격 API 마지막 성공 스냅샷 저장 경로."""
    configured = os.getenv(PRICE_SNAPSHOT_DIR_ENV, "").strip()
    if configured:
        return Path(configured).expanduser()
    return Path(os.getenv("TMPDIR", "/tmp")) / "orfa-price-snapshots"


def _price_snapshot_path(cache_key: str) -> Path:
    safe_key = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in cache_key)
    return _price_snapshot_dir() / f"{safe_key}.json"


def _write_price_snapshot(cache_key: str, data: dict) -> None:
    """마지막 정상 가격 응답을 파일로 저장한다. 실패해도 API 응답 자체는 막지 않는다."""
    try:
        path = _price_snapshot_path(cache_key)
        path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "cache_key": cache_key,
            "saved_at": _now_kst().isoformat(timespec="seconds"),
            "data": data,
        }
        tmp_path = path.with_suffix(".tmp")
        tmp_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        tmp_path.replace(path)
    except Exception as e:
        logger.warning("가격 스냅샷 저장 실패(%s): %s", cache_key, e)


def _read_price_snapshot(cache_key: str) -> tuple[dict, str] | None:
    """파일에 저장된 마지막 정상 가격 응답을 읽는다."""
    try:
        path = _price_snapshot_path(cache_key)
        if not path.exists():
            return None
        payload = json.loads(path.read_text(encoding="utf-8"))
        if payload.get("cache_key") != cache_key:
            return None
        data = payload.get("data")
        if not isinstance(data, dict) or not data.get("items"):
            return None
        return data, str(payload.get("saved_at") or "")
    except Exception as e:
        logger.warning("가격 스냅샷 읽기 실패(%s): %s", cache_key, e)
        return None


def _cached_price_response(data: dict, source: str, saved_at: str = "") -> dict:
    response = {
        **data,
        "status": "cached",
        "cache_source": source,
        "message": PRICE_SNAPSHOT_MESSAGE,
    }
    if saved_at:
        response["cache_saved_at"] = saved_at
    return response


def _get_price_fallback(cache_key: str) -> dict | None:
    memory_fallback = _last_success.get(cache_key)
    if memory_fallback and memory_fallback.get("items"):
        return _cached_price_response(memory_fallback, "memory")

    file_fallback = _read_price_snapshot(cache_key)
    if file_fallback:
        data, saved_at = file_fallback
        _last_success[cache_key] = data
        return _cached_price_response(data, "file", saved_at)
    return None


def _remember_price_success(cache_key: str, data: dict) -> None:
    _last_success[cache_key] = data
    _write_price_snapshot(cache_key, data)

# 부류 코드 — 수산물(600)은 유기농업 포털 범위 밖이라 조회하지 않는다(형님 결정 2026-07-06).
CATEGORIES = {
    "100": "식량작물",
    "200": "채소류",
    "300": "특용작물",
    "400": "과일류",
    "500": "축산물",
}


DEFAULT_DAILY_BACKFILL_DAYS = 7
DEFAULT_ECO_STALE_DAYS = 14
DEFAULT_TREND_DAYS = 90


def _env_int(name: str, default: int, minimum: int, maximum: int) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return max(minimum, min(int(raw), maximum))
    except ValueError:
        logger.warning("%s 값이 정수가 아니어서 기본값을 사용합니다: %s", name, raw)
        return default


def _get_daily_backfill_days() -> int:
    """관행 일일가격 최신/전일 값이 비었을 때 되짚어 볼 최근 조회일 수."""
    return _env_int("KAMIS_DAILY_BACKFILL_DAYS", DEFAULT_DAILY_BACKFILL_DAYS, 0, 14)


def _get_eco_stale_days() -> int:
    """친환경 주간 평균가를 오래된 자료로 표시할 기준 일수."""
    return _env_int("KAMIS_ECO_STALE_DAYS", DEFAULT_ECO_STALE_DAYS, 7, 60)


def _get_trend_days() -> int:
    """품목별 기간 추이 수집 일수(서울 소매 평균 일별 시계열)."""
    return _env_int("ORFA_PRICE_TREND_DAYS", DEFAULT_TREND_DAYS, 30, 365)


DEFAULT_STORE_FRESH_HOURS = 48


def _get_store_fresh_hours() -> int:
    """국내 수집 스냅샷을 '신선'으로 보고 즉시 서빙할 최대 경과 시간."""
    return _env_int("ORFA_PRICE_STORE_FRESH_HOURS", DEFAULT_STORE_FRESH_HOURS, 1, 720)


def _try_store_snapshot(kind: str, allow_stale: bool = False) -> dict | None:
    """국내(Pi) 수집기가 스냅샷 저장소에 쓴 파일을 읽는다.

    KAMIS가 해외 IP를 차단(HTTP 406, 2026-07-20 확인)한 뒤로 해외 리전
    백엔드의 기본 데이터 경로다. 수집 후 ORFA_PRICE_STORE_FRESH_HOURS 이내면
    그대로 서빙하고, allow_stale이면 오래된 스냅샷도 안내 문구를 붙여 반환한다.
    """
    # 수집기(라이브 강제)와 장애 시 킬스위치용: 스냅샷 경로를 통째로 끈다.
    if os.getenv("ORFA_PRICE_STORE_DISABLE", "").strip().lower() in ("1", "true", "yes"):
        return None
    loaded = price_store.load_snapshot(kind)
    if not loaded:
        return None
    data, saved_at = loaded
    if kind == "daily-all":
        snapshot_requested_date = str(
            data.get("requested_date") or data.get("date") or ""
        )[:10]
        current_date = _now_kst().strftime("%Y-%m-%d")
        sanitized_items = [
            _sanitize_stored_daily_item(item, requested_date=current_date)
            for item in (data.get("items") or [])
        ]
        data = {
            **data,
            "items": sanitized_items,
            "snapshot_requested_date": snapshot_requested_date,
        }
        data.update(_daily_freshness_summary(sanitized_items, current_date))
    elif kind == "eco-all":
        data = {**data, "items": [_normalize_eco_unit(item) for item in (data.get("items") or [])]}
    age_hours = price_store.snapshot_age_hours(saved_at)
    if age_hours is None:
        return None
    fresh = age_hours <= _get_store_fresh_hours()
    if not fresh and not allow_stale:
        return None
    result = {**data, "served_from": "store", "store_saved_at": saved_at}
    if not fresh:
        result["status"] = "cached"
        result["cache_source"] = "store"
        result["message"] = PRICE_SNAPSHOT_MESSAGE
    return result


def _get_credentials():
    cert_key = os.getenv("KAMIS_CERT_KEY", "")
    cert_id = os.getenv("KAMIS_CERT_ID", "")
    if not cert_key or not cert_id or "여기에" in cert_key:
        return None, None
    return cert_key, cert_id


_WEIGHT_UNIT_RE = re.compile(r"^\s*\d+(?:\.\d+)?\s*(?:kg|g)\s*$", re.IGNORECASE)
_HISTORICAL_PRICE_FIELDS = (
    "price_yesterday", "price_week_ago", "price_month_ago", "price_year_ago", "price_normal_year",
)


def _is_weight_price_unit(value: object) -> bool:
    return bool(_WEIGHT_UNIT_RE.fullmatch(str(value or "")))


def _normalize_eco_unit(item: dict) -> dict:
    """친환경 가격의 단위 표기를 값과 맞춘다.

    친환경 조회는 `p_convert_kg_yn=Y`라 무게 단위 품목의 값이 1kg 가격으로 온다. 그런데 단위는
    품목표의 조사 단위(150g·500g 등)를 그대로 붙여 '150g 25,181원'처럼 보였다(2026-11 점검 —
    같은 날 일반 풋고추 1kg 18,043원). 무게 단위면 단위를 1kg로 쓰고 원래 조사 단위는
    source_unit에 남긴다. 개수 단위(10개 등)는 환산되지 않으므로 그대로 둔다.
    """
    source_unit = str(item.get("source_unit") or item.get("unit") or "")
    if not _is_weight_price_unit(source_unit):
        return item
    return {**item, "unit": "1kg", "source_unit": source_unit}


def _sanitize_stored_daily_item(item: dict, requested_date: str = "") -> dict:
    """Apply current dimensional and freshness guards to stored daily snapshots."""
    row = dict(item)
    source_unit = str(row.get("source_unit") or row.get("unit") or "")
    if _is_weight_price_unit(source_unit):
        row["source_unit"] = source_unit
        row["unit"] = "1kg"
        row["historical_comparison_status"] = "suppressed_mixed_unit"
        for field in _HISTORICAL_PRICE_FIELDS:
            row[field] = "-"
    else:
        row.setdefault("historical_comparison_status", "comparable")
    if not _has_value(row.get("price_latest")):
        row["price_latest"] = "-"
        row["is_today"] = False
    elif requested_date:
        # Old snapshots may carry a stale or corrupt is_today flag. Date equality is
        # the only authoritative freshness signal at read time.
        row["is_today"] = str(row.get("latest_date") or "")[:10] == requested_date
    return row


def _normalize_daily_price_item(item: dict, code: str, regday_dt: datetime, requested_today: str) -> dict:
    """KAMIS 일일가격 행을 ORFA 화면/API용 최신값 중심 구조로 정규화한다."""
    regday = regday_dt.strftime("%Y-%m-%d")
    previous_day = (regday_dt - timedelta(days=1)).strftime("%Y-%m-%d")
    dpr1 = item.get("dpr1", "-")
    dpr2 = item.get("dpr2", "-")
    dpr3 = item.get("dpr3", "-")
    source_unit = str(item.get("unit") or "")
    is_weight = _is_weight_price_unit(source_unit)
    has_regday_value = _has_value(dpr1)
    if has_regday_value:
        price_latest = dpr1
        latest_date = regday
        direction = "same" if is_weight else _calc_direction(dpr1, dpr2)
    else:
        # kg 환산 요청에서 dpr2 이후 필드의 차원은 공식 계약상 보장되지 않는다.
        # 무게 품목은 다른 regday의 환산된 dpr1을 다시 조회해 최신값을 채운다.
        can_use_previous = not is_weight and _has_value(dpr2)
        price_latest = dpr2 if can_use_previous else "-"
        latest_date = previous_day if can_use_previous else ""
        direction = _calc_direction(dpr2, dpr3) if can_use_previous else "same"

    return {
        "category": CATEGORIES.get(code, ""),
        "category_code": code,
        "name": item.get("item_name", ""),
        "kind": item.get("kind_name", ""),
        "rank": item.get("rank", ""),
        # 원천 코드 3종 — 기간 추이(periodRetailProductList) 조회 키로 쓴다.
        "item_code": str(item.get("item_code", "") or ""),
        "kind_code": str(item.get("kind_code", "") or ""),
        "rank_code": str(item.get("rank_code", "") or ""),
        "unit": "1kg" if is_weight else source_unit,
        "source_unit": source_unit,
        "price_latest": price_latest,
        "latest_date": latest_date,
        "is_today": latest_date == requested_today and _has_value(price_latest),
        "price_today": dpr1 if regday == requested_today and _has_value(dpr1) else "-",
        "price_yesterday": "-" if is_weight else (dpr2 if regday == requested_today else price_latest),
        "price_week_ago": "-" if is_weight else dpr3,
        "price_month_ago": "-" if is_weight else item.get("dpr5", "-"),
        "price_year_ago": "-" if is_weight else item.get("dpr6", "-"),
        "price_normal_year": "-" if is_weight else item.get("dpr7", "-"),
        "historical_comparison_status": "suppressed_mixed_unit" if is_weight else "comparable",
        "direction": direction,
    }


def _daily_items_have_latest_values(items: list[dict]) -> bool:
    return any(_has_value(item.get("price_latest", "-")) and item.get("latest_date") for item in items)


def _daily_request_timeout(
    deadline: float | None,
) -> float | tuple[float, float] | None:
    if deadline is None:
        return KAMIS_REQUEST_TIMEOUT_SECONDS
    remaining = deadline - time.monotonic()
    if remaining <= 0.1:
        return None
    # requests applies a scalar timeout separately to connect and read. Split the
    # remaining request budget so the two phases together cannot consume twice it.
    phase_timeout = min(KAMIS_REQUEST_TIMEOUT_SECONDS, remaining / 2)
    return (phase_timeout, phase_timeout)


def _fetch_daily_price_category(code: str, regday_dt: datetime, cert_key: str, cert_id: str, requested_today: str,
                                cls_code: str = "01", country_code: str = "1101",
                                deadline: float | None = None) -> list[dict]:
    request_timeout = _daily_request_timeout(deadline)
    if request_timeout is None:
        return []
    regday = regday_dt.strftime("%Y-%m-%d")
    params = {
        "action": "dailyPriceByCategoryList",
        "p_product_cls_code": cls_code,       # 01 소매 / 02 도매
        "p_country_code": country_code,        # 기본 1101 서울
        "p_regday": regday,
        "p_convert_kg_yn": "Y",
        "p_item_category_code": code,
        "p_cert_key": cert_key,
        "p_cert_id": cert_id,
        "p_returntype": "json",
    }

    try:
        resp = get_with_retries(
            KAMIS_BASE_URL,
            params=params,
            timeout=request_timeout,
            session=_get_session(),
            attempts=1,
        )
        resp.raise_for_status()
        payload = resp.json()
        if not isinstance(payload, dict):
            return []
        data = payload.get("data")
        # KAMIS uses [] (not {}) for an otherwise normal no-data day.
        if not isinstance(data, dict):
            return []
        items = data.get("item", [])
        if not isinstance(items, list):
            logger.warning("KAMIS %s/%s: item이 list가 아님 - %s", code, regday, type(items))
            return []
        return [_normalize_daily_price_item(item, code, regday_dt, requested_today) for item in items]
    except Exception as e:
        logger.error("KAMIS API 오류 (카테고리 %s, 조회일 %s): %s", code, regday, _safe_kamis_log_message(e))
        return []


def _fetch_daily_price_category_with_backfill(code: str, today_dt: datetime, cert_key: str, cert_id: str, backfill_days: int,
                                              cls_code: str = "01", country_code: str = "1101",
                                              deadline: float | None = None) -> list[dict]:
    requested_today = today_dt.strftime("%Y-%m-%d")
    best_items = _fetch_daily_price_category(
        code, today_dt, cert_key, cert_id, requested_today, cls_code, country_code, deadline,
    )
    if _daily_items_have_latest_values(best_items):
        return best_items

    for offset in range(1, backfill_days + 1):
        if deadline is not None and time.monotonic() >= deadline:
            break
        probe_dt = today_dt - timedelta(days=offset)
        probe_items = _fetch_daily_price_category(
            code, probe_dt, cert_key, cert_id, requested_today, cls_code, country_code, deadline,
        )
        if not probe_items:
            continue
        best_items = probe_items
        if _daily_items_have_latest_values(probe_items):
            return probe_items
    return best_items


def _daily_freshness_summary(items: list[dict], requested_today: str) -> dict:
    total_count = len(items)
    valid_today_count = sum(
        1
        for item in items
        if str(item.get("latest_date") or "")[:10] == requested_today
        and _has_value(item.get("price_latest", "-"))
    )
    valid_latest_count = sum(1 for item in items if item.get("latest_date") and _has_value(item.get("price_latest", "-")))
    latest_date_values = [
        str(item.get("latest_date"))
        for item in items
        if item.get("latest_date") and _has_value(item.get("price_latest", "-"))
    ]
    latest_dates = Counter(latest_date_values)
    parsed_latest_dates: list[datetime] = []
    for value in latest_date_values:
        try:
            parsed_latest_dates.append(datetime.strptime(value[:10], "%Y-%m-%d"))
        except ValueError:
            continue
    latest_date = max(parsed_latest_dates).strftime("%Y-%m-%d") if parsed_latest_dates else ""
    try:
        requested_date = datetime.strptime(requested_today[:10], "%Y-%m-%d")
    except ValueError:
        requested_date = None

    by_category: dict[str, list[dict]] = defaultdict(list)
    for item in items:
        by_category[item.get("category_code", "")].append(item)
    category_coverage = []
    for code in sorted(by_category):
        rows = by_category[code]
        row_latest_dates = Counter(
            row.get("latest_date")
            for row in rows
            if row.get("latest_date") and _has_value(row.get("price_latest", "-"))
        )
        category_coverage.append({
            "category_code": code,
            "category": CATEGORIES.get(code, rows[0].get("category", "") if rows else ""),
            "total_count": len(rows),
            "valid_today_count": sum(
                1
                for row in rows
                if str(row.get("latest_date") or "")[:10] == requested_today
                and _has_value(row.get("price_latest", "-"))
            ),
            "valid_latest_count": sum(1 for row in rows if row.get("latest_date") and _has_value(row.get("price_latest", "-"))),
            "latest_date_counts": dict(sorted(row_latest_dates.items())),
        })

    if total_count == 0:
        freshness_status = "empty"
        freshness_message = "KAMIS 가격 응답에 표시할 품목이 없습니다."
    elif valid_latest_count == 0:
        freshness_status = "stale"
        freshness_message = "KAMIS 응답에서 최신 가격이 비어 있어 1주전·1개월전 비교값만 확인됩니다. 잠시 뒤 다시 확인해 주세요."
    elif requested_date is None or not parsed_latest_dates:
        freshness_status = "stale"
        freshness_message = "KAMIS 가격 조사일을 확인할 수 없어 오래된 자료로 표시합니다."
    elif max(parsed_latest_dates) > requested_date:
        freshness_status = "stale"
        freshness_message = f"KAMIS 조사일 {latest_date}이 요청일보다 미래여서 오래된 자료로 표시합니다."
    elif (requested_date - max(parsed_latest_dates)).days > _get_daily_backfill_days():
        freshness_status = "stale"
        freshness_message = f"KAMIS 최신 조사일 {latest_date}이 오래되어 가격 갱신을 확인해 주세요."
    elif valid_today_count == total_count:
        freshness_status = "fresh"
        freshness_message = "KAMIS 오늘 소매가격 기준입니다."
    elif valid_today_count > 0:
        freshness_status = "partial"
        freshness_message = "일부 품목은 최근 조사일 기준입니다."
    else:
        freshness_status = "delayed"
        freshness_message = f"오늘 가격은 아직 반영되지 않아 최근 조사일 {latest_date} 기준으로 표시합니다."

    return {
        "requested_date": requested_today,
        "latest_date": latest_date,
        "total_count": total_count,
        "valid_today_count": valid_today_count,
        "valid_latest_count": valid_latest_count,
        "latest_date_counts": dict(sorted(latest_dates.items())),
        "category_coverage": category_coverage,
        "freshness_status": freshness_status,
        "freshness_message": freshness_message,
    }


def _daily_price_failure_response(cache_key: str, store_kind: str | None, reason: str) -> dict:
    """라이브 KAMIS 실패 시 폴백 체인: 오래된 수집 스냅샷 → 마지막 성공 → 오류 응답(가짜 값은 내지 않는다)."""
    if store_kind:
        stored = _try_store_snapshot(store_kind, allow_stale=True)
        if stored:
            price_cache.set(cache_key, stored)
            return stored
    fallback = _get_price_fallback(cache_key)
    if fallback:
        return fallback
    message = "KAMIS 시세 자료가 연결되지 않았습니다."
    if reason == "empty_upstream_response":
        message = "KAMIS 원천 응답이 비어 있어 시세를 보여 드릴 수 없습니다."
    return {"status": "error", "fallback_reason": reason, "message": message, "items": []}


def get_daily_price(category_code: str = None, force_refresh: bool = False) -> dict:
    """부류별 일일 소매가격 조회. category_code 미지정 시 전체 부류.

    데이터 경로: ① 메모리 캐시 → ② 국내 수집 스냅샷(신선) → ③ KAMIS 라이브
    (차단 해제·국내 배포 대비 유지) → ④ 오래된 스냅샷 → ⑤ 프로세스 내
    마지막 성공/파일 폴백 → ⑥ 오류 응답.
    """
    cache_key = f"price:{category_code or 'all'}"
    cached = None if force_refresh else price_cache.get(cache_key)
    if cached:
        return cached

    # 수집기(scripts/collect_price_snapshots.py)는 전체 부류(daily-all)만 올린다.
    # 부류 지정 조회(화면 미사용)는 라이브 경로만 탄다.
    store_kind = None if category_code else "daily-all"
    if store_kind:
        stored = _try_store_snapshot(store_kind)
        if stored:
            price_cache.set(cache_key, stored)
            return stored

    cert_key, cert_id = _get_credentials()
    if not cert_key or not cert_id:
        return _daily_price_failure_response(cache_key, store_kind, reason="missing_credentials")

    today_dt = _now_kst()
    today = today_dt.strftime("%Y-%m-%d")
    backfill_days = _get_daily_backfill_days()

    # 조회할 부류 목록
    codes = [category_code] if category_code else list(CATEGORIES.keys())
    all_items = []
    deadline = time.monotonic() + KAMIS_LIVE_BUDGET_SECONDS

    for code in codes:
        if time.monotonic() >= deadline:
            break
        all_items.extend(
            _fetch_daily_price_category_with_backfill(
                code, today_dt, cert_key, cert_id, backfill_days, deadline=deadline,
            )
        )

    if not all_items:
        # API가 빈 결과를 반환하면 스냅샷/마지막 성공 데이터 사용
        return _daily_price_failure_response(cache_key, store_kind, reason="empty_upstream_response")

    freshness = _daily_freshness_summary(all_items, today)
    coverage_codes = sorted(
        {
            str(item.get("category_code") or "")
            for item in all_items
            if str(item.get("category_code") or "") in CATEGORIES
        }
    )
    missing_codes = [code for code in codes if code not in coverage_codes]
    is_partial = category_code is None and bool(missing_codes)
    if is_partial:
        missing_names = [CATEGORIES[code] for code in missing_codes]
        freshness["freshness_status"] = "partial"
        freshness["freshness_message"] = (
            "KAMIS 전체 부류 조회가 제한 시간 안에 완료되지 않아 "
            f"{', '.join(missing_names)} 자료가 빠졌습니다."
        )
    result_data = {
        "status": "partial" if is_partial else "ok",
        "date": today,
        "all_today": freshness["valid_today_count"] == freshness["total_count"] and freshness["total_count"] > 0,
        "items": all_items,
        "coverage_codes": coverage_codes,
        "missing_category_codes": missing_codes,
        **freshness,
    }
    if not is_partial:
        price_cache.set(cache_key, result_data)
        if freshness["valid_latest_count"] > 0:
            _remember_price_success(cache_key, result_data)
    return result_data


# 친환경 등급 코드 → 표시명 (코드표 기준)
ECO_GRADE_NAMES = {"07": "유기농", "08": "무농약", "09": "저농약"}
ECO_GRADE_QUERY_FALLBACKS = {"07": "1", "08": "2", "09": "3"}

ECO_ITEMS_PATH = Path(__file__).parent / "data" / "eco_items.json"
DEFAULT_ECO_LOOKBACK_DAYS = 45
_eco_catalog: list[dict] | None = None


def _load_eco_catalog() -> list[dict]:
    global _eco_catalog
    if _eco_catalog is None:
        with open(ECO_ITEMS_PATH, encoding="utf-8") as f:
            _eco_catalog = json.load(f)
    return _eco_catalog


def _parse_regday(regday: str, start: datetime, end: datetime) -> str:
    """KAMIS 응답의 'MM/DD' 또는 'YYYY-MM-DD ...'를 풀 날짜(YYYY-MM-DD)로 복원."""
    if not regday:
        return ""
    s = regday.strip()
    # 이미 풀 형식(YYYY-MM-DD ...)인 경우
    if len(s) >= 10 and s[4] == "-" and s[7] == "-":
        return s[:10]
    # MM/DD 형식
    if "/" in s:
        try:
            mm, dd = s.split("/")
            m, d = int(mm), int(dd)
            # 조회 기간 내 연도를 추정: end.year 우선, 넘으면 start.year
            for year in (end.year, start.year):
                try:
                    cand = datetime(year, m, d)
                except ValueError:
                    continue
                if start.date() <= cand.date() <= end.date():
                    return cand.strftime("%Y-%m-%d")
            # 범위 밖이면 종료일 연도로 폴백
            return f"{end.year}-{m:02d}-{d:02d}"
        except Exception:
            return s
    return s


def _is_eco_average_row(item: dict) -> bool:
    """KAMIS 친환경 API의 평균 행 판정.

    친환경 가격 응답에서 `countyname`은 시군구, `marketname`은 판매장 유형이다.
    화면과 API 문서의 "평균"은 판매장 유형에 해당하므로 marketname을 우선 보되,
    과거/예외 응답과의 호환을 위해 countyname도 함께 허용한다.
    """
    return any(str(item.get(field, "")).strip() == "평균" for field in ("marketname", "countyname"))


def _eco_series_points(items: list[dict], start_dt: datetime, end_dt: datetime) -> list[dict]:
    """유효 가격이 있는 평균 행 전체를 날짜순 시계열로 만든다(같은 날짜는 마지막 값)."""
    by_date: dict[str, int] = {}
    for item in items:
        if not isinstance(item, dict) or not _is_eco_average_row(item):
            continue
        price = str(item.get("price", "-"))
        if not _has_value(price) or not item.get("regday"):
            continue
        date_s = _parse_regday(str(item.get("regday", "")), start_dt, end_dt)
        if len(date_s) != 10:
            continue
        by_date[date_s] = int(price.replace(",", ""))
    return [{"date": date_s, "price": price} for date_s, price in sorted(by_date.items())]


def _latest_eco_row(items: list[dict], start_dt: datetime, end_dt: datetime) -> dict | None:
    """유효 가격이 있는 평균 행 중 가장 최신 조사일 행을 고른다."""
    valid_rows = [
        it for it in items
        if isinstance(it, dict)
        and _is_eco_average_row(it)
        and _has_value(it.get("price", "-"))
        and it.get("regday")
    ]
    if not valid_rows:
        return None

    def sort_key(item: dict) -> str:
        return _parse_regday(str(item.get("regday", "")), start_dt, end_dt)

    return max(valid_rows, key=sort_key)


def _eco_grade_query_codes(grade_code: str) -> list[str]:
    """KAMIS 친환경 Open API와 공개 화면의 등급 코드 차이를 흡수한다."""
    codes = [grade_code]
    fallback = ECO_GRADE_QUERY_FALLBACKS.get(grade_code)
    if fallback and fallback not in codes:
        codes.append(fallback)
    return codes


def _get_eco_lookback_days() -> int:
    """친환경 가격 조회 기간.

    KAMIS 친환경 가격은 주간 조사이며 공휴일/원천 반영 지연 시 2주 이상 공백이 생길 수 있다.
    기본값은 45일로 두고, 운영 환경에서는 `KAMIS_ECO_LOOKBACK_DAYS`로 조정할 수 있게 한다.
    """
    raw = os.getenv("KAMIS_ECO_LOOKBACK_DAYS", "").strip()
    if not raw:
        return DEFAULT_ECO_LOOKBACK_DAYS
    try:
        return max(21, min(int(raw), 180))
    except ValueError:
        logger.warning("KAMIS_ECO_LOOKBACK_DAYS 값이 정수가 아니어서 기본값을 사용합니다: %s", raw)
        return DEFAULT_ECO_LOOKBACK_DAYS


def _fetch_eco_one(entry: dict, grade_code: str, start_s: str, end_s: str,
                    cert_key: str, cert_id: str,
                    start_dt: datetime, end_dt: datetime) -> dict | None:
    """단일 (품목, 등급) 조합의 최신 평균 가격 조회."""
    base_params = {
        "action": "periodEcoPriceList",
        "p_startday": start_s,
        "p_endday": end_s,
        "p_itemcategorycode": entry["cat_code"],
        "p_itemcode": entry["item_code"],
        "p_kindcode": entry["kind_code"],
        "p_countrycode": os.getenv("KAMIS_ECO_COUNTRY_CODE", ""),
        "p_cert_key": cert_key,
        "p_cert_id": cert_id,
        "p_returntype": "json",
        "p_convert_kg_yn": "Y",
    }
    session = _get_session()
    for query_grade_code in _eco_grade_query_codes(grade_code):
        params = {**base_params, "p_productrankcode": query_grade_code}
        try:
            resp = get_with_retries(KAMIS_BASE_URL, params=params, timeout=30, session=session)
            resp.raise_for_status()
            data = resp.json()
            raw = data.get("data", {})
            if not isinstance(raw, dict):
                continue
            items = raw.get("item", [])
            if not isinstance(items, list):
                continue
            latest = _latest_eco_row(items, start_dt, end_dt)
            if not latest:
                continue
            latest_raw = str(latest.get("regday", ""))
            return _normalize_eco_unit({
                "category": entry["cat_name"],
                "cat_code": entry["cat_code"],
                "item_code": entry["item_code"],
                "kind_code": entry["kind_code"],
                "name": entry["item_name"],
                "kind": entry["kind_name"],
                "unit": entry["unit"] or latest.get("unit", ""),
                "grade_code": grade_code,
                "grade": ECO_GRADE_NAMES.get(grade_code, grade_code),
                "date": _parse_regday(latest_raw, start_dt, end_dt),
                "price_avg": latest.get("price", "-"),
                # 조회 기간 내 주간 평균 시계열 — 이미 받은 응답에서 뽑아 추가 호출 없음.
                "points": _eco_series_points(items, start_dt, end_dt),
            })
        except Exception as e:
            logger.warning(
                "친환경 조회 실패 %s/%s/%s(query=%s): %s",
                entry["item_name"],
                entry["kind_name"],
                grade_code,
                query_grade_code,
                _safe_kamis_log_message(e),
            )
    return None


def _eco_freshness_summary(items: list[dict], end_dt: datetime) -> dict:
    latest_date_values = [str(item.get("date")) for item in items if item.get("date")]
    latest_date = max(latest_date_values) if latest_date_values else ""
    latest_age_days = None
    if latest_date:
        try:
            latest_dt = datetime.strptime(latest_date, "%Y-%m-%d")
            latest_age_days = (end_dt.date() - latest_dt.date()).days
        except ValueError:
            latest_age_days = None

    stale_days = _get_eco_stale_days()
    if not items:
        freshness_status = "empty"
        freshness_message = "KAMIS 친환경 가격 응답에 표시할 품목이 없습니다."
    elif latest_age_days is not None and latest_age_days > stale_days:
        freshness_status = "stale"
        freshness_message = f"KAMIS 친환경 가격 최신 조사일이 {latest_date}로 {latest_age_days}일 전 자료입니다. 원천 갱신 여부를 함께 확인해 주세요."
    else:
        freshness_status = "fresh"
        freshness_message = "KAMIS 친환경 주간 평균가의 최근 조사일 기준입니다."

    return {
        "latest_date": latest_date,
        "latest_age_days": latest_age_days,
        "freshness_status": freshness_status,
        "freshness_message": freshness_message,
        "stale_after_days": stale_days,
    }


def _eco_price_failure_response(cache_key: str, message: str) -> dict:
    """라이브 KAMIS 실패 시 폴백 체인: 오래된 수집 스냅샷 → 마지막 성공 → 에러."""
    stored = _try_store_snapshot("eco-all", allow_stale=True)
    if stored:
        price_cache.set(cache_key, stored)
        return stored
    fallback = _get_price_fallback(cache_key)
    if fallback:
        # 마지막 성공본(메모리·파일)은 단위를 고치기 전 모양일 수 있다 — 여기서도 값과 맞춘다
        return {**fallback, "items": [_normalize_eco_unit(item) for item in (fallback.get("items") or [])]}
    return {"status": "error", "message": message, "items": []}


def get_eco_price(force_refresh: bool = False) -> dict:
    """친환경 농산물 최근 가격 (코드표 기반 57종 × 등급별, 전국 평균).

    데이터 경로는 get_daily_price와 동일: 메모리 캐시 → 국내 수집 스냅샷(신선)
    → KAMIS 라이브 → 오래된 스냅샷 → 마지막 성공 → 에러 응답.
    """
    cache_key = "eco_price:all"
    cached = None if force_refresh else price_cache.get(cache_key)
    if cached:
        return cached

    stored = _try_store_snapshot("eco-all")
    if stored:
        price_cache.set(cache_key, stored)
        return stored

    cert_key, cert_id = _get_credentials()
    if not cert_key or not cert_id:
        return _eco_price_failure_response(cache_key, "API 키가 설정되지 않았습니다.")

    catalog = _load_eco_catalog()
    today = _now_kst()
    lookback_days = _get_eco_lookback_days()
    start_dt = today - timedelta(days=lookback_days)
    end_dt = today
    start_s = start_dt.strftime("%Y-%m-%d")
    end_s = end_dt.strftime("%Y-%m-%d")

    tasks = [
        (entry, g)
        for entry in catalog
        for g in entry.get("grade_codes", [])
        if g in ECO_GRADE_NAMES
    ]

    eco_items: list[dict] = []
    with ThreadPoolExecutor(max_workers=12) as pool:
        futures = [
            pool.submit(_fetch_eco_one, entry, g, start_s, end_s, cert_key, cert_id, start_dt, end_dt)
            for entry, g in tasks
        ]
        for fut in futures:
            row = fut.result()
            if row:
                eco_items.append(row)

    # 카테고리 → 품목 → 등급 순 정렬
    cat_order = {c: i for i, c in enumerate(CATEGORIES.keys())}
    grade_order = {"07": 0, "08": 1, "09": 2}
    eco_items.sort(key=lambda x: (
        cat_order.get(x["cat_code"], 99),
        x["item_code"], x["kind_code"],
        grade_order.get(x["grade_code"], 9),
    ))

    if not eco_items:
        return _eco_price_failure_response(cache_key, "친환경 가격 데이터를 불러오지 못했습니다.")

    freshness = _eco_freshness_summary(eco_items, end_dt)
    result_data = {
        "status": "ok",
        "period": f"{start_s} ~ {end_s}",
        "items": eco_items,
        **freshness,
    }
    price_cache.set(cache_key, result_data)
    _remember_price_success(cache_key, result_data)
    return result_data


# ── 품목별 기간 추이 (KAMIS 감사 7번 — 신 17번 periodRetailProductList) ──────
# 일일 시세와 같은 기준(서울 소매, kg 환산)의 '평균' 일별 시계열을 품목별로
# 수집한다. Storage 누적 스냅샷은 2026-07-20부터라 기간이 짧아, 원천 기간
# 조회 API(최대 1년)를 수집 경로로 쓴다.


def _trend_series_points(rows: list[dict], start_dt: datetime, end_dt: datetime) -> list[dict]:
    """periodRetailProductList 응답에서 '평균' 행만 골라 날짜순 시계열로 만든다."""
    by_date: dict[str, int] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        if str(row.get("countyname", "")).strip() != "평균":
            continue
        price = str(row.get("price", "-"))
        if not _has_value(price):
            continue
        yyyy = str(row.get("yyyy", "")).strip()
        regday = str(row.get("regday", "")).strip()
        date_s = ""
        if len(yyyy) == 4 and yyyy.isdigit() and "/" in regday:
            try:
                month_s, day_s = regday.split("/")
                date_s = datetime(int(yyyy), int(month_s), int(day_s)).strftime("%Y-%m-%d")
            except ValueError:
                date_s = ""
        if not date_s:
            date_s = _parse_regday(regday, start_dt, end_dt)
        if len(date_s) != 10:
            continue
        by_date[date_s] = int(price.replace(",", ""))
    return [{"date": date_s, "price": price} for date_s, price in sorted(by_date.items())]


def _fetch_trend_one(combo: dict, start_s: str, end_s: str, cert_key: str, cert_id: str,
                     start_dt: datetime, end_dt: datetime) -> dict | None:
    """단일 (품목,품종,등급) 조합의 기간 시계열 조회."""
    params = {
        "action": "periodRetailProductList",
        "p_startday": start_s,
        "p_endday": end_s,
        "p_itemcategorycode": combo["category_code"],
        "p_itemcode": combo["item_code"],
        "p_kindcode": combo["kind_code"],
        "p_productrankcode": combo["rank_code"],
        "p_countrycode": "1101",  # 일일 시세와 동일 기준(서울)
        "p_convert_kg_yn": "Y",
        "p_cert_key": cert_key,
        "p_cert_id": cert_id,
        "p_returntype": "json",
    }
    try:
        resp = get_with_retries(KAMIS_BASE_URL, params=params, timeout=30, session=_get_session())
        resp.raise_for_status()
        data = resp.json()
        raw = data.get("data", {})
        if not isinstance(raw, dict):
            return None
        rows = raw.get("item", [])
        if not isinstance(rows, list):
            return None
        points = _trend_series_points(rows, start_dt, end_dt)
        if len(points) < 2:
            return None
        return {**combo, "points": points}
    except Exception as e:
        logger.warning(
            "기간 추이 조회 실패 %s/%s/%s: %s",
            combo.get("name"), combo.get("kind"), combo.get("rank"),
            _safe_kamis_log_message(e),
        )
        return None


def fetch_price_trend_live(base_items: list[dict] | None = None) -> dict:
    """일일 시세 품목 전체의 기간 추이 수집 — 국내 IP(Pi 수집기) 전용.

    base_items: 직전에 수집한 일일 시세 items(코드 포함). 넘기지 않으면 라이브
    일일 조회로 조합을 얻는다(수집기 맥락에서는 스냅샷 경로가 꺼져 있다).
    """
    cert_key, cert_id = _get_credentials()
    if not cert_key or not cert_id:
        return {"status": "error", "message": "KAMIS 인증 정보가 없습니다.", "items": []}

    if base_items is None:
        base_items = get_daily_price(force_refresh=True).get("items") or []

    combos: dict[tuple, dict] = {}
    for item in base_items:
        category_code = str(item.get("category_code", "") or "")
        if category_code == "600":
            continue
        key = (
            str(item.get("item_code", "") or ""),
            str(item.get("kind_code", "") or ""),
            str(item.get("rank_code", "") or ""),
        )
        if not all(key) or not category_code:
            continue
        combos.setdefault(key, {
            "category": item.get("category", ""),
            "category_code": category_code,
            "name": item.get("name", ""),
            "kind": item.get("kind", ""),
            "rank": item.get("rank", ""),
            "item_code": key[0],
            "kind_code": key[1],
            "rank_code": key[2],
            "unit": item.get("unit", ""),
        })

    if not combos:
        return {"status": "error", "message": "추이 조합을 만들 일일 시세 코드가 없습니다.", "items": []}

    today = _now_kst()
    trend_days = _get_trend_days()
    start_dt = today - timedelta(days=trend_days)
    start_s = start_dt.strftime("%Y-%m-%d")
    end_s = today.strftime("%Y-%m-%d")

    series: list[dict] = []
    with ThreadPoolExecutor(max_workers=12) as pool:
        futures = [
            pool.submit(_fetch_trend_one, combo, start_s, end_s, cert_key, cert_id, start_dt, today)
            for combo in combos.values()
        ]
        for future in futures:
            row = future.result()
            if row:
                series.append(row)

    cat_order = {code: index for index, code in enumerate(CATEGORIES)}
    series.sort(key=lambda x: (cat_order.get(x.get("category_code"), 99), x.get("name", ""), x.get("kind", "")))

    latest_dates = [entry["points"][-1]["date"] for entry in series if entry.get("points")]
    return {
        "status": "ok" if series else "error",
        "start_day": start_s,
        "end_day": end_s,
        "trend_days": trend_days,
        "combo_count": len(combos),
        "series_count": len(series),
        "latest_date": max(latest_dates) if latest_dates else "",
        "items": series,
    }


def get_price_trend(item_code: str = "", kind_code: str = "", rank_code: str = "", refresh: bool = False) -> dict:
    """품목별 기간 추이 서빙 — 국내 수집 스냅샷(trend-daily) 전용.

    코드를 주면 해당 조합의 시계열만 반환한다(품목 카드 펼침 시 1건 조회).
    """
    cache_key = "price_trend:all"
    data = None if refresh else price_cache.get(cache_key)
    if data is None:
        stored = _try_store_snapshot("trend-daily", allow_stale=True)
        if stored:
            price_cache.set(cache_key, stored)
            data = stored
    if data is None:
        return {
            "status": "error",
            "message": "기간 추이 스냅샷이 아직 수집되지 않았습니다. 다음 수집 주기 후 다시 확인해 주세요.",
            "items": [],
        }
    if item_code or kind_code or rank_code:
        filtered = [
            entry for entry in data.get("items", [])
            if (not item_code or entry.get("item_code") == item_code)
            and (not kind_code or entry.get("kind_code") == kind_code)
            and (not rank_code or entry.get("rank_code") == rank_code)
        ]
        return {**data, "items": filtered}
    return data


def _has_value(v: object) -> bool:
    """KAMIS 응답 값이 유효한 양의 가격인지 판단."""
    if v is None:
        return False
    s = str(v).strip()
    if s in ("", "-"):
        return False
    try:
        return int(s.replace(",", "")) > 0
    except ValueError:
        return False


def _calc_direction(newer: str, older: str) -> str:
    """가격 등락 방향 계산."""
    try:
        n = int(newer.replace(",", ""))
        o = int(older.replace(",", ""))
        if n > o:
            return "up"
        elif n < o:
            return "down"
        return "same"
    except (ValueError, AttributeError):
        return "same"


