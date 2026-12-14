"""답변 읽어주기(TTS) — 합성 전 텍스트 정제.

챗봇 답변은 마크다운(굵게·목록·표)과 인용 마커 [N], 장식 이모지를 포함한다.
그대로 합성하면 "별표", "대괄호 일" 같은 잡음이 낭독되므로 음성용으로 정리한다.
단, "※ 문헌 근거 없음…" 같은 안전 라벨 문장은 투명성을 위해 반드시 남긴다.
"""

from __future__ import annotations

import re

# 인용 마커: [1], [2][5] — 답변 본문 인용 각주는 낭독 대상이 아니다.
_CITATION_RE = re.compile(r"\[\d+\]")
# 마크다운 링크 [라벨](url) → 라벨만 남긴다 (URL 낭독 방지).
_MD_LINK_RE = re.compile(r"\[([^\]]+)\]\((?:[^)]*)\)")
# 행머리 마크다운: 헤딩(#), 리스트(-, *, +), 인용(>).
_HEADING_RE = re.compile(r"^\s{0,3}#{1,6}\s+", re.MULTILINE)
_LIST_MARKER_RE = re.compile(r"^\s*[-*+]\s+", re.MULTILINE)
_BLOCKQUOTE_RE = re.compile(r"^\s*>\s?", re.MULTILINE)
# 표 구분행(|---|---|)과 수평선(---) — 파이프 제거 전에 지운다.
_TABLE_DIVIDER_RE = re.compile(r"^\s*\|?[\s:|-]*-{3,}[\s:|-]*\|?\s*$", re.MULTILINE)
# 이모지·장식 기호(✨🌱 등). ※(U+203B) 같은 안전 라벨 문장부호는 범위 밖이라 보존된다.
_EMOJI_RE = re.compile(
    "["
    "\U0001F000-\U0001FAFF"  # emoticons·pictographs 전 계열 (🌱🍅😀 등)
    "☀-➿"          # misc symbols·dingbats (✨ U+2728 포함)
    "⬀-⯿"          # ⭐ 등 misc symbols and arrows
    "\uFE00-\uFE0F"        # variation selectors (이모지 표현 지정자)
    "\u200D"                # ZWJ (조합 이모지 연결자)
    "]+"
)


def sanitize_text_for_speech(text: str) -> str:
    """마크다운 답변을 TTS 합성에 적합한 낭독용 평문으로 정리한다."""
    if not text:
        return ""

    cleaned = _MD_LINK_RE.sub(r"\1", text)
    cleaned = _CITATION_RE.sub("", cleaned)
    cleaned = _TABLE_DIVIDER_RE.sub("", cleaned)
    cleaned = _HEADING_RE.sub("", cleaned)
    cleaned = _LIST_MARKER_RE.sub("", cleaned)
    cleaned = _BLOCKQUOTE_RE.sub("", cleaned)
    # 강조·코드·표 기호 제거 (파이프는 셀 경계라 공백으로 치환해 단어 붙음 방지)
    cleaned = cleaned.replace("**", "").replace("__", "")
    cleaned = cleaned.replace("*", "").replace("`", "")
    cleaned = cleaned.replace("|", " ")
    cleaned = _EMOJI_RE.sub("", cleaned)
    # 인용 마커 제거로 남은 "문장 끝 공백 + 구두점" 정리 ("활용하세요 ." → "활용하세요.")
    cleaned = re.sub(r"[ \t]+([,.!?;:])", r"\1", cleaned)

    # 과다 공백 정리 — 줄 구조는 문장 쉼으로 살리고 빈 줄 나열만 접는다.
    lines = [re.sub(r"[ \t]{2,}", " ", line).strip() for line in cleaned.splitlines()]
    collapsed: list[str] = []
    for line in lines:
        if line:
            collapsed.append(line)
        elif collapsed and collapsed[-1] != "":
            collapsed.append("")
    return "\n".join(collapsed).strip()
