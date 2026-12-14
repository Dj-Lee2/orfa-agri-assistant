#!/usr/bin/env python3
"""KMA 공개 지점표로 ASOS 좌표와 작기 지역→관측소 결합을 갱신한다."""
from __future__ import annotations

import hashlib
import html
import json
import math
import re
import sys
from datetime import date
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
DATA = ROOT / "backend" / "calendar_engine" / "data"
TREE_URL = "https://data.kma.go.kr/cmmn/stnGroupTreeListLayer.do"
LIST_URL = "https://data.kma.go.kr/tmeta/stn/selectStnList.do"
SOURCE_URL = "https://data.kma.go.kr/tmeta/stn/selectStnList.do?mddlClssCd=SFC01"


def clean(raw: str) -> str:
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", raw)).split())


def kma_grid(lat: float, lon: float) -> tuple[int, int]:
    degrad = math.pi / 180.0
    re_km, grid = 6371.00877, 5.0
    slat1, slat2, olon, olat = 30 * degrad, 60 * degrad, 126 * degrad, 38 * degrad
    sn = math.tan(math.pi * 0.25 + slat2 * 0.5) / math.tan(math.pi * 0.25 + slat1 * 0.5)
    sn = math.log(math.cos(slat1) / math.cos(slat2)) / math.log(sn)
    sf = math.tan(math.pi * 0.25 + slat1 * 0.5) ** sn
    sf = math.cos(slat1) * sf / sn
    ro = (re_km / grid) * sf / math.tan(math.pi * 0.25 + olat * 0.5) ** sn
    ra = (re_km / grid) * sf / math.tan(math.pi * 0.25 + lat * degrad * 0.5) ** sn
    theta = (lon * degrad - olon) * sn
    return int(ra * math.sin(theta) + 43.5), int(ro - ra * math.cos(theta) + 136.5)


def fetch_station_html() -> tuple[str, list[str]]:
    session = requests.Session()
    session.headers["User-Agent"] = "ORFA-calendar-builder/1.0"
    tree = session.post(TREE_URL, data={"mddlClssCd": "SFC01", "serviceSe": "F00101"}, timeout=30)
    tree.raise_for_status()
    ids = sorted({x for x in re.findall(r'stnId\s*:\s*"(\d+)"', tree.text) if x != "0"}, key=int)
    if len(ids) < 90:
        raise RuntimeError(f"ASOS station tree too small: {len(ids)}")
    response = session.post(LIST_URL, data={
        "pageIndex": "1", "schListCnt": "200", "mddlClssCd": "SFC01",
        "stnIds": ",".join(ids), "serviceSe": "F00101",
        "txtStnNm": "종관기상관측", "mddlClssCdDiff": "SFC01", "pgmNo": "82",
    }, timeout=30)
    response.raise_for_status()
    return response.text, ids

def parse_stations(raw_html: str, expected_ids: list[str]) -> dict[str, dict]:
    histories: dict[str, list[dict]] = {}
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", raw_html, flags=re.I | re.S):
        cells = [clean(x) for x in re.findall(r"<td[^>]*>(.*?)</td>", tr, flags=re.I | re.S)]
        if len(cells) < 9 or not cells[0].isdigit():
            continue
        try:
            lat, lon = float(cells[6]), float(cells[7])
        except (ValueError, IndexError):
            continue
        row = {
            "stn_id": cells[0], "start_date": cells[1], "end_date": cells[2],
            "name": cells[3], "lat": lat, "lon": lon,
            "height_m": float(cells[8]) if cells[8] else None,
        }
        histories.setdefault(row["stn_id"], []).append(row)
    stations: dict[str, dict] = {}
    for stn_id in expected_ids:
        rows = histories.get(stn_id, [])
        active = [x for x in rows if not x["end_date"]]
        if active:
            selected = max(active, key=lambda x: x["start_date"])
            selected["nx"], selected["ny"] = kma_grid(selected["lat"], selected["lon"])
            stations[stn_id] = selected
    if len(stations) < 90:
        raise RuntimeError(f"active ASOS station table too small: {len(stations)}")
    return stations


def compact(value: str) -> str:
    return "".join(value.split())


