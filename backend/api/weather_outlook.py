"""날씨 화면 보강 자료 — 중기예보(5~10일 뒤)와 농업기상 관측(지난 며칠의 실제 값).

- 중기예보: 기상청 MidFcstInfoService getMidLandFcst(하늘·강수확률) + getMidTa(최저·최고). 하루 두 번(06·18시) 발표.
- 농업기상: 농진청 국립농업과학원 농업기상 기본 관측데이터 V3 getWeatherTermDayList3 — 시군구 안 관측지점의 일별
  강수·기온·일사·토양수분·지온.
- 시군구 → 구역·지점 대응은 scripts/build_weather_outlook_regions.py로 만든 data/weather_outlook_regions.json.

둘 다 부가 정보라 실패해도 예외를 밖으로 내지 않고 None을 돌려준다(본 예보 화면을 막지 않는다).
"""
from __future__ import annotations

import json
import logging
import os
import re
from datetime import date, datetime, timedelta
from functools import lru_cache
from pathlib import Path

from backend.api import safe_xml as ET
from backend.api.cache import weather_outlook_cache
from backend.api.external_http import get_with_retries

logger = logging.getLogger(__name__)

MID_BASE_URL = "https://apis.data.go.kr/1360000/MidFcstInfoService"
AGRI_BASE_URL = "https://apis.data.go.kr/1390802/AgriWeather/WeatherObsrInfo/V3/GnrlWeather"
REGIONS_PATH = Path(__file__).parent / "data" / "weather_outlook_regions.json"
AGRI_RECENT_DAYS = 7


def _api_key() -> str:
    key = os.getenv("DATA_GO_KR_API_KEY", "")
    return "" if (not key or "여기에" in key) else key


def _compact(value: str) -> str:
    return re.sub(r"\s+", "", value or "")


@lru_cache(maxsize=1)
def _regions() -> dict[str, dict]:
    try:
        return json.loads(REGIONS_PATH.read_text(encoding="utf-8")).get("regions", {})
    except (OSError, ValueError):
        return {}


def region_entry(sido: str, sigungu: str) -> dict | None:
    return _regions().get(f"{_compact(sido)}|{_compact(sigungu)}")


# ── 중기예보 ──────────────────────────────────────────────────────────────

def mid_base_time(now: datetime) -> str:
    """가장 최근 발표 시각(YYYYMMDDHHMM). 06·18시 발표가 공개되기까지 30분 여유를 둔다."""
    if now.hour > 18 or (now.hour == 18 and now.minute >= 30):
        return now.strftime("%Y%m%d") + "1800"
    if now.hour > 6 or (now.hour == 6 and now.minute >= 30):
        return now.strftime("%Y%m%d") + "0600"
    return (now - timedelta(days=1)).strftime("%Y%m%d") + "1800"


def _mid_fetch(endpoint: str, reg_id: str, tm_fc: str) -> dict | None:
    resp = get_with_retries(
        f"{MID_BASE_URL}/{endpoint}",
        params={"serviceKey": _api_key(), "dataType": "JSON", "pageNo": "1", "numOfRows": "10", "regId": reg_id, "tmFc": tm_fc},
        timeout=10,
    )
    resp.raise_for_status()
    response = resp.json().get("response", {}) or {}
    if str((response.get("header") or {}).get("resultCode") or "") not in {"00", "0"}:
        return None
    items = ((response.get("body") or {}).get("items") or {}).get("item") or []
    if isinstance(items, dict):
        items = [items]
    return items[0] if items else None


def _num(value) -> float | None:
    if value in (None, ""):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def parse_mid_days(land: dict | None, ta: dict | None, tm_fc: str) -> list[dict]:
    """발표일 기준 4~10일 뒤를 날짜별로 편다. 오전/오후가 나뉜 날은 둘 다, 8일 뒤부터는 하루 단위."""
    base = datetime.strptime(tm_fc[:8], "%Y%m%d").date()
    days: list[dict] = []
    for n in range(4, 11):
        land = land or {}
        ta = ta or {}
        am = land.get(f"wf{n}Am")
        pm = land.get(f"wf{n}Pm")
        whole = land.get(f"wf{n}")
        pop_am = _num(land.get(f"rnSt{n}Am"))
        pop_pm = _num(land.get(f"rnSt{n}Pm"))
        pop = _num(land.get(f"rnSt{n}"))
        tmin = _num(ta.get(f"taMin{n}"))
        tmax = _num(ta.get(f"taMax{n}"))
        if not any(v not in (None, "") for v in (am, pm, whole, pop_am, pop_pm, pop, tmin, tmax)):
            continue
        day = base + timedelta(days=n)
        pops = [v for v in (pop_am, pop_pm, pop) if v is not None]
        days.append({
            "date": day.strftime("%Y%m%d"),
            "sky_am": am or whole or None,
            "sky_pm": pm or whole or None,
            "pop_am": pop_am if pop_am is not None else pop,
            "pop_pm": pop_pm if pop_pm is not None else pop,
            "pop_max": max(pops) if pops else None,
            "tmin": tmin,
            "tmax": tmax,
        })
    return days


