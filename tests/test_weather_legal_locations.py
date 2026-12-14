import json

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.api import weather
from backend.api import weather_locations
from backend.routers import dashboard


def make_weather_client() -> TestClient:
    app = FastAPI()
    app.include_router(dashboard.router)
    return TestClient(app)


def test_generated_weather_location_index_has_full_official_coverage():
    payload = json.loads(weather_locations.LOCATION_PATH.read_text(encoding="utf-8"))
    counts = payload["meta"]["counts"]

    assert payload["meta"]["current_effective_date"] == "2026-07-20"
    assert payload["meta"]["weather_grid_effective_date"] == "2026-07-01"
    assert counts["sido"] == 16
    assert counts["legal_dong_eup_myeon"] >= 5_000
    assert counts["legal_ri"] >= 15_000
    assert counts["legal_total"] == counts["legal_dong_eup_myeon"] + counts["legal_ri"]
    assert counts["ambiguous_legal_location"] == 243
    assert counts["max_forecast_areas"] == 3

    for sido_node in payload["tree"].values():
        for sigungu_node in sido_node["sigungu"].values():
            for location in [*sigungu_node["dong"].values(), *sigungu_node["aliases"].values()]:
                assert isinstance(location["nx"], int) and location["nx"] > 0
                assert isinstance(location["ny"], int) and location["ny"] > 0
                assert "code" not in location


def test_current_legal_locations_never_cross_province_by_name_fallback():
    payload = json.loads(weather_locations.LOCATION_PATH.read_text(encoding="utf-8"))
    mismatches = []
    for requested_sido, sido_node in payload["tree"].items():
        for sigungu_node in sido_node["sigungu"].values():
            locations = [*sigungu_node.get("dong", {}).values(), *sigungu_node.get("aliases", {}).values()]
            for location in locations:
                areas = location.get("forecast_areas") or [location]
                for area in areas:
                    if area.get("weather_sido") != requested_sido:
                        mismatches.append((requested_sido, area.get("weather_sido")))
    assert mismatches == []


def test_sacheon_sinsu_uses_verified_island_grid_not_seoul_namesake():
    result = weather.lookup_grid("경상남도", "사천시", "신수동")

    assert result is not None
    assert (result["nx"], result["ny"]) == (80, 69)
    assert result["label"] == "경상남도 사천시 신수출장소"
    assert result["is_representative"] is True


def test_weather_uses_current_official_regions_without_non_address_points():
    sidos = weather.list_sido()

    assert "전북특별자치도" in sidos
    assert "전남광주통합특별시" in sidos
    assert "이어도" not in sidos


def test_weather_lists_current_legal_dongs_missing_from_kma_admin_grid():
    assert "전주시 덕진구" in weather.list_sigungu("전북특별자치도")
    assert "만성동" in weather.list_dong("전북특별자치도", "전주시 덕진구")
    assert "효자동3가" in weather.list_dong("전북특별자치도", "전주시 완산구")


def test_weather_keeps_administrative_neighborhood_aliases_selectable():
    assert "혁신동" in weather.list_dong("전북특별자치도", "전주시 덕진구")

    result = weather.lookup_grid("전북특별자치도", "전주시 덕진구", "혁신동")

    assert result is not None
    assert result["grid_level"] == "dong"
    assert result["requested_label"] == "전북특별자치도 전주시 덕진구 혁신동"


def test_weather_requires_an_explicit_forecast_area_for_ambiguous_legal_dong():
    pending = weather.lookup_grid("전북특별자치도", "전주시 덕진구", "만성동")

    assert pending is not None
    assert pending["grid_level"] == "dong"
    assert pending["matched_as"] == "official_legal_dong"
    assert pending["requested_label"] == "전북특별자치도 전주시 덕진구 만성동"
    assert pending["requires_forecast_area"] is True
    assert pending["forecast_areas"] == [
        {"value": "여의동", "label": "여의동 기준"},
        {"value": "혁신동", "label": "혁신동 기준"},
    ]
    assert "nx" not in pending and "ny" not in pending


def test_weather_resolves_each_official_grid_after_user_selects_forecast_area():
    yeoui = weather.lookup_grid("전북특별자치도", "전주시 덕진구", "만성동", forecast_area="여의동")
    innovation = weather.lookup_grid("전북특별자치도", "전주시 덕진구", "만성동", forecast_area="혁신동")

    assert yeoui is not None and (yeoui["nx"], yeoui["ny"]) == (62, 90)
    assert innovation is not None and (innovation["nx"], innovation["ny"]) == (62, 89)
    assert innovation["forecast_area"] == "혁신동"
    assert innovation["resolved_from_multiple"] is True
    assert innovation["requested_label"].endswith("만성동")


def test_weather_resolves_a_legal_dong_spanning_multiple_admin_dongs():
    result = weather.lookup_grid("전북특별자치도", "전주시 완산구", "효자동3가")

    assert result is not None
    assert result["grid_level"] == "dong"
    assert result["matched_as"] == "official_legal_dong"
    assert result["is_representative"] is True
    assert result["requested_label"].endswith("효자동3가")
    assert [item["value"] for item in result["forecast_areas"]] == [
        "효자2동·효자3동",
        "효자4동",
        "효자5동",
    ]


