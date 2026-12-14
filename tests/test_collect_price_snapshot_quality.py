from datetime import timedelta

from backend.api import price_store
from scripts import collect_price_snapshots as collector


BASE_COUNTS = {"100": 15, "200": 15, "300": 15, "400": 15, "500": 15}
LIVE_COUNTS = {"100": 10, "200": 48, "300": 11, "400": 27, "500": 29}


def _date(days: int = 0) -> str:
    return (collector._today_kst() + timedelta(days=days)).isoformat()


def _daily_item(category: str, price: str | None = "1,000", days: int = 0) -> dict:
    return {
        "category_code": category,
        "price_latest": price,
        "latest_date": _date(days),
    }


def _daily_payload(counts: dict[str, int] | None = None, *, days: int = 0) -> dict:
    items = [
        _daily_item(category, days=days)
        for category, count in (counts or BASE_COUNTS).items()
        for _ in range(count)
    ]
    return {"status": "ok", "items": items, "total_count": len(items)}


def test_daily_snapshot_requires_realistic_total_and_category_cardinality():
    complete = _daily_payload()
    assert collector._validate_daily(complete) is None

    one_per_category = _daily_payload({code: 1 for code in BASE_COUNTS})
    assert "전체 항목" in (collector._validate_daily(one_per_category) or "")

    missing_category = _daily_payload({"100": 20, "200": 20, "300": 20, "400": 15})
    assert "부류 커버리지" in (collector._validate_daily(missing_category) or "")

    thin_category = _daily_payload({"100": 20, "200": 20, "300": 16, "400": 15, "500": 4})
    assert "부류별 항목" in (collector._validate_daily(thin_category) or "")


def test_daily_snapshot_requires_safe_valid_price_coverage():
    zero_price = _daily_payload()
    zero_price["items"][-1]["price_latest"] = "0"
    assert "0원" in (collector._validate_daily(zero_price) or "")

    below_total_ratio = _daily_payload()
    for code in BASE_COUNTS:
        for item in [row for row in below_total_ratio["items"] if row["category_code"] == code][:6]:
            item["price_latest"] = None
    assert "최근 유효가격" in (collector._validate_daily(below_total_ratio) or "")

    thin_valid_category = _daily_payload()
    for item in [row for row in thin_valid_category["items"] if row["category_code"] == "100"][:11]:
        item["price_latest"] = None
    assert "부류별 유효가격" in (collector._validate_daily(thin_valid_category) or "")


def test_daily_snapshot_accepts_kamis_morning_partial_after_catalog_expansion():
    data = _daily_payload({code: 28 for code in BASE_COUNTS})
    invalid_counts = {"100": 9, "200": 9, "300": 9, "400": 9, "500": 8}
    for code, count in invalid_counts.items():
        for item in [row for row in data["items"] if row["category_code"] == code][:count]:
            item["latest_date"] = _date(-30)

    assert collector._validate_daily(data) is None

    below_ratio = _daily_payload({code: 28 for code in BASE_COUNTS})
    for code in BASE_COUNTS:
        for item in [row for row in below_ratio["items"] if row["category_code"] == code][:10]:
            item["latest_date"] = _date(-30)

    assert "최근 유효가격" in (collector._validate_daily(below_ratio) or "")


def test_daily_snapshot_accepts_morning_partial_even_when_previous_snapshot_was_fuller():
    previous = _daily_payload(LIVE_COUNTS)

    total_drop = _daily_payload({"100": 10, "200": 18, "300": 11, "400": 27, "500": 29})
    assert collector._validate_daily(total_drop, previous) is None

    category_drop = _daily_payload({"100": 10, "200": 54, "300": 11, "400": 27, "500": 23})
    assert collector._validate_daily(category_drop, previous) is None

    morning_partial = _daily_payload(LIVE_COUNTS)
    stale_by_category = {"100": 3, "200": 11, "300": 3, "400": 7, "500": 9}
    for code, count in stale_by_category.items():
        for item in [row for row in morning_partial["items"] if row["category_code"] == code][:count]:
            item["latest_date"] = _date(-30)
    assert collector._validate_daily(morning_partial, previous) is None

    assert collector._validate_daily(_daily_payload(LIVE_COUNTS), previous) is None


def test_daily_snapshot_accepts_seasonal_rows_removed_from_previous_snapshot():
    previous = _daily_payload({"100": 10, "200": 48, "300": 11, "400": 34, "500": 29})
    for item in [row for row in previous["items"] if row["category_code"] == "400"][:8]:
        item["price_latest"] = "-"

    current = _daily_payload({"100": 10, "200": 48, "300": 11, "400": 26, "500": 29})

    assert collector._validate_daily(current, previous) is None


def test_daily_snapshot_rejects_stale_and_future_observation_dates():
    assert "일 전" in (collector._validate_daily(_daily_payload(days=-5)) or "")
    assert "미래 조사일" in (collector._validate_daily(_daily_payload(days=1)) or "")

    mostly_stale = _daily_payload(days=-30)
    for item in mostly_stale["items"][:6]:
        item["latest_date"] = _date()
    assert "최근 유효가격" in (collector._validate_daily(mostly_stale) or "")


def test_eco_snapshot_requires_grade_coverage_positive_prices_and_recent_date():
    data = {
        "items": [
            {"grade_code": "07", "price_avg": "3,000", "date": _date()},
            {"grade_code": "08", "price_avg": "2,000", "date": _date()},
        ]
        * 15,
    }
    assert collector._validate_eco(data) is None

    zero_price = {"items": [dict(item) for item in data["items"]]}
    zero_price["items"][0]["price_avg"] = "0"
    assert "0원" in (collector._validate_eco(zero_price) or "")

    stale = {"items": [{**item, "date": _date(-22)} for item in data["items"]]}
    assert "일 전" in (collector._validate_eco(stale) or "")


def test_collect_passes_previous_snapshot_to_publication_validator(monkeypatch):
    previous = _daily_payload(LIVE_COUNTS)
    current = _daily_payload(LIVE_COUNTS)
    captured: dict[str, object] = {}

    monkeypatch.setattr(price_store, "load_snapshot", lambda _kind: (previous, "2026-08-30T00:00:00+00:00"))
    monkeypatch.setattr(price_store, "save_snapshot", lambda _kind, _data: None)

    def validate(data: dict, previous_data: dict | None) -> None:
        captured["data"] = data
        captured["previous"] = previous_data
        return None

    assert collector._collect("daily", lambda: current, "daily-all", validate=validate) is current
    assert captured == {"data": current, "previous": previous}
