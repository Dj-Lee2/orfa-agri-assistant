"""
메모리 캐시
- TTLCache: bounded LRU + 전체 만료 정리 + thread-safe
- DailyCache: 자정(00:00) 기준 초기화
"""
from __future__ import annotations

import time
from collections import OrderedDict
from collections.abc import Callable, Hashable
from threading import RLock
from typing import Any


class TTLCache:
    """Small in-process TTL/LRU cache with a hard entry bound.

    Expired entries are swept on every read/write, not only when the same key is
    requested again. This keeps short-lived search terms and redirect handles
    from remaining in memory for the lifetime of the process.
    """

    def __init__(
        self,
        ttl_seconds: float = 900,
        *,
        max_entries: int = 1_024,
        clock: Callable[[], float] | None = None,
    ) -> None:
        if ttl_seconds <= 0:
            raise ValueError("ttl_seconds must be positive")
        if max_entries <= 0:
            raise ValueError("max_entries must be positive")
        self._cache: OrderedDict[Hashable, tuple[Any, float]] = OrderedDict()
        self._ttl = float(ttl_seconds)
        self._max_entries = int(max_entries)
        self._clock = clock or time.monotonic
        self._lock = RLock()

    def get(self, key: Hashable):
        now = self._clock()
        with self._lock:
            self._purge_expired(now)
            entry = self._cache.pop(key, None)
            if entry is None:
                return None
            value, expires_at = entry
            if expires_at <= now:
                return None
            self._cache[key] = (value, expires_at)
            return value

    def set(self, key: Hashable, value: Any) -> None:
        now = self._clock()
        with self._lock:
            self._purge_expired(now)
            self._cache.pop(key, None)
            while len(self._cache) >= self._max_entries:
                self._cache.popitem(last=False)
            self._cache[key] = (value, now + self._ttl)

    def clear(self) -> None:
        with self._lock:
            self._cache.clear()

    def __len__(self) -> int:
        now = self._clock()
        with self._lock:
            self._purge_expired(now)
            return len(self._cache)

    def _purge_expired(self, now: float) -> None:
        expired = [key for key, (_, expires_at) in self._cache.items() if expires_at <= now]
        for key in expired:
            self._cache.pop(key, None)


# API별 캐시 인스턴스. 외부 입력이 키에 들어가는 캐시는 반드시 hard bound를 둔다.
address_cache = TTLCache(ttl_seconds=86400, max_entries=4_096)
soil_cache = TTLCache(ttl_seconds=3600, max_entries=2_048)
price_cache = TTLCache(ttl_seconds=1800, max_entries=1_024)
weather_cache = TTLCache(ttl_seconds=900, max_entries=2_048)
weather_warning_cache = TTLCache(ttl_seconds=600, max_entries=128)
# 중기예보(하루 2회 발표)·농업기상 일자료(하루 1회) — 30분이면 충분히 새롭다
weather_outlook_cache = TTLCache(ttl_seconds=1800, max_entries=1_024)
crop_cache = TTLCache(ttl_seconds=86400, max_entries=1_024)
fertilizer_cache = TTLCache(ttl_seconds=86400, max_entries=1_024)
materials_cache = TTLCache(ttl_seconds=1800, max_entries=512)
scienceon_cache = TTLCache(ttl_seconds=300, max_entries=512)
scienceon_link_cache = TTLCache(ttl_seconds=1800, max_entries=4_096)
scienceon_detail_ref_cache = TTLCache(ttl_seconds=1800, max_entries=4_096)
scienceon_browse_cache = TTLCache(ttl_seconds=600, max_entries=512)
