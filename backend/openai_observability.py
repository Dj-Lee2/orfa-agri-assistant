"""Privacy-safe OpenAI request/usage observability with bounded Redis fields.

Never records prompts, completions, audio, filenames, user/session identifiers, or
provider error bodies. Request IDs are written only to operational logs for support
correlation; aggregate Redis fields remain fixed-cardinality.
"""
from __future__ import annotations

import logging
import re
import threading
import time
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any

from redis import Redis

from backend.config import settings

logger = logging.getLogger(__name__)

_ALLOWED_OPERATIONS = frozenset({"planner", "rerank", "answer", "embedding", "transcription", "speech"})
_ALLOWED_OUTCOMES = frozenset({"success", "error"})
_METRIC_NAMES = ("calls", "input_tokens", "output_tokens", "total_tokens", "input_units")
_ALLOWED_FIELDS = frozenset(
    f"{metric}:{operation}:{outcome}"
    for metric in _METRIC_NAMES
    for operation in (*sorted(_ALLOWED_OPERATIONS), "other")
    for outcome in _ALLOWED_OUTCOMES
)
_SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,160}$")
_SAFE_MODEL_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,100}$")
_PROVIDER_QUOTA_SCRIPT = """
local now = tonumber(redis.call('TIME')[1])
local minute = math.floor(now / 60)
local day = math.floor(now / 86400)
local request_key = KEYS[1] .. ':requests:' .. minute
local token_key = KEYS[1] .. ':tokens:' .. day
local speech_key = KEYS[1] .. ':speech-chars:' .. day
local transcription_key = KEYS[1] .. ':transcription-bytes:' .. day
local request_limit = tonumber(ARGV[1])
local request_cost = tonumber(ARGV[2])
local token_limit = tonumber(ARGV[3])
local token_cost = tonumber(ARGV[4])
local speech_limit = tonumber(ARGV[5])
local speech_cost = tonumber(ARGV[6])
local transcription_limit = tonumber(ARGV[7])
local transcription_cost = tonumber(ARGV[8])
local request_current = tonumber(redis.call('GET', request_key) or '0')
local token_current = tonumber(redis.call('GET', token_key) or '0')
local speech_current = tonumber(redis.call('GET', speech_key) or '0')
local transcription_current = tonumber(redis.call('GET', transcription_key) or '0')
if request_current + request_cost > request_limit then
  return {0, math.max(1, 60 - (now % 60))}
end
if token_current + token_cost > token_limit then
  return {0, math.max(1, 86400 - (now % 86400))}
end
if speech_current + speech_cost > speech_limit then
  return {0, math.max(1, 86400 - (now % 86400))}
end
if transcription_current + transcription_cost > transcription_limit then
  return {0, math.max(1, 86400 - (now % 86400))}
end
if request_cost > 0 then
  redis.call('INCRBY', request_key, request_cost)
  redis.call('EXPIRE', request_key, 65)
end
if token_cost > 0 then
  redis.call('INCRBY', token_key, token_cost)
  redis.call('EXPIRE', token_key, 86405)
end
if speech_cost > 0 then
  redis.call('INCRBY', speech_key, speech_cost)
  redis.call('EXPIRE', speech_key, 86405)
end
if transcription_cost > 0 then
  redis.call('INCRBY', transcription_key, transcription_cost)
  redis.call('EXPIRE', transcription_key, 86405)
end
return {1, 0}
"""

_lock = threading.Lock()
_metrics: Counter[str] = Counter()
_redis_client: Any | None = None
_redis_initialized = False
_memory_budget_values: dict[tuple[str, int], int] = {}


class OpenAIProviderBudgetExceeded(RuntimeError):
    def __init__(self, retry_after_seconds: int):
        super().__init__("OpenAI provider budget exhausted")
        self.retry_after_seconds = max(1, min(86_400, int(retry_after_seconds)))


class OpenAIMetricsUnavailable(RuntimeError):
    pass


def _value(obj: Any, name: str, default: Any = None) -> Any:
    if isinstance(obj, dict):
        return obj.get(name, default)
    return getattr(obj, name, default)


def _usage_values(response: Any) -> tuple[int, int, int]:
    usage = _value(response, "usage")
    if usage is None:
        return 0, 0, 0
    input_tokens = _value(usage, "prompt_tokens", _value(usage, "input_tokens", 0))
    output_tokens = _value(usage, "completion_tokens", _value(usage, "output_tokens", 0))
    total_tokens = _value(usage, "total_tokens", 0)
    try:
        input_count = max(0, int(input_tokens or 0))
        output_count = max(0, int(output_tokens or 0))
        total_count = max(0, int(total_tokens or input_count + output_count))
    except (TypeError, ValueError):
        return 0, 0, 0
    return input_count, output_count, total_count


