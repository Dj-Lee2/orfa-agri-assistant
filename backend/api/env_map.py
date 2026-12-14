"""농업 환경 지도(/map) 자료.

- 기상: 기상청 단기예보(공공데이터포털 getVilageFcst)를 시군구 대표 격자 224곳에서 받아
  시각별 값 배열로 묶는다. 기상청 API허브 전국 격자 키가 나오기 전 임시 방식 — 화면은
  이 응답 모양만 알면 되므로 나중에 격자 자료로 바꿔도 프런트는 그대로다.
- 토양: 농경지화학성 통계정보 V2(흙토람) 시군구별 구간 면적 — `scripts/build_soil_chem_stats.py`
  로 만든 `data/soil_chem_stats.json`을 그대로 준다(필지·주소 없음).

한 번 모으는 데 약 1분(224곳 × 2초, 6개 동시)이 걸려 요청 처리 중에는 모으지 않는다.
요청이 오면 지난 묶음을 바로 주고, 새 발표가 나왔으면 뒤에서 한 번만 다시 모은다.
"""
from __future__ import annotations

import json
import logging
import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from functools import lru_cache
from pathlib import Path

from backend.api.external_http import get_with_retries
from backend.api.weather import (
    BASE_URL as KMA_BASE_URL,
)
from backend.api.weather import (
    _get_api_key,
    extended_forecast_date,
    parse_precipitation,
)

logger = logging.getLogger(__name__)

DATA_DIR = Path(__file__).resolve().parent / "data"
ISSUE_HOURS = (2, 5, 8, 11, 14, 17, 20, 23)
PUBLISH_DELAY_MIN = 15  # 발표 뒤 자료가 올라오기까지 기다리는 시간
FETCH_WORKERS = 6

# 연장일(정성 코드) 대표값 — 지도 색을 고르기 위한 값일 뿐이라 응답에 extended_from으로 표시한다.
EXTENDED_RAIN_MM = {"1": 1.5, "2": 8.0, "3": 20.0}  # 약한 비 <3, 보통 3~15, 강한 ≥15 mm/h
EXTENDED_WIND_MS = {"1": 2.5, "2": 6.5, "3": 11.0}  # 약한 <4, 약간 강한 4~9, 강한 ≥9 m/s


# ── 격자 → 위경도 (기상청 LCC, 동네예보 격자 5km) ─────────────────────────
_RE, _GRID = 6371.00877, 5.0
_SLAT1, _SLAT2, _OLON, _OLAT = 30.0, 60.0, 126.0, 38.0
_XO, _YO = 43, 136


def grid_to_latlon(nx: int, ny: int) -> tuple[float, float]:
    deg = math.pi / 180.0
    re = _RE / _GRID
    slat1, slat2, olon, olat = _SLAT1 * deg, _SLAT2 * deg, _OLON * deg, _OLAT * deg
    sn = math.log(math.cos(slat1) / math.cos(slat2)) / math.log(
        math.tan(math.pi * 0.25 + slat2 * 0.5) / math.tan(math.pi * 0.25 + slat1 * 0.5)
    )
    sf = math.tan(math.pi * 0.25 + slat1 * 0.5) ** sn * math.cos(slat1) / sn
    ro = re * sf / math.tan(math.pi * 0.25 + olat * 0.5) ** sn
    xn = nx - _XO
    yn = ro - ny + _YO
    ra = math.copysign(math.hypot(xn, yn), sn)
    alat = 2.0 * math.atan((re * sf / ra) ** (1.0 / sn)) - math.pi * 0.5
    if abs(xn) <= 0.0:
        theta = 0.0
    elif abs(yn) <= 0.0:
        theta = math.copysign(math.pi * 0.5, xn)
    else:
        theta = math.atan2(xn, yn)
    alon = theta / sn + olon
    return round(alat / deg, 4), round(alon / deg, 4)


