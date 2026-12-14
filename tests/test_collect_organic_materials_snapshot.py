"""scripts/collect_organic_materials_snapshot.py — 변환·검증 가드·diff 규칙 검증."""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

SCRIPT_PATH = (
    Path(__file__).resolve().parents[1] / "scripts" / "collect_organic_materials_snapshot.py"
)

_spec = importlib.util.spec_from_file_location("collect_organic_materials_snapshot", SCRIPT_PATH)
script = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(script)


@pytest.fixture(autouse=True)
def _secure_test_endpoint(monkeypatch):
    monkeypatch.setattr(script, "GRID_BASE_URL", "https://example.test/openapi")
    monkeypatch.delenv(script.ALLOW_HTTP_GRID_ENV, raising=False)


def _grid_row(**overrides):
    row = {
        "ROW_NUM": 1,
        "PBLNTF_ID": "RGT20260305050364071",
        "PBLNTF_NO": "공시-2-4-258",
        "MTRIL_TYPE_NM": "병해충관리",
        "MTRIL_NM": "규조토+미생물",
        "PRODUCT_NM": "세이버스",
        "PBLNTF_REGST_DE": "20260319",
        "PBLNTF_BEGIN_DE": "20260319",
        "PBLNTF_END_DE": "20290318",
        "PRODUCT_PC": "30,000원/250g",
        "CMPNY_NM": "㈜팜한농",
        "CEO_NM": "개인정보보호",
        "BPLC_ADRES": "개인정보보호",
        "MANAGE_INSTT_NM": "강원대학교 산학협력단",
    }
    row.update(overrides)
    return row


def _item(usage="soil", **overrides):
    item = {
        "disclosure_id": "RGT1",
        "disclosure_no": "공시-1-1-001",
        "category": "토양개량 및 작물생육",
        "material_type": "혼합유기질",
        "brand_name": "왕관골드",
        "registered_at": "20240101",
        "valid_from": "20200101",
        "valid_to": "20991231",
        "price": "10,000원/20kg",
        "producer": "㈜미광",
        "agency": "기관",
        "usage_type": usage,
    }
    item.update(overrides)
    return item


# ---------- 변환 ----------


def test_transform_row_maps_pest_fields_and_drops_privacy():
    item = script.transform_row(_grid_row())

    assert item == {
        "disclosure_id": "RGT20260305050364071",
        "disclosure_no": "공시-2-4-258",
        "category": "병해충 관리용",  # 원문 "병해충관리" → 기존 스냅샷 표기로 정규화
        "material_type": "규조토+미생물",
        "brand_name": "세이버스",
        "registered_at": "20260319",
        "valid_from": "20260319",
        "valid_to": "20290318",
        "price": "30,000원/250g",
        "producer": "㈜팜한농",
        "agency": "강원대학교 산학협력단",
        "usage_type": "pest",
    }
    assert "CEO_NM" not in item and "BPLC_ADRES" not in item and "ROW_NUM" not in item


def test_transform_row_soil_keeps_raw_category_and_normalizes_dates():
    item = script.transform_row(
        _grid_row(
            MTRIL_TYPE_NM="토양개량 및 작물생육",
            PBLNTF_BEGIN_DE="2026-03-19",  # 구분자 포함 표기도 8자리로 정규화
            PBLNTF_END_DE="",
            PBLNTF_REGST_DE=None,
        )
    )

    assert item["usage_type"] == "soil"
    assert item["category"] == "토양개량 및 작물생육"
    assert item["valid_from"] == "20260319"
    assert item["valid_to"] == ""  # 결측은 빈 문자열(충전율 가드 대상)
    assert item["registered_at"] == ""


def test_build_items_dedupes_by_disclosure_id_keeping_first():
    rows = [
        _grid_row(),
        _grid_row(PRODUCT_NM="세이버스(중복행)"),  # 같은 PBLNTF_ID → 뒤 행 스킵
        _grid_row(PBLNTF_ID="RGT-2", PBLNTF_NO="공시-1-1-001", MTRIL_TYPE_NM="토양개량 및 작물생육"),
    ]

    items, stats = script.build_items(rows)

    assert len(items) == 2
    assert items[0]["brand_name"] == "세이버스"
    assert stats["duplicates"] == 1
    assert stats["unknown_type"] == 0


