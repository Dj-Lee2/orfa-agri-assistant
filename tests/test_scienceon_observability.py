from backend.api.scienceon_observability import ScienceOnObservability


class _FakePipeline:
    def __init__(self, client):
        self.client = client
        self.commands = []

    def hincrby(self, key, field, amount):
        self.commands.append(("hincrby", key, field, amount))
        return self

    def expire(self, key, seconds):
        self.commands.append(("expire", key, seconds))
        return self

    def execute(self):
        self.client.pipeline_commands.extend(self.commands)
        return [1] * len(self.commands)


class _FakeRedis:
    def __init__(self, quota_result=(1, 0, 1)):
        self.quota_result = quota_result
        self.eval_calls = []
        self.pipeline_commands = []

    def eval(self, script, key_count, key, limit, window):
        self.eval_calls.append((key_count, key, limit, window))
        if isinstance(self.quota_result, Exception):
            raise self.quota_result
        return self.quota_result

    def pipeline(self, transaction=False):
        assert transaction is False
        return _FakePipeline(self)

    def ping(self):
        return True


class _ReadPipeline:
    def __init__(self, row):
        self.row = row

    def hgetall(self, _key):
        return self

    def execute(self):
        return [self.row]


class _ReadRedis:
    def __init__(self, row):
        self.row = row

    def pipeline(self, transaction=False):
        assert transaction is False
        return _ReadPipeline(self.row)


def test_shared_provider_quota_uses_one_fixed_redis_namespace():
    fake = _FakeRedis((1, 0, 7))
    control = ScienceOnObservability(
        redis_url="redis://redis:6379/0",
        provider_limit=20,
        redis_client=fake,
    )

    assert control.consume_provider_budget() == (True, 0)
    assert fake.eval_calls == [(1, "orfa:scienceon:provider-quota", 20, 60)]
    assert control.backend_status() == {"status": "ok", "backend": "redis", "shared": True}


def test_shared_provider_quota_fails_closed_when_redis_is_unavailable():
    fake = _FakeRedis(RuntimeError("redis unavailable"))
    control = ScienceOnObservability(
        redis_url="redis://redis:6379/0",
        provider_limit=20,
        redis_client=fake,
    )

    allowed, retry_after = control.consume_provider_budget()
    assert allowed is False
    assert retry_after == 5


def test_shared_provider_quota_never_exposes_retry_after_above_one_minute():
    control = ScienceOnObservability(
        redis_url="redis://redis:6379/0",
        provider_limit=20,
        redis_client=_FakeRedis((0, 62, 21)),
    )

    assert control.consume_provider_budget() == (False, 60)


def test_metrics_use_only_bounded_operation_outcome_and_latency_labels():
    fake = _FakeRedis()
    control = ScienceOnObservability(
        redis_url="redis://redis:6379/0",
        provider_limit=20,
        redis_client=fake,
    )

    control.record("search", "success", duration_seconds=0.33)
    control.record("query=secret", "provider-message=secret", duration_seconds=8.0)
    snapshot = control.local_snapshot()

    assert snapshot == {
        "requests:search:success": 1,
        "latency:search:le_500ms": 1,
        "requests:other:other": 1,
        "latency:other:le_10s": 1,
    }
    fields = [command[2] for command in fake.pipeline_commands if command[0] == "hincrby"]
    assert fields == list(snapshot)
    assert all("secret" not in field for field in fields)


def test_shared_metric_reader_drops_unknown_or_high_cardinality_fields():
    control = ScienceOnObservability(
        redis_url="redis://redis:6379/0",
        provider_limit=20,
        redis_client=_ReadRedis(
            {
                "requests:search:success": "2",
                "latency:search:le_250ms": "2",
                "requests:search:query=private": "99",
                "latency:browse:user-id-123": "99",
            }
        ),
    )

    assert control.shared_snapshot(hours=1) == {
        "latency:search:le_250ms": 2,
        "requests:search:success": 2,
    }


def test_memory_fallback_retains_single_process_budget():
    control = ScienceOnObservability(redis_url="", provider_limit=2)

    assert control.consume_provider_budget() == (True, 0)
    assert control.consume_provider_budget() == (True, 0)
    allowed, retry_after = control.consume_provider_budget()
    assert allowed is False
    assert 1 <= retry_after <= 60
    assert control.backend_status() == {"status": "ok", "backend": "memory", "shared": False}
