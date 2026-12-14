"""기상특보(WthrWrnInfoService getPwnStatus) 파싱·지역 매칭·엔드포인트 안전 응답."""

import pytest
from fastapi.testclient import TestClient

from backend.api import weather_warnings
from backend.api.cache import weather_warning_cache
from backend.api.weather_warnings import (
    fetch_national_warning_status,
    match_warning_region,
    parse_warning_status_text,
)
from backend.main import app

# 2026-07-23 18:30 실제 통보문(t6)을 축약한 픽스처 — 괄호·중첩괄호·제외·광역시 축약 포함
T6_FIXTURE = (
    "o 폭염경보 : 강원도(동해평지, 삼척평지), 전라남도(담양, 화순, 완도(여서도 제외)), "
    "경상북도(문경, 영주, 울진산지 제외), 광주, 부산(부산동부 제외)\r\n"
    "o 폭염주의보 : 경기도(안산, 김포, 용인남부), 전라남도(나주동남부, 나주서북부, 무안북부), "
    "전북자치도(정읍, 군산어청도 제외), 세종\r\n"
)


class FakeResponse:
    def __init__(self, payload, status_code=200):
        self._payload = payload
        self.status_code = status_code

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")

    def json(self):
        return self._payload


def _pwn_payload(t6: str, tm_fc: int = 202607231830, result_code: str = "00"):
    return {
        "response": {
            "header": {"resultCode": result_code, "resultMsg": "NORMAL_SERVICE"},
            "body": {"items": {"item": [{"t6": t6, "t7": "o 없음", "tmFc": tm_fc, "tmSeq": 415}]}},
        }
    }


@pytest.fixture(autouse=True)
def _clear_warning_cache():
    weather_warning_cache.clear()
    yield
    weather_warning_cache.clear()


# ---------- t6 파싱 ----------

def test_parse_warning_status_text_structures_titles_and_regions():
    warnings = parse_warning_status_text(T6_FIXTURE)

    assert [w["title"] for w in warnings] == ["폭염경보", "폭염주의보"]
    assert warnings[0]["kind"] == "폭염"
    assert warnings[0]["level"] == "경보"
    assert warnings[1]["level"] == "주의보"

    gangwon = warnings[0]["regions"][0]
    assert gangwon["name"] == "강원도"
    assert gangwon["included"] == ["동해평지", "삼척평지"]

    # 중첩 괄호 "완도(여서도 제외)"는 완도 포함으로 파싱
    jeonnam = warnings[0]["regions"][1]
    assert "완도" in jeonnam["included"]

    # "울진산지 제외"는 제외 목록으로 분리
    gyeongbuk = warnings[0]["regions"][2]
    assert gyeongbuk["included"] == ["문경", "영주"]
    assert gyeongbuk["excluded"] == ["울진산지"]

    # 광역시 축약 표기(detail 없음)
    gwangju = warnings[0]["regions"][3]
    assert gwangju == {"name": "광주", "included": [], "excluded": []}


def test_parse_warning_status_text_none_returns_empty():
    assert parse_warning_status_text("o 없음\r\n\r\n") == []
    assert parse_warning_status_text("o 없 음\r\n") == []
    assert parse_warning_status_text("") == []


# ---------- 지역 매칭 ----------

def _warning(index: int) -> dict:
    return parse_warning_status_text(T6_FIXTURE)[index]


def test_match_sigungu_stem_hits_warning_zone_tokens():
    # 나주시 → 어간 "나주"가 특보구역 "나주동남부/나주서북부"에 전방일치
    match = match_warning_region(_warning(1), "전라남도", "나주시")

    assert match["matched"] is True
    assert match["scope"] == "sigungu"
    assert match["matched_regions"] == ["나주동남부", "나주서북부"]


def test_match_metro_city_short_name_and_full_sido_coverage():
    # 광주광역시는 통보문에 "광주"(detail 없음) → 시도 전역 매칭
    match = match_warning_region(_warning(0), "광주광역시", "북구")

    assert match["matched"] is True
    assert match["scope"] == "sido_all"


def test_match_exclusion_only_detail_counts_as_sido_wide():
    match = match_warning_region(_warning(0), "부산광역시", "해운대구")

    assert match["matched"] is True
    assert match["scope"] == "sido_except"


