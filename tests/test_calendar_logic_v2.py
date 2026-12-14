"""3단계 계산 로직 v2 — 단일 사인법 재보정 + 벼 온도×일장(dvr) 모형 계약.

- parameters_v2.yaml 은 build_calendar_params_v2.py 산출물: 전국 recent15 곡선·원본 심는 날에서 v1 과
  같은 날짜(비벼 14작물), 벼는 gdd_method dvr.
- rice_dvr: 일장·반응 함수 성질, 품종 모수 표(논문 Table 6), 해설서 출수기 대조(절대오차 ≤ 10일).
- API: logic 파라미터, 품종, 400 규칙, meta.logic/cultivar.
"""

from __future__ import annotations

import copy

import json
from datetime import date, timedelta
from pathlib import Path

import pytest
import yaml
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.calendar_engine import rice_dvr, service
from backend.scripts.build_calendar_params_v2 import apply_text_overrides
from backend.calendar_engine.engine import (
    CropModelByKey,
    EngineRangeError,
    WeatherData,
    get_default_crop_params,
    single_sine_degree_day,
)
from backend.routers import calendar as calendar_router
from backend.scripts import build_calendar_params_v2 as bp

ENGINE_DIR = Path(__file__).parents[1] / "backend" / "calendar_engine"


@pytest.fixture(scope="module")
def client():
    app = FastAPI()
    app.include_router(calendar_router.router)
    return TestClient(app)


# ── 사인법 ────────────────────────────────────────────────────────────────────


def test_single_sine_degree_day_properties():
    assert single_sine_degree_day(5, 9, 10, 30) == 0.0  # 하루 종일 기준 아래
    assert single_sine_degree_day(32, 36, 10, 30) == 20.0  # 하루 종일 상한 위 → 상한−기준
    # 완전히 구간 안이면 평균법과 같다
    assert single_sine_degree_day(15, 25, 10, 30) == pytest.approx(10.0, abs=1e-9)
    # 최고가 기준을 넘고 최저가 기준 아래면 평균법(0)보다 크다 — 저온기 과소 보정
    assert single_sine_degree_day(-5, 15, 10, 30) > 0.0
    assert single_sine_degree_day(-5, 15, 10, 30) < 5.0
    # 상한 절단: 위로 넘친 부분은 안 센다
    assert single_sine_degree_day(20, 40, 10, 30) < single_sine_degree_day(20, 40, 10, 99)


def test_parameters_v2_is_reproducible_and_keeps_national_dates():
    """parameters_v2.yaml 이 생성기와 일치하고, 전국 곡선·원본 심는 날에서 v1 과 같은 날짜를 준다."""
    cur = yaml.load((ENGINE_DIR / "parameters_v2.yaml").read_text(encoding="utf-8"), Loader=yaml.FullLoader)
    assert cur["_provenance"]["version"] == "v2"
    for key, p in cur.items():
        if not isinstance(p, dict) or "gdd_method" not in p:
            continue
        if key in rice_dvr.RICE_KEYS:
            assert p["gdd_method"] == "dvr"
        else:
            assert p["gdd_method"] == "sine"
            v1 = get_default_crop_params(key, "v1")
            # 원본 파라미터 구조(이름·expose·오프셋)는 그대로, GDD 목표값만 바뀐다
            assert [h["name"] for h in p["gdd_hyperparams"]] == [h["name"] for h in v1["gdd_hyperparams"]]
            # 작업 설명(text)은 생성기의 TEXT_OVERRIDES(화학비료 → 밑거름)만 다르다
            v1_doy = copy.deepcopy(v1["doy_hyperparams"])
            apply_text_overrides(v1_doy)
            assert p["doy_hyperparams"] == v1_doy
            for h2, h1 in zip(p["gdd_hyperparams"], v1["gdd_hyperparams"]):
                if h1["value"] != 0:
                    assert h2["value_v1"] == h1["value"]
    # 재보정 규칙 검증: 전국 recent15 곡선·원본 start_doy 에서 모든 GDD 마일스톤 날짜가 v1 == v2
    for key in CropModelByKey:
        if key in rice_dvr.RICE_KEYS:
            continue
        sd = get_default_crop_params(key, "v1")["start_doy"]
        a = service.compute_schedule(key, sd, None, "recent15", "v1")
        b = service.compute_schedule(key, sd, None, "recent15", "v2")
        da = {(s["type"], s["name"]): s["doy"] for s in a["schedules"] + a["events"]}
        db = {(s["type"], s["name"]): s["doy"] for s in b["schedules"] + b["events"]}
        assert da == db, key
        assert b["engine"]["gdd_method"] == "sine" and b["engine"]["logic"] == "v2"


