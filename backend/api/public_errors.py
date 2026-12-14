"""Public-facing error message helpers for upstream API failures."""

from __future__ import annotations

import re
from urllib.parse import unquote

DEFAULT_EXTERNAL_API_MESSAGE = "외부 자료 조회 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요."

_SENSITIVE_MARKERS = (
    "http://",
    "https://",
    "servicekey",
    "service_key",
    "service-key",
    "service key",
    "apikey",
    "api_key",
    "api-key",
    "api key",
    "accesskey",
    "access_key",
    "access-key",
    "authorization",
    "bearer",
    "client_secret",
    "client-secret",
    "cert_key",
    "certkey",
    "secret",
    "token",
    "password",
    "passwd",
    "pnu",
    "pnu_code",
    "pnu-code",
    "crop_code",
    "crop-code",
)

_SENSITIVE_PATTERNS = tuple(
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        r"\b[a-z0-9_.-]*(?:key|secret|token|password|passwd)[a-z0-9_.-]*\s*[:=]",
        r"\bbearer\s+[a-z0-9._~+/=-]+",
    )
)


def _looks_sensitive(decoded: str, max_length: int) -> bool:
    lowered = decoded.lower()
    return (
        len(decoded) > max_length
        or any(marker in lowered for marker in _SENSITIVE_MARKERS)
        or any(pattern.search(decoded) for pattern in _SENSITIVE_PATTERNS)
    )


def safe_external_api_message(
    error: object,
    *,
    fallback: str = DEFAULT_EXTERNAL_API_MESSAGE,
    max_length: int = 120,
) -> str:
    """Return a short public error message without URLs, keys, or internal IDs.

    Upstream `requests` errors often stringify to a full URL. ORFA passes API keys,
    PNU codes, crop codes, and provider parameters in those requests, so raw error
    strings must not be sent to browsers.
    """
    text = str(error or "").strip()
    if not text:
        return fallback

    decoded = text
    for _ in range(10):
        if _looks_sensitive(decoded, max_length):
            return fallback
        next_decoded = unquote(decoded)
        if next_decoded == decoded:
            break
        decoded = next_decoded
    else:
        return fallback

    if _looks_sensitive(decoded, max_length):
        return fallback
    return decoded
