"""현행 MOIS 법정동 스냅샷과 계층형 주소 API 계약."""

import json

from backend.api import address


def test_legal_address_snapshot_has_current_provenance():
    meta_path = address.DATA_PATH.with_name("법정동코드.meta.json")
    meta = json.loads(meta_path.read_text(encoding="utf-8"))

    assert meta["effective_date"] == "2026-07-20"
    assert meta["active_rows"] >= 20_000
    assert len(meta["source_sha256"]) == 64
    assert len(meta["output_sha256"]) == 64


def test_sido_catalog_uses_current_2026_regions_only():
    names = [item["name"] for item in address.get_sido_list()["items"]]

    assert "세종특별자치시" in names
    assert "전남광주통합특별시" in names
    assert "광주광역시" not in names
    assert "전라남도" not in names


def test_compound_sigungu_resolves_its_real_dong_children():
    sigungu = address.get_sigungu_list("경기도")["items"]
    suwon = next(item for item in sigungu if item["name"] == "수원시 장안구")

    assert suwon["full_address"] == "경기도 수원시 장안구"
    dongs = address.get_dong_list(suwon["full_address"])["items"]
    assert any(item["name"] == "파장동" for item in dongs)


def test_single_tier_sejong_exposes_selectable_children():
    sigungu = address.get_sigungu_list("세종특별자치시")["items"]
    assert sigungu == [
        {
            "code": "36110",
            "name": "세종특별자치시",
            "region_cd": "3611000000",
            "full_address": "세종특별자치시",
        }
    ]
    dongs = address.get_dong_list("세종특별자치시")["items"]
    assert any(item["name"] == "집현동" for item in dongs)


def test_every_public_sigungu_has_dong_children():
    empty = []
    for sido in address.get_sido_list()["items"]:
        for sigungu in address.get_sigungu_list(sido["name"])["items"]:
            if not address.get_dong_list(sigungu["full_address"])["items"]:
                empty.append(sigungu["full_address"])
    assert empty == []


def test_rural_parent_resolves_current_ri():
    rows = address.get_ri_list("전남광주통합특별시 나주시 봉황면")["items"]
    assert any(item["name"] == "옥산리" for item in rows)
