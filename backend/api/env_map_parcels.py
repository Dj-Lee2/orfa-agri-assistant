"""농업 환경 지도 — 확대했을 때 필지마다 토양검정 값으로 색칠.

흐름(화면 가운데 반경 1km):
1. 팜맵 '사용자영역 기반 간략조회'로 반경 안 농경지 필지(팜맵ID·PNU·논밭 구분, 도형 없음)를 받는다.
2. 그 필지들의 리(PNU 앞 10자리)마다 토양검정 목록(SoilExam V2, 기존 캐시)을 받아 PNU로 잇는다.
3. 검정 자료가 있는 필지만 팜맵 ID로 경계(EPSG:5179 GML/GeoJSON)를 받아 위경도로 바꾼다.

팜맵 경계는 해마다 한 번 갱신되므로 오래 기억한다. 팜맵 개발계정은 하루 10,000건이라
같은 필지 경계를 다시 부르지 않는 것이 중요하다.
"""
from __future__ import annotations

import logging
import math
import threading
from concurrent.futures import ThreadPoolExecutor

from backend.api.cache import TTLCache
from backend.api.external_http import get_with_retries
from backend.api.soil import get_all_soil_by_region
from backend.api.weather import _get_api_key

logger = logging.getLogger(__name__)

FARMMAP_BASE = "https://apis.data.go.kr/B552895/getFarmmapService"
AREA_RADIUS_M = 1000
GEOMETRY_WORKERS = 16  # 팜맵 초당 50건 한도 안
SOIL_FIELDS = ("acid", "om", "vldpha", "k", "ca", "mg", "vldsia", "elcd")

_geometry_cache = TTLCache(ttl_seconds=30 * 24 * 3600, max_entries=60_000)
_area_cache = TTLCache(ttl_seconds=7 * 24 * 3600, max_entries=4_000)
_view_cache = TTLCache(ttl_seconds=3600, max_entries=1_000)
_view_locks: dict[str, threading.Lock] = {}
_view_locks_guard = threading.Lock()


# ── EPSG:5179 (Korea 2000 / Unified CS, GRS80 TM) ↔ WGS84 ──────────────────
_A = 6378137.0
_F = 1 / 298.257222101
_E2 = _F * (2 - _F)
_EP2 = _E2 / (1 - _E2)
_K0 = 0.9996
_LAT0 = math.radians(38.0)
_LON0 = math.radians(127.5)
_FE, _FN = 1_000_000.0, 2_000_000.0


