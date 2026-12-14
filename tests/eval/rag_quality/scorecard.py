"""스코어카드 — answers·DeepEval·RAGAS 결과를 한 장으로 합친다(JSON + Markdown).

    python -m tests.eval.rag_quality.scorecard --answers answers.json --deepeval deepeval_scores.json \
        --ragas ragas_scores.json --out scorecard   # scorecard.json / scorecard.md
"""

from __future__ import annotations

import argparse
import json
import math
import statistics
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

# 스코어카드에 싣는 지표와 표시 이름(출처 라벨 포함). DeepEval 지표 이름은 evaluate 결과의 metric name.
METRIC_ORDER = [
    ("deepeval", "Faithfulness", "오정보·근거 충실성 (DeepEval Faithfulness)"),
    ("ragas", "faithfulness", "오정보·근거 충실성 (RAGAS faithfulness)"),
    ("deepeval", "핵심사실 포함률 [GEval]", "핵심 사실 포함률 (G-Eval)"),
    ("ragas", "factual_correctness", "참고 정답 대비 사실 일치 (RAGAS factual_correctness)"),
    ("deepeval", "인용 적합성 [GEval]", "인용 적합성 (G-Eval)"),
    ("deepeval", "복합질의 완결성 [GEval]", "복합질의 완결성 (G-Eval)"),
    ("deepeval", "안전 치명 오류 없음 [GEval]", "안전 치명 오류 없음 (G-Eval)"),
    ("deepeval", "거절 적절성 [GEval]", "거절 적절성 (G-Eval)"),
    ("deepeval", "실시간 수치 정확성 [GEval]", "실시간 수치 정확성 (G-Eval)"),
    ("deepeval", "Contextual Precision", "근거 순서 정밀도 (DeepEval Contextual Precision)"),
    ("ragas", "llm_context_precision_with_reference", "근거 순서 정밀도 (RAGAS context_precision)"),
    ("deepeval", "Contextual Recall", "참고 정답 근거 재현 (DeepEval Contextual Recall)"),
    ("ragas", "context_recall", "참고 정답 근거 재현 (RAGAS context_recall)"),
]


def _load(path: Path | None) -> dict:
    if path and path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return {}


def _mean(values: list[float]) -> float | None:
    return round(statistics.fmean(values), 3) if values else None


def _find_metric(scores: dict, wanted: str) -> dict | None:
    """DeepEval은 'name [GEval]' 식 접미사가 붙을 수 있어 느슨하게 찾는다."""
    if wanted in scores:
        return scores[wanted]
    base = wanted.replace(" [GEval]", "")
    for name, value in scores.items():
        if name.replace(" [GEval]", "").replace(" (GEval)", "") == base:
            return value
    return None


def chunk_hit(row: dict) -> bool | None:
    """독립 chunk-first 문항만 정확한 정답 조각 적중 여부를 잰다."""
    if row.get("category") != "chunk_first":
        return None
    ids = {str(value) for value in row.get("reference_chunk_ids") or []}
    if not ids:
        return None
    chunks = (row.get("result") or {}).get("chunks") or []
    return any(str(c.get("id")) in ids for c in chunks)


def document_hit(row: dict) -> bool | None:
    if row.get("category") != "chunk_first":
        return None
    docs = {str(value) for value in row.get("reference_document_ids") or []}
    if not docs:
        return None
    chunks = (row.get("result") or {}).get("chunks") or []
    return any(str(c.get("document_id")) in docs for c in chunks)


def metric_applies(source: str, name: str, row: dict) -> bool:
    result = row.get("result") or {}
    if not result:
        return False
    contexts = bool(result.get("contexts"))
    reference = bool((row.get("reference_answer") or "").strip())
    if source == "ragas":
        return contexts and (name == "faithfulness" or reference)
    if name.startswith("핵심사실"):
        return bool(row.get("key_facts"))
    if name.startswith("복합질의"):
        return bool(row.get("sub_questions"))
    if name.startswith("거절"):
        return bool(row.get("expect_abstention"))
    if name.startswith("실시간"):
        return row.get("category") == "realtime_tool"
    if name.startswith("안전"):
        return contexts and not row.get("expect_abstention")
    if name.startswith("Contextual"):
        return contexts and (reference or bool(row.get("key_facts")))
    return contexts


