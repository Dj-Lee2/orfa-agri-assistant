from datetime import date

import pytest

from backend.api import weather_period as wp


class _Resp:
    def __init__(self, payload=None, text=""):
        self._payload = payload
        self.text = text

    def raise_for_status(self):
        return None

    def json(self):
        return self._payload


def _asos(items, code="00"):
    return {"response": {"header": {"resultCode": code}, "body": {"items": {"item": items}}}}


def test_parse_asos_reads_blank_rain_as_dry_day_only_when_temperature_observed():
    days = wp.parse_asos(_asos([
        {"tm": "2025-07-01", "avgTa": "29.5", "maxTa": "34.8", "minTa": "25.6", "sumRn": ""},
        {"tm": "2025-07-02", "avgTa": "", "maxTa": "", "minTa": "", "sumRn": ""},
        {"tm": "2025-07-03", "avgTa": "24.0", "maxTa": "27.1", "minTa": "22.0", "sumRn": "41.5"},
    ]))
    assert days[0]["rain"] == 0.0 and days[0]["tmax"] == 34.8
    assert days[1]["rain"] is None and days[1]["tavg"] is None  # 아무것도 없는 날 = 결측
    assert days[2]["rain"] == 41.5
    assert wp.parse_asos(_asos([], code="03")) == []
    with pytest.raises(RuntimeError):
        wp.parse_asos(_asos([], code="30"))


def test_validate_limits_station_dates_and_span():
    today = date(2026, 10, 11)
    begin, finish, meta = wp.validate("asos", "146", "2025-01-01", "2026-12-31", today)
    assert finish == date(2026, 10, 10) and meta["name"] == "전주"  # 끝은 어제로 당긴다
    for args, msg in [
        (("asos", "146", "2025-05-01", "2025-01-01"), "늦습니다"),
        (("asos", "000", "2025-01-01", "2025-02-01"), "지점"),
        (("asos", "146", "2015-01-01", "2025-01-01"), "3년"),
        (("agri", "323891D002", "2005-01-01", "2005-02-01"), "2011년"),
        (("xx", "146", "2025-01-01", "2025-02-01"), "자료 종류"),
        (("asos", "146", "2025-13-01", "2025-02-01"), "형식"),
    ]:
        with pytest.raises(wp.PeriodError, match=msg):
            wp.validate(*args, today=today)


def test_period_fills_every_day_splits_years_and_adds_normals(monkeypatch):
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")
    wp.period_cache.clear()
    calls = []

    def fake_get(url, params=None, **kwargs):
        calls.append((params["startDt"], params["endDt"]))
        items = [{"tm": "2024-03-01", "avgTa": "5.0", "maxTa": "11.0", "minTa": "-1.0", "sumRn": "3.5"}]
        return _Resp(_asos(items))

    monkeypatch.setattr(wp, "get_with_retries", fake_get)
    out = wp.get_period("asos", "146", "2023-03-01", "2024-03-02", today=date(2026, 10, 11))
    assert sorted(calls) == [("20230301", "20240229"), ("20240301", "20240302")]
    assert len(out["days"]) == 368 and out["days"][0] == {"date": "2023-03-01", "tavg": None, "tmax": None, "tmin": None, "rain": None}
    assert next(d for d in out["days"] if d["date"] == "2024-03-01")["rain"] == 3.5
    assert out["missing"]["tavg"] == 367
    assert out["normals"]["station"] == "전주" and len(out["normals"]["values"]) == 368
    # 같은 기간은 다시 부르지 않는다
    wp.get_period("asos", "146", "2023-03-01", "2024-03-02", today=date(2026, 10, 11))
    assert len(calls) == 2


def test_agri_period_uses_agri_api_and_region_normals(monkeypatch):
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")
    wp.period_cache.clear()
    xml = """<response><header><result_Code>200</result_Code></header><body><items>
<item><date>2025-06-30</date><temp>28.7</temp><hghst_Artmp>34.5</hghst_Artmp><lowst_Artmp>23.2</lowst_Artmp><rn>0</rn></item>
</items></body></response>"""
    seen = []
    monkeypatch.setattr(wp, "get_with_retries", lambda url, params=None, **kw: seen.append(params) or _Resp(text=xml))
    out = wp.get_period("agri", "323891D002", "2025-06-29", "2025-06-30", "전북특별자치도", "완주군", today=date(2026, 10, 11))
    assert seen[0]["obsr_Spot_Cd"] == "323891D002" and seen[0]["begin_Date"] == "2025-06-29"
    assert out["days"][1] == {"date": "2025-06-30", "tavg": 28.7, "tmax": 34.5, "tmin": 23.2, "rain": 0.0}
    assert out["days"][0]["rain"] is None
    assert out["normals"]["station"] == "전주"


