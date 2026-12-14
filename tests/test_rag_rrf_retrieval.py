"""RAG 검색 RRF 개편(2026-10-05) 계약 테스트 — DB·OpenAI 없이."""
from __future__ import annotations

import json
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from backend.chat import generator, retriever, tools
from backend.chat.lexical import lexical_terms
from backend.chat.tools import DOCUMENT_SEARCH_TOOL, PlannedToolCall, document_search_query
from backend.config import Settings, settings


# -- 어휘 낱말 ------------------------------------------------------------------

def test_lexical_terms_strips_particles_and_question_words():
    assert lexical_terms("고추에 진딧물이 생겼어요 뭘 뿌려야 하나요") == ["고추", "진딧물", "뿌려"]
    assert lexical_terms("퇴비 부숙도는 어떻게 판정하나요?") == ["퇴비", "부숙도", "판정"]
    assert lexical_terms("토마토 잎곰팡이병 방제하려면") == ["토마토", "잎곰팡이병", "방제"]
    assert lexical_terms("상추가 시들어요") == ["상추", "시들"]


def test_lexical_terms_drops_numbers_with_units_and_lowercases_latin():
    assert lexical_terms("배를 2024년에 심었는데 PLS 기준이 뭔가요") == ["배를", "심었", "pls", "기준"]
    assert lexical_terms("pH 6.5로 맞추려면 석회 몇 kg 넣어야 해요") == ["ph", "맞추", "석회", "kg", "넣어"]


def test_lexical_terms_shape_matches_sql_guard():
    import re

    for term in lexical_terms("고추·토마토(완숙) 탄저병!! 'drop table' -- ; 아주아주아주긴낱말" * 3):
        assert re.fullmatch(r"[0-9A-Za-z가-힣]{2,30}", term)
    assert len(lexical_terms(" ".join(f"낱말{i}" for i in range(40)))) <= 12


def test_lexical_terms_empty_input():
    assert lexical_terms("") == []
    assert lexical_terms("뭐 어떻게 좀") == []


# -- retriever ------------------------------------------------------------------

@pytest.fixture(autouse=True)
def _no_crop_vocab(monkeypatch):
    # 작물 목록은 운영에선 DB에서 읽는다 — 이 파일에선 빈 목록으로 고정(작물 앞당기기는 test_crop_front.py)
    monkeypatch.setattr(retriever, "_CROP_VOCAB", [])

def test_retrieve_candidates_calls_rrf_rpc_with_terms(monkeypatch):
    seen = {}

    def fake_execute(query, params):
        seen["query"] = query
        seen["params"] = params
        return [{"id": "c1", "document_id": "d1", "content": "진딧물", "source_title": "고추 매뉴얼", "similarity": 0.3}]

    monkeypatch.setattr(retriever, "embed_texts", lambda texts: [[0.1, 0.2]])
    monkeypatch.setattr(retriever.pool, "execute", fake_execute)

    rows = retriever.retrieve_candidates("원문 질문", match_count=30, search_query="고추에 진딧물이 생겼어요")

    assert f"FROM {retriever.RRF_RPC_V3}(" in seen["query"]
    vector, terms, text, count, n_vec, n_lex, k = seen["params"]
    assert vector == retriever.pool.to_vector_literal([0.1, 0.2])
    assert terms == ["고추", "진딧물"]
    assert text == "고추에 진딧물이 생겼어요"
    assert (count, n_vec, n_lex, k) == (30, 250, 250, 40)
    assert rows[0]["title"] == "고추 매뉴얼"  # v3 행 매핑 유지(인용 렌더러가 title 사용)


def test_retrieve_candidates_drops_duplicate_content(monkeypatch):
    monkeypatch.setattr(retriever, "embed_texts", lambda texts: [[0.1]])
    monkeypatch.setattr(
        retriever.pool,
        "execute",
        lambda query, params: [
            {"id": "a", "content": "같은  표\n내용"},
            {"id": "b", "content": "같은 표 내용"},
            {"id": "c", "content": "다른 내용"},
        ],
    )

    assert [r["id"] for r in retriever.retrieve_candidates("q")] == ["a", "c"]


def test_retrieve_candidates_falls_back_to_query_and_never_raises(monkeypatch):
    texts = []

    def boom(_texts):
        texts.extend(_texts)
        raise RuntimeError("embedding down")

    monkeypatch.setattr(retriever, "embed_texts", boom)
    assert retriever.retrieve_candidates("배추 무름병", search_query=None) == []
    assert texts == ["배추 무름병"]
    assert retriever.retrieve_candidates("   ") == []


# -- rerank_candidates ------------------------------------------------------------

def _client_returning(payload, calls):
    def create(**kwargs):
        calls.append(kwargs)
        return SimpleNamespace(
            model="gpt-test",
            choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(payload)))],
            usage=SimpleNamespace(prompt_tokens=10, completion_tokens=2, total_tokens=12),
        )

    return SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))


@pytest.fixture
def no_budget(monkeypatch):
    monkeypatch.setattr(generator, "require_openai_provider_budget", lambda **kwargs: None)
    monkeypatch.setattr(generator, "record_openai_usage", lambda *a, **k: None)


