"""Safe ScienceON(KISTI) search and lazy-detail adapter for ORFA."""

from __future__ import annotations

import json
import logging
import re
from collections import Counter
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from time import monotonic
from urllib.parse import parse_qsl, quote, unquote, urlparse
from uuid import uuid4

import requests

from backend.api import safe_xml as ET
from backend.api.cache import (
    scienceon_browse_cache,
    scienceon_cache,
    scienceon_detail_ref_cache,
    scienceon_link_cache,
)
from backend.api.external_http import get_with_retries
from backend.api.scienceon_observability import ScienceOnObservability
from backend.config import settings

logger = logging.getLogger(__name__)

SCIENCEON_SEARCH_ERROR_MESSAGE = "연구자료를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요."
SCIENCEON_AUTH_REFRESH_MESSAGE = "자료 연결을 갱신 중입니다. 잠시 후 다시 시도해 주세요."
SCIENCEON_RATE_LIMIT_MESSAGE = "자료 검색 요청이 많습니다. 잠시 후 다시 시도해 주세요."

MATERIAL_TYPE_MAP = {
    "article": "ARTI",
    "report": "REPORT",
}
ARTICLE_FIELD_MAP = {
    "all": "BI",
    "title": "TI",
    "author": "AU",
    "abstract": "AB",
    "keyword": "KW",
    "publisher": "PB",
    "doi": "DI",
    "issn": "SN",
}
REPORT_FIELD_MAP = {
    "all": "BI",
    "title": "TI",
    "author": "AU",
    "abstract": "AB",
    "keyword": "KW",
    "publisher": "PB",
}
FIELD_MAPS = {
    "article": ARTICLE_FIELD_MAP,
    "report": REPORT_FIELD_MAP,
}
ARTICLE_SORT_MAP = {
    "relevance": "",
    "latest": "pubyear",
    "title": "title",
    "journal": "jtitle",
}
REPORT_SORT_MAP = {
    "relevance": "",
    "latest": "pubyear",
    "title": "title",
    "author": "author",
}
SORT_MAPS = {
    "article": ARTICLE_SORT_MAP,
    "report": REPORT_SORT_MAP,
}
ARTICLE_INCLUDE_FIELDS = (
    "Publisher,JournalName,ISSN,ISBN,VolNo1,VolNo2,PageInfo,Pubyear,Pubdate,"
    "Title,Abstract,Author,Affiliation,Keyword,DOI,FulltextURL,ContentURL,CN,DBCode"
)
REPORT_INCLUDE_FIELDS = (
    "Publisher,PageInfo,Pubyear,Pubdate,Title,Abstract,Author,"
    "Keyword,FulltextURL,ContentURL,CN,DBCode"
)
ARTICLE_BROWSE_INCLUDE_FIELDS = (
    f"{ARTICLE_INCLUDE_FIELDS},SimilarDocumentInfo,CitingDocumentInfo,CitedDocumentInfo"
)
INCLUDE_FIELDS_BY_TYPE = {
    "article": ARTICLE_INCLUDE_FIELDS,
    "report": REPORT_INCLUDE_FIELDS,
}
BROWSE_INCLUDE_FIELDS_BY_TYPE = {
    "article": ARTICLE_BROWSE_INCLUDE_FIELDS,
    "report": REPORT_INCLUDE_FIELDS,
}
SCIENCEON_LINKED_DOCUMENT_LIMIT = 20
MAX_PROVIDER_XML_BYTES = 2 * 1024 * 1024
MAX_PROVIDER_XML_ELEMENTS = 20_000
MAX_PROVIDER_XML_DEPTH = 32
DOCUMENT_TYPE_BY_DB_CODE = {
    "JAKO": "domestic_article",
    "JAFO": "international_article",
    "NPAP": "conference_paper",
    "DIKO": "thesis",
    "TRKO": "national_rd_report",
    "KOSEN": "analysis_report",
}
DOCUMENT_TYPE_ORDER = tuple(DOCUMENT_TYPE_BY_DB_CODE.values()) + ("other",)
INCLUDE_FIELDS = ARTICLE_INCLUDE_FIELDS

ALLOWED_SOURCE_HOSTS = (
    "scienceon.kisti.re.kr",
    "scienceon.kr",
    "kisti.re.kr",
    "kosen.kr",
)
FORBIDDEN_RUNTIME_AUTH_KEYS = {
    "refresh_token",
    "refreshToken",
    "auth_key",
    "authKey",
    "mac_address",
    "macAddress",
    "accounts",
}
ALLOWED_RUNTIME_AUTH_KEYS = {
    "client_id",
    "access_token",
    "token",
    "access_token_expire",
    "expires_at",
}
AUTH_ERROR_MARKERS = (
    "401",
    "403",
    "E4101",
    "E4102",
    "E4103",
    "E4104",
    "E4105",
    "E4106",
    "E4107",
    "E4108",
    "E4301",
    "E4302",
)
RATE_LIMIT_MARKERS = ("429", "E4290", "TOO MANY")
LINK_ID_RE = re.compile(r"^[a-f0-9]{32}$")
CONTENT_NUMBER_RE = re.compile(r"^[A-Za-z0-9._:-]{1,80}$")
SENSITIVE_PROVIDER_REFERENCE_RE = re.compile(
    r"(?:JAKO|JAFO|TRKO|KOSEN|NPAP|DIKO)[A-Za-z0-9._:-]*",
    re.IGNORECASE,
)
DOI_PREFIX_RE = re.compile(r"^(?:https?://(?:dx\.)?doi\.org/|doi\s*:\s*)", re.IGNORECASE)
FORBIDDEN_SOURCE_QUERY_KEYS = {
    "accesstoken",
    "accounts",
    "authkey",
    "clientid",
    "refreshtoken",
    "sessionid",
    "token",
}
PROVIDER_RETRYABLE_STATUS_CODES = frozenset({500, 502, 503, 504})
scienceon_observability = ScienceOnObservability(
    redis_url=settings.scienceon_redis_url,
    provider_limit=settings.rate_limit_scienceon_global_per_minute,
)


