"""쿼리 임베딩 → 하이브리드 검색으로 관련 청크를 검색한다.

DB 검색 함수는 psycopg 직결 `SELECT * FROM 함수명(인자 := %s, …)` 로 부른다.
검색 함수는 v3 하나다(chunks_recursive_v3).
"""

import logging
import uuid
from typing import Any

from backend.config import settings
from backend.ingest.embedder import embed_texts
from backend.db import pool
from backend.chat.lexical import MAX_TERMS, colloquial_aliases, lexical_terms, one_char_crop_forms, one_char_crops
from backend.chat.pest_aliases import pest_aliases
from backend.chat.query_expansion import expand_agri_query

logger = logging.getLogger(__name__)

# v3(최고성능 재구축): 페이지 전면 복원 + doc_year/doc_organization/chunk_kind/
# pests/materials 추가 반환. match_threshold 는 융합 점수 하한(기본 0.0).
# 설계: docs/plans/2026-07-10-rag-v3-max-quality-rebuild.md
LEGACY_RPC_V3 = "hybrid_search_recursive_v3"
# 2026-10-05 RRF 하이브리드(벡터 순위 + 어휘 IDF 순위). backend/db/hybrid_search_rrf_v3.sql
RRF_RPC_V3 = "hybrid_search_rrf_v3"
# 코퍼스가 3만→4.8만 조각으로 늘며(10-06) 정답이 후보 30 밖으로 밀리는 일이 생겨 넓혔다:
# 기존 질문 300 Hit@10 0.753(100/100→30) → 0.787(150/150→40), SQL 시간 같음, 리랭크 +0.4초.
# 8.3만 조각(10-06 밤)에선 다시 정답이 후보 밖으로 밀려(보강 전 대비 후보 40 안 정답 0.887→0.823) 한 번 더 넓히고
# RRF k를 20→40으로 올려 상위 몇 개 순위 차이에 덜 휘둘리게 했다. 리랭크 후보는 40 그대로(비용 같음).
# 운영 코드 A/B(같은 질문 300×2회): Hit@10 0.742→0.763, 공백 점검 60문항 최고점 평균 8.70→8.87·7점 미만 5→1.
RRF_VECTOR_CANDIDATES = 250
RRF_LEXICAL_CANDIDATES = 250
RRF_K = 40


def _map_v3_row(row: dict[str, Any]) -> dict[str, Any]:
    """v3 행의 추가 메타데이터를 하위 단계가 쓰는 형태로 노출한다.

    RPC가 context_header/topic/crop/trust_level/source_url/source_title/section_path
    컬럼을 반환하므로 대부분 그대로 두고, 인용 렌더러(`_build_internal_sources`)가
    읽는 `title` 키에 source_title을 채워 준다. 코퍼스는 v1과 동일한 국내 자료다.
    """
    row.setdefault("source_group", "korea")
    source_title = row.get("source_title")
    if source_title and not row.get("title"):
        row["title"] = source_title
    return row


# rag_table_version -> (RPC 이름, 행 매핑 함수). v4 등 새 버전은 여기에 추가한다.
_TABLE_VERSIONS: dict[str, tuple[str, Any]] = {
    "v3": (LEGACY_RPC_V3, _map_v3_row),
}


def _resolve_table_version() -> tuple[str, Any]:
    """설정된 RAG 테이블 버전에 맞는 (RPC 이름, 행 매핑 함수)를 반환한다."""
    version = (settings.rag_table_version or "v3").strip().lower()
    return _TABLE_VERSIONS.get(version, _TABLE_VERSIONS["v3"])


def _coerce_similarity(row: dict[str, Any]) -> float | None:
    """Return the best available similarity-like score from a search row."""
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


def filter_chunks_by_similarity(chunks: list[dict], min_similarity: float | None = None) -> list[dict]:
    """Drop weak/scoreless RAG rows before they can pad answer context."""
    threshold = settings.chat_rag_min_similarity if min_similarity is None else min_similarity
    if threshold <= 0:
        return chunks

    kept: list[dict] = []
    dropped = 0
    for chunk in chunks:
        similarity = _coerce_similarity(chunk)
        if similarity is not None and similarity >= threshold:
            kept.append(chunk)
        else:
            dropped += 1

    if dropped:
        logger.info(
            "RAG similarity cutoff dropped weak chunks",
            extra={"dropped_chunks": dropped, "kept_chunks": len(kept), "threshold": threshold},
        )
    return kept


def _stringify_row_ids(row: dict[str, Any]) -> dict[str, Any]:
    """uuid 컬럼을 문자열로 정규화한다 — SSE json.dumps·dict 키 계약(REST 시절) 유지."""
    for key in ("id", "document_id"):
        value = row.get(key)
        if isinstance(value, uuid.UUID):
            row[key] = str(value)
    return row


