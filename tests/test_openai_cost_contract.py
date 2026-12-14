from __future__ import annotations

import json
from types import SimpleNamespace
from typing import Any

import pytest

from backend.chat import generator, tools
from backend.config import settings
from backend.ingest import embedder


def _completion_response(content: str = ""):
    return SimpleNamespace(
        model="gpt-test",
        choices=[SimpleNamespace(message=SimpleNamespace(content=content, tool_calls=[]))],
        usage=SimpleNamespace(prompt_tokens=10, completion_tokens=2, total_tokens=12),
    )


def test_planner_passes_output_cap_and_reserves_prompt_plus_output(monkeypatch):
    calls: list[dict] = []
    reservations: list[dict] = []

    def create(**kwargs):
        calls.append(kwargs)
        return _completion_response()

    client: Any = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))
    monkeypatch.setattr(tools, "_no_reasoning_effort_models", {"gpt-test"})
    monkeypatch.setattr(
        tools,
        "require_openai_provider_budget",
        lambda **kwargs: reservations.append(kwargs),
    )

    tools._create_planner_completion(client, "gpt-test", [{"role": "user", "content": "날씨"}])

    assert calls[0]["max_completion_tokens"] == settings.openai_planner_max_output_tokens
    assert reservations[0]["estimated_tokens"] > settings.openai_planner_max_output_tokens


def test_reranker_passes_output_cap_and_reserves_budget(monkeypatch):
    calls: list[dict] = []
    reservations: list[dict] = []

    def create(**kwargs):
        calls.append(kwargs)
        return _completion_response(json.dumps({"results": [{"index": 0, "score": 9}]}))

    monkeypatch.setattr(
        generator,
        "_client",
        SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create))),
    )
    monkeypatch.setattr(
        generator,
        "require_openai_provider_budget",
        lambda **kwargs: reservations.append(kwargs),
    )
    chunks = [
        {"filename": "a.md", "page_start": 1, "content": "벼 병해충"},
        {"filename": "b.md", "page_start": 2, "content": "토양 관리"},
    ]

    ranked = generator.rerank_chunks("벼", chunks, top_k=1)

    assert ranked == [chunks[0]]
    assert calls[0]["max_completion_tokens"] == settings.openai_rerank_max_output_tokens
    assert reservations[0]["estimated_tokens"] > settings.openai_rerank_max_output_tokens


def test_answer_stream_passes_output_cap_and_reserves_budget(monkeypatch):
    calls: list[dict] = []
    reservations: list[dict] = []

    def create(**kwargs):
        calls.append(kwargs)
        return [
            SimpleNamespace(
                choices=[SimpleNamespace(delta=SimpleNamespace(content="답변"))],
                usage=None,
            ),
            SimpleNamespace(
                choices=[],
                usage=SimpleNamespace(prompt_tokens=20, completion_tokens=3, total_tokens=23),
            ),
        ]

    monkeypatch.setattr(
        generator,
        "_client",
        SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create))),
    )
    monkeypatch.setattr(
        generator,
        "require_openai_provider_budget",
        lambda **kwargs: reservations.append(kwargs),
    )

    assert "".join(generator.generate_stream("질문", [], open_knowledge=True)) == "답변"
    assert calls[0]["max_completion_tokens"] == settings.openai_answer_max_output_tokens
    assert reservations[0]["estimated_tokens"] > settings.openai_answer_max_output_tokens


def test_embedding_reserves_exact_truncated_batch_tokens(monkeypatch):
    reservations: list[dict] = []
    batch = ["농업 토양", "벼 병해충"]

    response = SimpleNamespace(
        data=[SimpleNamespace(embedding=[0.1]), SimpleNamespace(embedding=[0.2])],
        usage=SimpleNamespace(prompt_tokens=7, total_tokens=7),
    )
    monkeypatch.setattr(
        embedder,
        "_client",
        SimpleNamespace(embeddings=SimpleNamespace(create=lambda **_kwargs: response)),
    )
    monkeypatch.setattr(
        embedder,
        "require_openai_provider_budget",
        lambda **kwargs: reservations.append(kwargs),
    )

    assert embedder.embed_texts(batch) == [[0.1], [0.2]]
    expected = sum(len(embedder._enc.encode(text)) for text in batch)
    assert reservations == [{"estimated_tokens": expected}]


def test_answer_create_failure_records_error_outcome(monkeypatch):
    usage_calls: list[dict] = []
    client: Any = SimpleNamespace(
        chat=SimpleNamespace(
            completions=SimpleNamespace(
                create=lambda **_kwargs: (_ for _ in ()).throw(RuntimeError("provider down"))
            )
        )
    )
    monkeypatch.setattr(generator, "require_openai_provider_budget", lambda **_kwargs: None)
    monkeypatch.setattr(
        generator,
        "record_openai_usage",
        lambda _operation, _response=None, **kwargs: usage_calls.append(kwargs),
    )

    with pytest.raises(RuntimeError, match="provider down"):
        generator._create_answer_stream(
            client,
            model="gpt-test",
            messages=[{"role": "user", "content": "질문"}],
            max_completion_tokens=100,
        )

    assert usage_calls == [
        {
            "outcome": "error",
            "model": "gpt-test",
            "estimated_input_tokens": generator._message_token_estimate(
                [{"role": "user", "content": "질문"}]
            ),
        }
    ]


def test_answer_stream_failure_records_error_outcome(monkeypatch):
    usage_calls: list[dict] = []

    class BrokenStream:
        def __iter__(self):
            raise RuntimeError("stream interrupted")

    monkeypatch.setattr(
        generator,
        "_client",
        SimpleNamespace(
            chat=SimpleNamespace(
                completions=SimpleNamespace(create=lambda **_kwargs: BrokenStream())
            )
        ),
    )
    monkeypatch.setattr(generator, "require_openai_provider_budget", lambda **_kwargs: None)
    monkeypatch.setattr(
        generator,
        "record_openai_usage",
        lambda _operation, _response=None, **kwargs: usage_calls.append(kwargs),
    )

    with pytest.raises(RuntimeError, match="stream interrupted"):
        list(generator.generate_stream("질문", [], open_knowledge=True))

    assert usage_calls[-1]["outcome"] == "error"
