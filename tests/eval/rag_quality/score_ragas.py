"""RAGAS 채점 — faithfulness · context precision(with reference) · context recall · factual correctness.

DeepEval과 같은 answers JSON을 읽어 같은 항목 id로 점수를 남긴다(두 프레임워크 교차 확인용).

    python -m tests.eval.rag_quality.score_ragas --answers answers.json --out ragas_scores.json
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

from ragas import evaluate
from ragas.dataset_schema import EvaluationDataset, SingleTurnSample
from ragas.metrics import ContextRecall, Faithfulness, FactualCorrectness, LLMContextPrecisionWithReference
from ragas.run_config import RunConfig

from tests.eval.rag_quality.judges import judge_model_name, make_ragas_judge


def _reference(item: dict) -> str | None:
    ref = (item.get("reference_answer") or "").strip()
    return ref or None


def _samples(rows: list[dict], need_reference: bool) -> tuple[list[SingleTurnSample], list[str]]:
    samples: list[SingleTurnSample] = []
    ids: list[str] = []
    for row in rows:
        result = row.get("result") or {}
        contexts = result.get("contexts") or []
        if not contexts:
            continue
        reference = _reference(row)
        if need_reference and not reference:
            continue
        samples.append(SingleTurnSample(
            user_input=row["query"],
            response=result["answer"],
            retrieved_contexts=contexts,
            reference=reference if need_reference else None,
        ))
        ids.append(row["id"])
    return samples, ids


def _scores_from_result(result, ids: list[str], metric_names: list[str]) -> dict[str, dict]:
    out: dict[str, dict] = {}
    per_sample = getattr(result, "scores", None)
    if per_sample is None:
        frame = result.to_pandas()
        per_sample = frame.to_dict(orient="records")
    for item_id, scores in zip(ids, per_sample):
        out[item_id] = {}
        for name in metric_names:
            matching = [key for key in scores if key == name or key.startswith(name + "(")] if isinstance(scores, dict) else []
            value = scores[matching[0]] if matching else None
            try:
                score = float(value)
            except (TypeError, ValueError):
                score = float("nan")
            valid = math.isfinite(score) and 0.0 <= score <= 1.0
            out[item_id][name] = {
                "score": round(score, 4) if valid else None,
                "success": score >= 0.7 if valid else False,
                "reason": None,
                "error": None if valid else f"missing/non-finite metric result; keys={list(scores) if isinstance(scores, dict) else []}",
            }
    return out


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--answers", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--max-workers", type=int, default=4)
    args = parser.parse_args()

    rows = [r for r in json.loads(args.answers.read_text(encoding="utf-8")) if r.get("result")]
    llm = make_ragas_judge()
    run_config = RunConfig(timeout=300, max_retries=3, max_workers=args.max_workers)
    existing = json.loads(args.out.read_text(encoding="utf-8")) if args.out.exists() else {}
    if existing and existing.get("judge") != judge_model_name():
        raise ValueError("심사 모델이 바뀌었습니다. 새 RUN을 사용하세요")
    scores: dict[str, dict] = {r["id"]: existing.get("scores", {}).get(r["id"], {}) for r in rows}

    metric_specs = [
        ("faithfulness", False, Faithfulness(llm=llm)),
        ("llm_context_precision_with_reference", True, LLMContextPrecisionWithReference(llm=llm)),
        ("context_recall", True, ContextRecall(llm=llm)),
        ("factual_correctness", True, FactualCorrectness(llm=llm)),
    ]
    for name, needs_reference, metric in metric_specs:
        pending = [row for row in rows if scores[row["id"]].get(name, {}).get("score") is None or scores[row["id"]].get(name, {}).get("error")]
        samples, ids = _samples(pending, need_reference=needs_reference)
        if not samples:
            continue
        print(f"ragas {name}: {len(samples)} samples", flush=True)
        result = evaluate(
            EvaluationDataset(samples=samples), metrics=[metric], llm=llm,
            run_config=run_config, raise_exceptions=False, show_progress=False,
        )
        for item_id, metric_scores in _scores_from_result(result, ids, [name]).items():
            scores[item_id].update(metric_scores)
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps({"judge": judge_model_name(), "threshold": 0.7, "scores": scores}, ensure_ascii=False, indent=1), encoding="utf-8")

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps({"judge": judge_model_name(), "threshold": 0.7, "scores": scores}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"ragas scores -> {args.out}")


if __name__ == "__main__":
    main()
