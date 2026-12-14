"""챗 function calling(사이드바 실시간 조회) 계약 테스트 — backend/chat/tools.py."""

import json
from types import SimpleNamespace

from backend.chat import tools
from backend.chat.generator import build_context
from backend.chat.tools import (
    DOCUMENT_SEARCH_TOOL,
    MAX_PLANNED_CALLS,
    TOOL_LABELS,
    TOOL_SPECS,
    PlannedToolCall,
    ToolCallOutcome,
    data_tool_calls,
    execute_planned_call,
    needs_document_context,
    plan_tool_calls,
    should_run_rag,
)
from backend.config import settings
from backend.routers.chat import _build_all_sources


# -- 스키마·레지스트리 정합 ------------------------------------------------------

def test_every_tool_spec_has_executor_and_label():
    spec_names = [spec["function"]["name"] for spec in TOOL_SPECS]
    assert len(spec_names) == len(set(spec_names))
    for name in spec_names:
        # 문헌 검색은 planner 전용 가상 도구 — 실행기 없이 라우터의 RAG 신호로 쓴다.
        if name == DOCUMENT_SEARCH_TOOL:
            assert name not in tools._EXECUTORS
        else:
            assert name in tools._EXECUTORS
        assert name in TOOL_LABELS


def test_tool_specs_are_valid_function_schemas():
    for spec in TOOL_SPECS:
        assert spec["type"] == "function"
        parameters = spec["function"]["parameters"]
        assert parameters["type"] == "object"
        for required in parameters.get("required", []):
            assert required in parameters["properties"]


def test_chat_tools_enabled_by_default():
    assert settings.chat_tools_enabled is True


# -- planner --------------------------------------------------------------------

def _fake_planner_client(tool_calls):
    message = SimpleNamespace(tool_calls=tool_calls)
    response = SimpleNamespace(choices=[SimpleNamespace(message=message)])
    return SimpleNamespace(
        chat=SimpleNamespace(completions=SimpleNamespace(create=lambda **kwargs: response))
    )


def _fake_tool_call(name: str, arguments: str):
    return SimpleNamespace(function=SimpleNamespace(name=name, arguments=arguments))


def test_plan_tool_calls_parses_and_labels(monkeypatch):
    monkeypatch.setattr(
        tools,
        "_client",
        _fake_planner_client([
            _fake_tool_call("get_weather_forecast", json.dumps({"location": "나주시 남평읍"})),
            _fake_tool_call("unknown_tool", "{}"),
            _fake_tool_call("get_soil_exam", "not-json"),
        ]),
    )
    planned = plan_tool_calls("남평읍 날씨 알려줘")
    assert [call.name for call in planned] == ["get_weather_forecast", "get_soil_exam"]
    assert planned[0].arguments == {"location": "나주시 남평읍"}
    assert "나주시 남평읍" in planned[0].label
    # 깨진 JSON 인자는 빈 dict로 살아남는다 (실행기가 값 부족을 안내).
    assert planned[1].arguments == {}


def test_plan_tool_calls_deduplicates_and_caps(monkeypatch):
    calls = [
        _fake_tool_call("get_weather_forecast", json.dumps({"location": "남평읍"})),
        _fake_tool_call("get_weather_forecast", json.dumps({"location": "남평읍"})),
    ] + [
        _fake_tool_call("search_pest", json.dumps({"keyword": f"병{i}"}))
        for i in range(MAX_PLANNED_CALLS + 2)
    ]
    monkeypatch.setattr(tools, "_client", _fake_planner_client(calls))
    planned = plan_tool_calls("질문")
    assert len(planned) == MAX_PLANNED_CALLS
    assert [call.name for call in planned].count("get_weather_forecast") == 1


def test_plan_tool_calls_document_search_is_cap_exempt(monkeypatch):
    calls = [
        _fake_tool_call("search_pest", json.dumps({"keyword": f"병{i}"}))
        for i in range(MAX_PLANNED_CALLS)
    ] + [_fake_tool_call(DOCUMENT_SEARCH_TOOL, "{}")]
    monkeypatch.setattr(tools, "_client", _fake_planner_client(calls))
    planned = plan_tool_calls("질문")
    # 실행 도구 상한과 무관하게 문헌 검색 신호는 살아남는다.
    assert DOCUMENT_SEARCH_TOOL in [call.name for call in planned]
    assert len(data_tool_calls(planned)) == MAX_PLANNED_CALLS


