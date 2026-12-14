import asyncio
import inspect
from typing import Any

from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from backend.security.body_size_limit import BodySizeLimitMiddleware
from backend.security.rate_limit import InMemoryRateLimiter, RateLimitMiddleware, RateLimitRule


def _make_client() -> TestClient:
    app = FastAPI()
    app.add_middleware(
        BodySizeLimitMiddleware,
        default_limit=32,
        path_limits={"/api/audio/transcribe": 128},
    )

    @app.post("/api/chat")
    async def chat(request: Request):
        await request.body()
        return {"ok": True}

    @app.post("/api/audio/transcribe")
    async def audio(request: Request):
        await request.body()
        return {"ok": True}

    return TestClient(app)


def test_body_size_limit_rejects_default_oversized_mutating_request():
    response = _make_client().post("/api/chat", content=b"x" * 33)

    assert response.status_code == 413
    assert response.json()["max_body_bytes"] == 32


def test_body_size_limit_allows_under_limit_request():
    response = _make_client().post("/api/chat", content=b"x" * 32)

    assert response.status_code == 200


def test_body_size_limit_uses_audio_override():
    client = _make_client()

    assert client.post("/api/audio/transcribe", content=b"x" * 64).status_code == 200
    assert client.post("/api/audio/transcribe", content=b"x" * 129).status_code == 413


def test_body_size_limit_ignores_safe_methods():
    app = FastAPI()
    app.add_middleware(BodySizeLimitMiddleware, default_limit=1)

    @app.get("/api/health")
    async def health():
        return {"ok": True}

    response = TestClient(app).get("/api/health", headers={"content-length": "9999"})

    assert response.status_code == 200


def test_body_size_limit_rejects_chunked_body_without_content_length():
    client = _make_client()

    response = client.post("/api/chat", content=iter([b"x" * 20, b"y" * 20]))

    assert response.status_code == 413
    assert response.json()["max_body_bytes"] == 32


def test_rate_limit_is_outside_body_limit_in_production_stack():
    from backend.main import app
    from backend.security.rate_limit import RateLimitMiddleware

    fastapi_app: Any = app
    while not hasattr(fastapi_app, "user_middleware"):
        fastapi_app = fastapi_app.app
    middleware = [item.cls for item in fastapi_app.user_middleware]
    assert middleware.index(RateLimitMiddleware) < middleware.index(BodySizeLimitMiddleware)


def test_rate_limit_rejection_does_not_read_request_body():
    receive_calls = 0
    sent: list[dict] = []
    limiter = InMemoryRateLimiter()
    rule = RateLimitRule(
        name="chat",
        paths=("/api/chat",),
        methods=frozenset({"POST"}),
        exact=True,
        identity_mode="ip",
        limit=1,
        window_seconds=60,
    )
    assert limiter.check("chat:ip:127.0.0.1", limit=1, window_seconds=60)[0]

    async def endpoint(scope, receive, send):
        await receive()

    app = BodySizeLimitMiddleware(endpoint, default_limit=32)
    app = RateLimitMiddleware(
        app,
        rules=(rule,),
        limiter=limiter,
        enabled=True,
        trusted_proxy_hosts=(),
    )

    async def receive():
        nonlocal receive_calls
        receive_calls += 1
        return {"type": "http.request", "body": b"x" * 32, "more_body": False}

    async def send(message):
        sent.append(message)

    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/chat",
        "headers": [],
        "client": ("127.0.0.1", 12345),
    }
    asyncio.run(app(scope, receive, send))

    assert receive_calls == 0
    assert sent[0]["status"] == 429


def test_body_limit_counts_stream_without_full_body_replay_buffer():
    source = inspect.getsource(BodySizeLimitMiddleware.__call__)
    assert "limited_receive" in source
    assert "bytearray" not in source
    assert "bytes(body)" not in source
