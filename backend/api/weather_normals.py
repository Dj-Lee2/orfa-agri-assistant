"""날씨 화면용 평년 기온 — 시군구별 가장 가까운 기상청 관측소의 1991–2020 일 최고·최저 평년.

작기 캘린더(calendar_engine)와 같은 자료를 쓴다: normals_stations.csv(지점·달력일별 평년)와
region_station_map.json(법정 시군구 → 최근접 관측소). 새 값을 만들지 않고 표에서 읽기만 한다.
외부 호출이 없어 날씨 응답을 늦추지 않으며, 지역을 못 찾으면 None을 돌려 화면이 띠 없이 그린다.
"""
from __future__ import annotations

import json
import re
from datetime import date
from functools import lru_cache
from pathlib import Path

# 작기 캘린더와 같은 파일(calendar_engine/data). service 모듈을 import하면 앱 설정(비밀값 포함)까지
# 읽게 되므로 경로만 같은 규칙으로 잡는다.
_DATA_DIR = Path(__file__).resolve().parent.parent / "calendar_engine" / "data"
STATIONS_CSV = _DATA_DIR / "normals_stations.csv"
STATIONS_META = _DATA_DIR / "normals_stations_meta.json"
REGION_MAP = _DATA_DIR / "region_station_map.json"


def _compact(value: str) -> str:
    return re.sub(r"\s+", "", value or "")


@lru_cache(maxsize=1)
def _region_index() -> dict[tuple[str, str], dict]:
    """(시도, 시군구) 띄어쓰기 없는 이름 → 배정 관측소."""
    rmap = json.loads(REGION_MAP.read_text(encoding="utf-8"))
    return {(_compact(v["sido"]), _compact(v["sigungu"])): v for v in rmap.values()}


@lru_cache(maxsize=1)
def _station_normals() -> dict[str, dict[int, tuple[float, float]]]:
    """관측소 → {달력일(윤년 기준 1..366): (평년 최고, 평년 최저)}."""
    out: dict[str, dict[int, tuple[float, float]]] = {}
    with open(STATIONS_CSV, "r", encoding="utf-8-sig", newline="") as f:
        header = f.readline().strip().split(",")
        col = {name: i for i, name in enumerate(header)}
        for line in f:
            line = line.strip()
            if not line:
                continue
            p = line.split(",")
            out.setdefault(p[col["stn_id"]], {})[int(p[col["doy"]])] = (
                float(p[col["tmax"]]),
                float(p[col["tmin"]]),
            )
    return out


@lru_cache(maxsize=1)
def _period() -> str:
    try:
        return str(json.loads(STATIONS_META.read_text(encoding="utf-8")).get("period") or "1991-2020")
    except (OSError, ValueError):
        return "1991-2020"


def leap_doy(day: date) -> int:
    """윤년 달력 기준 연중 일차(1/1=1 … 2/29=60 … 12/31=366) — 평년 표의 doy와 같은 기준."""
    return (date(2000, day.month, day.day) - date(2000, 1, 1)).days + 1


def _parse_day(value: str) -> date | None:
    digits = re.sub(r"\D", "", value or "")
    if len(digits) != 8:
        return None
    try:
        return date(int(digits[:4]), int(digits[4:6]), int(digits[6:]))
    except ValueError:
        return None


def get_normals(sido: str, sigungu: str, dates: list[str]) -> dict | None:
    """요청 날짜(YYYYMMDD 또는 YYYY-MM-DD)별 평년 최고·최저. 지역이나 관측소를 못 찾으면 None."""
    entry = _region_index().get((_compact(sido), _compact(sigungu)))
    if not entry:
        return None
    table = _station_normals().get(str(entry["stn_id"]))
    if not table:
        return None
    days = []
    for raw in dates:
        parsed = _parse_day(raw)
        if parsed is None:
            continue
        values = table.get(leap_doy(parsed))
        if values is None:
            continue
        days.append({"date": raw, "tmax": round(values[0], 1), "tmin": round(values[1], 1)})
    if not days:
        return None
    return {
        "station": str(entry["station_name"]),
        "stn_id": str(entry["stn_id"]),
        "distance_km": entry.get("distance_km"),
        "period": _period(),
        "days": days,
    }