def _call_search_rpc(
    rpc_name: str,
    query_embedding: list[float],
    query_text: str,
    match_count: int,
    match_threshold: float,
) -> list[dict]:
    """하이브리드 검색 SQL 함수를 호출하고 클라이언트 쪽 하한 필터를 이중으로 건다.

    v3 RPC 는 match_threshold 인자를 항상 받는다 (0.0 = 하한 없음). 클라이언트
    필터는 RPC 하한과 무관하게 점수 없는 행을 걷어내는 방어선으로 유지한다.
    """
    pool.ensure_safe_identifier(rpc_name)
    embedding_literal = pool.to_vector_literal(query_embedding)
    rows = pool.execute(
        f"SELECT * FROM {rpc_name}"
        "(query_embedding := %s::vector, query_text := %s, match_count := %s,"
        " match_threshold := %s)",
        (embedding_literal, query_text, match_count, match_threshold),
    )
    rows = [_stringify_row_ids(row) for row in rows]
    return filter_chunks_by_similarity(rows, match_threshold)


def _search_legacy(
    query_embedding: list[float],
    search_query: str,
    match_count: int,
    min_similarity: float | None = None,
) -> list[dict]:
    threshold = settings.chat_rag_min_similarity if min_similarity is None else min_similarity
    rpc_name, map_row = _resolve_table_version()
    rows = _call_search_rpc(
        rpc_name, query_embedding, search_query, match_count, threshold
    )
    return [map_row(row) for row in rows]


def search_terms(search_query: str) -> list[str]:
    """어휘 검색 낱말 = 질문 낱말 + 한 글자 작물의 조사 붙은 꼴(조 → 조는·조의…) + 병해충 옛/새 이름
    (적성병 → 붉은별무늬병) + 입말의 문헌 용어(거름 → 시비·비료). 벡터 쪽 글은 그대로 둔다."""
    terms = lexical_terms(search_query)
    for extra in one_char_crop_forms(search_query) + pest_aliases(search_query) + colloquial_aliases(search_query):
        if extra not in terms:
            terms.append(extra)
    return terms[: MAX_TERMS + 8]


def _search_rrf(query_embedding: list[float], search_query: str, match_count: int) -> list[dict]:
    """RRF 하이브리드 RPC — 벡터 순위와 어휘 순위를 합쳐 rrf_score 순으로 돌려준다."""
    pool.ensure_safe_identifier(RRF_RPC_V3)
    rows = pool.execute(
        f"SELECT * FROM {RRF_RPC_V3}"
        "(query_embedding := %s::vector, lexical_terms := %s::text[], query_text := %s,"
        " match_count := %s, vector_candidates := %s, lexical_candidates := %s, rrf_k := %s)",
        (
            pool.to_vector_literal(query_embedding),
            search_terms(search_query),
            search_query,
            match_count,
            RRF_VECTOR_CANDIDATES,
            RRF_LEXICAL_CANDIDATES,
            RRF_K,
        ),
    )
    _resolved_rpc, map_row = _resolve_table_version()
    return [map_row(_stringify_row_ids(row)) for row in rows]


def _dedupe_by_content(rows: list[dict]) -> list[dict]:
    """같은 본문(공백 정규화)이 여러 조각으로 들어간 경우 첫 행만 남긴다.

    v3 코퍼스에는 같은 내용 조각이 1,625개 더 있다(같은 PDF 두 판본·반복 표). 그대로면
    리랭크 후 상위 10개 자리를 같은 글이 나눠 갖는다.
    """
    seen: set[str] = set()
    kept: list[dict] = []
    for row in rows:
        key = " ".join(str(row.get("content") or "").split())
        if key in seen:
            continue
        seen.add(key)
        kept.append(row)
    return kept


# -- 작물 일치 후보 앞당기기 (2026-10-06) -----------------------------------------------
# '수수 병해충'·'복숭아 거름'처럼 작물 + 일반 낱말 질문은, 일반 낱말이 흔해 그 작물 책의 해당 장이
# 후보 40 밖(어휘 65위 등)으로 밀렸다. 후보를 넓게(CROP_POOL) 받아 질문의 작물이 조각의 crop 태그·
# 머리말·문서명에 있는 조각을 앞에 최대 CROP_FRONT 개 세우고 나머지는 원래 순서로 채운다.
# 운영 표 평가: 약한 질문 16개 리랭크 최고점 5.94→7.56, 기존 질문 300 Hit@10 0.760→0.773(잃음 7·얻음 11).
# 한 글자 작물(감 탄저병·배 거름)도 lexical.one_char_crops 로 같이 앞당긴다(10-06 iter5).
CROP_POOL = 120
CROP_FRONT = 28
# 작물 목록에 넣을 최소 태그 수 — 태깅이 잘못 붙인 '산도'(2)·'퇴비'(2)·'칼리'(1) 같은 낱말을 거른다
# (실제 작물은 가장 드문 아보카도도 20). '작물'은 모든 질문에 걸리는 일반 낱말이라 뺀다.
CROP_MIN_TAGS = 10
_CROP_STOP = {"작물"}
_CROP_VOCAB: list[str] | None = None