# -- RAG 게이트 (3안) -------------------------------------------------------------

def _data_call() -> PlannedToolCall:
    return PlannedToolCall("get_weather_forecast", {"location": "남평읍"}, "기상 예보 · 남평읍")


def _doc_call() -> PlannedToolCall:
    return PlannedToolCall(DOCUMENT_SEARCH_TOOL, {}, TOOL_LABELS[DOCUMENT_SEARCH_TOOL])


def test_needs_document_context_detects_interpretive_queries():
    assert needs_document_context("토양검정 보고 뭘 개선해야 해?") is True
    assert needs_document_context("pH 5.9면 벼 재배에 적정한가요?") is True
    assert needs_document_context("남평읍 지금 날씨 어때") is False
    assert needs_document_context("옥산리 토양검정 수치 알려줘") is False


def test_should_run_rag_skips_only_pure_realtime_queries():
    # 순수 실시간 조회(데이터 도구만 + 해석성 표현 없음) → 스킵
    skip, reason = should_run_rag([_data_call()], "남평읍 지금 날씨 알려줘")
    assert skip is False
    assert reason == "realtime_tools_only"

    # planner가 문헌을 함께 요청 → 실행
    run, reason = should_run_rag([_data_call(), _doc_call()], "남평읍 날씨")
    assert run is True
    assert reason == "planner_requested_documents"

    # 데이터 도구 없음(일반 지식 질문) → 기존처럼 실행
    run, reason = should_run_rag([], "우렁이 넣는 시기 알려줘")
    assert run is True
    assert reason == "no_data_tools_planned"

    # 해석성 표현 강제 가드 — planner가 문헌을 빠뜨려도 실행
    run, reason = should_run_rag([_data_call()], "토양검정 보고 개선 방법 알려줘")
    assert run is True
    assert reason == "interpretive_query_guard"


def test_should_run_rag_env_kill_switches(monkeypatch):
    monkeypatch.setattr(settings, "chat_rag_gate_enabled", False)
    run, reason = should_run_rag([_data_call()], "남평읍 지금 날씨")
    assert run is True and reason == "gate_disabled"

    monkeypatch.setattr(settings, "chat_rag_gate_enabled", True)
    monkeypatch.setattr(settings, "chat_tools_enabled", False)
    run, reason = should_run_rag([], "남평읍 지금 날씨")
    assert run is True and reason == "tools_disabled"


def test_plan_tool_calls_survives_llm_failure(monkeypatch):
    def _boom(**kwargs):
        raise RuntimeError("llm down")

    monkeypatch.setattr(
        tools,
        "_client",
        SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=_boom))),
    )
    assert plan_tool_calls("남평읍 날씨") == []


def test_plan_tool_calls_disabled_flag(monkeypatch):
    monkeypatch.setattr(settings, "chat_tools_enabled", False)
    monkeypatch.setattr(
        tools,
        "_client",
        _fake_planner_client([_fake_tool_call("get_weather_forecast", "{}")]),
    )
    assert plan_tool_calls("남평읍 날씨") == []


# -- 실행기 ----------------------------------------------------------------------

def _call(name: str, **arguments) -> PlannedToolCall:
    return PlannedToolCall(name=name, arguments=arguments, label=TOOL_LABELS[name])


def test_execute_weather_forecast_success(monkeypatch):
    monkeypatch.setattr(
        tools, "search_grid",
        lambda query, limit: [{"sido": "전라남도", "sigungu": "나주시", "dong": "남평읍", "ri": "", "label": "전남 나주시 남평읍"}],
    )
    monkeypatch.setattr(
        tools, "lookup_grid",
        lambda sido, sigungu, dong, ri: {"nx": 58, "ny": 71, "label": "전남 나주시 남평읍", "grid_level": "dong"},
    )
    monkeypatch.setattr(
        tools, "get_weather_all",
        lambda nx, ny, **kwargs: {
            "status": "ok",
            "label": "전남 나주시 남평읍",
            "now": {"status": "ok", "data": {"T1H": "27.3", "REH": "78", "PTY": "없음", "WSD": "2.1"}},
            "hourly": {"items": [{"time": "1500", "temp": "28", "sky": "구름많음"}]},
            "daily": {"days": [{"date": "20260812", "tmn": "23", "tmx": "31", "pop_max": 60, "pcp_total": 5.0, "wsd_max": 4.2}]},
        },
    )
    execution = execute_planned_call(_call("get_weather_forecast", location="남평읍"))
    outcome = execution.outcome
    assert outcome.ok is True
    assert "남평읍" in outcome.label
    assert "기온 27.3℃" in outcome.summary
    assert "최저 23℃ / 최고 31℃" in outcome.summary
    assert outcome.url == "/weather"
    assert outcome.as_source(3)["kind"] == "data"
    assert outcome.as_source(3)["index"] == 3


