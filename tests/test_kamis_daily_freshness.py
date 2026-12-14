from datetime import datetime

from backend.api import kamis


class _FixedDatetime(datetime):
    @classmethod
    def now(cls):
        return cls(2026, 5, 13, 9, 0, 0)


class _FakeResponse:
    def __init__(self, payload):
        self._payload = payload

    def raise_for_status(self):
        return None

    def json(self):
        return self._payload


class _SequencedSession:
    def __init__(self, payloads):
        self.payloads = list(payloads)
        self.param_calls = []

    def get(self, url, params=None, timeout=None, stream=False):
        del stream
        self.param_calls.append(dict(params or {}))
        return _FakeResponse(self.payloads.pop(0))


def _daily_payload(*rows):
    return {
        "condition": [{"code": "000", "message": "Success."}],
        "data": {"item": list(rows)},
    }


def _price_row(**overrides):
    row = {
        "item_name": "배추",
        "kind_name": "봄(1포기)",
        "rank": "상품",
        "unit": "1포기",
        "dpr1": "-",
        "dpr2": "-",
        "dpr3": "3,306",
        "dpr5": "3,170",
        "dpr6": "3,196",
    }
    row.update(overrides)
    return row


def _stub_common(monkeypatch, tmp_path):
    kamis._last_success.clear()
    monkeypatch.setenv("ORFA_PRICE_SNAPSHOT_DIR", str(tmp_path))
    monkeypatch.setenv("KAMIS_DAILY_BACKFILL_DAYS", "3")
    monkeypatch.setattr(kamis, "datetime", _FixedDatetime)
    monkeypatch.setattr(kamis, "_get_credentials", lambda: ("cert-key", "cert-id"))
    monkeypatch.setattr(kamis.price_cache, "get", lambda key: None)
    monkeypatch.setattr(kamis.price_cache, "set", lambda key, value: None)


def test_daily_all_marks_incomplete_category_coverage_partial_and_does_not_cache(monkeypatch, tmp_path):
    _stub_common(monkeypatch, tmp_path)
    cached: list[dict] = []
    monkeypatch.setattr(kamis.price_cache, "set", lambda _key, value: cached.append(value))

    def fetch(code, *_args, **_kwargs):
        if code != "100":
            return []
        return [
            {
                "category": kamis.CATEGORIES[code],
                "category_code": code,
                "name": "쌀",
                "price_latest": "60,000",
                "latest_date": "2026-05-13",
                "is_today": True,
            }
        ]

    monkeypatch.setattr(kamis, "_fetch_daily_price_category_with_backfill", fetch)

    result = kamis.get_daily_price(force_refresh=True)

    assert result["status"] == "partial"
    assert result["freshness_status"] == "partial"
    assert result["coverage_codes"] == ["100"]
    assert result["missing_category_codes"] == ["200", "300", "400", "500"]
    assert cached == []


def test_daily_request_timeout_is_bounded_by_remaining_deadline(monkeypatch):
    monkeypatch.setattr(kamis.time, "monotonic", lambda: 100.0)

    assert kamis._daily_request_timeout(None) == kamis.KAMIS_REQUEST_TIMEOUT_SECONDS
    assert kamis._daily_request_timeout(101.0) == (0.5, 0.5)
    assert kamis._daily_request_timeout(100.05) is None


def test_daily_provider_list_envelope_is_normal_no_data(monkeypatch, caplog):
    monkeypatch.setattr(kamis, "get_with_retries", lambda *_args, **_kwargs: _FakeResponse({"data": []}))

    assert kamis._fetch_daily_price_category(
        "100",
        _FixedDatetime(2026, 5, 13),
        "key",
        "id",
        "2026-05-13",
    ) == []
    assert "KAMIS API 오류" not in caplog.text


def test_daily_price_backfills_previous_regday_when_category_has_no_latest_values(monkeypatch, tmp_path):
    """채소류처럼 오늘/전일 가격이 모두 비면 최근 조사일을 다시 조회해 최신값을 채운다."""
    _stub_common(monkeypatch, tmp_path)
    session = _SequencedSession([
        _daily_payload(_price_row()),
        _daily_payload(_price_row(dpr1="3,250", dpr2="3,180", dpr3="3,306")),
    ])
    monkeypatch.setattr(kamis, "_get_session", lambda: session)

    result = kamis.get_daily_price("200", force_refresh=True)

    assert [call["p_regday"] for call in session.param_calls] == ["2026-05-13", "2026-05-12"]
    assert result["items"][0]["price_latest"] == "3,250"
    assert result["items"][0]["latest_date"] == "2026-05-12"
    assert result["items"][0]["is_today"] is False
    assert result["freshness_status"] == "delayed"
    assert result["valid_today_count"] == 0
    assert result["valid_latest_count"] == 1
    assert result["category_coverage"][0]["latest_date_counts"] == {"2026-05-12": 1}


def test_normalize_daily_price_item_parses_normal_year_price():
    """dpr7(평년 가격)을 price_normal_year로 파싱하고, 없으면 '-'로 둔다."""
    regday_dt = datetime(2026, 5, 13)
    with_dpr7 = kamis._normalize_daily_price_item(
        _price_row(dpr1="3,250", dpr2="3,180", dpr7="3,414"), "200", regday_dt, "2026-05-13",
    )
    assert with_dpr7["price_normal_year"] == "3,414"

    without_dpr7 = kamis._normalize_daily_price_item(_price_row(), "200", regday_dt, "2026-05-13")
    assert without_dpr7["price_normal_year"] == "-"


