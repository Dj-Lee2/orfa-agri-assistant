"""지원모아(jiwonmoa.orfa.shop) 농업 지원사업 묶음 읽기·검색 — 챗 도구 search_support_programs 용.

지원모아가 하루 두 번(09·16시 KST) 만드는 `/data/agri-feed.json`(농업 판정 모집 공고·공공서비스,
마감 제외)을 30분 캐시해 키워드·지역으로 고른다. ORFA는 지원사업 원자료를 따로 수집하지 않는다(2026-10-03 이관).
실패하면 빈 결과 + 사유 — 챗이 죽으면 안 된다.
"""

from __future__ import annotations

import datetime as dt
import logging
import re
import threading
import time
from typing import Any
from urllib.parse import quote

import requests

from backend.api.external_http import get_with_retries
from backend.chat.lexical import lexical_terms

logger = logging.getLogger(__name__)

JIWONMOA_SITE = "https://jiwonmoa.orfa.shop"
FEED_URL = f"{JIWONMOA_SITE}/data/agri-feed.json"
FEED_TTL_SECONDS = 1800
FEED_MAX_BYTES = 8 * 1024 * 1024
FEED_TIMEOUT = (3.05, 8)

REGIONS = ("서울", "부산", "대구", "인천", "대전", "울산", "세종", "경기", "강원", "충북", "충남", "전북",
           "전남광주", "경북", "경남", "제주")
# 사용자 표현 → 지원모아 지역 칩 이름
_REGION_ALIASES = {
    "서울": "서울", "부산": "부산", "대구": "대구", "인천": "인천", "대전": "대전", "울산": "울산", "세종": "세종",
    "경기": "경기", "강원": "강원", "충북": "충북", "충청북도": "충북", "충남": "충남", "충청남도": "충남",
    "전북": "전북", "전라북도": "전북", "전남": "전남광주", "전라남도": "전남광주", "광주": "전남광주",
    "경북": "경북", "경상북도": "경북", "경남": "경남", "경상남도": "경남", "제주": "제주",
}
# 검색에서 빼는 일반 낱말(모든 항목에 걸려 순위를 흐린다)
_GENERIC = {"지원", "지원사업", "사업", "보조", "보조금", "정부", "지자체", "신청", "농가", "농업", "농업인", "농민", "받을", "있는"}
# 한 글자 작물 이름 — 공용 낱말 추출(lexical_terms)은 2자 미만을 버리므로 여기서만 따로 줍는다.
# (RAG 어휘 검색의 접두 일치에서는 '벼:*'가 '벼룩' 등과 마구 맞아 넣지 않는다.)
_ONE_CHAR_CROPS = ("벼", "쌀", "콩", "밀", "팥", "무", "파", "배", "감", "귤", "삼", "차")
_ONE_CHAR_RE = re.compile(r"(?<![가-힣])(" + "|".join(_ONE_CHAR_CROPS) + r")(?:은|는|이|가|을|를|에|의|도|만|과|와)?(?![가-힣])")

_lock = threading.Lock()
_cache: dict[str, Any] = {"at": 0.0, "feed": None}


def load_feed(now: float | None = None) -> dict | None:
    """지원모아 농업 묶음(30분 캐시). 받지 못하면 직전 캐시, 그것도 없으면 None."""
    now = time.time() if now is None else now
    with _lock:
        cached = _cache["feed"]
        if cached is not None and now - _cache["at"] < FEED_TTL_SECONDS:
            return cached
    try:
        response = get_with_retries(FEED_URL, timeout=FEED_TIMEOUT, max_response_bytes=FEED_MAX_BYTES)
        response.raise_for_status()
        feed = response.json()
        if not isinstance(feed, dict) or not isinstance(feed.get("items"), list):
            raise ValueError("unexpected feed shape")
    except (requests.RequestException, ValueError) as exc:
        logger.warning("지원모아 묶음 받기 실패(%s) — %s", type(exc).__name__, "직전 캐시 사용" if cached else "결과 없음")
        return cached
    with _lock:
        _cache.update(at=now, feed=feed)
    return feed


def reset_feed_cache() -> None:
    with _lock:
        _cache.update(at=0.0, feed=None)


def detect_region(text: str) -> str:
    for word, region in _REGION_ALIASES.items():
        if word in (text or ""):
            return region
    return ""


