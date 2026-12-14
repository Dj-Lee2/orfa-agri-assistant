"""RAG v3 2단계: 구조화 추출물 → 청크 JSONL (페이지·섹션·표 보존).

설계: docs/plans/2026-07-10-rag-v3-max-quality-rebuild.md §5-2

입력:
  Tier A (텍스트 레이어): {work}/extracted/{doc_id}.json 의 blocks
  Tier B (스캔본):        {work}/ocr-pages/{doc_id}/page-NNN.md (비전 OCR 마크다운)
  판정: extracted 총 글자수 / 페이지 < 50자 → Tier B

규칙:
  - 섹션 추적: Tier A는 폰트 기반 heading 블록(단일 레벨), Tier B는 #~###### 레벨 스택
  - 본문은 문단 단위로 1500자까지 누적, 초과 시 분할(직전 꼬리 200자 오버랩)
  - 표는 통째 청크(chunk_kind=table). 6000자 초과 표만 헤더행 반복하며 행그룹 분할
  - 초단(<60tok) 본문 청크는 같은 섹션 직전 청크에 병합
  - 목차(점선+쪽번호 라인 40%+) → toc, 판권(발행·ISBN 등) → boilerplate 로 표시
  - context_header = [제목(연도) · topic_seed · 섹션경로] — v2 형식 계승 + 연도
  - 페이지 범위 = 청크에 포함된 블록들의 min/max 페이지

출력: {work}/chunks-v3/{doc_id}.jsonl (문서 단위 멱등 — 존재하면 스킵)

사용 (리포 루트):
  .venv/bin/python -m scripts.rag_v3.chunk --tier a          # Tier A 전체
  .venv/bin/python -m scripts.rag_v3.chunk --tier b          # OCR 완료된 Tier B
  .venv/bin/python -m scripts.rag_v3.chunk --only <docid,..> # 지정 문서
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import uuid
from pathlib import Path

import tiktoken

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT))

WORK_DIR = Path("data/rag-work")
EXTRACTED_DIR = WORK_DIR / "extracted"
OCR_DIR = WORK_DIR / "ocr-pages"
OUT_DIR = WORK_DIR / "chunks-v3"
ENRICHED = Path("data/rag-work")

SCAN_CHARS_PER_PAGE = 50
CHUNK_SIZE = 1500
CHUNK_OVERLAP = 200
TABLE_SPLIT_THRESHOLD = 6000
MIN_TOKENS = 60
EMPTY_PAGE_MARKER = "[빈 페이지]"

try:
    _enc = tiktoken.encoding_for_model("gpt-4o")
except Exception:
    _enc = tiktoken.get_encoding("cl100k_base")

_TOC_LINE = re.compile(r"[·.…]{3,}\s*\d{1,3}\s*$")
_BOILER_WORDS = ("발행처", "발행인", "인쇄", "ISBN", "발간등록번호", "편집위원", "집필진")
_HEADING_MD = re.compile(r"^(#{1,6})\s+(.*)$")


def tokens(text: str) -> int:
    return len(_enc.encode(text)) if text else 0


def load_source_urls() -> dict[str, str]:
    lib = json.loads(ENRICHED.read_text(encoding="utf-8"))
    items = lib if isinstance(lib, list) else list(lib.values())
    return {it["id"]: (it.get("webViewLink") or "") for it in items}


# ---------------------------------------------------------------------------
# Tier B: OCR 마크다운 페이지 → 블록
# ---------------------------------------------------------------------------
def ocr_page_blocks(md: str) -> list[dict]:
    """마크다운 한 페이지를 heading/table/text 블록으로 나눈다."""
    blocks: list[dict] = []
    buf: list[str] = []
    table: list[str] = []

    def flush_text():
        if buf:
            t = "\n".join(buf).strip()
            if t and t != EMPTY_PAGE_MARKER:
                blocks.append({"kind": "text", "text": t})
            buf.clear()

    def flush_table():
        if table:
            t = "\n".join(table).strip()
            if t.count("|") >= 4:
                blocks.append({"kind": "table", "text": t})
            elif t:
                blocks.append({"kind": "text", "text": t})
            table.clear()

    for line in md.splitlines():
        if line.lstrip().startswith("|"):
            flush_text()
            table.append(line.rstrip())
            continue
        flush_table()
        m = _HEADING_MD.match(line.strip())
        if m:
            flush_text()
            blocks.append({"kind": "heading", "text": m.group(2).strip(), "level": len(m.group(1))})
        elif line.strip():
            buf.append(line.rstrip())
        else:
            flush_text()
    flush_table()
    flush_text()
    return blocks


def doc_blocks(doc: dict) -> tuple[list[dict], str]:
    """(페이지 번호가 붙은 블록 리스트, tier) 반환. Tier B는 OCR 캐시 소비."""
    chars = sum(len(b["text"]) for p in doc["pages"] for b in p["blocks"])
    per_page = chars / max(1, doc["n_pages"])
    if per_page >= SCAN_CHARS_PER_PAGE:
        out = []
        for p in doc["pages"]:
            for b in p["blocks"]:
                out.append({**b, "page": p["page"]})
        return out, "A"

    # Tier B — OCR 페이지 캐시 필요
    doc_cache = OCR_DIR / doc["doc_id"]
    missing = [
        p for p in range(1, doc["n_pages"] + 1)
        if not (doc_cache / f"page-{p:03d}.md").exists()
    ]
    if missing:
        raise FileNotFoundError(f"OCR 미완료 {len(missing)}p (예: p.{missing[0]})")
    out = []
    for p in range(1, doc["n_pages"] + 1):
        md = (doc_cache / f"page-{p:03d}.md").read_text(encoding="utf-8")
        for b in ocr_page_blocks(md):
            out.append({**b, "page": p})
    return out, "B"


# ---------------------------------------------------------------------------
# 청크 조립
# ---------------------------------------------------------------------------
def classify(text: str) -> str:
    """본문 청크의 toc/boilerplate 여부."""
    lines = [l for l in text.splitlines() if l.strip()]
    if lines:
        toc_hits = sum(1 for l in lines if _TOC_LINE.search(l))
        if toc_hits / len(lines) >= 0.4 and toc_hits >= 3:
            return "toc"
    if len(text) < 800 and sum(1 for w in _BOILER_WORDS if w in text) >= 2:
        return "boilerplate"
    return "body"


def split_long(text: str) -> list[str]:
    """1500자 초과 텍스트를 문단→문장 경계 우선으로 나눈다(꼬리 200자 오버랩)."""
    if len(text) <= CHUNK_SIZE:
        return [text]
    parts: list[str] = []
    rest = text
    while len(rest) > CHUNK_SIZE:
        window = rest[:CHUNK_SIZE]
        cut = max(window.rfind("\n\n"), window.rfind("\n"), window.rfind(". "), window.rfind("다."))
        if cut < CHUNK_SIZE // 2:
            cut = CHUNK_SIZE
        else:
            cut += 1
        parts.append(rest[:cut].strip())
        rest = rest[max(0, cut - CHUNK_OVERLAP):].strip()
    if rest:
        parts.append(rest)
    return [p for p in parts if p]


def split_table(md: str) -> list[str]:
    """초대형 표를 헤더(첫 2행) 반복하며 행 그룹으로 나눈다."""
    if len(md) <= TABLE_SPLIT_THRESHOLD:
        return [md]
    lines = md.splitlines()
    header, rows = lines[:2], lines[2:]
    parts, cur = [], list(header)
    size = sum(len(l) for l in header)
    for r in rows:
        if size + len(r) > TABLE_SPLIT_THRESHOLD and len(cur) > 2:
            parts.append("\n".join(cur))
            cur, size = list(header), sum(len(l) for l in header)
        cur.append(r)
        size += len(r)
    if len(cur) > 2:
        parts.append("\n".join(cur))
    return parts


def chunk_doc(doc: dict, source_url: str) -> list[dict]:
    blocks, tier = doc_blocks(doc)
    document_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"orfa-v3:{doc['doc_id']}"))
    year = f"({doc['year']})" if doc.get("year") else ""
    topic_seed = doc.get("topic_seed") or ""

    chunks: list[dict] = []
    section_stack: list[tuple[int, str]] = []  # (level, title) — Tier A는 level=1 고정
    buf: list[tuple[int, str]] = []  # (page, text)

    def section_path() -> list[str]:
        return [t for _, t in section_stack][-3:]

    def header() -> str:
        sec = " > ".join(section_path()) or doc["title"]
        mid = f" · {topic_seed}" if topic_seed else ""
        return f"[{doc['title']}{year}{mid} · {sec}]"

    def emit(text: str, pages: list[int], kind: str):
        chunks.append({
            "document_id": document_id,
            "doc_id": doc["doc_id"],
            "chunk_index": len(chunks),
            "content": text,
            "context_header": header(),
            "section_path": section_path() or [doc["title"]],
            "topic_seed": topic_seed,
            "crop_seed": doc.get("crop_seed") or [],
            "trust_level": doc.get("trust_level"),
            "source_url": source_url,
            "source_title": doc["title"],
            "doc_year": doc.get("year"),
            "doc_organization": doc.get("organization"),
            "page_start": min(pages) if pages else None,
            "page_end": max(pages) if pages else None,
            "chunk_kind": kind,
            "token_count": tokens(text),
            "tier": tier,
        })

    def flush_buf():
        if not buf:
            return
        pages = [p for p, _ in buf]
        text = "\n\n".join(t for _, t in buf).strip()
        buf.clear()
        if not text:
            return
        for piece in split_long(text):
            kind = classify(piece)
            emit(piece, pages, kind)

    for b in blocks:
        if b["kind"] == "heading":
            flush_buf()
            level = b.get("level", 1)
            while section_stack and section_stack[-1][0] >= level:
                section_stack.pop()
            section_stack.append((level, b["text"]))
        elif b["kind"] == "table":
            flush_buf()
            for part in split_table(b["text"]):
                emit(part, [b["page"]], "table")
        else:
            buf.append((b["page"], b["text"]))
            if sum(len(t) for _, t in buf) >= CHUNK_SIZE:
                flush_buf()
    flush_buf()

    # 초단 본문 청크 병합 (같은 섹션 직전 청크로)
    merged: list[dict] = []
    for ch in chunks:
        if (
            merged
            and ch["chunk_kind"] == "body"
            and ch["token_count"] < MIN_TOKENS
            and merged[-1]["chunk_kind"] == "body"
            and merged[-1]["section_path"] == ch["section_path"]
        ):
            prev = merged[-1]
            prev["content"] = prev["content"].rstrip() + "\n\n" + ch["content"]
            prev["token_count"] = tokens(prev["content"])
            prev["page_end"] = max(prev["page_end"] or 0, ch["page_end"] or 0) or None
            continue
        merged.append(ch)
    for i, ch in enumerate(merged):
        ch["chunk_index"] = i
    return merged


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tier", choices=["a", "b", "all"], default="all")
    ap.add_argument("--only", help="쉼표구분 doc_id")
    args = ap.parse_args()

    urls = load_source_urls()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    files = sorted(EXTRACTED_DIR.glob("*.json"))
    if args.only:
        want = set(x.strip() for x in args.only.split(","))
        files = [f for f in files if f.stem in want]

    done = skipped = waiting = 0
    stats = {"chunks": 0, "table": 0, "toc": 0, "boilerplate": 0, "paged": 0}
    for f in files:
        out = OUT_DIR / f"{f.stem}.jsonl"
        if out.exists():
            skipped += 1
            continue
        doc = json.loads(f.read_text(encoding="utf-8"))
        chars = sum(len(b["text"]) for p in doc["pages"] for b in p["blocks"])
        tier = "A" if chars / max(1, doc["n_pages"]) >= SCAN_CHARS_PER_PAGE else "B"
        if args.tier != "all" and tier.lower() != args.tier:
            continue
        try:
            chunks = chunk_doc(doc, urls.get(doc["doc_id"], ""))
        except FileNotFoundError as exc:
            print(f"  대기: {doc['title'][:40]} — {exc}", flush=True)
            waiting += 1
            continue
        tmp = out.with_suffix(".tmp")
        with tmp.open("w", encoding="utf-8") as fh:
            for ch in chunks:
                fh.write(json.dumps(ch, ensure_ascii=False) + "\n")
        tmp.rename(out)
        done += 1
        stats["chunks"] += len(chunks)
        stats["table"] += sum(1 for c in chunks if c["chunk_kind"] == "table")
        stats["toc"] += sum(1 for c in chunks if c["chunk_kind"] == "toc")
        stats["boilerplate"] += sum(1 for c in chunks if c["chunk_kind"] == "boilerplate")
        stats["paged"] += sum(1 for c in chunks if c["page_start"])
        print(f"[{tier}] {doc['title'][:44]}: {len(chunks)}청크", flush=True)

    print(f"\n완료 {done} / 스킵 {skipped} / OCR대기 {waiting}")
    if stats["chunks"]:
        print(f"청크 {stats['chunks']:,} (표 {stats['table']:,} · toc {stats['toc']} · 판권 {stats['boilerplate']} · 페이지보유 {stats['paged']/stats['chunks']*100:.1f}%)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
