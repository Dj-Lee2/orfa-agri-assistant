#!/usr/bin/env python3
"""Build current→legacy legal-code aliases for SoilEnviron compatibility."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

GWANGJU_DISTRICTS = {"동구", "서구", "남구", "북구", "광산구"}


def rows(path: Path) -> list[tuple[str, str]]:
    parsed: list[tuple[str, str]] = []
    for line in path.read_text().splitlines()[1:]:
        parts = line.split("\t")
        if len(parts) >= 2:
            parsed.append((parts[0], parts[1]))
    return parsed


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--current", type=Path, required=True)
    parser.add_argument("--legacy", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--legacy-revision", required=True)
    args = parser.parse_args()

    legacy_by_suffix: dict[str, set[str]] = {}
    for code, name in rows(args.legacy):
        legacy_by_suffix.setdefault(" ".join(name.split()[1:]), set()).add(code)

    aliases: dict[str, str] = {}
    ambiguous: list[dict[str, object]] = []
    integrated = 0
    for code, name in rows(args.current):
        if not code.startswith("12"):
            continue
        integrated += 1
        parts = name.split()
        prefix = "29" if len(parts) > 1 and parts[1] in GWANGJU_DISTRICTS else "46"
        candidates = sorted(
            item for item in legacy_by_suffix.get(" ".join(parts[1:]), set())
            if item.startswith(prefix)
        )
        if len(candidates) == 1:
            aliases[code] = candidates[0]
        else:
            ambiguous.append({"current_code": code, "candidate_count": len(candidates)})

    if len(aliases) < 3_000 or len(ambiguous) > 10:
        raise SystemExit(f"alias safety gate failed: aliases={len(aliases)} ambiguous={len(ambiguous)}")
    payload = {
        "meta": {
            "purpose": "SoilEnviron legacy STDG_CD compatibility",
            "current_source": "MOIS KIKcd_B.20260720",
            "legacy_source_revision": args.legacy_revision,
            "integrated_rows": integrated,
            "alias_count": len(aliases),
            "ambiguous_unmapped_count": len(ambiguous),
        },
        "aliases": dict(sorted(aliases.items())),
        "ambiguous_unmapped": ambiguous,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n")
    print(f"SOIL_ALIAS_BUILD_OK aliases={len(aliases)} ambiguous={len(ambiguous)}")


if __name__ == "__main__":
    main()
