"""올해 모드(실측+예보+평년) 계약 — this_year.py · collect_calendar_obs.py · API mode=this_year.

외부 호출 없음: 실측은 tmp CSV, 예보는 monkeypatch, ASOS 는 가짜 응답.
"""

from __future__ import annotations

import json
from datetime import date, timedelta
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.calendar_engine import service
from backend.calendar_engine import this_year as ty
from backend.routers import calendar as calendar_router
from backend.scripts import collect_calendar_obs as co

TODAY = date(2026, 8, 15)


def _flat_curve(tmax=25.0, tmin=15.0) -> ty.Curve:
    return {d: (tmax, tmin) for d in range(1, 367)}


def _write_obs(obs_dir: Path, stn: str, days: dict[date, tuple[float, float]]) -> None:
    by_year: dict[int, dict] = {}
    for d, v in days.items():
        by_year.setdefault(d.year, {})[d] = v
    for y, rows in by_year.items():
        co.write_csv(obs_dir / stn / f"{y}.csv", rows)


# ── 이어 붙이기 ───────────────────────────────────────────────────────────────


def test_composite_overrides_only_window_and_tags_segments():
    base = _flat_curve()
    start = date(2026, 5, 25)
    observed = {start + timedelta(days=i): (30.0, 20.0) for i in range(0, 60)}  # 5/25~7/23
    observed.pop(date(2026, 6, 10))  # 결측 하루
    forecast = {TODAY + timedelta(days=i): (33.0, 23.0) for i in range(0, 8)}  # 8/15~8/22
    weather, seg = ty.build_composite(base, start, TODAY, observed, forecast)
    curve = ty.curve_from_weather(weather)
    assert curve[ty.leap_doy(date(2026, 6, 1))] == (30.0, 20.0)  # 실측
    assert curve[ty.leap_doy(date(2026, 6, 10))] == (25.0, 15.0)  # 결측은 평년
    assert curve[ty.leap_doy(date(2026, 8, 1))] == (25.0, 15.0)  # 실측 끝~오늘 사이: 평년
    assert curve[ty.leap_doy(date(2026, 8, 20))] == (33.0, 23.0)  # 예보
    assert curve[ty.leap_doy(date(2026, 9, 1))] == (25.0, 15.0)  # 예보 뒤: 평년
    assert curve[ty.leap_doy(date(2026, 5, 1))] == (25.0, 15.0)  # 심는 날 앞: 평년
    assert (seg.observed_from, seg.observed_through, seg.observed_days, seg.observed_gaps) == (
        start,
        date(2026, 7, 23),
        59,
        1,
    )
    assert (seg.forecast_from, seg.forecast_through, seg.forecast_days) == (TODAY, date(2026, 8, 22), 8)
    assert seg.normals_from == date(2026, 8, 23)
    assert seg.classify(date(2026, 7, 1)) == "observed"
    assert seg.classify(date(2026, 8, 20)) == "forecast"
    assert seg.classify(date(2026, 9, 1)) == "normal"
    p = seg.payload()
    assert p["observed"]["available"] and p["forecast"]["available"]
    assert p["observed"]["through"] == "2026-07-23" and p["forecast"]["through"] == "2026-08-22"


def test_composite_without_data_reports_reasons():
    base = _flat_curve()
    weather, seg = ty.build_composite(base, date(2026, 9, 1), TODAY, {}, {})  # 심는 날이 오늘 뒤
    assert ty.curve_from_weather(weather) == base
    p = seg.payload()
    assert p["observed"]["available"] is False and "오늘 이후" in p["observed"]["reason"]
    assert p["forecast"]["available"] is False
    assert seg.classify(date(2026, 10, 1)) == "normal"
    assert p["normals_from"] == "2026-09-01"


def test_composite_forecast_stops_at_first_gap():
    base = _flat_curve()
    forecast = {TODAY: (30.0, 20.0), TODAY + timedelta(days=2): (30.0, 20.0)}  # 하루 빠짐
    _, seg = ty.build_composite(base, date(2026, 5, 25), TODAY, {}, forecast)
    assert seg.forecast_through == TODAY and seg.forecast_days == 1


