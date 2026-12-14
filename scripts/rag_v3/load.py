"""RAG v3 5단계: 임베딩 캐시 → chunks_recursive_v3 적재.

설계: docs/plans/2026-07-10-rag-v3-max-quality-rebuild.md §5-5

- 입력: embeds-v3/{doc}.npz(vectors) + {doc}.meta.jsonl(행 순서 동일, 태그 조인 완료본)
- upsert 배치 5행, on_conflict=(document_id,chunk_index) — HNSW statement timeout
  교훈(2026-07-05)에 따라 소배치, 멱등.
- 재개: 문서별 기존 행수 == 대상 행수면 스킵 (per-doc count)
- toc/boilerplate는 embed_cache 단계에서 이미 제외됨.
- DB 쓰기는 psycopg 직결(backend/db/pool). DATABASE_URL 이 backend/.env 에 있어야 한다.

사용 (리포 루트):
  .venv/bin/python -m scripts.rag_v3.load --run [--only <docid,..>]
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT))

WORK_DIR = Path("data/rag-work")
EMBEDS_DIR = WORK_DIR / "embeds-v3"

TABLE = "chunks_recursive_v3"
BATCH = 5

FIELDS = (
    "document_id", "chunk_index", "content", "context_header", "section_path",
    "topic", "crop", "trust_level", "source_url", "source_title",
    "page_start", "page_end", "token_count", "doc_year", "doc_organization",
    "chunk_kind", "pests", "materials", "keywords",
)


_UPSERT_SQL = (
    f"INSERT INTO {TABLE} ({', '.join(FIELDS)}, embedding) "
    f"VALUES (%s::uuid, {', '.join(['%s'] * (len(FIELDS) - 1))}, %s::vector) "
    "ON CONFLICT (document_id, chunk_index) DO UPDATE SET "
    + ", ".join(f"{f} = EXCLUDED.{f}" for f in (*FIELDS[2:], "embedding"))
)


def existing_count(db, document_id: str) -> int:
    rows = db.execute(
        f"SELECT count(*) AS cnt FROM {TABLE} WHERE document_id = %s::uuid",
        (document_id,),
    )
    return rows[0]["cnt"] if rows else 0


def load_doc(db, meta_path: Path) -> tuple[str, int, int]:
    rows = [json.loads(l) for l in meta_path.read_text(encoding="utf-8").splitlines()]
    if not rows:
        return meta_path.stem, 0, 0
    title = rows[0]["source_title"]
    document_id = rows[0]["document_id"]

    have = existing_count(db, document_id)
    if have >= len(rows):
        return title, 0, 0

    doc_stem = meta_path.name.replace(".meta.jsonl", "")
    vecs = np.load(EMBEDS_DIR / f"{doc_stem}.npz")["vectors"]
    assert len(vecs) == len(rows), f"{doc_stem}: 벡터 {len(vecs)} != 메타 {len(rows)}"

    done = failed = 0
    for i in range(0, len(rows), BATCH):
        batch = []
        for r, v in zip(rows[i : i + BATCH], vecs[i : i + BATCH]):
            payload = {k: r.get(k) for k in FIELDS}
            payload["content"] = (payload["content"] or "").replace("\x00", "")
            payload["context_header"] = (payload["context_header"] or "").replace("\x00", "")
            params = [payload[k] for k in FIELDS]
            params.append(db.to_vector_literal(float(x) for x in v))
            batch.append(params)
        last = None
        for attempt in range(4):
            try:
                db.executemany(_UPSERT_SQL, batch)
                done += len(batch)
                last = None
                break
            except Exception as exc:
                last = exc
                time.sleep(2 ** attempt)
        if last is not None:
            print(f"    {title[:30]} 배치 {i//BATCH} 실패: {type(last).__name__}: {str(last)[:120]}", flush=True)
            failed += len(batch)
    return title, done, failed


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", action="store_true")
    ap.add_argument("--only", help="쉼표구분 doc_id")
    args = ap.parse_args()

    metas = sorted(EMBEDS_DIR.glob("*.meta.jsonl"))
    if args.only:
        want = set(x.strip() for x in args.only.split(","))
        metas = [m for m in metas if m.stem.replace(".meta", "") in want]

    total = sum(1 for m in metas for _ in m.open())
    print(f"대상 {len(metas)}권 / {total:,}행 / 배치 {BATCH}", flush=True)
    if not args.run:
        return 0

    from backend.db import pool as db

    t0 = time.time()
    loaded = failed = skipped = 0
    for n, m in enumerate(metas, 1):
        title, done, fail = load_doc(db, m)
        loaded += done
        failed += fail
        if done == 0 and fail == 0:
            skipped += 1
            continue
        print(f"[{n}/{len(metas)}] {title[:40]}: +{done} (실패 {fail}) | 누적 {loaded:,} {time.time()-t0:.0f}s", flush=True)
    print(f"완료: 적재 {loaded:,} / 스킵문서 {skipped} / 실패 {failed} / {time.time()-t0:.0f}s", flush=True)
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
