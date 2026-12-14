from fastapi import FastAPI, Request, Response
from fastapi.testclient import TestClient

from backend.auth import session as session_module
from backend.auth.session import (
    SECURE_SESSION_COOKIE_NAME,
    SESSION_COOKIE_NAME,
    SessionCookieMigrationMiddleware,
    ensure_session,
    issue_session_token,
    require_session_user_id,
    user_id_from_session_token,
)
from backend.security.rate_limit import (
    InMemoryRateLimiter,
    RateLimitMiddleware,
    RateLimitRule,
)


def make_app() -> FastAPI:
    app = FastAPI()

    @app.get("/api/session")
    async def get_session(request: Request, response: Response):
        return {"user_id": ensure_session(request, response)}

    @app.get("/api/whoami")
    async def whoami(request: Request):
        return {"user_id": require_session_user_id(request)}

    app.add_middleware(SessionCookieMigrationMiddleware)
    return app


def https_client() -> TestClient:
    return TestClient(make_app(), base_url="https://testserver")


def _set_cookies(response) -> list[str]:
    return response.headers.get_list("set-cookie")


def _cookie(set_cookies: list[str], name: str) -> str | None:
    return next((value for value in set_cookies if value.startswith(f"{name}=")), None)


def test_legacy_only_cookie_is_migrated_with_same_user_id():
    token = issue_session_token()
    expected_user = user_id_from_session_token(token)
    client = https_client()

    response = client.get("/api/whoami", headers={"cookie": f"{SESSION_COOKIE_NAME}={token}"})

    assert response.status_code == 200
    assert response.json()["user_id"] == expected_user
    set_cookies = _set_cookies(response)
    new_cookie = _cookie(set_cookies, SECURE_SESSION_COOKIE_NAME)
    assert new_cookie is not None
    assert new_cookie.startswith(f"{SECURE_SESSION_COOKIE_NAME}={token};")
    lowered = new_cookie.lower()
    assert "secure" in lowered and "httponly" in lowered and "path=/" in lowered
    assert "samesite=lax" in lowered and "domain" not in lowered
    assert f"max-age={session_module.SESSION_MAX_AGE_SECONDS}" in lowered
    legacy_cleared = _cookie(set_cookies, SESSION_COOKIE_NAME)
    assert legacy_cleared is not None
    assert "max-age=0" in legacy_cleared.lower() and "path=/" in legacy_cleared.lower()
    assert "domain" not in legacy_cleared.lower()

    # 다음 요청은 새 이름만으로 같은 사용자다(대화 소유 유지).
    follow = client.get("/api/whoami", headers={"cookie": f"{SECURE_SESSION_COOKIE_NAME}={token}"})
    assert follow.json()["user_id"] == expected_user
    assert _set_cookies(follow) == []


def test_session_endpoint_does_not_rotate_valid_legacy_session():
    token = issue_session_token()
    response = https_client().get("/api/session", headers={"cookie": f"{SESSION_COOKIE_NAME}={token}"})

    assert response.json()["user_id"] == user_id_from_session_token(token)
    set_cookies = _set_cookies(response)
    issued = [c for c in set_cookies if c.startswith(f"{SECURE_SESSION_COOKIE_NAME}=")]
    assert len(issued) == 1
    assert issued[0].startswith(f"{SECURE_SESSION_COOKIE_NAME}={token};")


def test_new_cookie_only_works_without_set_cookie():
    token = issue_session_token()
    response = https_client().get("/api/whoami", headers={"cookie": f"{SECURE_SESSION_COOKIE_NAME}={token}"})

    assert response.status_code == 200
    assert response.json()["user_id"] == user_id_from_session_token(token)
    assert _set_cookies(response) == []


def test_both_present_prefers_new_cookie_and_clears_legacy():
    new_token = issue_session_token()
    tossed_legacy = issue_session_token()
    response = https_client().get(
        "/api/whoami",
        headers={"cookie": f"{SESSION_COOKIE_NAME}={tossed_legacy}; {SECURE_SESSION_COOKIE_NAME}={new_token}"},
    )

    assert response.json()["user_id"] == user_id_from_session_token(new_token)
    set_cookies = _set_cookies(response)
    assert _cookie(set_cookies, SECURE_SESSION_COOKIE_NAME) is None  # 새 쿠키는 건드리지 않는다
    assert "max-age=0" in (_cookie(set_cookies, SESSION_COOKIE_NAME) or "").lower()


