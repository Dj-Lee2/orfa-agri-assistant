from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.auth.session import SESSION_COOKIE_NAME, issue_session_token
from backend.security.rate_limit import (
    DEFAULT_RATE_LIMIT_RULES,
    InMemoryRateLimiter,
    RateLimitMiddleware,
    RateLimitRule,
)


def make_limited_client(
    rule: RateLimitRule,
    *,
    trusted_proxy_hosts: tuple[str, ...] = ("testclient",),
) -> TestClient:
    app = FastAPI()

    @app.get("/api/health")
    async def health():
        return {"status": "ok"}

    @app.get("/api/weather")
    async def weather():
        return {"status": "ok"}

    @app.post("/api/chat")
    async def chat():
        return {"status": "ok"}

    app.add_middleware(
        RateLimitMiddleware,
        rules=(rule,),
        limiter=InMemoryRateLimiter(),
        enabled=True,
        trusted_proxy_hosts=trusted_proxy_hosts,
    )
    return TestClient(app)


def test_rate_limit_returns_429_with_retry_after_for_matching_path():
    client = make_limited_client(
        RateLimitRule(name="chat", paths=("/api/chat",), methods=frozenset({"POST"}), exact=True, limit=2, window_seconds=60)
    )

    assert client.post("/api/chat").status_code == 200
    assert client.post("/api/chat").status_code == 200
    response = client.post("/api/chat")

    assert response.status_code == 429
    assert response.json() == {"detail": "rate limit exceeded", "scope": "chat"}
    assert int(response.headers["Retry-After"]) > 0


def test_rate_limit_ignores_unmatched_paths():
    client = make_limited_client(
        RateLimitRule(name="chat", paths=("/api/chat",), methods=frozenset({"POST"}), exact=True, limit=1, window_seconds=60)
    )

    assert client.get("/api/health").status_code == 200
    assert client.get("/api/health").status_code == 200


def test_dashboard_prefixes_share_external_api_bucket_per_ip():
    client = make_limited_client(
        RateLimitRule(name="dashboard_external_api", paths=("/api/weather",), limit=1, window_seconds=60)
    )

    assert client.get("/api/weather", headers={"x-forwarded-for": "203.0.113.10"}).status_code == 200
    blocked = client.get("/api/weather", headers={"x-forwarded-for": "203.0.113.10"})
    other_ip = client.get("/api/weather", headers={"x-forwarded-for": "203.0.113.11"})

    assert blocked.status_code == 429
    assert other_ip.status_code == 200


def test_forwarded_for_spoof_prefix_cannot_reset_proxy_observed_ip_budget():
    client = make_limited_client(
        RateLimitRule(name="dashboard_external_api", paths=("/api/weather",), limit=1, window_seconds=60)
    )

    first = client.get(
        "/api/weather",
        headers={"x-forwarded-for": "198.51.100.10, 203.0.113.50"},
    )
    blocked = client.get(
        "/api/weather",
        headers={"x-forwarded-for": "198.51.100.11, 203.0.113.50"},
    )

    assert first.status_code == 200
    assert blocked.status_code == 429


def test_untrusted_peer_cannot_select_bucket_with_forwarded_header():
    client = make_limited_client(
        RateLimitRule(name="dashboard_external_api", paths=("/api/weather",), limit=1, window_seconds=60),
        trusted_proxy_hosts=(),
    )

    first = client.get("/api/weather", headers={"x-forwarded-for": "198.51.100.1"})
    blocked = client.get("/api/weather", headers={"x-forwarded-for": "198.51.100.2"})

    assert first.status_code == 200
    assert blocked.status_code == 429


def test_scienceon_uses_its_own_search_bucket():
    client = make_limited_client(
        RateLimitRule(
            name="scienceon",
            paths=("/api/scienceon/search",),
            methods=frozenset({"GET"}),
            exact=True,
            limit=1,
            window_seconds=60,
        )
    )

    first = client.get("/api/scienceon/search", headers={"x-forwarded-for": "203.0.113.10"})
    blocked = client.get("/api/scienceon/search", headers={"x-forwarded-for": "203.0.113.10"})

    assert first.status_code == 404
    assert blocked.status_code == 429
    assert blocked.json()["scope"] == "scienceon"


def test_signed_session_rotation_cannot_reset_same_ip_budget():
    client = make_limited_client(
        RateLimitRule(
            name="scienceon",
            paths=("/api/scienceon/search",),
            methods=frozenset({"GET"}),
            exact=True,
            identity_mode="ip_and_actor",
            limit=1,
            window_seconds=60,
        )
    )
    ip_headers = {"x-forwarded-for": "203.0.113.20"}
    first_headers = {**ip_headers, "cookie": f"{SESSION_COOKIE_NAME}={issue_session_token()}"}
    rotated_headers = {**ip_headers, "cookie": f"{SESSION_COOKIE_NAME}={issue_session_token()}"}

    first = client.get("/api/scienceon/search", headers=first_headers)
    blocked_after_rotation = client.get("/api/scienceon/search", headers=rotated_headers)

    assert first.status_code == 404
    assert blocked_after_rotation.status_code == 429


def test_global_provider_budget_covers_different_ips():
    client = make_limited_client(
        RateLimitRule(
            name="scienceon",
            paths=("/api/scienceon/search",),
            methods=frozenset({"GET"}),
            exact=True,
            limit=10,
            global_limit=2,
            window_seconds=60,
        )
    )

    assert client.get("/api/scienceon/search", headers={"x-forwarded-for": "203.0.113.31"}).status_code == 404
    assert client.get("/api/scienceon/search", headers={"x-forwarded-for": "203.0.113.32"}).status_code == 404
    blocked = client.get("/api/scienceon/search", headers={"x-forwarded-for": "203.0.113.33"})

    assert blocked.status_code == 429
    assert blocked.json()["scope"] == "scienceon"


def test_limiter_sweeps_expired_identities_and_enforces_capacity():
    now = [0.0]
    limiter = InMemoryRateLimiter(clock=lambda: now[0], max_identities=4, sweep_every=1)

    for index in range(4):
        assert limiter.check(f"ip:{index}", limit=1, window_seconds=60)[0]
    assert limiter.identity_count == 4

    now[0] = 61.0
    assert limiter.check("ip:fresh", limit=1, window_seconds=60)[0]
    assert limiter.identity_count == 1

    for index in range(20):
        assert limiter.check(f"ip:new:{index}", limit=1, window_seconds=60)[0]
    assert limiter.identity_count == 4


def test_default_rules_protect_session_issuance_and_scienceon_detail():
    assert any(
        rule.name == "session" and rule.matches(method="GET", path="/api/session")
        for rule in DEFAULT_RATE_LIMIT_RULES
    )
    assert any(
        rule.name == "scienceon" and rule.matches(method="GET", path="/api/scienceon/detail/0123456789abcdef0123456789abcdef")
        for rule in DEFAULT_RATE_LIMIT_RULES
    )


def test_cost_bearing_default_rules_bind_both_ip_and_signed_session():
    modes = {
        rule.name: rule.identity_mode
        for rule in DEFAULT_RATE_LIMIT_RULES
        if rule.name in {"chat", "audio", "dashboard_external_api"}
    }

    assert modes == {
        "chat": "ip_and_actor",
        "audio": "ip_and_actor",
        "dashboard_external_api": "ip_and_actor",
    }
