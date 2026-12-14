"""RAG v3 3단계: 청크 LLM 태깅 — topic 12분류·crop·pests·materials·keywords.

설계: docs/plans/2026-07-10-rag-v3-max-quality-rebuild.md §4, §5-3

- gpt-5.4-mini + Structured Outputs(json_schema)로 결정적 스키마 강제
- 4청크/호출 배치 (비용·속도 최적화), 문서 단위 병렬(ThreadPool)
- toc/boilerplate 청크는 스킵(적재 제외 대상이라 태깅 불필요)
- 재개: tags-v3/{doc_id}.jsonl 에 chunk_index 단위 append — 있는 인덱스는 건너뜀
- crop 시드(문서 레벨)를 프롬프트에 힌트로 제공, 청크에서 확장/정정

사용 (리포 루트):
  .venv/bin/python -m scripts.rag_v3.tag --run [--workers 6] [--only <docid,..>]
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

WORK_DIR = Path("data/rag-work")
CHUNKS_DIR = WORK_DIR / "chunks-v3"
TAGS_DIR = WORK_DIR / "tags-v3"

MODEL = "gpt-5.4-mini"
BATCH = 4
CONTENT_CAP = 1300  # 태깅 입력 본문 상한(자)

TOPICS = [
    "pest_disease", "weed", "soil", "nutrient", "compost", "material",
    "certification", "cultivation", "livestock", "environment", "economics", "general",
]

SYSTEM = f"""당신은 유기농업 문헌 메타데이터 태거입니다. 각 청크에 대해:
- topic: 다음 중 정확히 하나 — {", ".join(TOPICS)}
  (병해충 방제=pest_disease, 잡초=weed, 토양관리=soil, 양분·비료=nutrient,
   퇴비·유기물=compost, 유기농업자재=material, 인증·규정=certification,
   재배기술=cultivation, 축산·분뇨=livestock, 환경·기후=environment,
   경영·유통=economics, 그 외·개요=general)
- crops: 본문에 실제 등장하는 작물 표준명 (예: 고추, 배추, 벼, 배, 포도). 없으면 []
- pests: 병해충 표준명 (예: 진딧물, 탄저병, 토마토뿔나방, 흰가루병). 없으면 []
- materials: 유기농업자재·방제 자재명 (예: 님오일, 보르도액, 석회유황합제, 난황유). 없으면 []
- keywords: 검색 보강용 핵심 키워드 3~6개 (조사 없는 명사형, 본문 핵심 용어)
표기는 한국어 표준명으로 정규화하고, 본문에 없는 것을 지어내지 마세요."""

SCHEMA = {
    "type": "object",
    "properties": {
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "idx": {"type": "integer"},
                    "topic": {"type": "string", "enum": TOPICS},
                    "crops": {"type": "array", "items": {"type": "string"}},
                    "pests": {"type": "array", "items": {"type": "string"}},
                    "materials": {"type": "array", "items": {"type": "string"}},
                    "keywords": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["idx", "topic", "crops", "pests", "materials", "keywords"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["items"],
    "additionalProperties": False,
}


def tag_batch(client, doc_title: str, crop_seed: list, batch: list[dict]) -> list[dict]:
    lines = [f"문서: {doc_title}"]
    if crop_seed:
        lines.append(f"문서 주요 작물 힌트: {', '.join(crop_seed)}")
    for ch in batch:
        body = ch["content"][:CONTENT_CAP]
        lines.append(f"\n### 청크 {ch['chunk_index']} [{ch['context_header']}]\n{body}")
    last = None
    for attempt in range(4):
        try:
            resp = client.chat.completions.create(
                model=MODEL,
                messages=[
                    {"role": "system", "content": SYSTEM},
                    {"role": "user", "content": "\n".join(lines)},
                ],
                response_format={
                    "type": "json_schema",
                    "json_schema": {"name": "chunk_tags", "schema": SCHEMA, "strict": True},
                },
            )
            data = json.loads(resp.choices[0].message.content)
            got = {it["idx"]: it for it in data.get("items", [])}
            out = []
            for ch in batch:
                it = got.get(ch["chunk_index"]) or {
                    "idx": ch["chunk_index"], "topic": "general",
                    "crops": [], "pests": [], "materials": [], "keywords": [],
                }
                it["idx"] = ch["chunk_index"]
                out.append(it)
            return out
        except Exception as exc:
            last = exc
            time.sleep(2 ** attempt)
    raise last if last else RuntimeError("태깅 실패")


def tag_doc(path: Path) -> tuple[str, int, int]:
    from backend.openai_client import create_openai_client

    chunks = [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines()]
    if not chunks:
        return path.stem, 0, 0
    title = chunks[0]["source_title"]
    crop_seed = chunks[0].get("crop_seed") or []
    targets = [c for c in chunks if c["chunk_kind"] not in ("toc", "boilerplate")]

    TAGS_DIR.mkdir(parents=True, exist_ok=True)
    out = TAGS_DIR / f"{path.stem}.jsonl"
    done_idx = set()
    if out.exists():
        for l in out.read_text(encoding="utf-8").splitlines():
            try:
                done_idx.add(json.loads(l)["idx"])
            except Exception:
                continue
    todo = [c for c in targets if c["chunk_index"] not in done_idx]
    if not todo:
        return title, 0, 0

    client = create_openai_client()
    added = failed = 0
    with out.open("a", encoding="utf-8") as fh:
        for i in range(0, len(todo), BATCH):
            batch = todo[i : i + BATCH]
            try:
                for item in tag_batch(client, title, crop_seed, batch):
                    fh.write(json.dumps(item, ensure_ascii=False) + "\n")
                    added += 1
                fh.flush()
            except Exception as exc:
                print(f"    {title[:30]} 배치 {i//BATCH} 실패: {type(exc).__name__}", flush=True)
                failed += len(batch)
    return title, added, failed


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", action="store_true")
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--only", help="쉼표구분 doc_id")
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()

    files = sorted(CHUNKS_DIR.glob("*.jsonl"))
    if args.only:
        want = set(x.strip() for x in args.only.split(","))
        files = [f for f in files if f.stem in want]
    if args.limit:
        files = files[: args.limit]

    total = sum(1 for f in files for _ in f.open())
    print(f"대상 {len(files)}권 / 총 {total:,}청크 / 모델 {MODEL} · {BATCH}청크/호출", flush=True)
    if not args.run:
        print("dry-run 종료 (--run 으로 실행)")
        return 0

    t0 = time.time()
    tagged = failed = 0
    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = {ex.submit(tag_doc, f): f for f in files}
        for i, fut in enumerate(as_completed(futs), 1):
            title, added, fail = fut.result()
            tagged += added
            failed += fail
            print(f"[{i}/{len(files)}] {title[:40]}: +{added} (실패 {fail}) | 누적 {tagged:,} {time.time()-t0:.0f}s", flush=True)
    print(f"완료: {tagged:,}청크 태깅, {failed} 실패, {time.time()-t0:.0f}s", flush=True)
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