def _safe_request_id(response: Any) -> str:
    candidates = (
        _value(response, "_request_id"),
        _value(response, "request_id"),
        _value(_value(response, "response"), "_request_id"),
    )
    for candidate in candidates:
        value = str(candidate or "").strip()
        if _SAFE_ID_RE.fullmatch(value):
            return value
    return "-"


def _safe_model(model: object) -> str:
    value = str(model or "").strip()
    return value if _SAFE_MODEL_RE.fullmatch(value) else "unknown"


def _configured_redis_url() -> str:
    return (settings.provider_redis_url or settings.scienceon_redis_url).strip()


def _get_redis() -> Any | None:
    global _redis_client, _redis_initialized
    if _redis_initialized:
        return _redis_client
    with _lock:
        if _redis_initialized:
            return _redis_client
        url = _configured_redis_url()
        if url:
            try:
                _redis_client = Redis.from_url(
                    url,
                    decode_responses=True,
                    socket_connect_timeout=0.5,
                    socket_timeout=0.5,
                    health_check_interval=30,
                )
            except Exception as exc:
                logger.warning("OpenAI Redis client unavailable: %s", type(exc).__name__)
                _redis_client = None
        _redis_initialized = True
    return _redis_client


def _metrics_key(moment: datetime) -> str:
    return f"orfa:openai:metrics:{moment.strftime('%Y%m%d%H')}"


def _consume_memory_budget(
    *,
    request_limit: int,
    request_cost: int,
    token_limit: int,
    token_cost: int,
    speech_limit: int,
    speech_cost: int,
    transcription_limit: int,
    transcription_cost: int,
) -> tuple[bool, int]:
    now = int(time.time())
    minute_bucket = now // 60
    day_bucket = now // 86_400
    specs = (
        (("requests", minute_bucket), request_limit, request_cost, max(1, 60 - now % 60)),
        (("tokens", day_bucket), token_limit, token_cost, max(1, 86_400 - now % 86_400)),
        (("speech", day_bucket), speech_limit, speech_cost, max(1, 86_400 - now % 86_400)),
        (("transcription", day_bucket), transcription_limit, transcription_cost, max(1, 86_400 - now % 86_400)),
    )
    with _lock:
        active_keys = {key for key, _limit, _cost, _retry in specs}
        for key in list(_memory_budget_values):
            if key not in active_keys:
                _memory_budget_values.pop(key, None)
        for key, active_limit, cost, retry_after in specs:
            if _memory_budget_values.get(key, 0) + cost > active_limit:
                return False, retry_after
        for key, _active_limit, cost, _retry_after in specs:
            if cost:
                _memory_budget_values[key] = _memory_budget_values.get(key, 0) + cost
    return True, 0


def consume_openai_provider_budget(
    *,
    limit: int | None = None,
    estimated_tokens: int = 0,
    speech_chars: int = 0,
    transcription_bytes: int = 0,
    request_units: int | None = None,
) -> tuple[bool, int]:
    request_limit = max(1, int(limit or settings.rate_limit_openai_global_per_minute))
    request_cost = max(
        1,
        int(request_units if request_units is not None else 1 + max(0, settings.openai_max_retries)),
    )
    token_limit = max(1, int(settings.rate_limit_openai_tokens_per_day))
    speech_limit = max(1, int(settings.rate_limit_openai_speech_chars_per_day))
    transcription_limit = max(1, int(settings.rate_limit_openai_transcription_bytes_per_day))
    # A retry can be billable even when the client never receives a successful
    # response. Reserve each cost dimension for the SDK's worst-case attempts.
    token_cost = max(0, int(estimated_tokens or 0)) * request_cost
    speech_cost = max(0, int(speech_chars or 0)) * request_cost
    transcription_cost = max(0, int(transcription_bytes or 0)) * request_cost
    redis_client = _get_redis()
    if redis_client is None and _configured_redis_url():
        # Production configured a shared budget but the client could not be built.
        # Never fall back to a per-process limiter in that state.
        return False, 5
    if redis_client is None:
        return _consume_memory_budget(
            request_limit=request_limit,
            request_cost=request_cost,
            token_limit=token_limit,
            token_cost=token_cost,
            speech_limit=speech_limit,
            speech_cost=speech_cost,
            transcription_limit=transcription_limit,
            transcription_cost=transcription_cost,
        )
    try:
        result = redis_client.eval(
            _PROVIDER_QUOTA_SCRIPT,
            1,
            "orfa:openai:provider-budget",
            request_limit,
            request_cost,
            token_limit,
            token_cost,
            speech_limit,
            speech_cost,
            transcription_limit,
            transcription_cost,
        )
        return bool(int(result[0])), min(86_400, max(0, int(result[1])))
    except Exception as exc:
        logger.error("OpenAI shared provider budget unavailable: %s", type(exc).__name__)
        return False, 5