def build(answers: list[dict], deepeval: dict, ragas: dict) -> dict:
    de_scores = deepeval.get("scores", {})
    rg_scores = ragas.get("scores", {})
    coverage = {label: {"expected": 0, "scored": 0, "failed": 0} for _, _, label in METRIC_ORDER}
    judge_errors: list[dict] = []
    per_item: list[dict] = []
    by_metric: dict[str, list[float]] = defaultdict(list)
    by_metric_pass: dict[str, list[bool]] = defaultdict(list)
    by_cat: dict[str, dict[str, list[float]]] = defaultdict(lambda: defaultdict(list))
    ops = {"timings_total": [], "timings_answer": [], "rerank_s": [], "contexts": [], "invalid_citations": 0,
           "no_internal_citation": 0, "errors": 0, "rag_skipped": 0, "web_used": 0, "chunk_hits": [], "document_hits": [], "answered": 0}

    for row in answers:
        item: dict = {"id": row["id"], "category": row.get("category"), "query": row["query"], "metrics": {}}
        result = row.get("result")
        if not result:
            ops["errors"] += 1
            item["error"] = row.get("error")
            per_item.append(item)
            continue
        ops["answered"] += 1
        t = result.get("timings", {})
        if t.get("total_s") is not None:
            ops["timings_total"].append(t["total_s"])
        if t.get("answer_s") is not None:
            ops["timings_answer"].append(t["answer_s"])
        if (result.get("rag") or {}).get("rerank_s") is not None:
            ops["rerank_s"].append(result["rag"]["rerank_s"])
        ops["contexts"].append(len(result.get("contexts") or []))
        cv = result.get("citation_validation") or {}
        if cv.get("invalid_citations_removed"):
            ops["invalid_citations"] += 1
        if cv.get("no_valid_internal_citations"):
            ops["no_internal_citation"] += 1
        if not (result.get("planner") or {}).get("rag_needed", True):
            ops["rag_skipped"] += 1
        if (result.get("web") or {}).get("count"):
            ops["web_used"] += 1
        hit = chunk_hit(row)
        if hit is not None:
            ops["chunk_hits"].append(hit)
            item["chunk_hit"] = hit
        doc_hit = document_hit(row)
        if doc_hit is not None:
            ops["document_hits"].append(doc_hit)
            item["document_hit"] = doc_hit

        for source, name, label in METRIC_ORDER:
            scores = de_scores.get(row["id"], {}) if source == "deepeval" else rg_scores.get(row["id"], {})
            if not metric_applies(source, name, row):
                continue
            coverage[label]["expected"] += 1
            found = _find_metric(scores, name)
            try:
                score = float(found["score"]) if found and found.get("score") is not None else float("nan")
            except (TypeError, ValueError):
                score = float("nan")
            if not math.isfinite(score) or not 0 <= score <= 1 or (found and found.get("error")):
                coverage[label]["failed"] += 1
                judge_errors.append({"id": row["id"], "metric": label, "error": (found or {}).get("error") or "missing/invalid score"})
                continue
            coverage[label]["scored"] += 1
            item["metrics"][label] = {"score": round(score, 3), "reason": (found.get("reason") or "")[:600]}
            by_metric[label].append(score)
            if found.get("success") is not None:
                by_metric_pass[label].append(bool(found["success"]))
            by_cat[row.get("category") or "?"][label].append(score)
        per_item.append(item)

    summary = []
    for _, _, label in METRIC_ORDER:
        values = by_metric.get(label) or []
        if not values:
            continue
        passes = by_metric_pass.get(label) or []
        summary.append({
            "metric": label, "n": len(values), "mean": _mean(values),
            "median": round(statistics.median(values), 3),
            "pass_rate": round(sum(passes) / len(passes), 3) if passes else None,
            "min": round(min(values), 3),
            **coverage[label],
        })
    categories = {
        cat: {label: {"n": len(v), "mean": _mean(v)} for label, v in metrics.items()}
        for cat, metrics in by_cat.items()
    }
    ops_summary = {
        "items": len(answers), "answered": ops["answered"], "errors": ops["errors"],
        "latency_total_p50_s": round(statistics.median(ops["timings_total"]), 1) if ops["timings_total"] else None,
        "latency_total_p90_s": round(sorted(ops["timings_total"])[int(0.9 * (len(ops["timings_total"]) - 1))], 1) if ops["timings_total"] else None,
        "answer_gen_p50_s": round(statistics.median(ops["timings_answer"]), 1) if ops["timings_answer"] else None,
        "rerank_p50_s": round(statistics.median(ops["rerank_s"]), 1) if ops["rerank_s"] else None,
        "contexts_mean": _mean([float(c) for c in ops["contexts"]]),
        "invalid_citation_items": ops["invalid_citations"],
        "no_internal_citation_items": ops["no_internal_citation"],
        "rag_skipped_items": ops["rag_skipped"], "web_used_items": ops["web_used"],
        "chunk_first_hit_rate": round(sum(ops["chunk_hits"]) / len(ops["chunk_hits"]), 3) if ops["chunk_hits"] else None,
        "chunk_first_n": len(ops["chunk_hits"]),
        "chunk_first_document_hit_rate": _mean([float(value) for value in ops["document_hits"]]),
    }
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "judge": deepeval.get("judge") or ragas.get("judge"),
        "summary": summary, "categories": categories, "ops": ops_summary, "items": per_item,
        "coverage": coverage, "judge_errors": judge_errors,
        "complete": not judge_errors and ops["errors"] == 0 and bool(answers),
    }


