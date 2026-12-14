"""Farmer-facing agriculture query expansion helpers for ORFA chat."""

from __future__ import annotations

import re

# Farmers often describe pest symptoms with field words rather than official pest
# names. Keep this list intentionally small and transparent: it should improve
# retrieval without turning every question into a broad web search.
_FARMER_TERM_EXPANSIONS: tuple[tuple[tuple[str, ...], tuple[str, ...]], ...] = (
    (
        ("지렁이", "벌레", "유충", "땅벌레", "뿌리벌레"),
        (
            "토양해충",
            "거세미나방",
            "야도충",
            "굼벵이",
            "지제부",
            "뿌리 피해",
            "민달팽이",
        ),
    ),
    (
        ("줄기 잘림", "잘려", "갉아", "갉아먹", "끊어", "시들"),
        ("지제부 피해", "토양해충", "거세미나방", "야도충"),
    ),
)

_CROP_CONTEXT_EXPANSIONS: tuple[tuple[tuple[str, ...], tuple[str, ...]], ...] = (
    (("상추",), ("엽채류", "채소", "시설재배")),
    (("토마토",), ("과채류", "시설재배", "토마토 해충")),
)

_NAMED_PEST_EXPANSIONS: tuple[tuple[tuple[str, ...], tuple[str, ...]], ...] = (
    (
        ("토마토뿔나방", "토마토 뿔나방", "tuta absoluta"),
        (
            "토마토뿔나방 친환경 관리 매뉴얼",
            "Tuta absoluta",
            "토마토 해충",
            "나방 유충",
            "잎굴 피해",
            "페로몬 트랩",
            "시설재배 방제",
        ),
    ),
)

_CONTROL_CONTEXT_TERMS = ("방제", "피해 증상", "예방", "유기농업자재", "등록 확인")


def _contains_any(text: str, needles: tuple[str, ...]) -> bool:
    lowered = text.lower()
    return any(needle.lower() in lowered for needle in needles)


def _append_unique(terms: list[str], candidates: tuple[str, ...]) -> None:
    seen = {term.lower() for term in terms}
    for candidate in candidates:
        key = candidate.lower()
        if key not in seen:
            terms.append(candidate)
            seen.add(key)


def expand_agri_query(query: str) -> str:
    """Expand short farmer wording into retrieval-friendly agricultural terms.

    The returned string keeps the original query first so exact user wording still
    drives the embedding/RPC search, then appends a compact set of synonym and
    symptom terms for common ambiguous pest questions.
    """
    normalized = re.sub(r"\s+", " ", (query or "").strip())
    if not normalized:
        return ""

    terms = [normalized]
    for triggers, expansions in _CROP_CONTEXT_EXPANSIONS:
        if _contains_any(normalized, triggers):
            _append_unique(terms, expansions)

    named_pest_like = False
    for triggers, expansions in _NAMED_PEST_EXPANSIONS:
        if _contains_any(normalized, triggers):
            named_pest_like = True
            _append_unique(terms, expansions)

    pest_like = False
    for triggers, expansions in _FARMER_TERM_EXPANSIONS:
        if _contains_any(normalized, triggers):
            pest_like = True
            _append_unique(terms, expansions)

    if named_pest_like or pest_like or _contains_any(normalized, ("방제", "해충", "병해충")):
        _append_unique(terms, _CONTROL_CONTEXT_TERMS)

    return " ".join(terms)
