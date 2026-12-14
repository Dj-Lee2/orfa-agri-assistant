#!/usr/bin/env python3
"""Credential-safe production smoke for ORFA's ScienceON public boundary."""

from __future__ import annotations

import argparse
import re
import time
from typing import Any, Protocol
from urllib.parse import urljoin

import requests

DETAIL_PATH_RE = re.compile(r"^/api/scienceon/detail/[a-f0-9]{32}$")
PROVIDER_REFERENCE_RE = re.compile(
    r"(?:JAKO|JAFO|TRKO|KOSEN|NPAP|DIKO)[A-Z0-9._:-]*\d[A-Z0-9._:-]*",
    re.IGNORECASE,
)
INTERNAL_QUERY_RE = re.compile(r"[?&](?:cn|dbt|dbcode|contentnumber)=", re.IGNORECASE)
PUBLIC_DOCUMENT_TYPES = {
    "domestic_article",
    "international_article",
    "conference_paper",
    "thesis",
    "national_rd_report",
    "analysis_report",
    "other",
}
FORBIDDEN_PUBLIC_KEYS = {
    "accesstoken",
    "accounts",
    "authkey",
    "clientid",
    "cn",
    "macaddress",
    "parameterdata",
    "refreshtoken",
    "sessionid",
    "token",
}


class SmokeFailure(RuntimeError):
    pass


# 외부(KISTI) 쪽 일시 장애만 다시 묻는다 — 2026-10-06 배포 2회가 502 한 번에 자동 롤백됐다.
# 계약 위반·내부 식별자 노출·4xx·끝까지 5xx면 그대로 실패(fail-closed).
TRANSIENT_STATUS = {502, 503, 504}
RETRY_ATTEMPTS = 3
RETRY_DELAY_SECONDS = 10.0


def _get(session: Any, url: str, *, delay: float = RETRY_DELAY_SECONDS, **kwargs: Any) -> Any:
    """GET with a short retry for transient upstream failures (502/503/504·연결 끊김·시간 초과)."""
    last_exc: Exception | None = None
    response = None
    for attempt in range(1, RETRY_ATTEMPTS + 1):
        try:
            response = session.get(url, **kwargs)
        except (requests.ConnectionError, requests.Timeout) as exc:
            last_exc = exc
            response = None
        else:
            last_exc = None
            if response.status_code not in TRANSIENT_STATUS:
                return response
        if attempt < RETRY_ATTEMPTS:
            print(f"SCIENCEON_SMOKE_RETRY attempt={attempt} status="
                  f"{getattr(response, 'status_code', type(last_exc).__name__)}", flush=True)
            time.sleep(delay)
    if last_exc is not None:
        raise SmokeFailure(f"request failed after {RETRY_ATTEMPTS} attempts: {type(last_exc).__name__}") from last_exc
    return response


class _ResponseLike(Protocol):
    status_code: int

    def json(self) -> Any: ...


def _json_object(response: _ResponseLike, label: str) -> dict[str, Any]:
    if response.status_code != 200:
        raise SmokeFailure(f"{label} status={response.status_code}")
    try:
        payload = response.json()
    except Exception as exc:
        raise SmokeFailure(f"{label} returned invalid JSON") from exc
    if not isinstance(payload, dict):
        raise SmokeFailure(f"{label} returned a non-object payload")
    return payload


def _normalized_key(value: object) -> str:
    return re.sub(r"[^a-z0-9]", "", str(value).casefold())


def _forbidden_keys(value: object) -> set[str]:
    found: set[str] = set()
    if isinstance(value, dict):
        for key, nested in value.items():
            normalized = _normalized_key(key)
            if normalized in FORBIDDEN_PUBLIC_KEYS or normalized.endswith("token"):
                found.add(normalized)
            found.update(_forbidden_keys(nested))
    elif isinstance(value, list):
        for nested in value:
            found.update(_forbidden_keys(nested))
    return found


def _contains_internal_reference(value: object) -> bool:
    if isinstance(value, dict):
        return any(_contains_internal_reference(nested) for nested in value.values())
    if isinstance(value, list):
        return any(_contains_internal_reference(nested) for nested in value)
    if isinstance(value, str):
        return bool(PROVIDER_REFERENCE_RE.search(value) or INTERNAL_QUERY_RE.search(value))
    return False


