"""Small in-process rate limiter for public ORFA API cost/quota protection."""

from __future__ import annotations

import ipaddress
import math
import time
from collections import OrderedDict, deque
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from threading import Lock

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from backend.auth.session import (
    SESSION_HEADER_NAME,
    session_token_from_cookie_header,
    user_id_from_session_token,
)
from backend.config import settings


@dataclass(frozen=True)
class RateLimitRule:
    name: str
    paths: tuple[str, ...]
    limit: int
    window_seconds: int
    methods: frozenset[str] | None = None
    exact: bool = False
    # actor: signed session OR IP (legacy/default)
    # ip_and_actor: always IP, plus signed session when available
    # ip: IP only (session issuance must not be reset by new cookies)
    identity_mode: str = "actor"
    global_limit: int | None = None

    def __post_init__(self) -> None:
        if self.identity_mode not in {"actor", "ip_and_actor", "ip"}:
            raise ValueError("unsupported rate-limit identity mode")

    def matches(self, *, method: str, path: str) -> bool:
        if self.methods and method.upper() not in self.methods:
            return False
        if self.exact:
            return path in self.paths
        return any(path == prefix or path.startswith(f"{prefix}/") for prefix in self.paths)


DEFAULT_RATE_LIMIT_RULES: tuple[RateLimitRule, ...] = (
    RateLimitRule(
        name="session",
        paths=("/api/session",),
        methods=frozenset({"GET"}),
        exact=True,
        identity_mode="ip",
        limit=settings.rate_limit_session_per_minute,
        window_seconds=60,
    ),
    RateLimitRule(
        # CSP 위반 보고(브라우저가 자동으로 보냄) — 로그 한 줄씩만 남기므로 IP당·전체 상한으로 로그 폭주를 막는다.
        name="csp_report",
        paths=("/api/csp-report",),
        methods=frozenset({"POST"}),
        exact=True,
        identity_mode="ip",
        limit=30,
        window_seconds=60,
        global_limit=300,
    ),
    RateLimitRule(
        name="chat",
        paths=("/api/chat",),
        methods=frozenset({"POST"}),
        exact=True,
        identity_mode="ip_and_actor",
        limit=settings.rate_limit_chat_per_minute,
        window_seconds=60,
    ),
    RateLimitRule(
        name="audio",
        # STT(transcribe)와 TTS(speech)는 같은 OpenAI 비용 버킷을 공유한다.
        paths=("/api/audio/transcribe", "/api/audio/speech"),
        methods=frozenset({"POST"}),
        exact=True,
        identity_mode="ip_and_actor",
        limit=settings.rate_limit_audio_per_minute,
        window_seconds=60,
    ),
    RateLimitRule(
        name="dashboard_external_api",
        paths=(
            "/api/price",
            "/api/weather",
            "/api/crop",
            "/api/pest",
            "/api/farm-work",
            "/api/address",
            "/api/soil",
            "/api/fertilizer",
            "/api/organic",
        ),
        identity_mode="ip_and_actor",
        limit=settings.rate_limit_dashboard_per_minute,
        window_seconds=60,
    ),
    RateLimitRule(
        name="scienceon",
        paths=("/api/scienceon/search",),
        methods=frozenset({"GET"}),
        exact=True,
        identity_mode="ip_and_actor",
        limit=settings.rate_limit_scienceon_per_minute,
        window_seconds=60,
    ),
    RateLimitRule(
        name="scienceon",
        paths=("/api/scienceon/detail",),
        methods=frozenset({"GET"}),
        identity_mode="ip_and_actor",
        limit=settings.rate_limit_scienceon_per_minute,
        window_seconds=60,
    ),
)


class InMemoryRateLimiter:
    """Bounded atomic sliding-window limiter for related identity buckets."""

    def __init__(
        self,
        *,
        clock: Callable[[], float] = time.monotonic,
        max_identities: int = 10_000,
        sweep_every: int = 64,
    ) -> None:
        if max_identities < 4:
            raise ValueError("max_identities must be at least 4")
        if sweep_every <= 0:
            raise ValueError("sweep_every must be positive")
        self._clock = clock
        self._max_identities = max_identities
        self._sweep_every = sweep_every
        self._operations = 0
        self._hits: OrderedDict[str, deque[float]] = OrderedDict()
        self._windows: dict[str, int] = {}
        self._lock = Lock()

    def check(self, key: str, *, limit: int, window_seconds: int, now: float | None = None) -> tuple[bool, int]:
        return self.check_many(((key, limit, window_seconds),), now=now)

    def check_many(
        self,
        buckets: Iterable[tuple[str, int, int]],
        *,
        now: float | None = None,
    ) -> tuple[bool, int]:
        current = self._clock() if now is None else now
        specs = [(key, max(1, limit), max(1, window)) for key, limit, window in buckets]
        if not specs:
            return True, 0

        with self._lock:
            self._operations += 1
            if self._operations % self._sweep_every == 0 or len(self._hits) >= self._max_identities:
                self._sweep_expired(current)

            blocked_retry_after: list[int] = []
            for key, limit, window_seconds in specs:
                hits = self._hits.get(key)
                if hits is None:
                    continue
                self._prune_hits(hits, current=current, window_seconds=window_seconds)
                if not hits:
                    self._remove_key(key)
                    continue
                self._windows[key] = window_seconds
                self._hits.move_to_end(key)
                if len(hits) >= limit:
                    blocked_retry_after.append(
                        max(1, math.ceil(window_seconds - (current - hits[0])))
                    )

            if blocked_retry_after:
                return False, max(blocked_retry_after)

            protected = {key for key, _, _ in specs}
            new_keys = {key for key in protected if key not in self._hits}
            self._reserve_capacity(len(new_keys), protected=protected)

            for key, _, window_seconds in specs:
                hits = self._hits.get(key)
                if hits is None:
                    hits = deque()
                    self._hits[key] = hits
                hits.append(current)
                self._windows[key] = window_seconds
                self._hits.move_to_end(key)
            return True, 0

    @property
    def identity_count(self) -> int:
        with self._lock:
            return len(self._hits)

    def clear(self) -> None:
        with self._lock:
            self._hits.clear()
            self._windows.clear()
            self._operations = 0

    def _sweep_expired(self, current: float) -> None:
        for key in list(self._hits):
            hits = self._hits.get(key)
            if hits is None:
                continue
            self._prune_hits(
                hits,
                current=current,
                window_seconds=self._windows.get(key, 60),
            )
            if not hits:
                self._remove_key(key)

    @staticmethod
    def _prune_hits(hits: deque[float], *, current: float, window_seconds: int) -> None:
        cutoff = current - window_seconds
        while hits and hits[0] <= cutoff:
            hits.popleft()

    def _reserve_capacity(self, new_count: int, *, protected: set[str]) -> None:
        while len(self._hits) + new_count > self._max_identities:
            victim = next((key for key in self._hits if key not in protected), None)
            if victim is None:
                raise RuntimeError("rate-limit identity capacity is smaller than one request")
            self._remove_key(victim)

    def _remove_key(self, key: str) -> None:
        self._hits.pop(key, None)
        self._windows.pop(key, None)


