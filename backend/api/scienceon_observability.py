"""Bounded ScienceON metrics and an optional Redis-shared provider quota."""

from __future__ import annotations

import logging
import threading
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any

from redis import Redis

from backend.security.rate_limit import InMemoryRateLimiter

logger = logging.getLogger(__name__)

_PROVIDER_QUOTA_SCRIPT = """
local now = redis.call('TIME')[1]
local window = tonumber(ARGV[2])
local bucket = math.floor(now / window)
local key = KEYS[1] .. ':' .. bucket
local current = redis.call('INCR', key)
if current == 1 then
  redis.call('EXPIRE', key, window)
end
local ttl = redis.call('TTL', key)
if current <= tonumber(ARGV[1]) then
  return {1, 0, current}
end
if ttl < 1 then ttl = 1 end
return {0, ttl, current}
"""

_ALLOWED_OPERATIONS = frozenset({"search", "browse"})
_ALLOWED_OUTCOMES = frozenset(
    {
        "cache_hit",
        "success",
        "auth_error",
        "rate_limit",
        "timeout",
        "connection_error",
        "http_error",
        "malformed_response",
        "provider_error",
    }
)
_LATENCY_BUCKETS = (
    (0.1, "le_100ms"),
    (0.25, "le_250ms"),
    (0.5, "le_500ms"),
    (1.0, "le_1s"),
    (2.5, "le_2500ms"),
    (5.0, "le_5s"),
    (10.0, "le_10s"),
    (float("inf"), "gt_10s"),
)
_METRIC_OPERATIONS = _ALLOWED_OPERATIONS | {"other"}
_METRIC_OUTCOMES = _ALLOWED_OUTCOMES | {"other"}
_ALLOWED_METRIC_FIELDS = frozenset(
    {
        *(
            f"requests:{operation}:{outcome}"
            for operation in _METRIC_OPERATIONS
            for outcome in _METRIC_OUTCOMES
        ),
        *(
            f"latency:{operation}:{label}"
            for operation in _METRIC_OPERATIONS
            for _, label in _LATENCY_BUCKETS
        ),
    }
)


class ScienceOnObservability:
    """Protect the provider quota and record only fixed-cardinality metrics."""

    def __init__(
        self,
        *,
        redis_url: str,
        provider_limit: int,
        redis_client: Any | None = None,
    ) -> None:
        self.redis_url = redis_url.strip()
        self.provider_limit = max(1, int(provider_limit))
        self._redis = redis_client
        if self.redis_url and self._redis is None:
            self._redis = Redis.from_url(
                self.redis_url,
                decode_responses=True,
                socket_connect_timeout=0.5,
                socket_timeout=0.5,
                health_check_interval=30,
            )
        self._memory_budget = InMemoryRateLimiter()
        self._metrics: Counter[str] = Counter()
        self._metrics_lock = threading.Lock()

    @property
    def shared(self) -> bool:
        return self._redis is not None

    def consume_provider_budget(self, *, limit: int | None = None) -> tuple[bool, int]:
        active_limit = self.provider_limit if limit is None else max(1, int(limit))
        if self._redis is None:
            return self._memory_budget.check(
                "scienceon:provider",
                limit=active_limit,
                window_seconds=60,
            )
        try:
            result = self._redis.eval(
                _PROVIDER_QUOTA_SCRIPT,
                1,
                "orfa:scienceon:provider-quota",
                active_limit,
                60,
            )
            return bool(int(result[0])), min(60, max(0, int(result[1])))
        except Exception as exc:  # Redis is optional, but quota protection must fail closed.
            logger.error("ScienceON shared quota unavailable: %s", type(exc).__name__)
            return False, 5

    def record(
        self,
        operation: str,
        outcome: str,
        *,
        duration_seconds: float | None = None,
    ) -> None:
        safe_operation = operation if operation in _ALLOWED_OPERATIONS else "other"
        safe_outcome = outcome if outcome in _ALLOWED_OUTCOMES else "other"
        fields = [f"requests:{safe_operation}:{safe_outcome}"]
        if duration_seconds is not None:
            duration = max(0.0, float(duration_seconds))
            bucket = next(label for upper, label in _LATENCY_BUCKETS if duration <= upper)
            fields.append(f"latency:{safe_operation}:{bucket}")

        with self._metrics_lock:
            self._metrics.update(fields)

        if self._redis is None:
            return
        key = self._metrics_key(datetime.now(timezone.utc))
        try:
            pipe = self._redis.pipeline(transaction=False)
            for field in fields:
                pipe.hincrby(key, field, 1)
            pipe.expire(key, 8 * 24 * 60 * 60)
            pipe.execute()
        except Exception as exc:  # Metrics must never block a user request.
            logger.warning("ScienceON shared metrics unavailable: %s", type(exc).__name__)

    def local_snapshot(self) -> dict[str, int]:
        with self._metrics_lock:
            return dict(self._metrics)

    def backend_status(self) -> dict[str, object]:
        if self._redis is None:
            return {"status": "ok", "backend": "memory", "shared": False}
        try:
            self._redis.ping()
        except Exception as exc:
            logger.error("ScienceON Redis health check failed: %s", type(exc).__name__)
            return {"status": "error", "backend": "redis", "shared": True}
        return {"status": "ok", "backend": "redis", "shared": True}

    def shared_snapshot(self, *, hours: int = 24) -> dict[str, int]:
        if self._redis is None:
            return self.local_snapshot()
        count = min(168, max(1, int(hours)))
        now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
        keys = [self._metrics_key(now - timedelta(hours=offset)) for offset in range(count)]
        try:
            pipe = self._redis.pipeline(transaction=False)
            for key in keys:
                pipe.hgetall(key)
            rows = pipe.execute()
        except Exception as exc:
            logger.error("ScienceON shared metrics read failed: %s", type(exc).__name__)
            return {}
        aggregate: Counter[str] = Counter()
        for row in rows:
            for field, value in dict(row).items():
                if field in _ALLOWED_METRIC_FIELDS:
                    try:
                        aggregate[field] += int(value)
                    except (TypeError, ValueError):
                        continue
        return dict(sorted(aggregate.items()))

    def reset_local(self) -> None:
        self._memory_budget.clear()
        with self._metrics_lock:
            self._metrics.clear()

    @staticmethod
    def _metrics_key(moment: datetime) -> str:
        return f"orfa:scienceon:metrics:{moment.strftime('%Y%m%d%H')}"
