"""흙토람 농업 종합 대시보드 API 라우터."""

import logging
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Path as ApiPath, Query
from fastapi.responses import FileResponse

from backend.api.kamis import get_daily_price, get_eco_price, get_price_trend
from backend.api.weather import (
    list_sido as weather_list_sido,
    list_sigungu as weather_list_sigungu,
    list_dong as weather_list_dong,
    list_ri as weather_list_ri,
    search_grid as weather_search_grid,
    lookup_grid as weather_lookup_grid,
    resolve_warning_region as weather_resolve_warning_region,
    get_weather_all,
)
from backend.api.weather_warnings import get_weather_warnings
from backend.api.weather_normals import get_normals as get_weather_normals
from backend.api.nongsaro import (
    get_farm_work_detail,
    get_farm_work_groups,
    get_farm_work_recommendations,
    get_farm_work_schedules,
)
from backend.api.pest_db import get_pest_list, get_pest_detail, get_crop_names
from backend.api.crop_db import (
    get_crop_list as get_crop_db_list,
    get_crop_detail as get_crop_db_detail,
    get_crop_categories as get_crop_db_categories,
)
from backend.api.address import (
    get_sido_list, get_sigungu_list, get_dong_list, get_ri_list, search_address,
)
from backend.api.soil import get_all_soil_by_region, get_soil_by_region
from backend.api.weather_outlook import get_agri_recent, get_mid_outlook
from backend.api import weather_period
from backend.api.env_map import soil_chem_stats, weather_store as env_map_weather_store
from backend.api.env_map_parcels import parcels_near as env_map_parcels_near
from backend.api.fertilizer import (
    get_crop_categories,
    get_crop_list,
    get_fertilizer_prescription,
)
from backend.api.pdf_map import load_pdf_map

router = APIRouter(prefix="/api", tags=["dashboard"])
logger = logging.getLogger(__name__)

SAFE_DOCUMENT_TYPES = {"markdown", "pdf"}


def _safe_document_metadata(metadata: object) -> dict:
    """Return only public document metadata needed by the info dialog."""
    if not isinstance(metadata, dict):
        return {}

    safe: dict[str, str] = {}
    document_type = metadata.get("document_type")
    if isinstance(document_type, str) and document_type in SAFE_DOCUMENT_TYPES:
        safe["document_type"] = document_type

    publish_url = metadata.get("publish_url")
    if isinstance(publish_url, str) and publish_url.startswith(("https://", "http://")):
        safe["publish_url"] = publish_url
    return safe


def _public_document_row(row: dict) -> dict:
    return {
        "id": row.get("id"),
        "filename": row.get("filename"),
        "title": row.get("title"),
        "total_pages": row.get("total_pages"),
        "ingested_at": row.get("ingested_at"),
        "metadata": _safe_document_metadata(row.get("metadata")),
    }


# -- 문서 목록 --

def _display_title(source_title: str) -> str:
    """'농업기술길잡이_고추_2020.pdf' → '농업기술길잡이 고추 (2020)' — 확장자·밑줄을 읽기 좋게."""
    import re

    stem = re.sub(r"\.(pdf|PDF)$", "", source_title or "").strip()
    match = re.match(r"^(.*?)[ _]?((?:19|20)\d{2})$", stem)
    body, year = (match.group(1), match.group(2)) if match else (stem, "")
    body = re.sub(r"\s+", " ", body.replace("_", " ")).strip(" -_")
    return f"{body} ({year})" if year and body else (body or stem)


@router.get("/documents")
def api_documents():
    """등록 문서(매뉴얼) 목록 — 챗 문헌 검색이 실제로 찾는 문서(`chunks_recursive_v3`)와 같은 목록.

    (2026-10-07: legacy `documents` 표는 보강 문헌을 모르고 검색하지 않는 노트가 섞여 있어 안내 목록이 어긋났다.)
    """
    from backend.chat.doc_kinds import doc_kind
    from backend.db.operations import list_searched_documents

    rows = []
    for row in list_searched_documents():
        rows.append({
            "id": row.get("id"),
            "filename": row.get("filename"),
            "title": _display_title(str(row.get("filename") or "")),
            # organic = 유기농업 매뉴얼, general = 일반 재배기술 자료(관행 농법 포함)
            "kind": doc_kind(str(row.get("filename") or "")),
            "total_pages": row.get("total_pages"),
            "ingested_at": row.get("ingested_at"),
            "metadata": {"document_type": "pdf"},
        })
    rows.sort(key=lambda r: r["title"])
    return {"documents": rows}


# -- PDF 서빙 (로컬 디렉토리 ORFA_PDF_DIR) --
# 파일명→해시 키 로더는 chat 라우터의 인용 URL 생성과 공유(backend/api/pdf_map.py).


