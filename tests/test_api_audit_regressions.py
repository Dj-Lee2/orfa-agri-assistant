"""2026-08-29 외부 API 전수감사에서 재현된 계약 회귀 테스트."""

from __future__ import annotations

from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from backend.api import fertilizer, nongsaro, soil, weather
from backend.chat import tools
from backend.chat.tools import PlannedToolCall, execute_planned_call
from backend.main import app
from backend.routers import organic


class _JsonResponse:
    def __init__(self, payload: dict, status_code: int = 200):
        self._payload = payload
        self.status_code = status_code
        self.text = "json"
        self.headers = {"content-type": "application/json"}

    def json(self):
        return self._payload

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


def test_ultra_forecast_candidates_try_current_release_before_previous_hour():
    assert weather._ultra_fcst_base_candidates(datetime(2026, 8, 29, 19, 55)) == [
        ("20260829", "1930"),
        ("20260829", "1830"),
    ]
    assert weather._ultra_fcst_base_candidates(datetime(2026, 8, 29, 19, 20)) == [
        ("20260829", "1830"),
        ("20260829", "1730"),
    ]


def test_weather_fetch_distinguishes_provider_error_from_no_data(monkeypatch):
    monkeypatch.setattr(weather, "_get_api_key", lambda: "test-key")
    monkeypatch.setattr(
        weather,
        "get_with_retries",
        lambda *args, **kwargs: _JsonResponse(
            {"response": {"header": {"resultCode": "30", "resultMsg": "SERVICE KEY ERROR"}, "body": {"items": {}}}}
        ),
    )
    with pytest.raises(weather.WeatherProviderError):
        weather._fetch("getUltraSrtFcst", {})

    monkeypatch.setattr(
        weather,
        "get_with_retries",
        lambda *args, **kwargs: _JsonResponse(
            {"response": {"header": {"resultCode": "03", "resultMsg": "NO_DATA"}, "body": {"items": {}}}}
        ),
    )
    assert weather._fetch("getUltraSrtFcst", {}) == []


def test_hourly_forecast_falls_back_between_release_candidates(monkeypatch):
    weather.weather_cache.clear()
    monkeypatch.setattr(
        weather,
        "_ultra_fcst_base_candidates",
        lambda now: [("20260829", "1930"), ("20260829", "1830")],
    )
    seen: list[str] = []

    def fake_fetch(_endpoint: str, params: dict):
        seen.append(params["base_time"])
        if params["base_time"] == "1930":
            return []
        return [
            {"fcstDate": "20260829", "fcstTime": "2000", "category": "T1H", "fcstValue": "25"},
            {"fcstDate": "20260829", "fcstTime": "2000", "category": "SKY", "fcstValue": "1"},
        ]

    monkeypatch.setattr(weather, "_fetch", fake_fetch)
    result = weather.get_hourly(58, 71)

    assert seen == ["1930", "1830"]
    assert result["status"] == "ok"
    assert result["base_time"] == "1830"
    assert result["items"][0]["temp"] == "25"


def test_weather_numeric_sentinels_are_not_exposed_as_measurements():
    assert weather.bounded_kma_value("900", -90, 60) is None
    assert weather.bounded_kma_value("-900", -90, 60) is None
    assert weather.bounded_kma_value("101", 0, 100) is None
    assert weather.vec_to_dir("900") == ""
    assert weather.lgt_to_label("-900") == ""


def test_combined_weather_merges_village_pop_into_hourly(monkeypatch):
    monkeypatch.setattr(weather, "get_now", lambda nx, ny: {"status": "ok", "data": {}})
    monkeypatch.setattr(
        weather,
        "get_hourly",
        lambda nx, ny: {"status": "ok", "items": [{"date": "20260829", "time": "2200"}]},
    )
    monkeypatch.setattr(
        weather,
        "get_daily",
        lambda nx, ny: {
            "status": "ok",
            "days": [{"date": "20260829", "slots": [{"time": "2200", "pop": "70"}]}],
        },
    )
    monkeypatch.setattr(weather, "_get_api_key", lambda: "configured")

    result = weather.get_weather_all(60, 127)

    assert result["hourly"]["items"][0]["pop"] == "70"