def test_execute_weather_forecast_unknown_location(monkeypatch):
    monkeypatch.setattr(tools, "search_grid", lambda query, limit: [])
    execution = execute_planned_call(_call("get_weather_forecast", location="아무데나읍"))
    assert execution.outcome.ok is False
    assert "읍·면·동" in execution.outcome.summary


def test_region_resolvers_do_not_choose_first_child_for_city_only_query():
    soil_match, soil_candidates = tools._resolve_stdg_code("나주시")
    weather_match, weather_candidates = tools._resolve_weather_location("나주시")

    assert soil_match is None
    assert len(soil_candidates) > 1
    assert weather_match is None
    assert len(weather_candidates) > 1


def test_region_resolvers_accept_exact_town_or_village_query():
    soil_town, _ = tools._resolve_stdg_code("나주시 봉황면")
    weather_town, _ = tools._resolve_weather_location("나주시 봉황면")
    soil_village, _ = tools._resolve_stdg_code("나주시 봉황면 옥산리")

    assert str((soil_town or {}).get("address") or "").endswith("나주시 봉황면")
    assert str((weather_town or {}).get("label") or "").endswith("나주시 봉황면")
    assert str((soil_village or {}).get("address") or "").endswith("나주시 봉황면 옥산리")


def test_execute_weather_forecast_ambiguous_region_asks_back(monkeypatch):
    # 전국 동명 지역(예: 옥산리)은 첫 후보를 찍지 않고 되묻는다 — 라이브 실측
    # ('옥산리' 단독 질문이 용인 옥산리로 해석된 사례) 재발 방지.
    monkeypatch.setattr(
        tools, "search_grid",
        lambda query, limit: [
            {"sido": "전남광주통합특별시", "sigungu": "나주시", "dong": "봉황면", "ri": "옥산리", "label": "나주시 봉황면 옥산리"},
            {"sido": "경기도", "sigungu": "용인시 처인구", "dong": "백암면", "ri": "옥산리", "label": "용인시 처인구 백암면 옥산리"},
        ],
    )
    outcome = execute_planned_call(_call("get_weather_forecast", location="옥산리")).outcome
    assert outcome.ok is False
    assert "여러 지역" in outcome.summary
    assert "나주시 봉황면 옥산리" in outcome.summary

    # 질문에 시군구가 포함돼 있으면 그대로 진행한다 (모호성 없음 판정).
    monkeypatch.setattr(
        tools, "lookup_grid",
        lambda sido, sigungu, dong, ri: {"nx": 58, "ny": 71, "label": "나주시 봉황면 옥산리", "grid_level": "dong"},
    )
    monkeypatch.setattr(
        tools, "get_weather_all",
        lambda nx, ny, **kwargs: {
            "status": "ok", "label": "나주시 봉황면 옥산리",
            "now": {"status": "ok", "data": {"T1H": "30.0"}},
            "hourly": {"items": []}, "daily": {"days": []},
        },
    )
    outcome = execute_planned_call(_call("get_weather_forecast", location="나주시 옥산리")).outcome
    assert outcome.ok is True


def test_execute_soil_exam_ambiguous_region_asks_back(monkeypatch):
    monkeypatch.setattr(
        tools, "search_address",
        lambda keyword: {"items": [
            {"code": "4111334029", "address": "경기도 용인시 처인구 백암면 옥산리"},
            {"code": "4617025325", "address": "전라남도 나주시 봉황면 옥산리"},
        ]},
    )
    outcome = execute_planned_call(_call("get_soil_exam", address="옥산리")).outcome
    assert outcome.ok is False
    assert "여러 지역" in outcome.summary
    assert "나주시 봉황면 옥산리" in outcome.summary