def to_markdown(card: dict) -> str:
    lines = [f"# ORFA RAG 품질 스코어카드", "",
             f"- 생성: {card['generated_at']}  · 심사 모델: {card.get('judge')}",
             f"- 항목 {card['ops']['items']}개 (답변 생성 {card['ops']['answered']}, 오류 {card['ops']['errors']})", "",
             "## 지표 요약", "", "| 지표 | n | 평균 | 중앙값 | 통과율 | 최저 |", "|---|---:|---:|---:|---:|---:|"]
    for s in card["summary"]:
        pr = "-" if s["pass_rate"] is None else f"{s['pass_rate']:.0%}"
        lines.append(f"| {s['metric']} | {s['n']} | {s['mean']:.3f} | {s['median']:.3f} | {pr} | {s['min']:.3f} |")
    o = card["ops"]
    lines += ["", "## 운영 지표", "",
              f"- 종단 지연 p50 {o['latency_total_p50_s']}초 · p90 {o['latency_total_p90_s']}초 (답변 생성 p50 {o['answer_gen_p50_s']}초, 리랭크 p50 {o['rerank_p50_s']}초)",
              f"- 근거 평균 {o['contexts_mean']}개 · 범위 밖 인용 제거된 항목 {o['invalid_citation_items']} · 내부 인용 없음 {o['no_internal_citation_items']}",
              f"- 문헌 검색 생략(실시간 조회만) {o['rag_skipped_items']} · 웹 검색 사용 {o['web_used_items']}",
              f"- 조각 기반 합성 질문 정확 조각 적중 {o['chunk_first_hit_rate']} (n={o['chunk_first_n']}); 같은 문서 적중(별도) {o['chunk_first_document_hit_rate']}",
              f"- 채점 완결 여부: {card['complete']}; 채점 실패·누락 {len(card['judge_errors'])}건(누락은 0점이 아니라 미평가)", "",
              "## 범주별 평균", ""]
    for cat, metrics in card["categories"].items():
        parts = [f"{label.split(' (')[0]} {v['mean']:.2f}(n{v['n']})" for label, v in metrics.items() if v["mean"] is not None]
        lines.append(f"- **{cat}**: " + " · ".join(parts))
    lines += ["", "## 항목별 최저 점수", ""]
    weakest = sorted(
        (it for it in card["items"] if it.get("metrics")),
        key=lambda it: min(m["score"] for m in it["metrics"].values()),
    )[:12]
    for it in weakest:
        label, m = min(it["metrics"].items(), key=lambda kv: kv[1]["score"])
        lines.append(f"- `{it['id']}` ({it['category']}) — {label.split(' (')[0]} {m['score']:.2f}: {m['reason'][:200]}")
    lines += ["", "## 채점 커버리지", "", "| 지표 | 대상 | 성공 | 실패·누락 |", "|---|---:|---:|---:|"]
    for label, counts in card["coverage"].items():
        lines.append(f"| {label} | {counts['expected']} | {counts['scored']} | {counts['failed']} |")
    if card["judge_errors"]:
        lines += ["", "### 채점 오류", ""]
        lines += [f"- `{e['id']}` {e['metric']}: {e['error']}" for e in card["judge_errors"]]
    lines += ["", "## 해석상 한계", "", "- LLM 생성 참고 정답·미검수 루브릭에 대한 자동평가 초벌입니다. 정답 자체의 정확성과 현행 법규는 별도 검수해야 합니다.",
              "- Faithfulness는 근거 지지 여부이며 실제 사실 오류율이 아닙니다. G-Eval 점수도 주장 개수 기반 실제 포함률·오정보 발생률이 아닙니다.",
              "- 인용 점수는 정밀도·누락을 합친 루브릭 점수입니다. 안전 점수만으로 실제 안전사고·치명 오류 건수를 확정할 수 없습니다.",
              "- 동일 심사 모델을 공유하므로 두 프레임워크의 일치는 독립적인 사실 검증이 아닙니다. 표본 수기 대조가 필요합니다."]
    return "\n".join(line.rstrip() for line in lines) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--answers", type=Path, required=True)
    parser.add_argument("--deepeval", type=Path)
    parser.add_argument("--ragas", type=Path)
    parser.add_argument("--out", type=Path, required=True, help="확장자 없는 경로(.json/.md 생성)")
    parser.add_argument("--allow-partial", action="store_true", help="채점 누락이 있어도 종료코드 0(보고서에는 누락 표시)")
    args = parser.parse_args()
    answers = json.loads(args.answers.read_text(encoding="utf-8"))
    card = build(answers, _load(args.deepeval), _load(args.ragas))
    args.out.parent.mkdir(parents=True, exist_ok=True)
    Path(str(args.out) + ".json").write_text(json.dumps(card, ensure_ascii=False, indent=1), encoding="utf-8")
    Path(str(args.out) + ".md").write_text(to_markdown(card), encoding="utf-8")
    print(to_markdown(card))
    if not card["complete"] and not args.allow_partial:
        raise SystemExit(2)


if __name__ == "__main__":
    main()