def test_weight_price_hides_dimensionally_unverified_history():
    row = kamis._normalize_daily_price_item(
        _price_row(
            item_name="쌀",
            kind_name="20kg(1kg)",
            unit="20kg",
            dpr1="3,024",
            dpr2="60,000",
            dpr3="58,000",
            dpr5="48,411",
            dpr6="59,697",
            dpr7="55,000",
        ),
        "100",
        datetime(2026, 8, 29),
        "2026-08-29",
    )

    assert row["unit"] == "1kg"
    assert row["price_latest"] == "3,024"
    assert row["price_yesterday"] == "-"
    assert row["price_week_ago"] == "-"
    assert row["price_month_ago"] == "-"
    assert row["price_year_ago"] == "-"
    assert row["price_normal_year"] == "-"
    assert row["historical_comparison_status"] == "suppressed_mixed_unit"


def test_zero_is_not_a_valid_price():
    assert kamis._has_value("0") is False
    assert kamis._has_value("0.0") is False
    assert kamis._has_value("1") is True


def test_freshness_recomputes_date_instead_of_trusting_stale_is_today_flag(monkeypatch):
    monkeypatch.setenv("KAMIS_DAILY_BACKFILL_DAYS", "7")
    result = kamis._daily_freshness_summary(
        [{
            "category_code": "100",
            "price_latest": "1,000",
            "latest_date": "2020-01-01",
            "is_today": True,
        }],
        "2026-08-30",
    )

    assert result["valid_today_count"] == 0
    assert result["freshness_status"] == "stale"


def test_stored_daily_item_recomputes_is_today_from_requested_date():
    row = kamis._sanitize_stored_daily_item(
        {"price_latest": "1,000", "latest_date": "2026-08-29", "is_today": True},
        requested_date="2026-08-30",
    )

    assert row["is_today"] is False


def test_expired_kamis_budget_starts_no_new_provider_call(monkeypatch):
    session = _SequencedSession([])
    monkeypatch.setattr(kamis, "_get_session", lambda: session)
    monkeypatch.setattr(kamis.time, "monotonic", lambda: 100.0)

    items = kamis._fetch_daily_price_category(
        "100", datetime(2026, 8, 29), "key", "id", "2026-08-29", deadline=99.0,
    )

    assert items == []
    assert session.param_calls == []


def test_daily_price_marks_rows_without_current_or_recent_values_as_stale(monkeypatch, tmp_path):
    """최근 며칠을 다시 조회해도 최신/전일 가격이 없으면 status=ok라도 stale로 표시한다."""
    _stub_common(monkeypatch, tmp_path)
    session = _SequencedSession([
        _daily_payload(_price_row()),
        _daily_payload(_price_row(dpr1="-", dpr2="-", dpr3="3,306")),
        _daily_payload(_price_row(dpr1="-", dpr2="-", dpr3="3,306")),
        _daily_payload(_price_row(dpr1="-", dpr2="-", dpr3="3,306")),
    ])
    monkeypatch.setattr(kamis, "_get_session", lambda: session)

    result = kamis.get_daily_price("200", force_refresh=True)

    assert len(session.param_calls) == 4
    assert result["items"][0]["price_latest"] == "-"
    assert result["items"][0]["latest_date"] == ""
    assert result["freshness_status"] == "stale"
    assert result["valid_today_count"] == 0
    assert result["valid_latest_count"] == 0
    assert "최신 가격이 비어" in result["freshness_message"]


def test_eco_price_marks_old_latest_date_as_stale(monkeypatch, tmp_path):
    """친환경 주간 가격 최신 조사일이 2주를 넘기면 화면에서 오래된 자료로 다룰 수 있게 표시한다."""
    _stub_common(monkeypatch, tmp_path)
    monkeypatch.delenv("KAMIS_ECO_STALE_DAYS", raising=False)
    monkeypatch.setattr(
        kamis,
        "_load_eco_catalog",
        lambda: [
            {
                "cat_code": "100",
                "cat_name": "식량작물",
                "item_code": "111",
                "item_name": "쌀",
                "kind_code": "02",
                "kind_name": "백미",
                "unit": "1kg",
                "grade_codes": ["07"],
            }
        ],
    )
    monkeypatch.setattr(
        kamis,
        "_fetch_eco_one",
        lambda *args: {
            "category": "식량작물",
            "cat_code": "100",
            "item_code": "111",
            "kind_code": "02",
            "name": "쌀",
            "kind": "백미",
            "unit": "1kg",
            "grade_code": "07",
            "grade": "유기농",
            "date": "2026-04-28",
            "price_avg": "7,045",
        },
    )

    result = kamis.get_eco_price(force_refresh=True)

    assert result["latest_date"] == "2026-04-28"
    assert result["latest_age_days"] == 15
    assert result["freshness_status"] == "stale"
    assert "친환경 가격 최신 조사일" in result["freshness_message"]
