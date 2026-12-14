"""RAG 게이트(3안) 라우트 계약 — 순수 실시간 조회는 문헌·웹 검색을 건너뛴다."""

import json
import time

from fastapi.testclient import TestClient

from backend.chat.tools import (
    DOCUMENT_SEARCH_TOOL,
    TOOL_LABELS,
    PlannedToolCall,
    ToolCallOutcome,
    ToolExecution,
)
from backend.routers import chat as chat_router


def _weather_call() -> PlannedToolCall:
    return PlannedToolCall("get_weather_forecast", {"location": "남평읍"}, "기상 예보 · 남평읍")


def _doc_call() -> PlannedToolCall:
    return PlannedToolCall(DOCUMENT_SEARCH_TOOL, {}, TOOL_LABELS[DOCUMENT_SEARCH_TOOL])


def _weather_execution(call: PlannedToolCall) -> ToolExecution:
    return ToolExecution(
        call=call,
        outcome=ToolCallOutcome(
            tool=call.name,
            label="기상 단기예보 · 전남 나주시 남평읍",
            ok=True,
            summary="기온 30℃",
            url="/weather",
            checked_at="2026-08-12 14:00 KST",
        ),
    )


def _run_chat(monkeypatch, *, query: str, planned: list[PlannedToolCall], execute=_weather_execution):
    """실제 /api/chat 라우트를 모의 의존성으로 실행하고 (events, spy) 반환."""
    from backend.main import app

    spy: dict = {"retrieve": 0, "search_web": 0, "search_queries": []}

    monkeypatch.setattr(chat_router, "require_session_user_id", lambda request: "user-1")
    monkeypatch.setattr(chat_router, "create_conversation", lambda title, user_id: {"id": "conv-1"})
    monkeypatch.setattr(
        chat_router, "add_message",
        lambda conversation_id, role, content, sources=None: {"id": f"msg-{role}"},
    )
    monkeypatch.setattr(chat_router, "record_answer_feedback", lambda **kwargs: {"id": "fb-1"})
    monkeypatch.setattr(chat_router, "plan_tool_calls", lambda query, history: planned)
    monkeypatch.setattr(chat_router, "execute_planned_call", execute)

    def fake_retrieve(query, match_count):
        spy["retrieve"] += 1
        return []

    def fake_retrieve_candidates(query, match_count=30, search_query=None):
        spy["retrieve"] += 1
        spy["search_queries"].append(search_query)
        return []

    def fake_search_web(query):
        spy["search_web"] += 1
        return []

    monkeypatch.setattr(chat_router, "retrieve", fake_retrieve)
    monkeypatch.setattr(chat_router, "retrieve_candidates", fake_retrieve_candidates)
    monkeypatch.setattr(chat_router, "search_web", fake_search_web)

    def fake_generate_stream(query, chunks, **kwargs):
        yield "실시간 자료 기준 답변입니다 [1]."

    monkeypatch.setattr(chat_router, "generate_stream", fake_generate_stream)

    client = TestClient(app)
    response = client.post("/api/chat", json={"query": query})
    assert response.status_code == 200
    events = [
        json.loads(line[len("data: "):])
        for line in response.text.splitlines()
        if line.startswith("data: ") and line != "data: [DONE]"
    ]
    return events, spy


def test_pure_realtime_query_skips_rag_and_web(monkeypatch):
    events, spy = _run_chat(monkeypatch, query="남평읍 지금 날씨 알려줘", planned=[_weather_call()])

    assert spy["retrieve"] == 0
    assert spy["search_web"] == 0

    tool_events = [e for e in events if e.get("type") == "tool_status"]
    assert any(e["tool"] == "get_weather_forecast" and e["status"] == "running" for e in tool_events)
    # 끝 알림은 '조회 중'과 같은 이름으로 — 결과 이름으로 보내면 진행 줄이 '조회 중'으로 남는다.
    weather_events = [e for e in tool_events if e["tool"] == "get_weather_forecast"]
    assert [e["status"] for e in weather_events] == ["running", "done"]
    assert len({e["label"] for e in weather_events}) == 1
    # 문헌 검색 칩은 뜨지 않는다.
    assert all(e["tool"] != DOCUMENT_SEARCH_TOOL for e in tool_events)

    sources_event = next(e for e in events if e.get("type") == "sources")
    assert [s["kind"] for s in sources_event["items"]] == ["data"]
    assert sources_event["web_search"]["attempted"] is False
    assert sources_event["web_search"]["reason"] == "realtime_tools_only"


def test_planner_document_request_runs_rag_with_chip(monkeypatch):
    events, spy = _run_chat(
        monkeypatch,
        query="남평읍 날씨 보고 이번 주 방제 어떻게 할까",
        planned=[_weather_call(), _doc_call()],
    )

    assert spy["retrieve"] == 1
    doc_events = [e for e in events if e.get("type") == "tool_status" and e["tool"] == DOCUMENT_SEARCH_TOOL]
    assert [e["status"] for e in doc_events] == ["running", "done"]


