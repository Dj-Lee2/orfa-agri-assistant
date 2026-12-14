import json
from pathlib import Path

from backend.chat import retriever
from backend.routers import chat

GOLDEN_PATH = Path(__file__).parent / "golden" / "rag_eval_golden.json"


def _load_golden_cases() -> list[dict]:
    return json.loads(GOLDEN_PATH.read_text(encoding="utf-8"))


def _recall_at_k(retrieved: list[dict], expected_sources: list[dict], k: int) -> float:
    if not expected_sources:
        return 1.0 if not retrieved else 0.0
    expected = {source["filename"] for source in expected_sources}
    top_k = {row.get("filename") for row in retrieved[:k]}
    return len(expected & top_k) / len(expected)


class _FakeSearchDB:
    """pool.execute 페이크 — RPC SQL 텍스트와 파라미터를 기록하고 canned 행을 돌려준다."""

    def __init__(self, data: list[dict]):
        self.data = data
        self.calls: list[tuple[str, tuple]] = []

    def execute(self, query: str, params=None):
        self.calls.append((query, tuple(params or ())))
        return [dict(row) for row in self.data]


def test_similarity_cutoff_filters_weak_and_scoreless_chunks():
    chunks = [
        {"id": "strong", "similarity": 0.62},
        {"id": "string-score", "score": "0.41"},
        {"id": "weak", "similarity": 0.39},
        {"id": "missing-score"},
    ]

    kept = retriever.filter_chunks_by_similarity(chunks, min_similarity=0.40)

    assert [chunk["id"] for chunk in kept] == ["strong", "string-score"]


def test_v3_rpc_receives_match_threshold_and_filters_results(monkeypatch):
    db = _FakeSearchDB([
        {"id": "strong", "similarity": 0.70},
        {"id": "weak", "similarity": 0.22},
    ])
    monkeypatch.setattr(retriever.pool, "execute", db.execute)

    rows = retriever._search_legacy([0.1, 0.2], "상추", match_count=12, min_similarity=0.40)

    assert [row["id"] for row in rows] == ["strong"]
    query, params = db.calls[0]
    assert f"FROM {retriever.LEGACY_RPC_V3}(" in query
    assert "query_embedding := %s::vector" in query
    assert "match_threshold := %s" in query
    assert params == (retriever.pool.to_vector_literal([0.1, 0.2]), "상추", 12, 0.40)


def test_citation_validation_removes_out_of_range_citations_and_keeps_valid_sources():
    sources = [
        {"index": 1, "filename": "유기농 벼.md"},
        {"index": 2, "filename": "유기농 논 토양관리.md"},
    ]

    answer, report = chat._validate_answer_citations(
        "논 토양은 유기물과 배수 관리를 같이 봅니다 [2]. 존재하지 않는 근거입니다 [9].",
        sources,
        internal_source_count=2,
    )

    assert "[2]" in answer
    assert "[9]" not in answer
    assert report["valid_citations"] == [2]
    assert report["invalid_citations_removed"] == [9]
    assert report["no_valid_internal_citations"] is False
    assert chat._filter_used_sources(answer, sources) == [sources[1]]


def test_citation_validation_flags_internal_answer_without_valid_internal_citation():
    answer, report = chat._validate_answer_citations(
        "ORFA 내부 자료에 따르면 퇴비 관리를 봐야 합니다 [99].",
        [{"index": 1, "filename": "유기농 퇴비 제조와 이용.md"}],
        internal_source_count=1,
    )

    assert "[99]" not in answer
    assert report["valid_internal_citations"] == []
    assert report["no_valid_internal_citations"] is True


def test_rag_golden_set_schema_and_off_topic_guard():
    cases = _load_golden_cases()

    assert cases
    ids = {case["id"] for case in cases}
    assert len(ids) == len(cases)
    for case in cases:
        assert case["query"].strip()
        assert isinstance(case["expected_sources"], list)
        assert case["recall_at_k"] > 0
        for source in case["expected_sources"]:
            assert source["filename"].strip()
            assert "page_start" in source
            assert "page_end" in source

    off_topic = next(case for case in cases if case.get("expect_no_internal_result"))
    weak_retrieval = [
        {"filename": "유기농 벼.md", "similarity": 0.18},
        {"filename": "토마토 유기재배.md", "similarity": 0.16},
    ]
    assert retriever.filter_chunks_by_similarity(weak_retrieval, min_similarity=0.40) == []
    assert _recall_at_k([], off_topic["expected_sources"], off_topic["recall_at_k"]) == 1.0


def test_rag_golden_recall_metric_counts_expected_documents():
    case = next(case for case in _load_golden_cases() if case["id"] == "compost-manufacturing-use")
    retrieved = [
        {"filename": "유기농 퇴비 제조와 이용.md", "page_start": 1, "similarity": 0.86},
        {"filename": "무관한 문서.PDF", "page_start": 3, "similarity": 0.62},
        {"filename": "(친환경농업을 위한) 퇴비제조와 이용_2002.PDF", "page_start": 5, "similarity": 0.59},
    ]

    assert _recall_at_k(retrieved, case["expected_sources"], case["recall_at_k"]) >= case["min_recall"]


def test_streaming_citation_filter_emits_tokens_live_and_strips_invalid_citations():
    valid_indexes = {1, 2}
    tokens = [
        "논 토양은 유기물 관리가 중요합니다",
        " [2]",
        ". 존재하지 않는 근거입니다",
        " [9",
        "9]",
        ".",
    ]
    emitted: list[str] = []
    buffer = ""
    for token in tokens:
        buffer += token
        ready, buffer = chat._flush_citation_stream_buffer(buffer, valid_indexes, final=False)
        if ready:
            emitted.append(ready)
    tail, _ = chat._flush_citation_stream_buffer(buffer, valid_indexes, final=True)
    if tail:
        emitted.append(tail)

    assert len(emitted) >= 3
    assert emitted[0] == "논 토양은 유기물 관리가 중요합니다"
    assert "".join(emitted) == "논 토양은 유기물 관리가 중요합니다 [2]. 존재하지 않는 근거입니다."
