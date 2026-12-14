"""Shared retry helper for idempotent external HTTP GET calls."""

from __future__ import annotations

import time
from collections.abc import Callable, Collection, Mapping
from typing import Any, Protocol

import requests

RETRYABLE_STATUS_CODES = {429, 500, 502, 503, 504}
RETRYABLE_EXCEPTIONS = (requests.Timeout, requests.ConnectionError)
DEFAULT_MAX_RESPONSE_BYTES = 5 * 1024 * 1024


class ExternalResponseTooLarge(requests.RequestException):
    """External body exceeded the configured decompressed-byte limit."""


class _GetClient(Protocol):
    def get(self, url: str, **kwargs: Any) -> requests.Response:
        ...


def get_with_retries(
    url: str,
    *,
    params: Mapping[str, Any] | None = None,
    headers: Mapping[str, str] | None = None,
    timeout: float | tuple[float, float] | None = None,
    session: _GetClient | None = None,
    attempts: int = 2,
    backoff_seconds: float = 0.25,
    retryable_status_codes: Collection[int] = RETRYABLE_STATUS_CODES,
    before_attempt: Callable[[], None] | None = None,
    max_response_bytes: int | None = DEFAULT_MAX_RESPONSE_BYTES,
) -> requests.Response:
    """Run an idempotent GET with a small retry/backoff policy.

    Callers still own `raise_for_status()` and provider-specific error parsing.
    This helper intentionally avoids logging full URLs or params because ORFA's
    public-data queries can contain API keys and provider identifiers.
    """

    client = session or requests
    max_attempts = max(1, attempts)
    last_error: BaseException | None = None

    for attempt in range(1, max_attempts + 1):
        if before_attempt is not None:
            before_attempt()
        try:
            request_kwargs: dict[str, Any] = {}
            if params is not None:
                request_kwargs["params"] = params
            if headers is not None:
                request_kwargs["headers"] = headers
            if timeout is not None:
                request_kwargs["timeout"] = timeout
            if max_response_bytes is not None:
                request_kwargs["stream"] = True
            response = client.get(url, **request_kwargs)
        except RETRYABLE_EXCEPTIONS as exc:
            last_error = exc
            if attempt >= max_attempts:
                raise
            _sleep(backoff_seconds, attempt)
            continue

        status_code = getattr(response, "status_code", None)
        if status_code in retryable_status_codes and attempt < max_attempts:
            _safe_close(response)
            _sleep(backoff_seconds, attempt)
            continue
        if max_response_bytes is not None and isinstance(response, requests.Response):
            _buffer_response(response, max_response_bytes)
        return response

    if last_error:
        raise last_error
    raise RuntimeError("external GET retry helper exhausted without a response")


def _sleep(backoff_seconds: float, attempt: int) -> None:
    if backoff_seconds <= 0:
        return
    time.sleep(backoff_seconds * (2 ** (attempt - 1)))


def _buffer_response(response: requests.Response, max_bytes: int) -> None:
    if max_bytes <= 0:
        _safe_close(response)
        raise ExternalResponseTooLarge("external response body limit must be positive")
    raw_length = response.headers.get("Content-Length")
    if raw_length and raw_length.isdigit() and int(raw_length) > max_bytes:
        _safe_close(response)
        raise ExternalResponseTooLarge("external response exceeded body limit")

    chunks: list[bytes] = []
    total = 0
    try:
        for chunk in response.iter_content(chunk_size=64 * 1024):
            if not chunk:
                continue
            total += len(chunk)
            if total > max_bytes:
                raise ExternalResponseTooLarge("external response exceeded body limit")
            chunks.append(chunk)
    except Exception:
        _safe_close(response)
        raise
    setattr(response, "_content", b"".join(chunks))
    setattr(response, "_content_consumed", True)


def _safe_close(response: object) -> None:
    close = getattr(response, "close", None)
    if not callable(close):
        return
    try:
        close()
    except Exception:
        # Cleanup must never replace the original provider/body-limit error.
        pass
