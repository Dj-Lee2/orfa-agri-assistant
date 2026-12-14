"""농경지화학성 통계정보 V2(흙토람) → backend/api/data/soil_chem_stats.json

시군구마다 성분 7종(pH·유기물·유효인산·칼륨·칼슘·마그네슘·유효규산)의
토지이용(논·밭·과수·시설)별 구간 면적(ha)을 모은다. 통계 자료라 필지·주소가 없다.

    # 운영 컨테이너 안에서(키는 환경 변수 DATA_GO_KR_API_KEY)
    docker exec -i orfa-app-1 python - < scripts/build_soil_chem_stats.py > raw.json
    python scripts/build_soil_chem_stats.py --build raw.json [raw2.json ...]

제공처는 초당 호출이 많으면 429를 돌려준다 → 한 건씩 0.6초 간격, 실패는 다시 불러 합친다.
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
from pathlib import Path

BASE = "https://apis.data.go.kr/1390802/SoilEnviron/SoilExamStat/V2/"
SOURCE_URL = "https://www.data.go.kr/data/15144685/openapi.do"

# key, endpoint, 응답 접두, 이름, 단위
METRICS = [
    ("ph", "getFarmExamPhInfo", "acid", "pH", ""),
    ("om", "getFarmExamOmInfo", "om", "유기물", "g/kg"),
    ("ap", "getFarmExamApInfo", "vldpha", "유효인산", "mg/kg"),
    ("k", "getFarmExamKalInfo", "posifertk", "칼륨", "cmol⁺/kg"),
    ("ca", "getFarmExamCalInfo", "posifertca", "칼슘", "cmol⁺/kg"),
    ("mg", "getFarmExamMgInfo", "posifertmg", "마그네슘", "cmol⁺/kg"),
    ("si", "getFarmExamSaInfo", "vldsia", "유효규산", "mg/kg"),
]
USES = [("paddy", "Rfld", "논"), ("upland", "Pfld", "밭"), ("orchard", "Fruit", "과수"), ("greenhouse", "Fachs", "시설")]

# 구간 경계 — 명세서 항목 설명에서 옮김(유효인산 논 5구간 설명 '251~250'은 201~250의 오기).
# 각 목록은 6구간의 위 경계(마지막은 열린 구간의 아래 경계).
BIN_EDGES: dict[str, dict[str, list[float]]] = {
    "ph": {"paddy": [4.5, 5.0, 5.5, 6.0, 6.5], "upland": [4.5, 5.0, 5.5, 6.0, 6.5],
           "orchard": [4.5, 5.0, 5.5, 6.0, 6.5], "greenhouse": [5.0, 5.5, 6.0, 6.5, 7.0]},
    "om": {u: [10, 20, 30, 40, 50] for u in ("paddy", "upland", "orchard", "greenhouse")},
    "ap": {"paddy": [50, 100, 150, 200, 250], "upland": [200, 300, 400, 500, 600],
           "orchard": [200, 300, 400, 500, 600], "greenhouse": [400, 800, 1200, 1600, 2000]},
    "k": {"paddy": [0.1, 0.2, 0.3, 0.4, 0.5], "upland": [0.3, 0.4, 0.5, 0.6, 0.7],
          "orchard": [0.3, 0.4, 0.5, 0.6, 0.7], "greenhouse": [0.5, 1.0, 1.5, 2.0, 2.5]},
    "ca": {"paddy": [2.0, 3.0, 4.0, 5.0, 6.0], "upland": [3.0, 4.0, 5.0, 6.0, 7.0],
           "orchard": [3.0, 4.0, 5.0, 6.0, 7.0], "greenhouse": [4.0, 5.5, 7.0, 8.5, 10.0]},
    "mg": {u: [0.5, 1.0, 1.5, 2.0, 2.5] for u in ("paddy", "upland", "orchard", "greenhouse")},
    "si": {"paddy": [50, 100, 150, 200, 250]},
}


def _sigungu_codes() -> list[str]:
    grid = json.loads(Path("/app/backend/api/data/weather_grid.json").read_text())
    return sorted(c for c, v in grid["by_code"].items() if v["sigungu"] and not v["dong"])


def fetch() -> None:
    """컨테이너 안에서 실행 — 표준 출력으로 원자료(JSON)."""
    import httpx

    key = os.environ["DATA_GO_KR_API_KEY"]
    aliases = json.loads(Path("/app/backend/api/data/soil_stdg_aliases.json").read_text())["aliases"]
    todo = json.loads(os.environ["SOIL_TODO"]) if os.environ.get("SOIL_TODO") else [
        (m[1], c) for m in METRICS for c in _sigungu_codes()
    ]

    def call(ep: str, code: str) -> dict:
        err = ""
        for attempt in range(4):
            try:
                r = httpx.get(BASE + ep, params={"serviceKey": key, "STDG_CD": code}, timeout=25)
                if r.status_code != 200:
                    raise RuntimeError(f"http {r.status_code}")
                item = re.search(r"<item>(.*?)</item>", r.text, re.DOTALL)
                if not item:
                    msg = re.findall(r"<result_Msg>(.*?)<", r.text)
                    return {"msg": msg[0] if msg else "?"}
                return {"msg": "ok", "fields": dict(re.findall(r"<(\w+)>([^<]*)</\1>", item.group(1)))}
            except Exception as exc:
                err = str(exc)
                time.sleep(5 * (attempt + 1))
        return {"msg": "error " + err}

    out: dict[str, dict] = {}
    for ep, code in todo:
        res = call(ep, code)
        if res["msg"] != "ok" and code in aliases:
            alt = call(ep, aliases[code])
            if alt["msg"] == "ok":
                res = alt | {"via": aliases[code]}
        out.setdefault(code, {})[ep] = res
        time.sleep(0.6)
    json.dump({"collected_at": time.strftime("%Y-%m-%dT%H:%M:%S"), "data": out}, sys.stdout, ensure_ascii=False)


def _area(value: str | None) -> float | None:
    if value is None:
        return None
    value = value.strip().replace(",", "")
    if not value or value == "-":
        return None
    try:
        return round(float(value), 1)
    except ValueError:
        return None


def build(raw_paths: list[str]) -> dict:
    merged: dict[str, dict] = {}
    collected = []
    for path in raw_paths:
        raw = json.loads(Path(path).read_text())
        collected.append(raw.get("collected_at", ""))
        for code, eps in raw["data"].items():
            for ep, res in eps.items():
                # 나중 파일(재호출)이 앞의 실패를 덮는다. 이미 받은 값은 그대로 둔다.
                if merged.get(code, {}).get(ep, {}).get("msg") != "ok":
                    merged.setdefault(code, {})[ep] = res

    regions: dict[str, dict] = {}
    missing = 0
    for code in sorted(merged):
        entry: dict = {}
        name = ""
        for key, ep, prefix, _label, _unit in METRICS:
            res = merged[code].get(ep, {})
            if res.get("msg") != "ok":
                missing += res.get("msg") not in ("요청 데이터 없음",)
                continue
            fields = res["fields"]
            name = name or fields.get("bjd_Nm", "")
            by_use = {}
            for use, tag, _ in USES:
                if use not in BIN_EDGES[key]:
                    continue
                areas = [_area(fields.get(f"{prefix}_{tag}{i}_Area")) for i in range(1, 7)]
                if any(a for a in areas):
                    by_use[use] = [a or 0 for a in areas]
            if by_use:
                entry[key] = by_use
        if entry:
            regions[code[:5]] = {"name": name, **entry}
    if missing:
        print(f"경고: 실패한 호출 {missing}건 — SOIL_TODO로 다시 불러 합칠 것", file=sys.stderr)
    return {
        "meta": {
            "source": "농촌진흥청 국립농업과학원 농경지화학성 통계정보 V2(흙토람)",
            "source_url": SOURCE_URL,
            "license": "공공누리 제4유형(출처표시·상업적 이용금지·변경금지)",
            "collected_at": max(collected),
            "uses": {use: label for use, _, label in USES},
            "metrics": {
                key: {"label": label, "unit": unit, "edges": BIN_EDGES[key]}
                for key, _ep, _p, label, unit in METRICS
            },
        },
        "regions": regions,
    }


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "--build":
        result = build(sys.argv[2:])
        out = Path(__file__).resolve().parents[1] / "backend" / "api" / "data" / "soil_chem_stats.json"
        out.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n")
        print(f"{out} — 시군구 {len(result['regions'])}곳", file=sys.stderr)
    else:
        fetch()