@router.get("/pdf/{filename:path}")
def api_pdf(filename: str):
    """로컬 PDF 디렉토리에서 해시 키 파일을 인라인으로 서빙한다."""
    from backend.config import settings

    pdf_map = load_pdf_map()
    storage_key = pdf_map.get(filename)

    if not storage_key:
        return {"status": "error", "message": "파일을 찾을 수 없습니다"}

    pdf_root = Path(settings.pdf_dir).expanduser().resolve()
    file_path = (pdf_root / storage_key).resolve()
    # pdf_map 값은 자체 생성 해시 키지만, 경로 탈출은 방어적으로 차단한다.
    if not file_path.is_relative_to(pdf_root) or not file_path.is_file():
        return {"status": "error", "message": "파일을 찾을 수 없습니다"}
    # Content-Disposition 미설정 → 브라우저 인라인 뷰어(#page= 앵커) 유지.
    return FileResponse(str(file_path), media_type="application/pdf")


# -- 농산물 시세 --

@router.get("/price")
def api_price(category: str | None = None, refresh: bool = False):
    return get_daily_price(category, force_refresh=refresh)


@router.get("/price/eco")
def api_eco_price(refresh: bool = False):
    return get_eco_price(force_refresh=refresh)


@router.get("/price/trend")
def api_price_trend(item_code: str = "", kind_code: str = "", rank_code: str = "", refresh: bool = False):
    """품목별 기간 추이 (국내 수집 스냅샷 전용 — scripts/collect_price_snapshots.py trend)."""
    return get_price_trend(item_code=item_code, kind_code=kind_code, rank_code=rank_code, refresh=refresh)


# -- 날씨 (기상청 단기예보 2.0: 실황 + 시간별 + 일별) --

@router.get("/weather")
def api_weather(
    sido: str = "서울특별시",
    sigungu: str = "",
    dong: str = "",
    ri: str = "",
    forecast_area: Annotated[str, Query(max_length=100)] = "",
    nx: Annotated[int | None, Query(ge=1, le=149)] = None,
    ny: Annotated[int | None, Query(ge=1, le=253)] = None,
):
    """현재 실황 + 6시간 시간별 + 5일 일별(+ 중기 5~10일, 농업기상 지난 7일)을 한 번에 반환.

    nx/ny가 직접 들어오면 그대로 사용, 없으면 현재 법정주소/행정동 이름에서 격자를 찾는다.
    """
    requested_label = f"{sido} {sigungu} {dong} {ri}".strip()
    if (nx is None) != (ny is None):
        return {
            "status": "error",
            "message": "격자 좌표는 X와 Y를 함께 입력해야 합니다.",
            "label": requested_label or sido,
        }
    if nx is not None and ny is not None:
        return get_weather_all(int(nx), int(ny), label=requested_label, grid_level="custom", is_representative=False)
    grid = weather_lookup_grid(sido, sigungu, dong, ri, forecast_area)
    if grid and grid.get("requires_forecast_area"):
        return {
            "status": "needs_location_choice",
            "label": grid["requested_label"],
            "requested_label": grid["requested_label"],
            "grid_level": "dong",
            "is_representative": True,
            "requires_forecast_area": True,
            "matched_as": grid.get("matched_as"),
            "forecast_areas": grid.get("forecast_areas", []),
            "message": "이 지역은 여러 기상 예보구역에 걸쳐 있습니다. 실제 농장과 가까운 기준 지역을 선택해 주세요.",
        }
    if not grid or grid.get("grid_level") != "dong":
        message = (
            "선택한 지역의 기상 위치를 찾지 못했습니다. 지역을 다시 선택해 주세요."
            if dong
            else "읍·면·동을 선택해야 날씨를 조회할 수 있습니다"
        )
        return {"status": "error", "message": message, "label": requested_label or sido}
    result = get_weather_all(
        grid["nx"],
        grid["ny"],
        label=grid["label"],
        grid_level=grid.get("grid_level", "custom"),
        is_representative=bool(grid.get("is_representative", False)),
        requested_label=grid.get("requested_label"),
        matched_as=grid.get("matched_as"),
        forecast_area=grid.get("forecast_area"),
        resolved_from_multiple=bool(grid.get("resolved_from_multiple", False)),
    )
    # 중기예보(5~10일 뒤)·농업기상 관측(지난 7일) — 부가 정보라 실패하면 빼고 보낸다. 둘을 함께 부른다.
    with ThreadPoolExecutor(max_workers=2) as pool:
        mid_future = pool.submit(get_mid_outlook, sido, sigungu)
        agri_future = pool.submit(get_agri_recent, sido, sigungu)
        extras = {}
        for name, future in (("outlook", mid_future), ("agri", agri_future)):
            try:
                value = future.result(timeout=15)
            except Exception:
                value = None
            if value:
                extras[name] = value
    if extras:
        result = {**result, **extras}
    # 단기·중기 예보 날짜에 맞춘 시군구 최근접 관측소 평년 기온(1991–2020). 표 조회라 외부 호출이 없고,
    # 지역을 못 찾거나 표에 문제가 있어도 날씨 응답은 그대로 보낸다(화면은 평년 칸 없이 그린다).
    try:
        dates = [str(d.get("date") or "") for d in (result.get("daily") or {}).get("days") or []]
        dates += [str(d.get("date") or "") for d in (result.get("outlook") or {}).get("days") or [] if str(d.get("date") or "") not in dates]
        normals = get_weather_normals(sido, sigungu, dates) if dates else None
    except Exception:
        normals = None
    if normals:
        result = {**result, "normals": normals}
    return result


