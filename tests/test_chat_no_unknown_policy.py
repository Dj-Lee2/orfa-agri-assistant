"""티어별 답변 정책 계약 테스트 — 2026-07-24 오너 결정 A안.

- 표준(Luna) = 폐쇄형: 문헌·웹 자료만 근거, 자료에 없으면 추측 대신
  "찾을 수 없습니다" + '고급 답변' 유도 안내로 마무리 (막다른 거절 금지).
- 고급(Terra) = 3단 개방형: 1) ORFA 문헌(인용 유지) → 2) 웹 검색 보강 →
  3) 일반 지식 (문헌 근거 없음 라벨 강제).
- 안전 가드(농약 수치 등 단정 금지)와 약문헌 웹 폴백은 두 티어 공통.

프롬프트·검색 정책·라우트 세 층에서 검증한다.
"""

import json

import pytest
from fastapi.testclient import TestClient

from backend.chat.generator import SYSTEM_PROMPT, SYSTEM_PROMPT_OPEN
from backend.chat.search_policy import should_use_web_search
from backend.routers import chat as chat_router


# -- 1) 프롬프트 계약 --

def test_standard_prompt_is_closed_with_advanced_guidance():
    """표준은 자료 한정 + 없으면 '찾을 수 없습니다', 단 고급 답변 유도 안내가 강제된다."""
    assert "반드시 제공된 참고자료" in SYSTEM_PROMPT
    assert "찾을 수 없습니다" in SYSTEM_PROMPT
    # 막다른 거절 금지 — 다음 행동(고급 토글) 안내가 붙는다.
    assert "고급 답변을 켜시면 일반 지식까지 활용해 답변드립니다" in SYSTEM_PROMPT
    # 표준에는 일반 지식 폴백(3단)이 없다.
    assert "3단 우선순위" not in SYSTEM_PROMPT
    # 인용 규칙([1], [2])은 유지된다.
    assert "[1], [2] 형식으로 인용" in SYSTEM_PROMPT


def test_open_prompt_defines_three_tier_fallback():
    """고급은 문헌 → 웹 → 일반 지식 3단 구조 + 라벨 강제."""
    assert "3단 우선순위" in SYSTEM_PROMPT_OPEN
    assert "1순위: ORFA 문헌" in SYSTEM_PROMPT_OPEN
    assert "2순위: 웹 검색" in SYSTEM_PROMPT_OPEN
    assert "3순위: 일반 지식" in SYSTEM_PROMPT_OPEN
    # '모른다'로만 끝내는 마무리는 고급에서 금지된다.
    assert "라고만 답하고 끝내는 것은 금지" in SYSTEM_PROMPT_OPEN
    # 일반 지식 답변에는 오너 지정 라벨이 강제된다.
    assert "문헌 근거 없음 — 일반 지식 기반" in SYSTEM_PROMPT_OPEN
    # 인용 규칙([1], [2])은 유지된다.
    assert "[1], [2] 형식으로 인용" in SYSTEM_PROMPT_OPEN


@pytest.mark.parametrize("prompt", [SYSTEM_PROMPT, SYSTEM_PROMPT_OPEN], ids=["standard", "advanced"])
def test_safety_guard_for_critical_numbers_in_both_tiers(prompt):
    """농약 사용량·희석배수·법령 수치는 두 티어 모두 문헌 근거 없이 단정 금지 + 공식기관 안내."""
    assert "희석배수" in prompt
    assert "단정하지 마세요" in prompt
    assert "농약안전정보시스템" in prompt


def test_standard_and_advanced_prompts_are_split():
    """A안: 표준(폐쇄형)과 고급(3단 개방형) 프롬프트는 다시 분리됐다."""
    assert SYSTEM_PROMPT_OPEN is not SYSTEM_PROMPT
    assert SYSTEM_PROMPT_OPEN != SYSTEM_PROMPT


# -- 2) 검색 정책: 문헌이 약하면 개수와 무관하게 웹 폴백 (티어 공통) --

def test_weak_internal_similarity_triggers_web_search_even_with_many_chunks():
    weak_chunks = [
        {"similarity": 0.30 + i * 0.01, "content": f"관련성 낮은 청크 {i}"}
        for i in range(6)
    ]

    decision = should_use_web_search("포도 착색 불량 원인이 궁금해요", weak_chunks)

    assert decision.enabled is True
    assert decision.reason == "weak_internal_sources"


# -- 3) 라우트: 자료가 전혀 없어도 고정 문구로 조기 종료하지 않는다 --