def test_resolve_stdg_code_token_fallback_disambiguates(monkeypatch):
    # '나주시 옥산리'는 공식 명칭('…나주시 봉황면 옥산리')의 연속 부분열이 아니라
    # 직접 검색이 빈다 — 마지막 토큰 검색 + 나머지 토큰 AND 폴백으로 해소.
    def fake_search_address(keyword):
        if keyword == "옥산리":
            return {"items": [
                {"code": "4111334029", "address": "경기도 용인시 처인구 백암면 옥산리"},
                {"code": "4617025325", "address": "전라남도 나주시 봉황면 옥산리"},
            ]}
        return {"items": []}

    monkeypatch.setattr(tools, "search_address", fake_search_address)
    entry, candidates = tools._resolve_stdg_code("나주시 옥산리")
    assert entry is not None
    assert entry["address"] == "전라남도 나주시 봉황면 옥산리"


def test_resolve_stdg_code_matches_concatenated_sigungu(monkeypatch):
    # "전주시완산구"처럼 시·구를 붙여 써도 표준 주소와 공백 무시 비교로 매칭돼야 한다
    # (2026-08-13 실사용 제보: "전주시완산구 대성동"이 지역 미발견으로 실패)
    def fake_search_address(keyword):
        if keyword == "대성동":
            return {"items": [
                {"code": "5211114300", "address": "전북특별자치도 전주시 완산구 대성동"},
                {"code": "4825010500", "address": "경상남도 김해시 대성동"},
            ]}
        return {"items": []}

    monkeypatch.setattr(tools, "search_address", fake_search_address)
    entry, _candidates = tools._resolve_stdg_code("전북특별자치도 전주시완산구 대성동")
    assert entry is not None
    assert entry["code"] == "5211114300"


def test_execute_soil_exam_aggregates_and_jibun_filter(monkeypatch):
    monkeypatch.setattr(
        tools, "search_address",
        lambda keyword: {"items": [
            {"code": "4617025321", "address": "전라남도 나주시 봉황면 옥산리"},
        ]},
    )
    items = [
        {"address": "옥산리 123-4", "year": "2024", "exam_type": "논", "pnu_code": "1" * 19,
         "acid": "5.8", "om": "24", "vldpha": "85", "k": "0.42", "ca": "5.1", "mg": "1.4", "elcd": "0.7", "vldsia": "120"},
        {"address": "옥산리 200", "year": "2022", "exam_type": "논", "pnu_code": "2" * 19,
         "acid": "6.2", "om": "30", "vldpha": "95", "k": "0.5", "ca": "5.0", "mg": "1.2", "elcd": "0.5", "vldsia": ""},
    ]
    monkeypatch.setattr(
        tools, "get_all_soil_by_region",
        lambda code: {"status": "ok", "total": 2, "items": items},
    )

    aggregate = execute_planned_call(_call("get_soil_exam", address="나주시 봉황면 옥산리")).outcome
    assert aggregate.ok is True
    assert "필지 2건" in aggregate.summary
    assert "pH 평균 6.0" in aggregate.summary

    parcel = execute_planned_call(_call("get_soil_exam", address="봉황면 옥산리", jibun="123-4")).outcome
    assert parcel.ok is True
    assert "옥산리 123-4" in parcel.summary
    assert "유효규산 120" in parcel.summary

    missing = execute_planned_call(_call("get_soil_exam", address="봉황면 옥산리", jibun="999")).outcome
    assert missing.ok is False
    assert "등록 필지 예시" in missing.summary


