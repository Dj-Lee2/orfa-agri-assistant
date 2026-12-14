from backend import main


def test_configured_cors_origins_parses_env_string():
    assert main._configured_cors_origins("https://www.orfa.shop, https://admin.orfa.shop ") == [
        "https://www.orfa.shop",
        "https://admin.orfa.shop",
    ]


def test_cors_defaults_keep_local_dev_only_when_unconfigured(monkeypatch):
    monkeypatch.setattr(main.settings, "orfa_cors_origins", "")

    assert main._configured_cors_origins() == list(main.DEFAULT_CORS_ORIGINS)
    assert "*" not in main.CORS_METHODS
    assert set(main.CORS_METHODS) == {"GET", "POST", "PATCH", "DELETE", "OPTIONS"}
