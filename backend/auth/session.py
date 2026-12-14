"""Server-issued ORFA anonymous session tokens.

The chat history boundary must not trust a browser-supplied ``user_id``.  This
module issues an httpOnly cookie containing a signed random session id and
turns that server-verifiable token into the internal conversation owner id.

Cookie names: over https the cookie is ``__Host-orfa_session`` (Secure, Path=/,
no Domain), so a sibling ``*.orfa.shop`` host cannot overwrite it with a
``Domain=.orfa.shop`` cookie (cookie tossing).  Plain-http dev/tests keep the
legacy ``orfa_session`` name because browsers reject ``__Host-`` without Secure.
Existing browsers still hold the legacy cookie; ``SessionCookieMigrationMiddleware``
re-issues the SAME token under the new name (same session id → same user id,
so conversation ownership is kept) and expires the legacy cookie.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from http.cookies import SimpleCookie
from typing import Final

from fastapi import HTTPException, Request, Response
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from backend.config import settings

# Legacy / plain-http name. Kept under this constant name for existing readers.
SESSION_COOKIE_NAME: Final = "orfa_session"
# https name. __Host- = must be Secure, Path=/ and have no Domain attribute.
SECURE_SESSION_COOKIE_NAME: Final = "__Host-orfa_session"
SESSION_HEADER_NAME: Final = "x-orfa-session"
SESSION_MAX_AGE_SECONDS: Final = 60 * 60 * 24 * 180
_SESSION_VERSION: Final = "v1"


def _urlsafe_b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _urlsafe_b64decode(value: str) -> bytes:
    padding = "=" * (-len(value) % 4)
    return base64.urlsafe_b64decode((value + padding).encode("ascii"))


def _session_secret() -> bytes:
    explicit = getattr(settings, "orfa_session_secret", "") or ""
    secret = explicit or settings.openai_api_key
    if not secret:
        raise RuntimeError("ORFA session secret is not configured")
    return secret.encode("utf-8")


def _sign(session_id: str) -> str:
    digest = hmac.new(_session_secret(), session_id.encode("utf-8"), hashlib.sha256).digest()
    return _urlsafe_b64(digest)


def issue_session_token() -> str:
    """Create a signed opaque session token for a browser device."""
    session_id = secrets.token_urlsafe(32)
    return f"{_SESSION_VERSION}.{session_id}.{_sign(session_id)}"


def user_id_from_session_token(token: str) -> str | None:
    """Return stable internal user id when the token signature is valid."""
    try:
        version, session_id, signature = (token or "").split(".", 2)
    except ValueError:
        return None
    if version != _SESSION_VERSION or not session_id or not signature:
        return None

    expected = _sign(session_id)
    try:
        provided = _urlsafe_b64decode(signature)
        expected_bytes = _urlsafe_b64decode(expected)
    except Exception:
        return None
    if not hmac.compare_digest(provided, expected_bytes):
        return None

    digest = hashlib.sha256(session_id.encode("utf-8")).hexdigest()
    return f"orfa_session_{digest[:40]}"


def _accept_legacy_cookie() -> bool:
    return bool(getattr(settings, "orfa_session_accept_legacy_cookie", True))


def session_token_from_cookies(cookies: dict[str, str]) -> str:
    """Pick the session token from parsed cookies: ``__Host-`` first, legacy second.

    If the ``__Host-`` cookie is present it wins even when it is invalid, so a
    tossed legacy cookie can never override a browser's real session.
    """
    secure_token = cookies.get(SECURE_SESSION_COOKIE_NAME, "")
    if secure_token:
        return secure_token
    if _accept_legacy_cookie():
        return cookies.get(SESSION_COOKIE_NAME, "")
    return ""


def session_token_from_cookie_header(cookie_header: str) -> str:
    """Same as ``session_token_from_cookies`` for a raw ``Cookie`` header."""
    return session_token_from_cookies(_parse_cookie_header(cookie_header))


def _parse_cookie_header(cookie_header: str) -> dict[str, str]:
    cookies: dict[str, str] = {}
    for part in (cookie_header or "").split(";"):
        name, sep, value = part.strip().partition("=")
        if sep and name and name not in cookies:
            cookies[name] = value.strip().strip('"')
    return cookies


def _token_from_request(request: Request) -> str:
    cookie_token = session_token_from_cookies(request.cookies)
    if cookie_token:
        return cookie_token

    header_token = request.headers.get(SESSION_HEADER_NAME, "")
    if header_token:
        return header_token.strip()

    auth = request.headers.get("authorization", "")
    scheme, _, value = auth.partition(" ")
    if scheme.lower() == "bearer" and value:
        return value.strip()
    return ""


def require_session_user_id(request: Request) -> str:
    """Resolve the conversation owner from a server-issued signed token."""
    user_id = user_id_from_session_token(_token_from_request(request))
    if not user_id:
        raise HTTPException(status_code=401, detail="chat session required")
    return user_id


def _scheme_is_secure(forwarded_proto: str, scheme: str) -> bool:
    return ((forwarded_proto.split(",", 1)[0].strip() or scheme).lower()) == "https"


def _cookie_secure(request: Request) -> bool:
    return _scheme_is_secure(request.headers.get("x-forwarded-proto", ""), request.url.scheme)


def session_cookie_name(secure: bool) -> str:
    return SECURE_SESSION_COOKIE_NAME if secure else SESSION_COOKIE_NAME


def _session_cookie_header(token: str, *, secure: bool) -> str:
    cookie: SimpleCookie = SimpleCookie()
    name = session_cookie_name(secure)
    cookie[name] = token
    morsel = cookie[name]
    morsel["max-age"] = SESSION_MAX_AGE_SECONDS
    morsel["path"] = "/"
    morsel["httponly"] = True
    morsel["samesite"] = "lax"
    if secure:
        morsel["secure"] = True
    return morsel.OutputString()


def _expire_legacy_cookie_header(*, secure: bool) -> str:
    # ORFA never set a Domain attribute (git history), so host-only Path=/ clears it.
    parts = [f"{SESSION_COOKIE_NAME}=\"\"", "Max-Age=0", "Path=/", "HttpOnly", "SameSite=lax"]
    if secure:
        parts.append("Secure")
    return "; ".join(parts)


def set_session_cookie(response: Response, token: str, request: Request) -> None:
    response.headers.append("set-cookie", _session_cookie_header(token, secure=_cookie_secure(request)))


def ensure_session(request: Request, response: Response) -> str:
    """Validate the current cookie or issue a new one, returning internal user id."""
    token = _token_from_request(request)
    user_id = user_id_from_session_token(token)
    if user_id:
        return user_id

    token = issue_session_token()
    set_session_cookie(response, token, request)
    user_id = user_id_from_session_token(token)
    if not user_id:  # Defensive: should never happen for self-issued token.
        raise HTTPException(status_code=500, detail="chat session unavailable")
    return user_id


class SessionCookieMigrationMiddleware:
    """Move https browsers from ``orfa_session`` to ``__Host-orfa_session``.

    Only on https requests (``__Host-`` needs Secure):
    - legacy only and valid → re-issue the same token as ``__Host-orfa_session``
      (identical session id → identical user id) and expire the legacy cookie;
    - legacy present otherwise (``__Host-`` already there, or legacy invalid) →
      just expire the legacy cookie.
    The endpoint's own Set-Cookie (``ensure_session``) is kept; this middleware
    only appends headers.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = {key.decode("latin-1").lower(): value.decode("latin-1") for key, value in scope.get("headers", [])}
        secure = _scheme_is_secure(headers.get("x-forwarded-proto", ""), str(scope.get("scheme") or "http"))
        cookies = _parse_cookie_header(headers.get("cookie", ""))
        legacy_token = cookies.get(SESSION_COOKIE_NAME, "")
        if not secure or not legacy_token:
            await self.app(scope, receive, send)
            return

        extra: list[str] = []
        if (
            not cookies.get(SECURE_SESSION_COOKIE_NAME)
            and _accept_legacy_cookie()
            and user_id_from_session_token(legacy_token)
        ):
            extra.append(_session_cookie_header(legacy_token, secure=True))
        extra.append(_expire_legacy_cookie_header(secure=True))

        async def send_with_migration(message: Message) -> None:
            if message["type"] == "http.response.start":
                response_headers = MutableHeaders(scope=message)
                existing = " ".join(response_headers.getlist("set-cookie"))
                for value in extra:
                    # ensure_session already issued a fresh __Host- cookie → don't overwrite it.
                    if value.startswith(f"{SECURE_SESSION_COOKIE_NAME}=") and f"{SECURE_SESSION_COOKIE_NAME}=" in existing:
                        continue
                    response_headers.append("set-cookie", value)
            await send(message)

        await self.app(scope, receive, send_with_migration)