def region_grid(tree: dict, sido: str, sigungu: str) -> tuple[float, float]:
    sido_node = tree.get(sido)
    if not isinstance(sido_node, dict):
        raise KeyError(f"weather-grid sido missing: {sido}")
    groups = sido_node.get("sigungu", {})
    node = groups.get(sigungu)
    if node is None:
        target = compact(sigungu)
        node = next((v for k, v in groups.items() if compact(k) == target), None)
    if not isinstance(node, dict) or node.get("nx") is None or node.get("ny") is None:
        raise KeyError(f"weather-grid sigungu missing: {sido} {sigungu}")
    return float(node["nx"]), float(node["ny"])

def build() -> None:
    from backend.api import address

    raw_html, expected_ids = fetch_station_html()
    stations = parse_stations(raw_html, expected_ids)
    weather_tree = json.loads((ROOT / "backend/api/data/weather_grid.json").read_text())["tree"]
    station_meta_path = DATA / "normals_stations_meta.json"
    station_meta = json.loads(station_meta_path.read_text())
    adopted = {str(x["stn_id"]): x for x in station_meta["adopted"]}
    missing = sorted(set(adopted) - set(stations), key=int)
    if missing:
        raise RuntimeError(f"adopted stations missing official active coordinates: {missing}")

    for stn_id, item in adopted.items():
        official = stations[stn_id]
        item.update({
            "name": official["name"], "lat": official["lat"], "lon": official["lon"],
            "nx": official["nx"], "ny": official["ny"],
            "grid_label": f"KMA ASOS {official['name']} ({stn_id})",
            "match_type": "official_station_coordinate",
        })

    region_map: dict[str, dict] = {}
    failures: list[str] = []
    for sido_item in address.get_sido_list()["items"]:
        sido = sido_item["name"]
        for sigungu_item in address.get_sigungu_list(sido)["items"]:
            sigungu = sigungu_item["name"]
            try:
                nx, ny = region_grid(weather_tree, sido, sigungu)
            except KeyError as exc:
                failures.append(str(exc))
                continue
            nearest = min(
                adopted.values(),
                key=lambda x: (float(x["nx"]) - nx) ** 2 + (float(x["ny"]) - ny) ** 2,
            )
            distance = math.hypot(float(nearest["nx"]) - nx, float(nearest["ny"]) - ny) * 5.0
            region_code = str(sigungu_item["region_cd"])
            region_map[region_code] = {
                "stn_id": str(nearest["stn_id"]), "station_name": nearest["name"],
                "distance_km": round(distance, 1), "sido": sido, "sigungu": sigungu,
                "nx": nx, "ny": ny,
            }
    if failures or len(region_map) < 240:
        raise RuntimeError(f"region map incomplete: count={len(region_map)} failures={failures[:5]}")

    fetched_at = date.today().isoformat()
    canonical_stations = json.dumps(stations, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    source_sha = hashlib.sha256(canonical_stations.encode()).hexdigest()
    official_payload = {
        "meta": {"source": SOURCE_URL, "fetched_at": fetched_at,
                 "source_sha256": source_sha, "record_count": len(stations)},
        "stations": stations,
    }
    (DATA / "kma_asos_stations.json").write_text(
        json.dumps(official_payload, ensure_ascii=False, indent=2) + "\n"
    )
    (DATA / "region_station_map.json").write_text(
        json.dumps(region_map, ensure_ascii=False, indent=2) + "\n"
    )
    station_meta.update({
        "built_at": fetched_at,
        "station_binding_method": "official_kma_station_coordinates",
        "station_metadata_source": SOURCE_URL,
        "station_metadata_sha256": source_sha,
        "region_count": len(region_map),
    })
    station_meta["source_detail"] = (
        "기상청 종관기상관측(ASOS) 일자료로 산출한 1991–2020 지점별 평년. "
        "관측소 위치는 기상자료개방포털 관측지점정보의 현행 위·경도를 KMA 5km 격자로 변환했고, "
        "현행 MOIS 법정 시군구를 동일 격자에서 유클리드 최근접 관측소에 배정했다."
    )
    station_meta_path.write_text(json.dumps(station_meta, ensure_ascii=False, indent=2) + "\n")
    print(
        f"CALENDAR_BINDINGS_OK stations={len(stations)} adopted={len(adopted)} "
        f"regions={len(region_map)} source_sha256={source_sha}"
    )


if __name__ == "__main__":
    build()
