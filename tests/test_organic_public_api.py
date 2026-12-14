from __future__ import annotations

import json

from fastapi.testclient import TestClient

from backend.api.cache import materials_cache
from backend.main import app
from backend.routers import organic


class FakeResponse:
    def __init__(self, payload, text=None, status_code=200):
        self._payload = payload
        self.text = text if text is not None else ""
        self.status_code = status_code

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")

    def json(self):
        return self._payload


def _client():
    return TestClient(app)


# ---------- 카탈로그 픽스처 (Grid 일간 스냅샷 세대 + 구세대 폴백 행) ----------


def _catalog_fixture():
    return {
        "data_date": "2026-07-23",
        "source": "테스트 스냅샷",
        "items": [
            {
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
                "agency": "국립순천대학교 산학협력단",
                "usage_type": "soil",
            },
            {
                # usage_type 없는 과거 행 → soil 로 취급되어야 한다.
                "disclosure_id": "RGT2",
                "disclosure_no": "공시-1-1-002",
                "category": "토양개량 및 작물생육",
                "material_type": "퇴비",
                "brand_name": "옛날퇴비",
                "registered_at": "20230101",
                "valid_from": "20100101",
                "valid_to": "20110101",
                "price": "",
                "producer": "옛날농산",
                "agency": "인증기관",
            },
            {
                # Grid 세대 pest — 실제 유효기간·가격 보유.
                "disclosure_id": "RGT20260305050364071",
                "disclosure_no": "공시-2-4-258",
                "category": "병해충 관리용",
                "material_type": "규조토+미생물",
                "brand_name": "세이버스",
                "registered_at": "20260319",
                "valid_from": "20260319",
                "valid_to": "20290318",
                "price": "30,000원/250g",
                "producer": "㈜팜한농",
                "agency": "강원대학교 산학협력단",
                "usage_type": "pest",
            },
            {
                # Grid 세대 pest — 만료 이력 건. valid_only 에서 걸러져야 한다.
                "disclosure_id": "RGT9",
                "disclosure_no": "공시-2-5-999",
                "category": "병해충 관리용",
                "material_type": "충해관리용",
                "brand_name": "만료방제",
                "registered_at": "20200101",
                "valid_from": "20200101",
                "valid_to": "20230101",
                "price": "",
                "producer": "만료업체",
                "agency": "인증기관",
                "usage_type": "pest",
            },
            {
                # 구세대(연간 CSV) pest 폴백 행 — 유효기간 없이 기준일만 보유.
                "disclosure_id": "",
                "disclosure_no": "공시-2-5-133",
                "category": "병해충 관리용",
                "material_type": "충해관리용",
                "brand_name": "총채지옥",
                "registered_at": "",
                "valid_from": "",
                "valid_to": "",
                "price": "",
                "producer": "㈜고려바이오연구소",
                "agency": "강원대학교 산학협력단",
                "usage_type": "pest",
                "data_reference_date": "2026-06-16",
            },
        ],
    }


# ---------- /materials (스냅샷 검색 — 구 keyless export 대체) ----------


def test_materials_search_uses_snapshot(monkeypatch):
    monkeypatch.setattr(organic, "_materials_catalog", _catalog_fixture)

    response = _client().get("/api/organic/materials", params={"q": "세이버스"})

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["searched_by"] == "PRODUCT_NM"
    assert body["total_count"] == 1
    assert body["data_date"] == "2026-07-23"
    assert "스냅샷" in body["source"]
    item = body["items"][0]
    # 구 keyless 응답과 같은 필드명 유지 (챗봇 등 외부 소비자 호환).
    assert item["notice_number"] == "공시-2-4-258"
    assert item["product_name"] == "세이버스"
    assert item["material_type"] == "병해충 관리용"
    assert item["material_name"] == "규조토+미생물"
    assert item["company_name"] == "㈜팜한농"
    assert item["notice_registered_on"] == "20260319"
    assert item["notice_started_on"] == "20260319"
    assert item["public_status"] == "유기농업자재 공시·품질인증 공개자료"


