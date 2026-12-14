"""최근 N년 이동 평년 생성기(build_calendar_recent_normals.py) 계약.

실제 API 를 부르지 않는다 — `_kma_fetch_year` 를 가짜 일자료로 바꿔 돌린다.
입력(공식 지점표·1991–2020 산출물)은 저장소의 실제 파일을 읽고, 산출물은 tmp 에 쓴다.
"""

from __future__ import annotations

import json
import math
from datetime import date, timedelta
from pathlib import Path

import pytest

from backend.scripts import build_calendar_recent_normals as rn

REPO_DATA = Path(__file__).parents[1] / "backend" / "calendar_engine" / "data"


def _fake_items(stn_id: str, year: int, offset: float = 0.0, drop_days: int = 0) -> list[dict]:
    """하루 단위 사인 곡선 기온(연평균 13℃, 진폭 13℃) + 지점별·연도별 오프셋."""
    items = []
    d = date(year, 1, 1)
    bias = {"119": 0.0, "146": 1.0, "95": -2.5}.get(stn_id, 0.0) + offset
    n = 0
    while d.year == year:
        doy = d.timetuple().tm_yday
        mean = 13.0 + bias - 13.0 * math.cos(2 * math.pi * (doy - 15) / 365)
        if n >= drop_days:
            items.append(
                {
                    "tm": d.isoformat(),
                    "stnNm": {"119": "수원", "146": "전주", "95": "철원"}.get(stn_id, "x"),
                    "maxTa": f"{mean + 5:.1f}",
                    "minTa": f"{mean - 5:.1f}",
                }
            )
        n += 1
        d += timedelta(days=1)
    return items


@pytest.fixture
def fake_api(monkeypatch):
    calls: list[tuple[str, int]] = []

    def fetch(stn_id, year, api_key):
        calls.append((stn_id, year))
        return _fake_items(stn_id, year)

    monkeypatch.setattr(rn, "_kma_fetch_year", fetch)
    monkeypatch.setattr(rn, "_read_api_key", lambda: "dummy")
    monkeypatch.setattr(rn, "REQUEST_GAP_SECONDS", 0)
    return calls


def test_window_years_and_default_end_year():
    assert rn.window_years(15, 2025) == list(range(2011, 2026))
    assert rn.default_end_year(date(2026, 10, 4)) == 2025
    assert rn.default_end_year(date(2027, 1, 2)) == 2026  # 1월에 돌리면 창이 한 해 민다


def test_collect_station_leap_day_and_coverage(fake_api, tmp_path):
    info = rn.collect_station("119", rn.window_years(15, 2025), "dummy", tmp_path)
    assert info["name"] == "수원"
    assert info["min_non_leap_years"] == 15
    assert info["leap_day_samples"] == 4  # 2012·2016·2020·2024
    curve = info["curve"]
    assert set(curve) == set(range(1, 367))
    # 윤일 = 2/28·3/1 중간값
    assert curve[60][0] == pytest.approx((curve[59][0] + curve[61][0]) / 2)
    assert curve[60][1] == pytest.approx((curve[59][1] + curve[61][1]) / 2)
    assert all(tx > tn for tx, tn in curve.values())


def test_collect_station_rejects_low_coverage(monkeypatch, tmp_path):
    monkeypatch.setattr(rn, "REQUEST_GAP_SECONDS", 0)
    # 2011~2019 는 자료 없음 → 달력일별 유효 6년 < 12년
    monkeypatch.setattr(
        rn, "_kma_fetch_year", lambda s, y, k: _fake_items(s, y) if y >= 2020 else []
    )
    info = rn.collect_station("119", rn.window_years(15, 2025), "dummy", tmp_path)
    assert info["curve"] is not None  # 달력일은 다 채워졌지만
    assert info["min_non_leap_years"] == 6  # 채택 기준(12년) 미달 — build() 가 제외한다