def get_mid_outlook(sido: str, sigungu: str, now: datetime | None = None) -> dict | None:
    entry = region_entry(sido, sigungu)
    if not entry or not _api_key():
        return None
    tm_fc = mid_base_time(now or datetime.now())
    cache_key = f"mid:{entry['mid_land']}:{entry.get('mid_ta')}:{tm_fc}"
    cached = weather_outlook_cache.get(cache_key)
    if cached is not None:
        return cached or None
    try:
        land = _mid_fetch("getMidLandFcst", entry["mid_land"], tm_fc)
        ta = _mid_fetch("getMidTa", entry["mid_ta"], tm_fc) if entry.get("mid_ta") else None
    except Exception as exc:  # 부가 정보 — 화면을 막지 않는다
        logger.warning("중기예보 조회 실패: %s", type(exc).__name__)
        return None
    days = parse_mid_days(land, ta, tm_fc)
    result = {
        "base": tm_fc,
        "region": entry.get("mid_ta_name") or "",
        "days": days,
    } if days else {}
    weather_outlook_cache.set(cache_key, result)
    return result or None


# ── 농업기상 관측 ────────────────────────────────────────────────────────────

AGRI_FIELDS = {
    "temp": "temp", "hghst_Artmp": "tmax", "lowst_Artmp": "tmin", "hum": "humidity", "wind": "wind",
    "max_Wind": "wind_max", "rn": "rain", "sun_Time": "sun_minutes", "srqty": "solar", "condens_Time": "wet_minutes",
    "soil_Temp": "soil_temp", "soil_Wt": "soil_moisture",
}


def parse_agri_days(xml_text: str) -> list[dict]:
    root = ET.fromstring(xml_text)
    code = (root.findtext(".//result_Code") or "").strip()
    if code and code != "200":
        return []
    days = []
    for item in root.findall(".//item"):
        row: dict[str, str | float | None] = {"date": (item.findtext("date") or "").strip()}
        for src, dst in AGRI_FIELDS.items():
            row[dst] = _num((item.findtext(src) or "").strip())
        if row["date"]:
            days.append(row)
    return sorted(days, key=lambda r: r["date"])


def _agri_fetch(station: str, begin: date, end: date) -> list[dict]:
    resp = get_with_retries(
        f"{AGRI_BASE_URL}/getWeatherTermDayList3",
        params={
            "serviceKey": _api_key(), "Page_No": "1", "Page_Size": "31",
            "begin_Date": begin.isoformat(), "end_Date": end.isoformat(), "obsr_Spot_Cd": station,
        },
        timeout=10,
    )
    resp.raise_for_status()
    return parse_agri_days(resp.text)


def summarize_agri(days: list[dict]) -> dict:
    """지난 기간 합계·마지막 날 토양 상태."""
    rains = [d["rain"] for d in days if d.get("rain") is not None]
    with_soil = [d for d in days if d.get("soil_moisture") is not None]
    last_soil = with_soil[-1] if with_soil else None
    first_soil = with_soil[0] if with_soil else None
    return {
        "rain_total": round(sum(rains), 1) if rains else None,
        "rain_days": sum(1 for r in rains if r >= 1),
        "soil_moisture": last_soil["soil_moisture"] if last_soil else None,
        "soil_moisture_change": round(last_soil["soil_moisture"] - first_soil["soil_moisture"], 1) if last_soil and first_soil and last_soil is not first_soil else None,
        "soil_temp": next((d["soil_temp"] for d in reversed(days) if d.get("soil_temp") is not None), None),
        "solar_avg": round(sum(d["solar"] for d in days if d.get("solar") is not None) / max(1, sum(1 for d in days if d.get("solar") is not None)), 1)
        if any(d.get("solar") is not None for d in days) else None,
    }


def get_agri_recent(sido: str, sigungu: str, today: date | None = None) -> dict | None:
    """시군구 안 농업기상 관측지점의 지난 7일(어제까지). 토양수분이 나오는 지점을 먼저, 자료가 비면 다음 지점."""
    entry = region_entry(sido, sigungu)
    if not entry or not entry.get("agri") or not _api_key():
        return None
    end = (today or date.today()) - timedelta(days=1)
    begin = end - timedelta(days=AGRI_RECENT_DAYS - 1)
    cache_key = f"agri:{entry['agri'][0]['code']}:{end.isoformat()}"
    cached = weather_outlook_cache.get(cache_key)
    if cached is not None:
        return cached or None
    result: dict = {}
    for station in entry["agri"]:
        try:
            days = _agri_fetch(station["code"], begin, end)
        except Exception as exc:
            logger.warning("농업기상 조회 실패: %s", type(exc).__name__)
            continue
        if days:
            result = {
                "station": station["name"],
                "period": [begin.strftime("%Y%m%d"), end.strftime("%Y%m%d")],
                "days": days,
                "summary": summarize_agri(days),
            }
            break
    weather_outlook_cache.set(cache_key, result)
    return result or None
