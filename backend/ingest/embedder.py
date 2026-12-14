"""OpenAI text-embedding-3-large를 사용한 청크 임베딩."""

import tiktoken
from openai import OpenAI

from backend.config import settings
from backend.openai_client import create_openai_client
from backend.openai_observability import record_openai_usage, require_openai_provider_budget

MAX_EMBEDDING_TOKENS = 8191
MAX_EMBEDDING_REQUEST_TOKENS = 300_000
_enc = tiktoken.get_encoding("cl100k_base")


def _truncate(text: str) -> str:
    """임베딩 최대 토큰 수를 초과하면 잘라낸다."""
    tokens = _enc.encode(text)
    if len(tokens) <= MAX_EMBEDDING_TOKENS:
        return text
    return _enc.decode(tokens[:MAX_EMBEDDING_TOKENS])


def _embedding_batches(texts: list[str], batch_size: int):
    """Yield ordered batches bounded by item count and provider request tokens."""
    if batch_size < 1:
        raise ValueError("batch_size must be positive")
    batch: list[str] = []
    batch_tokens = 0
    for raw_text in texts:
        text = _truncate(raw_text)
        token_count = len(_enc.encode(text))
        if batch and (
            len(batch) >= batch_size
            or batch_tokens + token_count > MAX_EMBEDDING_REQUEST_TOKENS
        ):
            yield batch
            batch = []
            batch_tokens = 0
        batch.append(text)
        batch_tokens += token_count
    if batch:
        yield batch

_client: OpenAI | None = None


def _get_client() -> OpenAI:
    global _client
    if _client is None:
        _client = create_openai_client()
    return _client


def embed_texts(texts: list[str], batch_size: int = 100) -> list[list[float]]:
    """텍스트 리스트를 임베딩 벡터로 변환한다.

    batch_size 단위로 나누어 API 호출하며, 실패 시 지수 백오프로 재시도한다.
    """
    client = _get_client()
    all_embeddings: list[list[float]] = []

    for batch in _embedding_batches(texts, batch_size):
        # Reserve the exact truncated batch token count before the SDK can make its
        # bounded retry attempts.
        estimated_tokens = sum(len(_enc.encode(text)) for text in batch)
        require_openai_provider_budget(estimated_tokens=estimated_tokens)
        try:
            response = client.embeddings.create(
                model=settings.embedding_model,
                input=batch,
                dimensions=settings.embedding_dimensions,
            )
        except Exception:
            record_openai_usage(
                "embedding",
                outcome="error",
                model=settings.embedding_model,
                estimated_input_tokens=estimated_tokens,
            )
            raise
        record_openai_usage("embedding", response, model=settings.embedding_model)
        all_embeddings.extend([item.embedding for item in response.data])

    return all_embeddings
