"""날씨 평년 기온(weather_normals)과 /api/weather 응답의 normals 칸."""
import csv
from datetime import date

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.api import weather_normals
from backend.routers import dashboard


def _csv_value(stn_id: str, doy: int) -> tuple[float, float]:
    with open(weather_normals.STATIONS_CSV, encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            if row["stn_id"] == stn_id and int(row["doy"]) == doy:
                return float(row["tmax"]), float(row["tmin"])
    raise AssertionError(f"no row {stn_id} {doy}")


def test_leap_doy_matches_normals_table_calendar():
    assert weather_normals.leap_doy(date(2026, 1, 1)) == 1
    assert weather_normals.leap_doy(date(2024, 2, 29)) == 60
    # 평년이 아닌 해의 3월 1일도 윤년 달력 기준 61이다(표가 윤년 달력 366행)
    assert weather_normals.leap_doy(date(2026, 3, 1)) == 61
    assert weather_normals.leap_doy(date(2026, 12, 31)) == 366


def test_get_normals_reads_station_table_values():
    result = weather_normals.get_normals("서울특별시", "종로구", ["20261001", "2026-10-02", "bad"])
    assert result is not None
    assert result["station"] == "서울" and result["stn_id"] == "108"
    assert result["period"] == "1991-2020"
    assert [d["date"] for d in result["days"]] == ["20261001", "2026-10-02"]
    tmax, tmin = _csv_value("108", weather_normals.leap_doy(date(2026, 10, 1)))
    assert result["days"][0] == {"date": "20261001", "tmax": round(tmax, 1), "tmin": round(tmin, 1)}


def test_get_normals_ignores_spacing_and_unknown_regions():
    suwon = weather_normals.get_normals("경기도", "수원시장안구", ["20261001"])
    assert suwon is not None and suwon["station"] == "수원"
    assert weather_normals.get_normals("없는도", "없는군", ["20261001"]) is None
    assert weather_normals.get_normals("서울특별시", "종로구", ["nope"]) is None


def test_every_mapped_region_has_station_normals():
    index = weather_normals._region_index()
    table = weather_normals._station_normals()
    assert len(index) >= 250
    for entry in index.values():
        days = table[str(entry["stn_id"])]
        assert len(days) == 366


@pytest.fixture(autouse=True)
def _no_live_outlook(monkeypatch):
    # backend/.env 의 실제 키가 올라와 있으면 중기예보·농업기상을 실제로 불러 날짜가 늘어난다
    monkeypatch.setattr(dashboard, "get_mid_outlook", lambda *a, **k: None)
    monkeypatch.setattr(dashboard, "get_agri_recent", lambda *a, **k: None)


def _client() -> TestClient:
    app = FastAPI()
    app.include_router(dashboard.router)
    return TestClient(app)


def test_weather_endpoint_attaches_normals_for_daily_dates(monkeypatch):
    monkeypatch.setattr(dashboard, "weather_lookup_grid", lambda *a, **k: {
        "nx": 60, "ny": 127, "label": "서울특별시 종로구 청운동", "grid_level": "dong",
    })
    monkeypatch.setattr(dashboard, "get_weather_all", lambda *a, **k: {
        "status": "ok", "label": "서울", "now": {}, "hourly": {"items": []},
        "daily": {"days": [{"date": "20261001"}, {"date": "20261002"}]},
    })
    body = _client().get("/api/weather", params={"sido": "서울특별시", "sigungu": "종로구", "dong": "청운동"}).json()
    assert body["status"] == "ok"
    assert [d["date"] for d in body["normals"]["days"]] == ["20261001", "20261002"]
    assert body["normals"]["station"] == "서울"


def test_weather_endpoint_survives_normals_failure(monkeypatch):
    monkeypatch.setattr(dashboard, "weather_lookup_grid", lambda *a, **k: {
        "nx": 60, "ny": 127, "label": "x", "grid_level": "dong",
    })
    monkeypatch.setattr(dashboard, "get_weather_all", lambda *a, **k: {
        "status": "ok", "label": "x", "daily": {"days": [{"date": "20261001"}]},
    })

    def boom(*a, **k):
        raise RuntimeError("normals table broken")

    monkeypatch.setattr(dashboard, "get_weather_normals", boom)
    body = _client().get("/api/weather", params={"sido": "서울특별시", "sigungu": "종로구", "dong": "청운동"}).json()
    assert body["status"] == "ok"
    assert "normals" not in body
