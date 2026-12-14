from __future__ import annotations

import logging
from types import SimpleNamespace

import pytest

from backend import openai_observability as observability
from backend.config import settings
from backend.openai_observability import (
    OpenAIMetricsUnavailable,
    OpenAIProviderBudgetExceeded,
    consume_openai_provider_budget,
    local_openai_metrics,
    openai_backend_status,
    record_openai_usage,
    reset_openai_observability_for_tests,
    require_openai_provider_budget,
    shared_openai_metrics,
)


@pytest.fixture(autouse=True)
def _isolated(monkeypatch):
    monkeypatch.setattr(settings, "provider_redis_url", "")
    monkeypatch.setattr(settings, "scienceon_redis_url", "")
    monkeypatch.setattr(settings, "openai_max_retries", 0)
    reset_openai_observability_for_tests()
    yield
    reset_openai_observability_for_tests()


def test_records_usage_and_request_id_without_content(caplog):
    response = SimpleNamespace(
        _request_id="req_abc-123",
        model="gpt-test",
        usage=SimpleNamespace(prompt_tokens=120, completion_tokens=30, total_tokens=150),
    )

    with caplog.at_level(logging.INFO):
        telemetry = record_openai_usage("answer", response, input_units=7)

    assert telemetry == {
        "operation": "answer",
        "outcome": "success",
        "model": "gpt-test",
        "request_id": "req_abc-123",
        "input_tokens": 120,
        "output_tokens": 30,
        "total_tokens": 150,
        "input_units": 7,
    }
    metrics = local_openai_metrics()
    assert metrics["calls:answer:success"] == 1
    assert metrics["total_tokens:answer:success"] == 150
    assert "req_abc-123" in caplog.text
    assert "prompt" not in caplog.text.lower()


def test_unknown_labels_collapse_and_estimate_is_used_without_usage():
    record_openai_usage(
        "secret-user-operation",
        {"_request_id": "not safe/id"},
        outcome="not-allowed",
        model="unsafe model with spaces",
        estimated_input_tokens=44,
    )

    metrics = local_openai_metrics()
    assert metrics["calls:other:error"] == 1
    assert metrics["input_tokens:other:error"] == 44
    assert all("secret-user-operation" not in field for field in metrics)


def test_memory_provider_budget_is_global_and_bounded(monkeypatch):
    monkeypatch.setattr(settings, "rate_limit_openai_global_per_minute", 2)
    assert consume_openai_provider_budget() == (True, 0)
    assert consume_openai_provider_budget() == (True, 0)
    allowed, retry_after = consume_openai_provider_budget()
    assert allowed is False
    assert 1 <= retry_after <= 60
    with pytest.raises(OpenAIProviderBudgetExceeded):
        require_openai_provider_budget()


def test_retry_reservation_counts_possible_sdk_attempts(monkeypatch):
    monkeypatch.setattr(settings, "openai_max_retries", 2)
    monkeypatch.setattr(settings, "rate_limit_openai_global_per_minute", 5)

    assert consume_openai_provider_budget() == (True, 0)
    allowed, retry_after = consume_openai_provider_budget()

    assert allowed is False
    assert 1 <= retry_after <= 60


def test_retry_reservation_multiplies_possible_token_cost(monkeypatch):
    monkeypatch.setattr(settings, "openai_max_retries", 1)
    monkeypatch.setattr(settings, "rate_limit_openai_global_per_minute", 100)
    monkeypatch.setattr(settings, "rate_limit_openai_tokens_per_day", 100)

    allowed, retry_after = consume_openai_provider_budget(estimated_tokens=51)

    assert allowed is False
    assert 1 <= retry_after <= 86_400


def test_daily_token_budget_is_shared_and_fail_closed(monkeypatch):
    monkeypatch.setattr(settings, "rate_limit_openai_global_per_minute", 100)
    monkeypatch.setattr(settings, "rate_limit_openai_tokens_per_day", 100)

    assert consume_openai_provider_budget(estimated_tokens=60) == (True, 0)
    allowed, retry_after = consume_openai_provider_budget(estimated_tokens=41)

    assert allowed is False
    assert 1 <= retry_after <= 86_400


def test_daily_audio_unit_budgets_are_independent(monkeypatch):
    monkeypatch.setattr(settings, "rate_limit_openai_global_per_minute", 100)
    monkeypatch.setattr(settings, "rate_limit_openai_speech_chars_per_day", 10)
    monkeypatch.setattr(settings, "rate_limit_openai_transcription_bytes_per_day", 20)

    assert consume_openai_provider_budget(speech_chars=10) == (True, 0)
    assert consume_openai_provider_budget(transcription_bytes=20) == (True, 0)
    assert consume_openai_provider_budget(speech_chars=1)[0] is False
    assert consume_openai_provider_budget(transcription_bytes=1)[0] is False


def test_configured_redis_without_client_does_not_fall_back_per_process(monkeypatch):
    monkeypatch.setattr(settings, "provider_redis_url", "redis://configured.invalid:6379/0")
    monkeypatch.setattr(observability, "_get_redis", lambda: None)

    assert consume_openai_provider_budget() == (False, 5)
    with pytest.raises(OpenAIMetricsUnavailable):
        shared_openai_metrics()


def test_shared_metrics_read_failure_is_explicit(monkeypatch):
    class FailingPipeline:
        def hgetall(self, _key):
            return self

        def execute(self):
            raise ConnectionError("redis down")

    class FailingRedis:
        def pipeline(self, transaction=False):
            assert transaction is False
            return FailingPipeline()

    monkeypatch.setattr(observability, "_get_redis", lambda: FailingRedis())

    with pytest.raises(OpenAIMetricsUnavailable):
        shared_openai_metrics(hours=1)


def test_shared_backend_status_executes_zero_cost_lua_probe(monkeypatch):
    calls: list[tuple] = []

    class HealthyRedis:
        def ping(self):
            return True

        def eval(self, *args):
            calls.append(args)
            return [1, 0]

    monkeypatch.setattr(settings, "provider_redis_url", "redis://configured.invalid:6379/0")
    monkeypatch.setattr(observability, "_get_redis", lambda: HealthyRedis())

    assert openai_backend_status() == {"status": "ok", "backend": "redis", "shared": True}
    assert calls and calls[0][-8:] == (1, 0, 1, 0, 1, 0, 1, 0)


def test_shared_backend_status_marks_probe_failure_unavailable(monkeypatch):
    class BrokenRedis:
        def ping(self):
            raise ConnectionError("down")

    monkeypatch.setattr(settings, "provider_redis_url", "redis://configured.invalid:6379/0")
    monkeypatch.setattr(observability, "_get_redis", lambda: BrokenRedis())

    assert openai_backend_status() == {
        "status": "unavailable",
        "backend": "redis",
        "shared": False,
    }
