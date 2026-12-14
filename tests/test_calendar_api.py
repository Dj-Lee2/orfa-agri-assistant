"""/api/calendar 라우터·서비스 검증 — docs/03 §6 스키마 + BRIEF(2단계 지역).

핵심 계약:
- region 미지정 → 전국 곡선(normals_national, 하위호환). 지정 → 지점 곡선(normals_station)
- 잘못된 region → 400 (조용한 전국 폴백 금지). 빈 region= → 미선택(200 전국)
- CALENDAR_REGION_ENABLED=0 → region 400, meta.region.enabled=false
- 산출 start 가 요청과 다르면 400 (§6-5 가드)
- warnings 는 응답 어디에도 없다
- 금칙어(적기·최적·권장·추천·알맞은 시기·맞춤·~하세요)가 응답 문안에 없다
- sample.csv(2040-69 시나리오)는 서빙 경로에서 절대 쓰지 않는다
- CALENDAR_ENABLED=0 이면 404
"""

import json
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.calendar_engine import service
from backend.routers import calendar as calendar_router

FORBIDDEN_WORDS = ["적기", "최적", "권장", "추천", "알맞은 시기", "맞춤", "하세요"]


def make_client() -> TestClient:
    app = FastAPI()
    app.include_router(calendar_router.router)
    return TestClient(app)


@pytest.fixture(scope="module")
def client():
    return make_client()


def test_crops_returns_17_in_dropdown_order(client):
    resp = client.get("/api/calendar/crops")
    assert resp.status_code == 200
    body = resp.json()
    crops = body["crops"]
    assert len(crops) == 17
    keys = [c["key"] for c in crops]
    assert len(set(keys)) == 17
    assert "bean" in keys  # 원본 결함 M5(오류 메시지 bean 누락) 재발 방지
    # 원본 CropModelsByCategory 순서: 벼 조→중→중만생이 맨 앞
    assert keys[:3] == ["earlyMatureRice", "middleMatureRice", "middleLateMatureRice"]
    for crop in crops:
        assert crop["name"] and crop["start_label"] and crop["category"]
    # 빈 화면 배너용 기상 메타 — 기본 창은 최근 15년 이동 평년(산출물이 있을 때), 없으면 1991–2020
    assert body["weather"]["status"] == "normals_national"
    if service.window_available("recent15"):
        assert body["weather"]["window"] == "recent15"
        assert body["weather"]["period"] == service.stations_meta("recent15")["period"]
    else:
        assert body["weather"]["period"] == "1991-2020"


