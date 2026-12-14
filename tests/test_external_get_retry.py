from pathlib import Path

import pytest
import requests

from backend.api import external_http

ROOT = Path(__file__).resolve().parents[1]


class _Response:
    def __init__(self, status_code: int = 200):
        self.status_code = status_code


class _FakeSession:
    def __init__(self, outcomes):
        self.outcomes = list(outcomes)
        self.calls = []

    def get(self, url, **kwargs):
        self.calls.append((url, kwargs))
        outcome = self.outcomes.pop(0)
        if isinstance(outcome, BaseException):
            raise outcome
        return outcome


def test_get_with_retries_retries_timeout_then_success(monkeypatch):
    sleeps = []
    monkeypatch.setattr(external_http.time, "sleep", sleeps.append)
    session = _FakeSession([requests.Timeout("temporary"), _Response(200)])

    response = external_http.get_with_retries("https://example.test", session=session, attempts=2, backoff_seconds=0.1)

    assert response.status_code == 200
    assert len(session.calls) == 2
    assert sleeps == [0.1]


def test_get_with_retries_retries_retryable_status(monkeypatch):
    monkeypatch.setattr(external_http.time, "sleep", lambda _seconds: None)
    session = _FakeSession([_Response(503), _Response(200)])

    response = external_http.get_with_retries("https://example.test", session=session, attempts=2)

    assert response.status_code == 200
    assert len(session.calls) == 2


def test_get_with_retries_does_not_retry_client_error(monkeypatch):
    monkeypatch.setattr(external_http.time, "sleep", lambda _seconds: None)
    session = _FakeSession([_Response(400), _Response(200)])

    response = external_http.get_with_retries("https://example.test", session=session, attempts=2)

    assert response.status_code == 400
    assert len(session.calls) == 1


def test_get_with_retries_passes_params_headers_timeout_to_session():
    session = _FakeSession([_Response(200)])

    external_http.get_with_retries(
        "https://example.test",
        session=session,
        params={"q": "상추"},
        headers={"User-Agent": "ORFA/1.0"},
        timeout=3,
    )

    assert session.calls == [
        (
            "https://example.test",
            {
                "params": {"q": "상추"},
                "headers": {"User-Agent": "ORFA/1.0"},
                "timeout": 3,
                "stream": True,
            },
        )
    ]


class _StreamingResponse(requests.Response):
    def __init__(self, chunks: list[bytes], headers: dict[str, str] | None = None):
        super().__init__()
        self.status_code = 200
        self._chunks = chunks
        self.headers.update(headers or {})

    def iter_content(self, chunk_size=1, decode_unicode=False):
        del chunk_size, decode_unicode
        yield from self._chunks


def test_get_with_retries_buffers_bounded_decompressed_body():
    response = _StreamingResponse([b"abc", b"def"])
    session = _FakeSession([response])

    result = external_http.get_with_retries(
        "https://example.test", session=session, max_response_bytes=6
    )

    assert result.content == b"abcdef"
    assert session.calls[0][1]["stream"] is True


def test_get_with_retries_rejects_content_length_before_body_read():
    response = _StreamingResponse([b"ignored"], {"Content-Length": "7"})
    session = _FakeSession([response])

    with pytest.raises(external_http.ExternalResponseTooLarge):
        external_http.get_with_retries(
            "https://example.test", session=session, max_response_bytes=6
        )


def test_get_with_retries_rejects_chunked_body_after_decompression_limit():
    response = _StreamingResponse([b"abcd", b"efg"])
    session = _FakeSession([response])

    with pytest.raises(external_http.ExternalResponseTooLarge):
        external_http.get_with_retries(
            "https://example.test", session=session, max_response_bytes=6
        )


def test_backend_external_gets_use_retry_helper():
    for path in (ROOT / "backend").rglob("*.py"):
        if path.name == "external_http.py":
            continue
        text = path.read_text()
        assert "requests.get(" not in text, str(path)
        assert ".get(KAMIS_BASE_URL" not in text, str(path)