@router.get("/weather/period/stations")
def api_weather_period_stations(sido: Annotated[str, Query(max_length=40)] = "", sigungu: Annotated[str, Query(max_length=40)] = ""):
    """기간 그래프 지점 후보 — 시군구 안 농업기상 지점, 가까운 기상청 ASOS 3곳, 전국 평균(62개 지점), ASOS 전체."""
    return weather_period.stations_for(sido, sigungu)


@router.get("/weather/period")
def api_weather_period(
    source: Annotated[str, Query(max_length=8)] = "agri",
    station: Annotated[str, Query(max_length=20)] = "",
    start: Annotated[str, Query(max_length=10)] = "",
    end: Annotated[str, Query(max_length=10)] = "",
    sido: Annotated[str, Query(max_length=40)] = "",
    sigungu: Annotated[str, Query(max_length=40)] = "",
    normals: Annotated[str, Query(max_length=10)] = "wmo",
):
    """고른 지점·기간의 일별 기온(평균·최고·최저)·강수량 + 평년 기온(normals=wmo 1991–2020 | recent30 1996–2025). 결측은 null."""
    try:
        return weather_period.get_period(source, station, start, end, sido, sigungu, normals=normals)
    except weather_period.PeriodError as exc:
        return {"status": "error", "message": str(exc)}
    except Exception as exc:
        logger.warning("기간 기상 조회 실패: %s", type(exc).__name__)
        return {"status": "error", "message": "관측 자료를 불러오지 못했습니다. 잠시 뒤 다시 조회해 주세요."}


@router.get("/env-map/weather")
def api_env_map_weather():
    """농업 환경 지도 — 시군구 대표 격자의 시각별 기온·강수·습도·바람(지난 발표 묶음을 바로 준다)."""
    return env_map_weather_store.get()


@router.get("/env-map/soil")
def api_env_map_soil():
    """농업 환경 지도 — 시군구별 농경지 화학성 구간 면적(흙토람 통계, 정적)."""
    return soil_chem_stats()


@router.get("/env-map/parcels")
def api_env_map_parcels(
    lon: Annotated[float, Query(ge=124.0, le=132.0)],
    lat: Annotated[float, Query(ge=33.0, le=39.0)],
):
    """농업 환경 지도 — 지점 반경 1km 팜맵 필지 중 토양검정 자료가 있는 필지(경계 + 최근 검정값)."""
    return env_map_parcels_near(lon, lat)


@router.get("/weather/warnings")
def api_weather_warnings(sido: str = "", sigungu: str = ""):
    """현재 발효 중인 기상특보(전국 요약 + 지역 매칭).

    원천 장애 시에도 200 + status="unavailable"로 응답한다(프론트는 배너 숨김).
    """
    provider_region = weather_resolve_warning_region(sido, sigungu)
    result = get_weather_warnings(
        sido=provider_region["sido"],
        sigungu=provider_region["sigungu"],
    )
    result["region"] = {
        **result.get("region", {}),
        "sido": sido,
        "sigungu": sigungu,
    }
    return result


@router.get("/weather/search")
def api_weather_search(q: str = "", limit: int = 12):
    return {"items": weather_search_grid(q, max(1, min(limit, 20)))}


@router.get("/weather/sido")
def api_weather_sido():
    return {"items": weather_list_sido()}


@router.get("/weather/sigungu")
def api_weather_sigungu(sido: str):
    return {"items": weather_list_sigungu(sido)}


@router.get("/weather/dong")
def api_weather_dong(sido: str, sigungu: str):
    return {"items": weather_list_dong(sido, sigungu)}


@router.get("/weather/ri")
def api_weather_ri(sido: str, sigungu: str, dong: str):
    return {"items": weather_list_ri(sido, sigungu, dong)}


# -- 작물/병해충 --