def test_schedule_middle_rice_matches_spec_example(client):
    """docs/03 §6-2 예시 작물(중생종 벼, 이앙 2026-05-25) 대조 — v1(원본 수식) 계약."""
    resp = client.get(
        "/api/calendar/schedule",
        params={"crop": "middleMatureRice", "start": "2026-05-25", "logic": "v1"},
    )
    assert resp.status_code == 200
    body = resp.json()

    meta = body["meta"]
    assert meta["crop_key"] == "middleMatureRice"
    assert meta["start_date"] == "2026-05-25"
    assert meta["start_label"] == "이앙"
    # §6-2 counts 예시와 동일해야 함: 6건 중 gdd 2(수확·수비)·offset 3·input 1
    assert meta["counts"] == {"total": 6, "gdd": 2, "offset": 3, "input": 1}
    # region 미전송 → 전국 곡선 그대로(하위호환). 2단계에서 지역 기능은 켜져 있으나(enabled)
    # 이 응답에는 반영되지 않았다(applied=False).
    assert meta["weather"]["status"] == "normals_national"
    assert meta["weather"]["station"] is None
    assert meta["region"]["enabled"] is True
    assert meta["region"]["applied"] is False
    assert meta["engine"]["gdd_method"] == "m3"
    assert meta["engine"]["base_temperature"] == 7
    assert meta["engine"]["growth_gdd"] == [2500, 2600]
    assert "verification" not in meta  # 중생종은 검증 배너 대상 아님

    schedules = {s["name"]: s for s in body["schedules"]}
    assert set(schedules) == {"이앙", "수확", "파종", "기비", "분얼비", "수비"}
    assert schedules["이앙"]["basis"] == "input"
    assert schedules["이앙"]["date"] == "2026-05-25"
    assert schedules["이앙"]["basis_detail"] == "내가 정한 날"
    assert schedules["파종"]["basis"] == "offset"
    assert schedules["파종"]["date"] == "2026-04-30"  # 이앙 −25일 (§2-1)
    assert schedules["수확"]["basis"] == "gdd"
    assert schedules["수비"]["basis"] == "gdd"  # 출수(적산온도) 파생 — §2-1 ● 표기
    for s in body["schedules"]:
        assert s["date"] and isinstance(s["year_offset"], int)
        if s["ranged"]:
            assert s["date_end"] > s["date"] or s["date_end"] >= s["date"]

    # 생육단계: growth_range + 출수(events 전용)만 — 이앙·수확은 schedules 로만
    event_types = [e["type"] for e in body["events"]]
    assert event_types[0] == "growth_range"
    assert "heading" in event_types
    assert "transplant" not in event_types
    assert "harvest" not in event_types

    # 물관리 9단계 + name + 수심
    water = body["water_level"]
    assert [w["stage"] for w in water] == list(range(1, 10))
    names = [w["name"] for w in water]
    assert names[0] == "이앙전 물대기" and names[-1] == "완전물떼기"
    depths = {w["name"]: w["depth_cm"] for w in water}
    assert depths["이앙기"] == 2.5
    assert depths["중간물떼기"] == 0
    assert depths["등숙기"] == 8
    assert {w["basis"] for w in water} == {"offset", "gdd"}

    # season_end_date 는 모든 일정 종료일 이상
    assert meta["season_end_date"] >= max(
        (s["date_end"] or s["date"]) for s in body["schedules"]
    )

    # 숨긴 것 블록: 경고·수량병해충·간단관개·심는날 검증
    codes = [h["code"] for h in body["hidden"]]
    assert codes == ["warnings", "yield_pest", "irrigation_cycle", "start_validation"]

    # 경고는 응답 어디에도 없다
    assert "warnings" not in body
    assert "warnings" not in meta


def test_schedule_garlic_crosses_year(client):
    resp = client.get(
        "/api/calendar/schedule", params={"crop": "garlic", "start": "2026-09-26", "logic": "v1"}
    )
    assert resp.status_code == 200
    body = resp.json()

    schedules = {s["name"]: s for s in body["schedules"]}
    assert set(schedules) == {"파종", "수확"}
    assert schedules["파종"]["basis"] == "input"
    harvest = schedules["수확"]
    assert harvest["basis"] == "gdd"
    assert harvest["year_offset"] == 1  # 해 넘김
    assert harvest["date"].startswith("2027-")
    assert harvest["basis_detail"] == "적산온도 1000℃ 도달"

    # 저밀도 작물 안내 문장 (§2-2)
    notice_codes = [n["code"] for n in body["notices"]]
    assert "sparse_schedules" in notice_codes
    sparse = next(n for n in body["notices"] if n["code"] == "sparse_schedules")
    assert "작업은 2건" in sparse["text"]

    # 마늘은 생육단계 자료 없음 → growth_range 만
    assert [e["type"] for e in body["events"]] == ["growth_range"]
    assert body["water_level"] == []
    assert [h["code"] for h in body["hidden"]] == [
        "warnings",
        "yield_pest",
        "start_validation",
    ]