def test_sine_recalibrated_targets_stay_close_at_other_stations():
    """재보정 뒤에는 다른 지점(철원·제주)에서도 v1 과 며칠 안쪽 — 사인법 전환이 일정을 뒤흔들지 않는다.

    (재보정 없이 사인법만 바꾸면 월동작물이 2~5일 당겨진다 — 2026-10 실측. 재보정으로 그 체계적 이동을
    목표값에 흡수했고, 남는 차이는 지점별 일교차·저온기 길이 차이에서 나온다.)
    """
    for stn in ("95", "184"):
        for key in ("garlic", "barley", "wheat", "onion", "chili", "bean", "potato"):
            sd = get_default_crop_params(key, "v1")["start_doy"]
            a = service.compute_schedule(key, sd, stn, "recent15", "v1")
            b = service.compute_schedule(key, sd, stn, "recent15", "v2")
            ha = next(s["doy"] for s in a["schedules"] if s["type"] == "harvest")
            hb = next(s["doy"] for s in b["schedules"] if s["type"] == "harvest")
            ha = ha[0] if isinstance(ha, list) else ha
            hb = hb[0] if isinstance(hb, list) else hb
            assert abs(hb - ha) <= 8, (stn, key, ha, hb)  # 제주 보리 +7(겨울이 따뜻해 평균법·사인법 누적 차가 가장 큼)


# ── 벼 dvr ───────────────────────────────────────────────────────────────────


def test_daylength_monotone_and_latitude():
    # 하지(doy 173)가 동지(doy 356)보다 길고, 위도가 높을수록 여름 일장이 길다
    assert rice_dvr.daylength_hours(37.3, 173) > rice_dvr.daylength_hours(37.3, 356)
    assert rice_dvr.daylength_hours(38.1, 173) > rice_dvr.daylength_hours(35.2, 173)
    # 2.5° 정의는 일출·일몰(0.833°)보다 길다
    assert rice_dvr.daylength_hours(37.3, 173, 2.5) > rice_dvr.daylength_hours(37.3, 173, 0.833)
    assert 13 < rice_dvr.daylength_hours(37.3, 173, 0.833) < 15.5


def test_daily_response_shape():
    lc = 16.5
    assert rice_dvr.daily_response(9.0, 13.0, lc) == 0.0  # 기준온도 아래
    assert rice_dvr.daily_response(25.0, 16.5, lc) == 0.0  # 한계일장 이상 → 일장요인 0
    assert rice_dvr.daily_response(25.0, 12.0, lc) == pytest.approx((25 - 10) / (29.2 - 10))  # 최적일장
    assert rice_dvr.daily_response(35.0, 12.0, lc) == 1.0  # 온도요인 상한 1
    # 일장이 짧을수록, 기온이 높을수록 반응이 크다
    assert rice_dvr.daily_response(25.0, 13.0, lc) > rice_dvr.daily_response(25.0, 14.0, lc)
    assert rice_dvr.daily_response(26.0, 13.0, lc) > rice_dvr.daily_response(24.0, 13.0, lc)


def test_cultivar_table_matches_paper():
    table = rice_dvr.cultivar_table()
    names = [c["name"] for c in table["cultivars"]]
    assert len(names) == 18 and len(set(names)) == 18
    by = {c["name"]: c for c in table["cultivars"]}
    # 논문 결론 3 의 한계일장(32일 기준) 그대로
    assert by["운광"]["critical_daylength"] == "19:20" and by["일품"]["critical_daylength"] == "15:35"
    assert by["새누리"]["critical_daylength"] == "15:58" and by["영호진미"]["critical_daylength"] == "15:41"
    assert by["일품"]["fbd_value"] == 10.9 and by["대보"]["fbd_value"] == 12.5
    assert by["영호진미"]["fbd_value"] is None  # 논문에 값 없음 → 생태형 평균
    for eco in ("early", "mid", "midlate"):
        d = table["ecotype_defaults"][eco]
        assert 10 < d["fbd_value"] < 20 and ":" in d["critical_daylength"]
    assert rice_dvr.resolve_cultivar("middleLateMatureRice", "영호진미")["fbd_source"] == "ecotype_mean"
    assert rice_dvr.resolve_cultivar("earlyMatureRice", None)["name"] is None
    with pytest.raises(ValueError):
        rice_dvr.resolve_cultivar("earlyMatureRice", "새누리")  # 다른 생태형 품종


