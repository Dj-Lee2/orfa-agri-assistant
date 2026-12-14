from backend.api import kamis


def test_price_failure_reports_error_without_fake_items(monkeypatch):
    """저장본·마지막 성공이 모두 없으면 가짜 시세 대신 오류를 돌려준다."""
    monkeypatch.setattr(kamis, "_try_store_snapshot", lambda kind, allow_stale=False: None)
    monkeypatch.setattr(kamis, "_get_price_fallback", lambda cache_key: None)

    payload = kamis._daily_price_failure_response("price:all", "daily-all", "empty_upstream_response")

    assert payload["status"] == "error"
    assert payload["fallback_reason"] == "empty_upstream_response"
    assert "KAMIS 원천 응답" in payload["message"]
    assert payload["items"] == []