@dataclass(frozen=True)
class ScienceOnRuntimeAuth:
    client_id: str
    access_token: str


class ScienceOnError(Exception):
    public_message = SCIENCEON_SEARCH_ERROR_MESSAGE


class ScienceOnAuthError(ScienceOnError):
    public_message = SCIENCEON_AUTH_REFRESH_MESSAGE


class ScienceOnConfigurationError(ScienceOnAuthError):
    pass


class ScienceOnProviderError(ScienceOnError):
    pass


class ScienceOnTimeoutError(ScienceOnProviderError):
    pass


class ScienceOnConnectionError(ScienceOnProviderError):
    pass


class ScienceOnHttpError(ScienceOnProviderError):
    pass


class ScienceOnRateLimitError(ScienceOnProviderError):
    public_message = SCIENCEON_RATE_LIMIT_MESSAGE

    def __init__(self, *, retry_after_seconds: int = 60) -> None:
        super().__init__(self.public_message)
        self.retry_after_seconds = min(300, max(1, int(retry_after_seconds)))


class ScienceOnMalformedResponse(ScienceOnProviderError):
    pass


def _metric_outcome(error: ScienceOnError) -> str:
    if isinstance(error, ScienceOnMalformedResponse):
        return "malformed_response"
    if isinstance(error, ScienceOnAuthError):
        return "auth_error"
    if isinstance(error, ScienceOnRateLimitError):
        return "rate_limit"
    if isinstance(error, ScienceOnTimeoutError):
        return "timeout"
    if isinstance(error, ScienceOnConnectionError):
        return "connection_error"
    if isinstance(error, ScienceOnHttpError):
        return "http_error"
    return "provider_error"


def normalize_material_type(material_type: str | None) -> str:
    value = (material_type or "article").strip().lower()
    if value not in MATERIAL_TYPE_MAP:
        raise ValueError("unsupported scienceon material type")
    return value


def normalize_search_field(field: str | None, material_type: str = "article") -> str:
    clean_material_type = normalize_material_type(material_type)
    value = (field or "all").strip().lower()
    if value not in FIELD_MAPS[clean_material_type]:
        raise ValueError("unsupported scienceon search field")
    return value


def normalize_sort(sort: str | None, material_type: str = "article") -> str:
    clean_material_type = normalize_material_type(material_type)
    value = (sort or "relevance").strip().lower()
    if value not in SORT_MAPS[clean_material_type]:
        raise ValueError("unsupported scienceon sort")
    return value


def normalize_page(value: int) -> int:
    return min(100, max(1, int(value)))


def normalize_limit(value: int) -> int:
    return min(20, max(1, int(value)))


def normalize_year(value: int | str | None) -> int | None:
    if value is None or value == "":
        return None
    year = int(value)
    if year < 1900 or year > 2100:
        raise ValueError("scienceon year is out of range")
    return year


def normalize_year_range(
    year_from: int | str | None = None,
    year_to: int | str | None = None,
) -> tuple[int | None, int | None]:
    start = normalize_year(year_from)
    end = normalize_year(year_to)
    if start is not None and end is not None and start > end:
        raise ValueError("scienceon year range is invalid")
    return start, end


def normalize_query(query: str) -> str:
    clean = re.sub(r"\s+", " ", (query or "").strip())
    if not clean:
        raise ValueError("empty scienceon query")
    if len(clean) > 100:
        raise ValueError("scienceon query is too long")
    return clean


def normalize_provider_query(query: str, *, field: str, material_type: str = "article") -> str:
    clean_query = normalize_query(query)
    clean_field = normalize_search_field(field, material_type)
    if clean_field != "doi":
        return clean_query

    parsed = urlparse(clean_query)
    if (
        parsed.scheme.casefold() in {"http", "https"}
        and (parsed.hostname or "").casefold() in {"doi.org", "dx.doi.org"}
    ):
        doi = unquote(parsed.path.lstrip("/"))
    else:
        doi = unquote(DOI_PREFIX_RE.sub("", clean_query, count=1))
    doi = doi.strip()
    if doi.lower().startswith("10.") and "/" in doi:
        _, doi = doi.split("/", 1)
    doi = doi.strip()
    doi_folded = doi.casefold()
    if (
        not doi
        or any(ch.isspace() for ch in doi)
        or "://" in doi
        or doi_folded.startswith(("doi:", "http:", "https:"))
    ):
        raise ValueError("invalid scienceon doi query")
    return doi