def test_observed_for_single_and_national_average(tmp_path):
    a = {date(2026, 5, 1) + timedelta(days=i): (20.0, 10.0) for i in range(5)}
    b = {date(2026, 5, 1) + timedelta(days=i): (30.0, 20.0) for i in range(4)}  # 5/5 없음
    _write_obs(tmp_path, "119", a)
    _write_obs(tmp_path, "146", b)
    single = ty.observed_for(tmp_path, ["119"], date(2026, 5, 2), date(2026, 5, 3))
    assert sorted(single) == [date(2026, 5, 2), date(2026, 5, 3)]
    both = ty.observed_for(tmp_path, ["119", "146"], date(2026, 5, 1), date(2026, 5, 5))
    assert sorted(both) == [date(2026, 5, 1) + timedelta(days=i) for i in range(4)]  # 둘 다 있는 날만
    assert both[date(2026, 5, 1)] == (25.0, 15.0)


def test_forecast_for_merges_short_then_mid(monkeypatch):
    from backend.api import weather, weather_outlook

    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")
    ty.forecast_cache.clear()

    monkeypatch.setattr(
        weather,
        "get_daily",
        lambda nx, ny: {
            "days": [
                {"date": "20260815", "tmx": "31", "tmn": "22"},
                {"date": "20260816", "tmx": "30", "tmn": "21"},
                {"date": "20260817", "tmx": None, "tmn": "20"},  # 결측 → 제외
            ]
        },
    )
    monkeypatch.setattr(
        weather_outlook,
        "get_mid_outlook",
        lambda sido, sigungu, now=None: {
            "days": [
                {"date": "20260816", "tmax": 99, "tmin": 0},  # 단기와 겹침 → 단기 우선
                {"date": "20260819", "tmax": 29, "tmin": 19},
                {"date": "20260830", "tmax": 28, "tmin": 18},  # 열흘 밖 → 제외
            ]
        },
    )
    region = {"nx": 60.0, "ny": 127.0, "sido": "서울특별시", "sigungu": "종로구"}
    fc, detail = ty.forecast_for(region, TODAY, wait=True)
    assert fc[date(2026, 8, 16)] == (30.0, 21.0)
    assert fc[date(2026, 8, 19)] == (29.0, 19.0)
    assert date(2026, 8, 17) not in fc and date(2026, 8, 30) not in fc
    assert detail == {"short_days": 2, "mid_days": 1}


def test_forecast_for_without_key_reports_reason(monkeypatch):
    # backend.main 을 먼저 import 한 테스트가 backend/.env 의 실제 키를 올려 두면 순서에 따라 깨진다
    monkeypatch.delenv("DATA_GO_KR_API_KEY", raising=False)
    ty.forecast_cache.clear()
    fc, detail = ty.forecast_for({"nx": 60, "ny": 127, "sido": "x", "sigungu": "y"}, TODAY)
    assert fc == {} and "인증키" in detail["reason"]


def test_forecast_for_survives_provider_errors(monkeypatch):
    from backend.api import weather, weather_outlook

    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")

    def boom(*a, **k):
        raise RuntimeError("down")

    monkeypatch.setattr(weather, "get_daily", boom)
    monkeypatch.setattr(weather_outlook, "get_mid_outlook", boom)
    ty.forecast_cache.clear()
    fc, detail = ty.forecast_for({"nx": 60, "ny": 127, "sido": "x", "sigungu": "y"}, TODAY, wait=True)
    assert fc == {} and detail["short_error"] == "RuntimeError" and detail["mid_error"] == "RuntimeError"
    # 둘 다 실패한 결과는 캐시에 남지 않는다 — 다음 요청이 다시 시도한다
    assert len(ty.forecast_cache) == 0