class RateLimitMiddleware:
    def __init__(
        self,
        app: ASGIApp,
        rules: Iterable[RateLimitRule] = DEFAULT_RATE_LIMIT_RULES,
        limiter: InMemoryRateLimiter | None = None,
        enabled: bool | None = None,
        trusted_proxy_hosts: Iterable[str] | None = None,
    ) -> None:
        self.app = app
        self.rules = tuple(rules)
        self.limiter = limiter or InMemoryRateLimiter()
        self.enabled = settings.rate_limit_enabled if enabled is None else enabled
        configured_proxies = (
            settings.rate_limit_trusted_proxy_hosts.split(",")
            if trusted_proxy_hosts is None
            else trusted_proxy_hosts
        )
        self.trusted_proxy_hosts = frozenset(
            normalized
            for value in configured_proxies
            if (normalized := _normalize_host(str(value)))
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if not self.enabled or scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = str(scope.get("path") or "")
        method = str(scope.get("method") or "GET")
        rule = self._match_rule(method=method, path=path)
        if not rule:
            await self.app(scope, receive, send)
            return

        buckets = self._buckets_for(scope, rule)
        allowed, retry_after = self.limiter.check_many(buckets)
        if not allowed:
            response = JSONResponse(
                {"detail": "rate limit exceeded", "scope": rule.name},
                status_code=429,
                headers={"Retry-After": str(retry_after)},
            )
            await response(scope, receive, send)
            return

        await self.app(scope, receive, send)

    def _match_rule(self, *, method: str, path: str) -> RateLimitRule | None:
        for rule in self.rules:
            if rule.matches(method=method, path=path):
                return rule
        return None

    def _buckets_for(self, scope: Scope, rule: RateLimitRule) -> tuple[tuple[str, int, int], ...]:
        headers = _headers(scope)
        ip = _client_ip(scope, headers, trusted_proxy_hosts=self.trusted_proxy_hosts)
        token = session_token_from_cookie_header(headers.get("cookie", ""))
        if not token:
            token = headers.get(SESSION_HEADER_NAME, "")
        user_id = user_id_from_session_token(token) if token else None

        actors: list[str]
        if rule.identity_mode == "ip":
            actors = [f"ip:{ip}"]
        elif rule.identity_mode == "ip_and_actor":
            actors = [f"ip:{ip}"]
            if user_id:
                actors.append(f"user:{user_id}")
        else:
            actors = [f"user:{user_id}" if user_id else f"ip:{ip}"]

        buckets = [
            (f"{rule.name}:{actor}", max(1, rule.limit), max(1, rule.window_seconds))
            for actor in actors
        ]
        if rule.global_limit is not None:
            buckets.append(
                (
                    f"{rule.name}:global",
                    max(1, rule.global_limit),
                    max(1, rule.window_seconds),
                )
            )
        return tuple(buckets)


def _headers(scope: Scope) -> Mapping[str, str]:
    return {
        key.decode("latin-1").lower(): value.decode("latin-1")
        for key, value in scope.get("headers", [])
    }


def _client_ip(
    scope: Scope,
    headers: Mapping[str, str],
    *,
    trusted_proxy_hosts: frozenset[str],
) -> str:
    client = scope.get("client")
    peer = _normalize_host(str(client[0])) if isinstance(client, tuple) and client else "unknown"
    forwarded_for = headers.get("x-forwarded-for", "")
    if peer in trusted_proxy_hosts and forwarded_for:
        # Caddy sets or augments X-Forwarded-For. With exactly one trusted
        # immediate hop, the right-most valid address is what Caddy observed;
        # caller-supplied prefixes cannot select a fresh bucket.
        candidate = forwarded_for.rsplit(",", 1)[-1].strip()
        forwarded = _normalize_ip(candidate)
        if forwarded:
            return forwarded
    return peer


def _normalize_host(value: str) -> str:
    candidate = value.strip().casefold()
    return _normalize_ip(candidate) or candidate


def _normalize_ip(value: str) -> str:
    try:
        return str(ipaddress.ip_address(value.strip()))
    except ValueError:
        return ""