def test_execute_fertilizer_prescription_chain(monkeypatch):
    captured = {}
    monkeypatch.setattr(
        tools, "search_address",
        lambda keyword: {"items": [{"code": "4617025321", "address": "전라남도 나주시 봉황면 옥산리"}]},
    )
    monkeypatch.setattr(
        tools, "get_all_soil_by_region",
        lambda code: {"status": "ok", "items": [
            {"address": "옥산리 123-4", "pnu_code": "4617025321" + "1" + "0123" + "0004"},
        ]},
    )
    monkeypatch.setattr(
        tools, "get_fertilizer_crop_list",
        lambda keyword: {"items": [{"code": "00000", "name": "벼"}]},
    )
    def fake_prescription(**kwargs):
        captured.update(kwargs)
        return {
            "status": "ok",
            "item": {
                "crop_name": "벼", "address": "전라남도 나주시 봉황면 옥산리 123-4",
                "pre_n": "4.5", "pre_p": "3.2", "pre_k": "2.1",
                "post_n": "3.0", "post_p": "0", "post_k": "1.0",
                "compost_cattl": "1200", "compost_pig": "800", "compost_chick": "600", "compost_mix": "1000",
            },
        }
    monkeypatch.setattr(tools, "fetch_fertilizer_prescription", fake_prescription)
    outcome = execute_planned_call(
        _call(
            "get_fertilizer_prescription",
            address="봉황면 옥산리",
            jibun="123-4",
            crop_name="벼",
            rice_quality_code="1",
        )
    ).outcome
    assert outcome.ok is True
    assert "질소(N) 4.5" in outcome.summary
    assert "kg/10a" in outcome.summary
    assert outcome.url == "/fertilizer"
    assert captured["rice_qlt_code"] == "1"


def test_execute_fertilizer_prescription_requires_args():
    outcome = execute_planned_call(_call("get_fertilizer_prescription", address="봉황면")).outcome
    assert outcome.ok is False
    assert "지번" in outcome.summary


def test_execute_agri_price_filters_by_item(monkeypatch):
    monkeypatch.setattr(
        tools, "get_daily_price",
        lambda category: {
            "status": "ok",
            "latest_date": "2026-08-12",
            "freshness_status": "delayed",
            "freshness_message": "일부 품목 조사일이 다릅니다.",
            "items": [
                {"name": "쌀", "kind": "20kg(1kg)", "rank": "상품", "unit": "1kg", "price_latest": "3,024", "latest_date": "2026-08-12"},
                {"name": "배추", "kind": "1포기", "rank": "상품", "price_today": "4,500"},
            ],
        },
    )
    outcome = execute_planned_call(_call("get_agri_price", item_name="쌀")).outcome
    assert outcome.ok is True
    assert "쌀" in outcome.summary
    assert "배추" not in outcome.summary
    assert "기준 2026-08-12" in outcome.summary
    assert "최근가 3,024원" in outcome.summary
    assert "조사일 2026-08-12" in outcome.summary
    assert "일부 품목 조사일" in outcome.summary


def test_execute_planned_call_never_raises(monkeypatch):
    def _boom(call):
        raise RuntimeError("executor down")

    monkeypatch.setitem(tools._EXECUTORS, "get_weather_forecast", _boom)
    outcome = execute_planned_call(_call("get_weather_forecast", location="남평읍")).outcome
    assert outcome.ok is False
    assert "오류" in outcome.summary


# -- 컨텍스트·출처 번호 정합 -------------------------------------------------------

def _chunk() -> dict:
    return {
        "content": "유기 벼 재배 지침", "filename": "manual.pdf",
        "page_start": 3, "page_end": 3, "document_id": None,
    }


def _web_source(index_label: str = "web"):
    return SimpleNamespace(
        as_source=lambda index: {"index": index, "kind": "web", "label": index_label,
                                 "filename": index_label, "page_start": 0, "page_end": 0},
        as_context=lambda index: f"--- 웹 검색 [{index}] ---\n{index_label}",
    )


def _tool_outcome(ok: bool = True) -> ToolCallOutcome:
    return ToolCallOutcome(
        tool="get_weather_forecast",
        label="기상 단기예보 · 남평읍",
        ok=ok,
        summary="기온 27℃" if ok else "지역을 찾지 못했습니다.",
        url="/weather",
        checked_at="2026-08-12 12:00 KST",
    )


def test_build_context_orders_chunks_tools_web():
    context = build_context(
        [_chunk()],
        web_sources=[_web_source()],
        web_search_used=True,
        tool_sources=[_tool_outcome()],
    )
    assert "ORFA 내부 자료 [1]" in context
    assert "실시간 조회 [2] 기상 단기예보 · 남평읍" in context
    assert "웹 검색 [3]" in context
    assert "지원사업" not in context


def test_build_context_failed_tool_becomes_note_not_source():
    context = build_context([_chunk()], tool_sources=[_tool_outcome(ok=False)])
    assert "실시간 조회 실패 메모" in context
    assert "실시간 조회 [2]" not in context
    assert "지역을 찾지 못했습니다" in context