def test_forecast_for_caches_per_region_and_day(monkeypatch):
    """지역을 바꿀 때마다 기상청을 2~3초씩 부르면 화면이 멎는다 — 같은 지역·같은 날은 캐시."""
    from backend.api import weather, weather_outlook

    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")
    ty.forecast_cache.clear()
    calls = {"short": 0, "mid": 0}

    def short(nx, ny):
        calls["short"] += 1
        return {"days": [{"date": "20260815", "tmx": "31", "tmn": "22"}]}

    def mid(sido, sigungu, now=None):
        calls["mid"] += 1
        return {"days": [{"date": "20260819", "tmax": 29, "tmin": 19}]}

    monkeypatch.setattr(weather, "get_daily", short)
    monkeypatch.setattr(weather_outlook, "get_mid_outlook", mid)
    region = {"nx": 60.0, "ny": 127.0, "sido": "서울특별시", "sigungu": "종로구"}
    first, d1 = ty.forecast_for(region, TODAY, wait=True)
    second, d2 = ty.forecast_for(region, TODAY, wait=True)
    assert first == second and d1 == d2 == {"short_days": 1, "mid_days": 1}
    assert calls == {"short": 1, "mid": 1}
    # 돌려준 dict 를 바꿔도 캐시는 오염되지 않는다
    second[date(2026, 1, 1)] = (0.0, 0.0)
    assert date(2026, 1, 1) not in ty.forecast_for(region, TODAY, wait=True)[0]
    # 다른 지역·다른 날은 다시 받는다
    ty.forecast_for({**region, "nx": 61.0}, TODAY, wait=True)
    ty.forecast_for(region, TODAY + timedelta(days=1), wait=True)
    assert calls == {"short": 3, "mid": 3}


def test_forecast_for_does_not_block_on_first_request(monkeypatch):
    """처음 보는 지역은 기상청 응답을 기다리지 않고 pending 으로 바로 답하고, 뒤에서 받아 캐시한다."""
    import threading

    from backend.api import weather, weather_outlook

    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")
    ty.forecast_cache.clear()
    release = threading.Event()
    calls = {"short": 0}

    def slow_short(nx, ny):
        release.wait(5)  # 기상청이 느린 상황
        calls["short"] += 1
        return {"days": [{"date": "20260815", "tmx": "31", "tmn": "22"}]}

    monkeypatch.setattr(weather, "get_daily", slow_short)
    monkeypatch.setattr(weather_outlook, "get_mid_outlook", lambda sido, sigungu, now=None: None)
    region = {"nx": 60.0, "ny": 127.0, "sido": "서울특별시", "sigungu": "종로구"}
    import time

    t0 = time.monotonic()
    fc, detail = ty.forecast_for(region, TODAY)
    assert time.monotonic() - t0 < 1.0  # 기다리지 않았다
    assert fc == {} and detail["pending"] is True and "받는 중" in detail["reason"]
    # 같은 지역을 또 물어도 두 번째 스레드를 띄우지 않는다
    fc2, detail2 = ty.forecast_for(region, TODAY)
    assert detail2["pending"] is True
    assert sum(1 for t in threading.enumerate() if t.name == "cal-forecast") == 1
    release.set()
    for _ in range(50):
        if ty.forecast_cache.get(("forecast", 60, 127, "서울특별시", "종로구", TODAY.isoformat())) is not None:
            break
        time.sleep(0.05)
    fc3, detail3 = ty.forecast_for(region, TODAY)
    assert fc3[date(2026, 8, 15)] == (31.0, 22.0) and not detail3.get("pending")
    assert calls["short"] == 1


# ── 수집기 ───────────────────────────────────────────────────────────────────


def _fake_fetch(stn_id, start, end, api_key):
    rows = []
    d = start
    while d <= end:
        rows.append((d, 20.0 + d.day % 5, 10.0 + d.day % 3))
        d += timedelta(days=1)
    return rows


