"""작기 지역 평년의 공식 ASOS 좌표 결합 계약."""
import json
from pathlib import Path

DATA = Path(__file__).parents[1] / "backend" / "calendar_engine" / "data"


def test_station_bindings_use_official_kma_coordinates_and_current_regions():
    official = json.loads((DATA / "kma_asos_stations.json").read_text())
    station_meta = json.loads((DATA / "normals_stations_meta.json").read_text())
    region_map = json.loads((DATA / "region_station_map.json").read_text())

    assert official["meta"]["record_count"] >= 90
    assert official["stations"]["108"]["nx"] == 60
    assert official["stations"]["108"]["ny"] == 127
    assert station_meta["station_binding_method"] == "official_kma_station_coordinates"
    assert station_meta["station_metadata_sha256"] == official["meta"]["source_sha256"]

    adopted_ids = {str(x["stn_id"]) for x in station_meta["adopted"]}
    for station in station_meta["adopted"]:
        source = official["stations"][str(station["stn_id"])]
        assert station["match_type"] == "official_station_coordinate"
        assert (station["nx"], station["ny"]) == (source["nx"], source["ny"])

    assert len(region_map) >= 240
    assert all(len(code) == 10 and code.isdigit() for code in region_map)
    assert all(item["stn_id"] in adopted_ids for item in region_map.values())
    assert all(item["sido"] not in {"광주광역시", "전라남도"} for item in region_map.values())
    assert any(
        item["sido"] == "전남광주통합특별시" and item["sigungu"] == "나주시"
        for item in region_map.values()
    )