def test_weather_lists_and_resolves_ri_under_rural_eup_myeon():
    ris = weather.list_ri("전북특별자치도", "완주군", "삼례읍")
    assert "후정리" in ris

    result = weather.lookup_grid("전북특별자치도", "완주군", "삼례읍", "후정리")

    assert result is not None
    assert result["grid_level"] == "dong"
    assert result["matched_as"] == "official_legal_ri"
    assert result["requested_label"] == "전북특별자치도 완주군 삼례읍 후정리"


def test_weather_resolves_current_regions_after_administrative_reorganization():
    merged = weather.lookup_grid("전남광주통합특별시", "목포시", "용당동")
    promoted = weather.lookup_grid("경기도", "용인시 처인구", "양지읍")

    assert merged is not None and merged["grid_level"] == "dong"
    assert merged["requested_label"] == "전남광주통합특별시 목포시 용당동"
    assert promoted is not None and promoted["grid_level"] == "dong"
    assert promoted["requested_label"] == "경기도 용인시 처인구 양지읍"


def test_single_tier_sejong_region_is_supported_without_duplicate_label():
    assert weather.list_sigungu("세종특별자치시") == ["세종특별자치시"]

    result = weather.lookup_grid("세종특별자치시", "세종특별자치시", "집현동")
    results = weather.search_grid("세종 집현동")

    assert result is not None
    assert result["requested_label"] == "세종특별자치시 집현동"
    assert any(item["label"] == "세종특별자치시 집현동" for item in results)


def test_invalid_ri_does_not_silently_fall_back_to_eup_grid():
    assert weather.lookup_grid("전북특별자치도", "완주군", "삼례읍", "없는리") is None


def test_weather_search_finds_legal_dong_and_ri_without_internal_grid_fields():
    dong_results = weather.search_grid("만성동")
    ri_results = weather.search_grid("삼례 후정리")

    dong = next(item for item in dong_results if item["label"].endswith("만성동"))
    ri = next(item for item in ri_results if item["label"].endswith("삼례읍 후정리"))

    assert dong["dong"] == "만성동"
    assert ri["dong"] == "삼례읍"
    assert ri["ri"] == "후정리"
    for item in (dong, ri):
        assert "code" not in item
        assert "nx" not in item
        assert "ny" not in item
        assert "matched_as" not in item


def test_warning_region_uses_underlying_kma_region_after_reorganization():
    resolved = weather.resolve_warning_region("전남광주통합특별시", "목포시")

    assert resolved == {"sido": "전라남도", "sigungu": "목포시"}


def test_weather_region_endpoints_include_optional_ri_and_hide_internal_grid():
    client = make_weather_client()

    ri_response = client.get(
        "/api/weather/ri",
        params={"sido": "전북특별자치도", "sigungu": "완주군", "dong": "삼례읍"},
    )
    search_response = client.get("/api/weather/search", params={"q": "만성동"})

    assert ri_response.status_code == 200
    assert "후정리" in ri_response.json()["items"]
    assert search_response.status_code == 200
    item = next(row for row in search_response.json()["items"] if row["dong"] == "만성동")
    assert "nx" not in item and "ny" not in item and "code" not in item


def test_weather_endpoint_stops_before_calling_kma_until_forecast_area_is_selected(monkeypatch):
    pending = dashboard.api_weather(
        sido="전북특별자치도",
        sigungu="전주시 덕진구",
        dong="만성동",
    )

    assert pending["status"] == "needs_location_choice"
    assert pending["requires_forecast_area"] is True
    assert pending["forecast_areas"] == [
        {"value": "여의동", "label": "여의동 기준"},
        {"value": "혁신동", "label": "혁신동 기준"},
    ]
    assert "nx" not in pending and "ny" not in pending

    captured = {}

    def fake_weather_all(nx, ny, **kwargs):
        captured.update({"nx": nx, "ny": ny, **kwargs})
        return {"status": "ok", **captured}

    monkeypatch.setattr(dashboard, "get_weather_all", fake_weather_all)
    selected = dashboard.api_weather(
        sido="전북특별자치도",
        sigungu="전주시 덕진구",
        dong="만성동",
        forecast_area="혁신동",
    )

    assert selected["status"] == "ok"
    assert (captured["nx"], captured["ny"]) == (62, 89)
    assert captured["forecast_area"] == "혁신동"
    assert captured["resolved_from_multiple"] is True


def test_weather_endpoint_rejects_partial_direct_grid_coordinates():
    result = dashboard.api_weather(nx=60, ny=None)

    assert result["status"] == "error"
    assert "함께 입력" in result["message"]


def test_weather_endpoint_passes_ri_label_and_resolved_grid(monkeypatch):
    captured = {}

    def fake_weather_all(nx, ny, **kwargs):
        captured.update({"nx": nx, "ny": ny, **kwargs})
        return {"status": "ok", **captured}

    monkeypatch.setattr(dashboard, "get_weather_all", fake_weather_all)

    result = dashboard.api_weather(
        sido="전북특별자치도",
        sigungu="완주군",
        dong="삼례읍",
        ri="후정리",
    )

    assert result["status"] == "ok"
    assert captured["grid_level"] == "dong"
    assert captured["requested_label"] == "전북특별자치도 완주군 삼례읍 후정리"
