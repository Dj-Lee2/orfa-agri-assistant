"""Policy for deciding when ORFA chat should supplement manual RAG with web search."""

from __future__ import annotations

import re
from dataclasses import dataclass

FRESHNESS_KEYWORDS = (
    "최근",
    "요즘",
    "현재",
    "최신",
    "올해",
    "이번 달",
    "오늘",
    "발생",
    "유행",
    "전망",
    "속보",
)

POLICY_MARKET_KEYWORDS = (
    "시세",
    "가격",
    "정책",
    "보조금",
    "지원사업",
    "인증",
    "고시",
    "법령",
    "개정",
    "등록",
    "공시",
)

RESEARCH_KEYWORDS = (
    "논문",
    "연구",
    "학회",
    "근거",
    "출처",
    "자료",
    "사례",
)

PEST_CONTROL_KEYWORDS = (
    "방제",
    "병해충",
    "해충",
    "벌레",
    "유충",
    "지렁이",
    "땅벌레",
    "뿌리벌레",
    "거세미",
    "야도충",
    "굼벵이",
    "민달팽이",
    "갉아",
    "줄기 잘",
    "지제부",
)

FORCE_WEB_PATTERNS = (
    r"웹\s*검색",
    r"인터넷\s*검색",
    r"최신\s*자료",
    r"더\s*자세",
    r"추가\s*(확인|검색)",
)

WEAK_INTERNAL_SIMILARITY_THRESHOLD = 0.45
STRONG_INTERNAL_SIMILARITY_THRESHOLD = 0.80
MIN_INTERNAL_SOURCE_COUNT = 3


def _contains_any(query: str, keywords: tuple[str, ...]) -> bool:
    normalized = query.lower()
    return any(keyword.lower() in normalized for keyword in keywords)


def _max_similarity(chunks: list[dict]) -> float:
    scores = []
    for chunk in chunks:
        value = (
            chunk.get("similarity")
            or chunk.get("score")
            or chunk.get("combined_score")
            or chunk.get("rank_score")
        )
        try:
            scores.append(float(value))
        except (TypeError, ValueError):
            continue
    return max(scores) if scores else 0.0


def _has_strong_internal_sources(chunks: list[dict]) -> bool:
    return len(chunks) >= MIN_INTERNAL_SOURCE_COUNT and _max_similarity(chunks) >= STRONG_INTERNAL_SIMILARITY_THRESHOLD


@dataclass(frozen=True)
class WebSearchDecision:
    enabled: bool
    reason: str


def should_use_web_search(query: str, chunks: list[dict], mode: str = "auto") -> WebSearchDecision:
    """Return whether web search should be used as a supplement.

    ORFA keeps internal/manual RAG first. Web search is only for explicit requests,
    freshness/policy/market/research queries, or when internal retrieval is weak.
    """
    normalized_mode = (mode or "auto").lower()
    if normalized_mode == "off":
        return WebSearchDecision(False, "mode_off")
    if normalized_mode == "force":
        return WebSearchDecision(True, "mode_force")

    if any(re.search(pattern, query, flags=re.IGNORECASE) for pattern in FORCE_WEB_PATTERNS):
        return WebSearchDecision(True, "explicit_web_request")
    if _contains_any(query, FRESHNESS_KEYWORDS):
        return WebSearchDecision(True, "freshness_query")
    if _contains_any(query, POLICY_MARKET_KEYWORDS):
        return WebSearchDecision(True, "policy_or_market_query")
    if _contains_any(query, RESEARCH_KEYWORDS):
        return WebSearchDecision(True, "research_or_source_query")
    if _contains_any(query, PEST_CONTROL_KEYWORDS):
        if _has_strong_internal_sources(chunks):
            return WebSearchDecision(False, "internal_sources_sufficient")
        return WebSearchDecision(True, "pest_control_query")
    if not chunks:
        return WebSearchDecision(True, "no_internal_sources")

    # 모른다 금지 3단 구조의 2단(2026-07-23): 내부 문헌이 개수와 무관하게 전부
    # 약하면(최고 유사도 < 임계) 웹 검색으로 폴백해 근거를 보강한다. 예전에는
    # 개수까지 적어야(< 3개) 웹을 탔지만, 약한 청크가 여럿인 경우도 문헌 부족이다.
    if _max_similarity(chunks) < WEAK_INTERNAL_SIMILARITY_THRESHOLD:
        return WebSearchDecision(True, "weak_internal_sources")

    return WebSearchDecision(False, "internal_sources_sufficient")