@lru_cache(maxsize=1)
def sigungu_points() -> list[dict]:
    """시군구 대표 격자 — 같은 격자를 쓰는 시군구는 한 점으로 묶는다."""
    grid = json.loads((DATA_DIR / "weather_grid.json").read_text(encoding="utf-8"))
    points: dict[tuple[int, int], dict] = {}
    for code, entry in sorted(grid["by_code"].items()):
        if not entry["sigungu"] or entry["dong"]:
            continue
        key = (int(entry["nx"]), int(entry["ny"]))
        point = points.get(key)
        if point is None:
            lat, lon = grid_to_latlon(*key)
            point = points[key] = {
                "id": f"{key[0]}_{key[1]}", "nx": key[0], "ny": key[1], "lat": lat, "lon": lon,
                "name": f"{entry['sido']} {entry['sigungu']}", "codes": [],
            }
        point["codes"].append(code[:5])
    return list(points.values())


def latest_issue(now: datetime) -> datetime:
    """지금 받을 수 있는 가장 최근 단기예보 발표 시각."""
    ready = [h for h in ISSUE_HOURS if (now.hour, now.minute) >= (h, PUBLISH_DELAY_MIN)]
    if ready:
        return now.replace(hour=ready[-1], minute=0, second=0, microsecond=0)
    return (now - timedelta(days=1)).replace(hour=ISSUE_HOURS[-1], minute=0, second=0, microsecond=0)


def _num(value: object) -> float | None:
    try:
        number = float(str(value).strip())
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def precipitation_mm(raw: object) -> float | None:
    """지도 색칠용 1시간 강수량 하나 — 범위는 가운데, '이상'은 아래 경계, '1mm 미만'은 0.5."""
    measured = parse_precipitation(raw)  # type: ignore[arg-type]
    if measured["is_missing"]:
        return None
    if measured["value_mm"] is not None:
        return measured["value_mm"]
    lower, upper = measured["lower_bound_mm"], measured["upper_bound_mm"]
    if lower is not None and upper is not None:
        return round((lower + upper) / 2, 2)
    return lower


def build_snapshot(base: datetime, fetched: list[tuple[dict, list[dict] | None]]) -> dict:
    """격자별 원자료 목록 → 시각 축이 같은 값 배열."""
    base_date, base_time = base.strftime("%Y%m%d"), base.strftime("%H%M")
    extended_date = extended_forecast_date(base_date, base_time)
    stamps: set[str] = set()
    parsed: list[tuple[dict, dict[str, dict[str, float | None]]]] = []
    for point, items in fetched:
        by_time: dict[str, dict[str, float | None]] = {}
        for item in items or []:
            fd, ft, cat, val = item.get("fcstDate", ""), item.get("fcstTime", ""), item.get("category"), item.get("fcstValue")
            if not fd or not ft or cat not in {"TMP", "PCP", "REH", "WSD", "SKY", "PTY", "VEC"}:
                continue
            stamp = fd + ft
            slot = by_time.setdefault(stamp, {})
            extended = fd == extended_date and ft != "0000"
            code = str(val).strip()
            if cat == "PCP":
                slot["pcp"] = EXTENDED_RAIN_MM.get(code, 0.0) if extended else precipitation_mm(val)
            elif cat == "WSD":
                slot["wsd"] = EXTENDED_WIND_MS.get(code, _num(val)) if extended else _num(val)
            else:
                slot[cat.lower()] = _num(val)
        stamps.update(by_time)
        parsed.append((point, by_time))

    times = sorted(stamps)
    extended_from = next((i for i, s in enumerate(times) if s[:8] == extended_date and s[8:] != "0000"), None)
    out_points = []
    for point, by_time in parsed:
        if not by_time:
            continue
        row = {k: point[k] for k in ("id", "name", "lat", "lon", "codes")}
        for key in ("tmp", "pcp", "reh", "wsd", "vec", "sky", "pty"):
            row[key] = [by_time.get(s, {}).get(key) for s in times]
        out_points.append(row)
    return {
        "status": "ok",
        "source": "기상청 단기예보(공공데이터포털) — 시군구 대표 격자",
        "base": base.strftime("%Y-%m-%dT%H:%M"),
        "times": [f"{s[:4]}-{s[4:6]}-{s[6:8]}T{s[8:10]}:{s[10:12]}" for s in times],
        "extended_from": extended_from,
        "points": out_points,
        "point_count": len(out_points),
        "expected_points": len(fetched),
    }