def test_rerank_candidates_orders_filters_and_annotates(monkeypatch, no_budget):
    calls: list[dict] = []
    payload = {"results": [{"index": 0, "score": 1}, {"index": 1, "score": 9}, {"index": 2, "score": 6},
                           {"index": 3, "score": 2}]}
    monkeypatch.setattr(generator, "_client", _client_returning(payload, calls))
    chunks = [{"id": f"c{i}", "content": f"본문 {i} " * 400, "context_header": f"[문서{i}]"} for i in range(4)]

    ranked = generator.rerank_candidates("질문", chunks, top_k=10, min_score=2)

    assert [c["id"] for c in ranked] == ["c1", "c2", "c3"]  # 1점(c0)은 하한 미만이라 빠짐
    assert [c["rerank_score"] for c in ranked] == [9.0, 6.0, 2.0]
    assert "rerank_score" not in chunks[1]  # 원본 dict 를 건드리지 않는다
    sent = json.loads(calls[0]["messages"][1]["content"])
    assert len(sent["chunks"][0]["text"]) == generator.CANDIDATE_RERANK_TEXT_CHARS
    assert sent["chunks"][0]["source"] == "[문서0]"
    assert calls[0]["reasoning_effort"] == "none"
    assert calls[0]["max_completion_tokens"] == settings.openai_rerank_max_output_tokens


def test_rerank_candidates_top_k_and_unscored_rows_dropped(monkeypatch, no_budget):
    payload = {"results": [{"index": 2, "score": 8}, {"index": 0, "score": 7}, {"index": 99, "score": 10}]}
    monkeypatch.setattr(generator, "_client", _client_returning(payload, []))
    chunks = [{"id": f"c{i}", "content": "x"} for i in range(3)]

    ranked = generator.rerank_candidates("q", chunks, top_k=1, min_score=0)

    assert [c["id"] for c in ranked] == ["c2"]


def test_rerank_candidates_failure_keeps_candidate_order_with_similarity_floor(monkeypatch, no_budget):
    def create(**kwargs):
        raise RuntimeError("upstream 500")

    monkeypatch.setattr(generator, "_client", SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create))))
    chunks = [{"id": "a", "similarity": 0.40}, {"id": "b", "similarity": 0.10}, {"id": "c", "similarity": 0.30}]

    ranked = generator.rerank_candidates("q", chunks, top_k=10)

    assert [c["id"] for c in ranked] == ["a", "c"]


def test_rerank_candidates_retries_without_reasoning_effort(monkeypatch, no_budget):
    calls: list[dict] = []
    ok = _client_returning({"results": [{"index": 0, "score": 5}]}, calls)

    def create(**kwargs):
        if "reasoning_effort" in kwargs:
            calls.append(kwargs)
            raise RuntimeError("Unsupported parameter: 'reasoning_effort'")
        return ok.chat.completions.create(**kwargs)

    monkeypatch.setattr(generator, "_rerank_no_reasoning_effort_models", set())
    monkeypatch.setattr(generator, "_client", SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create))))

    ranked = generator.rerank_candidates("q", [{"id": "a"}], top_k=10, min_score=0)

    assert [c["id"] for c in ranked] == ["a"]
    assert "reasoning_effort" in calls[0] and "reasoning_effort" not in calls[-1]
    assert (settings.chat_rerank_model or settings.llm_model) in generator._rerank_no_reasoning_effort_models


def test_rerank_candidates_empty_input_makes_no_call(monkeypatch):
    monkeypatch.setattr(generator, "_client", None)
    assert generator.rerank_candidates("q", []) == []


# -- planner search_query ---------------------------------------------------------

def test_document_search_tool_exposes_search_query_argument():
    spec = next(s for s in tools.TOOL_SPECS if s["function"]["name"] == DOCUMENT_SEARCH_TOOL)
    props = spec["function"]["parameters"]["properties"]
    assert "search_query" in props
    assert "search_query" not in spec["function"]["parameters"].get("required", [])
    assert "search_query" in tools.PLANNER_SYSTEM_PROMPT


def test_document_search_query_extracts_and_normalizes():
    calls = [
        PlannedToolCall(name="get_weather_forecast", arguments={"location": "나주"}, label="기상"),
        PlannedToolCall(name=DOCUMENT_SEARCH_TOOL, arguments={"search_query": "  고추   탄저병\n살포 시기 "}, label="문헌"),
    ]
    assert document_search_query(calls) == "고추 탄저병 살포 시기"
    assert document_search_query([PlannedToolCall(name=DOCUMENT_SEARCH_TOOL, arguments={}, label="문헌")]) is None
    assert document_search_query([]) is None
    long = PlannedToolCall(name=DOCUMENT_SEARCH_TOOL, arguments={"search_query": "가" * 999}, label="문헌")
    assert len(document_search_query([long]) or "") == 300


# -- 설정 -----------------------------------------------------------------------

def test_rag_retrieval_defaults_to_rrf_and_validates():
    assert settings.chat_rag_retrieval == "rrf"
    assert Settings(openai_api_key="x", chat_rag_retrieval="LEGACY").chat_rag_retrieval == "legacy"
    with pytest.raises(ValidationError):
        Settings(openai_api_key="x", chat_rag_retrieval="vector")
    with pytest.raises(ValidationError):
        Settings(openai_api_key="x", chat_rerank_min_score=11)


def test_rrf_sql_definition_is_versioned_in_repo():
    from pathlib import Path

    sql = (Path(__file__).resolve().parents[1] / "backend/db/hybrid_search_rrf_v3.sql").read_text(encoding="utf-8")
    assert "create or replace function hybrid_search_rrf_v3(" in sql
    # 벡터 후보는 정확 거리(HNSW 색인 없음 — 운영 실측에서 이득이 없어 지웠다)
    assert "create index" not in sql.lower()
    assert "(c.embedding <=> query_embedding) + 0 as d" in sql
    # 낱말 모양 검사(SQL 쪽 방어선)와 to_tsquery 인용 — 앱 낱말 추출과 짝
    assert "~ '^[0-9A-Za-z가-힣]{2,30}$'" in sql
    assert "quote_literal(t.term)" in sql
