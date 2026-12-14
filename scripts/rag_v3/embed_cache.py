"""RAG v3 4단계: 임베딩 디스크 캐시 — 테이블 생성 전에도 진행 가능하게 적재와 분리.

설계: docs/plans/2026-07-10-rag-v3-max-quality-rebuild.md §5-4

- 입력: chunks-v3/{doc}.jsonl + tags-v3/{doc}.jsonl (chunk_index 조인)
- toc/boilerplate 청크는 임베딩·적재 제외
- 임베딩 입력 = context_header + "\n" + content (v2 컨텍스추얼 방식 계승)
- text-embedding-3-large dimensions=2000, 64텍스트/호출, 지수 백오프
- 출력: embeds-v3/{doc}.npz (vectors float32 [N,2000]) + {doc}.meta.jsonl (행 순서 = 벡터 순서)
- 멱등: meta 행수 == npz 행수 == 대상 청크수면 스킵. 태그 미완 문서는 경고 후 스킵

사용 (리포 루트):
  .venv/bin/python -m scripts.rag_v3.embed_cache --run [--only <docid,..>]
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np
import tiktoken

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT))

# 임베딩 API 입력 한도(8192tok) 방어 — 초대형 표 청크는 입력만 자른다(DB 원문 불변).
_ENC = tiktoken.get_encoding("cl100k_base")
EMBED_TOKEN_CAP = 7500


def cap_tokens(text: str) -> str:
    toks = _ENC.encode(text)
    if len(toks) <= EMBED_TOKEN_CAP:
        return text
    return _ENC.decode(toks[:EMBED_TOKEN_CAP])

WORK_DIR = Path("data/rag-work")
CHUNKS_DIR = WORK_DIR / "chunks-v3"
TAGS_DIR = WORK_DIR / "tags-v3"
OUT_DIR = WORK_DIR / "embeds-v3"

MODEL = "text-embedding-3-large"
DIMS = 2000
BATCH = 64


def embed_batch(client, texts: list[str]) -> list[list[float]]:
    last = None
    for attempt in range(5):
        try:
            resp = client.embeddings.create(model=MODEL, input=texts, dimensions=DIMS)
            return [d.embedding for d in resp.data]
        except Exception as exc:
            last = exc
            time.sleep(2 ** attempt)
    raise last if last else RuntimeError("임베딩 실패")


def target_rows(doc_path: Path) -> list[dict] | None:
    """청크+태그 조인. 태그 미완이면 None."""
    chunks = [json.loads(l) for l in doc_path.read_text(encoding="utf-8").splitlines()]
    rows = [c for c in chunks if c["chunk_kind"] not in ("toc", "boilerplate")]
    tag_path = TAGS_DIR / doc_path.name
    tags: dict[int, dict] = {}
    if tag_path.exists():
        for l in tag_path.read_text(encoding="utf-8").splitlines():
            try:
                t = json.loads(l)
                tags[t["idx"]] = t
            except Exception:
                continue
    missing = [c["chunk_index"] for c in rows if c["chunk_index"] not in tags]
    if missing:
        print(f"  태그 대기: {doc_path.stem} ({len(missing)}청크 미태깅)", flush=True)
        return None
    for c in rows:
        t = tags[c["chunk_index"]]
        c["topic"] = t["topic"]
        c["crop"] = sorted(set((c.get("crop_seed") or []) + (t.get("crops") or [])))
        c["pests"] = t.get("pests") or []
        c["materials"] = t.get("materials") or []
        c["keywords"] = t.get("keywords") or []
    return rows


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", action="store_true")
    ap.add_argument("--only", help="쉼표구분 doc_id")
    args = ap.parse_args()

    files = sorted(CHUNKS_DIR.glob("*.jsonl"))
    if args.only:
        want = set(x.strip() for x in args.only.split(","))
        files = [f for f in files if f.stem in want]

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    if not args.run:
        total = sum(1 for f in files for _ in f.open())
        print(f"대상 {len(files)}권 / 총 {total:,}청크(제외 전) / {MODEL} d{DIMS}")
        return 0

    from backend.openai_client import create_openai_client
    client = create_openai_client()

    t0 = time.time()
    done_docs = skipped = waiting = 0
    total_vecs = 0
    for n, f in enumerate(files, 1):
        npz = OUT_DIR / f"{f.stem}.npz"
        meta = OUT_DIR / f"{f.stem}.meta.jsonl"
        rows = target_rows(f)
        if rows is None:
            waiting += 1
            continue
        if npz.exists() and meta.exists():
            try:
                have = np.load(npz)["vectors"].shape[0]
                if have == len(rows) == sum(1 for _ in meta.open()):
                    skipped += 1
                    continue
            except Exception:
                pass
        texts = [cap_tokens(f"{r['context_header']}\n{r['content']}") for r in rows]
        vecs: list[list[float]] = []
        for i in range(0, len(texts), BATCH):
            vecs.extend(embed_batch(client, texts[i : i + BATCH]))
        arr = np.asarray(vecs, dtype=np.float32)
        np.savez_compressed(npz.with_suffix(".tmp.npz"), vectors=arr)
        npz.with_suffix(".tmp.npz").rename(npz)
        with meta.open("w", encoding="utf-8") as fh:
            for r in rows:
                fh.write(json.dumps(r, ensure_ascii=False) + "\n")
        done_docs += 1
        total_vecs += len(rows)
        print(f"[{n}/{len(files)}] {rows[0]['source_title'][:40]}: {len(rows)}벡터 | 누적 {total_vecs:,} {time.time()-t0:.0f}s", flush=True)

    print(f"완료 {done_docs} / 스킵 {skipped} / 태그대기 {waiting} / 벡터 {total_vecs:,} / {time.time()-t0:.0f}s", flush=True)
    return 0 if waiting == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
