"""RAG 품질 스코어카드 집계의 오프라인 테스트(네트워크·심사 모델 없음)."""

from __future__ import annotations

from tests.eval.rag_quality.scorecard import build, chunk_hit, document_hit, to_markdown


def _row(item_id: str, category: str, **extra) -> dict:
    result = {
        "answer": "답변 [1]", "contexts": ["[1] 자료 p.1\n본문"],
        "chunks": [{"id": "c1", "document_id": "d1"}],
        "timings": {"total_s": 10.0, "answer_s": 6.0}, "rag": {"rerank_s": 3.0},
        "citation_validation": {"invalid_citations_removed": [], "no_valid_internal_citations": False},
        "planner": {"rag_needed": True}, "web": {"count": 0},
    }
    return {"id": item_id, "category": category, "query": "q", "result": result, **extra}


def test_chunk_hit_is_exact_and_excludes_seed_reference_ids():
    row = _row("a", "chunk_first", reference_chunk_ids=["zzz"], reference_document_ids=["d1"])
    assert chunk_hit(row) is False
    assert document_hit(row) is True
    row = _row("b", "chunk_first", reference_chunk_ids=["zzz"], reference_document_ids=["other"])
    assert chunk_hit(row) is False
    assert chunk_hit(_row("c", "pest_keyword", reference_chunk_ids=["c1"])) is None
    assert chunk_hit(_row("d", "chunk_first", reference_chunk_ids=["c1"])) is True


def test_build_aggregates_deepeval_and_ragas_by_label():
    answers = [
        _row("a", "pest_keyword", key_facts=["f1"]),
        _row("b", "multi_intent", sub_questions=["x", "y"]),
        {"id": "c", "category": "oos", "query": "q", "result": None, "error": "boom"},
    ]
    deepeval = {"judge": "gpt-test", "scores": {
        "a": {"Faithfulness": {"score": 1.0, "success": True, "reason": "ok"},
              "핵심사실 포함률 [GEval]": {"score": 0.5, "success": False, "reason": "half"}},
        "b": {"Faithfulness": {"score": 0.8, "success": True, "reason": "ok"},
              "복합질의 완결성 [GEval]": {"score": 1.0, "success": True, "reason": "all"}},
    }}
    ragas = {"scores": {"a": {"faithfulness": {"score": 0.9}}, "b": {"faithfulness": {"score": 0.7}}}}

    card = build(answers, deepeval, ragas)

    by_metric = {s["metric"]: s for s in card["summary"]}
    faith = by_metric["오정보·근거 충실성 (DeepEval Faithfulness)"]
    assert faith["n"] == 2 and faith["mean"] == 0.9 and faith["pass_rate"] == 1.0
    assert by_metric["오정보·근거 충실성 (RAGAS faithfulness)"]["mean"] == 0.8
    assert by_metric["핵심 사실 포함률 (G-Eval)"]["pass_rate"] == 0.0
    assert card["ops"]["errors"] == 1 and card["ops"]["answered"] == 2
    assert card["ops"]["latency_total_p50_s"] == 10.0
    markdown = to_markdown(card)
    assert "복합질의 완결성" in markdown and "`a`" in markdown


def test_missing_and_nonfinite_judges_cannot_mark_card_complete():
    row = _row("a", "pest_keyword")
    card = build([row], {"scores": {"a": {"Faithfulness": {"score": float("nan")}}}}, {})
    assert card["complete"] is False
    assert card["judge_errors"]
    assert card["coverage"]["오정보·근거 충실성 (DeepEval Faithfulness)"] == {"expected": 1, "scored": 0, "failed": 1}
    assert "실패·누락" in to_markdown(card)


def test_only_chunk_first_items_enter_independent_hit_denominator():
    seed = _row("s", "pest_keyword", reference_chunk_ids=["c1"])
    synth = _row("t", "chunk_first", reference_chunk_ids=["different"], reference_document_ids=["d1"])
    card = build([seed, synth], {}, {})
    assert card["ops"]["chunk_first_n"] == 1
    assert card["ops"]["chunk_first_hit_rate"] == 0.0
    assert card["ops"]["chunk_first_document_hit_rate"] == 1.0
