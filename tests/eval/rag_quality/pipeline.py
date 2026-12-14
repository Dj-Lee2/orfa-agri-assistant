"""운영 챗과 같은 경로로 답변 1건을 만든다(DB 저장·SSE 없이).

backend/routers/chat.py 의 chat() 흐름을 그대로 따른다:
  planner(function calling) → 데이터 도구 실행 ∥ 문헌 검색(RRF 후보 → LLM 리랭크 → source mix)
  → 웹 검색 정책 → 답변 생성(스트림 합치기) → 범위 밖 인용 제거.
운영 코드 함수를 직접 호출하므로 운영 동작이 바뀌면 평가도 같이 바뀐다.
"""

from __future__ import annotations

import logging
import re
import time
from concurrent.futures import ThreadPoolExecutor

from backend.chat.generator import build_context, generate_stream, rerank_candidates
from backend.chat.retriever import retrieve_candidates
from backend.chat.search_policy import WebSearchDecision, should_use_web_search
from backend.chat.tools import (
    data_tool_calls,
    document_search_query,
    execute_planned_call,
    plan_tool_calls,
    should_run_rag,
)
from backend.chat.web_search import search_web
from backend.config import settings
from backend.routers.chat import (
    CHAT_CONTEXT_TOP_K,
    CHAT_RERANK_CANDIDATES,
    _build_all_sources,
    _ensure_source_mix,
    _filter_used_sources,
    _validate_answer_citations,
)

logger = logging.getLogger(__name__)


def _rag_pipeline(query: str, search_query: str | None) -> tuple[list[dict], dict]:
    """routers.chat.run_rag_pipeline 의 rrf 분기와 같다(legacy 분기는 평가 대상 아님)."""
    rag_query = search_query or query
    t0 = time.perf_counter()
    candidates = retrieve_candidates(query, match_count=CHAT_RERANK_CANDIDATES, search_query=rag_query)
    t1 = time.perf_counter()
    if not candidates:
        return [], {"candidates": 0, "retrieve_s": round(t1 - t0, 2), "rerank_s": 0.0}
    reranked = rerank_candidates(rag_query, candidates, top_k=len(candidates))
    selected = _ensure_source_mix(reranked, reranked[:CHAT_CONTEXT_TOP_K], top_k=CHAT_CONTEXT_TOP_K)
    t2 = time.perf_counter()
    return selected, {
        "candidates": len(candidates),
        "retrieve_s": round(t1 - t0, 2),
        "rerank_s": round(t2 - t1, 2),
        "top_rerank_score": reranked[0].get("rerank_score") if reranked else None,
    }


def _chunk_context_text(index: int, chunk: dict) -> str:
    """심사용 근거 문자열 — 답변의 인용 번호 [index]와 1:1."""
    title = chunk.get("source_title") or chunk.get("filename") or chunk.get("title") or "unknown"
    page = chunk.get("page_start")
    head = f"[{index}] {title}" + (f" p.{page}" if page else "")
    header = (chunk.get("context_header") or "").strip()
    body = (chunk.get("content") or "").strip()
    return f"{head}\n{header}\n{body}".strip() if header else f"{head}\n{body}"


def _chunk_meta(index: int, chunk: dict) -> dict:
    return {
        "index": index,
        "id": chunk.get("id"),
        "document_id": chunk.get("document_id"),
        "source_title": chunk.get("source_title") or chunk.get("filename"),
        "page_start": chunk.get("page_start"),
        "similarity": chunk.get("similarity"),
        "rerank_score": chunk.get("rerank_score"),
        "content_head": (chunk.get("content") or "")[:160],
    }