def test_verification_banner_crops(client):
    """§4-1(d) 3작물 + 실기상 새니티에서 확인된 벼 2품종."""
    expected = {
        "sweetPotato",
        "sesame",
        "autumnCabbage",
        "earlyMatureRice",
        "middleLateMatureRice",
    }
    for crop_key in expected:
        resp = client.get(
            "/api/calendar/schedule", params={"crop": crop_key, "start": "2026-06-01", "logic": "v1"}
        )
        assert resp.status_code == 200
        verification = resp.json()["meta"].get("verification")
        assert verification and verification["status"] == "gap_confirmed"
        assert "수확 시기를 그대로 쓰지 마십시오" in verification["text"]

    resp = client.get(
        "/api/calendar/schedule", params={"crop": "bean", "start": "2026-06-20"}
    )
    assert "verification" not in resp.json()["meta"]
    # v2: 벼는 dvr 모형이라 원본 수식 편차 배너를 걷는다. 고구마·참깨·가을배추는 유지.
    for crop_key in ("earlyMatureRice", "middleLateMatureRice"):
        meta = client.get(
            "/api/calendar/schedule", params={"crop": crop_key, "start": "2026-06-01", "logic": "v2"}
        ).json()["meta"]
        assert "verification" not in meta and meta["engine"]["gdd_method"] == "dvr"
    for crop_key in ("sweetPotato", "sesame", "autumnCabbage"):
        meta = client.get(
            "/api/calendar/schedule", params={"crop": crop_key, "start": "2026-06-01", "logic": "v2"}
        ).json()["meta"]
        assert meta["verification"]["status"] == "gap_confirmed"


def test_region_applied_uses_station_curve(client):
    """region 지정 → 해당 시군구 최근접 관측소 지점 곡선(status=normals_station)."""
    resp = client.get(
        "/api/calendar/schedule",
        params={"crop": "middleMatureRice", "start": "2026-05-25", "region": "5218000000"},
    )
    assert resp.status_code == 200
    meta = resp.json()["meta"]
    assert meta["weather"]["status"] == "normals_station"
    station = meta["weather"]["station"]
    assert station and station["name"] and station["stn_id"]
    assert isinstance(station["distance_km"], (int, float))
    region = meta["region"]
    assert region["enabled"] is True and region["applied"] is True
    assert region["code"] == "5218000000"
    assert region["sido"] and region["sigungu"] and region["station_name"]


def test_region_dong_code_resolves_to_sigungu(client):
    """읍면동 코드로 와도 시군구로 올려 해석(BRIEF D2) — 같은 시군구는 같은 지점."""
    # 정읍시 산외면 등 하위 코드(5218xxxxxx)는 정읍시(5218000000)와 같은 관측소로 수렴
    sigungu = client.get(
        "/api/calendar/schedule",
        params={"crop": "middleMatureRice", "start": "2026-05-25", "region": "5218000000"},
    ).json()["meta"]["weather"]["station"]["stn_id"]
    dong = client.get(
        "/api/calendar/schedule",
        params={"crop": "middleMatureRice", "start": "2026-05-25", "region": "5218025000"},
    ).json()["meta"]["weather"]["station"]["stn_id"]
    assert sigungu == dong


def test_region_invalid_code_400(client):
    for bad in ("99999", "abcdefghij", "0000000000"):
        resp = client.get(
            "/api/calendar/schedule",
            params={"crop": "middleMatureRice", "start": "2026-05-25", "region": bad},
        )
        assert resp.status_code == 400, bad
        assert "지역" in resp.json()["detail"]


def test_region_empty_param_is_national(client):
    """region= (빈 값) 은 미선택으로 간주 — 전국 곡선, 400 아님(URL 왕복 안전)."""
    resp = client.get(
        "/api/calendar/schedule",
        params={"crop": "middleMatureRice", "start": "2026-05-25", "region": ""},
    )
    assert resp.status_code == 200
    assert resp.json()["meta"]["weather"]["status"] == "normals_national"


def test_region_killswitch(client, monkeypatch):
    """CALENDAR_REGION_ENABLED=0 → region 400, meta.region.enabled=false, 미지정은 여전히 200."""
    from backend.config import settings

    monkeypatch.setattr(settings, "calendar_region_enabled", False)
    assert client.get("/api/calendar/crops").json()["region"]["enabled"] is False
    blocked = client.get(
        "/api/calendar/schedule",
        params={"crop": "middleMatureRice", "start": "2026-05-25", "region": "5218000000"},
    )
    assert blocked.status_code == 400
    national = client.get(
        "/api/calendar/schedule",
        params={"crop": "middleMatureRice", "start": "2026-05-25"},
    )
    assert national.status_code == 200
    assert national.json()["meta"]["region"]["enabled"] is False