def test_match_renamed_jeonbuk_sido_and_miss_case():
    # 전북특별자치도(격자표) ↔ 전북자치도(통보문) 매핑
    assert match_warning_region(_warning(1), "전북특별자치도", "정읍시")["matched"] is True
    # 같은 시도라도 포함 목록에 없는 시군구는 미매칭 (경보의 전남 목록에 나주 없음)
    assert match_warning_region(_warning(0), "전라남도", "나주시")["matched"] is False
    # 다른 시도는 미매칭
    assert match_warning_region(_warning(0), "충청북도", "청주시")["matched"] is False


def test_match_sido_only_request_matches_any_mention():
    match = match_warning_region(_warning(1), "전라남도")

    assert match["matched"] is True
    assert match["scope"] == "sido"


def test_broad_subregion_is_unknown_instead_of_false_no_warning():
    warning = parse_warning_status_text("o 대설주의보 : 제주도(제주도산지)\r\n")[0]

    match = match_warning_region(warning, "제주특별자치도", "제주시")

    assert match["matched"] is False
    assert match["uncertain"] is True
    assert match["scope"] == "subregion_unresolved"
    assert match["matched_regions"] == ["제주도산지"]


# ---------- 원천 호출·캐시·안전 응답 ----------

def test_fetch_national_status_parses_and_caches(monkeypatch):
    monkeypatch.setattr(weather_warnings, "_get_api_key", lambda: "test-key")
    calls = {"n": 0}

    def fake_get(url, *, params, timeout):
        calls["n"] += 1
        assert url.endswith("/getPwnStatus")
        assert params["stnId"] == "108"
        return FakeResponse(_pwn_payload(T6_FIXTURE))

    monkeypatch.setattr(weather_warnings, "get_with_retries", fake_get)

    first = fetch_national_warning_status()
    second = fetch_national_warning_status()

    assert first["status"] == "ok"
    assert first["announced_at"] == "2026-07-23 18:30"
    assert len(first["warnings"]) == 2
    assert second == first
    assert calls["n"] == 1  # 10분 TTL 캐시로 전국 1콜만 사용


def test_fetch_national_status_upstream_failure_degrades_gracefully(monkeypatch):
    monkeypatch.setattr(weather_warnings, "_get_api_key", lambda: "test-key")

    def fake_get(url, *, params, timeout):
        raise RuntimeError("boom")

    monkeypatch.setattr(weather_warnings, "get_with_retries", fake_get)

    result = fetch_national_warning_status()

    assert result["status"] == "unavailable"
    assert result["warnings"] == []


def test_fetch_national_status_without_key_is_unavailable(monkeypatch):
    monkeypatch.setattr(weather_warnings, "_get_api_key", lambda: "")

    result = fetch_national_warning_status()

    assert result["status"] == "unavailable"


def test_fetch_national_status_error_result_code_is_unavailable(monkeypatch):
    monkeypatch.setattr(weather_warnings, "_get_api_key", lambda: "test-key")
    monkeypatch.setattr(
        weather_warnings,
        "get_with_retries",
        lambda url, *, params, timeout: FakeResponse(_pwn_payload(T6_FIXTURE, result_code="30")),
    )

    assert fetch_national_warning_status()["status"] == "unavailable"


# ---------- 엔드포인트 ----------

def test_warnings_endpoint_marks_region_matches(monkeypatch):
    monkeypatch.setattr(weather_warnings, "_get_api_key", lambda: "test-key")
    monkeypatch.setattr(
        weather_warnings,
        "get_with_retries",
        lambda url, *, params, timeout: FakeResponse(_pwn_payload(T6_FIXTURE)),
    )

    response = TestClient(app).get(
        "/api/weather/warnings", params={"sido": "전라남도", "sigungu": "나주시"}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["region"] == {
        "sido": "전라남도",
        "sigungu": "나주시",
        "has_match": True,
        "has_unknown": False,
    }
    by_title = {w["title"]: w for w in body["warnings"]}
    assert by_title["폭염주의보"]["matched"] is True
    assert by_title["폭염주의보"]["matched_regions"] == ["나주동남부", "나주서북부"]
    assert by_title["폭염경보"]["matched"] is False


def test_warnings_endpoint_never_5xx_on_upstream_failure(monkeypatch):
    monkeypatch.setattr(weather_warnings, "_get_api_key", lambda: "test-key")

    def fake_get(url, *, params, timeout):
        raise RuntimeError("upstream down")

    monkeypatch.setattr(weather_warnings, "get_with_retries", fake_get)

    response = TestClient(app).get("/api/weather/warnings", params={"sido": "전라남도"})

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "unavailable"
    assert body["warnings"] == []
    assert body["region"]["has_match"] is False