def answer_question(
    query: str,
    history: list[dict] | None = None,
    model_tier: str = "standard",
    web_search_mode: str = "auto",
) -> dict:
    """질문 1건을 운영 경로로 답한다. 반환값은 채점기에 필요한 모든 것을 담는다."""
    history = history or []
    timings: dict = {}
    started = time.perf_counter()

    planned_calls = []
    if settings.chat_tools_enabled:
        try:
            t0 = time.perf_counter()
            planned_calls = plan_tool_calls(query, history)
            timings["planner_s"] = round(time.perf_counter() - t0, 2)
        except Exception:
            logger.warning("planner failed; continuing without tools", exc_info=True)
    data_calls = data_tool_calls(planned_calls)
    rag_needed, rag_reason = should_run_rag(planned_calls, query)
    search_query = document_search_query(planned_calls) if rag_needed else None

    tool_outcomes = []
    chunks: list[dict] = []
    rag_info: dict = {}
    t0 = time.perf_counter()
    with ThreadPoolExecutor(max_workers=max(1, len(data_calls) + 1)) as pool:
        tool_futures = [pool.submit(execute_planned_call, call) for call in data_calls]
        rag_future = pool.submit(_rag_pipeline, query, search_query) if rag_needed else None
        for future in tool_futures:
            try:
                tool_outcomes.append(future.result().outcome)
            except Exception:
                logger.warning("tool execution raised", exc_info=True)
        if rag_future is not None:
            try:
                chunks, rag_info = rag_future.result()
            except Exception:
                logger.exception("rag pipeline failed — 문헌 없이 계속")
                chunks, rag_info = [], {"error": True}
    timings["enrichment_s"] = round(time.perf_counter() - t0, 2)

    if rag_needed or web_search_mode == "force":
        web_decision = should_use_web_search(query, chunks, mode=web_search_mode)
    else:
        web_decision = WebSearchDecision(False, "realtime_tools_only")
    web_results = []
    if web_decision.enabled:
        try:
            t0 = time.perf_counter()
            web_results = search_web(query)
            timings["web_s"] = round(time.perf_counter() - t0, 2)
        except Exception:
            logger.warning("web search failed", exc_info=True)

    all_sources = _build_all_sources(chunks, web_results, tool_outcomes)
    answer_model = settings.llm_model_advanced if model_tier == "advanced" else settings.llm_model

    t0 = time.perf_counter()
    raw_answer = "".join(
        generate_stream(
            query,
            chunks,
            history=history,
            web_sources=web_results,
            web_search_used=web_decision.enabled,
            tool_sources=tool_outcomes,
            model=answer_model,
            open_knowledge=model_tier == "advanced",
        )
    )
    timings["answer_s"] = round(time.perf_counter() - t0, 2)
    answer, citation_validation = _validate_answer_citations(
        raw_answer, all_sources, internal_source_count=len(chunks),
    )
    used_sources = _filter_used_sources(answer, all_sources)

    # 생성기에 실제 전달된 토큰 예산 적용 후 컨텍스트로 채점한다.
    # 잘린/누락된 근거를 심사자에게만 보여주면 충실성이 과대평가된다.
    prompt_context = build_context(
        chunks, web_sources=web_results, web_search_used=web_decision.enabled,
        tool_sources=tool_outcomes,
    )
    contexts = [part.strip() for part in re.split(r"(?=^--- .+ ---\n)", prompt_context, flags=re.MULTILINE)
                if re.match(r"^--- (?:ORFA 내부 자료|실시간 조회|웹 검색) \[\d+\]", part)]

    timings["total_s"] = round(time.perf_counter() - started, 2)
    return {
        "query": query,
        "history": history,
        "model_tier": model_tier,
        "answer_model": answer_model,
        "answer": answer,
        "raw_answer": raw_answer,
        "contexts": contexts,
        "prompt_context": prompt_context,
        "internal_context_count": len(chunks),
        "chunks": [_chunk_meta(i, c) for i, c in enumerate(chunks, 1)],
        "tools": [
            {"tool": o.tool, "label": o.label, "ok": o.ok, "summary": o.summary[:400]}
            for o in tool_outcomes
        ],
        "web": {"attempted": web_decision.enabled, "reason": web_decision.reason, "count": len(web_results)},
        "planner": {
            "planned": [c.name for c in planned_calls],
            "rag_needed": rag_needed,
            "rag_reason": rag_reason,
            "search_query": search_query,
        },
        "rag": rag_info,
        "citation_validation": citation_validation,
        "used_sources": used_sources,
        "timings": timings,
    }


def run_conversation(turns: list[str], model_tier: str = "standard") -> dict:
    """여러 턴을 순서대로 묻고 마지막 턴의 결과를 돌려준다(이어지는 질문 평가용).

    앞 턴의 답변은 그대로 history에 들어가므로 운영 대화와 같은 조건이다.
    """
    history: list[dict] = []
    result: dict = {}
    for i, turn in enumerate(turns):
        result = answer_question(turn, history=history, model_tier=model_tier)
        if i < len(turns) - 1:
            history.append({"role": "user", "content": turn})
            history.append({"role": "assistant", "content": result["answer"]})
    result["history"] = history
    return result
