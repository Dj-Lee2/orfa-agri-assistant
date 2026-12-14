from pathlib import Path

import httpx

from backend import openai_client

ROOT = Path(__file__).resolve().parents[1]


def test_openai_client_factory_sets_timeout_and_retries(monkeypatch):
    seen = {}

    class FakeOpenAI:
        def __init__(self, **kwargs):
            seen.update(kwargs)

    monkeypatch.setattr(openai_client, "OpenAI", FakeOpenAI)
    monkeypatch.setattr(openai_client.settings, "openai_api_key", "test-key")
    monkeypatch.setattr(openai_client.settings, "openai_max_retries", 3)

    client = openai_client.create_openai_client(timeout_seconds=12.5)

    assert isinstance(client, FakeOpenAI)
    assert seen["api_key"] == "test-key"
    assert seen["max_retries"] == 3
    assert isinstance(seen["timeout"], httpx.Timeout)
    assert seen["timeout"].connect == 10.0


def test_openai_call_sites_use_shared_factory():
    files = [
        ROOT / "backend" / "chat" / "generator.py",
        ROOT / "backend" / "routers" / "chat.py",
        ROOT / "backend" / "ingest" / "embedder.py",
    ]
    for path in files:
        source = path.read_text()
        assert "create_openai_client" in source
        assert "OpenAI(api_key=" not in source