def test_region_station_changes_gdd_not_offset(client):
    """§3-1 핵심 반증: 정읍 vs 철원 — gdd(수확)는 달라지고 offset(파종)은 0일."""
    base = {"crop": "middleMatureRice", "start": "2026-05-25"}
    jeongeup = client.get(
        "/api/calendar/schedule", params={**base, "region": "5218000000"}
    ).json()
    cheorwon = client.get(
        "/api/calendar/schedule", params={**base, "region": "5178000000"}
    ).json()
    js = {s["name"]: s for s in jeongeup["schedules"]}
    cs = {s["name"]: s for s in cheorwon["schedules"]}
    # offset(파종 = 이앙 −25일)은 지역 무관 → 완전 동일
    assert js["파종"]["basis"] == "offset"
    assert js["파종"]["date"] == cs["파종"]["date"]
    # gdd(수확 = 적산온도 도달)은 지역(관측소)에 따라 달라진다
    assert js["수확"]["basis"] == "gdd"
    assert js["수확"]["date"] != cs["수확"]["date"]
    # 두 지역은 서로 다른 관측소에 배정된다
    assert jeongeup["meta"]["weather"]["station"]["stn_id"] != cheorwon["meta"]["weather"]["station"]["stn_id"]


def test_station_curves_within_sane_range():
    """§3-3 위생: 채택 지점 연평균이 8~18℃ 범위 안.

    상한은 16→18℃로 정정됐다(오너 판정 2026-08-17, ADDENDUM-2 §E). 16℃ 밴드는 내륙
    표본만 보고 잡은 값이라 아열대 제주(제주184 16.35℃·서귀포189 17.15℃, KMA 공표
    평년 16.2/16.9℃와 일치)를 담지 못했다. 상세 근거는 calendar_engine/data/PROVENANCE.md.
    이 갱신은 기준 완화가 아니라 검증된 밴드 정정이다 — >18·<8 진짜 이상은 계속 차단된다.
    """
    meta = service.stations_meta()
    am = meta["annual_mean"]
    lo = meta["criteria"]["hygiene_annual_low"]
    hi = meta["criteria"]["hygiene_annual_high"]
    assert (lo, hi) == (8.0, 18.0), meta["criteria"]
    assert lo <= am["min"], am
    assert am["max"] <= hi, am
    assert meta["adopted_count"] >= 20


def test_invalid_inputs(client):
    assert (
        client.get(
            "/api/calendar/schedule", params={"crop": "nope", "start": "2026-05-25"}
        ).status_code
        == 400
    )
    assert (
        client.get(
            "/api/calendar/schedule",
            params={"crop": "middleMatureRice", "start": "05/25"},
        ).status_code
        == 400
    )
    assert (
        client.get(
            "/api/calendar/schedule", params={"crop": "middleMatureRice"}
        ).status_code
        == 400
    )


def test_start_override_guard_returns_400(client, monkeypatch):
    """§6-5: 엔진이 start 를 덮어쓴 결과는 그대로 내보내지 않는다."""

    real_compute = service.compute_schedule

    def fake_compute(crop_key, start_doy, stn_id=None, window=None, logic=None, cultivar=None):
        bundle = dict(real_compute(crop_key, start_doy, stn_id, window, logic, cultivar))
        bundle["start_doy"] = start_doy - 3  # 덮어쓰기 경로 흉내
        return bundle

    monkeypatch.setattr(calendar_router.service, "compute_schedule", fake_compute)
    resp = client.get(
        "/api/calendar/schedule",
        params={"crop": "middleMatureRice", "start": "2026-05-25"},
    )
    assert resp.status_code == 400
    assert "일정을 만들 수 없습니다" in resp.json()["detail"]


def test_kill_switch_disables_router(client, monkeypatch):
    from backend.config import settings

    monkeypatch.setattr(settings, "calendar_enabled", False)
    assert client.get("/api/calendar/crops").status_code == 404
    assert (
        client.get(
            "/api/calendar/schedule",
            params={"crop": "middleMatureRice", "start": "2026-05-25"},
        ).status_code
        == 404
    )