def test_rice_dvr_against_cultivar_guide_heading_dates():
    """품종해설서 2024 보통기 출수기(적응지역 시험지·이앙 표준일) 대조 — 절대오차 평균 ≤ 7일, 최대 ≤ 12일."""
    cases = [  # (품종, 작물키, 지점, 이앙, 해설서 출수)
        ("오대", "earlyMatureRice", "101", date(2026, 5, 25), date(2026, 7, 30)),
        ("운광", "earlyMatureRice", "101", date(2026, 5, 25), date(2026, 7, 31)),
        ("하이아미", "middleMatureRice", "119", date(2026, 5, 30), date(2026, 8, 15)),
        ("대보", "middleMatureRice", "119", date(2026, 5, 30), date(2026, 8, 14)),
        ("삼광", "middleLateMatureRice", "119", date(2026, 5, 30), date(2026, 8, 17)),
        ("호품", "middleLateMatureRice", "146", date(2026, 6, 5), date(2026, 8, 16)),
        ("영호진미", "middleLateMatureRice", "288", date(2026, 6, 10), date(2026, 8, 21)),
    ]
    errs = []
    for cv, key, stn, tp, std in cases:
        b = service.compute_schedule(key, tp.timetuple().tm_yday, stn, "recent15", "v2", cv)
        heading = next(e["doy"] for e in b["events"] if e["type"] == "heading")
        mid = date(2026, 1, 1) + timedelta(days=(heading[0] + heading[1]) / 2 - 1)
        errs.append((mid - std).days)
    assert max(abs(e) for e in errs) <= 12, errs
    assert sum(abs(e) for e in errs) / len(errs) <= 7, errs
    assert abs(sum(errs) / len(errs)) <= 4, errs  # 체계적 편향 작음


def test_rice_dvr_moves_with_temperature_and_latitude():
    """같은 이앙일: 차가운 지점(철원)이 따뜻한 지점(전주)보다 출수·수확이 늦다. v1 벼 m3 버그 수식과 달리 수확이 11월을 넘지 않는다."""
    sd = date(2026, 5, 30).timetuple().tm_yday
    j = service.compute_schedule("middleMatureRice", sd, "146", "recent15", "v2")
    c = service.compute_schedule("middleMatureRice", sd, "95", "recent15", "v2")
    hj = next(e["doy"] for e in j["events"] if e["type"] == "heading")[0]
    hc = next(e["doy"] for e in c["events"] if e["type"] == "heading")[0]
    assert hc > hj
    harvest_c = next(s["doy"] for s in c["schedules"] if s["type"] == "harvest")
    assert harvest_c[1] <= date(2026, 11, 30).timetuple().tm_yday
    # 수비(출수 −25일)는 dvr 출수를 따라간다(basis gdd)
    subi = next(s for s in c["schedules"] if s["name"] == "수비")
    assert subi["basis"] == "gdd" and subi["doy"][0] == hc - 25
    # 물관리 9단계도 그대로 나온다
    assert len(c["water_stages"]) == 9


def test_rice_dvr_out_of_range_raises():
    """한겨울 이앙처럼 반응이 안 쌓이는 조건은 EngineRangeError(라우터 400)."""
    w = service._weather("recent15")
    cold = WeatherData(list(w.doys), list(w.years), [-5.0] * len(w.doys), [-15.0] * len(w.doys), latitude=37.0)
    with pytest.raises(EngineRangeError):
        service.compute_schedule_with_weather("middleMatureRice", 10, cold, logic="v2")


# ── API ──────────────────────────────────────────────────────────────────────