def _meridian_arc(phi: float) -> float:
    e2, e4, e6 = _E2, _E2**2, _E2**3
    return _A * (
        (1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * phi
        - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * math.sin(2 * phi)
        + (15 * e4 / 256 + 45 * e6 / 1024) * math.sin(4 * phi)
        - (35 * e6 / 3072) * math.sin(6 * phi)
    )


_M0 = _meridian_arc(_LAT0)


def wgs84_to_5179(lon: float, lat: float) -> tuple[float, float]:
    phi, lam = math.radians(lat), math.radians(lon)
    n = _A / math.sqrt(1 - _E2 * math.sin(phi) ** 2)
    t = math.tan(phi) ** 2
    c = _EP2 * math.cos(phi) ** 2
    a = (lam - _LON0) * math.cos(phi)
    m = _meridian_arc(phi)
    x = _FE + _K0 * n * (a + (1 - t + c) * a**3 / 6 + (5 - 18 * t + t * t + 72 * c - 58 * _EP2) * a**5 / 120)
    y = _FN + _K0 * (
        m - _M0 + n * math.tan(phi) * (a * a / 2 + (5 - t + 9 * c + 4 * c * c) * a**4 / 24
                                       + (61 - 58 * t + t * t + 600 * c - 330 * _EP2) * a**6 / 720)
    )
    return x, y


def epsg5179_to_wgs84(x: float, y: float) -> tuple[float, float]:
    m = _M0 + (y - _FN) / _K0
    mu = m / (_A * (1 - _E2 / 4 - 3 * _E2**2 / 64 - 5 * _E2**3 / 256))
    e1 = (1 - math.sqrt(1 - _E2)) / (1 + math.sqrt(1 - _E2))
    phi1 = (mu + (3 * e1 / 2 - 27 * e1**3 / 32) * math.sin(2 * mu)
            + (21 * e1**2 / 16 - 55 * e1**4 / 32) * math.sin(4 * mu)
            + (151 * e1**3 / 96) * math.sin(6 * mu) + (1097 * e1**4 / 512) * math.sin(8 * mu))
    n1 = _A / math.sqrt(1 - _E2 * math.sin(phi1) ** 2)
    t1 = math.tan(phi1) ** 2
    c1 = _EP2 * math.cos(phi1) ** 2
    r1 = _A * (1 - _E2) / (1 - _E2 * math.sin(phi1) ** 2) ** 1.5
    d = (x - _FE) / (n1 * _K0)
    lat = phi1 - (n1 * math.tan(phi1) / r1) * (
        d * d / 2 - (5 + 3 * t1 + 10 * c1 - 4 * c1 * c1 - 9 * _EP2) * d**4 / 24
        + (61 + 90 * t1 + 298 * c1 + 45 * t1 * t1 - 252 * _EP2 - 3 * c1 * c1) * d**6 / 720
    )
    lon = _LON0 + (d - (1 + 2 * t1 + c1) * d**3 / 6
                   + (5 - 2 * c1 + 28 * t1 - 3 * c1 * c1 + 8 * _EP2 + 24 * t1 * t1) * d**5 / 120) / math.cos(phi1)
    return round(math.degrees(lon), 7), round(math.degrees(lat), 7)


def _to_wgs84_geometry(geom: dict) -> dict | None:
    gtype = geom.get("type")
    coords = geom.get("coordinates")
    if gtype not in ("Polygon", "MultiPolygon") or not coords:
        return None
    polys = [coords] if gtype == "Polygon" else coords
    out = [[[list(epsg5179_to_wgs84(float(x), float(y))) for x, y, *_ in ring] for ring in poly] for poly in polys]
    return {"type": "MultiPolygon", "coordinates": out}


# ── 팜맵 호출 ──────────────────────────────────────────────────────────────

def _farmmap(endpoint: str, params: dict) -> list[dict]:
    resp = get_with_retries(
        f"{FARMMAP_BASE}/{endpoint}",
        params={"serviceKey": _get_api_key(), "type": "json", **params},
        timeout=25,
        max_response_bytes=4_000_000,
    )
    resp.raise_for_status()
    body = resp.json().get("response", {})
    code = str(body.get("header", {}).get("resultCode", ""))
    if code not in ("0", "00"):
        raise RuntimeError(f"farmmap {endpoint} resultCode={code}")
    items = (body.get("body") or {}).get("items") or {}
    item = items.get("item") if isinstance(items, dict) else items
    if not item:
        return []
    return item if isinstance(item, list) else [item]


def area_parcels(x: float, y: float) -> list[dict]:
    """반경 1km 팜맵 필지(도형 없음). 100m 칸으로 반올림해 캐시를 함께 쓴다."""
    key = f"area:{round(x, -2):.0f}:{round(y, -2):.0f}"
    cached = _area_cache.get(key)
    if cached is not None:
        return cached
    parcels: list[dict] = []
    for page in range(1, 6):
        items = _farmmap("getAreaBasedFarmmapInfo", {
            "positionX": f"{round(x, -2):.1f}", "positionY": f"{round(y, -2):.1f}",
            "radius": str(AREA_RADIUS_M), "numOfRows": "1000", "pageNo": str(page),
        })
        parcels.extend(
            {"id": str(i.get("fmapInnb", "")), "pnu": str(i.get("pnuLnmCd", "")), "land": i.get("intprNm", "")}
            for i in items if i.get("fmapInnb") and len(str(i.get("pnuLnmCd", ""))) == 19
        )
        if len(items) < 1000:
            break
    _area_cache.set(key, parcels)
    return parcels


def parcel_geometry(fmap_id: str) -> dict | None:
    cached = _geometry_cache.get(fmap_id)
    if cached is not None:
        return cached or None
    try:
        items = _farmmap("getIdBasedFarmmapInfo", {"id": fmap_id})
        geom = _to_wgs84_geometry(items[0].get("fmapBdcrd") or {}) if items else None
    except Exception as exc:
        logger.warning("팜맵 경계 %s 실패: %s", fmap_id, type(exc).__name__)
        return None
    _geometry_cache.set(fmap_id, geom or {})
    return geom


# ── 토양검정 잇기 ──────────────────────────────────────────────────────────

def _num(value) -> float | None:
    try:
        number = float(str(value).strip())
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def latest_exams_by_pnu(items: list[dict]) -> dict[str, dict]:
    """같은 필지의 여러 해 검정 중 가장 최근 것."""
    latest: dict[str, dict] = {}
    for item in items:
        pnu = item.get("pnu_code") or ""
        if len(pnu) != 19:
            continue
        current = latest.get(pnu)
        if current is None or (item.get("exam_day") or "") > (current.get("exam_day") or ""):
            latest[pnu] = item
    return latest


def _view_lock(key: str) -> threading.Lock:
    with _view_locks_guard:
        if len(_view_locks) > 2_000:
            _view_locks.clear()
        return _view_locks.setdefault(key, threading.Lock())


def parcels_near(lon: float, lat: float) -> dict:
    x, y = wgs84_to_5179(lon, lat)
    key = f"view:{round(x, -2):.0f}:{round(y, -2):.0f}"
    cached = _view_cache.get(key)
    if cached is not None:
        return cached
    with _view_lock(key):  # 같은 자리를 동시에 여러 번 모으지 않게
        cached = _view_cache.get(key)
        if cached is not None:
            return cached
        try:
            parcels = area_parcels(x, y)
        except Exception as exc:
            logger.warning("팜맵 영역 조회 실패: %s", type(exc).__name__)
            return {"status": "error", "message": "팜맵 필지를 불러오지 못했습니다.", "features": []}

        ri_codes = sorted({p["pnu"][:10] for p in parcels})
        exams: dict[str, dict] = {}
        partial = False
        with ThreadPoolExecutor(4) as pool:
            for result in pool.map(get_all_soil_by_region, ri_codes):
                if result.get("status") not in ("ok", "partial"):
                    partial = partial or result.get("status") == "error"
                    continue
                partial = partial or bool(result.get("partial"))
                exams.update(latest_exams_by_pnu(result.get("items") or []))

        matched = [p for p in parcels if p["pnu"] in exams]
        with ThreadPoolExecutor(GEOMETRY_WORKERS) as pool:
            geoms = list(pool.map(lambda p: parcel_geometry(p["id"]), matched))

        features = []
        for parcel, geom in zip(matched, geoms):
            if not geom:
                continue
            exam = exams[parcel["pnu"]]
            props = {
                "id": parcel["id"],
                "pnu": parcel["pnu"],
                "land": parcel["land"],
                "lot": (exam.get("address") or "").rsplit(" ", 1)[-1],
                "exam_day": exam.get("exam_day") or "",
                "exam_type": exam.get("exam_type") or "",
            }
            for field in SOIL_FIELDS:
                props[field] = _num(exam.get(field))
            features.append({"type": "Feature", "id": parcel["id"], "geometry": geom, "properties": props})

        result = {
            "status": "partial" if partial else "ok",
            "center": [lon, lat],
            "radius_m": AREA_RADIUS_M,
            "parcel_count": len(parcels),
            "exam_parcel_count": len(features),
            "ri_count": len(ri_codes),
            "type": "FeatureCollection",
            "features": features,
        }
        _view_cache.set(key, result)
        return result
