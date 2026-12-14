from concurrent.futures import ThreadPoolExecutor

from backend.api.cache import TTLCache


class FakeClock:
    def __init__(self) -> None:
        self.value = 0.0

    def __call__(self) -> float:
        return self.value


def test_ttl_cache_purges_all_expired_entries_on_unrelated_access():
    clock = FakeClock()
    cache = TTLCache(ttl_seconds=5, max_entries=1_000, clock=clock)

    for index in range(1_000):
        cache.set(f"query-{index}", index)

    assert len(cache) == 1_000
    clock.value = 6.0

    assert cache.get("unrelated") is None
    assert len(cache) == 0


def test_ttl_cache_enforces_lru_maximum_size():
    clock = FakeClock()
    cache = TTLCache(ttl_seconds=60, max_entries=2, clock=clock)

    cache.set("first", 1)
    cache.set("second", 2)
    assert cache.get("first") == 1
    cache.set("third", 3)

    assert cache.get("first") == 1
    assert cache.get("second") is None
    assert cache.get("third") == 3
    assert len(cache) == 2


def test_ttl_cache_stays_bounded_under_concurrent_writes():
    cache = TTLCache(ttl_seconds=60, max_entries=8)

    with ThreadPoolExecutor(max_workers=8) as executor:
        list(executor.map(lambda index: cache.set(f"key-{index}", index), range(200)))

    assert len(cache) <= 8
