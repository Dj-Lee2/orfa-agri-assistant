from datetime import datetime

from backend.api import env_map


def test_grid_to_latlon_matches_kma_reference_points():
    # 기상청 격자 위경도 표: 서울 종로구 (60,127) ≈ 37.57N 126.98E, 제주시 (53,38) ≈ 33.50N 126.53E
    lat, lon = env_map.grid_to_latlon(60, 127)
    assert abs(lat - 37.5714) < 0.03 and abs(lon - 126.9658) < 0.03
    lat, lon = env_map.grid_to_latlon(53, 38)
    assert abs(lat - 33.4890) < 0.05 and abs(lon - 126.4983) < 0.05


def test_sigungu_points_cover_every_sigungu_once():
    points = env_map.sigungu_points()
    codes = [code for point in points for code in point["codes"]]
    assert len(codes) == len(set(codes)) == 256
    assert 200 < len(points) <= 256
    assert all(32.5 < p["lat"] < 39.0 and 124.0 < p["lon"] < 132.0 for p in points)


def test_latest_issue_waits_for_publication():
    assert env_map.latest_issue(datetime(2026, 10, 2, 20, 10)) == datetime(2026, 10, 2, 17, 0)
    assert env_map.latest_issue(datetime(2026, 10, 2, 20, 15)) == datetime(2026, 10, 2, 20, 0)
    assert env_map.latest_issue(datetime(2026, 10, 3, 1, 0)) == datetime(2026, 10, 2, 23, 0)


def test_precipitation_mm_reads_kma_labels():
    assert env_map.precipitation_mm("강수없음") == 0.0
    assert env_map.precipitation_mm("1mm 미만") == 0.5
    assert env_map.precipitation_mm("2.0mm") == 2.0
    assert env_map.precipitation_mm("30.0~50.0mm") == 40.0
    assert env_map.precipitation_mm("50.0mm 이상") == 50.0


def _item(date, time, cat, value):
    return {"fcstDate": date, "fcstTime": time, "category": cat, "fcstValue": value}


def test_build_snapshot_aligns_times_and_maps_extended_codes():
    base = datetime(2026, 10, 2, 20, 0)  # 20시 발표 → 연장일은 +4일(10-06), 00시 칸은 숫자
    point = {"id": "60_127", "name": "서울특별시 종로구", "lat": 37.57, "lon": 126.98, "codes": ["11110"]}
    items = [
        _item("20261002", "2100", "TMP", "16"), _item("20261002", "2100", "PCP", "강수없음"),
        _item("20261006", "0000", "PCP", "0.4"), _item("20261006", "0000", "WSD", "2.7"),
        _item("20261006", "0300", "PCP", "2"), _item("20261006", "0300", "WSD", "3"),
        _item("20261006", "0300", "TMP", "12"),
    ]
    snap = env_map.build_snapshot(base, [(point, items), ({**point, "id": "x"}, None)])
    assert snap["times"] == ["2026-10-02T21:00", "2026-10-06T00:00", "2026-10-06T03:00"]
    assert snap["extended_from"] == 2
    row = snap["points"][0]
    assert row["tmp"] == [16.0, None, 12.0]
    assert row["pcp"] == [0.0, 0.4, env_map.EXTENDED_RAIN_MM["2"]]
    assert row["wsd"] == [None, 2.7, env_map.EXTENDED_WIND_MS["3"]]
    assert snap["point_count"] == 1 and snap["expected_points"] == 2


def test_store_serves_last_snapshot_and_refreshes_once_in_background(monkeypatch):
    # 가동 직후 기계(작은 monotonic 값)에서도 첫 갱신이 시작돼야 한다 — CI 러너에서 실제로 막혔던 경우
    monkeypatch.setattr(env_map.time, "monotonic", lambda: 5.0)
    calls = []
    now = [datetime(2026, 10, 2, 20, 20)]

    def collector(at):
        calls.append(at)
        return {"status": "ok", "point_count": 1, "base": at.isoformat()}

    store = env_map.WeatherSnapshotStore(collector=collector, clock=lambda: now[0])
    first = store.get()
    assert first["status"] == "preparing"
    for _ in range(50):
        if store._snapshot is not None:
            break
        import time
        time.sleep(0.02)
    assert store.get()["status"] == "ok"
    assert len(calls) == 1
    now[0] = datetime(2026, 10, 2, 23, 20)  # 새 발표
    assert store.get()["status"] == "ok"  # 새 묶음이 오기 전에도 지난 것을 준다


