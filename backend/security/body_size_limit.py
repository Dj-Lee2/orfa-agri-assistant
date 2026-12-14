"""ASGI request body size guard for public ORFA endpoints."""

from __future__ import annotations

from collections.abc import Mapping

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

_MUTATING_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


class _RequestBodyTooLarge(Exception):
    pass


class BodySizeLimitMiddleware:
    """Reject oversized mutating requests before framework body parsing.

    Content-Length is only an early hint. The ASGI stream is accumulated up to the
    same limit so chunked bodies and dishonest length headers cannot bypass it.
    """

    def __init__(
        self,
        app: ASGIApp,
        *,
        default_limit: int,
        path_limits: Mapping[str, int] | None = None,
    ) -> None:
        self.app = app
        self.default_limit = default_limit
        self.path_limits = dict(path_limits or {})

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope.get("method") not in _MUTATING_METHODS:
            await self.app(scope, receive, send)
            return

        limit = self._limit_for_path(str(scope.get("path") or ""))
        content_length = self._content_length(scope)
        if content_length is not None and content_length > limit:
            response = JSONResponse(
                {"detail": "Request body too large", "max_body_bytes": limit},
                status_code=413,
            )
            await response(scope, receive, send)
            return

        received = 0
        response_started = False

        async def limited_receive():
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body") or b"")
                if received > limit:
                    raise _RequestBodyTooLarge
            return message

        async def tracked_send(message):
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, tracked_send)
        except _RequestBodyTooLarge:
            if response_started:
                raise
            response = JSONResponse(
                {"detail": "Request body too large", "max_body_bytes": limit},
                status_code=413,
            )
            await response(scope, receive, send)

    def _limit_for_path(self, path: str) -> int:
        for prefix, limit in self.path_limits.items():
            if path.startswith(prefix):
                return limit
        return self.default_limit

    @staticmethod
    def _content_length(scope: Scope) -> int | None:
        for name, value in scope.get("headers") or []:
            if name == b"content-length":
                try:
                    return int(value.decode("ascii"))
                except ValueError:
                    return None
        return None