def require_openai_provider_budget(
    *,
    estimated_tokens: int = 0,
    speech_chars: int = 0,
    transcription_bytes: int = 0,
    request_units: int | None = None,
) -> None:
    allowed, retry_after = consume_openai_provider_budget(
        estimated_tokens=estimated_tokens,
        speech_chars=speech_chars,
        transcription_bytes=transcription_bytes,
        request_units=request_units,
    )
    if not allowed:
        raise OpenAIProviderBudgetExceeded(retry_after or 1)


def record_openai_usage(
    operation: str,
    response: Any | None = None,
    *,
    model: object = "",
    outcome: str = "success",
    input_units: int = 0,
    estimated_input_tokens: int = 0,
) -> dict[str, object]:
    """Record fixed-cardinality aggregates and one privacy-safe correlation log."""
    safe_operation = operation if operation in _ALLOWED_OPERATIONS else "other"
    safe_outcome = outcome if outcome in _ALLOWED_OUTCOMES else "error"
    input_tokens, output_tokens, total_tokens = _usage_values(response)
    if input_tokens == 0 and estimated_input_tokens:
        input_tokens = max(0, int(estimated_input_tokens))
        total_tokens = max(total_tokens, input_tokens + output_tokens)
    safe_units = max(0, int(input_units or 0))
    values = {
        f"calls:{safe_operation}:{safe_outcome}": 1,
        f"input_tokens:{safe_operation}:{safe_outcome}": input_tokens,
        f"output_tokens:{safe_operation}:{safe_outcome}": output_tokens,
        f"total_tokens:{safe_operation}:{safe_outcome}": total_tokens,
        f"input_units:{safe_operation}:{safe_outcome}": safe_units,
    }
    with _lock:
        _metrics.update(values)

    redis_client = _get_redis()
    if redis_client is not None:
        try:
            pipe = redis_client.pipeline(transaction=False)
            key = _metrics_key(datetime.now(timezone.utc))
            for field, value in values.items():
                pipe.hincrby(key, field, value)
            pipe.expire(key, 8 * 24 * 60 * 60)
            pipe.execute()
        except Exception as exc:  # Observability must not fail a user request.
            logger.warning("OpenAI shared metrics unavailable: %s", type(exc).__name__)

    telemetry = {
        "operation": safe_operation,
        "outcome": safe_outcome,
        "model": _safe_model(model or _value(response, "model")),
        "request_id": _safe_request_id(response),
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "total_tokens": total_tokens,
        "input_units": safe_units,
    }
    logger.info(
        "OpenAI usage operation=%s outcome=%s model=%s request_id=%s input_tokens=%d output_tokens=%d total_tokens=%d input_units=%d",
        telemetry["operation"], telemetry["outcome"], telemetry["model"], telemetry["request_id"],
        input_tokens, output_tokens, total_tokens, safe_units,
    )
    return telemetry


def local_openai_metrics() -> dict[str, int]:
    with _lock:
        return dict(sorted(_metrics.items()))


def openai_backend_status() -> dict[str, object]:
    if not _configured_redis_url():
        return {"status": "ok", "backend": "memory", "shared": False}
    redis_client = _get_redis()
    if redis_client is None:
        return {"status": "unavailable", "backend": "redis", "shared": False}
    try:
        redis_client.ping()
        result = redis_client.eval(
            _PROVIDER_QUOTA_SCRIPT,
            1,
            "orfa:openai:probe",
            1,
            0,
            1,
            0,
            1,
            0,
            1,
            0,
        )
        if not isinstance(result, (list, tuple)) or int(result[0]) != 1:
            raise RuntimeError("budget probe rejected")
    except Exception as exc:
        logger.warning("OpenAI shared backend check unavailable: %s", type(exc).__name__)
        return {"status": "unavailable", "backend": "redis", "shared": False}
    return {"status": "ok", "backend": "redis", "shared": True}


def shared_openai_metrics(*, hours: int = 24) -> dict[str, int]:
    redis_client = _get_redis()
    if redis_client is None:
        if _configured_redis_url():
            raise OpenAIMetricsUnavailable("shared metrics client unavailable")
        return local_openai_metrics()
    count = min(168, max(1, int(hours)))
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    keys = [_metrics_key(now - timedelta(hours=offset)) for offset in range(count)]
    try:
        pipe = redis_client.pipeline(transaction=False)
        for key in keys:
            pipe.hgetall(key)
        rows = pipe.execute()
    except Exception as exc:
        logger.warning("OpenAI shared metrics read unavailable: %s", type(exc).__name__)
        raise OpenAIMetricsUnavailable("shared metrics read failed") from exc
    aggregate: Counter[str] = Counter()
    for row in rows:
        for field, value in dict(row).items():
            if field not in _ALLOWED_FIELDS:
                continue
            try:
                aggregate[field] += int(value)
            except (TypeError, ValueError):
                continue
    return dict(sorted(aggregate.items()))


def reset_openai_observability_for_tests() -> None:
    global _redis_client, _redis_initialized
    with _lock:
        _metrics.clear()
        _redis_client = None
        _redis_initialized = False
        _memory_budget_values.clear()
