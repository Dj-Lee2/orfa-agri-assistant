from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from backend.config import DEFAULT_LLM_MODEL, EXPECTED_EMBEDDING_DIMENSIONS, Settings


ROOT = Path(__file__).resolve().parents[1]


def _settings_kwargs(**overrides: Any) -> dict[str, Any]:
    values = {
        "openai_api_key": "test-openai-key",
    }
    values.update(overrides)
    return values


@pytest.mark.parametrize("model", ["", "   ", "YOUR_MODEL", "CHANGE_ME"])
def test_llm_model_blank_or_placeholder_falls_back(model):
    settings = Settings(**_settings_kwargs(llm_model=model))
    assert settings.llm_model == DEFAULT_LLM_MODEL


def test_llm_model_preserves_explicit_value():
    settings = Settings(**_settings_kwargs(llm_model="gpt-4.1-mini"))
    assert settings.llm_model == "gpt-4.1-mini"


def test_embedding_dimensions_match_postgres_vector_column():
    settings = Settings(**_settings_kwargs(embedding_dimensions=EXPECTED_EMBEDDING_DIMENSIONS))
    assert settings.embedding_dimensions == EXPECTED_EMBEDDING_DIMENSIONS

    with pytest.raises(ValidationError):
        Settings(**_settings_kwargs(embedding_dimensions=1536))


def test_chat_token_budget_config_validates_positive_values():
    settings = Settings(**_settings_kwargs(chat_context_max_tokens=4096, chat_history_max_tokens=512))
    assert settings.chat_context_max_tokens == 4096
    assert settings.chat_history_max_tokens == 512

    with pytest.raises(ValidationError):
        Settings(**_settings_kwargs(chat_context_max_tokens=0))


def test_scienceon_config_validates_positive_limits():
    settings = Settings(
        **_settings_kwargs(
            rate_limit_trusted_proxy_hosts="127.0.0.1,172.18.0.1",
            rate_limit_session_per_minute=30,
            rate_limit_scienceon_per_minute=20,
            rate_limit_scienceon_global_per_minute=20,
            scienceon_redis_url="redis://redis:6379/0",
            scienceon_timeout_seconds=8,
            scienceon_max_retries=2,
        )
    )

    assert settings.rate_limit_trusted_proxy_hosts == "127.0.0.1,172.18.0.1"
    assert settings.rate_limit_session_per_minute == 30
    assert settings.rate_limit_scienceon_per_minute == 20
    assert settings.rate_limit_scienceon_global_per_minute == 20
    assert settings.scienceon_redis_url == "redis://redis:6379/0"
    assert settings.scienceon_timeout_seconds == 8
    assert settings.scienceon_max_retries == 2

    for override in (
        {"rate_limit_session_per_minute": 0},
        {"rate_limit_scienceon_per_minute": 0},
        {"rate_limit_scienceon_global_per_minute": 0},
        {"scienceon_timeout_seconds": 0},
        {"scienceon_max_retries": 0},
    ):
        with pytest.raises(ValidationError):
            Settings(**_settings_kwargs(**override))


def test_openai_cost_and_output_budgets_validate_positive_values():
    settings = Settings(
        **_settings_kwargs(
            openai_planner_max_output_tokens=512,
            openai_rerank_max_output_tokens=768,
            openai_answer_max_output_tokens=2048,
            rate_limit_openai_tokens_per_day=100_000,
            rate_limit_openai_speech_chars_per_day=10_000,
            rate_limit_openai_transcription_bytes_per_day=1_000_000,
        )
    )
    assert settings.openai_answer_max_output_tokens == 2048
    assert settings.rate_limit_openai_tokens_per_day == 100_000

    for field in (
        "openai_planner_max_output_tokens",
        "openai_rerank_max_output_tokens",
        "openai_answer_max_output_tokens",
        "rate_limit_openai_tokens_per_day",
        "rate_limit_openai_speech_chars_per_day",
        "rate_limit_openai_transcription_bytes_per_day",
    ):
        with pytest.raises(ValidationError):
            Settings(**_settings_kwargs(**{field: 0}))


def test_rag_table_version_only_allows_v3():
    settings = Settings(**_settings_kwargs(rag_table_version="v3"))
    assert settings.rag_table_version == "v3"

    for retired in ("v1", "v2"):
        with pytest.raises(ValidationError):
            Settings(**_settings_kwargs(rag_table_version=retired))
