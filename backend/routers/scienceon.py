"""Public ScienceON search, lazy-detail, and safe redirect endpoints."""

from __future__ import annotations

import logging

from fastapi import APIRouter, Query
from starlette.responses import JSONResponse, RedirectResponse

from backend.api.scienceon import (
    SCIENCEON_SEARCH_ERROR_MESSAGE,
    ScienceOnAuthError,
    ScienceOnError,
    ScienceOnRateLimitError,
    get_scienceon_detail,
    normalize_limit,
    normalize_material_type,
    normalize_page,
    normalize_search_field,
    normalize_sort,
    normalize_year_range,
    resolve_scienceon_open_url,
    search_scienceon,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/scienceon", tags=["scienceon"])


@router.get("/search")
def api_scienceon_search(
    q: str = Query(default="", max_length=100),
    material_type: str = Query(default="article"),
    field: str = Query(default="all"),
    year_from: int | None = Query(default=None),
    year_to: int | None = Query(default=None),
    sort: str = Query(default="relevance"),
    page: int = Query(default=1),
    limit: int = Query(default=10),
):
    clean_query = " ".join(q.split())
    safe_page = normalize_page(page)
    safe_limit = normalize_limit(limit)
    if not clean_query:
        return _error_response(
            message="검색어를 입력하세요.",
            material_type="article",
            query="",
            page=safe_page,
            limit=safe_limit,
            status_code=400,
        )
    try:
        safe_material_type = normalize_material_type(material_type)
        safe_field = normalize_search_field(field, safe_material_type)
        safe_sort = normalize_sort(sort, safe_material_type)
        safe_year_from, safe_year_to = normalize_year_range(year_from, year_to)
    except ValueError:
        return _error_response(
            message="상세 검색 조건을 확인해 주세요.",
            material_type="article",
            query=clean_query,
            page=safe_page,
            limit=safe_limit,
            status_code=400,
        )

    try:
        return search_scienceon(
            query=clean_query,
            material_type=safe_material_type,
            field=safe_field,
            year_from=safe_year_from,
            year_to=safe_year_to,
            sort=safe_sort,
            page=safe_page,
            limit=safe_limit,
        )
    except ValueError:
        return _error_response(
            message="검색 조건을 확인해 주세요.",
            material_type=safe_material_type,
            query=clean_query,
            page=safe_page,
            limit=safe_limit,
            status_code=400,
        )
    except ScienceOnRateLimitError as exc:
        logger.warning("ScienceON provider rate limited")
        return _error_response(
            message=exc.public_message,
            material_type=safe_material_type,
            query=clean_query,
            page=safe_page,
            limit=safe_limit,
            status_code=429,
            headers={"Retry-After": str(exc.retry_after_seconds)},
        )
    except ScienceOnAuthError as exc:
        logger.warning("ScienceON auth/runtime not ready: %s", type(exc).__name__)
        return _error_response(
            message=exc.public_message,
            material_type=safe_material_type,
            query=clean_query,
            page=safe_page,
            limit=safe_limit,
            status_code=503,
        )
    except ScienceOnError as exc:
        logger.warning("ScienceON search failed: %s", type(exc).__name__)
        return _error_response(
            message=exc.public_message,
            material_type=safe_material_type,
            query=clean_query,
            page=safe_page,
            limit=safe_limit,
            status_code=502,
        )


@router.get("/detail/{detail_id}")
def api_scienceon_detail(detail_id: str):
    try:
        detail = get_scienceon_detail(detail_id)
    except ScienceOnRateLimitError as exc:
        return JSONResponse(
            {"status": "error", "message": exc.public_message},
            status_code=429,
            headers={"Retry-After": str(exc.retry_after_seconds)},
        )
    except ScienceOnAuthError as exc:
        return JSONResponse(
            {"status": "error", "message": exc.public_message},
            status_code=503,
        )
    except ScienceOnError as exc:
        logger.warning("ScienceON detail failed: %s", type(exc).__name__)
        return JSONResponse(
            {"status": "error", "message": exc.public_message},
            status_code=502,
        )
    if detail is None:
        return JSONResponse(
            {"status": "error", "message": "상세정보가 만료되었습니다. 다시 검색해 주세요."},
            status_code=404,
        )
    return detail


@router.get("/open/{link_id}", include_in_schema=False)
def api_scienceon_open(link_id: str):
    target = resolve_scienceon_open_url(link_id)
    if not target:
        return JSONResponse(
            {"message": "링크가 만료되었습니다. 다시 검색해 주세요."},
            status_code=404,
        )
    return RedirectResponse(target, status_code=302)


def _error_response(
    *,
    message: str,
    material_type: str,
    query: str,
    page: int,
    limit: int,
    status_code: int,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    return JSONResponse(
        {
            "status": "error",
            "material_type": material_type,
            "query": query,
            "page": page,
            "limit": limit,
            "total_count": 0,
            "items": [],
            "facets": {
                "scope": "page",
                "document_types": [],
                "published_years": [],
                "sources": [],
            },
            "message": message or SCIENCEON_SEARCH_ERROR_MESSAGE,
        },
        status_code=status_code,
        headers=headers,
    )
