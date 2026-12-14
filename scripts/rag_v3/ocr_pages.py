"""RAG v3 보충: 스캔본(Tier B) 페이지 단위 비전 OCR — 병렬 드라이버.

설계: docs/plans/2026-07-10-rag-v3-max-quality-rebuild.md §3, §5

검증된 기존 파이프라인(scripts/ocr_scan_docs_to_chunks.py)의 페이지 렌더·OCR·
백오프 함수를 그대로 재사용하고, 이 드라이버는 다음만 담당한다:
  1) 대상 선정 — extract.py 산출물에서 평균 50자/페이지 미만인 문서(스캔본)
  2) 문서 단위 병렬 처리(ThreadPool) — 페이지 캐시는 기존 방식 그대로
     {work}/ocr-pages/{doc_id}/page-NNN.md (멱등·재개 가능)
  3) 진행 로그

사용 (리포 루트에서):
  .venv/bin/python -m scripts.rag_v3.ocr_pages --dry-run     # 대상·페이지·비용 추정
  .venv/bin/python -m scripts.rag_v3.ocr_pages --run [--workers 6] [--limit N]
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT))

from scripts.ocr_scan_docs_to_chunks import _ocr_page, _render_page_png  # noqa: E402

CACHE_DIR = Path("data/rag-work")
WORK_DIR = Path("data/rag-work")
EXTRACTED_DIR = WORK_DIR / "extracted"
OCR_DIR = WORK_DIR / "ocr-pages"

MODEL = "gpt-5.4-mini"
DPI = 150
SCAN_CHARS_PER_PAGE = 50  # 이 미만이면 스캔본(Tier B) 판정
EMPTY_PAGE_MARKER = "[빈 페이지]"


def tier_b_docs() -> list[dict]:
    """extract.py 산출물에서 스캔본 문서 목록(제목·페이지수 포함)을 만든다."""
    targets = []
    for f in sorted(EXTRACTED_DIR.glob("*.json")):
        d = json.loads(f.read_text(encoding="utf-8"))
        chars = sum(len(b["text"]) for p in d["pages"] for b in p["blocks"])
        if d["n_pages"] > 0 and chars / d["n_pages"] < SCAN_CHARS_PER_PAGE:
            targets.append({
                "doc_id": d["doc_id"],
                "title": d["title"],
                "n_pages": d["n_pages"],
            })
    return targets


def pending_pages(doc: dict) -> list[int]:
    """캐시에 없는 페이지 번호(1-base) 목록."""
    doc_cache = OCR_DIR / doc["doc_id"]
    return [
        p for p in range(1, doc["n_pages"] + 1)
        if not (doc_cache / f"page-{p:03d}.md").exists()
    ]


def ocr_doc(doc: dict) -> tuple[str, int, int]:
    """한 문서의 미처리 페이지를 순차 OCR. (title, 처리페이지, 실패페이지) 반환."""
    from backend.openai_client import create_openai_client

    pdf_path = CACHE_DIR / f"{doc['doc_id']}.pdf"
    doc_cache = OCR_DIR / doc["doc_id"]
    doc_cache.mkdir(parents=True, exist_ok=True)
    todo = pending_pages(doc)
    if not todo:
        return doc["title"], 0, 0

    client = create_openai_client()
    done = failed = 0
    for page_no in todo:
        cache_file = doc_cache / f"page-{page_no:03d}.md"
        try:
            png = _render_page_png(pdf_path, page_no - 1, DPI)
            md = (_ocr_page(client, MODEL, png) or EMPTY_PAGE_MARKER).replace("\x00", "")
            cache_file.write_text(md, encoding="utf-8")
            done += 1
        except Exception as exc:
            # 페이지 실패는 기록만 하고 계속 — 재실행 시 그 페이지만 재시도된다.
            print(f"    {doc['title'][:30]} p.{page_no} 실패: {type(exc).__name__}", flush=True)
            failed += 1
    return doc["title"], done, failed


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--limit", type=int, default=0, help="문서 수 상한(테스트용)")
    ap.add_argument("--max-pages", type=int, default=0, help="문서당 페이지 상한(테스트용)")
    args = ap.parse_args()

    docs = tier_b_docs()
    if args.limit:
        docs = docs[: args.limit]
    if args.max_pages:
        for d in docs:
            d["n_pages"] = min(d["n_pages"], args.max_pages)

    total_pages = sum(d["n_pages"] for d in docs)
    remaining = sum(len(pending_pages(d)) for d in docs)
    print(f"대상 {len(docs)}권 / 총 {total_pages:,}p / 미처리 {remaining:,}p / 모델 {MODEL} dpi{DPI}", flush=True)
    if not args.run:
        print("dry-run 종료 (--run 으로 실행)", flush=True)
        return 0

    t0 = time.time()
    done_pages = failed_pages = 0
    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = {ex.submit(ocr_doc, d): d for d in docs}
        for i, fut in enumerate(as_completed(futs), 1):
            title, done, failed = fut.result()
            done_pages += done
            failed_pages += failed
            print(f"[{i}/{len(docs)}] {title[:40]}: +{done}p (실패 {failed}) | 누적 {done_pages:,}p {time.time()-t0:.0f}s", flush=True)
    print(f"완료: {done_pages:,}p 처리, {failed_pages}p 실패, {time.time()-t0:.0f}s", flush=True)
    return 0 if failed_pages == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