def search_scienceon(
    *,
    query: str,
    material_type: str = "article",
    field: str = "all",
    page: int = 1,
    limit: int = 10,
    year_from: int | str | None = None,
    year_to: int | str | None = None,
    sort: str = "relevance",
) -> dict:
    """Search ScienceON and return ORFA's redacted public schema."""
    clean_query = normalize_query(query)
    clean_material_type = normalize_material_type(material_type)
    clean_field = normalize_search_field(field, clean_material_type)
    clean_page = normalize_page(page)
    clean_limit = normalize_limit(limit)
    clean_year_from, clean_year_to = normalize_year_range(year_from, year_to)
    clean_sort = normalize_sort(sort, clean_material_type)
    provider_query = normalize_provider_query(
        clean_query,
        field=clean_field,
        material_type=clean_material_type,
    )
    cache_key = (
        f"{clean_material_type}\0{clean_field}\0{clean_page}\0{clean_limit}\0"
        f"{clean_year_from or ''}\0{clean_year_to or ''}\0{clean_sort}\0{provider_query}"
    )
    started = monotonic()
    cached = scienceon_cache.get(cache_key)
    if cached is not None:
        scienceon_observability.record("search", "cache_hit", duration_seconds=monotonic() - started)
        return {**cached, "query": clean_query}

    try:
        auth = load_runtime_auth()
        params = build_provider_params(
            auth=auth,
            query=clean_query,
            material_type=clean_material_type,
            field=clean_field,
            page=clean_page,
            limit=clean_limit,
            year_from=clean_year_from,
            year_to=clean_year_to,
            sort=clean_sort,
        )
        response = _provider_get(params, operation="search")
        result = parse_search_xml(
            response.text,
            query=clean_query,
            page=clean_page,
            limit=clean_limit,
            material_type=clean_material_type,
        )
    except ScienceOnError as exc:
        scienceon_observability.record(
            "search",
            _metric_outcome(exc),
            duration_seconds=monotonic() - started,
        )
        raise

    scienceon_cache.set(cache_key, result)
    scienceon_observability.record("search", "success", duration_seconds=monotonic() - started)
    logger.info(
        "ScienceON search normalized: type=%s page=%s limit=%s items=%s",
        clean_material_type,
        clean_page,
        clean_limit,
        len(result["items"]),
    )
    return result


def get_scienceon_detail(detail_id: str) -> dict | None:
    reference = resolve_scienceon_detail_ref(detail_id)
    if reference is None:
        return None
    material_type, content_number = reference
    cache_key = f"{material_type}\0{content_number}"
    started = monotonic()
    cached = scienceon_browse_cache.get(cache_key)
    if cached is not None:
        scienceon_observability.record("browse", "cache_hit", duration_seconds=monotonic() - started)
        return cached

    try:
        auth = load_runtime_auth()
        response = _provider_get(
            build_browse_params(auth=auth, material_type=material_type, content_number=content_number),
            operation="browse",
        )
        result = parse_browse_xml(response.text, material_type=material_type)
    except ScienceOnError as exc:
        scienceon_observability.record(
            "browse",
            _metric_outcome(exc),
            duration_seconds=monotonic() - started,
        )
        raise
    scienceon_browse_cache.set(cache_key, result)
    scienceon_observability.record("browse", "success", duration_seconds=monotonic() - started)
    logger.info("ScienceON detail normalized: type=%s", material_type)
    return result


def load_runtime_auth(path: str | None = None) -> ScienceOnRuntimeAuth:
    runtime_path = (path if path is not None else settings.scienceon_runtime_auth_file).strip()
    if not runtime_path:
        raise ScienceOnConfigurationError()

    try:
        raw = Path(runtime_path).read_text(encoding="utf-8").strip()
        data = json.loads(raw)
    except (OSError, json.JSONDecodeError) as exc:
        raise ScienceOnConfigurationError() from exc

    if not isinstance(data, dict):
        raise ScienceOnConfigurationError()
    if FORBIDDEN_RUNTIME_AUTH_KEYS & set(data) or set(data) - ALLOWED_RUNTIME_AUTH_KEYS:
        raise ScienceOnConfigurationError()

    access_token = _clean_secret(data.get("access_token") or data.get("token"))
    client_id = _clean_secret(data.get("client_id"))
    if not access_token or not client_id:
        raise ScienceOnConfigurationError()

    expires_at = _parse_datetime(data.get("access_token_expire") or data.get("expires_at"))
    if expires_at and expires_at <= datetime.now(expires_at.tzinfo) + timedelta(minutes=2):
        raise ScienceOnAuthError()
    return ScienceOnRuntimeAuth(client_id=client_id, access_token=access_token)