@router.get("/crop/list")
def api_crop_db_list(
    crop: Annotated[str, Query(max_length=100)] = "",
    q: Annotated[str, Query(max_length=100)] = "",
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
):
    return get_crop_db_list(crop=crop, query=q, page=page, page_size=page_size)


@router.get("/crop/detail/{crop_id}")
def api_crop_db_detail(crop_id: Annotated[int, ApiPath(ge=1)]):
    return get_crop_db_detail(crop_id)


@router.get("/crop/categories")
def api_crop_db_categories():
    return get_crop_db_categories()


# -- 농사로 농작업일정 --

@router.get("/farm-work/groups")
def api_farm_work_groups():
    return get_farm_work_groups()


@router.get("/farm-work/schedules")
def api_farm_work_schedules(group: str = ""):
    return get_farm_work_schedules(group)


@router.get("/farm-work/recommendations")
def api_farm_work_recommendations(group: str = "", schedule: str = "", date: str = ""):
    return get_farm_work_recommendations(group, schedule, date)


@router.get("/farm-work/detail")
def api_farm_work_detail(group: str = "", schedule: str = ""):
    return get_farm_work_detail(group, schedule)


@router.get("/pest/list")
def api_pest_list(
    crop: Annotated[str, Query(max_length=100)] = "",
    q: Annotated[str, Query(max_length=100)] = "",
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
):
    return get_pest_list(crop=crop, query=q, page=page, page_size=page_size)


@router.get("/pest/detail/{pest_id}")
def api_pest_detail(pest_id: Annotated[int, ApiPath(ge=1)]):
    return get_pest_detail(pest_id)


@router.get("/pest/crops")
def api_pest_crops():
    return get_crop_names()


# -- 주소/법정동코드 --

@router.get("/address/sido")
def api_sido():
    return get_sido_list()


@router.get("/address/sigungu")
def api_sigungu(sido_name: str = "서울특별시"):
    return get_sigungu_list(sido_name)


@router.get("/address/dong")
def api_dong(address: str = "서울특별시 강남구"):
    return get_dong_list(address)


@router.get("/address/ri")
def api_ri(address: str = "전라남도 나주시 봉황면"):
    return get_ri_list(address)


@router.get("/address/search")
def api_address_search(q: str = "", leaf: bool = False):
    if not q:
        return {"status": "error", "message": "검색어를 입력하세요", "items": []}
    return search_address(q, leaf_only=leaf)


# -- 토양검정 --

@router.get("/soil")
def api_soil(
    stdg_cd: Annotated[str, Query(pattern=r"^(?:\d{10})?$")] = "",
    page_size: Annotated[int, Query(ge=1, le=200)] = 50,
    page_no: Annotated[int, Query(ge=1, le=100)] = 1,
    fetch_all: bool = False,
):
    if not stdg_cd:
        return {"status": "error", "message": "법정동코드(stdg_cd)를 입력하세요", "items": []}
    if fetch_all:
        return get_all_soil_by_region(stdg_cd)
    return get_soil_by_region(stdg_cd, page_size, page_no)


# -- 비료 사용처방 --

@router.get("/fertilizer/categories")
def api_fertilizer_categories():
    return get_crop_categories()


@router.get("/fertilizer/crops")
def api_fertilizer_crops(category: str = "", keyword: str = ""):
    return get_crop_list(category, keyword)


@router.get("/fertilizer/prescription")
def api_fertilizer_prescription(
    pnu_code: Annotated[str, Query(pattern=r"^(?:\d{19})?$")] = "",
    crop_code: Annotated[str, Query(pattern=r"^(?:\d{5})?$")] = "",
    rice_qlt_code: Annotated[str, Query(pattern=r"^\d{1,2}$")] = "1",
    animix_ratio_cattl: Annotated[int, Query(ge=0, le=100)] = 25,
    animix_ratio_pig: Annotated[int, Query(ge=0, le=100)] = 14,
    animix_ratio_chick: Annotated[int, Query(ge=0, le=100)] = 26,
    animix_ratio_sawdust: Annotated[int, Query(ge=0, le=100)] = 21,
):
    if not pnu_code:
        return {"status": "error", "message": "토양검정 필지를 먼저 선택하세요", "item": None}
    if not crop_code:
        return {"status": "error", "message": "작물을 먼저 선택하세요", "item": None}
    return get_fertilizer_prescription(
        pnu_code=pnu_code,
        crop_code=crop_code,
        rice_qlt_code=rice_qlt_code,
        animix_ratio_cattl=animix_ratio_cattl,
        animix_ratio_pig=animix_ratio_pig,
        animix_ratio_chick=animix_ratio_chick,
        animix_ratio_sawdust=animix_ratio_sawdust,
    )