def test_build_items_counts_unknown_material_type():
    rows = [_grid_row(MTRIL_TYPE_NM="신규구분")]

    items, stats = script.build_items(rows)

    assert items[0]["usage_type"] == "soil"  # 미해석 구분은 soil 로 흡수
    assert stats["unknown_type"] == 1


# ---------- 검증 가드 ----------


def _relax_floors(monkeypatch, total=1, soil=0, pest=0):
    monkeypatch.setattr(script, "MIN_TOTAL_ITEMS", total)
    monkeypatch.setattr(script, "MIN_SOIL_ITEMS", soil)
    monkeypatch.setattr(script, "MIN_PEST_ITEMS", pest)


def test_validate_items_passes_healthy_set(monkeypatch):
    _relax_floors(monkeypatch, total=2, soil=1, pest=1)
    items = [_item(), _item(usage="pest", disclosure_no="공시-2-4-258", brand_name="세이버스")]

    assert script.validate_items(items, {"duplicates": 0, "unknown_type": 0}) == []


def test_validate_items_fails_on_low_total():
    failures = script.validate_items([_item()], {"duplicates": 0, "unknown_type": 0})

    assert any("총 건수 하한" in failure for failure in failures)


def test_validate_items_fails_on_missing_usage_mix(monkeypatch):
    _relax_floors(monkeypatch, total=1, soil=1, pest=1)
    failures = script.validate_items([_item()], {"duplicates": 0, "unknown_type": 0})

    assert any("pest 계열 하한" in failure for failure in failures)


def test_validate_items_fails_on_low_fill_rate(monkeypatch):
    _relax_floors(monkeypatch)
    # valid_to 절반 결측 → 95% 하한 위반.
    items = [_item(), _item(disclosure_no="공시-1-1-002", valid_to="")]

    failures = script.validate_items(items, {"duplicates": 0, "unknown_type": 0})

    assert any("valid_to 충전율" in failure for failure in failures)


def test_validate_items_fails_on_unknown_type_rate(monkeypatch):
    _relax_floors(monkeypatch)
    failures = script.validate_items([_item()], {"duplicates": 0, "unknown_type": 1})

    assert any("자재구분 미해석" in failure for failure in failures)


# ---------- 페이로드·diff ----------


def test_build_payload_counts_valid_today():
    from datetime import datetime

    now = datetime(2026, 7, 23, 6, 0, tzinfo=script.KST)
    items = [
        _item(),  # 유효 (2020~2099)
        _item(disclosure_no="공시-1-1-002", valid_from="20100101", valid_to="20110101"),  # 만료
        _item(usage="pest", disclosure_no="공시-2-5-000", valid_from="", valid_to=""),  # 기간 미상
    ]

    payload = script.build_payload(items, now)

    assert payload["data_date"] == "2026-07-23"
    assert payload["source"] == script.SOURCE_LABEL
    assert payload["counts"] == {"total": 3, "soil": 2, "pest": 1, "valid_today": 1}
    assert payload["items"] is items


def test_diff_counts_new_and_dropped():
    old = [_item(), _item(disclosure_no="공시-9-9-900")]
    new = [_item(), _item(disclosure_no="공시-0-0-001"), _item(disclosure_no="공시-0-0-002")]

    assert script.diff_counts(old, new) == {"new": 2, "dropped": 1}


# ---------- 페이지 순회 ----------


class _FakeResponse:
    def __init__(self, payload, status_code=200):
        self._payload = payload
        self.status_code = status_code

    def raise_for_status(self):
        return None

    def json(self):
        return self._payload


def _grid_payload(rows, total, code="INFO-000", message="정상"):
    return {
        script.GRID_ID: {
            "totalCnt": total,
            "result": {"code": code, "message": message},
            "row": rows,
        }
    }


def test_fetch_all_rows_rejects_http_without_owner_override_before_network_or_key_url_construction(monkeypatch):
    called = False

    def forbidden_get(*_args, **_kwargs):
        nonlocal called
        called = True
        raise AssertionError("HTTP 원천에서는 requests.get이 호출되면 안 됨")

    monkeypatch.setattr(script, "GRID_BASE_URL", "http://example.invalid:7080/openapi")
    monkeypatch.setattr("requests.get", forbidden_get)

    with pytest.raises(script.CollectError, match=script.ALLOW_HTTP_GRID_ENV) as exc_info:
        script.fetch_all_rows("must-not-appear")

    assert called is False
    assert "must-not-appear" not in str(exc_info.value)