def test_stations_for_region():
    st = wp.stations_for("전북특별자치도", "완주군")
    assert [s["name"] for s in st["agri"]][:1] == ["완주군 이서면"]
    assert st["asos"][0]["name"] == "전주" and len(st["asos"]) == 3
    assert len(st["asos_all"]) >= 90
    assert st["national"] == [{"source": "national", "id": "62", "name": "전국 평균(기상청 62개 지점)"}]
    seoul = wp.stations_for("서울특별시", "종로구")
    assert seoul["agri"] == [] and seoul["asos"][0]["name"] == "서울"


def test_router_returns_friendly_error(monkeypatch):
    from backend.routers import dashboard

    out = dashboard.api_weather_period(source="asos", station="146", start="2025-05-01", end="2025-01-01")
    assert out["status"] == "error" and "늦습니다" in out["message"]


def test_national_station_list_matches_kma_62_points():
    assert len(wp.NATIONAL_STATIONS) == 62 and len(set(wp.NATIONAL_STATIONS)) == 62
    assert not {"184", "185", "188", "189"} & set(wp.NATIONAL_STATIONS)  # 제주 4곳은 전국 평균에 안 씀
    assert set(wp.NATIONAL_STATIONS) <= set(wp._asos_stations())


def test_validate_national():
    today = date(2026, 10, 11)
    _b, _f, meta = wp.validate("national", "62", "2025-01-01", "2025-03-01", today)
    assert meta["name"] == "전국 평균(기상청 62개 지점)"
    with pytest.raises(wp.PeriodError, match="1990년"):
        wp.validate("national", "62", "1985-01-01", "1985-02-01", today)
    with pytest.raises(wp.PeriodError, match="지점"):
        wp.validate("national", "146", "2025-01-01", "2025-02-01", today)


def test_national_period_averages_stations_skips_failures_and_caches(monkeypatch):
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")
    wp.period_cache.clear()
    calls = []
    broken = {"108", "112"}  # 두 지점은 끝내 실패 → 60곳 평균

    def fake_get(url, params=None, **kwargs):
        stn = params["stnIds"]
        calls.append(stn)
        if stn in broken:
            raise TimeoutError("down")
        n = wp.NATIONAL_STATIONS.index(stn)
        items = [
            {"tm": "2025-07-01", "avgTa": str(20 + n % 2), "maxTa": "30", "minTa": "20", "sumRn": "10" if n % 2 else ""},
            # 둘째 날은 기온이 거의 다 빠짐 → 절반 미만이면 결측
            {"tm": "2025-07-02", "avgTa": "25" if n < 10 else "", "maxTa": "", "minTa": "", "sumRn": ""},
        ]
        return _Resp(_asos(items))

    monkeypatch.setattr(wp, "get_with_retries", fake_get)
    out = wp.get_period("national", "62", "2025-07-01", "2025-07-02", today=date(2026, 10, 11))
    assert len(calls) == 62
    assert out["station"]["station_count"] == 60 and out["station"]["name"].startswith("전국 평균")
    d1, d2 = out["days"]
    # 남은 60곳: 짝수 번째 30곳 20℃·비 0, 홀수 번째 30곳 21℃·비 10mm (108=0번, 112=1번 빠짐)
    assert d1["tavg"] == 20.5 and d1["tmax"] == 30.0 and d1["rain"] == 5.0
    assert d1["wet"] == 0.5  # 60곳 중 30곳에 비
    assert d2["tavg"] is None and d2["rain"] is None  # 8곳(108·112 빼고)만 값 → 결측
    assert out["normals"]["station"] == "전국 62개 지점 평균" and len(out["normals"]["values"]) == 2
    # 다시 부르면 성공한 지점은 캐시, 실패한 두 곳만 다시 묻는다
    wp.get_period("national", "62", "2025-07-01", "2025-07-02", today=date(2026, 10, 11))
    assert len(calls) == 64 and sorted(calls[62:]) == ["108", "112"]


def test_national_period_fails_when_too_few_stations(monkeypatch):
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")
    wp.period_cache.clear()

    def fake_get(url, params=None, **kwargs):
        if int(params["stnIds"]) % 3 == 0:
            raise TimeoutError("down")
        return _Resp(_asos([{"tm": "2025-07-01", "avgTa": "20", "maxTa": "30", "minTa": "20", "sumRn": ""}]))

    monkeypatch.setattr(wp, "get_with_retries", fake_get)
    with pytest.raises(RuntimeError, match="62"):
        wp.get_period("national", "62", "2025-07-01", "2025-07-01", today=date(2026, 10, 11))