def test_soil_chem_stats_shape_has_no_parcel_fields():
    data = env_map.soil_chem_stats()
    assert set(data["meta"]["metrics"]) == {"ph", "om", "ap", "k", "ca", "mg", "si"}
    assert len(data["regions"]) >= 240
    gapyeong = data["regions"]["41820"]
    assert gapyeong["name"] == "경기도 가평군"
    assert len(gapyeong["ph"]["upland"]) == 6
    for region in data["regions"].values():
        assert set(region) <= {"name", "ph", "om", "ap", "k", "ca", "mg", "si"}
        for key, uses in region.items():
            if key == "name":
                continue
            for bins in uses.values():
                assert len(bins) == 6 and all(v >= 0 for v in bins)


def test_epsg5179_round_trip_and_origin():
    from backend.api import env_map_parcels as ep

    assert ep.epsg5179_to_wgs84(1_000_000, 2_000_000) == (127.5, 38.0)
    # 팜맵 기술문서 예시 좌표(가평 청평면)
    lon, lat = ep.epsg5179_to_wgs84(993814.3568818928, 1970429.7755634887)
    assert abs(lon - 127.4298) < 0.001 and abs(lat - 37.7335) < 0.001
    x, y = ep.wgs84_to_5179(lon, lat)
    assert abs(x - 993814.36) < 0.05 and abs(y - 1970429.78) < 0.05


def test_latest_exam_per_parcel_and_geometry_conversion():
    from backend.api import env_map_parcels as ep

    items = [
        {"pnu_code": "4182025021101840001", "exam_day": "20230511", "acid": "6.4"},
        {"pnu_code": "4182025021101840001", "exam_day": "20250402", "acid": "5.9"},
        {"pnu_code": "", "exam_day": "20250402", "acid": "5.0"},
    ]
    latest = ep.latest_exams_by_pnu(items)
    assert list(latest) == ["4182025021101840001"]
    assert latest["4182025021101840001"]["acid"] == "5.9"
    geom = ep._to_wgs84_geometry({"type": "Polygon", "coordinates": [[[1_000_000, 2_000_000], [1_000_100, 2_000_000], [1_000_000, 2_000_100]]]})
    assert geom["type"] == "MultiPolygon"
    assert geom["coordinates"][0][0][0] == [127.5, 38.0]
    assert ep._to_wgs84_geometry({"type": "Point", "coordinates": [1, 2]}) is None


def test_parcels_near_joins_farmmap_with_soil_exams(monkeypatch):
    from backend.api import env_map_parcels as ep

    ep._view_cache.clear()
    monkeypatch.setattr(ep, "area_parcels", lambda x, y: [
        {"id": "A", "pnu": "4182025021101840001", "land": "밭"},
        {"id": "B", "pnu": "4182025021109990000", "land": "논"},
    ])
    monkeypatch.setattr(ep, "get_all_soil_by_region", lambda code: {"status": "ok", "items": [
        {"pnu_code": "4182025021101840001", "exam_day": "20250402", "exam_type": "밭",
         "address": "경기도 가평군 가평읍 읍내리 184-1", "acid": "5.9", "om": "29.2", "vldpha": "", "k": "0.4"},
    ]})
    monkeypatch.setattr(ep, "parcel_geometry", lambda fid: {"type": "MultiPolygon", "coordinates": [[[[127.5, 37.8], [127.51, 37.8], [127.5, 37.81]]]]})
    result = ep.parcels_near(127.4111, 37.4111)
    assert result["parcel_count"] == 2 and result["exam_parcel_count"] == 1
    props = result["features"][0]["properties"]
    assert props["id"] == "A" and props["lot"] == "184-1"
    assert props["acid"] == 5.9 and props["vldpha"] is None