def build_provider_params(
    *,
    auth: ScienceOnRuntimeAuth,
    query: str,
    field: str,
    page: int,
    limit: int,
    year_from: int | None = None,
    year_to: int | None = None,
    sort: str = "relevance",
    material_type: str = "article",
) -> dict[str, str | int]:
    clean_material_type = normalize_material_type(material_type)
    clean_field = normalize_search_field(field, clean_material_type)
    clean_sort = normalize_sort(sort, clean_material_type)
    clean_year_from, clean_year_to = normalize_year_range(year_from, year_to)
    provider_query = {
        FIELD_MAPS[clean_material_type][clean_field]: normalize_provider_query(
            query,
            field=clean_field,
            material_type=clean_material_type,
        )
    }
    if clean_year_from is not None or clean_year_to is not None:
        provider_query["PY"] = _year_filter_value(clean_year_from, clean_year_to)
    search_query = json.dumps(provider_query, ensure_ascii=False, separators=(",", ":"))
    return {
        "client_id": auth.client_id,
        "token": auth.access_token,
        "version": "1.0",
        "action": "search",
        "target": MATERIAL_TYPE_MAP[clean_material_type],
        "searchQuery": search_query,
        "sortField": SORT_MAPS[clean_material_type][clean_sort],
        "curPage": normalize_page(page),
        "rowCount": normalize_limit(limit),
        "include": INCLUDE_FIELDS_BY_TYPE[clean_material_type],
        "session_id": str(uuid4()),
    }


def build_browse_params(
    *,
    auth: ScienceOnRuntimeAuth,
    material_type: str,
    content_number: str,
) -> dict[str, str]:
    clean_material_type = normalize_material_type(material_type)
    clean_content_number = _clean_text(content_number)
    if not CONTENT_NUMBER_RE.fullmatch(clean_content_number):
        raise ScienceOnProviderError()
    return {
        "client_id": auth.client_id,
        "token": auth.access_token,
        "version": "1.0",
        "action": "browse",
        "target": MATERIAL_TYPE_MAP[clean_material_type],
        "cn": clean_content_number,
        "include": BROWSE_INCLUDE_FIELDS_BY_TYPE[clean_material_type],
        "session_id": str(uuid4()),
    }


def parse_search_xml(
    xml_text: str,
    *,
    query: str,
    page: int,
    limit: int,
    material_type: str = "article",
) -> dict:
    clean_material_type = normalize_material_type(material_type)
    root = _parse_provider_xml(xml_text)
    _raise_for_provider_status(root)

    records = _record_elements(root)
    items = [
        item
        for record in records
        if (item := _normalize_search_record(record, material_type=clean_material_type))
    ]
    if records and not items:
        raise ScienceOnMalformedResponse()
    return {
        "status": "ok",
        "material_type": clean_material_type,
        "query": query,
        "page": normalize_page(page),
        "limit": normalize_limit(limit),
        "total_count": _provider_total_count(root, default=len(items)),
        "items": items,
        "facets": _build_page_facets(items),
    }


def parse_browse_xml(xml_text: str, *, material_type: str) -> dict:
    clean_material_type = normalize_material_type(material_type)
    root = _parse_provider_xml(xml_text)
    _raise_for_provider_status(root)
    records = _record_elements(root)
    if not records:
        raise ScienceOnMalformedResponse()
    raw_items = _record_values(records[0])
    title = _first_value(raw_items, "Title", "TI", "title")
    if not title:
        raise ScienceOnMalformedResponse()
    result = _normalize_public_detail(raw_items, material_type=clean_material_type)
    relationship_specs = (
        ("related_documents", "Similar"),
        ("citing_documents", "Citing"),
        ("reference_documents", "Cited"),
    )
    for public_name, prefix in relationship_specs:
        if clean_material_type == "article":
            result[public_name] = _normalize_linked_documents(records, prefix=prefix)
        else:
            result[public_name] = _empty_linked_documents()
    return result


def safe_scienceon_source_url(value: str) -> str:
    return _validated_scienceon_url(value, allow_content_number=False)


def make_scienceon_open_url(value: str) -> str:
    target = _validated_scienceon_url(value, allow_content_number=True)
    if not target:
        return ""
    link_id = uuid4().hex
    scienceon_link_cache.set(link_id, target)
    return f"/api/scienceon/open/{link_id}"


def resolve_scienceon_open_url(link_id: str) -> str:
    clean_link_id = _clean_text(link_id).lower()
    if not LINK_ID_RE.fullmatch(clean_link_id):
        return ""
    return scienceon_link_cache.get(clean_link_id) or ""


def make_scienceon_detail_ref(material_type: str, content_number: str) -> str:
    clean_material_type = normalize_material_type(material_type)
    clean_content_number = _clean_text(content_number)
    if not CONTENT_NUMBER_RE.fullmatch(clean_content_number):
        return ""
    detail_id = uuid4().hex
    scienceon_detail_ref_cache.set(detail_id, (clean_material_type, clean_content_number))
    return f"/api/scienceon/detail/{detail_id}"


def resolve_scienceon_detail_ref(detail_id: str) -> tuple[str, str] | None:
    clean_detail_id = _clean_text(detail_id).lower()
    if not LINK_ID_RE.fullmatch(clean_detail_id):
        return None
    value = scienceon_detail_ref_cache.get(clean_detail_id)
    if not isinstance(value, tuple) or len(value) != 2:
        return None
    material_type, content_number = value
    try:
        clean_material_type = normalize_material_type(str(material_type))
    except ValueError:
        return None
    clean_content_number = _clean_text(content_number)
    if not CONTENT_NUMBER_RE.fullmatch(clean_content_number):
        return None
    return clean_material_type, clean_content_number