def test_chat_route_no_longer_short_circuits_with_no_result_message():
    import inspect

    source = inspect.getsource(chat_router.chat)
    assert "관련 자료를 찾지 못했습니다" not in source


def test_chat_route_streams_llm_answer_when_no_sources(monkeypatch):
    """표준 티어 + 내부/웹 0건이어도 LLM 생성으로 진행돼야 한다.

    A안에서 표준의 무자료 답변은 하드코딩 문구가 아니라 LLM이 폐쇄형 프롬프트에 따라
    생성한 '찾을 수 없음 + 고급 답변 유도' 안내다.
    """
    from backend.main import app

    monkeypatch.setattr(chat_router, "require_session_user_id", lambda request: "user-1")
    monkeypatch.setattr(chat_router, "create_conversation", lambda title, user_id: {"id": "conv-1"})

    saved_messages: list[dict] = []

    def fake_add_message(conversation_id, role, content, sources=None):
        saved_messages.append({"role": role, "content": content})
        return {"id": f"msg-{len(saved_messages)}"}

    monkeypatch.setattr(chat_router, "add_message", fake_add_message)
    monkeypatch.setattr(
        chat_router,
        "record_answer_feedback",
        lambda **kwargs: {"id": "fb-1"},
    )
    monkeypatch.setattr(chat_router, "retrieve", lambda query, match_count: [])
    monkeypatch.setattr(chat_router, "search_web", lambda query: [])

    standard_answer = (
        "제공된 자료에서 해당 정보를 찾을 수 없습니다.\n\n"
        "입력창의 ✨ 고급 답변을 켜시면 일반 지식까지 활용해 답변드립니다."
    )
    generate_calls: list[dict] = []

    def fake_generate_stream(query, chunks, **kwargs):
        generate_calls.append({"query": query, "chunks": chunks, **kwargs})
        yield standard_answer

    monkeypatch.setattr(chat_router, "generate_stream", fake_generate_stream)

    client = TestClient(app)
    response = client.post("/api/chat", json={"query": "화성에서 감자를 키우려면?"})

    assert response.status_code == 200
    events = [
        json.loads(line[len("data: "):])
        for line in response.text.splitlines()
        if line.startswith("data: ") and line != "data: [DONE]"
    ]
    tokens = "".join(e["content"] for e in events if e.get("type") == "token")

    # 고정 무응답 문구 대신 LLM 생성 경로를 탔고, 표준은 폐쇄형(open_knowledge=False)이다.
    assert generate_calls and generate_calls[0]["chunks"] == []
    assert generate_calls[0]["open_knowledge"] is False
    assert "관련 자료를 찾지 못했습니다" not in tokens
    assert "고급 답변을 켜시면" in tokens
    # 모델 메타 이벤트도 여전히 방출된다 (티어 라우팅 검증용).
    model_events = [e for e in events if e.get("type") == "model"]
    assert model_events and model_events[0]["content"]


def test_chat_stream_error_midway_keeps_partial_answer_and_saves_same_text(monkeypatch):
    """실시간 스트리밍 중 오류: 화면에 나간 앞부분 + 오류 문구를 그대로 저장한다(새로고침해도 같은 글)."""
    from backend.main import app

    monkeypatch.setattr(chat_router, "require_session_user_id", lambda request: "user-1")
    monkeypatch.setattr(chat_router, "create_conversation", lambda title, user_id: {"id": "conv-1"})
    saved: list[str] = []

    def fake_add_message(conversation_id, role, content, sources=None):
        saved.append(content)
        return {"id": f"msg-{len(saved)}"}

    monkeypatch.setattr(chat_router, "add_message", fake_add_message)
    monkeypatch.setattr(chat_router, "record_answer_feedback", lambda **kwargs: {"id": "fb-1"})
    monkeypatch.setattr(chat_router, "retrieve", lambda query, match_count: [])
    monkeypatch.setattr(chat_router, "search_web", lambda query: [])

    def broken_stream(query, chunks, **kwargs):
        yield "앞부분 답변입니다."
        raise RuntimeError("upstream cut")

    monkeypatch.setattr(chat_router, "generate_stream", broken_stream)
    response = TestClient(app).post("/api/chat", json={"query": "토마토 잎이 말려요"})
    events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ") and line != "data: [DONE]"]
    shown = "".join(e["content"] for e in events if e.get("type") == "token")
    assert shown.startswith("앞부분 답변입니다.") and shown.endswith("답변 생성 중 오류가 발생했습니다. 다시 시도해주세요.")
    assert "\n\n답변 생성 중 오류" in shown
    assert saved[-1] == shown  # 화면 글 = 저장 글