def test_materials_search_numeric_query_matches_disclosure_no(monkeypatch):
    monkeypatch.setattr(organic, "_materials_catalog", _catalog_fixture)

    response = _client().get("/api/organic/materials", params={"q": "2-4-258"})

    assert response.status_code == 200
    body = response.json()
    assert body["searched_by"] == "PBLNTF_NO"
    assert body["total_count"] == 1
    assert body["items"][0]["notice_number"] == "공시-2-4-258"


def test_materials_search_does_not_treat_numeric_brand_as_disclosure_id(monkeypatch):
    catalog = _catalog_fixture()
    catalog["items"].append({
        "disclosure_id": "X-101",
        "disclosure_no": "공시-9-9-999",
        "brand_name": "101 생육플러스",
        "material_type": "토양개량용",
        "producer": "숫자상표사",
        "registered_at": "20260801",
        "usage_type": "soil",
        "valid_from": "20260801",
        "valid_to": "20290801",
    })
    monkeypatch.setattr(organic, "_materials_catalog", lambda: catalog)

    response = _client().get("/api/organic/materials", params={"q": "101 생육"})

    assert response.status_code == 200
    body = response.json()
    assert body["searched_by"] == "ALL"
    assert [item["product_name"] for item in body["items"]] == ["101 생육플러스"]


def test_materials_search_orders_by_registration_and_limits(monkeypatch):
    monkeypatch.setattr(organic, "_materials_catalog", _catalog_fixture)

    response = _client().get("/api/organic/materials", params={"q": "관", "limit": 2})

    assert response.status_code == 200
    body = response.json()
    # "관"은 왕관골드(brand)·충해관리용(material_type)·총채지옥/만료방제 계열에 걸린다.
    assert body["total_count"] >= 3
    assert len(body["items"]) == 2
    # 최신 등재 우선 정렬 — 세이버스(2026)가 왕관골드(2024)보다 앞.
    registered = [item["notice_registered_on"] for item in body["items"]]
    assert registered == sorted(registered, reverse=True)


def test_materials_search_snapshot_unavailable(monkeypatch):
    monkeypatch.setattr(
        organic, "_materials_catalog", lambda: {"data_date": "", "source": "", "items": []}
    )

    response = _client().get("/api/organic/materials", params={"q": "퇴비"})

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "snapshot_unavailable"
    assert body["items"] == []
    assert "불러오지 못했습니다" in body["message"]


# ---------- /materials/catalog (스냅샷, soil+pest 용도) ----------


def test_materials_catalog_defaults_to_soil_usage(monkeypatch):
    monkeypatch.setattr(organic, "_materials_catalog", _catalog_fixture)

    response = _client().get("/api/organic/materials/catalog")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["usage"] == "soil"
    assert body["scope"] == "토양개량 및 작물생육용 공시자재"
    assert body["data_date"] == "2026-07-23"
    assert body["total"] == 2  # soil 계열 전체(만료 포함)
    # 기본값 valid_only=true → 유효한 soil 1건만, pest 행은 기본 화면에 섞이지 않는다.
    assert [item["disclosure_no"] for item in body["items"]] == ["공시-1-1-001"]
    assert body["items"][0]["usage_type"] == "soil"
    # 유효 건수: soil=왕관골드 1, pest=세이버스(실기간 유효)+총채지옥(구세대 기준일 유효) 2.
    assert body["usage_counts"] == {"soil": 1, "pest": 2}


def test_materials_catalog_pest_checks_real_validity(monkeypatch):
    monkeypatch.setattr(organic, "_materials_catalog", _catalog_fixture)

    response = _client().get("/api/organic/materials/catalog", params={"usage": "pest"})

    assert response.status_code == 200
    body = response.json()
    assert body["usage"] == "pest"
    assert body["scope"] == "병해충 관리용 공시자재"
    # pest 별도 기준일이 없는 일간 스냅샷 → data_date 로 수렴.
    assert body["data_date"] == "2026-07-23"
    assert body["total"] == 3  # pest 전체(만료 포함)
    # valid_only=true(기본) → 만료방제(20230101 종료)는 걸러진다.
    assert [item["brand_name"] for item in body["items"]] == ["세이버스", "총채지옥"]
    by_name = {item["brand_name"]: item for item in body["items"]}
    assert by_name["세이버스"]["is_valid"] is True
    assert by_name["세이버스"]["valid_to"] == "20290318"
    assert by_name["세이버스"]["price"] == "30,000원/250g"
    # 구세대 폴백 행은 기준일 유효 취급을 유지한다.
    assert by_name["총채지옥"]["is_valid"] is True
    assert by_name["총채지옥"]["data_reference_date"] == "2026-06-16"