def test_collector_first_run_then_incremental(monkeypatch, tmp_path):
    monkeypatch.setattr(co, "fetch_range", _fake_fetch)
    monkeypatch.setattr(co, "REQUEST_GAP_SECONDS", 0)
    today = date(2026, 3, 10)
    r1 = co.collect(tmp_path, ["119", "146"], today, "k")
    assert r1["requests"] == 4  # 지점당 작년 전체 + 올해 1/1~어제
    assert (tmp_path / "119" / "2025.csv").exists() and (tmp_path / "119" / "2026.csv").exists()
    rows = co.read_csv(tmp_path / "119" / "2026.csv")
    assert min(rows) == date(2026, 1, 1) and max(rows) == date(2026, 3, 9)
    index = json.loads((tmp_path / "index.json").read_text(encoding="utf-8"))
    assert index["through"] == {"119": "2026-03-09", "146": "2026-03-09"}
    assert index["updated_at"]

    # 사흘 뒤: 올해 파일만 3/10~3/12, 작년은 완결이라 요청 없음
    calls = []

    def spy(stn_id, start, end, api_key):
        calls.append((stn_id, start, end))
        return _fake_fetch(stn_id, start, end, api_key)

    monkeypatch.setattr(co, "fetch_range", spy)
    r2 = co.collect(tmp_path, ["119", "146"], date(2026, 3, 13), "k")
    assert r2["requests"] == 2 and r2["rows_added"] == 6
    assert calls == [("119", date(2026, 3, 10), date(2026, 3, 12)), ("146", date(2026, 3, 10), date(2026, 3, 12))]
    assert max(co.read_csv(tmp_path / "119" / "2026.csv")) == date(2026, 3, 12)

    # 같은 날 다시: 요청 0
    r3 = co.collect(tmp_path, ["119"], date(2026, 3, 13), "k")
    assert r3["requests"] == 0


def test_collector_quota_stops_and_keeps_files(monkeypatch, tmp_path):
    monkeypatch.setattr(co, "REQUEST_GAP_SECONDS", 0)
    n = {"calls": 0}

    def flaky(stn_id, start, end, api_key):
        n["calls"] += 1
        if n["calls"] >= 2:
            raise co.QuotaExceeded("quota")
        return _fake_fetch(stn_id, start, end, api_key)

    monkeypatch.setattr(co, "fetch_range", flaky)
    with pytest.raises(co.QuotaExceeded):
        co.collect(tmp_path, ["119"], date(2026, 3, 10), "k")
    assert (tmp_path / "119" / "2025.csv").exists()  # 첫 요청 결과는 남는다


def test_adopted_stations_prefers_recent15():
    ids = co.adopted_stations()
    assert len(ids) >= 60 and "119" in ids


# ── API ──────────────────────────────────────────────────────────────────────


@pytest.fixture
def client():
    app = FastAPI()
    app.include_router(calendar_router.router)
    return TestClient(app)


@pytest.fixture
def obs_env(monkeypatch, tmp_path):
    """포천(4165000000)→동두천(98)/철원(95) 지점에 5/25~어제 더운 실측을 넣고, 예보는 가짜."""
    monkeypatch.setattr(service.settings, "calendar_obs_dir", str(tmp_path))
    region = service.resolve_region("4165000000")
    stn = region["stn_id"]
    today = date.today()
    start = date(today.year, 5, 25)
    if start >= today:
        start = today - timedelta(days=60)
    days = {}
    d = start
    while d < today:
        days[d] = (34.0, 24.0)  # 평년보다 훨씬 덥게 → 수확 앞당겨져야 함
        d += timedelta(days=1)
    _write_obs(tmp_path, stn, days)
    (tmp_path / "index.json").write_text(
        json.dumps({"updated_at": "2026-01-01T05:00:00", "through": {stn: (today - timedelta(days=1)).isoformat()}}),
        encoding="utf-8",
    )
    from backend.api import weather, weather_outlook

    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")
    monkeypatch.setattr(
        weather,
        "get_daily",
        lambda nx, ny: {"days": [{"date": (today + timedelta(days=i)).strftime("%Y%m%d"), "tmx": "34", "tmn": "24"} for i in range(5)]},
    )
    monkeypatch.setattr(
        weather_outlook,
        "get_mid_outlook",
        lambda sido, sigungu, now=None: {"days": [{"date": (today + timedelta(days=i)).strftime("%Y%m%d"), "tmax": 33, "tmin": 23} for i in range(5, 11)]},
    )
    return {"start": start, "stn": stn, "today": today}


