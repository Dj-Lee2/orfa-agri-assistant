#!/usr/bin/env python3
"""Build the farmer-facing weather location index from official MOIS crosswalks.

The KMA village-forecast grid is keyed by administrative eup/myeon/dong. Farmers,
however, normally search the legal address name printed on their parcel/address. This
builder joins the current MOIS legal↔administrative crosswalk to the KMA grid and also
uses a crosswalk close to the KMA snapshot date to bridge later reorganisations. When a
legal location spans multiple KMA grids, every unique grid is retained so runtime code
can require an explicit farmer-facing area choice instead of picking one arbitrarily.

Example:
    python scripts/build_weather_legal_grid.py \
      --current-kikmix /tmp/KIKmix.20260720.xlsx \
      --baseline-kikmix /tmp/KIKmix.20260701.xlsx
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Iterable

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_GRID = ROOT / "backend" / "api" / "data" / "weather_grid.json"
DEFAULT_OUTPUT = ROOT / "backend" / "api" / "data" / "weather_legal_grid.json"

CURRENT_ARTICLE_URL = (
    "https://www.mois.go.kr/frt/bbs/type001/commonSelectBoardArticle.do"
    "?bbsId=BBSMSTR_000000000052&nttId=127979"
)
BASELINE_ARTICLE_URL = (
    "https://www.mois.go.kr/frt/bbs/type001/commonSelectBoardArticle.do"
    "?bbsId=BBSMSTR_000000000052&nttId=127039"
)

# KMA의 2026-07 격자표에는 출장소 행이 없다. MOIS 2026-07-20 관할표의
# 경남 사천시 신수동은 `신수출장소` 관할이며, 공개 법정동 중심좌표를 KMA
# 공식 Lambert 격자식으로 변환한 80,69에서 now/hourly/daily 응답을 검증했다.
# 이름 fallback은 서울 마포구 신수동으로 오연결되므로 이 예외만 명시한다.
CURRENT_ADMIN_GRID_OVERRIDES: dict[tuple[str, str, str], dict[str, Any]] = {
    ("경상남도", "사천시", "신수출장소"): {
        "code": "4824089000",
        "nx": 80,
        "ny": 69,
        "weather_sido": "경상남도",
        "weather_sigungu": "사천시",
        "weather_dong": "신수출장소",
        "method": "verified_current_admin_override",
        "representative": True,
    },
}


def compact(value: str) -> str:
    return re.sub(r"\s+", "", value or "").strip()


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_kikmix(path: Path) -> list[dict[str, str]]:
    try:
        from openpyxl import load_workbook
    except ImportError as exc:  # pragma: no cover - build-time dependency guard
        raise SystemExit("openpyxl is required to build weather locations") from exc

    workbook = load_workbook(path, read_only=True, data_only=True)
    sheet = workbook.active
    if sheet is None:
        raise ValueError(f"KIKmix workbook has no active sheet: {path}")
    rows: list[dict[str, str]] = []
    for values in sheet.iter_rows(min_row=2, values_only=True):
        cells = ["" if value is None else str(value).strip() for value in values]
        if len(cells) < 8:
            continue
        admin_code, sido, sigungu, admin_name, legal_code, legal_name, _, ended = cells[:8]
        if not sigungu and sido == "세종특별자치시":
            sigungu = sido
        if ended:
            continue
        if not (
            len(admin_code) == 10
            and len(legal_code) == 10
            and admin_code.isdigit()
            and legal_code.isdigit()
            and sido
            and sigungu
            and admin_name
            and legal_name
        ):
            continue
        # Exclude 시도/시군구 headers and non-address 출장소 headers. Legal address
        # units begin below the first five code digits.
        if legal_code[5:8] == "000":
            continue
        rows.append(
            {
                "admin_code": admin_code,
                "sido": sido,
                "sigungu": sigungu,
                "admin_name": admin_name,
                "legal_code": legal_code,
                "legal_name": legal_name,
            }
        )
    return rows


def candidate_from_grid(code: str, entry: dict[str, Any], method: str) -> dict[str, Any]:
    return {
        "code": code,
        "nx": int(entry["nx"]),
        "ny": int(entry["ny"]),
        "weather_sido": str(entry["sido"]),
        "weather_sigungu": str(entry["sigungu"]),
        "weather_dong": str(entry.get("dong") or ""),
        "method": method,
    }


def make_grid_mapper(grid: dict[str, Any]):
    by_code = grid["by_code"]
    by_name: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for code, entry in by_code.items():
        if not entry.get("dong"):
            continue
        by_name[(compact(entry.get("sigungu", "")), compact(entry["dong"]))].append(
            candidate_from_grid(code, entry, "current_admin_name")
        )

    def map_admin(admin_code: str, sigungu: str, admin_name: str) -> list[dict[str, Any]]:
        direct = by_code.get(admin_code)
        if direct and direct.get("dong"):
            return [candidate_from_grid(admin_code, direct, "current_admin_code")]

        named = by_name.get((compact(sigungu), compact(admin_name)), [])
        if named:
            return [dict(item) for item in named]

        # 출장소는 KMA 격자표에 별도 항목이 없는 경우가 많다. 이름 안의 실제
        # 읍/면/동(예: 돌산읍우두출장소 → 돌산읍)을 사용한다.
        parent = re.match(r"^(.+?[읍면동])(?:.+출장소)$", compact(admin_name))
        if parent:
            named = by_name.get((compact(sigungu), parent.group(1)), [])
            if named:
                return [{**item, "method": "current_parent_admin"} for item in named]
        return []

    return map_admin


def unique_candidates(candidates: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    unique: dict[tuple[Any, ...], dict[str, Any]] = {}
    for candidate in candidates:
        key = (
            candidate["nx"],
            candidate["ny"],
            candidate["weather_sido"],
            candidate["weather_sigungu"],
            candidate["weather_dong"],
        )
        unique.setdefault(key, candidate)
    return list(unique.values())


def unique_grid_candidates(candidates: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    unique = unique_candidates(candidates)
    grids = {(item["nx"], item["ny"]) for item in unique}
    return unique if len(grids) == 1 else []


def build_historical_indexes(
    rows: list[dict[str, str]], map_admin
) -> dict[str, dict[Any, list[dict[str, Any]]]]:
    indexes: dict[str, dict[Any, list[dict[str, Any]]]] = {
        "legal_code": defaultdict(list),
        "admin_legal": defaultdict(list),
        "sigungu_legal": defaultdict(list),
        "admin": defaultdict(list),
        "legal": defaultdict(list),
    }
    for row in rows:
        candidates = map_admin(row["admin_code"], row["sigungu"], row["admin_name"])
        if not candidates:
            continue
        sido = compact(row["sido"])
        indexes["legal_code"][row["legal_code"]].extend(candidates)
        indexes["admin_legal"][
            (sido, compact(row["admin_name"]), compact(row["legal_name"]))
        ].extend(candidates)
        indexes["sigungu_legal"][
            (sido, compact(row["sigungu"]), compact(row["legal_name"]))
        ].extend(candidates)
        indexes["admin"][(sido, compact(row["admin_name"]))].extend(candidates)
        indexes["legal"][(sido, compact(row["legal_name"]))].extend(candidates)
    return indexes


def map_current_row(
    row: dict[str, str], map_admin, historical: dict[str, dict[Any, list[dict[str, Any]]]]
) -> list[dict[str, Any]]:
    override = CURRENT_ADMIN_GRID_OVERRIDES.get((row["sido"], row["sigungu"], row["admin_name"]))
    if override:
        return [dict(override)]

    current = map_admin(row["admin_code"], row["sigungu"], row["admin_name"])
    if current:
        return current

    exact_legal = historical["legal_code"].get(row["legal_code"], [])
    if exact_legal:
        return [{**item, "method": "historical_legal_code"} for item in exact_legal]

    exact_pair = historical["admin_legal"].get(
        (compact(row["sido"]), compact(row["admin_name"]), compact(row["legal_name"])), []
    )
    if exact_pair:
        return [{**item, "method": "historical_admin_legal"} for item in exact_pair]

    # Renamed 읍/면 or reorganised 시군구: only accept a historical fallback when
    # every candidate resolves to one KMA grid. This avoids guessing between same-name
    # places in different parts of the country.
    fallbacks = (
        (
            "historical_sigungu_legal",
            historical["sigungu_legal"].get(
                (compact(row["sido"]), compact(row["sigungu"]), compact(row["legal_name"])), []
            ),
        ),
        (
            "historical_admin",
            historical["admin"].get((compact(row["sido"]), compact(row["admin_name"])), []),
        ),
        (
            "historical_legal",
            historical["legal"].get((compact(row["sido"]), compact(row["legal_name"])), []),
        ),
    )
    for method, candidates in fallbacks:
        candidates = unique_grid_candidates(candidates)
        if candidates:
            return [{**item, "method": method} for item in candidates]
    return []


def group_forecast_areas(candidates: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    grouped: dict[tuple[int, int], dict[str, Any]] = {}
    for candidate in unique_candidates(candidates):
        key = (candidate["nx"], candidate["ny"])
        group = grouped.setdefault(
            key,
            {
                "nx": candidate["nx"],
                "ny": candidate["ny"],
                "weather_sido": candidate["weather_sido"],
                "weather_sigungu": candidate["weather_sigungu"],
                "weather_dong": candidate["weather_dong"],
                "weather_dongs": [],
                "mapping_methods": [],
            },
        )
        if candidate["weather_dong"] and candidate["weather_dong"] not in group["weather_dongs"]:
            group["weather_dongs"].append(candidate["weather_dong"])
        if candidate["method"] not in group["mapping_methods"]:
            group["mapping_methods"].append(candidate["method"])

    areas = []
    for group in grouped.values():
        group["weather_dongs"].sort()
        group["mapping_methods"].sort()
        group["area_label"] = "·".join(group["weather_dongs"]) or group["weather_sigungu"] or group["weather_sido"]
        group["mapping"] = "+".join(group.pop("mapping_methods"))
        areas.append(group)
    areas.sort(key=lambda item: (item["area_label"], item["nx"], item["ny"]))

    label_counts = Counter(area["area_label"] for area in areas)
    label_indexes: Counter[str] = Counter()
    for area in areas:
        label = area["area_label"]
        if label_counts[label] > 1:
            label_indexes[label] += 1
            area["area_label"] = f"{label} 예보구역 {label_indexes[label]}"
    return areas


def choose_location(candidates: Iterable[dict[str, Any]], *, derived: bool = False) -> dict[str, Any]:
    raw_candidates = unique_candidates(candidates)
    areas = group_forecast_areas(raw_candidates)
    if not areas:
        raise ValueError("cannot choose a weather location without candidates")

    avg_x = sum(item["nx"] for item in areas) / len(areas)
    avg_y = sum(item["ny"] for item in areas) / len(areas)
    chosen = min(
        areas,
        key=lambda item: (
            math.dist((item["nx"], item["ny"]), (avg_x, avg_y)),
            item["area_label"],
        ),
    )
    methods = sorted({method for item in areas for method in item["mapping"].split("+")})
    return {
        "nx": chosen["nx"],
        "ny": chosen["ny"],
        "weather_sido": chosen["weather_sido"],
        "weather_sigungu": chosen["weather_sigungu"],
        "weather_dong": chosen["weather_dong"],
        "representative": derived or any(bool(item.get("representative")) for item in raw_candidates),
        "mapping": "derived_from_children" if derived else "+".join(methods),
        "requires_forecast_area": len(areas) > 1,
        "forecast_areas": areas if len(areas) > 1 else [],
    }


def build_index(
    current_rows: list[dict[str, str]],
    baseline_rows: list[dict[str, str]],
    grid: dict[str, Any],
) -> tuple[dict[str, Any], dict[str, int]]:
    map_admin = make_grid_mapper(grid)
    historical = build_historical_indexes(baseline_rows, map_admin)

    legal: dict[str, dict[str, Any]] = {}
    admin_aliases: dict[tuple[str, str, str], dict[str, Any]] = {}
    for row in current_rows:
        candidates = map_current_row(row, map_admin, historical)
        group = legal.setdefault(
            row["legal_code"],
            {
                "sido": row["sido"],
                "sigungu": row["sigungu"],
                "name": row["legal_name"],
                "candidates": [],
            },
        )
        group["candidates"].extend(candidates)

        alias_key = (row["sido"], row["sigungu"], row["admin_name"])
        alias = admin_aliases.setdefault(alias_key, {"candidates": []})
        alias["candidates"].extend(candidates)

    # Newly promoted/renamed parent units may have no direct historical name match.
    # Their mapped children provide the same local grid safely.
    for code, group in legal.items():
        if not code.endswith("00") or group["candidates"]:
            continue
        child_prefix = code[:8]
        child_candidates: list[dict[str, Any]] = []
        for child_code, child in legal.items():
            if child_code.startswith(child_prefix) and child_code != code:
                child_candidates.extend(child["candidates"])
        group["candidates"] = child_candidates
        group["derived"] = True

    unmapped = [code for code, group in legal.items() if not group["candidates"]]
    if unmapped:
        raise ValueError(f"{len(unmapped)} current legal locations have no KMA grid: {unmapped[:10]}")

    tree: dict[str, Any] = {}
    parent_groups = [
        (code, group) for code, group in legal.items() if code.endswith("00")
    ]
    for code, group in parent_groups:
        sido_node = tree.setdefault(group["sido"], {"sigungu": {}})
        sigungu_node = sido_node["sigungu"].setdefault(
            group["sigungu"], {"dong": {}, "aliases": {}}
        )
        location = choose_location(group["candidates"], derived=bool(group.get("derived")))
        sigungu_node["dong"][group["name"]] = {**location, "ri": {}}

    ri_count = 0
    for code, group in legal.items():
        if code.endswith("00"):
            continue
        parent_code = f"{code[:8]}00"
        parent = legal.get(parent_code)
        if not parent:
            raise ValueError(f"missing parent legal unit for {code}")
        sigungu_node = tree[parent["sido"]]["sigungu"][parent["sigungu"]]
        parent_node = sigungu_node["dong"][parent["name"]]
        parent_node["ri"][group["name"]] = choose_location(group["candidates"])
        ri_count += 1

    alias_count = 0
    for (sido, sigungu, name), alias in admin_aliases.items():
        if not alias["candidates"] or sido not in tree:
            continue
        sigungu_node = tree[sido]["sigungu"].get(sigungu)
        if not sigungu_node or name in sigungu_node["dong"]:
            continue
        sigungu_node["aliases"][name] = choose_location(alias["candidates"])
        alias_count += 1

    # The warning API still uses the KMA region naming behind each current official
    # region. Store one mode per current sigungu for internal matching only.
    for sido_node in tree.values():
        for sigungu_node in sido_node["sigungu"].values():
            providers: list[tuple[str, str]] = []
            for item in list(sigungu_node["dong"].values()) + list(sigungu_node["aliases"].values()):
                for area in item.get("forecast_areas") or [item]:
                    providers.append((area["weather_sido"], area["weather_sigungu"]))
            if providers:
                provider_sido, provider_sigungu = Counter(providers).most_common(1)[0][0]
                sigungu_node["warning_region"] = {
                    "sido": provider_sido,
                    "sigungu": provider_sigungu,
                }

    legal_locations = []
    for sido_node in tree.values():
        for sigungu_node in sido_node["sigungu"].values():
            for location in sigungu_node["dong"].values():
                legal_locations.append(location)
                legal_locations.extend(location.get("ri", {}).values())

    counts = {
        "sido": len(tree),
        "sigungu": sum(len(node["sigungu"]) for node in tree.values()),
        "legal_dong_eup_myeon": len(parent_groups),
        "legal_ri": ri_count,
        "administrative_alias": alias_count,
        "legal_total": len(legal),
        "ambiguous_legal_location": sum(bool(item.get("requires_forecast_area")) for item in legal_locations),
        "representative_legal_location": sum(bool(item.get("representative")) for item in legal_locations),
        "max_forecast_areas": max((len(item.get("forecast_areas", [])) for item in legal_locations), default=0),
    }
    return tree, counts


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--current-kikmix", type=Path, required=True)
    parser.add_argument("--baseline-kikmix", type=Path, required=True)
    parser.add_argument("--weather-grid", type=Path, default=DEFAULT_GRID)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--current-effective-date", default="2026-07-20")
    parser.add_argument("--baseline-effective-date", default="2026-07-01")
    parser.add_argument("--current-article-url", default=CURRENT_ARTICLE_URL)
    parser.add_argument("--baseline-article-url", default=BASELINE_ARTICLE_URL)
    args = parser.parse_args()

    current_rows = load_kikmix(args.current_kikmix)
    baseline_rows = load_kikmix(args.baseline_kikmix)
    grid = json.loads(args.weather_grid.read_text(encoding="utf-8"))
    tree, counts = build_index(current_rows, baseline_rows, grid)

    payload = {
        "meta": {
            "source": "행정안전부 행정기관(행정동) 및 관할구역(법정동) 현황",
            "current_effective_date": args.current_effective_date,
            "current_article_url": args.current_article_url,
            "current_sha256": sha256(args.current_kikmix),
            "kma_crosswalk_effective_date": args.baseline_effective_date,
            "kma_crosswalk_article_url": args.baseline_article_url,
            "kma_crosswalk_sha256": sha256(args.baseline_kikmix),
            "weather_grid_effective_date": grid.get("meta", {}).get("effective_date", ""),
            "weather_grid_source_url": grid.get("meta", {}).get("source_url", ""),
            "weather_grid_source_sha256": grid.get("meta", {}).get("source_sha256", ""),
            "weather_grid_sha256": sha256(args.weather_grid),
            "verified_grid_overrides": [
                {
                    "sido": sido,
                    "sigungu": sigungu,
                    "admin_name": admin_name,
                    "nx": value["nx"],
                    "ny": value["ny"],
                    "method": value["method"],
                }
                for (sido, sigungu, admin_name), value in CURRENT_ADMIN_GRID_OVERRIDES.items()
            ],
            "counts": counts,
        },
        "tree": tree,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    print(json.dumps({"output": str(args.output), **counts}, ensure_ascii=False))


if __name__ == "__main__":
    main()