def test_planner_search_query_drives_document_search(monkeypatch):
    """후속 질문은 planner가 대화 맥락을 채운 search_query로 문헌을 찾는다(2026-10-05)."""
    doc_call = PlannedToolCall(
        DOCUMENT_SEARCH_TOOL, {"search_query": "고추 탄저병 친환경 방제 살포 시기"}, TOOL_LABELS[DOCUMENT_SEARCH_TOOL],
    )
    _events, spy = _run_chat(monkeypatch, query="그럼 언제 뿌려요?", planned=[doc_call])

    assert spy["search_queries"] == ["고추 탄저병 친환경 방제 살포 시기"]


def test_missing_search_query_uses_original_question(monkeypatch):
    _events, spy = _run_chat(monkeypatch, query="우렁이 넣는 시기 알려줘", planned=[])

    assert spy["search_queries"] == ["우렁이 넣는 시기 알려줘"]


def test_legacy_retrieval_mode_is_env_rollback(monkeypatch):
    monkeypatch.setattr(chat_router.settings, "chat_rag_retrieval", "legacy")
    _events, spy = _run_chat(monkeypatch, query="우렁이 넣는 시기 알려줘", planned=[])

    assert spy["retrieve"] == 1
    assert spy["search_queries"] == []  # RRF 경로를 타지 않았다


def test_no_planned_tools_falls_back_to_rag(monkeypatch):
    events, spy = _run_chat(monkeypatch, query="우렁이 넣는 시기 알려줘", planned=[])

    assert spy["retrieve"] == 1
    # 기존 UX 유지 — 문헌만 도는 일반 질문에는 칩이 없다.
    assert all(e.get("tool") != DOCUMENT_SEARCH_TOOL for e in events if e.get("type") == "tool_status")


def test_interpretive_guard_forces_rag_even_with_data_tools(monkeypatch):
    events, spy = _run_chat(
        monkeypatch,
        query="옥산리 토양검정 보고 개선 방법 알려줘",
        planned=[_weather_call()],  # planner가 문헌을 빠뜨린 상황
    )

    assert spy["retrieve"] == 1
    doc_events = [e for e in events if e.get("type") == "tool_status" and e["tool"] == DOCUMENT_SEARCH_TOOL]
    assert [e["status"] for e in doc_events] == ["running", "done"]


def test_slow_realtime_tool_is_bounded_and_reported_as_error(monkeypatch):
    def slow_execution(call):
        time.sleep(0.05)
        return _weather_execution(call)

    monkeypatch.setattr(chat_router, "CHAT_ENRICHMENT_TIMEOUT_SECONDS", 0.01)
    events, _ = _run_chat(
        monkeypatch,
        query="남평읍 지금 날씨 알려줘",
        planned=[_weather_call()],
        execute=slow_execution,
    )

    tool_events = [
        event for event in events
        if event.get("type") == "tool_status" and event.get("tool") == "get_weather_forecast"
    ]
    assert [event["status"] for event in tool_events] == ["running", "error"]


def test_chat_blocking_work_isolated_in_fixed_size_executors():
    assert chat_router._CHAT_ENRICHMENT_EXECUTOR._max_workers == chat_router.CHAT_BLOCKING_WORKERS
    assert chat_router._CHAT_STREAM_EXECUTOR._max_workers == chat_router.CHAT_BLOCKING_WORKERS


def test_rrf_mode_mixes_reranked_domestic_notes_into_top_k(monkeypatch):
    from backend.main import app

    candidates = [
        {"id": f"pdf-{i}", "filename": f"manual-{i}.pdf", "source_group": "korea", "content": f"매뉴얼 {i}"}
        for i in range(12)
    ] + [
        {"id": "note-1", "filename": "고추 탄저병 노트.md", "source_group": "korea", "content": "현장 노트"},
    ]
    seen_chunks: list[dict] = []

    monkeypatch.setattr(chat_router, "require_session_user_id", lambda request: "user-1")
    monkeypatch.setattr(chat_router, "create_conversation", lambda title, user_id: {"id": "conv-1"})
    monkeypatch.setattr(
        chat_router, "add_message",
        lambda conversation_id, role, content, sources=None: {"id": f"msg-{role}"},
    )
    monkeypatch.setattr(chat_router, "record_answer_feedback", lambda **kwargs: {"id": "fb-1"})
    monkeypatch.setattr(chat_router, "plan_tool_calls", lambda query, history: [_doc_call()])
    monkeypatch.setattr(chat_router, "retrieve_candidates", lambda *a, **k: candidates)
    monkeypatch.setattr(
        chat_router,
        "rerank_candidates",
        lambda query, chunks, top_k=10: [
            {**chunk, "rerank_score": float(20 - idx)} for idx, chunk in enumerate(chunks[:top_k])
        ],
    )
    monkeypatch.setattr(chat_router, "search_web", lambda query: [])

    def fake_generate_stream(query, chunks, **kwargs):
        seen_chunks.extend(chunks)
        yield "답변 [1]"

    monkeypatch.setattr(chat_router, "generate_stream", fake_generate_stream)

    client = TestClient(app)
    response = client.post("/api/chat", json={"query": "고추 탄저병 방제"})
    assert response.status_code == 200
    assert len(seen_chunks) == chat_router.CHAT_CONTEXT_TOP_K
    assert any(chunk["id"] == "note-1" for chunk in seen_chunks)
