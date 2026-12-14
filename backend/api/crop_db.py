"""crops 테이블 조회 API (psycopg 직결).
- 작물별/품종별 목록 조회
- 키워드 검색
- 상세 조회
"""
from backend.db import pool
from backend.api.legacy_agri_data import legacy_agri_metadata


def get_crop_list(crop: str = "", query: str = "", page: int = 1, page_size: int = 20) -> dict:
    """작물 목록 조회. 작물 필터 + 키워드 검색 지원."""
    page_size = min(page_size, 100)

    where: list[str] = []
    params: list = []
    if crop:
        where.append("crop_name = %s")
        params.append(crop)
    if query:
        where.append("(variety_name ILIKE %s OR crop_name ILIKE %s OR summary ILIKE %s)")
        pattern = f"%{query}%"
        params.extend([pattern, pattern, pattern])
    where_sql = f" WHERE {' AND '.join(where)}" if where else ""

    count_rows = pool.execute(f"SELECT count(*) AS total FROM crops{where_sql}", params)
    total = count_rows[0]["total"] if count_rows else 0

    offset = (page - 1) * page_size
    # 한글은 바이트(C) 순서가 가나다순이다 — DB 기본 en_US 정렬은 한 글자 이름을 앞으로 모아 순서가 뒤섞였다(2026-11)
    items = pool.execute(
        "SELECT id, crop_name, variety_name, summary, sections, registered_at FROM crops"
        f'{where_sql} ORDER BY crop_name COLLATE "C", variety_name COLLATE "C", id LIMIT %s OFFSET %s',
        [*params, page_size, offset],
    )

    return {
        "status": "ok",
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
        **legacy_agri_metadata(),
    }


def get_crop_detail(crop_id: int) -> dict:
    """작물 상세 조회."""
    rows = pool.execute("SELECT * FROM crops WHERE id = %s", (crop_id,))

    if not rows:
        return {"status": "error", "message": "해당 작물 정보를 찾을 수 없습니다."}

    return {"status": "ok", "item": rows[0], **legacy_agri_metadata()}


def get_crop_categories() -> dict:
    """등록된 작물명 목록 (필터용)."""
    rows = pool.execute("SELECT DISTINCT crop_name FROM crops")

    crops = sorted(row["crop_name"] for row in rows if row["crop_name"])
    return {"status": "ok", "crops": crops, **legacy_agri_metadata()}
