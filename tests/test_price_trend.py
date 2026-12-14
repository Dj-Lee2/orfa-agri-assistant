"""품목별 기간 추이(trend-daily) 서빙 검증.

국내(Pi) 수집기 전용 스냅샷이다 — 서빙 경로에 라이브 KAMIS 폴백이 없어야 한다
(해외 리전 406 차단, 2026-07-20 확인). 도매 지역별 시세(regional-all)는 2026-11 없앴다.
"""
from datetime import datetime, timedelta, timezone

import pytest

from backend.api import kamis, price_store
from backend.api.cache import price_cache
from scripts.collect_price_snapshots import _validate_trend


@pytest.fixture(autouse=True)
def _isolate(monkeypatch):
    price_cache.clear()
    monkeypatch.delenv("ORFA_PRICE_STORE_DISABLE", raising=False)
    yield
    price_cache.clear()


def _iso_hours_ago(hours: float) -> str:
    return (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat(timespec="seconds")


def _forbid_live(monkeypatch):
    def _no_live(*args, **kwargs):
        raise AssertionError("스냅샷 서빙 경로에서 라이브 KAMIS를 호출하면 안 된다")

    monkeypatch.setattr(kamis, "get_with_retries", _no_live)


def _trend_payload():
    return {
        "status": "ok",
        "start_day": "2026-04-24",
        "end_day": "2026-07-23",
        "items": [
            {
                "name": "배추", "item_code": "211", "kind_code": "00", "rank_code": "04",
                "points": [{"date": "2026-07-01", "price": 3000}, {"date": "2026-07-02", "price": 3100}],
            },
            {
                "name": "무", "item_code": "231", "kind_code": "00", "rank_code": "04",
                "points": [{"date": "2026-07-01", "price": 2000}, {"date": "2026-07-02", "price": 2100}],
            },
        ],
    }


def test_trend_serves_store_snapshot_with_code_filter(monkeypatch):
    monkeypatch.setattr(price_store, "load_snapshot", lambda kind: (_trend_payload(), _iso_hours_ago(3)))
    _forbid_live(monkeypatch)

    result = kamis.get_price_trend()
    assert result["served_from"] == "store"
    assert len(result["items"]) == 2

    one = kamis.get_price_trend(item_code="211", kind_code="00", rank_code="04")
    assert [e["name"] for e in one["items"]] == ["배추"]
    assert len(one["items"][0]["points"]) == 2


def test_trend_without_snapshot_reports_pending_not_live(monkeypatch):
    monkeypatch.setattr(price_store, "load_snapshot", lambda kind: None)
    _forbid_live(monkeypatch)

    result = kamis.get_price_trend()

    assert result["status"] == "error"
    assert "수집" in result["message"]


def test_stale_snapshots_still_served_with_notice(monkeypatch):
    monkeypatch.setattr(price_store, "load_snapshot", lambda kind: (_trend_payload(), _iso_hours_ago(80)))
    _forbid_live(monkeypatch)

    result = kamis.get_price_trend()

    assert result["served_from"] == "store"
    assert result["status"] == "cached"
    assert "스냅샷" in result["message"]


# ── 수집기 검증 가드 — 부분 응답이면 기존 스냅샷을 지키는지 ──────────────


def test_validate_trend_rejects_thin_series():
    thin = {"combo_count": 100, "series_count": 20, "items": []}
    assert _validate_trend(thin) is not None

    half_missing = {"combo_count": 100, "series_count": 40, "items": []}
    assert _validate_trend(half_missing) is not None

    ok = {"combo_count": 100, "series_count": 80, "items": []}
    assert _validate_trend(ok) is None