def _verify_facets(payload: dict[str, Any], label: str) -> None:
    facets = payload.get("facets")
    if not isinstance(facets, dict) or facets.get("scope") != "page":
        raise SmokeFailure(f"{label} invalid facets scope")
    for key in ("document_types", "published_years", "sources"):
        items = facets.get(key)
        if not isinstance(items, list) or len(items) > 10:
            raise SmokeFailure(f"{label} invalid facets {key}")
        values: set[str] = set()
        for item in items:
            if not isinstance(item, dict):
                raise SmokeFailure(f"{label} invalid facets {key}")
            value = item.get("value")
            count = item.get("count")
            if (
                not isinstance(value, str)
                or not value
                or value in values
                or not isinstance(count, int)
                or isinstance(count, bool)
                or not 1 <= count <= 20
            ):
                raise SmokeFailure(f"{label} invalid facets {key}")
            values.add(value)


def _verify_linked_collections(detail: dict[str, Any], label: str) -> None:
    for key in ("related_documents", "citing_documents", "reference_documents"):
        collection = detail.get(key)
        if not isinstance(collection, dict):
            raise SmokeFailure(f"{label} missing {key}")
        items = collection.get("items")
        total_count = collection.get("total_count")
        truncated = collection.get("truncated")
        if (
            not isinstance(items, list)
            or len(items) > 20
            or not isinstance(total_count, int)
            or isinstance(total_count, bool)
            or total_count < len(items)
            or not isinstance(truncated, bool)
        ):
            raise SmokeFailure(f"{label} invalid {key} contract")
        if any(not isinstance(item, dict) or not item.get("title") for item in items):
            raise SmokeFailure(f"{label} invalid {key} item")


def run_smoke(
    session: Any,
    base_url: str,
    *,
    timeout_seconds: float | int = 20,
    retry_delay: float = RETRY_DELAY_SECONDS,
) -> dict[str, int]:
    base = base_url.rstrip("/") + "/"
    _json_object(
        _get(session, urljoin(base, "api/session"), delay=retry_delay, timeout=timeout_seconds),
        "session bootstrap",
    )

    counts: dict[str, int] = {}
    detail_count = 0
    for material_type in ("article", "report"):
        response = _get(
            session,
            urljoin(base, "api/scienceon/search"),
            delay=retry_delay,
            params={
                "q": "토양",
                "material_type": material_type,
                "field": "all",
                "sort": "relevance",
                "page": 1,
                "limit": 1,
            },
            timeout=timeout_seconds,
        )
        payload = _json_object(response, f"{material_type} search")
        forbidden = _forbidden_keys(payload)
        if forbidden:
            raise SmokeFailure(f"{material_type} search exposed forbidden public keys")
        if _contains_internal_reference(payload):
            raise SmokeFailure(f"{material_type} search exposed an internal provider reference")
        if payload.get("status") != "ok" or payload.get("material_type") != material_type:
            raise SmokeFailure(f"{material_type} search contract mismatch")
        _verify_facets(payload, f"{material_type} search")
        items = payload.get("items")
        if not isinstance(items, list) or not items:
            raise SmokeFailure(f"{material_type} search returned no verifiable item")
        if items[0].get("document_type") not in PUBLIC_DOCUMENT_TYPES:
            raise SmokeFailure(f"{material_type} search document type mismatch")
        counts[f"{material_type}_items"] = len(items)

        detail_path = items[0].get("detail_url") if isinstance(items[0], dict) else None
        if not isinstance(detail_path, str) or not DETAIL_PATH_RE.fullmatch(detail_path):
            raise SmokeFailure(f"{material_type} detail URL contract mismatch")
        detail = _json_object(
            _get(session, urljoin(base, detail_path.lstrip("/")), delay=retry_delay, timeout=timeout_seconds),
            f"{material_type} detail",
        )
        forbidden = _forbidden_keys(detail)
        if forbidden:
            raise SmokeFailure(f"{material_type} detail exposed forbidden public keys")
        if _contains_internal_reference(detail):
            raise SmokeFailure(f"{material_type} detail exposed an internal provider reference")
        if detail.get("status") != "ok" or detail.get("material_type") != material_type or not detail.get("title"):
            raise SmokeFailure(f"{material_type} detail contract mismatch")
        if detail.get("document_type") not in PUBLIC_DOCUMENT_TYPES:
            raise SmokeFailure(f"{material_type} detail document type mismatch")
        _verify_linked_collections(detail, f"{material_type} detail")
        detail_count += 1

    return {**counts, "details": detail_count}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="https://www.orfa.shop")
    parser.add_argument("--timeout", type=float, default=20)
    args = parser.parse_args()
    result = run_smoke(requests.Session(), args.base_url, timeout_seconds=args.timeout)
    print(
        "SCIENCEON_SMOKE_OK "
        f"article_items={result['article_items']} "
        f"report_items={result['report_items']} details={result['details']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