def test_fetch_all_rows_allows_http_with_owner_override(monkeypatch):
    calls = []

    def fake_get(url, timeout, allow_redirects):
        calls.append(url)
        assert timeout == script.REQUEST_TIMEOUT
        assert allow_redirects is False
        return _FakeResponse(_grid_payload([_grid_row()], 1))

    monkeypatch.setattr(script, "GRID_BASE_URL", "http://example.invalid:7080/openapi")
    monkeypatch.setenv(script.ALLOW_HTTP_GRID_ENV, "1")
    monkeypatch.setattr("requests.get", fake_get)

    rows, total = script.fetch_all_rows("test-key")

    assert total == 1
    assert len(rows) == 1
    assert calls == [
        f"http://example.invalid:7080/openapi/test-key/json/{script.GRID_ID}/1/1000"
    ]


def test_fetch_all_rows_pages_until_total(monkeypatch):
    monkeypatch.setattr(script, "PAGE_SIZE", 2)
    pages = {
        (1, 2): _grid_payload([_grid_row(), _grid_row(PBLNTF_ID="R2")], 3),
        (3, 4): _grid_payload([_grid_row(PBLNTF_ID="R3")], 3),
    }
    calls = []

    def fake_get(url, timeout, allow_redirects):
        assert "test-key" in url
        assert allow_redirects is False
        start, end = (int(part) for part in url.rsplit("/", 2)[-2:])
        calls.append((start, end))
        return _FakeResponse(pages[(start, end)])

    monkeypatch.setattr("requests.get", fake_get)

    rows, total = script.fetch_all_rows("test-key")

    assert total == 3
    assert len(rows) == 3
    assert calls == [(1, 2), (3, 4)]


def test_fetch_all_rows_raises_on_error_code(monkeypatch):
    monkeypatch.setattr(
        "requests.get",
        lambda url, timeout, allow_redirects: _FakeResponse(_grid_payload([], 0, code="INFO-100", message="인증 실패")),
    )

    with pytest.raises(script.CollectError, match="INFO-100"):
        script.fetch_all_rows("test-key")


def test_fetch_all_rows_raises_on_short_delivery(monkeypatch):
    monkeypatch.setattr(script, "PAGE_SIZE", 2)
    pages = {
        (1, 2): _grid_payload([_grid_row(), _grid_row(PBLNTF_ID="R2")], 4),
        (3, 4): _grid_payload([_grid_row(PBLNTF_ID="R3")], 4),  # 4건이어야 하는데 3건만 도착
    }
    monkeypatch.setattr(
        "requests.get",
        lambda url, timeout, allow_redirects: _FakeResponse(pages[tuple(int(p) for p in url.rsplit("/", 2)[-2:])]),
    )

    with pytest.raises(script.CollectError, match="전량 미달"):
        script.fetch_all_rows("test-key")


def test_fetch_all_rows_raises_on_total_mismatch(monkeypatch):
    monkeypatch.setattr(script, "PAGE_SIZE", 2)
    pages = {
        (1, 2): _grid_payload([_grid_row(), _grid_row(PBLNTF_ID="R2")], 4),
        (3, 4): _grid_payload([_grid_row(PBLNTF_ID="R3")], 5),  # 수집 중 totalCnt 변동
    }
    monkeypatch.setattr(
        "requests.get",
        lambda url, timeout, allow_redirects: _FakeResponse(pages[tuple(int(p) for p in url.rsplit("/", 2)[-2:])]),
    )

    with pytest.raises(script.CollectError, match="totalCnt 불일치"):
        script.fetch_all_rows("test-key")


def test_mask_key_hides_secret_in_errors():
    masked = script._mask_key("http://host/openapi/SECRET123/json 요청 실패", "SECRET123")

    assert "SECRET123" not in masked
    assert "***" in masked


def test_fetch_all_rows_rejects_redirects(monkeypatch):
    monkeypatch.setattr(
        "requests.get",
        lambda url, timeout, allow_redirects: _FakeResponse({}, status_code=302),
    )

    with pytest.raises(script.CollectError, match="HTTP status 302"):
        script.fetch_all_rows("test-key")
