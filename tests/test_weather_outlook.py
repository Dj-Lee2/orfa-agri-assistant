"""단기예보 5일·적설·연장일 정성 코드, 중기예보·농업기상 보강(backend/api/weather_outlook.py)."""
from __future__ import annotations

from datetime import date, datetime

import pytest

from backend.api import weather, weather_outlook as wo


class _Resp:
    def __init__(self, payload=None, text=""):
        self._payload = payload
        self.text = text

    def raise_for_status(self):
        return None

    def json(self):
        return self._payload


def _vilage_items(base_date="20261002", base_time="2000"):
    rows = []
    days = ["20261002", "20261003", "20261004", "20261005", "20261006", "20261007"]
    for day in days:
        for hh in ("0000", "0300", "0600", "1200", "1500", "2100"):
            ext = day == "20261006" and hh != "0000"
            rows += [
                {"fcstDate": day, "fcstTime": hh, "category": "TMP", "fcstValue": "15"},
                {"fcstDate": day, "fcstTime": hh, "category": "SKY", "fcstValue": "1"},
                {"fcstDate": day, "fcstTime": hh, "category": "PTY", "fcstValue": "0"},
                {"fcstDate": day, "fcstTime": hh, "category": "POP", "fcstValue": "20"},
                {"fcstDate": day, "fcstTime": hh, "category": "WSD", "fcstValue": "2" if ext else "2.7"},
                {"fcstDate": day, "fcstTime": hh, "category": "PCP", "fcstValue": ("1" if hh == "1200" else "0") if ext else "강수없음"},
                {"fcstDate": day, "fcstTime": hh, "category": "SNO", "fcstValue": "0" if ext else ("1.0cm" if day == "20261003" and hh == "0300" else "적설없음")},
            ]
    return rows


def test_daily_keeps_five_days_and_reads_extended_codes(monkeypatch):
    weather.weather_cache.clear()
    monkeypatch.setattr(weather, "_village_base", lambda now: ("20261002", "2000"))
    monkeypatch.setattr(weather, "_fetch", lambda endpoint, params: _vilage_items())
    result = weather.get_daily(57, 68)
    dates = [d["date"] for d in result["days"]]
    assert dates == ["20261002", "20261003", "20261004", "20261005", "20261006"]  # 5일(6일째는 버림)
    ext = result["days"][-1]
    assert ext["extended"] is True
    assert ext["rain_level"] == "약한 비"
    assert ext["wind_level"] == "약간 강한 바람"
    # 정성 코드 '1'(약한 비)을 1mm로 읽지 않는다 — 정도만, 양은 하한 0.1mm 이상
    assert ext["pcp_total_label"] == "약한 비"
    assert ext["pcp_total_measurement"]["value_mm"] is None
    assert result["days"][1]["sno_total_cm"] == 1.0
    assert result["days"][0]["sno_total_cm"] == 0.0


def test_extended_date_depends_on_issue_time():
    assert weather.extended_forecast_date("20261002", "2000") == "20261006"
    assert weather.extended_forecast_date("20261002", "1400") == "20261005"


@pytest.mark.parametrize("raw,cm", [("적설없음", 0.0), ("1cm 미만", 0.5), ("1.0cm", 1.0), ("5.0cm 이상", 5.0), ("", None), ("x", None)])
def test_parse_snow_cm(raw, cm):
    assert weather.parse_snow_cm(raw) == cm


def test_mid_base_time_waits_for_publication():
    assert wo.mid_base_time(datetime(2026, 10, 2, 5, 0)) == "202610011800"
    assert wo.mid_base_time(datetime(2026, 10, 2, 6, 40)) == "202610020600"
    assert wo.mid_base_time(datetime(2026, 10, 2, 18, 10)) == "202610020600"
    assert wo.mid_base_time(datetime(2026, 10, 2, 19, 0)) == "202610021800"


def test_parse_mid_days_spreads_am_pm_and_single_days():
    land = {"wf5Am": "구름많음", "wf5Pm": "맑음", "rnSt5Am": 20, "rnSt5Pm": 10, "wf8": "흐리고 비", "rnSt8": 60}
    ta = {"taMin5": 10, "taMax5": 23, "taMin8": 12, "taMax8": 26}
    days = wo.parse_mid_days(land, ta, "202610021800")
    assert [d["date"] for d in days] == ["20261007", "20261010"]
    assert days[0] == {"date": "20261007", "sky_am": "구름많음", "sky_pm": "맑음", "pop_am": 20.0, "pop_pm": 10.0, "pop_max": 20.0, "tmin": 10.0, "tmax": 23.0}
    assert days[1]["sky_am"] == days[1]["sky_pm"] == "흐리고 비"
    assert days[1]["pop_max"] == 60.0


