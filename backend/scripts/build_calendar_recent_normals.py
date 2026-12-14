"""작기 캘린더용 **최근 N년 이동 평년** 기온 곡선 생성 — 매년 자동 갱신용.

왜 따로 있나: 기존 `build_calendar_normals.py`는 WMO 30년 평년(1991–2020)을 한 번 만들고
끝나는 스크립트다. 실측(2026-10, 수원·전주·철원·광주)으로 최근 10년이 그 평년보다
+0.7~0.9℃ 따뜻하고 수확 계산이 2~13일 늦게 나오는 것을 확인했다. NOAA가 1991–2020
normals 와 함께 15년(2006–2020) normals 를 제공하는 것과 같은 취지로, 이 스크립트는
**직전 15년(기본)**의 기상청 ASOS 일자료로 지점별·전국 곡선을 만들고 매년 1월에 다시
돌려 창을 한 해 민다. 산출물은 `calendar_engine/data/recent15/`에 두고 1991–2020
곡선(상위 폴더)은 대조용으로 그대로 남긴다.

산출물(모두 `--out-dir`, 기본 `backend/calendar_engine/data/recent15/`):
  normals_stations.csv        (stn_id, doy, tmax, tmin) 채택 지점 × 366행
  normals_stations_meta.json  지점 목록·커버리지·위생 결과·WMO 곡선 대비 편차
  region_station_map.json     법정 시군구 → 최근접 채택 지점(거리 km)
  normals_national.csv        전국 대표 8지점 동일 가중 평균 366행
  normals_meta.json           전국 곡선 메타(status=normals_national)

산출법(1991–2020 곡선과 같은 규칙, 차이는 ★):
  - 달력일(윤년 366일 배열) 기준 평균, 결측·짝 결측 제외, 소수 2자리.
  - ★ 윤일(2/29)은 창 안에 윤년이 3~4개뿐이라 그날 표본만으로는 잡음이 커서
    2/28·3/1 평균의 중간값으로 채운다(표본 수는 meta 에 기록).
  - ★ 채택 기준: 비윤일 365일 전부 유효 연수 ≥ ceil(N×0.8) (15년이면 12년).
    후보는 기상자료개방포털 현행 ASOS 지점표(kma_asos_stations.json) 전체 — 1991년에
    없던 신설 지점(파주·세종·정읍 …)도 창 안 커버리지만 되면 채택된다.
  - 위생 게이트: 지점 연평균 8~19℃. 1991–2020 곡선이 있는 지점은 그 곡선 대비
    연평균 편차 |Δ| ≤ 2℃ (오매핑·손상 자료 검출). 하나라도 어기면 산출물 미기록.
  - 시군구 배정: 1991–2020 산출물 region_station_map.json 의 시군구 격자(nx,ny)를
    그대로 쓰고, 공식 지점 좌표(kma_asos_stations.json) 기준 유클리드 최근접(1칸≈5km).

실행(컨테이너 안·밖 어디서나, 인증키는 DATA_GO_KR_API_KEY 또는 backend/.env):
  python backend/scripts/build_calendar_recent_normals.py                 # 15년, 작년까지
  python backend/scripts/build_calendar_recent_normals.py --years 10
  python backend/scripts/build_calendar_recent_normals.py --end-year 2025 --out-dir /tmp/x
  python backend/scripts/build_calendar_recent_normals.py --stations 119,146 --out-dir /tmp/x
  python backend/scripts/build_calendar_recent_normals.py --probe          # 수원 작년 1건 검증

쿼터: 지점·연 단위 1요청(≤366행 1페이지). 97지점×15년 ≈ 1,455요청, 캐시(`--cache-dir`,
기본 /tmp/kma_asos_cache — 1991–2020 스크립트와 공유)가 있으면 그만큼 건너뛴다.
일일 쿼터 초과(resultCode 22)는 즉시 중단·산출물 미기록, 다음 날 재실행하면 이어서 한다.

보안: 인증키는 로그·캐시·예외 메시지에 남기지 않는다(`_redact`). 운영 런타임은 이
스크립트를 부르지 않는다 — 곡선은 빌드 산출물이고 배포로 반영된다.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import sys
import time
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from backend.scripts.build_calendar_normals import (  # noqa: E402
    CACHE_DIR as DEFAULT_CACHE_DIR,
    KMA_STATIONS,
    QuotaExceeded,
    _kma_fetch_year,
    _read_api_key,
    _read_curve_csv,
    leap_doy,
)

DATA_DIR = Path(__file__).resolve().parent.parent / "calendar_engine" / "data"
DEFAULT_OUT_DIR = DATA_DIR / "recent15"


def _paths(data_dir: Path) -> dict[str, Path]:
    """1991–2020 산출물·공식 지점표 위치. 스크립트를 다른 곳에서 돌려도(--data-dir) 같은 규칙."""
    return {
        "official": data_dir / "kma_asos_stations.json",
        "wmo_stations_csv": data_dir / "normals_stations.csv",
        "wmo_region_map": data_dir / "region_station_map.json",
        "wmo_national_csv": data_dir / "normals_national.csv",
    }

GRID_KM_PER_CELL = 5.0
# 위생 밴드는 오매핑·손상 자료 검출용이지 기후 필터가 아니다. 1991–2020 빌드의 8~18℃ 에서
# 아래 7℃: 대관령(100, 772m, 최근 15년 7.86℃ — KMA 공표 1991–2020 평년 7℃대와 정합)이 공식 지점표
# 경로로 후보에 들어오면서 실제로 추운 산지 지점을 담기 위함. 위 19℃: 온난화 여유 1℃(서귀포 17.44℃).
HYGIENE_ANNUAL_LO = 7.0
HYGIENE_ANNUAL_HI = 19.0
# 배정 지점이 바뀐 시군구 중 새 지점 연평균이 예전 지점과 이만큼 넘게 다르면 보고(차단은 아님) —
# 산지 관측소(대관령 772m 등)가 저지대 시군구에 붙는 경우를 사람이 보게 한다.
REASSIGN_REPORT_DELTA = 2.0
MAX_ABS_DELTA_VS_WMO = 2.0  # 같은 지점 1991–2020 곡선 대비 연평균 편차 상한(℃)
COVERAGE_RATIO = 0.8  # 비윤일 달력일마다 유효 연수 ≥ N×0.8
REQUEST_GAP_SECONDS = 0.35


def window_years(years: int, end_year: int) -> list[int]:
    return list(range(end_year - years + 1, end_year + 1))


def default_end_year(today: date | None = None) -> int:
    """작년까지. ASOS 일자료는 전년이 확정돼 있고 올해는 미완성이라 넣지 않는다."""
    return (today or date.today()).year - 1


def _load_official_stations(path: Path) -> tuple[dict[str, dict], dict]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    return payload["stations"], payload["meta"]


def collect_station(stn_id: str, years: list[int], api_key: str, cache_dir: Path) -> dict:
    """지점 하나를 창 안 연도만큼 수집 → 달력일 곡선·커버리지. 채택은 호출측이 판정."""
    acc: dict[int, list] = {}
    name = ""
    missing = 0
    for year in years:
        cache_fp = cache_dir / f"asos_{stn_id}_{year}.json"
        was_cached = cache_fp.exists()
        items = _kma_fetch_year(stn_id, year, api_key)
        if not was_cached:
            time.sleep(REQUEST_GAP_SECONDS)
        for it in items:
            tm = (it.get("tm") or "").strip()
            if not tm:
                continue
            if not name:
                name = (it.get("stnNm") or "").strip()
            maxta = (it.get("maxTa") or "").strip()
            minta = (it.get("minTa") or "").strip()
            if not maxta or not minta:
                missing += 1
                continue
            try:
                tmax, tmin = float(maxta), float(minta)
            except ValueError:
                missing += 1
                continue
            if tmax < tmin:
                missing += 1  # 뒤집힌 관측값은 결측 취급
                continue
            y, m, d = (int(x) for x in tm.split("-"))
            slot = acc.setdefault(leap_doy(date(y, m, d)), [0.0, 0.0, 0])
            slot[0] += tmax
            slot[1] += tmin
            slot[2] += 1
    non_leap = [acc.get(d, [0, 0, 0])[2] for d in range(1, 367) if d != 60]
    curve = None
    if non_leap and min(non_leap) > 0:
        curve = {}
        for d in range(1, 367):
            if d == 60:
                continue
            curve[d] = (acc[d][0] / acc[d][2], acc[d][1] / acc[d][2])
        # 윤일: 창 안 윤년이 3~4개뿐이라 이웃 달력일 평균의 중간값으로 채운다
        curve[60] = ((curve[59][0] + curve[61][0]) / 2, (curve[59][1] + curve[61][1]) / 2)
    return {
        "stn_id": stn_id,
        "name": name,
        "curve": curve,
        "min_non_leap_years": min(non_leap) if non_leap else 0,
        "avg_non_leap_years": round(sum(non_leap) / len(non_leap), 2) if non_leap else 0,
        "leap_day_samples": acc.get(60, [0, 0, 0])[2],
        "missing_days": missing,
        "valid_days": sum(v[2] for v in acc.values()),
    }


def annual_mean(curve: dict[int, tuple[float, float]]) -> float:
    return sum((tx + tn) / 2 for tx, tn in curve.values()) / len(curve)


def season_mean(curve: dict, lo: int, hi: int) -> float:
    vals = [(tx + tn) / 2 for d, (tx, tn) in curve.items() if lo <= d <= hi]
    return sum(vals) / len(vals)


def compare_curves(new: dict, prev: dict) -> dict:
    """새 곡선 − 이전 곡선(일평균·최고·최저·5~9월)."""
    doys = range(1, 367)
    return {
        "annual_mean_delta": round(annual_mean(new) - annual_mean(prev), 2),
        "growing_season_delta": round(season_mean(new, 122, 273) - season_mean(prev, 122, 273), 2),
        "tmax_delta": round(sum(new[d][0] - prev[d][0] for d in doys) / 366, 2),
        "tmin_delta": round(sum(new[d][1] - prev[d][1] for d in doys) / 366, 2),
        "meantemp_mad": round(
            sum(abs((new[d][0] + new[d][1]) / 2 - (prev[d][0] + prev[d][1]) / 2) for d in doys) / 366, 2
        ),
    }


def _read_station_curves(path: Path) -> dict[str, dict[int, tuple[float, float]]]:
    out: dict[str, dict[int, tuple[float, float]]] = {}
    if not path.exists():
        return out
    with open(path, "r", encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            out.setdefault(row["stn_id"], {})[int(row["doy"])] = (float(row["tmax"]), float(row["tmin"]))
    return out


def blend(curves: list[dict]) -> dict[int, tuple[float, float]]:
    n = len(curves)
    return {
        d: (sum(c[d][0] for c in curves) / n, sum(c[d][1] for c in curves) / n) for d in range(1, 367)
    }


def write_curve_csv(path: Path, rows: list[tuple]) -> None:
    with open(path, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(rows[0])
        for r in rows[1:]:
            w.writerow(r)


def build(
    years: int,
    end_year: int,
    out_dir: Path,
    cache_dir: Path,
    only_stations: list[str] | None = None,
    data_dir: Path = DATA_DIR,
) -> int:
    paths = _paths(data_dir)
    api_key = _read_api_key()
    yrs = window_years(years, end_year)
    period = f"{yrs[0]}-{yrs[-1]}"
    window = f"recent{years}"
    min_years = math.ceil(years * COVERAGE_RATIO)

    official, official_meta = _load_official_stations(paths["official"])
    wmo_curves = _read_station_curves(paths["wmo_stations_csv"])
    wmo_region_map = json.loads(paths["wmo_region_map"].read_text(encoding="utf-8"))
    candidates = sorted(official, key=int)
    if only_stations:
        candidates = [s for s in candidates if s in set(only_stations)]
    print(f"창 {period} ({years}년, 달력일별 ≥{min_years}년) · 후보 {len(candidates)}지점 · 캐시 {cache_dir}")

    adopted: list[dict] = []
    excluded: list[dict] = []
    for stn_id in candidates:
        info = collect_station(stn_id, yrs, api_key, cache_dir)
        name = info["name"] or official[stn_id]["name"]
        if info["curve"] is None or info["min_non_leap_years"] < min_years:
            excluded.append(
                {
                    "stn_id": stn_id,
                    "name": name,
                    "reason": "coverage",
                    "detail": f"min_non_leap={info['min_non_leap_years']} (<{min_years}), valid_days={info['valid_days']}",
                }
            )
            print(f"  제외 {name}({stn_id}): 커버리지 min={info['min_non_leap_years']}")
            continue
        curve = info["curve"]
        am = round(annual_mean(curve), 2)
        entry = {
            "stn_id": stn_id,
            "name": official[stn_id]["name"],
            "observed_name": name,
            "lat": official[stn_id]["lat"],
            "lon": official[stn_id]["lon"],
            "nx": official[stn_id]["nx"],
            "ny": official[stn_id]["ny"],
            "grid_label": f"KMA ASOS {official[stn_id]['name']} ({stn_id})",
            "match_type": "official_station_coordinate",
            "annual_mean": am,
            "min_non_leap_years": info["min_non_leap_years"],
            "avg_non_leap_years": info["avg_non_leap_years"],
            "leap_day_samples": info["leap_day_samples"],
            "missing_days": info["missing_days"],
            "curve": curve,
        }
        if stn_id in wmo_curves:
            entry["vs_wmo30"] = compare_curves(curve, wmo_curves[stn_id])
        adopted.append(entry)
        delta = entry.get("vs_wmo30", {}).get("annual_mean_delta")
        print(
            f"  채택 {entry['name']}({stn_id}) 연평균 {am:.2f}℃"
            + (f" (1991–2020 대비 {delta:+.2f})" if delta is not None else " (1991–2020 곡선 없음·신설)")
        )

    if not adopted:
        print("BLOCKED: 채택 지점 0개 — 산출물 미기록")
        return 2

    # 위생 게이트
    bad = []
    for a in adopted:
        if not (HYGIENE_ANNUAL_LO <= a["annual_mean"] <= HYGIENE_ANNUAL_HI):
            bad.append(f"{a['name']}({a['stn_id']}) 연평균 {a['annual_mean']}℃ 가 {HYGIENE_ANNUAL_LO:.0f}~{HYGIENE_ANNUAL_HI:.0f}℃ 밖")
        d = a.get("vs_wmo30", {}).get("annual_mean_delta")
        if d is not None and abs(d) > MAX_ABS_DELTA_VS_WMO:
            bad.append(f"{a['name']}({a['stn_id']}) 1991–2020 대비 {d:+.2f}℃ (|Δ|>{MAX_ABS_DELTA_VS_WMO})")
        if any(tx < tn for tx, tn in a["curve"].values()):
            bad.append(f"{a['name']}({a['stn_id']}) 곡선에 tmax<tmin 달력일 있음")
    if bad:
        for b in bad:
            print("BLOCKED:", b)
        print("BLOCKED: 지점 곡선 위생 실패 — 산출물 미기록")
        return 3

    # 전국 대표 8지점(1991–2020 곡선과 같은 구성)
    national_ids = [sid for _, sid in KMA_STATIONS]
    by_id = {a["stn_id"]: a for a in adopted}
    missing_nat = [sid for sid in national_ids if sid not in by_id]
    if missing_nat and not only_stations:
        print(f"BLOCKED: 전국 대표 지점 미채택 {missing_nat} — 산출물 미기록")
        return 4
    national_members = [by_id[sid] for sid in national_ids if sid in by_id]
    national = blend([m["curve"] for m in national_members]) if national_members else None

    # 시군구 → 최근접 채택 지점(공식 좌표 격자)
    region_map: dict[str, dict] = {}
    for code, item in wmo_region_map.items():
        rx, ry = float(item["nx"]), float(item["ny"])
        best = min(adopted, key=lambda a: (a["nx"] - rx) ** 2 + (a["ny"] - ry) ** 2)
        region_map[code] = {
            "stn_id": best["stn_id"],
            "station_name": best["name"],
            "distance_km": round(math.hypot(best["nx"] - rx, best["ny"] - ry) * GRID_KM_PER_CELL, 1),
            "sido": item["sido"],
            "sigungu": item["sigungu"],
            "nx": rx,
            "ny": ry,
        }
    changed: list[dict] = []
    for c, v in region_map.items():
        old = wmo_region_map[c]
        if v["stn_id"] == old["stn_id"]:
            continue
        old_curve = wmo_curves.get(old["stn_id"])
        new_am = by_id[v["stn_id"]]["annual_mean"]
        old_am = round(annual_mean(old_curve), 2) if old_curve else None
        changed.append(
            {
                "code": c,
                "sido": v["sido"],
                "sigungu": v["sigungu"],
                "from": f"{old['station_name']}({old['stn_id']}) {old['distance_km']}km",
                "to": f"{v['station_name']}({v['stn_id']}) {v['distance_km']}km",
                "annual_mean_from_wmo30": old_am,
                "annual_mean_to": new_am,
                "delta": round(new_am - old_am, 2) if old_am is not None else None,
            }
        )
    changed_regions = len(changed)
    big_jumps = [x for x in changed if x["delta"] is not None and abs(x["delta"]) > REASSIGN_REPORT_DELTA]
    for x in big_jumps:
        print(
            f"  주의 {x['sido']} {x['sigungu']}: {x['from']} → {x['to']} 연평균 {x['delta']:+.2f}℃ "
            f"(지점 배정이 크게 바뀜 — 산지·도서 관측소 여부 확인)"
        )

    out_dir.mkdir(parents=True, exist_ok=True)
    rows = [("stn_id", "doy", "tmax", "tmin")]
    for a in sorted(adopted, key=lambda x: int(x["stn_id"])):
        for d in range(1, 367):
            tx, tn = a["curve"][d]
            rows.append((a["stn_id"], d, f"{tx:.2f}", f"{tn:.2f}"))
    write_curve_csv(out_dir / "normals_stations.csv", rows)

    annuals = [a["annual_mean"] for a in adopted]
    deltas = [a["vs_wmo30"]["annual_mean_delta"] for a in adopted if "vs_wmo30" in a]
    built_at = date.today().isoformat()
    label_suffix = f"최근 {years}년 평년({yrs[0]}–{yrs[-1]})"
    stations_meta = {
        "status": "normals_station",
        "window": window,
        "years": years,
        "period": period,
        "label_suffix": label_suffix,
        "source": f"기상청 지상관측(ASOS) 일자료 — 지점별 최근 {years}년 평년",
        "source_detail": (
            f"공공데이터포털 기상청 종관기상관측(ASOS) 일자료 API(AsosDalyInfoService). 기상자료개방포털 "
            f"현행 ASOS 지점표의 전 지점을 후보로 {period} 일 최고·최저기온을 달력일별 평균. 비윤일 365일 "
            f"전부 유효 연수 ≥{min_years}년인 지점만 채택, 윤일(2/29)은 2/28·3/1 평균의 중간값. "
            "지점 좌표는 공식 지점표 위·경도를 KMA 5km 격자로 변환, 법정 시군구는 격자 유클리드 최근접 지점에 배정."
        ),
        "built_at": built_at,
        "end_year_rule": "작년까지(올해 자료는 미완성이라 제외) — 매년 1월 재생성",
        "criteria": {
            "coverage_ratio": COVERAGE_RATIO,
            "non_leap_min_years": min_years,
            "leap_day_rule": "neighbor_mean",
            "km_per_grid_cell": GRID_KM_PER_CELL,
            "hygiene_annual_low": HYGIENE_ANNUAL_LO,
            "hygiene_annual_high": HYGIENE_ANNUAL_HI,
            "max_abs_delta_vs_wmo30": MAX_ABS_DELTA_VS_WMO,
        },
        "station_binding_method": "official_kma_station_coordinates",
        "station_metadata_source": official_meta.get("source"),
        "station_metadata_sha256": official_meta.get("source_sha256"),
        "adopted_count": len(adopted),
        "excluded_count": len(excluded),
        "annual_mean": {
            "min": round(min(annuals), 2),
            "avg": round(sum(annuals) / len(annuals), 2),
            "max": round(max(annuals), 2),
            "national_curve": round(annual_mean(national), 2) if national else None,
        },
        "comparison_vs_wmo30": {
            "stations_compared": len(deltas),
            "annual_mean_delta_min": round(min(deltas), 2) if deltas else None,
            "annual_mean_delta_avg": round(sum(deltas) / len(deltas), 2) if deltas else None,
            "annual_mean_delta_max": round(max(deltas), 2) if deltas else None,
            "regions_reassigned": changed_regions,
            "regions_reassigned_big_delta": len(big_jumps),
        },
        "reassigned_regions": changed,
        "adopted": [{k: v for k, v in a.items() if k != "curve"} for a in adopted],
        "excluded": excluded,
        "region_count": len(region_map),
    }
    (out_dir / "normals_stations_meta.json").write_text(
        json.dumps(stations_meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    (out_dir / "region_station_map.json").write_text(
        json.dumps(region_map, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    if national:
        write_curve_csv(
            out_dir / "normals_national.csv",
            [("doy", "year", "tmax", "tmin")]
            + [(d, 0, f"{national[d][0]:.2f}", f"{national[d][1]:.2f}") for d in range(1, 367)],
        )
        nat_meta = {
            "status": "normals_national",
            "window": window,
            "years": years,
            "period": period,
            "label": f"전국 대표 {label_suffix} 단일 곡선",
            "source": f"기상청 지상(ASOS) 관측 기반 전국 {len(national_members)}지점 평균 최근 {years}년 평년({yrs[0]}–{yrs[-1]})",
            "source_detail": (
                f"1991–2020 전국 곡선과 같은 8개 관측소(수원119·청주131·대전133·전주146·광주156·대구143·진주192·춘천101)의 "
                f"{period} 실측 일 최고·최저기온을 달력일별 평균 후 동일 가중 평균. 윤일은 이웃 달력일 중간값."
            ),
            "station": None,
            "resolution": "전국 단일",
            "built_at": built_at,
            "stations": [{"name": m["name"], "stn_id": m["stn_id"]} for m in national_members],
        }
        if paths["wmo_national_csv"].exists():
            nat_meta["comparison_vs_wmo30"] = compare_curves(national, _read_curve_csv(paths["wmo_national_csv"]))
        (out_dir / "normals_meta.json").write_text(
            json.dumps(nat_meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )

    print(
        f"\n완료: {period} · 채택 {len(adopted)}지점 · 제외 {len(excluded)} · 시군구 {len(region_map)}개"
        f" (배정 지점 바뀐 시군구 {changed_regions})"
        f"\n  연평균 {stations_meta['annual_mean']['min']}~{stations_meta['annual_mean']['max']}℃"
        f" · 1991–2020 대비 평균 {stations_meta['comparison_vs_wmo30']['annual_mean_delta_avg']:+}℃"
        f"\n  → {out_dir}"
    )
    return 0


def probe(cache_dir: Path) -> int:
    api_key = _read_api_key()
    year = default_end_year()
    items = _kma_fetch_year("119", year, api_key)
    print(f"수원(119) {year}: {len(items)}행, 첫 행 {items[0].get('tm') if items else None} 마지막 {items[-1].get('tm') if items else None}")
    return 0 if len(items) >= 365 else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="작기 캘린더 최근 N년 이동 평년 곡선 생성")
    parser.add_argument("--years", type=int, default=15, help="창 길이(기본 15)")
    parser.add_argument("--end-year", type=int, default=None, help="창 마지막 해(기본 작년)")
    parser.add_argument("--out-dir", type=Path, default=None, help=f"산출 폴더(기본 {DEFAULT_OUT_DIR})")
    parser.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE_DIR, help="ASOS 응답 캐시 폴더")
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR, help="1991–2020 산출물·지점표가 있는 calendar_engine/data")
    parser.add_argument("--stations", default="", help="지점번호 쉼표 목록(시험용, 전국 곡선 생략 가능)")
    parser.add_argument("--probe", action="store_true", help="수원 작년 1건만 받아 API 검증")
    args = parser.parse_args()
    import backend.scripts.build_calendar_normals as base

    base.CACHE_DIR = args.cache_dir  # _kma_fetch_year 가 모듈 전역을 쓴다
    try:
        if args.probe:
            return probe(args.cache_dir)
        end_year = args.end_year or default_end_year()
        out_dir = args.out_dir or (args.data_dir / f"recent{args.years}")
        only = [s.strip() for s in args.stations.split(",") if s.strip()] or None
        return build(args.years, end_year, out_dir, args.cache_dir, only, data_dir=args.data_dir)
    except QuotaExceeded as exc:
        print(f"BLOCKED(QUOTA): {exc} — 산출물을 기록하지 않고 중단합니다(캐시 보존, 재실행 시 이어서).")
        return 9


if __name__ == "__main__":
    sys.exit(main())
