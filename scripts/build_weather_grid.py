"""기상청 격자 좌표 xlsx → 계층형 JSON 변환.

입력: 기상청 단기예보 격자 위경도 xlsx (3,835행)
출력: backend/api/data/weather_grid.json

구조:
{
  "tree": {
    "서울특별시": {
      "code": "1100000000", "nx": 60, "ny": 127,
      "sigungu": {
        "종로구": { "code": "...", "nx": 60, "ny": 127, "dong": {"청운효자동": {...}} },
        ...
      }
    }, ...
  },
  "by_code": { "1111051500": {"sido":..., "sigungu":..., "dong":..., "nx":..., "ny":...} }
}
"""
import argparse
import hashlib
import json
from pathlib import Path

import openpyxl

ROOT = Path(__file__).parent.parent
DEFAULT_OUTPUT = ROOT / "backend" / "api" / "data" / "weather_grid.json"
DEFAULT_SOURCE_URL = "https://www.data.go.kr/data/15084084/openapi.do"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path, help="KMA grid/longitude/latitude xlsx")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--effective-date", default="2026-07-01")
    parser.add_argument("--source-url", default=DEFAULT_SOURCE_URL)
    args = parser.parse_args()

    wb = openpyxl.load_workbook(args.source, read_only=True)
    ws = wb[wb.sheetnames[0]]

    tree: dict = {}
    by_code: dict = {}

    rows = ws.iter_rows(values_only=True)
    next(rows)  # header

    for row in rows:
        # 0:구분, 1:코드, 2:1단계(시도), 3:2단계(시군구), 4:3단계(동), 5:nx, 6:ny
        kind = row[0]
        code = str(row[1]) if row[1] else ""
        sido = (row[2] or "").strip()
        sigungu = (row[3] or "").strip()
        dong = (row[4] or "").strip()
        nx = row[5]
        ny = row[6]

        if kind != "kor" or not sido or nx is None or ny is None:
            continue

        nx_i = int(nx)
        ny_i = int(ny)

        if sido not in tree:
            tree[sido] = {"code": code, "nx": nx_i, "ny": ny_i, "sigungu": {}}

        if not sigungu:
            # 시도 단위 행 — 이미 트리에 등록됨
            by_code[code] = {"sido": sido, "sigungu": "", "dong": "", "nx": nx_i, "ny": ny_i}
            continue

        sg_node = tree[sido]["sigungu"].setdefault(
            sigungu, {"code": code, "nx": nx_i, "ny": ny_i, "dong": {}}
        )

        if not dong:
            by_code[code] = {"sido": sido, "sigungu": sigungu, "dong": "", "nx": nx_i, "ny": ny_i}
            continue

        sg_node["dong"][dong] = {"code": code, "nx": nx_i, "ny": ny_i}
        by_code[code] = {"sido": sido, "sigungu": sigungu, "dong": dong, "nx": nx_i, "ny": ny_i}

    sido_n = len(tree)
    sigungu_n = sum(len(v["sigungu"]) for v in tree.values())
    dong_n = sum(len(sg["dong"]) for v in tree.values() for sg in v["sigungu"].values())
    payload = {
        "meta": {
            "source": "기상청 단기예보 조회서비스 격자 위경도",
            "effective_date": args.effective_date,
            "source_url": args.source_url,
            "source_sha256": sha256(args.source),
            "counts": {"sido": sido_n, "sigungu": sigungu_n, "dong": dong_n, "by_code": len(by_code)},
        },
        "tree": tree,
        "by_code": by_code,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")

    print(f"sido {sido_n} / sigungu {sigungu_n} / dong {dong_n} / by_code {len(by_code)}")
    print(f"saved: {args.output}")


if __name__ == "__main__":
    main()
