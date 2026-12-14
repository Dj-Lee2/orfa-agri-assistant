"""작기 캘린더 '올해 모드' — 실측(어제까지) + 예보(오늘~열흘) + 평년 을 이어 붙인 기온.

왜: 평년 곡선만 쓰면 '올해 일정'이 아니라 '평균적인 해의 일정'이다. 운영형 생물계절 예측
(USPEST.org, Taylor & White 2020 Ecol Appl, 농진청 농업기상재해 조기경보)은 심는 날부터 어제까지는
관측, 오늘부터 예보 범위까지는 예보, 그 뒤는 평년을 이어 붙여 날마다 갱신한다. 이 모듈이 그 이어
붙이기만 담당한다 — 엔진(engine.py)·파라미터는 그대로 두고 **기온 입력만** 바꾼다.

자료:
- 실측: `collect_calendar_obs.py`(매일 cron, 컨테이너 안)가 기상청 ASOS 일자료를
  `<obs_dir>/<stn_id>/<year>.csv`(date,tmax,tmin)로 둔다. 어제까지만 있다(ASOS 는 전날까지 제공).
- 예보: 기존 날씨 모듈 재사용 — 단기예보(`weather.get_daily`, TMX/TMN 5일) + 중기예보
  (`weather_outlook.get_mid_outlook`, taMin/taMax 4~10일). 지역(시군구) 격자·구역 기준이다.
- 평년: service 의 창(recent15|wmo30) 곡선. 실측·예보가 없는 날의 바탕.

겹치기 규칙: 엔진은 366일 달력 곡선 하나를 세 번 이어 쓰므로 한 달력일(doy)에는 값이 하나다.
심는 날부터 365일 창 안의 날짜는 doy 가 서로 다르므로, 그 창 안의 날짜마다 "실측 > 예보 > 평년"
순으로 값을 고른다. 창 밖(재배기간이 1년을 넘는 비현실 조합)은 평년 그대로.

정직성: 어느 날짜까지 실측·예보를 썼는지(`segments`)와 ● 항목마다 그 날짜가 어느 구간에
있는지(`source`: observed|forecast|normal)를 응답에 싣는다. 자료가 없으면 조용히 평년으로 가지
않고 `available: false` 와 이유를 적는다.
"""

from __future__ import annotations

import csv
import logging
import os
import threading
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import date, timedelta
from functools import lru_cache
from pathlib import Path

from backend.api.cache import TTLCache

from .engine import WeatherData

logger = logging.getLogger(__name__)

FORECAST_MAX_DAYS = 10  # 오늘 포함 최대 11일(단기 5 + 중기 ~10일째)
SEASON_WINDOW_DAYS = 365  # 심는 날부터 이 안의 날짜만 덮어쓴다(doy 유일 구간)

# 지역별 예보 합성 결과 캐시. 단기(1000행 JSON ≈2초)+중기(≈0.7초) 호출이 지역을 바꿀 때마다
# 일어나면 화면이 2.5초씩 멎는다. 일 최고·최저 예보는 기상청 발표 주기(단기 3시간, 중기 12시간)
# 보다 자주 바뀌지 않으므로 3시간 동안 같은 값을 쓴다. 키에 오늘 날짜를 넣어 날이 바뀌면 새로 받는다.
FORECAST_CACHE_TTL = 3 * 3600
forecast_cache = TTLCache(ttl_seconds=FORECAST_CACHE_TTL, max_entries=512)
# 처음 보는 지역은 기상청 응답(2~4초)을 기다리지 않는다: 바로 '예보 받는 중'으로 응답하고 뒤에서
# 받아 캐시에 넣는다. 화면은 meta.this_year.forecast.pending 을 보고 잠시 뒤 다시 조회한다.
_forecast_inflight: set[tuple] = set()
_forecast_lock = threading.Lock()
FORECAST_PENDING_REASON = "예보를 받는 중입니다"

Curve = dict[int, tuple[float, float]]


def leap_doy(d: date) -> int:
    """윤년 달력 기준 연중 일차(1/1=1 … 2/29=60 … 12/31=366) — 평년 곡선과 같은 기준."""
    return (date(2000, d.month, d.day) - date(2000, 1, 1)).days + 1


# ── 실측 저장소 ───────────────────────────────────────────────────────────────