def test_build_all_sources_assigns_continuous_indexes():
    sources = _build_all_sources(
        [_chunk()],
        [_web_source()],
        tool_outcomes=[_tool_outcome(), _tool_outcome(ok=False)],
    )
    assert [source["index"] for source in sources] == [1, 2, 3]
    assert sources[1]["kind"] == "data"
    assert sources[1]["publisher"] == "ORFA 실시간 조회"
    # 실패한 도구 결과는 출처 목록에 오르지 않는다.
    assert all(source.get("label") != "기상 단기예보 · 남평읍" or source["kind"] == "data" for source in sources)


def test_support_programs_tool_reads_jiwonmoa_feed():
    # 지원사업 원자료는 지원모아가 수집한다(2026-10-03 이관). 챗은 지원모아 농업 묶음만 읽는다(2026-10-06).
    names = {spec["function"]["name"] for spec in tools.TOOL_SPECS}
    assert "search_support_programs" in names
    assert tools._EXECUTORS["search_support_programs"] is tools._exec_support_programs
    import inspect
    source = inspect.getsource(tools._exec_support_programs)
    assert "jiwonmoa" in source and "benefits" not in source


def test_weather_warnings_accept_county_only_location(monkeypatch):
    """'가평군'처럼 시군구만 말해도 특보는 그 시군구로 조회한다 — 라이브에서 '여러 지역' 실패(2026-11)."""
    county = [
        {"sido": "경기도", "sigungu": "가평군", "dong": "가평읍", "ri": "", "label": "경기도 가평군 가평읍"},
        {"sido": "경기도", "sigungu": "가평군", "dong": "설악면", "ri": "", "label": "경기도 가평군 설악면"},
    ]
    seen: dict = {}
    monkeypatch.setattr(tools, "search_grid", lambda query, limit: county)

    def fake_warnings(sido="", sigungu=""):
        seen["region"] = (sido, sigungu)
        return {"status": "ok", "announced_at": "2026-11-08 16:00", "warnings": [], "region": {}}

    monkeypatch.setattr(tools, "get_weather_warnings", fake_warnings)
    outcome = execute_planned_call(_call("get_weather_warnings", location="가평군")).outcome
    assert outcome.ok is True
    assert seen["region"][1] == "가평군"
    assert "경기도 가평군" in outcome.summary


def test_weather_warnings_still_ask_back_for_same_named_counties(monkeypatch):
    both = [
        {"sido": "경상남도", "sigungu": "고성군", "dong": "고성읍", "ri": "", "label": "경상남도 고성군 고성읍"},
        {"sido": "강원특별자치도", "sigungu": "고성군", "dong": "간성읍", "ri": "", "label": "강원특별자치도 고성군 간성읍"},
    ]
    monkeypatch.setattr(tools, "search_grid", lambda query, limit: both)
    outcome = execute_planned_call(_call("get_weather_warnings", location="고성군")).outcome
    assert outcome.ok is False
    assert "여러 지역" in outcome.summary


def test_weather_slots_cover_tomorrow_morning():
    """'내일 오전 방제' 질문에 답할 수 있게 3시간 간격 칸(내일 06·09시 …)을 넣는다."""
    daily = {"days": [
        {"date": "20261108", "slots": [{"time": "1500", "temp": "8"}, {"time": "1800", "temp": "6", "pty": "비", "pop": "60", "pcp_label": "1mm 미만"}]},
        {"date": "20261109", "slots": [
            {"time": "0600", "temp": "4", "sky": "흐림", "pty": "없음", "pop": "30", "wsd": "0.2", "reh": "95"},
            {"time": "0700", "temp": "4"},
            {"time": "0900", "temp": "6", "sky": "구름많음", "pty": "없음", "pop": "20", "wsd": "0.7"},
        ]},
    ]}
    lines = tools._format_weather_slots(daily, "202611081700")
    assert lines[0].startswith("- 11/08: 18시 6℃ 비 강수확률 60% 비 1mm 미만")
    assert "15시" not in lines[0]
    assert lines[1].startswith("- 11/09: 06시 4℃ 흐림 강수확률 30% 바람 0.2m/s 습도 95% / 09시")
    assert "07시" not in lines[1]
