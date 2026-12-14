"""평가셋의 질문마다 운영 경로로 답변을 만들어 answers JSON에 쌓는다(재개 가능).

    python -m tests.eval.rag_quality.run_pipeline --dataset eval_set_v1.json --out answers.json [--ids a,b] [--limit N]
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

from tests.eval.rag_quality.pipeline import answer_question, run_conversation


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--ids", default="", help="쉼표로 구분한 항목 id만 실행")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--rerun", action="store_true", help="이미 있는 결과도 다시 만든다")
    args = parser.parse_args()

    if args.rerun and any((args.out.parent / name).exists() for name in ("deepeval_scores.json", "ragas_scores.json")):
        parser.error("이미 채점한 RUN은 --rerun할 수 없습니다. 새 RUN으로 실행하세요")
    items = json.loads(args.dataset.read_text(encoding="utf-8"))
    wanted = {s.strip() for s in args.ids.split(",") if s.strip()}
    if wanted:
        items = [it for it in items if it["id"] in wanted]
    if args.limit:
        items = items[: args.limit]

    done: dict[str, dict] = {}
    if args.out.exists() and not args.rerun:
        for row in json.loads(args.out.read_text(encoding="utf-8")):
            done[row["id"]] = row

    for n, item in enumerate(items, 1):
        if item["id"] in done and done[item["id"]].get("result"):
            print(f"[{n}/{len(items)}] skip (done): {item['id']}", flush=True)
            continue
        started = time.time()
        try:
            if item.get("turns"):
                result = run_conversation(item["turns"], model_tier=item.get("model_tier", "standard"))
            else:
                result = answer_question(item["query"], model_tier=item.get("model_tier", "standard"))
            row = {**item, "result": result}
        except Exception as exc:
            row = {**item, "result": None, "error": f"{type(exc).__name__}: {exc}"}
        done[item["id"]] = row
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(list(done.values()), ensure_ascii=False, indent=1), encoding="utf-8")
        status = "ERROR" if row.get("error") else f"ctx={len(row['result']['contexts'])} cite={len(row['result']['citation_validation']['valid_citations'])}"
        print(f"[{n}/{len(items)}] {item['id']} {status} {time.time() - started:.1f}s", flush=True)

    print(f"answers: {len(done)} -> {args.out}")


if __name__ == "__main__":
    main()