@lru_cache(maxsize=512)
def _read_year_csv(path: str, mtime_ns: int) -> dict[date, tuple[float, float]]:
    """한 지점·한 해 CSV → {날짜: (tmax, tmin)}. mtime 을 캐시 키에 넣어 갱신되면 다시 읽는다."""
    out: dict[date, tuple[float, float]] = {}
    with open(path, "r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            try:
                d = date.fromisoformat(row["date"])
                tmax, tmin = float(row["tmax"]), float(row["tmin"])
            except (KeyError, ValueError):
                continue
            if tmax < tmin:
                continue
            out[d] = (tmax, tmin)
    return out


def station_observed(obs_dir: Path, stn_id: str, years: list[int]) -> dict[date, tuple[float, float]]:
    out: dict[date, tuple[float, float]] = {}
    for y in years:
        p = obs_dir / str(stn_id) / f"{y}.csv"
        try:
            st = p.stat()
        except OSError:
            continue
        out.update(_read_year_csv(str(p), st.st_mtime_ns))
    return out


def observed_for(
    obs_dir: Path, stn_ids: list[str], start: date, end: date
) -> dict[date, tuple[float, float]]:
    """지점 하나면 그 지점 실측, 여럿(전국 8지점)이면 모두 있는 날만 평균."""
    years = list(range(start.year, end.year + 1))
    per = [station_observed(obs_dir, s, years) for s in stn_ids]
    if not per:
        return {}
    if len(per) == 1:
        return {d: v for d, v in per[0].items() if start <= d <= end}
    out: dict[date, tuple[float, float]] = {}
    d = start
    while d <= end:
        vals = [v for v in (p.get(d) for p in per) if v is not None]
        if len(vals) == len(per):
            n = len(vals)
            out[d] = (sum(v[0] for v in vals) / n, sum(v[1] for v in vals) / n)
        d += timedelta(days=1)
    return out


def observed_index(obs_dir: Path) -> dict | None:
    """수집기가 남긴 index.json(updated_at·지점별 through). 없으면 None."""
    import json

    p = obs_dir / "index.json"
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


# ── 예보 ─────────────────────────────────────────────────────────────────────


def _num(v) -> float | None:
    try:
        return float(v) if v not in (None, "") else None
    except (TypeError, ValueError):
        return None


def _short_forecast(nx: int, ny: int, today: date, horizon: date) -> tuple[dict[date, tuple[float, float]], dict]:
    from backend.api import weather

    out: dict[date, tuple[float, float]] = {}
    try:
        daily = weather.get_daily(nx, ny)
        for day in daily.get("days") or []:
            raw = str(day.get("date") or "").replace("-", "")
            if len(raw) != 8:
                continue
            d = date(int(raw[:4]), int(raw[4:6]), int(raw[6:]))
            tmx, tmn = _num(day.get("tmx")), _num(day.get("tmn"))
            if today <= d <= horizon and tmx is not None and tmn is not None and tmx >= tmn:
                out[d] = (tmx, tmn)
        return out, {"short_days": len(out)}
    except Exception as exc:  # noqa: BLE001 — 부가 정보, 화면을 막지 않는다
        logger.warning("작기 캘린더 단기예보 실패: %s", type(exc).__name__)
        return {}, {"short_days": 0, "short_error": type(exc).__name__}


def _mid_forecast(sido: str, sigungu: str, today: date, horizon: date) -> tuple[dict[date, tuple[float, float]], dict]:
    from backend.api import weather_outlook

    out: dict[date, tuple[float, float]] = {}
    try:
        mid = weather_outlook.get_mid_outlook(sido, sigungu)
        for day in (mid or {}).get("days") or []:
            raw = str(day.get("date") or "")
            if len(raw) != 8:
                continue
            d = date(int(raw[:4]), int(raw[4:6]), int(raw[6:]))
            tmx, tmn = _num(day.get("tmax")), _num(day.get("tmin"))
            if not (today <= d <= horizon) or tmx is None or tmn is None or tmx < tmn:
                continue
            out[d] = (tmx, tmn)
        return out, {}
    except Exception as exc:  # noqa: BLE001
        logger.warning("작기 캘린더 중기예보 실패: %s", type(exc).__name__)
        return {}, {"mid_error": type(exc).__name__}


def fetch_forecast(gx: int, gy: int, sido: str, sigungu: str, today: date) -> tuple[dict[date, tuple[float, float]], dict]:
    """기상청을 실제로 부른다(단기·중기 동시). 같은 날짜는 단기가 중기보다 우선."""
    horizon = today + timedelta(days=FORECAST_MAX_DAYS)
    with ThreadPoolExecutor(max_workers=2, thread_name_prefix="cal-fc") as pool:
        short_f = pool.submit(_short_forecast, gx, gy, today, horizon)
        mid_f = pool.submit(_mid_forecast, sido, sigungu, today, horizon)
        short, short_detail = short_f.result()
        mid, mid_detail = mid_f.result()
    out: dict[date, tuple[float, float]] = dict(short)
    for d, v in mid.items():
        if d not in out:
            out[d] = v
    detail: dict = {"short_days": 0, "mid_days": 0}
    detail.update(short_detail)
    detail.update(mid_detail)
    detail["mid_days"] = len(out) - len(short)
    return out, detail


def _forecast_cache_key(gx: int, gy: int, sido: str, sigungu: str, today: date) -> tuple:
    return ("forecast", gx, gy, sido, sigungu, today.isoformat())


def _refresh_forecast(key: tuple, gx: int, gy: int, sido: str, sigungu: str, today: date) -> None:
    try:
        out, detail = fetch_forecast(gx, gy, sido, sigungu, today)
        # 둘 다 실패한 결과는 캐시하지 않는다 — 다음 요청이 다시 시도할 수 있게
        if not (detail.get("short_error") and detail.get("mid_error")):
            forecast_cache.set(key, (dict(out), dict(detail)))
    except Exception as exc:  # noqa: BLE001 — 백그라운드, 화면을 막지 않는다
        logger.warning("작기 캘린더 예보 갱신 실패: %s", type(exc).__name__)
    finally:
        with _forecast_lock:
            _forecast_inflight.discard(key)


def forecast_for(
    region: dict, today: date, *, wait: bool = False
) -> tuple[dict[date, tuple[float, float]], dict]:
    """시군구 격자 단기예보(TMX/TMN) + 중기예보(taMax/taMin) → {날짜: (tmax, tmin)}, 상세.

    외부 호출 실패는 예외로 올리지 않고 빈 dict + reason 으로 돌려 화면을 막지 않는다.
    region 에는 nx, ny, sido, sigungu 가 있어야 한다(region_station_map 항목).
    결과는 지역·오늘 기준으로 FORECAST_CACHE_TTL 동안 캐시한다. 캐시에 없으면 기본(wait=False)은
    기다리지 않고 빈 dict + ``pending: True`` 로 바로 돌려주며 뒤에서 받아 캐시에 넣는다(요청이
    기상청 응답 2~4초에 묶이지 않게). wait=True 면 받을 때까지 기다린다(수집·시험용).
    """
    detail: dict = {"short_days": 0, "mid_days": 0}
    nx, ny = region.get("nx"), region.get("ny")
    if nx is None or ny is None:
        return {}, {**detail, "reason": "격자 없음"}
    if not os.getenv("DATA_GO_KR_API_KEY", "").strip():
        return {}, {**detail, "reason": "예보 조회 인증키가 없습니다"}
    gx, gy = int(round(float(nx))), int(round(float(ny)))
    sido, sigungu = str(region.get("sido") or ""), str(region.get("sigungu") or "")
    key = _forecast_cache_key(gx, gy, sido, sigungu, today)
    cached = forecast_cache.get(key)
    if cached is not None:
        out, detail = cached
        return dict(out), dict(detail)
    if wait:
        out, detail = fetch_forecast(gx, gy, sido, sigungu, today)
        if not (detail.get("short_error") and detail.get("mid_error")):
            forecast_cache.set(key, (dict(out), dict(detail)))
        return out, detail
    with _forecast_lock:
        start = key not in _forecast_inflight
        if start:
            _forecast_inflight.add(key)
    if start:
        threading.Thread(
            target=_refresh_forecast, args=(key, gx, gy, sido, sigungu, today), name="cal-forecast", daemon=True
        ).start()
    return {}, {**detail, "pending": True, "reason": FORECAST_PENDING_REASON}


# ── 이어 붙이기 ───────────────────────────────────────────────────────────────


@dataclass
class Segments:
    today: date
    observed_from: date | None = None
    observed_through: date | None = None
    observed_days: int = 0
    observed_gaps: int = 0
    observed_reason: str | None = None
    forecast_from: date | None = None
    forecast_through: date | None = None
    forecast_days: int = 0
    forecast_detail: dict = field(default_factory=dict)
    normals_from: date | None = None

    def classify(self, d: date) -> str:
        """● 항목 날짜가 어느 구간인가. observed|forecast|normal."""
        if self.observed_through and d <= self.observed_through:
            return "observed"
        if self.forecast_through and d <= self.forecast_through:
            return "forecast"
        return "normal"

    def payload(self) -> dict:
        obs = (
            {
                "available": True,
                "from": (self.observed_from or self.observed_through).isoformat(),
                "through": self.observed_through.isoformat(),
                "days": self.observed_days,
                "gaps": self.observed_gaps,
            }
            if self.observed_through is not None
            else {"available": False, "reason": self.observed_reason or "실측 자료 없음"}
        )
        fc = (
            {
                "available": True,
                "from": (self.forecast_from or self.forecast_through).isoformat(),
                "through": self.forecast_through.isoformat(),
                "days": self.forecast_days,
                **{k: v for k, v in self.forecast_detail.items() if k in ("short_days", "mid_days")},
            }
            if self.forecast_through is not None
            else {
                "available": False,
                "pending": bool(self.forecast_detail.get("pending")),
                "reason": self.forecast_detail.get("reason")
                or ("예보 조회 실패" if any(k.endswith("_error") for k in self.forecast_detail) else "예보 범위 밖"),
            }
        )
        return {
            "today": self.today.isoformat(),
            "observed": obs,
            "forecast": fc,
            "normals_from": self.normals_from.isoformat() if self.normals_from else None,
        }


def build_composite(
    base: Curve,
    start: date,
    today: date,
    observed: dict[date, tuple[float, float]],
    forecast: dict[date, tuple[float, float]],
    observed_reason: str | None = None,
) -> tuple[WeatherData, Segments]:
    """평년 곡선(base) 위에 창 안 날짜의 실측·예보를 덮어 WeatherData(366행, year=0)를 만든다."""
    curve: Curve = dict(base)
    seg = Segments(today=today)
    yesterday = today - timedelta(days=1)
    window_end = start + timedelta(days=SEASON_WINDOW_DAYS)

    # 실측: 심는 날부터 어제까지, 창 안. 빠진 날(gaps)은 평년 값으로 둔다.
    # gaps 는 첫 실측~마지막 실측 사이의 결측만 센다(마지막 실측 뒤는 '실측 끝'이지 결측이 아니다).
    obs_end = min(yesterday, window_end)
    d = start
    pending_gaps = 0
    while d <= obs_end:
        v = observed.get(d)
        if v is not None:
            curve[leap_doy(d)] = v
            if seg.observed_from is None:
                seg.observed_from = d
            seg.observed_through = d
            seg.observed_days += 1
            seg.observed_gaps += pending_gaps
            pending_gaps = 0
        elif seg.observed_from is not None:
            pending_gaps += 1
        d += timedelta(days=1)
    if seg.observed_through is None:
        seg.observed_reason = observed_reason or (
            "심는 날이 오늘 이후라 실측이 없습니다" if start > yesterday else "이 지점의 실측 자료가 아직 수집되지 않았습니다"
        )

    # 예보: 오늘부터, 창 안, 날짜가 이어지는 데까지만
    fc_start = max(today, start)
    d = fc_start
    while d <= window_end and d in forecast:
        curve[leap_doy(d)] = forecast[d]
        if seg.forecast_from is None:
            seg.forecast_from = d
        seg.forecast_through = d
        seg.forecast_days += 1
        d += timedelta(days=1)

    anchor = seg.forecast_through or seg.observed_through
    seg.normals_from = (anchor + timedelta(days=1)) if anchor else max(start, today)

    doys = sorted(curve)
    weather = WeatherData(doys, [0] * len(doys), [curve[k][0] for k in doys], [curve[k][1] for k in doys])
    return weather, seg


def curve_from_weather(w: WeatherData) -> Curve:
    return {d: (tx, tn) for d, tx, tn in zip(w.doys, w.tmaxs, w.tmins)}


def obs_dir_from_settings(settings) -> Path:
    explicit = (getattr(settings, "calendar_obs_dir", "") or os.getenv("CALENDAR_OBS_DIR", "")).strip()
    if explicit:
        return Path(explicit)
    return Path(settings.snapshot_dir) / "calendar-obs"
