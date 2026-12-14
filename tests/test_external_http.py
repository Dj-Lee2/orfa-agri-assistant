from dataclasses import dataclass
from typing import cast

import pytest
import requests

from backend.api.external_http import get_with_retries


@dataclass
class FakeResponse:
    status_code: int


class FakeSession:
    def __init__(self) -> None:
        self.calls = 0

    def get(self, url: str, **kwargs: object) -> requests.Response:
        self.calls += 1
        return cast(requests.Response, FakeResponse(status_code=500))


def test_before_attempt_budget_blocks_retry_before_second_network_call():
    session = FakeSession()
    callback_calls = 0

    def consume_budget() -> None:
        nonlocal callback_calls
        callback_calls += 1
        if callback_calls > 1:
            raise RuntimeError("budget exhausted")

    with pytest.raises(RuntimeError, match="budget exhausted"):
        get_with_retries(
            "https://example.invalid/provider",
            session=session,
            attempts=2,
            backoff_seconds=0,
            retryable_status_codes={500},
            before_attempt=consume_budget,
        )

    assert callback_calls == 2
    assert session.calls == 1