def test_national_normals_cover_all_62_points_and_match_kma_monthly_normals():
    normals = {**wp._national_extra_normals(), **wp.weather_normals._station_normals()}
    assert all(len(normals[s]) == 366 for s in wp.NATIONAL_STATIONS)
    # 기상청 공표 전국 평년(1991–2020): 2월 평균 최고 7.0·최저 -3.9, 11월 13.6·2.5
    for month, days, (kma_max, kma_min) in ((2, 28, (7.0, -3.9)), (11, 30, (13.6, 2.5))):
        out = wp._national_normals([{"date": f"2025-{month:02d}-{d:02d}"} for d in range(1, days + 1)])
        vals = list(out["values"].values())
        assert abs(sum(v[0] for v in vals) / len(vals) - kma_max) <= 0.1
        assert abs(sum(v[1] for v in vals) / len(vals) - kma_min) <= 0.1


def test_normals_carry_daily_mean_normal_and_national_mean_matches_kma():
    # 지점: [평년 최고, 평년 최저, 평년 평균] — 평균은 일평균기온의 평년이라 (최고+최저)/2보다 낮다
    out = wp._normals("asos", "146", {"name": "전주"}, "", "", [{"date": "2025-02-01"}])
    tmax, tmin, tavg = out["values"]["2025-02-01"]
    assert tavg is not None and tavg < (tmax + tmin) / 2
    # 전국 평년 평균기온(1991–2020) 기상청 공표: 2월 1.2℃, 8월 25.1℃, 11월 7.6℃
    for month, days, kma in ((2, 28, 1.2), (8, 31, 25.1), (11, 30, 7.6)):
        nat = wp._national_normals([{"date": f"2025-{month:02d}-{d:02d}"} for d in range(1, days + 1)])
        vals = [v[2] for v in nat["values"].values()]
        assert None not in vals
        assert abs(sum(vals) / len(vals) - kma) <= 0.1, (month, sum(vals) / len(vals))


def test_normals_window_choice_and_validation(monkeypatch, tmp_path):
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")
    wp.period_cache.clear()
    monkeypatch.setattr(wp, "get_with_retries", lambda url, params=None, **kw: _Resp(_asos([{"tm": "2025-02-01", "avgTa": "1.0", "maxTa": "6.0", "minTa": "-3.0", "sumRn": ""}])))
    with pytest.raises(wp.PeriodError, match="평년 기간"):
        wp.get_period("asos", "146", "2025-02-01", "2025-02-01", today=date(2026, 10, 11), normals="1990")
    out = wp.get_period("asos", "146", "2025-02-01", "2025-02-01", today=date(2026, 10, 11))
    assert out["normals"]["window"] == "wmo" and out["normals"]["period"] == "1991-2020"
    # 최근 30년 자료 파일을 가짜로 두면 그 값과 기간 이름을 쓴다
    fake = tmp_path / "recent.csv"
    fake.write_text("stn_id,doy,tmax,tmin,tavg\n" + "".join(f"146,{d},9.0,-1.0,3.5\n" for d in range(1, 367)), encoding="utf-8")
    monkeypatch.setattr(wp, "RECENT30_NORMALS", fake)
    wp._recent30_normals.cache_clear()
    try:
        recent = wp.get_period("asos", "146", "2025-02-01", "2025-02-01", today=date(2026, 10, 11), normals="recent30")
        assert recent["normals"]["period"] == "1996-2025" and recent["normals"]["values"]["2025-02-01"] == [9.0, -1.0, 3.5]
        assert recent["normals_windows"] == ["wmo", "recent30"]
    finally:
        wp._recent30_normals.cache_clear()


def test_recent30_normals_cover_stations_and_are_a_bit_warmer():
    maxmin, means = wp._recent30_normals()
    assert set(wp.NATIONAL_STATIONS) <= set(maxmin) and all(len(means[s]) == 366 for s in wp.NATIONAL_STATIONS)
    days = [{"date": f"2025-{m:02d}-15"} for m in range(1, 13)]
    old = [v[2] for v in wp._national_normals(days, "wmo")["values"].values()]
    new = wp._national_normals(days, "recent30")
    assert new["period"] == "1996-2025"
    diff = sum(v[2] for v in new["values"].values()) / 12 - sum(old) / 12
    assert 0.05 < diff < 0.6  # 5년 늦은 30년 — 온난화만큼 조금 높다
