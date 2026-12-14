from datetime import datetime

from backend.api import kamis


class _FixedDatetime(datetime):
    @classmethod
    def now(cls):
        return cls(2026, 5, 13, 13, 0, 0)


class _FakeResponse:
    def __init__(self, payload):
        self._payload = payload

    def raise_for_status(self):
        return None

    def json(self):
        return self._payload


class _FakeSession:
    def __init__(self, payload):
        self.payload = payload
        self.params = None

    def get(self, url, params=None, timeout=None, stream=False):
        del stream
        self.params = params
        return _FakeResponse(self.payload)


class _SequencedSession:
    def __init__(self, payloads):
        self.payloads = list(payloads)
        self.param_calls = []

    def get(self, url, params=None, timeout=None, stream=False):
        del stream
        self.param_calls.append(params)
        return _FakeResponse(self.payloads.pop(0))


def test_fetch_eco_one_uses_market_average_row(monkeypatch):
    """KAMIS 친환경 API의 평균값은 시군구(countyname)가 아니라 판매장(marketname)으로 온다."""
    payload = {
        "condition": [{"code": "000", "message": "Success."}],
        "data": {
            "item": [
                {
                    "countyname": "서울",
                    "marketname": "전문점",
                    "unit": "1kg",
                    "regday": "05/12",
                    "price": "9,100",
                },
                {
                    "countyname": "서울",
                    "marketname": "평균",
                    "unit": "1kg",
                    "regday": "05/13",
                    "price": "8,500",
                },
            ]
        },
    }
    session = _FakeSession(payload)
    monkeypatch.setattr(kamis, "_get_session", lambda: session)

    entry = {
        "cat_code": "100",
        "cat_name": "식량작물",
        "item_code": "111",
        "item_name": "쌀",
        "kind_code": "02",
        "kind_name": "백미",
        "unit": "1kg",
    }

    row = kamis._fetch_eco_one(
        entry,
        "07",
        "2026-05-01",
        "2026-05-13",
        "cert-key",
        "cert-id",
        datetime(2026, 5, 1),
        datetime(2026, 5, 13),
    )

    assert row is not None
    assert row["grade"] == "유기농"
    assert row["date"] == "2026-05-13"
    assert row["price_avg"] == "8,500"
    assert session.params["p_countrycode"] == ""


def test_get_eco_price_uses_45_day_default_lookback(monkeypatch):
    """KAMIS 친환경 주간가격은 2주 이상 공백이 생길 수 있어 기본 조회폭을 넉넉히 둔다."""
    calls = []
    kamis._last_success.pop("eco_price:all", None)
    monkeypatch.delenv("KAMIS_ECO_LOOKBACK_DAYS", raising=False)
    monkeypatch.setattr(kamis, "datetime", _FixedDatetime)
    monkeypatch.setattr(kamis, "_get_credentials", lambda: ("cert-key", "cert-id"))
    monkeypatch.setattr(kamis.price_cache, "get", lambda key: None)
    monkeypatch.setattr(kamis.price_cache, "set", lambda key, value: None)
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

    def fake_fetch(entry, grade_code, start_s, end_s, cert_key, cert_id, start_dt, end_dt):
        calls.append((start_s, end_s, start_dt, end_dt))
        return {
            "category": entry["cat_name"],
            "cat_code": entry["cat_code"],
            "item_code": entry["item_code"],
            "kind_code": entry["kind_code"],
            "name": entry["item_name"],
            "kind": entry["kind_name"],
            "unit": entry["unit"],
            "grade_code": grade_code,
            "grade": "유기농",
            "date": "2026-04-28",
            "price_avg": "7,045",
        }

    monkeypatch.setattr(kamis, "_fetch_eco_one", fake_fetch)

    result = kamis.get_eco_price()

    assert result["status"] == "ok"
    assert result["period"] == "2026-03-29 ~ 2026-05-13"
    assert len(result["items"]) == 1
    assert calls[0][0] == "2026-03-29"
    assert calls[0][1] == "2026-05-13"


def test_get_eco_price_restores_file_snapshot_when_upstream_has_no_rows(monkeypatch, tmp_path):
    """프로세스 재시작 뒤 KAMIS가 빈 응답이어도 마지막 정상 친환경 가격 스냅샷을 보여준다."""
    kamis._last_success.pop("eco_price:all", None)
    monkeypatch.setenv("ORFA_PRICE_SNAPSHOT_DIR", str(tmp_path))
    monkeypatch.setattr(kamis, "datetime", _FixedDatetime)
    monkeypatch.setattr(kamis, "_get_credentials", lambda: ("cert-key", "cert-id"))
    monkeypatch.setattr(kamis.price_cache, "get", lambda key: None)
    monkeypatch.setattr(kamis.price_cache, "set", lambda key, value: None)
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
    rows = [
        {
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
        None,
    ]

    def fake_fetch(*args):
        return rows.pop(0)

    monkeypatch.setattr(kamis, "_fetch_eco_one", fake_fetch)

    fresh = kamis.get_eco_price()
    assert fresh["status"] == "ok"
    assert fresh["items"][0]["price_avg"] == "7,045"

    kamis._last_success.pop("eco_price:all", None)
    cached = kamis.get_eco_price()

    assert cached["status"] == "cached"
    assert cached["cache_source"] == "file"
    assert "마지막 정상 수신" in cached["message"]
    assert cached["period"] == "2026-03-29 ~ 2026-05-13"
    assert cached["items"][0]["name"] == "쌀"
    assert cached["items"][0]["price_avg"] == "7,045"


def test_fetch_eco_one_retries_with_kamis_web_grade_code(monkeypatch):
    """친환경 공개 화면의 등급 코드(유기농=1)도 함께 시도해 빈 응답을 보완한다."""
    empty_payload = {
        "condition": [{"code": "000", "message": "Success."}],
        "data": {"item": []},
    }
    mapped_grade_payload = {
        "condition": [{"code": "000", "message": "Success."}],
        "data": {
            "item": [
                {
                    "countyname": "전국",
                    "marketname": "평균",
                    "unit": "4kg",
                    "regday": "05/13",
                    "price": "28,181",
                }
            ]
        },
    }
    session = _SequencedSession([empty_payload, mapped_grade_payload])
    monkeypatch.setattr(kamis, "_get_session", lambda: session)

    entry = {
        "cat_code": "100",
        "cat_name": "식량작물",
        "item_code": "111",
        "item_name": "쌀",
        "kind_code": "02",
        "kind_name": "백미",
        "unit": "4kg",
    }

    row = kamis._fetch_eco_one(
        entry,
        "07",
        "2026-05-01",
        "2026-05-13",
        "cert-key",
        "cert-id",
        datetime(2026, 5, 1),
        datetime(2026, 5, 13),
    )

    assert row is not None
    assert row["grade_code"] == "07"
    assert row["grade"] == "유기농"
    assert row["date"] == "2026-05-13"
    assert row["price_avg"] == "28,181"
    assert [params["p_productrankcode"] for params in session.param_calls] == ["07", "1"]
