"""컴포저 '고급 답변' 티어 계약 테스트."""
import pytest
from pydantic import ValidationError

from backend.routers.chat import CHAT_QUERY_MAX_CHARS, ChatRequest
from backend.config import settings


def test_model_tier_defaults_to_standard():
    assert ChatRequest(query="q").model_tier == "standard"


def test_model_tier_accepts_advanced():
    assert ChatRequest(query="q", model_tier="advanced").model_tier == "advanced"


def test_model_tier_rejects_arbitrary_model_names():
    with pytest.raises(ValidationError):
        ChatRequest(query="q", model_tier="gpt-4o")


def test_chat_query_has_bounded_non_empty_contract():
    assert len(ChatRequest(query="가" * CHAT_QUERY_MAX_CHARS).query) == CHAT_QUERY_MAX_CHARS
    with pytest.raises(ValidationError):
        ChatRequest(query="")
    with pytest.raises(ValidationError):
        ChatRequest(query="가" * (CHAT_QUERY_MAX_CHARS + 1))


def test_tier_models_are_split():
    # 2026-07-24 오너 결정 A안: 표준=luna(빠름·폐쇄형) / 고급=terra(깊음·개방형)로 재분리.
    from backend.config import DEFAULT_LLM_MODEL, DEFAULT_LLM_MODEL_ADVANCED

    assert DEFAULT_LLM_MODEL == "gpt-6-luna"
    assert DEFAULT_LLM_MODEL_ADVANCED == "gpt-6-sol"
    assert settings.llm_model != settings.llm_model_advanced


def test_build_messages_standard_uses_closed_prompt():
    # A안: 표준은 폐쇄형(문헌·웹 한정) 프롬프트를 쓴다.
    from backend.chat.generator import SYSTEM_PROMPT, build_messages

    msgs = build_messages("고추 진딧물 방제", [])
    assert msgs[0]["content"] == SYSTEM_PROMPT
    assert "반드시 제공된 참고자료" in SYSTEM_PROMPT


def test_build_messages_advanced_uses_open_knowledge_prompt():
    from backend.chat.generator import SYSTEM_PROMPT_OPEN, build_messages

    msgs = build_messages("고추 진딧물 방제", [], open_knowledge=True)
    assert msgs[0]["content"] == SYSTEM_PROMPT_OPEN
    assert "일반 지식" in SYSTEM_PROMPT_OPEN
    assert "농업기술센터" in SYSTEM_PROMPT_OPEN