def _fetch_point(point: dict, base: datetime) -> list[dict] | None:
    params = {
        "serviceKey": _get_api_key(), "dataType": "JSON", "numOfRows": "1200", "pageNo": "1",
        "base_date": base.strftime("%Y%m%d"), "base_time": base.strftime("%H%M"),
        "nx": point["nx"], "ny": point["ny"],
    }
    for attempt in range(3):
        try:
            resp = get_with_retries(f"{KMA_BASE_URL}/getVilageFcst", params=params, timeout=20)
            resp.raise_for_status()
            body = resp.json()["response"]
            if body["header"]["resultCode"] != "00":
                raise RuntimeError(body["header"]["resultMsg"])
            return body["body"]["items"]["item"]
        except Exception as exc:
            logger.warning("env-map 단기예보 %s 실패(%d): %s", point["id"], attempt + 1, type(exc).__name__)
            time.sleep(1.5 * (attempt + 1))
    return None


def collect_snapshot(now: datetime | None = None) -> dict:
    base = latest_issue(now or datetime.now())
    points = sigungu_points()
    with ThreadPoolExecutor(FETCH_WORKERS) as pool:
        fetched = list(zip(points, pool.map(lambda p: _fetch_point(p, base), points)))
    return build_snapshot(base, fetched)


class WeatherSnapshotStore:
    """마지막 묶음 + 뒤에서 한 번만 도는 갱신."""

    def __init__(self, collector=collect_snapshot, clock=datetime.now) -> None:
        self._collector = collector
        self._clock = clock
        self._lock = threading.Lock()
        self._snapshot: dict | None = None
        self._snapshot_issue: datetime | None = None
        self._refreshing = False
        self._last_error_at: float | None = None  # 0으로 두면 막 켜진(가동 60초 미만) 기계에서 첫 갱신이 막힌다

    def _refresh(self, issue: datetime) -> None:
        try:
            snapshot = self._collector(self._clock())
            if snapshot.get("point_count"):
                with self._lock:
                    self._snapshot, self._snapshot_issue = snapshot, issue
            else:
                self._last_error_at = time.monotonic()
        except Exception:
            logger.exception("env-map 기상 묶음 갱신 실패")
            self._last_error_at = time.monotonic()
        finally:
            with self._lock:
                self._refreshing = False

    def get(self) -> dict:
        issue = latest_issue(self._clock())
        with self._lock:
            snapshot, current = self._snapshot, self._snapshot_issue
            stale = current != issue
            # 실패 직후 1분은 다시 시도하지 않는다(제공처 장애 때 호출이 몰리지 않게).
            cooled = self._last_error_at is None or time.monotonic() - self._last_error_at > 60
            can_start = stale and not self._refreshing and cooled
            if can_start:
                self._refreshing = True
            refreshing = self._refreshing
        if can_start:
            threading.Thread(target=self._refresh, args=(issue,), name="env-map-weather", daemon=True).start()
        if snapshot is None:
            return {"status": "preparing", "retry_after": 5}
        return {**snapshot, "refreshing": refreshing and stale}


weather_store = WeatherSnapshotStore()


@lru_cache(maxsize=1)
def soil_chem_stats() -> dict:
    return json.loads((DATA_DIR / "soil_chem_stats.json").read_text(encoding="utf-8"))
