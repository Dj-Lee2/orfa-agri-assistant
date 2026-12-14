from backend.api import weather
from backend.api.weather import get_weather_all, lookup_grid, search_grid


def test_weather_lookup_accepts_official_legal_dong():
    result = lookup_grid("전남광주통합특별시", "나주시", "토계동")

    assert result is not None
    assert result["grid_level"] == "dong"
    assert result["matched_as"] == "official_legal_dong"
    assert result["requested_label"] == "전남광주통합특별시 나주시 토계동"
    assert result["label"] == "전남광주통합특별시 나주시 송월동"
    assert result["is_representative"] is False


def test_weather_search_returns_official_legal_dong_without_grid_identifiers():
    results = search_grid("나주 토계동")

    assert results
    first = results[0]
    assert first["label"] == "전남광주통합특별시 나주시 토계동"
    assert first["dong"] == "토계동"
    assert "matched_as" not in first
    assert "weather_label" not in first
    assert "nx" not in first
    assert "ny" not in first


def test_hourly_parses_lightning_and_wind_direction(monkeypatch):
    """초단기예보 LGT(낙뢰, kA)·VEC(풍향)를 슬롯에 파싱한다. 0 kA는 '없음' 라벨."""
    monkeypatch.setattr(weather.weather_cache, "get", lambda key: None)
    monkeypatch.setattr(weather.weather_cache, "set", lambda key, value: None)
    fixture_items = [
        {"category": "T1H", "fcstDate": "20260722", "fcstTime": "1500", "fcstValue": "27"},
        {"category": "VEC", "fcstDate": "20260722", "fcstTime": "1500", "fcstValue": "317"},
        {"category": "LGT", "fcstDate": "20260722", "fcstTime": "1500", "fcstValue": "15"},
        {"category": "LGT", "fcstDate": "20260722", "fcstTime": "1600", "fcstValue": "0"},
    ]
    monkeypatch.setattr(weather, "_fetch", lambda endpoint, params: fixture_items)

    result = weather.get_hourly(56, 71)

    slot = result["items"][0]
    assert slot["temp"] == "27"
    assert slot["vec"] == "317"
    assert slot["vec_label"] == "북서"
    assert slot["lgt"] == "15"
    assert slot["lgt_label"] == "낙뢰 15kA"
    assert result["items"][1]["lgt_label"] == "없음"


def test_weather_all_preserves_alias_metadata(monkeypatch):
    monkeypatch.setattr("backend.api.weather.get_now", lambda nx, ny: {"status": "ok", "data": {}})
    monkeypatch.setattr("backend.api.weather.get_hourly", lambda nx, ny: {"status": "ok", "items": []})
    monkeypatch.setattr("backend.api.weather.get_daily", lambda nx, ny: {"status": "ok", "days": []})
    monkeypatch.setattr("backend.api.weather._get_api_key", lambda: "test-key")

    payload = get_weather_all(
        56,
        71,
        label="전라남도 나주시 송월동",
        grid_level="dong",
        is_representative=True,
        requested_label="전라남도 나주시 토계동",
        matched_as="legal_dong_alias",
    )

    assert payload["requested_label"] == "전라남도 나주시 토계동"
    assert payload["matched_as"] == "legal_dong_alias"
    assert payload["label"] == "전라남도 나주시 송월동"