# ── 기온 자료 창(2026-10-04): recent15 기본 · wmo30 대조 · 폴백 표시 ───────────


def test_normals_window_default_and_available(client):
    """기본 창은 설정(recent15). 산출물이 있으면 그 창, 없으면 wmo30 으로 내려오되 표시한다."""
    body = client.get("/api/calendar/crops").json()
    assert set(body["normals"]["available"]) <= {"recent15", "wmo30"}
    assert "wmo30" in body["normals"]["available"]
    default = body["normals"]["default"]
    assert body["weather"]["window"] == default
    if service.window_available("recent15"):
        assert default == "recent15"
        assert body["weather"]["period"] != "1991-2020"
        assert "window_fallback" not in body["weather"]
    else:
        assert default == "wmo30"
        assert body["weather"]["window_fallback"] is True


def test_normals_wmo30_explicit_is_1991_2020(client):
    """normals=wmo30 은 예전 1991–2020 곡선 그대로(대조용·롤백 경로)."""
    body = client.get("/api/calendar/crops", params={"normals": "wmo30"}).json()
    assert body["weather"]["window"] == "wmo30"
    assert body["weather"]["period"] == "1991-2020"
    assert body["weather"]["status"] == "normals_national"
    resp = client.get(
        "/api/calendar/schedule",
        params={"crop": "middleMatureRice", "start": "2026-05-25", "normals": "wmo30"},
    )
    assert resp.status_code == 200
    meta = resp.json()["meta"]
    assert meta["weather"]["window"] == "wmo30"
    assert meta["weather"]["period"] == "1991-2020"
    assert meta["counts"] == {"total": 6, "gdd": 2, "offset": 3, "input": 1}


def test_normals_unknown_window_400(client):
    for bad in ("recent99", "x", "1991-2020"):
        resp = client.get("/api/calendar/crops", params={"normals": bad})
        assert resp.status_code == 400, bad
        assert "기온 자료 창" in resp.json()["detail"]
        resp = client.get(
            "/api/calendar/schedule",
            params={"crop": "middleMatureRice", "start": "2026-05-25", "normals": bad},
        )
        assert resp.status_code == 400, bad
    # 빈 값은 미지정 — 기본 창
    assert client.get("/api/calendar/crops", params={"normals": ""}).status_code == 200


@pytest.mark.skipif(not service.window_available("recent15"), reason="recent15 산출물 없음")
def test_recent15_is_warmer_and_harvest_earlier_than_wmo30(client):
    """최근 15년 창은 1991–2020 보다 따뜻해 ● 항목(수확)이 앞당겨진다. ○ 항목은 그대로."""
    base = {"crop": "middleMatureRice", "start": "2026-05-25", "region": "4165000000"}
    recent = client.get("/api/calendar/schedule", params={**base, "normals": "recent15"}).json()
    wmo = client.get("/api/calendar/schedule", params={**base, "normals": "wmo30"}).json()
    assert recent["meta"]["weather"]["window"] == "recent15"
    assert recent["meta"]["weather"]["status"] == "normals_station"
    assert "최근 15년" in recent["meta"]["weather"]["label"]
    assert recent["meta"]["weather"]["period"].split("-")[0] >= "2010"
    rs = {s["name"]: s for s in recent["schedules"]}
    ws = {s["name"]: s for s in wmo["schedules"]}
    assert rs["파종"]["date"] == ws["파종"]["date"]  # offset 은 창과 무관
    assert rs["수확"]["date"] <= ws["수확"]["date"]  # gdd 는 더 따뜻한 창에서 같거나 이르다
    # 창별 메타는 위생 밴드 안
    meta = service.stations_meta("recent15")
    assert meta["window"] == "recent15" and meta["years"] == 15
    assert meta["adopted_count"] >= 60
    assert 7.0 <= meta["annual_mean"]["min"] and meta["annual_mean"]["max"] <= 19.0
    assert 0 < meta["comparison_vs_wmo30"]["annual_mean_delta_avg"] < 2.0


