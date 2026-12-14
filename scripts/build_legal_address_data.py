#!/usr/bin/env python3
"""Build ORFA's offline legal-address catalog from the official MOIS KIKcd_B workbook."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUTPUT = ROOT / "backend" / "api" / "data" / "법정동코드.txt"
DEFAULT_META = ROOT / "backend" / "api" / "data" / "법정동코드.meta.json"
DEFAULT_SOURCE_URL = (
    "https://www.mois.go.kr/frt/bbs/type001/commonSelectBoardArticle.do"
    "?bbsId=BBSMSTR_000000000052&nttId=127979"
)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _load_active_rows(path: Path) -> list[tuple[str, str]]:
    try:
        from openpyxl import load_workbook
    except ImportError as exc:  # pragma: no cover - build-time guard
        raise SystemExit("openpyxl is required to build the legal-address catalog") from exc

    workbook = load_workbook(path, read_only=True, data_only=True)
    sheet = workbook.active
    if sheet is None:
        raise ValueError(f"KIKcd_B workbook has no active sheet: {path}")

    rows: list[tuple[str, str]] = []
    seen: set[str] = set()
    for values in sheet.iter_rows(min_row=2, values_only=True):
        cells = ["" if value is None else str(value).strip() for value in values]
        if len(cells) < 7:
            continue
        code, sido, sigungu, eup_myeon_dong, ri, _, ended = cells[:7]
        if ended:
            continue
        name = " ".join(part for part in (sido, sigungu, eup_myeon_dong, ri) if part)
        if len(code) != 10 or not code.isdigit() or not name or code in seen:
            continue
        rows.append((code, name))
        seen.add(code)

    rows.sort(key=lambda item: item[0])
    if len(rows) < 20_000:
        raise ValueError(f"active legal-address row count below safety floor: {len(rows)}")
    return rows


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--kikcd-b", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--meta-output", type=Path, default=DEFAULT_META)
    parser.add_argument("--effective-date", default="2026-07-20")
    parser.add_argument("--source-url", default=DEFAULT_SOURCE_URL)
    args = parser.parse_args()

    rows = _load_active_rows(args.kikcd_b)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    body = ["법정동코드\t법정동명\t폐지여부"]
    body.extend(f"{code}\t{name}\t존재" for code, name in rows)
    args.output.write_text("\n".join(body) + "\n", encoding="utf-8")

    meta = {
        "source": "행정안전부 법정동코드 KIKcd_B",
        "source_url": args.source_url,
        "effective_date": args.effective_date,
        "source_sha256": _sha256(args.kikcd_b),
        "output_sha256": _sha256(args.output),
        "active_rows": len(rows),
    }
    args.meta_output.write_text(
        json.dumps(meta, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(json.dumps({"output": str(args.output), **meta}, ensure_ascii=False))


if __name__ == "__main__":
    main()
