import pytest

from backend import main


@pytest.mark.anyio
async def test_health_reports_single_data_go_kr_key(monkeypatch):
    monkeypatch.setenv("DATA_GO_KR_API_KEY", "test-data-key")

    payload = await main.health()

    assert payload["status"] == "ok"
    assert payload["has_data_go_kr_key"] is True
    assert "has_nongsaro_key" not in payload