def reset_scienceon_provider_budget() -> None:
    """Test/maintenance hook; never clears shared Redis keys."""
    scienceon_observability.reset_local()


def _consume_provider_attempt() -> None:
    allowed, retry_after = scienceon_observability.consume_provider_budget(
        limit=settings.rate_limit_scienceon_global_per_minute,
    )
    if not allowed:
        raise ScienceOnRateLimitError(retry_after_seconds=retry_after)


def _provider_get(params: Mapping[str, str | int], *, operation: str):
    endpoint = _validated_provider_endpoint(settings.scienceon_endpoint_url)
    try:
        response = get_with_retries(
            endpoint,
            params=params,
            timeout=(3.0, settings.scienceon_timeout_seconds),
            attempts=settings.scienceon_max_retries,
            retryable_status_codes=PROVIDER_RETRYABLE_STATUS_CODES,
            before_attempt=_consume_provider_attempt,
            max_response_bytes=MAX_PROVIDER_XML_BYTES,
        )
        if response.status_code == 429:
            raise ScienceOnRateLimitError(
                retry_after_seconds=_retry_after_seconds(response.headers.get("Retry-After"))
            )
        if response.status_code in (401, 403):
            raise ScienceOnAuthError()
        response.raise_for_status()
        declared_size = response.headers.get("Content-Length")
        try:
            if declared_size is not None and int(declared_size) > MAX_PROVIDER_XML_BYTES:
                raise ScienceOnMalformedResponse()
        except (TypeError, ValueError):
            pass
        return response
    except ScienceOnError:
        raise
    except requests.Timeout as exc:
        logger.warning("ScienceON %s timeout: %s", operation, type(exc).__name__)
        raise ScienceOnTimeoutError() from exc
    except requests.ConnectionError as exc:
        logger.warning("ScienceON %s connection failure: %s", operation, type(exc).__name__)
        raise ScienceOnConnectionError() from exc
    except requests.HTTPError as exc:
        status = exc.response.status_code if exc.response is not None else 0
        logger.warning("ScienceON %s HTTP failure: status=%s", operation, status)
        if status in (401, 403):
            raise ScienceOnAuthError() from exc
        if status == 429:
            headers = getattr(exc.response, "headers", {}) or {}
            raise ScienceOnRateLimitError(
                retry_after_seconds=_retry_after_seconds(headers.get("Retry-After"))
            ) from exc
        raise ScienceOnHttpError() from exc
    except requests.RequestException as exc:
        logger.warning("ScienceON %s request failure: %s", operation, type(exc).__name__)
        raise ScienceOnProviderError() from exc


def _validated_provider_endpoint(value: str) -> str:
    candidate = _clean_text(value)
    parsed = urlparse(candidate)
    try:
        port = parsed.port
    except ValueError as exc:
        raise ScienceOnConfigurationError() from exc
    if (
        parsed.scheme != "https"
        or (parsed.hostname or "").lower() != "apigateway.kisti.re.kr"
        or port not in {None, 443}
        or parsed.path != "/openapicall.do"
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
    ):
        raise ScienceOnConfigurationError()
    return candidate


def _normalize_search_record(record: ET.Element, *, material_type: str) -> dict | None:
    raw_items = _record_values(record)
    title = _first_value(raw_items, "Title", "TI", "title")
    if not title:
        return None
    content_number = _first_value(raw_items, "CN", "cn")
    source_raw = _first_value(raw_items, "ContentURL", "URL", "Link")
    source_fallback = _scienceon_detail_url(content_number, material_type=material_type)
    fulltext_raw = _first_value(raw_items, "FulltextURL", "FullTextURL", "fulltext_url")
    source_url = safe_scienceon_source_url(source_raw)
    fulltext_url = safe_scienceon_source_url(fulltext_raw)
    source_open_url = "" if source_url else make_scienceon_open_url(source_fallback)

    result = {
        "material_type": material_type,
        "document_type": _document_type(_first_value(raw_items, "DBCode")),
        "title": _limit_text(title, 500),
        "authors": _limit_text(_first_value(raw_items, "Author", "AU", "authors"), 500),
        "journal": _limit_text(_first_value(raw_items, "JournalName", "JN", "journal"), 300),
        "publisher": _limit_text(_first_value(raw_items, "Publisher", "PB", "publisher"), 300),
        "published_year": _limit_text(_first_value(raw_items, "Pubyear", "PY", "published_year"), 20),
        "published_date": _limit_text(_first_value(raw_items, "Pubdate", "PD", "published_date"), 40),
        "doi": _limit_text(_first_value(raw_items, "DOI", "DI", "doi"), 200),
        "keywords": _limit_text(_first_value(raw_items, "Keyword", "KW", "keywords"), 500),
        "abstract": _limit_text(_first_value(raw_items, "Abstract", "AB", "abstract"), 2000),
        "source_url": source_url,
        "source_open_url": source_open_url,
        "fulltext_url": fulltext_url,
        "fulltext_open_url": "" if fulltext_url else make_scienceon_open_url(fulltext_raw),
        "detail_url": make_scienceon_detail_ref(material_type, content_number),
    }
    pages = _limit_text(_first_value(raw_items, "PageInfo", "pages"), 100)
    if pages:
        result["pages"] = pages
    return result