def test_chat_farm_work_uses_normalized_camel_case_contract(monkeypatch):
    seen_groups: list[str] = []

    def fake_schedules(crop_group):
        seen_groups.append(crop_group)
        return {
            "status": "ok",
            "group_name": "논농사",
            "items": [{"title": "중만생종", "contentNo": "42"}],
        }

    monkeypatch.setattr(
        tools,
        "get_farm_work_schedules",
        fake_schedules,
    )
    monkeypatch.setattr(
        tools,
        "get_farm_work_recommendations",
        lambda crop_group, schedule_title, reference_date: {
            "status": "ok",
            "referenceDate": reference_date,
            "currentPeriod": "8월 하순",
            "tasks": [{"workName": "병해충 예찰", "isCurrent": True}],
        },
    )

    outcome = execute_planned_call(
        PlannedToolCall(
            "get_farm_work_calendar",
            {"crop_group": "벼", "date": "2026-08-29"},
            "농작업 일정",
        )
    ).outcome

    assert outcome.ok is True
    assert seen_groups == ["논농사"]
    assert "병해충 예찰" in outcome.summary


def test_farm_work_group_aliases_are_bounded_and_specific():
    normalize = getattr(tools, "_normalize_farm_work_group")
    assert normalize("벼") == "논농사"
    assert normalize("사료용 옥수수") == "사료작물"
    assert normalize("채소") == "채소"
    assert normalize("소득작물") == "소득작물"


def test_chat_never_cites_demo_farm_work_as_official_data(monkeypatch):
    monkeypatch.setattr(
        tools,
        "get_farm_work_schedules",
        lambda crop_group: {
            "status": "demo",
            "message": "공식 농사로 일정이 연결되지 않아 예시 작업을 보여줍니다.",
            "items": [{"title": "예시 일정"}],
        },
    )

    outcome = execute_planned_call(
        PlannedToolCall("get_farm_work_calendar", {"crop_group": "벼"}, "농작업 일정")
    ).outcome

    assert outcome.ok is False
    assert "예시" in outcome.summary


def test_chat_never_cites_demo_soil_values_as_exam_results(monkeypatch):
    monkeypatch.setattr(
        tools,
        "search_address",
        lambda keyword: {"items": [{"code": "4617025321", "address": "테스트 지역"}]},
    )
    monkeypatch.setattr(
        tools,
        "get_all_soil_by_region",
        lambda code: {
            "status": "demo",
            "message": "API 키가 설정되지 않아 데모 데이터를 표시합니다.",
            "items": [{"acid": "6.5", "address": "예시 필지"}],
        },
    )

    outcome = execute_planned_call(
        PlannedToolCall("get_soil_exam", {"address": "테스트 지역"}, "토양검정")
    ).outcome

    assert outcome.ok is False
    assert "데모" in outcome.summary


def _install_fertilizer_context(monkeypatch, *, parcels, crops, captured):
    monkeypatch.setattr(
        tools,
        "_resolve_stdg_code",
        lambda address: ({"code": "4617025321", "address": "테스트 지역"}, []),
    )
    monkeypatch.setattr(
        tools,
        "get_all_soil_by_region",
        lambda code: {"status": "ok", "items": parcels},
    )
    monkeypatch.setattr(
        tools,
        "get_fertilizer_crop_list",
        lambda keyword="": {"status": "ok", "items": crops},
    )

    def fake_prescription(**kwargs):
        captured.update(kwargs)
        return {
            "status": "ok",
            "item": {
                "address": "테스트 지역 123-4",
                "crop_name": next((row["name"] for row in crops if row["code"] == kwargs["crop_code"]), ""),
                "pre_n": "1",
                "pre_p": "2",
                "pre_k": "3",
                "post_n": "4",
                "post_p": "5",
                "post_k": "6",
            },
        }

    monkeypatch.setattr(tools, "fetch_fertilizer_prescription", fake_prescription)


def test_fertilizer_chat_selects_exact_jibun_not_substring(monkeypatch):
    captured = {}
    _install_fertilizer_context(
        monkeypatch,
        parcels=[
            {"address": "테스트 지역 1123-45", "pnu_code": "1111111111111111111", "year": "2026"},
            {"address": "테스트 지역 123-4", "pnu_code": "2222222222222222222", "year": "2025"},
        ],
        crops=[{"name": "마늘", "code": "00031"}],
        captured=captured,
    )

    outcome = execute_planned_call(
        PlannedToolCall(
            "get_fertilizer_prescription",
            {"address": "테스트 지역", "jibun": "123-4", "crop_name": "마늘"},
            "비료처방",
        )
    ).outcome

    assert outcome.ok is True
    assert captured["pnu_code"] == "2222222222222222222"


