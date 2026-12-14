"""Official-source-first web search supplement for ORFA chat."""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from html import unescape
from html.parser import HTMLParser
from urllib.parse import parse_qs, unquote, urlparse

from backend.config import settings
from backend.api.external_http import get_with_retries
from backend.chat.query_expansion import expand_agri_query

logger = logging.getLogger(__name__)

_CHALLENGE_MARKERS = ("anomaly-modal", "challenge-form", "botnet", "is this request legitimate")


def _is_search_challenge(status_code: int, text: str) -> bool:
    challenge_text = (text or "")[:200_000].lower()
    return status_code == 202 or any(marker in challenge_text for marker in _CHALLENGE_MARKERS)

OFFICIAL_DOMAINS: tuple[str, ...] = (
    "rda.go.kr",
    "nongsaro.go.kr",
    "naas.go.kr",
    "mafra.go.kr",
    "naqs.go.kr",
    "kamis.or.kr",
    "data.go.kr",
    "law.go.kr",
    "kma.go.kr",
    "epis.or.kr",
)

RESEARCH_DOMAINS: tuple[str, ...] = (
    "scienceon.kisti.re.kr",
    "kci.go.kr",
    "riss.kr",
    "dbpia.co.kr",
    "scholar.google",
    "doi.org",
    "mdpi.com",
    "springer.com",
    "sciencedirect.com",
)

LOW_TRUST_HINTS: tuple[str, ...] = (
    "blog.naver.com",
    "cafe.naver.com",
    "datalab.naver.com",
    "kin.naver.com",
    "search.naver.com",
    "tistory.com",
    "shopping.naver.com",
    "smartstore.naver.com",
    "coupang.com",
    "11st.co.kr",
    "gmarket.co.kr",
    "answers.microsoft.com",
    "support.microsoft.com",
)

SEARCH_META_HINTS: tuple[str, ...] = (
    "검색창",
    "검색어",
    "검색 서비스",
    "검색 트렌드",
    "네이버 데이터랩",
    "google trends",
    "microsoft q&a",
    "검색한 적이 없는",
)

AGRI_RELEVANCE_HINTS: tuple[str, ...] = (
    "농업",
    "농촌",
    "작물",
    "재배",
    "병해충",
    "해충",
    "방제",
    "진딧물",
    "상추",
    "배추",
    "토양",
    "비료",
    "유기농",
    "친환경",
    "농약",
    "토양해충",
    "거세미나방",
    "야도충",
    "굼벵이",
    "민달팽이",
    "지제부",
    "인증",
    "시세",
    "출하",
)

_SEARCH_URL = "https://duckduckgo.com/html/"
_HEADERS = {
    "User-Agent": "Mozilla/5.0 (compatible; ORFA-Farm-Assistant/1.0; +https://www.orfa.shop)",
    "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.6",
}


@dataclass(frozen=True)
class WebSearchResult:
    title: str
    url: str
    snippet: str
    publisher: str
    trust_level: str
    checked_at: str

    def as_context(self, index: int) -> str:
        return (
            f"--- 웹 검색 [{index}] ---\n"
            f"출처: {self.publisher}\n"
            f"신뢰도: {self.trust_level}\n"
            f"확인일: {self.checked_at}\n"
            f"제목: {self.title}\n"
            f"요약: {self.snippet}\n"
            f"URL: {self.url}"
        )

    def as_source(self, index: int) -> dict:
        return {
            "index": index,
            "filename": self.publisher,
            "page_start": 0,
            "page_end": 0,
            "label": self.title or self.publisher,
            "kind": "web",
            "url": self.url,
            "publisher": self.publisher,
            "trust_level": self.trust_level,
            "checked_at": self.checked_at,
            # 검색결과식 미리보기 발췌 (공백 정규화)
            "snippet": " ".join((self.snippet or "").split())[:200],
        }


class _DuckDuckGoParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.results: list[dict[str, str]] = []
        self._in_title = False
        self._in_snippet = False
        self._current: dict[str, str] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr = {k: v or "" for k, v in attrs}
        class_name = attr.get("class", "")
        if tag == "a" and "result__a" in class_name:
            self._current = {"url": _clean_ddg_url(attr.get("href", "")), "title": "", "snippet": ""}
            self._in_title = True
        elif self._current is not None and tag in {"a", "div"} and "result__snippet" in class_name:
            self._in_snippet = True

    def handle_data(self, data: str) -> None:
        if self._current is None:
            return
        text = " ".join(unescape(data).split())
        if not text:
            return
        if self._in_title:
            self._current["title"] = (self._current.get("title", "") + " " + text).strip()
        elif self._in_snippet:
            self._current["snippet"] = (self._current.get("snippet", "") + " " + text).strip()

    def handle_endtag(self, tag: str) -> None:
        if self._current is None:
            return
        if self._in_title and tag == "a":
            self._in_title = False
        elif self._in_snippet and tag in {"a", "div"}:
            self._in_snippet = False
            if self._current.get("url") and self._current.get("title"):
                self.results.append(self._current)
            self._current = None


def _clean_ddg_url(url: str) -> str:
    if not url:
        return ""
    if url.startswith("//"):
        url = "https:" + url
    parsed = urlparse(url)
    if "duckduckgo.com" in parsed.netloc and parsed.path.startswith("/l/"):
        uddg = parse_qs(parsed.query).get("uddg", [""])[0]
        return unquote(uddg)
    return url