def _normalize_public_detail(raw_items: dict[str, str], *, material_type: str) -> dict:
    source_raw = _first_value(raw_items, "ContentURL", "URL", "Link")
    fulltext_raw = _first_value(raw_items, "FulltextURL", "FullTextURL", "fulltext_url")
    content_number = _first_value(raw_items, "CN", "cn")
    source_fallback = _scienceon_detail_url(content_number, material_type=material_type)
    source_url = safe_scienceon_source_url(source_raw)
    fulltext_url = safe_scienceon_source_url(fulltext_raw)
    return {
        "status": "ok",
        "material_type": material_type,
        "document_type": _document_type(_first_value(raw_items, "DBCode")),
        "title": _limit_text(_first_value(raw_items, "Title", "TI", "title"), 500),
        "authors": _limit_text(_first_value(raw_items, "Author", "AU", "authors"), 500),
        "affiliation": _limit_text(_first_value(raw_items, "Affiliation", "affiliation"), 1000),
        "journal": _limit_text(_first_value(raw_items, "JournalName", "JN", "journal"), 300),
        "publisher": _limit_text(_first_value(raw_items, "Publisher", "PB", "publisher"), 300),
        "issn": _limit_identifier(_first_value(raw_items, "ISSN", "SN", "issn"), 100),
        "isbn": _limit_identifier(_first_value(raw_items, "ISBN", "BN", "isbn"), 100),
        "volume": _limit_text(_first_value(raw_items, "VolNo1", "volume"), 100),
        "issue": _limit_text(_first_value(raw_items, "VolNo2", "issue"), 100),
        "pages": _limit_text(_first_value(raw_items, "PageInfo", "pages"), 100),
        "published_year": _limit_text(_first_value(raw_items, "Pubyear", "PY", "published_year"), 20),
        "published_date": _limit_text(_first_value(raw_items, "Pubdate", "PD", "published_date"), 40),
        "doi": _limit_text(_first_value(raw_items, "DOI", "DI", "doi"), 200),
        "keywords": _limit_text(_first_value(raw_items, "Keyword", "KW", "keywords"), 500),
        "abstract": _limit_text(_first_value(raw_items, "Abstract", "AB", "abstract"), 5000),
        "source_url": source_url,
        "source_open_url": "" if source_url else make_scienceon_open_url(source_fallback),
        "fulltext_url": fulltext_url,
        "fulltext_open_url": "" if fulltext_url else make_scienceon_open_url(fulltext_raw),
    }


def _document_type(db_code: str) -> str:
    return DOCUMENT_TYPE_BY_DB_CODE.get(_clean_text(db_code).upper(), "other")


def _build_page_facets(items: list[dict]) -> dict:
    document_counts = Counter(
        item.get("document_type", "other")
        for item in items
        if item.get("document_type", "other") in DOCUMENT_TYPE_ORDER
    )
    year_counts = Counter(
        year
        for item in items
        if re.fullmatch(r"\d{4}", year := str(item.get("published_year") or ""))
    )
    source_counts: Counter[str] = Counter()
    for item in items:
        sources = {
            source
            for key in ("journal", "publisher")
            if (source := str(item.get(key) or "").strip())
        }
        source_counts.update(sources)

    return {
        "scope": "page",
        "document_types": [
            {"value": value, "count": document_counts[value]}
            for value in DOCUMENT_TYPE_ORDER
            if document_counts[value]
        ],
        "published_years": [
            {"value": value, "count": count}
            for value, count in sorted(year_counts.items(), reverse=True)[:10]
        ],
        "sources": [
            {"value": value, "count": count}
            for value, count in sorted(
                source_counts.items(),
                key=lambda pair: (-pair[1], pair[0].casefold()),
            )[:10]
        ],
    }


def _empty_linked_documents() -> dict:
    return {"total_count": 0, "truncated": False, "items": []}


def _normalize_linked_documents(records: list[ET.Element], *, prefix: str) -> dict:
    normalized: list[dict] = []
    seen: set[tuple[str, str, str]] = set()
    prefix_key = prefix.casefold()
    for record in records:
        for group in record.iter():
            values: dict[str, str] = {}
            for child in list(group):
                meta_code = (
                    child.attrib.get("metaCode") or child.attrib.get("metacode") or ""
                ).strip()
                if meta_code.casefold().startswith(prefix_key):
                    values[meta_code] = _clean_provider_text(" ".join(child.itertext()))
            item = _normalize_linked_document(values, prefix=prefix)
            if not item:
                continue
            identity = (
                item["title"].casefold(),
                item["authors"].casefold(),
                item["published_year"],
            )
            if identity in seen:
                continue
            seen.add(identity)
            normalized.append(item)

    total_count = len(normalized)
    items = normalized[:SCIENCEON_LINKED_DOCUMENT_LIMIT]
    return {
        "total_count": total_count,
        "truncated": total_count > len(items),
        "items": items,
    }