def test_fertilizer_chat_requires_exact_cultivation_type(monkeypatch):
    captured = {}
    _install_fertilizer_context(
        monkeypatch,
        parcels=[{"address": "테스트 지역 123-4", "pnu_code": "2" * 19, "year": "2026"}],
        crops=[{"name": "고추(노지)", "code": "00019"}, {"name": "고추(시설)", "code": "00020"}],
        captured=captured,
    )

    outcome = execute_planned_call(
        PlannedToolCall(
            "get_fertilizer_prescription",
            {"address": "테스트 지역", "jibun": "123-4", "crop_name": "고추"},
            "비료처방",
        )
    ).outcome

    assert outcome.ok is False
    assert "고추(노지)" in outcome.summary and "고추(시설)" in outcome.summary
    assert captured == {}


def test_fertilizer_chat_requires_and_forwards_rice_quality(monkeypatch):
    captured = {}
    _install_fertilizer_context(
        monkeypatch,
        parcels=[{"address": "테스트 지역 123-4", "pnu_code": "2" * 19, "year": "2026"}],
        crops=[{"name": "벼", "code": "00000"}],
        captured=captured,
    )
    missing = execute_planned_call(
        PlannedToolCall(
            "get_fertilizer_prescription",
            {"address": "테스트 지역", "jibun": "123-4", "crop_name": "벼"},
            "비료처방",
        )
    ).outcome
    assert missing.ok is False
    assert "품질 기준" in missing.summary
    assert captured == {}

    selected = execute_planned_call(
        PlannedToolCall(
            "get_fertilizer_prescription",
            {"address": "테스트 지역", "jibun": "123-4", "crop_name": "벼", "rice_quality_code": "2"},
            "비료처방",
        )
    ).outcome
    assert selected.ok is True
    assert captured["rice_qlt_code"] == "2"


def test_chat_material_search_excludes_expired_disclosures(monkeypatch):
    monkeypatch.setattr(
        organic,
        "browse_materials_catalog",
        lambda **kwargs: {
            "status": "ok",
            "data_date": "2026-08-29",
            "items": [
                {
                    "disclosure_no": "공시-1",
                    "brand_name": "유효퇴비",
                    "material_type": "퇴비",
                    "producer": "유효업체",
                    "is_valid": True,
                }
            ],
        },
    )

    outcome = execute_planned_call(
        PlannedToolCall("search_organic_materials", {"keyword": "퇴비"}, "유기농업자재")
    ).outcome

    assert outcome.ok is True
    assert "유효퇴비" in outcome.summary
    assert "유효 공시" in outcome.summary


def test_nongsaro_never_sends_data_go_credential_to_separate_provider(monkeypatch):
    monkeypatch.delenv("NONGSARO_API_KEY", raising=False)
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "must-not-leave-data-go-boundary")
    assert nongsaro._get_nongsaro_api_key() == ""

    monkeypatch.setenv("NONGSARO_API_KEY", "nongsaro%2Bdedicated")
    assert nongsaro._get_nongsaro_api_key() == "nongsaro+dedicated"


class _XmlResponse:
    status_code = 200

    def __init__(self, text):
        self.text = text

    def raise_for_status(self):
        return None


COMMON_DATA_GO_AUTH_ERROR = """
<OpenAPI_ServiceResponse>
  <cmmMsgHeader>
    <returnReasonCode>30</returnReasonCode>
    <returnAuthMsg>SERVICE KEY IS NOT REGISTERED ERROR</returnAuthMsg>
  </cmmMsgHeader>
</OpenAPI_ServiceResponse>
"""


def test_soil_rejects_common_data_go_error_envelope(monkeypatch):
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")
    soil.soil_cache.clear()
    monkeypatch.setattr(soil, "get_with_retries", lambda *args, **kwargs: _XmlResponse(COMMON_DATA_GO_AUTH_ERROR))

    result = soil.get_soil_by_region("9999999999", page_size=1)

    assert result["status"] == "error"
    assert result["code"] == "30"
    assert result["items"] == []
    assert soil.soil_cache.get("soil:9999999999:1:1") is None


SOIL_NO_DATA_XML = """
<response><header><Result_Code>301</Result_Code><Result_Msg>요청 데이터 없음</Result_Msg></header></response>
"""


