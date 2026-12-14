"""평가셋 빌더 — 시드 질문에 참고 정답·핵심 사실을 붙이고, 문헌 조각에서 합성 질문을 만든다.

두 종류의 항목을 만든다.
  question-first: dataset/seed_questions.json 의 질문마다 운영 검색 경로로 근거 10개를 찾고,
                  심사 모델이 그 근거만으로 참고 정답(reference_answer)·핵심 사실(key_facts)을 쓴다.
                  (검색 회귀 감지용 — 지금 찾은 근거가 기준이다)
  chunk-first:    DB에서 무작위 조각을 뽑아, 심사 모델이 그 조각이 답이 되는 농가 질문을 만든다.
                  정답 조각이 정해져 있어 검색 재현율(context recall)을 독립적으로 잰다.

사용(사이드카):
    python -m tests.eval.rag_quality.build_dataset --seeds .../seed_questions.json \
        --out .../eval_set_v1.json --synthetic 16 --seed 20261109
"""

from __future__ import annotations

import argparse
import json
import random
from pathlib import Path

import psycopg
from pydantic import BaseModel, Field

from backend.config import settings
from tests.eval.rag_quality.judges import judge_model_name, structured_completion
from tests.eval.rag_quality.pipeline import _chunk_context_text, _rag_pipeline

REFERENCE_SYSTEM = """너는 유기농업 상담 자료 검수자다. 농가 질문과 문헌 조각 묶음을 받는다.
오직 주어진 조각만 근거로 '참고 정답'을 쓴다. 조각에 없는 내용은 절대 쓰지 않는다.
- reference_answer: 농가가 바로 쓸 수 있는 한국어 답변(존댓말, 6~12문장). 수치·단위·자재명·시기는 원문 그대로.
- key_facts: 좋은 답변이라면 반드시 담아야 할 핵심 사실 3~6개. 각 1문장, 조각의 근거가 있는 것만.
- used_chunk_indexes: reference_answer 에 실제로 쓴 조각 번호.
- sufficient: 조각만으로 질문의 핵심에 답할 수 있으면 true, 주제만 비슷하고 답이 안 되면 false.
- notes: 검수 메모(조각이 부족한 부분, 주의점)."""

CHUNK_QUESTION_SYSTEM = """너는 유기농업 상담 데이터 제작자다. 문헌 조각 하나를 받는다.
그 조각이 '정답 근거'가 되는, 농민이 실제로 물을 법한 질문을 만든다.
- question: 구어체 한 문장. 문서 제목·쪽·'이 자료'를 언급하지 말고, 작물·병해충·자재·상황이 드러나게.
- key_facts: 그 조각에서 답변에 꼭 들어가야 할 핵심 사실 2~5개(각 1문장, 수치는 원문 그대로).
- reference_answer: 조각만으로 쓴 한국어 참고 답변(존댓말, 4~8문장).
- usable: 목차·판권·표 머리만 있는 조각, 문맥 없이는 뜻을 알 수 없는 조각이면 false."""


class ReferenceSpec(BaseModel):
    sufficient: bool
    reference_answer: str
    key_facts: list[str] = Field(default_factory=list)
    used_chunk_indexes: list[int] = Field(default_factory=list)
    notes: str = ""


class ChunkQuestionSpec(BaseModel):
    usable: bool
    question: str
    key_facts: list[str] = Field(default_factory=list)
    reference_answer: str
    notes: str = ""


def _seed_query_for_retrieval(seed: dict) -> str:
    turns = seed.get("turns")
    if turns:
        return " ".join(turns)
    return seed["query"]


def enrich_seed(seed: dict) -> dict:
    item = dict(seed)
    item.setdefault("model_tier", "standard")
    if item.get("expect_abstention") or item.get("no_reference"):
        return item
    chunks, info = _rag_pipeline(_seed_query_for_retrieval(seed), None)
    if not chunks:
        item["reference_build"] = {"sufficient": False, "notes": "근거 0개"}
        return item
    contexts = [_chunk_context_text(i, c) for i, c in enumerate(chunks, 1)]
    user = f"질문: {item['query']}\n\n" + ("이전 대화: " + " / ".join(seed["turns"][:-1]) + "\n\n" if seed.get("turns") else "") \
        + "문헌 조각:\n\n" + "\n\n".join(contexts)
    spec = structured_completion(ReferenceSpec, REFERENCE_SYSTEM, user)
    item["reference_answer"] = spec.reference_answer if spec.sufficient else ""
    item["key_facts"] = spec.key_facts if spec.sufficient else []
    used = [i for i in spec.used_chunk_indexes if 1 <= i <= len(chunks)]
    item["reference_contexts"] = [contexts[i - 1] for i in used]
    item["reference_chunk_ids"] = [chunks[i - 1].get("id") for i in used]
    item["reference_build"] = {
        "sufficient": spec.sufficient, "notes": spec.notes, "judge": judge_model_name(),
        "candidates": info.get("candidates"),
    }
    return item