def _status(item: dict, today: str) -> str:
    start, end = item.get("s") or "", item.get("e") or ""
    if end and end < today:
        return "마감"
    if start and start > today:
        return "접수 예정"
    if end:
        return "접수 중"
    return item.get("pt") or {"상시": "상시", "소진시": "예산 소진 시까지"}.get(item.get("py") or "", "")


def _haystack(item: dict) -> str:
    parts = [item.get("t"), item.get("sm"), item.get("ag"), item.get("op"), item.get("cat"), item.get("nf"),
             " ".join(item.get("tp") or []), " ".join(item.get("pp") or []), " ".join(item.get("sp") or [])]
    return " ".join(str(p) for p in parts if p).lower()


def _hit(term: str, text: str, points: int) -> int:
    """낱말이 글에 있으면 points. 한 글자 작물은 낱말 경계로만('벼룩'의 '벼'는 아님)."""
    if len(term) == 1:
        return points if re.search(r"(?<![가-힣])" + term + r"(?![가-힣])|" + term + r"(?=[ ·,)]|$)", text) else 0
    return points if term in text else 0


def search_programs(keyword: str, region: str = "", limit: int = 6, feed: dict | None = None,
                    today: str | None = None) -> dict:
    """키워드(·지역)로 농업 지원사업을 고른다.

    점수: 제목에 든 낱말 3점, 그 밖 글에 든 낱말 1점 — 낱말이 하나도 안 맞으면 뺀다.
    지역을 주면 그 지역 + 전국 항목만. 마감 지난 항목은 뺀다(묶음은 하루 두 번 갱신).
    같은 점수는 모집 공고 → 마감 가까운 것 → 최근 게시 순.
    """
    feed = load_feed() if feed is None else feed
    if not feed:
        return {"ok": False, "reason": "unavailable", "items": [], "matched": 0}
    today = today or dt.date.today().isoformat()
    region = region if region in REGIONS else detect_region(region)
    terms = [t for t in lexical_terms(keyword) if t not in _GENERIC]
    terms += [m for m in _ONE_CHAR_RE.findall(keyword or "") if m not in terms]
    scored = []
    for item in feed.get("items") or []:
        if not isinstance(item, dict) or _status(item, today) == "마감":
            continue
        regions = item.get("rg") or []
        if region and regions and region not in regions and "전국" not in regions:
            continue
        title = str(item.get("t") or "").lower()
        hay = _haystack(item)
        score = sum(_hit(term, title, 3) or _hit(term, hay, 1) for term in terms) if terms else 1
        if score <= 0:
            continue
        is_notice = item.get("k") == "n"
        end = item.get("e") or "9999-12-31"
        scored.append((-score, 0 if is_notice else 1, end, item.get("pd") or "", item))
    # 점수 높은 것 → 모집 공고 → 마감 가까운 것 → 최근 게시(pd 내림차순은 두 번째 정렬로)
    scored.sort(key=lambda row: row[3], reverse=True)
    scored.sort(key=lambda row: row[:3])
    items = [row[-1] for row in scored[:limit]]
    return {"ok": True, "items": items, "matched": len(scored), "built_at": feed.get("builtAt") or "",
            "region": region, "terms": terms, "today": today}


def item_line(item: dict, today: str) -> str:
    kind = "모집 공고" if item.get("k") == "n" else "공공서비스"
    bits = [f"[{kind}] {item.get('t')}"]
    agency = item.get("ag") or ""
    if agency:
        bits.append(agency)
    status = _status(item, today)
    period = item.get("pt") or ""
    if item.get("e"):
        bits.append(f"{status} · 마감 {item['e']}")
    elif status:
        bits.append(status if status == period or not period else f"{status} ({period[:40]})")
    regions = item.get("rg") or []
    if regions:
        bits.append("지역 " + "·".join(regions[:4]))
    if item.get("sp"):
        bits.append("지원 " + "·".join(item["sp"][:3]))
    line = " | ".join(bits)
    summary = re.sub(r"\s+", " ", str(item.get("sm") or "")).strip()
    if summary:
        line += "\n  요약: " + summary
    line += "\n  보기: " + detail_url(item)
    return line


def detail_url(item: dict) -> str:
    tab = "open" if item.get("k") == "n" else "services"
    return f"{JIWONMOA_SITE}/#tab={tab}&id={quote(str(item.get('id') or ''), safe='')}"


def list_url(keyword: str, region: str = "") -> str:
    url = f"{JIWONMOA_SITE}/#tab=open&au={quote('농업인')}"
    if keyword:
        url += f"&q={quote(keyword)}"
    if region:
        url += f"&r={quote(region)}"
    return url