def test_build_writes_outputs_and_compares_with_wmo30(fake_api, tmp_path):
    out = tmp_path / "recent15"
    rc = rn.build(15, 2025, out, tmp_path / "cache", only_stations=["119", "146"], data_dir=REPO_DATA)
    assert rc == 0
    # 30 지점-년 요청(2지점 × 15년)
    assert len(fake_api) == 30
    assert {p.name for p in out.iterdir()} == {
        "normals_stations.csv",
        "normals_stations_meta.json",
        "region_station_map.json",
        "normals_national.csv",
        "normals_meta.json",
    }
    lines = (out / "normals_stations.csv").read_text(encoding="utf-8").strip().splitlines()
    assert lines[0] == "stn_id,doy,tmax,tmin"
    assert len(lines) == 1 + 2 * 366

    meta = json.loads((out / "normals_stations_meta.json").read_text(encoding="utf-8"))
    assert meta["status"] == "normals_station"
    assert meta["window"] == "recent15" and meta["years"] == 15 and meta["period"] == "2011-2025"
    assert meta["adopted_count"] == 2 and meta["excluded_count"] == 0
    assert meta["criteria"]["non_leap_min_years"] == 12
    assert meta["station_binding_method"] == "official_kma_station_coordinates"
    assert meta["comparison_vs_wmo30"]["stations_compared"] == 2
    for a in meta["adopted"]:
        assert a["match_type"] == "official_station_coordinate"
        assert "curve" not in a
        assert "vs_wmo30" in a and "annual_mean_delta" in a["vs_wmo30"]

    # 전 시군구가 두 지점 중 하나에 배정
    rmap = json.loads((out / "region_station_map.json").read_text(encoding="utf-8"))
    wmo_map = json.loads((REPO_DATA / "region_station_map.json").read_text(encoding="utf-8"))
    assert set(rmap) == set(wmo_map)
    assert {v["stn_id"] for v in rmap.values()} <= {"119", "146"}
    assert all(v["sido"] == wmo_map[c]["sido"] for c, v in rmap.items())

    nat = json.loads((out / "normals_meta.json").read_text(encoding="utf-8"))
    assert nat["status"] == "normals_national" and nat["period"] == "2011-2025"
    assert "최근 15년 평년(2011–2025)" in nat["label"]
    assert "comparison_vs_wmo30" in nat
    nat_lines = (out / "normals_national.csv").read_text(encoding="utf-8").strip().splitlines()
    assert nat_lines[0] == "doy,year,tmax,tmin" and len(nat_lines) == 367


def test_build_blocks_when_delta_vs_wmo30_too_large(monkeypatch, tmp_path):
    """같은 지점 1991–2020 곡선보다 2℃ 넘게 벗어나면 오매핑·손상으로 보고 산출물을 쓰지 않는다."""
    monkeypatch.setattr(rn, "REQUEST_GAP_SECONDS", 0)
    monkeypatch.setattr(rn, "_read_api_key", lambda: "dummy")
    monkeypatch.setattr(rn, "_kma_fetch_year", lambda s, y, k: _fake_items(s, y, offset=6.0))
    out = tmp_path / "recent15"
    rc = rn.build(15, 2025, out, tmp_path / "cache", only_stations=["119"], data_dir=REPO_DATA)
    assert rc == 3
    assert not out.exists()


def test_build_requires_all_national_stations_unless_subset(fake_api, tmp_path):
    """전국 대표 8지점 중 하나라도 빠지면(전수 모드) 산출물을 쓰지 않는다."""
    import backend.scripts.build_calendar_recent_normals as mod

    official = json.loads((REPO_DATA / "kma_asos_stations.json").read_text(encoding="utf-8"))
    subset = {k: v for k, v in official["stations"].items() if k in {"119", "146"}}
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    for name in ("normals_stations.csv", "region_station_map.json", "normals_national.csv"):
        (data_dir / name).write_bytes((REPO_DATA / name).read_bytes())
    (data_dir / "kma_asos_stations.json").write_text(
        json.dumps({"meta": official["meta"], "stations": subset}, ensure_ascii=False), encoding="utf-8"
    )
    rc = mod.build(15, 2025, tmp_path / "out", tmp_path / "cache", data_dir=data_dir)
    assert rc == 4
    assert not (tmp_path / "out").exists()


def test_compare_curves_signs():
    a = {d: (20.0, 10.0) for d in range(1, 367)}
    b = {d: (19.0, 9.5) for d in range(1, 367)}
    c = rn.compare_curves(a, b)
    assert c == {
        "annual_mean_delta": 0.75,
        "growing_season_delta": 0.75,
        "tmax_delta": 1.0,
        "tmin_delta": 0.5,
        "meantemp_mad": 0.75,
    }
