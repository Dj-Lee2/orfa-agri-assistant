"""시군구 → 중기예보 구역·농업기상 관측지점 대응표를 만든다(backend/api/data/weather_outlook_regions.json).

입력
  --mid-codes  기상청 중기예보 활용가이드의 「중기기온예보구역코드」 xlsx(공공데이터포털 15059468 참고문서)
  --agri-stations  농업기상 기본 관측데이터(15078057) getWeatherTimeList3 하루치에서 모은 {관측지점코드: {name, soil_wt, soil_temp, rn}} JSON
기준 시군구는 작기 캘린더·평년 기온과 같은 backend/calendar_engine/data/region_station_map.json.

규칙
  육상예보(mid_land): 시도로 정한다(강원은 영서/영동, 광주·전남/전북처럼 기상청 광역 구역).
  기온예보(mid_ta): 시군구 이름(시·군·구 뺀 이름)과 같은 도시 → 그 시군구 최근접 ASOS 관측소 이름과 같은 도시 → 시도 대표 도시.
  농업기상(agri): 관측지점 이름의 첫 낱말(예: '나주시 공산면'의 '나주시')이 같은 시군구의 지점. 토양수분이 나오는 지점을 앞에.
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REGION_MAP = ROOT / "backend" / "calendar_engine" / "data" / "region_station_map.json"
OUT = ROOT / "backend" / "api" / "data" / "weather_outlook_regions.json"

EAST_GANGWON = {"강릉시", "동해시", "속초시", "삼척시", "태백시", "고성군", "양양군"}

MID_LAND_BY_SIDO = {
    "서울특별시": "11B00000", "인천광역시": "11B00000", "경기도": "11B00000",
    "충청북도": "11C10000",
    "대전광역시": "11C20000", "세종특별자치시": "11C20000", "충청남도": "11C20000",
    "전북특별자치도": "11F10000",
    "전남광주통합특별시": "11F20000", "광주광역시": "11F20000", "전라남도": "11F20000",
    "대구광역시": "11H10000", "경상북도": "11H10000",
    "부산광역시": "11H20000", "울산광역시": "11H20000", "경상남도": "11H20000",
    "제주특별자치도": "11G00000",
}

# 시군구 이름이 도시 목록에 없을 때의 시도 대표 도시(중기 기온)
SIDO_DEFAULT_CITY = {
    "서울특별시": "서울", "인천광역시": "인천", "경기도": "수원", "충청북도": "청주", "대전광역시": "대전",
    "세종특별자치시": "세종", "충청남도": "홍성", "전북특별자치도": "전주", "전남광주통합특별시": "광주",
    "대구광역시": "대구", "경상북도": "안동", "부산광역시": "부산", "울산광역시": "울산", "경상남도": "창원",
    "제주특별자치도": "제주", "강원특별자치도": "춘천",
}


def compact(value: str) -> str:
    return re.sub(r"\s+", "", value or "")


def bare(name: str) -> str:
    """'나주시' → '나주', '수원시 영통구' → '수원', '세종특별자치시' → '세종'."""
    head = (name or "").split()[0]
    head = head.replace("특별자치시", "")
    return re.sub(r"(시|군|구)$", "", head) or head


# 기온 도시 코드 앞자리 → 육상 구역(같은 이름 도시가 두 곳: 광주(경기 11B·전남 11F), 고성(강원 11D·경남 11H))
LAND_PREFIX = {"11B": "11B", "11C1": "11C1", "11C2": "11C2", "11D1": "11D1", "11D2": "11D2", "11F1": "11F1", "21F1": "11F1",
               "11F2": "11F2", "21F2": "11F2", "11G": "11G", "11H1": "11H1", "11H2": "11H2"}


def city_land(code: str) -> str:
    for prefix, land in LAND_PREFIX.items():
        if code.startswith(prefix):
            return land
    return ""


def load_mid_cities(path: Path) -> dict[tuple[str, str], str]:
    """(도시 이름, 육상 구역 앞자리) → 기온 도시 코드."""
    import openpyxl  # 생성 때만 필요

    ws = openpyxl.load_workbook(path).worksheets[0]
    cities: dict[tuple[str, str], str] = {}
    for row in list(ws.iter_rows(values_only=True))[1:]:
        code, name, kind = row[0], row[1], row[2]
        if kind == "C" and code and name:
            cities.setdefault((str(name).strip(), city_land(str(code))), str(code).strip())
    return cities


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--mid-codes", required=True, type=Path)
    parser.add_argument("--agri-stations", required=True, type=Path)
    args = parser.parse_args()

    regions = json.loads(REGION_MAP.read_text(encoding="utf-8"))
    cities = load_mid_cities(args.mid_codes)
    stations = json.loads(args.agri_stations.read_text(encoding="utf-8"))

    agri_by_head: dict[str, list[dict]] = {}
    for code, info in stations.items():
        if not info.get("rn"):
            continue  # 하루 동안 강수 기록이 한 번도 없으면 쉬는 지점으로 본다
        head = info["name"].split()[0]
        agri_by_head.setdefault(head, []).append({
            "code": code,
            "name": info["name"],
            "soil": bool(info.get("soil_wt")),
        })

    out: dict[str, dict] = {}
    for entry in regions.values():
        sido, sigungu = entry["sido"], entry["sigungu"]
        land = MID_LAND_BY_SIDO.get(sido)
        if sido == "강원특별자치도":
            land = "11D20000" if sigungu.split()[0] in EAST_GANGWON else "11D10000"
        if not land:
            continue
        land_key = city_land(land)
        city_name = next(
            (name for name in (bare(sigungu), str(entry.get("station_name") or ""), SIDO_DEFAULT_CITY.get(sido, "")) if (name, land_key) in cities),
            None,
        )
        heads = {sigungu.split()[0], bare(sigungu)}
        if sigungu.split()[0].endswith("시"):
            heads.add(bare(sigungu) + "시")
        agri = sorted(
            (station for head in heads for station in agri_by_head.get(head, [])),
            key=lambda s: (not s["soil"], s["code"]),
        )
        # 시 이름이 같은 다른 도(광주시 경기 ↔ 광주 구) 섞임 방지: 광역시 구는 농업기상 지점을 쓰지 않는다
        if sido in {"서울특별시", "부산광역시", "대구광역시", "인천광역시", "대전광역시", "울산광역시"} or (
            sido == "전남광주통합특별시" and sigungu in {"동구", "서구", "남구", "북구", "광산구"}
        ):
            agri = []
        if sido == "경기도" and sigungu.startswith("광주"):
            agri = [s for s in agri if s["name"].startswith("광주시")]
        seen: set[str] = set()
        agri = [s for s in agri if not (s["code"] in seen or seen.add(s["code"]))][:3]
        out[f"{compact(sido)}|{compact(sigungu)}"] = {
            "mid_land": land,
            "mid_ta": cities.get((city_name, land_key)) if city_name else None,
            "mid_ta_name": city_name,
            "agri": [{"code": s["code"], "name": s["name"], "soil": s["soil"]} for s in agri],
        }

    payload = {
        "meta": {
            "source": "기상청 중기예보 조회서비스 기온예보구역코드(2025.12) · 농진청 농업기상 기본 관측데이터 V3 관측지점",
            "regions": len(out),
            "with_agri": sum(1 for v in out.values() if v["agri"]),
            "with_mid_ta": sum(1 for v in out.values() if v["mid_ta"]),
        },
        "regions": out,
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(json.dumps(payload["meta"], ensure_ascii=False))


if __name__ == "__main__":
    main()