def test_api_logic_default_v2_and_crops_cultivars(client):
    body = client.get("/api/calendar/crops").json()
    assert body["logic"] == "v2"
    rice = {c["key"]: c for c in body["crops"] if c["key"] in rice_dvr.RICE_KEYS}
    assert len(rice["earlyMatureRice"]["cultivars"]) == 4
    assert len(rice["middleLateMatureRice"]["cultivars"]) == 11
    assert all("cultivars" not in c for c in body["crops"] if c["key"] not in rice_dvr.RICE_KEYS)
    v1 = client.get("/api/calendar/crops", params={"logic": "v1"}).json()
    assert v1["logic"] == "v1" and all("cultivars" not in c for c in v1["crops"])
    assert client.get("/api/calendar/crops", params={"logic": "v3"}).status_code == 400


def test_api_rice_v2_meta_and_cultivar(client):
    resp = client.get(
        "/api/calendar/schedule",
        params={"crop": "middleMatureRice", "start": "2026-05-30", "region": "4111000000", "cultivar": "하이아미"},
    )
    assert resp.status_code == 200
    body = resp.json()
    m = body["meta"]
    assert m["logic"] == "v2" and m["engine"]["gdd_method"] == "dvr" and m["engine"]["growth_gdd"] is None
    assert m["cultivar"]["name"] == "하이아미" and m["cultivar"]["critical_daylength"] == "16:15"
    assert m["cultivar"]["standard_heading"] == "08-15"
    heading = next(e for e in body["events"] if e["type"] == "heading")
    assert heading["basis"] == "gdd" and "일장" in heading["basis_detail"]
    harvest = next(s for s in body["schedules"] if s["type"] == "harvest")
    assert "1,100~1,200" in harvest["basis_detail"]
    assert "verification" not in m
    # 품종 없음 → 생태형 평균, 모르는 품종 → 400, 벼 아닌 작물에 품종 → 400, v1 에 품종 → 400
    none = client.get("/api/calendar/schedule", params={"crop": "middleMatureRice", "start": "2026-05-30"}).json()
    assert none["meta"]["cultivar"]["name"] is None and none["meta"]["cultivar"]["fbd_source"] == "ecotype_mean"
    assert client.get("/api/calendar/schedule", params={"crop": "middleMatureRice", "start": "2026-05-30", "cultivar": "없음"}).status_code == 400
    assert client.get("/api/calendar/schedule", params={"crop": "bean", "start": "2026-06-10", "cultivar": "오대"}).status_code == 400
    assert client.get("/api/calendar/schedule", params={"crop": "middleMatureRice", "start": "2026-05-30", "cultivar": "오대", "logic": "v1"}).status_code == 400


def test_api_rice_v2_winter_start_rolls_to_next_year(client):
    """심는 날 성립 여부는 검사하지 않는다(hidden start_validation) — 12월 이앙은 이듬해 출수로 계산된다."""
    resp = client.get("/api/calendar/schedule", params={"crop": "middleMatureRice", "start": "2026-12-20", "region": "5178000000"})
    assert resp.status_code == 200
    heading = next(e for e in resp.json()["events"] if e["type"] == "heading")
    assert heading["year_offset"] == 1 and heading["date"].startswith("2027-")
    assert any(h["code"] == "start_validation" for h in resp.json()["hidden"])


def test_api_no_forbidden_words_v2_all_crops(client):
    crops = client.get("/api/calendar/crops").json()["crops"]
    blob = [json.dumps(crops, ensure_ascii=False)]
    for crop in crops:
        start = "2026-05-25" if crop["key"] not in rice_dvr.RICE_KEYS else "2026-05-30"
        resp = client.get("/api/calendar/schedule", params={"crop": crop["key"], "start": start, "region": "4111000000"})
        assert resp.status_code == 200, (crop["key"], resp.json())
        blob.append(json.dumps(resp.json(), ensure_ascii=False))
    joined = "\n".join(blob)
    for word in ["적기", "최적", "권장", "추천", "알맞은 시기", "맞춤", "하세요"]:
        assert word not in joined, word


def test_build_params_v2_check_mode_runs(capsys):
    assert bp.build(check_only=True) == 0
    out = capsys.readouterr().out
    assert "m3→dvr" in out and "m2→sine" in out
