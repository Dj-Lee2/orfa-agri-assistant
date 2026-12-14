from backend.chat import web_search


class _Response:
    status_code = 202
    text = '<form id="challenge-form"><div class="anomaly-modal"></div></form>'

    def raise_for_status(self):
        return None


def test_duckduckgo_challenge_is_not_parsed_as_success(monkeypatch):
    monkeypatch.setattr(web_search.settings, "web_search_enabled", True)
    monkeypatch.setattr(web_search, "get_with_retries", lambda *args, **kwargs: _Response())

    assert web_search._is_search_challenge(_Response.status_code, _Response.text) is True
    assert web_search.search_web("상추 병해충") == []
