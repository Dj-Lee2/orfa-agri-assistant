"""RAG v3 1단계: PDF → 페이지 인지 구조화 추출 (표 markdown 보존).

설계: docs/plans/2026-07-10-rag-v3-max-quality-rebuild.md

pymupdf 네이티브 API를 쓴다 (pymupdf4llm ML 레이아웃은 Pi에서 문서당 9분+라 기각,
pymupdf_rag 휴리스틱 전체 호출은 비정형 표에서 bbox 버그로 사망 — 2026-07-10 실측).

페이지 단위 파이프라인:
  1) find_tables(lines_strict) — 실패 시 lines 재시도, 그래도 실패면 표 없음 처리
  2) 표는 to_markdown()으로 보존, 본문 블록은 표 영역과 겹치면 제외
  3) 문서 폰트 통계 기반 제목 감지 (본문 크기 1.25배 이상 + 짧은 줄)
  4) NUL(\x00) 세척 (Postgres 텍스트에 NUL 불가 — 22P05)

출력: {work}/extracted/{doc_id}.json
  {doc_id, title, year, organization, topic_seed, crop_seed, trust_level,
   n_pages, pages: [{page, blocks: [{kind: heading|text|table, text}]}]}

사용:
  .venv/bin/python scripts/rag_v3/extract.py --only <docid>[,docid...]
  .venv/bin/python scripts/rag_v3/extract.py --all   # 멱등: 기존 산출물 스킵
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from collections import Counter
from pathlib import Path

import pymupdf

CACHE_DIR = Path("data/rag-work")
ENRICHED = Path("data/rag-work")
WORK_DIR = Path("data/rag-work")
OUT_DIR = WORK_DIR / "extracted"

MIN_HEADING_RATIO = 1.25   # 본문 대비 제목 판정 크기 비율
MAX_HEADING_CHARS = 60


def clean(text: str) -> str:
    text = text.replace("\x00", "")
    # 줄끝 하이픈 연결 제거는 하지 않는다 (한글 문서엔 드물고 오탐 위험)
    return text


def load_library() -> dict[str, dict]:
    lib = json.load(open(ENRICHED, encoding="utf-8"))
    items = lib if isinstance(lib, list) else list(lib.values())
    # PDF 항목만 (동일 제목의 Google Docs 중복은 제외)
    return {
        it["id"]: it
        for it in items
        if it.get("mimeType") == "application/pdf" and (CACHE_DIR / f"{it['id']}.pdf").exists()
    }


_MEANINGFUL = re.compile(r"[가-힣A-Za-z]")


def _plausible_heading(text: str) -> bool:
    """쪽번호(숫자만)·장식 기호줄(◦◦●…)을 제목에서 배제한다."""
    if len(text) < 2:
        return False
    if not _MEANINGFUL.search(text):
        return False
    meaningful = len(_MEANINGFUL.findall(text))
    return meaningful / len(text) >= 0.4


def body_font_size(doc: pymupdf.Document, sample_pages: int = 12) -> float:
    """문서 본문 폰트 크기(최빈값). 제목 감지 기준선."""
    sizes: Counter[float] = Counter()
    step = max(1, len(doc) // sample_pages)
    for i in range(0, len(doc), step):
        for block in doc[i].get_text("dict")["blocks"]:
            for line in block.get("lines", []):
                for span in line.get("spans", []):
                    t = span.get("text", "").strip()
                    if t:
                        sizes[round(span["size"], 1)] += len(t)
    return sizes.most_common(1)[0][0] if sizes else 10.0


def page_tables(page: pymupdf.Page):
    """표 추출 — 전략 폴백 + 예외 무시(비정형 표 pymupdf 버그 방어)."""
    for strategy in ("lines_strict", "lines"):
        try:
            tabs = page.find_tables(strategy=strategy)
            results = []
            for t in tabs.tables:
                try:
                    md = t.to_markdown().strip()
                    if md and md.count("|") >= 4:
                        results.append((pymupdf.Rect(t.bbox), md))
                except Exception:
                    continue
            return results
        except Exception:
            continue
    return []


def extract_page(page: pymupdf.Page, base_size: float) -> list[dict]:
    """페이지 → 블록 리스트 [{kind, text}] (읽기 순서 = y좌표)."""
    blocks_out: list[tuple[float, dict]] = []

    tables = page_tables(page)
    table_rects = [r for r, _ in tables]
    for rect, md in tables:
        blocks_out.append((rect.y0, {"kind": "table", "text": clean(md)}))

    for block in page.get_text("dict")["blocks"]:
        if block.get("type") != 0:
            continue
        rect = pymupdf.Rect(block["bbox"])
        # 표 영역과 절반 이상 겹치면 본문에서 제외 (표 markdown이 대신한다)
        if any((rect & tr).get_area() > rect.get_area() * 0.5 for tr in table_rects if not (rect & tr).is_empty):
            continue
        lines_txt: list[str] = []
        max_size = 0.0
        for line in block.get("lines", []):
            spans = [s for s in line.get("spans", []) if s.get("text", "").strip()]
            if not spans:
                continue
            max_size = max(max_size, max(s["size"] for s in spans))
            lines_txt.append("".join(s["text"] for s in spans).strip())
        text = clean("\n".join(lines_txt)).strip()
        if not text:
            continue
        kind = "heading" if (
            max_size >= base_size * MIN_HEADING_RATIO
            and len(text) <= MAX_HEADING_CHARS
            and "\n" not in text
            and _plausible_heading(text)
        ) else "text"
        blocks_out.append((rect.y0, {"kind": kind, "text": text}))

    blocks_out.sort(key=lambda x: x[0])
    return [b for _, b in blocks_out]


def extract_doc(doc_id: str, meta: dict) -> dict:
    path = CACHE_DIR / f"{doc_id}.pdf"
    doc = pymupdf.open(path)
    base = body_font_size(doc)
    pages = []
    for i in range(len(doc)):
        try:
            blocks = extract_page(doc[i], base)
        except Exception as exc:  # 페이지 전체 실패 → 평문 폴백
            txt = clean(doc[i].get_text("text")).strip()
            blocks = [{"kind": "text", "text": txt}] if txt else []
            print(f"    p.{i+1} 폴백({type(exc).__name__})", flush=True)
        pages.append({"page": i + 1, "blocks": blocks})
    doc.close()
    return {
        "doc_id": doc_id,
        "title": meta.get("title") or path.name,
        "year": meta.get("year"),
        "organization": meta.get("organization"),
        "topic_seed": meta.get("topic"),
        "crop_seed": meta.get("crop") or [],
        "trust_level": meta.get("trustLevel"),
        "n_pages": len(pages),
        "pages": pages,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", help="쉼표구분 doc_id 목록")
    ap.add_argument("--all", action="store_true")
    args = ap.parse_args()

    lib = load_library()
    if args.only:
        ids = [x.strip() for x in args.only.split(",") if x.strip()]
    elif args.all:
        ids = list(lib.keys())
    else:
        ap.error("--only 또는 --all 필요")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    done = skipped = failed = 0
    for n, doc_id in enumerate(ids, 1):
        out = OUT_DIR / f"{doc_id}.json"
        if out.exists():
            skipped += 1
            continue
        meta = lib.get(doc_id)
        if not meta:
            print(f"[{n}/{len(ids)}] {doc_id}: 라이브러리에 없음 — 건너뜀", flush=True)
            failed += 1
            continue
        t0 = time.time()
        try:
            result = extract_doc(doc_id, meta)
        except Exception as exc:
            print(f"[{n}/{len(ids)}] {doc_id}: 실패 {type(exc).__name__}: {exc}", flush=True)
            failed += 1
            continue
        tmp = out.with_suffix(".tmp")
        tmp.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
        tmp.rename(out)
        done += 1
        n_tbl = sum(1 for p in result["pages"] for b in p["blocks"] if b["kind"] == "table")
        n_chars = sum(len(b["text"]) for p in result["pages"] for b in p["blocks"])
        print(f"[{n}/{len(ids)}] {result['title'][:40]}: {result['n_pages']}p {n_chars:,}자 표{n_tbl} ({time.time()-t0:.1f}s)", flush=True)
    print(f"완료 {done} / 스킵 {skipped} / 실패 {failed}", flush=True)
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