def _normalize_linked_document(values: dict[str, str], *, prefix: str) -> dict | None:
    title = _first_value(values, f"{prefix}Title")
    if not title:
        return None
    content_number = _first_value(values, f"{prefix}Cn")
    source_raw = _first_value(
        values,
        f"{prefix}ContentURL",
        f"{prefix}LinkResolver",
        f"{prefix}PMIDLink",
    )
    fulltext_raw = _first_value(values, f"{prefix}FulltextURL")
    source_fallback = _scienceon_detail_url(content_number, material_type="article")
    source_url = safe_scienceon_source_url(source_raw)
    fulltext_url = safe_scienceon_source_url(fulltext_raw)
    return {
        "title": _limit_text(title, 500),
        "authors": _limit_text(_first_value(values, f"{prefix}Author"), 500),
        "journal": _limit_text(_first_value(values, f"{prefix}JournalName"), 300),
        "published_year": _limit_text(_first_value(values, f"{prefix}Pubyear"), 20),
        "volume": _limit_text(_first_value(values, f"{prefix}VolNo1"), 100),
        "issue": _limit_text(_first_value(values, f"{prefix}VolNo2"), 100),
        "pages": _limit_text(_first_value(values, f"{prefix}Page"), 100),
        "doi": _limit_text(_first_value(values, f"{prefix}DOI"), 200),
        "source_url": source_url,
        "source_open_url": ""
        if source_url
        else make_scienceon_open_url(source_fallback or source_raw),
        "fulltext_url": fulltext_url,
        "fulltext_open_url": "" if fulltext_url else make_scienceon_open_url(fulltext_raw),
    }


def _scienceon_detail_url(content_number: str, *, material_type: str = "article") -> str:
    clean_content_number = _clean_text(content_number)
    if not CONTENT_NUMBER_RE.fullmatch(clean_content_number):
        return ""
    clean_material_type = normalize_material_type(material_type)
    path = "selectPORSrchReport.do" if clean_material_type == "report" else "selectPORSrchArticle.do"
    return (
        f"https://scienceon.kisti.re.kr/srch/{path}"
        f"?cn={quote(clean_content_number, safe='')}"
    )


def _validated_scienceon_url(value: str, *, allow_content_number: bool) -> str:
    candidate = _clean_text(value)
    if not candidate:
        return ""
    parsed = urlparse(candidate)
    try:
        port = parsed.port
    except ValueError:
        return ""
    host = (parsed.hostname or "").lower()
    allowed = any(host == allowed_host or host.endswith(f".{allowed_host}") for allowed_host in ALLOWED_SOURCE_HOSTS)
    if (
        parsed.scheme != "https"
        or port not in {None, 443}
        or not allowed
        or parsed.username is not None
        or parsed.password is not None
        or bool(parsed.fragment)
    ):
        return ""
    if not allow_content_number and (
        bool(parsed.query)
        or bool(SENSITIVE_PROVIDER_REFERENCE_RE.search(unquote(parsed.path)))
    ):
        return ""
    query_keys = {_normalized_query_key(key) for key, _ in parse_qsl(parsed.query, keep_blank_values=True)}
    forbidden_keys = set(FORBIDDEN_SOURCE_QUERY_KEYS)
    if not allow_content_number:
        forbidden_keys.add("cn")
    if query_keys & forbidden_keys or any(key.endswith("token") for key in query_keys):
        return ""
    return candidate


def _normalized_query_key(value: str) -> str:
    return re.sub(r"[^a-z0-9]", "", value.casefold())


def _parse_provider_xml(xml_text: str) -> ET.Element:
    if not isinstance(xml_text, str):
        raise ScienceOnMalformedResponse()
    try:
        if len(xml_text.encode("utf-8")) > MAX_PROVIDER_XML_BYTES:
            raise ScienceOnMalformedResponse()
    except UnicodeEncodeError as exc:
        raise ScienceOnMalformedResponse() from exc
    candidate = xml_text.lstrip()
    if re.search(r"<!\s*(?:DOCTYPE|ENTITY)\b", candidate, flags=re.IGNORECASE):
        raise ScienceOnMalformedResponse()
    try:
        root = ET.fromstring(candidate)
    except ET.ParseError as exc:
        raise ScienceOnMalformedResponse() from exc
    if _local_name(root.tag) != "MetaData":
        raise ScienceOnMalformedResponse()

    element_count = 0
    stack = [(root, 1)]
    while stack:
        element, depth = stack.pop()
        element_count += 1
        if element_count > MAX_PROVIDER_XML_ELEMENTS or depth > MAX_PROVIDER_XML_DEPTH:
            raise ScienceOnMalformedResponse()
        stack.extend((child, depth + 1) for child in list(element))
    return root


def _raise_for_provider_status(root: ET.Element) -> None:
    status_sections = [
        element
        for element in list(root)
        if _local_name(element.tag) in {"resultSummary", "errorDetail"}
    ]
    saw_status_code = False
    for section in status_sections:
        status_code = _first_text(section, "statusCode", "StatusCode", "resultCode", "errorCode")
        status_message = _first_text(section, "statusMsg", "resultMsg", "errorMessage")
        if not status_code:
            if status_message:
                raise ScienceOnProviderError()
            continue
        saw_status_code = True
        if status_code in {"0", "00", "200", "OK"}:
            continue
        combined = f"{status_code} {status_message}".upper()
        if _is_auth_error(status_code, status_message):
            logger.warning("ScienceON provider status rejected: type=auth")
            raise ScienceOnAuthError()
        if any(marker in combined for marker in RATE_LIMIT_MARKERS):
            logger.warning("ScienceON provider status rejected: type=rate_limit")
            raise ScienceOnRateLimitError()
        logger.warning("ScienceON provider status rejected: type=provider")
        raise ScienceOnProviderError()
    if not saw_status_code:
        raise ScienceOnMalformedResponse()


