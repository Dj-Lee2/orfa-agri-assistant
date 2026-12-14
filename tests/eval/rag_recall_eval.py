"""RAG 검색 recall 평가 하네스.

실제 농가 질의(golden_pest_soil.json)에 대해 검색기가 관련 청크를 top-k 안에
돌려주는지(recall)와 유사도 점수 분포를 측정한다. 두 가지 모드로 동작한다.

- ``--mock``: 네트워크/키 없이 오프라인으로 도는 CI용. 각 질의에 대해 가짜 검색
  결과 집합을 주입한다(golden 키워드에서 합성하거나 ``--mock-file`` 로 제공). OpenAI/
  DB 호출을 전혀 하지 않는다.
- ``--live``: 실제 ``backend.chat.retriever.retrieve`` 를 호출한다(키 필요). 이 하네스
  안에서 라이브 호출은 하지 않는 것이 원칙이다.

``--table-version`` 으로 대상 테이블/RPC 버전을 고른다(현재 v3만). live 모드에서는 실제
설정(``settings.rag_table_version``)에 반영된다.

사용 예:
    python -m tests.eval.rag_recall_eval --mock
    python -m tests.eval.rag_recall_eval --mock --mock-file fake.json
    python -m tests.eval.rag_recall_eval --live   # 키 필요 (미실행)
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any, Callable

DEFAULT_GOLDEN = Path(__file__).parent / "golden_pest_soil.json"


# --------------------------------------------------------------------------- #
# golden / 결과 로딩
# --------------------------------------------------------------------------- #
def load_golden(path: Path) -> list[dict]:
    """golden 평가 케이스 목록을 읽는다. 각 케이스는 {query, expect_any:[...]}."""
    cases = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(cases, list) or not cases:
        raise ValueError(f"golden 파일이 비어 있거나 리스트가 아님: {path}")
    for case in cases:
        if not case.get("query", "").strip():
            raise ValueError(f"query 가 빈 케이스: {case!r}")
        if not isinstance(case.get("expect_any"), list) or not case["expect_any"]:
            raise ValueError(f"expect_any 가 비어 있는 케이스: {case!r}")
    return cases


def _coerce_similarity(row: dict[str, Any]) -> float | None:
    """검색 행에서 사용 가능한 유사도 점수를 뽑는다(retriever 와 동일 규칙)."""
    for key in ("similarity", "score", "combined_score", "rank_score"):
        value = row.get(key)
        if isinstance(value, (int, float)):
            return float(value)
        if isinstance(value, str):
            try:
                return float(value)
            except ValueError:
                continue
    return None


def _row_text(row: dict[str, Any]) -> str:
    """키워드 매칭 대상이 되는 청크 텍스트/메타데이터를 하나로 합친다."""
    parts = [
        str(row.get(key) or "")
        for key in (
            "content",
            "context_header",
            "section_path",
            "topic",
            "crop",
            "source_title",
            "title",
            "filename",
        )
    ]
    return "\n".join(parts)


# --------------------------------------------------------------------------- #
# mock 결과 집합
# --------------------------------------------------------------------------- #
def _synthesize_mock_rows(case: dict, match_count: int) -> list[dict]:
    """golden 키워드에서 결정론적 가짜 검색 결과를 만든다(오프라인 CI용).

    상위 행에는 expect_any 키워드가 들어간 '관련' 청크를, 뒤쪽에는 점수가 낮은
    무관한 distractor 를 채워 recall/점수 분포가 의미 있게 나오도록 한다.
    """
    keywords = case["expect_any"]
    rows: list[dict] = []
    # 관련 청크: 점수 0.62 부터 0.02 씩 하강.
    for idx, kw in enumerate(keywords):
        rows.append(
            {
                "id": f"mock-hit-{idx}",
                "document_id": f"doc-{idx}",
                "content": f"{case['query']} 관련 자료: {kw} 방제/관리 내용",
                "crop": keywords[0],
                "topic": "mock",
                "similarity": round(0.62 - idx * 0.02, 4),
                "filename": f"mock_{keywords[0]}.md",
            }
        )
    # distractor: 무관한 저점수 청크로 match_count 를 채움.
    while len(rows) < match_count:
        idx = len(rows)
        rows.append(
            {
                "id": f"mock-miss-{idx}",
                "document_id": f"doc-{idx}",
                "content": "무관한 일반 재배 상식 및 배경 설명",
                "topic": "distractor",
                "similarity": round(0.20 - (idx - len(keywords)) * 0.01, 4),
                "filename": "mock_misc.md",
            }
        )
    return rows[:match_count]


def _load_mock_file(path: Path) -> dict[str, list[dict]]:
    """query -> [chunk, ...] 형태의 사용자 제공 가짜 결과 집합을 읽는다."""
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("--mock-file 은 {query: [chunk,...]} 형태의 JSON 이어야 함")
    return data


def _make_mock_retriever(
    cases: list[dict],
    mock_file: Path | None,
    match_count: int,
) -> Callable[[str], list[dict]]:
    """오프라인 mock 검색 함수를 만든다. 네트워크를 절대 사용하지 않는다."""
    injected = _load_mock_file(mock_file) if mock_file else {}
    by_query = {case["query"]: case for case in cases}

    def _mock_retrieve(query: str) -> list[dict]:
        if query in injected:
            return injected[query][:match_count]
        case = by_query.get(query, {"query": query, "expect_any": []})
        if not case.get("expect_any"):
            return []
        return _synthesize_mock_rows(case, match_count)

    return _mock_retrieve


def _make_live_retriever(
    table_version: str,
    match_count: int,
) -> Callable[[str], list[dict]]:
    """실제 retrieve 를 감싼다(키 필요). mock 모드에서는 import 되지 않는다."""
    from backend.config import settings  # noqa: PLC0415 - live 전용 지연 import
    from backend.chat.retriever import retrieve  # noqa: PLC0415

    settings.rag_table_version = table_version

    def _live_retrieve(query: str) -> list[dict]:
        # min_similarity=0.0 로 원시 top-k 를 받아 하네스에서 recall/점수를 판단한다.
        return retrieve(query, match_count=match_count, min_similarity=0.0)

    return _live_retrieve


# --------------------------------------------------------------------------- #
# 평가
# --------------------------------------------------------------------------- #
def _hit_and_scores(
    rows: list[dict],
    expect_any: list[str],
    k: int,
) -> tuple[bool, list[float], list[float]]:
    """top-k 안에 expect_any 키워드를 포함한 청크가 있는지와 점수들을 반환한다.

    Returns:
        (hit 여부, top-k 유사도 점수 리스트, hit 청크들의 점수 리스트)
    """
    top_k = rows[:k]
    scores: list[float] = []
    hit_scores: list[float] = []
    hit = False
    for row in top_k:
        text = _row_text(row)
        is_hit = any(kw in text for kw in expect_any)
        sim = _coerce_similarity(row)
        if sim is not None:
            scores.append(sim)
            if is_hit:
                hit_scores.append(sim)
        if is_hit:
            hit = True
    return hit, scores, hit_scores


def _percentile(values: list[float], pct: float) -> float | None:
    """values 의 pct(0~100) 분위수(최근접 순위법). 비어 있으면 None."""
    if not values:
        return None
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    rank = max(0, min(len(ordered) - 1, round((pct / 100.0) * (len(ordered) - 1))))
    return ordered[rank]


def evaluate(
    cases: list[dict],
    retrieve_fn: Callable[[str], list[dict]],
    k: int,
) -> dict[str, Any]:
    """모든 케이스를 평가하고 per-query + aggregate 결과를 반환한다."""
    per_query: list[dict] = []
    all_hit_scores: list[float] = []
    hits = 0
    for case in cases:
        rows = retrieve_fn(case["query"]) or []
        hit, scores, hit_scores = _hit_and_scores(rows, case["expect_any"], k)
        hits += 1 if hit else 0
        all_hit_scores.extend(hit_scores)
        per_query.append(
            {
                "query": case["query"],
                "hit": hit,
                "returned": len(rows),
                "topk_scores": scores,
                "top1": scores[0] if scores else None,
            }
        )
    recall = hits / len(cases) if cases else 0.0
    p50 = _percentile(all_hit_scores, 50)
    p90 = _percentile(all_hit_scores, 90)
    return {
        "k": k,
        "n_cases": len(cases),
        "hits": hits,
        "recall_at_k": recall,
        "hit_score_p50": p50,
        "hit_score_p90": p90,
        "per_query": per_query,
    }


# --------------------------------------------------------------------------- #
# 리포트
# --------------------------------------------------------------------------- #
def _fmt(value: float | None) -> str:
    return "  -  " if value is None else f"{value:.3f}"


def render_report(result: dict[str, Any], table_version: str, mode: str) -> str:
    """사람이 읽는 표 형태의 요약 문자열을 만든다."""
    lines: list[str] = []
    lines.append(
        f"RAG recall eval | mode={mode} | table_version={table_version} "
        f"| k={result['k']} | cases={result['n_cases']}"
    )
    lines.append("-" * 78)
    lines.append(f"{'HIT':>4}  {'top1':>6}  {'ret':>4}  {'top-k scores':<28}  query")
    lines.append("-" * 78)
    for row in result["per_query"]:
        mark = "PASS" if row["hit"] else "MISS"
        scores = ", ".join(f"{s:.2f}" for s in row["topk_scores"][:5])
        if len(row["topk_scores"]) > 5:
            scores += " …"
        lines.append(
            f"{mark:>4}  {_fmt(row['top1']):>6}  {row['returned']:>4}  "
            f"{scores:<28}  {row['query']}"
        )
    lines.append("-" * 78)
    lines.append(
        f"recall@{result['k']} = {result['recall_at_k']:.3f} "
        f"({result['hits']}/{result['n_cases']})   "
        f"hit-score P50={_fmt(result['hit_score_p50'])} "
        f"P90={_fmt(result['hit_score_p90'])}"
    )

    p50 = result["hit_score_p50"]
    if p50 is not None:
        # P50 바로 아래로 잡아, 대표적인 관련 청크는 통과시키되 잡음은 자른다.
        suggested = max(0.0, round(p50 - 0.05, 3))
        lines.append(
            f"suggested chat_rag_min_similarity ≈ {suggested:.3f}  "
            f"(hit-score P50 {p50:.3f} 바로 아래)"
        )
    else:
        lines.append("suggested chat_rag_min_similarity: (hit 점수 없음 — 산정 불가)")
    return "\n".join(lines)


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #
def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="ORFA RAG 검색 recall 평가 하네스",
    )
    parser.add_argument(
        "--table-version",
        choices=["v3"],
        default="v3",
        help="대상 RAG 테이블/RPC 버전 (현재 v3만)",
    )
    parser.add_argument(
        "--golden",
        type=Path,
        default=DEFAULT_GOLDEN,
        help="golden 평가 JSON 경로",
    )
    parser.add_argument("--match-count", type=int, default=10, help="검색 요청 청크 수")
    parser.add_argument(
        "--k",
        type=int,
        default=None,
        help="recall 판정에 쓸 top-k (기본 = match-count)",
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--mock",
        action="store_true",
        help="오프라인 mock 모드(네트워크/키 불필요, CI 기본)",
    )
    mode.add_argument(
        "--live",
        action="store_true",
        help="실제 retrieve 호출(키 필요). 이 하네스에서는 실행하지 않는 것이 원칙.",
    )
    parser.add_argument(
        "--mock-file",
        type=Path,
        default=None,
        help="mock 모드에서 주입할 {query: [chunk,...]} JSON",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    # 기본은 안전한 오프라인 mock 모드.
    live = args.live and not args.mock
    mode = "live" if live else "mock"
    k = args.k if args.k is not None else args.match_count

    cases = load_golden(args.golden)

    if live:
        retrieve_fn = _make_live_retriever(args.table_version, args.match_count)
    else:
        retrieve_fn = _make_mock_retriever(cases, args.mock_file, args.match_count)

    result = evaluate(cases, retrieve_fn, k)
    print(render_report(result, args.table_version, mode))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