def test_invalid_new_cookie_is_not_overridden_by_valid_legacy():
    legacy = issue_session_token()
    response = https_client().get(
        "/api/whoami",
        headers={"cookie": f"{SESSION_COOKIE_NAME}={legacy}; {SECURE_SESSION_COOKIE_NAME}=v1.bad.sig"},
    )
    assert response.status_code == 401


def test_tampered_legacy_cookie_is_rejected_and_not_migrated():
    token = issue_session_token()
    version, session_id, signature = token.split(".")
    tampered = f"{version}.{session_id[:-1]}{'A' if session_id[-1] != 'A' else 'B'}.{signature}"
    client = https_client()

    response = client.get("/api/whoami", headers={"cookie": f"{SESSION_COOKIE_NAME}={tampered}"})

    assert response.status_code == 401
    set_cookies = _set_cookies(response)
    assert _cookie(set_cookies, SECURE_SESSION_COOKIE_NAME) is None
    assert "max-age=0" in (_cookie(set_cookies, SESSION_COOKIE_NAME) or "").lower()

    # /api/session은 새 세션을 새 이름으로 발급한다(위조 토큰을 옮기지 않는다).
    issued = client.get("/api/session", headers={"cookie": f"{SESSION_COOKIE_NAME}={tampered}"})
    new_cookie = _cookie(_set_cookies(issued), SECURE_SESSION_COOKIE_NAME)
    assert new_cookie is not None and tampered not in new_cookie
    assert issued.json()["user_id"] != user_id_from_session_token(token)


def test_plain_http_keeps_legacy_name_and_does_not_migrate():
    client = TestClient(make_app())  # http://testserver

    issued = client.get("/api/session")
    set_cookies = _set_cookies(issued)
    legacy = _cookie(set_cookies, SESSION_COOKIE_NAME)
    assert legacy is not None
    assert _cookie(set_cookies, SECURE_SESSION_COOKIE_NAME) is None
    assert "secure" not in legacy.lower()

    token = issue_session_token()
    response = TestClient(make_app()).get("/api/whoami", headers={"cookie": f"{SESSION_COOKIE_NAME}={token}"})
    assert response.json()["user_id"] == user_id_from_session_token(token)
    assert _set_cookies(response) == []


def test_https_new_session_is_issued_under_host_prefix():
    client = https_client()
    issued = client.get("/api/session")
    new_cookie = _cookie(_set_cookies(issued), SECURE_SESSION_COOKIE_NAME)
    assert new_cookie is not None and "secure" in new_cookie.lower()
    token = new_cookie.split(";", 1)[0].split("=", 1)[1]
    assert issued.json()["user_id"] == user_id_from_session_token(token)


def test_forwarded_proto_https_counts_as_secure():
    token = issue_session_token()
    response = TestClient(make_app()).get(
        "/api/whoami",
        headers={"cookie": f"{SESSION_COOKIE_NAME}={token}", "x-forwarded-proto": "https"},
    )
    assert _cookie(_set_cookies(response), SECURE_SESSION_COOKIE_NAME) is not None


def test_legacy_cookie_can_be_switched_off(monkeypatch):
    monkeypatch.setattr(session_module.settings, "orfa_session_accept_legacy_cookie", False)
    token = issue_session_token()
    response = https_client().get("/api/whoami", headers={"cookie": f"{SESSION_COOKIE_NAME}={token}"})

    assert response.status_code == 401
    set_cookies = _set_cookies(response)
    assert _cookie(set_cookies, SECURE_SESSION_COOKIE_NAME) is None
    assert "max-age=0" in (_cookie(set_cookies, SESSION_COOKIE_NAME) or "").lower()


def test_rate_limit_reads_host_prefixed_session_cookie():
    rule = RateLimitRule(name="t", paths=("/api/whoami",), limit=1, window_seconds=60)
    middleware = RateLimitMiddleware(make_app(), rules=(rule,), limiter=InMemoryRateLimiter())
    token = issue_session_token()
    scope = {
        "type": "http",
        "headers": [(b"cookie", f"{SECURE_SESSION_COOKIE_NAME}={token}".encode())],
        "client": ("203.0.113.5", 1),
    }
    buckets = middleware._buckets_for(scope, rule)
    assert buckets[0][0] == f"t:user:{user_id_from_session_token(token)}"