def _retry_after_seconds(value: object) -> int:
    try:
        return min(300, max(1, int(str(value).strip())))
    except (TypeError, ValueError):
        return 60


def _record_values(record: ET.Element) -> dict[str, str]:
    raw_items: dict[str, str] = {}
    for item in list(record):
        meta_code = (item.attrib.get("metaCode") or item.attrib.get("metacode") or "").strip()
        if meta_code:
            raw_items[meta_code] = _clean_provider_text(" ".join(item.itertext()))
    return raw_items


def _record_elements(root: ET.Element) -> list[ET.Element]:
    records: list[ET.Element] = []
    for record_list in _children_named(root, "recordList"):
        records.extend(_children_named(record_list, "record"))
    return records


def _provider_total_count(root: ET.Element, *, default: int) -> int:
    for summary in _children_named(root, "resultSummary"):
        value = _first_text(summary, "TotalCount", "totalCount")
        if value:
            return _parse_int(value, default=default)
    return default


def _children_named(root: ET.Element, name: str) -> list[ET.Element]:
    return [element for element in list(root) if _local_name(element.tag) == name]


def _first_text(root: ET.Element, *names: str) -> str:
    targets = set(names)
    for element in root.iter():
        if _local_name(element.tag) in targets:
            return _clean_text(element.text)
    return ""


def _first_value(data: dict[str, str], *names: str) -> str:
    lowered = {key.lower(): value for key, value in data.items()}
    for name in names:
        value = lowered.get(name.lower(), "")
        if value:
            return value
    return ""


def _clean_text(value: object) -> str:
    if value is None:
        return ""
    return re.sub(r"\s+", " ", str(value)).strip()


class _ProviderTextParser(HTMLParser):
    """Reduce provider-supplied HTML fragments to bounded plain text."""

    _SEPARATORS = {
        "br",
        "div",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "li",
        "ol",
        "p",
        "table",
        "td",
        "th",
        "tr",
        "ul",
    }
    _SKIPPED = {"noscript", "script", "style", "template"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self._skip_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        del attrs
        clean_tag = tag.casefold()
        if clean_tag in self._SKIPPED:
            self._skip_depth += 1
        elif self._skip_depth == 0 and clean_tag in self._SEPARATORS:
            self.parts.append(" ")

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        del attrs
        if self._skip_depth == 0 and tag.casefold() in self._SEPARATORS:
            self.parts.append(" ")

    def handle_endtag(self, tag: str) -> None:
        clean_tag = tag.casefold()
        if clean_tag in self._SKIPPED:
            self._skip_depth = max(0, self._skip_depth - 1)
        elif self._skip_depth == 0 and clean_tag in self._SEPARATORS:
            self.parts.append(" ")

    def handle_data(self, data: str) -> None:
        if self._skip_depth == 0:
            self.parts.append(data)


def _clean_provider_text(value: object) -> str:
    if value is None:
        return ""
    parser = _ProviderTextParser()
    try:
        parser.feed(str(value))
        parser.close()
    except Exception:
        # HTMLParser is deliberately forgiving, but fail closed to text-only
        # output if a future parser implementation raises on malformed input.
        return _clean_text(re.sub(r"<[^>]*>", " ", str(value)))
    return _clean_text(" ".join(parser.parts))


def _clean_secret(value: object) -> str:
    text = _clean_text(value)
    if not text or len(text) > 256 or any(ch.isspace() for ch in text):
        return ""
    return text


def _limit_text(value: str, limit: int) -> str:
    text = _clean_text(value)
    return text[:limit].strip()


def _limit_identifier(value: str, limit: int) -> str:
    text = _limit_text(value, limit).strip(" ;,|")
    return text if any(character.isdigit() for character in text) else ""


def _parse_int(value: str, *, default: int) -> int:
    try:
        return max(0, int(str(value).replace(",", "")))
    except (TypeError, ValueError):
        return default


def _parse_datetime(value: object) -> datetime | None:
    text = _clean_text(value)
    if not text:
        return None
    try:
        normalized = text.replace("Z", "+00:00")
        parsed = datetime.fromisoformat(normalized)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone(timedelta(hours=9)))
    return parsed


def _year_filter_value(year_from: int | None, year_to: int | None) -> str:
    if year_from is not None and year_to is not None:
        return f"{year_from}~{year_to}"
    if year_from is not None:
        return f"{year_from}~2100"
    if year_to is not None:
        return f"1900~{year_to}"
    return ""


def _is_auth_error(code: str, message: str) -> bool:
    combined = f"{code} {message}".upper()
    return any(marker in combined for marker in AUTH_ERROR_MARKERS) or "TOKEN" in combined or "AUTH" in combined


def _local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]