def test_materials_catalog_pest_expired_visible_without_valid_only(monkeypatch):
    monkeypatch.setattr(organic, "_materials_catalog", _catalog_fixture)

    response = _client().get(
        "/api/organic/materials/catalog", params={"usage": "pest", "valid_only": "false"}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["matched"] == 3
    by_name = {item["brand_name"]: item for item in body["items"]}
    assert by_name["만료방제"]["is_valid"] is False


def test_materials_catalog_legacy_pest_data_date_still_honored(monkeypatch):
    legacy = _catalog_fixture()
    legacy["data_date"] = "2026-07-07"
    legacy["pest_data_date"] = "2026-06-16"
    monkeypatch.setattr(organic, "_materials_catalog", lambda: legacy)

    response = _client().get("/api/organic/materials/catalog", params={"usage": "pest"})

    assert response.status_code == 200
    assert response.json()["data_date"] == "2026-06-16"


def test_materials_catalog_usage_all_counts_and_order(monkeypatch):
    monkeypatch.setattr(organic, "_materials_catalog", _catalog_fixture)

    response = _client().get(
        "/api/organic/materials/catalog", params={"usage": "all", "valid_only": "false"}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 5
    assert body["matched"] == 5
    assert body["usage_counts"] == {"soil": 2, "pest": 3}  # valid_only 해제 → 만료 포함
    # 등재일 최신 우선, 등재일 없는 구세대 행은 뒤에서 상표명 가나다.
    assert [item["brand_name"] for item in body["items"]] == [
        "세이버스", "왕관골드", "옛날퇴비", "만료방제", "총채지옥",
    ]


def test_materials_catalog_search_matches_pest_rows(monkeypatch):
    monkeypatch.setattr(organic, "_materials_catalog", _catalog_fixture)

    response = _client().get(
        "/api/organic/materials/catalog", params={"usage": "pest", "q": "총채"}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["matched"] == 1
    assert body["items"][0]["disclosure_no"] == "공시-2-5-133"
    # 알약 옆 건수도 검색어를 따른다 — 결과 건수와 맞아야 한다
    assert body["usage_counts"]["pest"] == body["matched"]


def test_materials_catalog_kind_from_disclosure_number(monkeypatch):
    monkeypatch.setattr(organic, "_materials_catalog", _catalog_fixture)

    response = _client().get("/api/organic/materials/catalog", params={"usage": "all"})

    assert response.status_code == 200
    body = response.json()
    by_no = {item["disclosure_no"]: item for item in body["items"]}
    assert by_no["공시-1-1-001"]["material_kind"] == "soil-amend"
    assert by_no["공시-1-1-001"]["material_kind_label"] == "토양개량용"
    assert by_no["공시-2-4-258"]["material_kind"] == "disease"
    assert by_no["공시-2-5-133"]["material_kind_label"] == "충해관리용"
    assert body["kind_counts"] == {
        "soil-amend": 1, "crop-growth": 0, "soil-crop": 0,
        "disease": 1, "insect": 1, "disease-insect": 0,
    }
    assert body["kind_labels"]["disease-insect"] == "병해충관리용"


def test_materials_catalog_filters_by_kind(monkeypatch):
    monkeypatch.setattr(organic, "_materials_catalog", _catalog_fixture)

    response = _client().get(
        "/api/organic/materials/catalog",
        params={"usage": "pest", "kind": "insect", "valid_only": "false"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["kind"] == "insect"
    assert [item["disclosure_no"] for item in body["items"]] == ["공시-2-5-999", "공시-2-5-133"]
    assert body["total"] == 2
    # 건수는 검색어·구분과 무관하게 계열 전체 기준(valid_only 해제 → 만료 포함).
    assert body["usage_counts"] == {"soil": 2, "pest": 3}


def test_materials_catalog_rejects_unknown_kind(monkeypatch):
    monkeypatch.setattr(organic, "_materials_catalog", _catalog_fixture)

    response = _client().get("/api/organic/materials/catalog", params={"kind": "fertilizer"})

    assert response.status_code == 422


def test_materials_disclosure_digit_beats_source_category(monkeypatch):
    # 원천 category가 번호와 어긋난 행(실제: 메타알데하이드 '팽다이' 공시-3-5-059가
    # 토양개량 계열로 실림) → 번호의 구분(충해관리용)을 따른다.
    catalog = {
        "data_date": "2026-10-22",
        "source": "테스트",
        "items": [{
            "disclosure_id": "RGTX",
            "disclosure_no": "공시-3-5-059(공시-1-5-067)",
            "category": "토양개량 및 작물생육",
            "material_type": "메타알데하이드",
            "brand_name": "팽다이",
            "registered_at": "20180101",
            "valid_from": "20241228",
            "valid_to": "20991227",
            "price": "",
            "producer": "업체",
            "agency": "국립순천대학교 산학협력단",
            "usage_type": "soil",
        }],
    }
    monkeypatch.setattr(organic, "_materials_catalog", lambda: catalog)

    body = _client().get("/api/organic/materials/catalog", params={"usage": "pest"}).json()

    assert [item["brand_name"] for item in body["items"]] == ["팽다이"]
    assert body["items"][0]["usage_type"] == "pest"
    assert body["items"][0]["material_kind"] == "insect"
    assert body["usage_counts"] == {"soil": 0, "pest": 1}


def test_materials_renewed_ahead_counts_as_valid():
    # 원천은 공시 1건당 최신 기간만 싣는다: 미리 갱신되면 시작일이 미래로 바뀐다.
    renewed = {"registered_at": "20201125", "valid_from": "20261125", "valid_to": "20291124"}
    assert organic._material_is_valid(renewed, "20261022") is True
    assert organic._material_renewed_ahead(renewed, "20261022") is True
    assert organic._material_renewed_ahead(renewed, "20261125") is False
    # 등재일이 미래(아직 공시 전)면 유효로 보지 않는다.
    not_yet = {"registered_at": "20261101", "valid_from": "20261101", "valid_to": "20291031"}
    assert organic._material_is_valid(not_yet, "20261022") is False
    # 등재일이 없으면 예전처럼 시작일을 그대로 따른다.
    no_reg = {"registered_at": "", "valid_from": "20261125", "valid_to": "20291124"}
    assert organic._material_is_valid(no_reg, "20261022") is False
    # 종료일이 지났으면 갱신 여부와 무관하게 만료.
    expired = {"registered_at": "20200101", "valid_from": "20200101", "valid_to": "20230101"}
    assert organic._material_is_valid(expired, "20261022") is False


def test_materials_catalog_rejects_unknown_usage(monkeypatch):
    monkeypatch.setattr(organic, "_materials_catalog", _catalog_fixture)

    response = _client().get("/api/organic/materials/catalog", params={"usage": "fertilizer"})

    assert response.status_code == 422


# ---------- 카탈로그 로더 (Storage 우선 → 로컬 폴백) ----------


def _write_local_snapshot(tmp_path, payload):
    path = tmp_path / "organic_materials_snapshot.json"
    path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return path


def test_materials_loader_prefers_store_snapshot(monkeypatch):
    materials_cache.clear()
    # conftest 기본값(ORFA_PRICE_STORE_DISABLE=1)을 풀어 Storage 경로를 검증한다.
    monkeypatch.delenv("ORFA_PRICE_STORE_DISABLE", raising=False)
    store_payload = _catalog_fixture()
    monkeypatch.setattr(
        organic.price_store, "load_snapshot", lambda kind: (store_payload, "2026-07-23T06:00:00+00:00")
    )
    try:
        catalog = organic._materials_catalog()
        assert catalog["data_date"] == "2026-07-23"
        assert len(catalog["items"]) == 5
        # 성공 결과는 TTL 캐시에 남아 다음 호출에서 Storage 를 다시 부르지 않는다.
        monkeypatch.setattr(
            organic.price_store,
            "load_snapshot",
            lambda kind: (_ for _ in ()).throw(AssertionError("cached result expected")),
        )
        assert organic._materials_catalog()["data_date"] == "2026-07-23"
    finally:
        materials_cache.clear()


def test_materials_loader_falls_back_to_local_file(monkeypatch, tmp_path):
    materials_cache.clear()
    monkeypatch.delenv("ORFA_PRICE_STORE_DISABLE", raising=False)
    local_payload = {"data_date": "2026-07-07", "source": "로컬", "items": [{"brand_name": "로컬행"}]}
    monkeypatch.setattr(organic.price_store, "load_snapshot", lambda kind: None)
    monkeypatch.setattr(organic, "MATERIALS_SNAPSHOT_PATH", _write_local_snapshot(tmp_path, local_payload))
    try:
        catalog = organic._materials_catalog()
        assert catalog["data_date"] == "2026-07-07"
        assert catalog["items"][0]["brand_name"] == "로컬행"
    finally:
        materials_cache.clear()


def test_materials_loader_kill_switch_skips_store(monkeypatch, tmp_path):
    materials_cache.clear()
    monkeypatch.setenv("ORFA_PRICE_STORE_DISABLE", "1")
    monkeypatch.setattr(
        organic.price_store,
        "load_snapshot",
        lambda kind: (_ for _ in ()).throw(AssertionError("store must be skipped")),
    )
    local_payload = {"data_date": "2026-07-07", "source": "로컬", "items": [{"brand_name": "로컬행"}]}
    monkeypatch.setattr(organic, "MATERIALS_SNAPSHOT_PATH", _write_local_snapshot(tmp_path, local_payload))
    try:
        assert organic._materials_catalog()["data_date"] == "2026-07-07"
    finally:
        materials_cache.clear()


def test_materials_loader_empty_everything_not_cached(monkeypatch, tmp_path):
    materials_cache.clear()
    monkeypatch.delenv("ORFA_PRICE_STORE_DISABLE", raising=False)
    monkeypatch.setattr(organic.price_store, "load_snapshot", lambda kind: None)
    monkeypatch.setattr(organic, "MATERIALS_SNAPSHOT_PATH", tmp_path / "missing.json")
    try:
        assert organic._materials_catalog()["items"] == []
        # 실패 상태는 캐시하지 않는다 — 로컬 복구 즉시 반영되어야 한다.
        local_payload = {"data_date": "2026-07-08", "source": "로컬", "items": [{"brand_name": "복구행"}]}
        monkeypatch.setattr(
            organic, "MATERIALS_SNAPSHOT_PATH", _write_local_snapshot(tmp_path, local_payload)
        )
        assert organic._materials_catalog()["data_date"] == "2026-07-08"
    finally:
        materials_cache.clear()


def test_materials_loader_rejects_malformed_store_snapshot(monkeypatch, tmp_path):
    materials_cache.clear()
    monkeypatch.delenv("ORFA_PRICE_STORE_DISABLE", raising=False)
    malformed = {"data_date": "not-a-date", "source": "", "items": [{"brand_name": "위조행"}]}
    local_payload = {"data_date": "2026-07-07", "source": "로컬", "items": [{"brand_name": "로컬행"}]}
    monkeypatch.setattr(
        organic.price_store,
        "load_snapshot",
        lambda kind: (malformed, "2026-08-29T00:00:00+00:00"),
    )
    monkeypatch.setattr(organic, "MATERIALS_SNAPSHOT_PATH", _write_local_snapshot(tmp_path, local_payload))
    try:
        catalog = organic._materials_catalog()
        assert catalog["data_date"] == "2026-07-07"
        assert catalog["items"][0]["brand_name"] == "로컬행"
    finally:
        materials_cache.clear()