def test_mid_outlook_uses_region_table(monkeypatch):
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")
    wo.weather_outlook_cache.clear()
    calls = []

    def fake_get(url, params=None, **kwargs):
        calls.append((url.rsplit("/", 1)[1], params["regId"]))
        item = {"taMin5": 10, "taMax5": 23} if url.endswith("getMidTa") else {"wf5Am": "맑음", "wf5Pm": "맑음", "rnSt5Am": 10, "rnSt5Pm": 10}
        return _Resp({"response": {"header": {"resultCode": "00"}, "body": {"items": {"item": [item]}}}})

    monkeypatch.setattr(wo, "get_with_retries", fake_get)
    out = wo.get_mid_outlook("전남광주통합특별시", "나주시", now=datetime(2026, 10, 2, 19, 0))
    assert ("getMidLandFcst", "11F20000") in calls and ("getMidTa", "11F20503") in calls
    assert out["region"] == "나주" and out["days"][0]["tmax"] == 23.0


def test_region_table_keeps_same_named_cities_apart():
    assert wo.region_entry("전남광주통합특별시", "광산구")["mid_ta"].startswith("11F2")
    assert wo.region_entry("경기도", "광주시")["mid_ta"].startswith("11B")
    assert wo.region_entry("강원특별자치도", "고성군")["mid_land"] == "11D20000"
    assert wo.region_entry("경상남도", "고성군")["mid_land"] == "11H20000"
    # 광역시 구에는 다른 도의 같은 이름 농업기상 지점을 붙이지 않는다
    assert wo.region_entry("전남광주통합특별시", "광산구")["agri"] == []


AGRI_XML = """<response><header><result_Code>200</result_Code></header><body><items>
<item><date>2026-09-30</date><temp>20</temp><hghst_Artmp>25</hghst_Artmp><lowst_Artmp>15</lowst_Artmp><rn>30.5</rn><srqty>10.0</srqty><soil_Temp>21</soil_Temp><soil_Wt>12.0</soil_Wt></item>
<item><date>2026-10-01</date><temp>18</temp><hghst_Artmp>27</hghst_Artmp><lowst_Artmp>10</lowst_Artmp><rn>0.1</rn><srqty>15.0</srqty><soil_Temp></soil_Temp><soil_Wt>9.5</soil_Wt></item>
</items></body></response>"""


def test_agri_recent_summary(monkeypatch):
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")
    wo.weather_outlook_cache.clear()
    seen = []

    def fake_get(url, params=None, **kwargs):
        seen.append(params)
        return _Resp(text=AGRI_XML)

    monkeypatch.setattr(wo, "get_with_retries", fake_get)
    out = wo.get_agri_recent("전남광주통합특별시", "나주시", today=date(2026, 10, 2))
    assert seen[0]["begin_Date"] == "2026-09-25" and seen[0]["end_Date"] == "2026-10-01"
    assert out["station"].startswith("나주시")
    summary = out["summary"]
    assert summary["rain_total"] == 30.6 and summary["rain_days"] == 1
    assert summary["soil_moisture"] == 9.5 and summary["soil_moisture_change"] == -2.5
    assert summary["soil_temp"] == 21.0


def test_agri_falls_back_to_next_station_and_never_raises(monkeypatch):
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")
    wo.weather_outlook_cache.clear()
    count = {"n": 0}

    def fake_get(url, params=None, **kwargs):
        count["n"] += 1
        if count["n"] == 1:
            raise TimeoutError("slow")
        return _Resp(text=AGRI_XML)

    monkeypatch.setattr(wo, "get_with_retries", fake_get)
    out = wo.get_agri_recent("전남광주통합특별시", "나주시", today=date(2026, 10, 2))
    assert out and out["station"] != wo.region_entry("전남광주통합특별시", "나주시")["agri"][0]["name"]


def test_outlook_returns_none_without_key(monkeypatch):
    monkeypatch.delenv("DATA_GO_KR_API_KEY", raising=False)
    assert wo.get_mid_outlook("전남광주통합특별시", "나주시") is None
    assert wo.get_agri_recent("전남광주통합특별시", "나주시") is None
