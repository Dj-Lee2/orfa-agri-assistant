"""Shared OpenAI client factory with bounded timeouts/retries."""

from __future__ import annotations

import httpx
from openai import OpenAI

from backend.config import settings


def openai_timeout(seconds: float | None = None) -> httpx.Timeout:
    timeout_seconds = seconds or settings.openai_timeout_seconds
    return httpx.Timeout(timeout_seconds, connect=min(10.0, timeout_seconds))


def create_openai_client(*, timeout_seconds: float | None = None) -> OpenAI:
    return OpenAI(
        api_key=settings.openai_api_key,
        timeout=openai_timeout(timeout_seconds),
        max_retries=settings.openai_max_retries,
    )