@pytest.mark.skipif(not service.window_available("recent15"), reason="recent15 산출물 없음")
def test_recent15_region_map_covers_all_sigungu(client):
    wmo_map = service._region_map("wmo30")
    recent_map = service._region_map("recent15")
    assert set(recent_map) == set(wmo_map)
    adopted = {a["stn_id"] for a in service.stations_meta("recent15")["adopted"]}
    assert all(v["stn_id"] in adopted for v in recent_map.values())
    assert all(v["distance_km"] <= 80 for v in recent_map.values())


def test_normals_fallback_when_configured_window_missing(client, monkeypatch):
    """설정 창의 산출물이 없으면 wmo30 으로 계산하고 window_fallback 을 표시한다(조용한 폴백 금지)."""
    monkeypatch.setattr(service.settings, "calendar_normals", "recent15")
    monkeypatch.setattr(service, "NORMALS_WINDOWS", {"wmo30": service.DATA_DIR, "recent15": service.DATA_DIR / "nope"})
    body = client.get("/api/calendar/crops").json()
    assert body["normals"]["default"] == "wmo30"
    assert body["normals"]["available"] == ["wmo30"]
    assert body["weather"]["window"] == "wmo30"
    assert body["weather"]["window_fallback"] is True
    resp = client.get(
        "/api/calendar/schedule",
        params={"crop": "middleMatureRice", "start": "2026-05-25", "normals": "recent15"},
    )
    assert resp.status_code == 400
    assert "산출물이 없습니다" in resp.json()["detail"]


def test_no_forbidden_words_in_any_crop_response(client):
    """금칙어 CI 강제 (§4-1(c)) — 17작물 전 응답 문안 검사."""
    crops = client.get("/api/calendar/crops").json()["crops"]
    blobs = [json.dumps(crops, ensure_ascii=False)]
    for crop in crops:
        resp = client.get(
            "/api/calendar/schedule",
            params={"crop": crop["key"], "start": "2026-05-25"},
        )
        assert resp.status_code == 200, crop["key"]
        blobs.append(json.dumps(resp.json(), ensure_ascii=False))
    joined = "\n".join(blobs)
    for word in FORBIDDEN_WORDS:
        assert word not in joined, f"금칙어 발견: {word}"


def test_serving_path_never_uses_sample_csv():
    """sample.csv(2040-69 시나리오)는 tests/fixtures 전용 — 서빙 경로 금지."""
    backend_dir = Path(__file__).parent.parent / "backend"
    assert not list(backend_dir.rglob("sample.csv"))
    # 응답 조립·라우팅 코드는 sample.csv 를 아예 모른다 (엔진 docstring 의
    # 골든 픽스처 설명 언급만 예외적으로 허용)
    service_src = (backend_dir / "calendar_engine" / "service.py").read_text(
        encoding="utf-8"
    )
    router_src = (backend_dir / "routers" / "calendar.py").read_text(encoding="utf-8")
    assert "sample.csv" not in service_src
    assert "sample.csv" not in router_src
    assert service.NORMALS_CSV.name == "normals_national.csv"
    assert service.NORMALS_CSV.exists()
    # 평년 곡선 366행 + 헤더
    lines = service.NORMALS_CSV.read_text(encoding="utf-8").strip().splitlines()
    assert len(lines) == 367


def test_all_17_crops_render_with_dates(client):
    """17작물 스냅샷: 날짜 변환·year_offset·basis 전수 검사."""
    crops = client.get("/api/calendar/crops").json()["crops"]
    for crop in crops:
        resp = client.get(
            "/api/calendar/schedule",
            params={"crop": crop["key"], "start": "2026-05-25"},
        )
        body = resp.json()
        assert body["schedules"], crop["key"]
        for item in body["schedules"] + body["events"]:
            assert item["basis"] in {"gdd", "offset", "input"}
            assert len(item["date"]) == 10
            if item["ranged"]:
                assert item["date_end"] and item["date_end"] >= item["date"]
            else:
                assert item["date_end"] is None
        counts = body["meta"]["counts"]
        assert counts["total"] == len(body["schedules"])
        assert counts["gdd"] + counts["offset"] + counts["input"] == counts["total"]