def _domain(url: str) -> str:
    host = urlparse(url).netloc.lower()
    return host[4:] if host.startswith("www.") else host


def _domain_matches(domain: str, candidates: tuple[str, ...]) -> bool:
    return any(domain == candidate or domain.endswith(f".{candidate}") for candidate in candidates)


def classify_source(url: str) -> str:
    domain = _domain(url)
    if _domain_matches(domain, OFFICIAL_DOMAINS):
        return "official"
    if _domain_matches(domain, RESEARCH_DOMAINS):
        return "research"
    if _domain_matches(domain, LOW_TRUST_HINTS):
        return "low"
    return "supplemental"


def _publisher_from_url(url: str) -> str:
    domain = _domain(url)
    labels = {
        "rda.go.kr": "농촌진흥청",
        "nongsaro.go.kr": "농사로",
        "naas.go.kr": "국립농업과학원",
        "mafra.go.kr": "농림축산식품부",
        "naqs.go.kr": "국립농산물품질관리원",
        "kamis.or.kr": "KAMIS 농산물유통정보",
        "data.go.kr": "공공데이터포털",
        "law.go.kr": "국가법령정보센터",
        "kma.go.kr": "기상청",
    }
    for suffix, label in labels.items():
        if domain == suffix or domain.endswith(f".{suffix}"):
            return label
    return domain or "웹 자료"


def _has_search_meta_noise(title: str, snippet: str, url: str) -> bool:
    haystack = f"{title} {snippet} {url}".lower()
    return any(hint.lower() in haystack for hint in SEARCH_META_HINTS)


def _is_agri_relevant(query: str, title: str, snippet: str) -> bool:
    haystack = f"{query} {title} {snippet}".lower()
    return any(hint.lower() in haystack for hint in AGRI_RELEVANCE_HINTS)


def _is_usable_result(query: str, title: str, snippet: str, url: str, trust_level: str) -> bool:
    """Keep only sources that can safely be used as ORFA answer evidence."""
    if trust_level in {"low", "supplemental"}:
        return False
    if _has_search_meta_noise(title, snippet, url):
        return False
    return _is_agri_relevant(query, title, snippet)


def _build_compact_web_query(query: str) -> str:
    expanded = expand_agri_query(query)
    # Long Korean queries with many site: OR clauses can make DDG return sparse
    # or non-result pages. Keep a compact official-search query that preserves
    # the farmer wording and only the highest-value pest synonyms.
    priority_terms = (
        "토양해충",
        "거세미나방",
        "야도충",
        "굼벵이",
        "민달팽이",
        "지제부",
        "방제",
    )
    terms = [query]
    for term in priority_terms:
        if term in expanded and term not in query:
            terms.append(term)
    return " ".join(terms)


def _build_query(query: str) -> str:
    official_sites = " OR ".join(f"site:{domain}" for domain in OFFICIAL_DOMAINS[:8])
    compact_query = _build_compact_web_query(query)
    return f"{compact_query} ({official_sites})"


def _dedupe_key(url: str) -> str:
    parsed = urlparse(url)
    return f"{parsed.netloc.lower()}{parsed.path}".rstrip("/")


def search_web(query: str, max_results: int | None = None) -> list[WebSearchResult]:
    """Search web and return vetted official/research-first results.

    This deliberately uses web snippets as supplemental evidence only. Low-trust
    domains are filtered out, and non-official results are kept only if official
    coverage is thin.
    """
    if not settings.web_search_enabled:
        return []

    limit = max_results or settings.web_search_max_results
    checked_at = datetime.now(timezone.utc).date().isoformat()
    candidates: list[WebSearchResult] = []
    seen: set[str] = set()

    search_queries = [_build_query(query), _build_compact_web_query(query)]
    for search_query in search_queries:
        try:
            response = get_with_retries(
                _SEARCH_URL,
                params={"q": search_query, "kl": "kr-kr"},
                headers=_HEADERS,
                timeout=settings.web_search_timeout,
            )
            response.raise_for_status()
        except Exception as exc:  # pragma: no cover - network failures are expected fallbacks
            # requests 예외에는 사용자의 검색어가 든 전체 URL이 포함될 수 있다.
            logger.warning("web search request failed: %s", type(exc).__name__)
            continue

        response_text = response.text
        if _is_search_challenge(response.status_code, response_text):
            logger.warning("web search provider challenge detected")
            continue

        parser = _DuckDuckGoParser()
        parser.feed(response_text)
        for raw in parser.results:
            url = raw.get("url", "").strip()
            if not url.startswith(("http://", "https://")):
                continue
            key = _dedupe_key(url)
            if not key or key in seen:
                continue
            trust_level = classify_source(url)
            title = re.sub(r"\s+", " ", raw.get("title", "")).strip()
            snippet = re.sub(r"\s+", " ", raw.get("snippet", "")).strip()
            if not _is_usable_result(query, title, snippet, url, trust_level):
                continue
            seen.add(key)
            candidates.append(
                WebSearchResult(
                    title=title[:180],
                    url=url,
                    snippet=snippet[:420],
                    publisher=_publisher_from_url(url),
                    trust_level=trust_level,
                    checked_at=checked_at,
                )
            )

    priority = {"official": 0, "research": 1, "supplemental": 2}
    candidates.sort(key=lambda item: priority.get(item.trust_level, 9))
    return candidates[: max(1, min(limit, settings.web_search_max_results))]


