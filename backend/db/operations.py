"""documents 테이블 CRUD — psycopg 직결 SQL.

uuid 컬럼은 ::text 로 캐스팅해 문자열로 반환한다 — SSE json.dumps·프론트 직렬화가
문자열 id를 전제로 한다.
"""


from backend.db import pool

# select * 계약 — documents 의 전체 공개 컬럼 (id 는 문자열로).
_DOCUMENT_COLUMNS = "id::text AS id, filename, title, total_pages, storage_path, ingested_at, metadata"


def get_documents_by_ids(document_ids: list[str]) -> dict[str, dict]:
    """document_id → 메타데이터(filename, metadata, ...) 매핑을 일괄 조회한다."""
    if not document_ids:
        return {}
    unique_ids = [str(document_id) for document_id in set(document_ids)]
    rows = pool.execute(
        "SELECT id::text AS id, filename, title, metadata, storage_path "
        "FROM documents WHERE id = ANY(%s::uuid[])",
        (unique_ids,),
    )
    return {row["id"]: row for row in rows}


def list_searched_documents() -> list[dict]:
    """챗 문헌 검색이 실제로 찾는 문서 목록(`chunks_recursive_v3`의 문서별 한 줄, 사이트 안내 목록용).

    legacy `documents` 표는 2026-10 보강(209권)을 모르고, 검색하지 않는 노트·같은 책 다른 파일이 섞여 있어
    안내 목록이 실제 검색 대상과 어긋났다. source_title 은 pdf_map 키라 `/api/pdf/<source_title>`로 바로 열린다.
    """
    return pool.execute(
        "SELECT document_id::text AS id, source_title AS filename, "
        "max(coalesce(page_end, page_start)) AS total_pages, min(doc_year) AS doc_year, "
        "min(created_at) AS ingested_at "
        "FROM chunks_recursive_v3 GROUP BY document_id, source_title"
    )