def sample_chunks(n: int, seed: int) -> list[dict]:
    """본문 조각을 문서별로 겹치지 않게 뽑는다(표·목차·짧은 조각 제외)."""
    sql = """
        select id, document_id, source_title, page_start, context_header, content
        from chunks_recursive_v3
        where chunk_kind = 'body'
          and page_start is not null
          and length(content) between 500 and 1600
          and content !~ '(목\\s*차|발간사|판권|CONTENTS)'
        order by md5(id::text || %s)
        limit %s
    """
    with psycopg.connect(settings.database_url) as conn:
        rows = conn.execute(sql, (str(seed), n * 4)).fetchall()
    picked: list[dict] = []
    seen_docs: set = set()
    for row in rows:
        if row[1] in seen_docs:
            continue
        seen_docs.add(row[1])
        picked.append({
            "id": str(row[0]), "document_id": str(row[1]), "source_title": row[2],
            "page_start": row[3], "context_header": row[4] or "", "content": row[5],
        })
        if len(picked) >= n:
            break
    return picked


def synthesize_from_chunk(chunk: dict, order: int) -> dict | None:
    context = _chunk_context_text(1, chunk)
    spec = structured_completion(ChunkQuestionSpec, CHUNK_QUESTION_SYSTEM, f"문헌 조각:\n\n{context}")
    if not spec.usable or not spec.question.strip():
        return None
    return {
        "id": f"synth-{order:02d}",
        "category": "chunk_first",
        "query": spec.question.strip(),
        "model_tier": "standard",
        "key_facts": spec.key_facts,
        "reference_answer": spec.reference_answer,
        "reference_contexts": [context],
        "reference_chunk_ids": [chunk["id"]],
        "reference_document_ids": [chunk["document_id"]],
        "source_title": chunk["source_title"],
        "page_start": chunk["page_start"],
        "reference_build": {"judge": judge_model_name(), "notes": spec.notes},
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--seeds", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--synthetic", type=int, default=16, help="조각 기반 합성 질문 수")
    parser.add_argument("--seed", type=int, default=20261109)
    parser.add_argument("--skip-seeds", action="store_true")
    args = parser.parse_args()

    if (args.out.parent / "answers.json").exists():
        parser.error("답변이 있는 RUN의 기준 평가셋은 재생성할 수 없습니다. 새 RUN을 사용하세요")
    random.seed(args.seed)
    items: list[dict] = []
    if not args.skip_seeds:
        seeds = json.loads(args.seeds.read_text(encoding="utf-8"))
        for seed in seeds:
            print(f"seed: {seed['id']}", flush=True)
            items.append(enrich_seed(seed))
    if args.synthetic > 0:
        chunks = sample_chunks(args.synthetic * 2, args.seed)
        order = 1
        for chunk in chunks:
            if order > args.synthetic:
                break
            try:
                item = synthesize_from_chunk(chunk, order)
            except Exception as exc:  # 한 조각 실패가 전체를 막지 않게
                print(f"synth skip ({type(exc).__name__}): {chunk['source_title']}", flush=True)
                continue
            if item is None:
                continue
            print(f"synth {order:02d}: {item['query'][:50]}  <- {chunk['source_title']} p.{chunk['page_start']}", flush=True)
            items.append(item)
            order += 1
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")
    if args.synthetic > 0 and sum(it.get("category") == "chunk_first" for it in items) < args.synthetic:
        raise RuntimeError("합성 질문 수 부족 — 부분 평가셋을 완성본으로 사용하지 마세요")
    print(f"wrote {len(items)} items -> {args.out}")


if __name__ == "__main__":
    main()