def test_api_this_year_mode_tags_sources_and_moves_gdd(client, obs_env):
    start = obs_env["start"].isoformat()
    base = {"crop": "middleMatureRice", "start": start, "region": "4165000000"}
    normal = client.get("/api/calendar/schedule", params=base).json()
    ty.forecast_cache.clear()
    first = client.get("/api/calendar/schedule", params={**base, "mode": "this_year"})
    assert first.status_code == 200
    fm = first.json()["meta"]["this_year"]["forecast"]
    # 처음 보는 지역: 기다리지 않고 '받는 중'으로 답한다(화면이 잠시 뒤 다시 조회)
    assert fm["available"] is False and fm["pending"] is True
    import time

    for _ in range(100):
        ty_resp = client.get("/api/calendar/schedule", params={**base, "mode": "this_year"})
        if ty_resp.json()["meta"]["this_year"]["forecast"].get("available"):
            break
        time.sleep(0.05)
    assert ty_resp.status_code == 200
    body = ty_resp.json()
    m = body["meta"]["this_year"]
    assert m["enabled"] is True
    assert m["observed"]["available"] is True
    assert m["observed"]["through"] == (obs_env["today"] - timedelta(days=1)).isoformat()
    assert m["forecast"]["available"] is True and m["forecast"]["days"] == 11
    assert m["forecast"]["short_days"] == 5 and m["forecast"]["mid_days"] == 6
    assert m["normals_from"] == (obs_env["today"] + timedelta(days=11)).isoformat()
    assert m["observed_updated_at"] == "2026-01-01T05:00:00"
    # 평년 경로 응답에는 this_year 가 없다
    assert "this_year" not in normal["meta"]
    ns = {s["name"]: s for s in normal["schedules"]}
    ts = {s["name"]: s for s in body["schedules"]}
    # ○ 항목(파종)은 그대로, source 없음
    assert ts["파종"]["date"] == ns["파종"]["date"] and "source" not in ts["파종"]
    # ● 항목(수확)은 더운 실측·예보 때문에 같거나 앞당겨지고 source 가 붙는다
    assert ts["수확"]["date"] <= ns["수확"]["date"]
    assert ts["수확"]["source"] in {"observed", "forecast", "normal"}
    assert all("source" in s for s in body["schedules"] if s["basis"] == "gdd")
    assert all("source" in e for e in body["events"] if e["basis"] == "gdd")
    assert all("source" in w for w in body["water_level"] if w["basis"] == "gdd")
    # 금칙어
    blob = json.dumps(body, ensure_ascii=False)
    for word in ["적기", "최적", "권장", "추천", "알맞은 시기", "맞춤", "하세요"]:
        assert word not in blob


def test_api_this_year_without_region_uses_national_observed(client, monkeypatch, tmp_path):
    monkeypatch.setattr(service.settings, "calendar_obs_dir", str(tmp_path))
    resp = client.get(
        "/api/calendar/schedule",
        params={"crop": "middleMatureRice", "start": "2026-05-25", "mode": "this_year"},
    )
    assert resp.status_code == 200
    m = resp.json()["meta"]["this_year"]
    assert m["observed"]["available"] is False and "수집되지" in m["observed"]["reason"]
    assert m["forecast"]["available"] is False and "지역" in m["forecast"]["reason"]


def test_api_mode_invalid_400_and_crops_status(client, monkeypatch, tmp_path):
    assert client.get("/api/calendar/schedule", params={"crop": "bean", "start": "2026-06-01", "mode": "x"}).status_code == 400
    monkeypatch.setattr(service.settings, "calendar_obs_dir", str(tmp_path))
    body = client.get("/api/calendar/crops").json()
    assert body["this_year"] == {"enabled": True, "observed_available": False}
    (tmp_path / "index.json").write_text(json.dumps({"updated_at": "t", "through": {"119": "2026-08-14"}}), encoding="utf-8")
    body = client.get("/api/calendar/crops").json()
    assert body["this_year"]["observed_available"] is True and body["this_year"]["observed_latest"] == "2026-08-14"
