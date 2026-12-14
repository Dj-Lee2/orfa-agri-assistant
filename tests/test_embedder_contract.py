from backend.ingest import embedder


def test_embedding_tokenizer_matches_text_embedding_3_contract():
    assert embedder._enc.name == "cl100k_base"


def test_truncate_uses_embedding_token_limit():
    text = "농업 토양 비료 기상 재배 관리 " * 2000
    truncated = embedder._truncate(text)

    assert len(embedder._enc.encode(truncated)) <= embedder.MAX_EMBEDDING_TOKENS


def test_embedding_batches_respect_item_and_request_token_caps():
    text = embedder._enc.decode([1000] * embedder.MAX_EMBEDDING_TOKENS)
    batches = list(embedder._embedding_batches([text] * 100, batch_size=100))

    assert len(batches) > 1
    assert sum(len(batch) for batch in batches) == 100
    assert all(len(batch) <= 100 for batch in batches)
    assert all(
        sum(len(embedder._enc.encode(item)) for item in batch)
        <= embedder.MAX_EMBEDDING_REQUEST_TOKENS
        for batch in batches
    )
