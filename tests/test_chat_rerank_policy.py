from backend.routers import chat


def test_rerank_skips_when_result_count_fits_context():
    chunks = [{"similarity": 0.1} for _ in range(chat.CHAT_CONTEXT_TOP_K)]

    assert chat._should_rerank_chunks(chunks) is False


def test_rerank_skips_high_confidence_vector_order():
    chunks = [{"similarity": 0.91}, *({"similarity": 0.4} for _ in range(chat.CHAT_CONTEXT_TOP_K + 1))]

    assert chat._should_rerank_chunks(chunks) is False


def test_rerank_runs_only_for_weak_or_unknown_similarity_overflow():
    weak_chunks = [{"similarity": 0.2} for _ in range(chat.CHAT_CONTEXT_TOP_K + 2)]
    unknown_chunks = [{"filename": "manual.pdf"} for _ in range(chat.CHAT_CONTEXT_TOP_K + 2)]

    assert chat._should_rerank_chunks(weak_chunks) is True
    assert chat._should_rerank_chunks(unknown_chunks) is True
    assert chat._max_similarity([{"score": "0.68"}, {"score": "bad"}]) == 0.68