def _crop_vocab() -> list[str]:
    """코퍼스 crop 태그 중 CROP_MIN_TAGS번 이상 쓰인 2~6자 한글 이름(긴 것부터). 첫 호출 때 한 번 읽어 둔다."""
    global _CROP_VOCAB
    if _CROP_VOCAB is None:
        import re

        rows = pool.execute(
            "select c from (select unnest(crop) as c from chunks_recursive_v3) s group by c having count(*) >= %s",
            (CROP_MIN_TAGS,),
        )
        names = {str(r["c"]) for r in rows if r.get("c")} - _CROP_STOP
        _CROP_VOCAB = sorted((n for n in names if 2 <= len(n) <= 6 and re.fullmatch(r"[가-힣]+", n)), key=len, reverse=True)
    return _CROP_VOCAB


def crops_in_query(text: str, vocab: list[str] | None = None) -> list[str]:
    """질문에 나온 작물 이름(긴 이름 먼저, 찾은 자리는 지워 '배추' 안의 '배' 같은 겹침을 막는다)."""
    rest = text or ""
    found: list[str] = []
    for name in vocab if vocab is not None else _crop_vocab():
        if name in rest:
            found.append(name)
            rest = rest.replace(name, " ")
    return found


def _crop_front(rows: list[dict], crops: list[str], match_count: int) -> list[dict]:
    # 한 글자 작물(감·배·조…)은 글자 포함으로 보면 감귤·감자·배추까지 걸린다 → crop 태그 정확 일치나
    # 문서명 '_감_' 꼴만 본다. 두 글자 이상은 태그·머리말·문서명 포함으로 본다.
    long_crops = [c for c in crops if len(c) >= 2]
    short_crops = [c for c in crops if len(c) == 1]

    def matches(row: dict) -> bool:
        tags = row.get("crop") or []
        title = row.get("source_title") or ""
        if any(c in tags or f"_{c}_" in title for c in short_crops):
            return True
        hay = " ".join([" ".join(tags), row.get("context_header") or "", title])
        return any(c in hay for c in long_crops)

    front = [r for r in rows if matches(r)][:CROP_FRONT]
    ids = {id(r) for r in front}
    return (front + [r for r in rows if id(r) not in ids])[:match_count]


def retrieve_candidates(query: str, match_count: int = 40, search_query: str | None = None) -> list[dict]:
    """RRF 검색 후보(리랭크 전). 유사도 하한을 걸지 않는다 — 거르기는 리랭크 점수로 한다.

    search_query 가 있으면(대화 맥락을 채운 검색용 질문) 그것으로 검색하고, 없으면 원문.
    운영 평가(2026-10-05)에서 동의어 덧붙이기(expand_agri_query)는 RRF에서 이득이 없어
    쓰지 않는다. 실패는 빈 목록 — 검색 장애로 챗이 죽으면 안 된다.
    """
    text = (search_query or query or "").strip()
    if not text:
        return []
    try:
        query_embedding = embed_texts([text])[0]
        try:
            crops = crops_in_query(text) + one_char_crops(text)
        except Exception:  # 작물 목록을 못 읽어도 검색은 계속한다
            logger.warning("작물 목록 읽기 실패 — 작물 앞당기기 없이 검색", exc_info=True)
            crops = []
        if not crops:
            return _dedupe_by_content(_search_rrf(query_embedding, text, match_count))
        rows = _dedupe_by_content(_search_rrf(query_embedding, text, max(match_count, CROP_POOL)))
        return _crop_front(rows, crops, match_count)
    except Exception:
        logger.exception("검색 실패(rrf)")
        return []


def retrieve(query: str, match_count: int = 5, min_similarity: float | None = None) -> list[dict]:
    """질문을 임베딩하고 설정된 RAG 코퍼스에서 관련 청크를 검색한다.

    한국 자료 전용 DB(`documents` / `chunks_recursive*`)만 조회한다. 과거
    `chat_rag_backend=mixed`(해외 요약 청크) 경로는 원본 테이블 삭제로 제거됐다 —
    설정값이 남아 있어도 동일하게 국내 검색만 수행한다.

    테이블 버전은 `settings.rag_table_version`(v1 기본, 라이브는 v3)로 고른다.
    v3에서는 동일한 검색·필터 로직에 context_header/section_path/topic/crop/
    trust_level/source_url/source_title 메타데이터가 각 청크에 추가로 실려 온다.

    Returns:
        list of {id, document_id, content, page_start, page_end, similarity, ...}
        (v3: + context_header, section_path, topic, crop, trust_level, source_url,
        source_title, title)
    """
    try:
        search_query = expand_agri_query(query)
        query_embedding = embed_texts([search_query])[0]
        threshold = settings.chat_rag_min_similarity if min_similarity is None else min_similarity
        return _search_legacy(query_embedding, search_query, match_count, min_similarity=threshold)
    except Exception:
        logger.exception("검색 실패")
        return []