def _soil_provider_xml(address: str) -> str:
    return f"""
    <response><body><result_Code>200</result_Code><Total_Count>1</Total_Count>
      <items><item><PNU_Nm>{address}</PNU_Nm></item></items>
    </body></response>
    """


def test_soil_queries_current_mois_code_first(monkeypatch):
    # 2026-10 실측: 제공처가 통합특별시 현재 코드(12…)로 자료를 준다.
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")
    soil.soil_cache.clear()
    calls: list[str] = []

    def fake_get(url, **kwargs):
        del kwargs
        calls.append(url)
        return _XmlResponse(_soil_provider_xml("전남광주통합특별시 나주시 봉황면 옥산리 75"))

    monkeypatch.setattr(soil, "get_with_retries", fake_get)
    result = soil.get_soil_by_region("1217043027", page_size=1)

    assert len(calls) == 1
    assert "STDG_CD=1217043027" in calls[0]
    assert result["stdg_cd"] == "1217043027"
    assert result["items"][0]["pnu_code"].startswith("1217043027")


def test_soil_falls_back_to_legacy_code_when_current_code_has_no_data(monkeypatch):
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")
    soil.soil_cache.clear()
    calls: list[str] = []

    def fake_get(url, **kwargs):
        del kwargs
        calls.append(url)
        if "STDG_CD=1217043027" in url:
            return _XmlResponse(SOIL_NO_DATA_XML)
        return _XmlResponse(_soil_provider_xml("전라남도 나주시 봉황면 옥산리 75"))

    monkeypatch.setattr(soil, "get_with_retries", fake_get)
    result = soil.get_soil_by_region("1217043027", page_size=1)

    assert ["STDG_CD=1217043027" in calls[0], "STDG_CD=4617043027" in calls[1]] == [True, True]
    assert result["status"] == "ok"
    assert result["stdg_cd"] == "1217043027"
    assert result["items"][0]["pnu_code"].startswith("4617043027")


def test_soil_no_data_is_an_empty_result_not_an_error(monkeypatch):
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")
    soil.soil_cache.clear()
    monkeypatch.setattr(soil, "get_with_retries", lambda *args, **kwargs: _XmlResponse(SOIL_NO_DATA_XML))

    result = soil.get_soil_by_region("4159133030", page_size=1)

    assert result["status"] == "ok"
    assert result["items"] == []
    assert result["total"] == 0
    assert result["message"] == soil.SOIL_NO_DATA_MESSAGE


def test_fertilizer_rejects_common_data_go_error_envelope(monkeypatch):
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "dummy")
    fertilizer.fertilizer_cache.clear()
    monkeypatch.setattr(
        fertilizer,
        "get_with_retries",
        lambda *args, **kwargs: _XmlResponse(COMMON_DATA_GO_AUTH_ERROR),
    )

    result = fertilizer.get_fertilizer_prescription("9" * 19, "00031")

    assert result["status"] == "error"
    assert result["code"] == "30"
    assert result["item"] is None


@pytest.mark.parametrize(
    "path",
    [
        "/api/weather?nx=0&ny=71",
        "/api/soil?stdg_cd=123&page_size=1000",
        "/api/soil/score?stdg_cd=123&page_size=1000",
        "/api/crop/list?page=0",
        "/api/pest/list?page_size=1000",
        "/api/fertilizer/prescription?pnu_code=123&crop_code=1&animix_ratio_cattl=101",
    ],
)
def test_public_api_rejects_invalid_provider_and_pagination_inputs(path):
    assert TestClient(app).get(path).status_code == 422


def test_address_search_matches_every_word_and_ranks_local_name_first():
    from backend.api.address import search_address

    result = search_address("화성시 서신면")
    assert result["items"], "구 이름을 빼고 써도 찾아야 한다"
    assert result["items"][0]["address"].endswith("서신면")
    assert all("서신면" in item["address"] for item in result["items"])

    exact = search_address("서신면 궁평리")
    assert exact["items"][0]["address"].endswith("서신면 궁평리")


def test_address_search_leaf_only_hides_units_without_soil_records():
    from backend.api.address import search_address

    addresses = [item["address"] for item in search_address("봉황면", leaf_only=True)["items"]]
    assert addresses and all(address.endswith("리") for address in addresses)
    assert not any(address.endswith("봉황면") for address in addresses)

    city = [item["address"] for item in search_address("효자동3가", leaf_only=True)["items"]]
    assert city == ["전북특별자치도 전주시 완산구 효자동3가"]
