"""대시보드 DB 조회 경로(psycopg 직결 전환) — documents 목록·작물/병해충 SQL 계약."""

from backend.api import crop_db, pest_db
from backend.db import pool
from backend.routers import dashboard


class _CapturingDB:
    def __init__(self, responses: list[list[dict]]):
        self.responses = list(responses)
        self.calls: list[tuple[str, tuple]] = []

    def execute(self, query, params=None):
        self.calls.append((query, tuple(params or ())))
        return self.responses.pop(0) if self.responses else []


def test_api_documents_lists_searched_corpus_documents(monkeypatch):
    db = _CapturingDB([
        [
            {"id": "doc-2", "filename": "농업기술길잡이_고추_2020.pdf", "total_pages": 320, "doc_year": 2020,
             "ingested_at": "2026-10-06T00:00:00Z"},
            {"id": "doc-1", "filename": "2008 당근 유기재배 매뉴얼.PDF", "total_pages": 60, "doc_year": 2008,
             "ingested_at": "2026-04-11T00:00:00Z"},
        ]
    ])
    monkeypatch.setattr(pool, "execute", db.execute)

    payload = dashboard.api_documents()

    query = db.calls[0][0]
    assert "FROM chunks_recursive_v3" in query  # 챗이 실제로 검색하는 문헌과 같은 목록
    assert "GROUP BY document_id, source_title" in query
    docs = payload["documents"]
    assert [d["filename"] for d in docs] == ["2008 당근 유기재배 매뉴얼.PDF", "농업기술길잡이_고추_2020.pdf"]
    assert docs[1]["title"] == "농업기술길잡이 고추 (2020)"
    assert docs[1]["total_pages"] == 320
    assert docs[0]["metadata"] == {"document_type": "pdf"}
    assert set(docs[0]) == {"id", "filename", "title", "total_pages", "ingested_at", "kind", "metadata"}
    assert [d["kind"] for d in docs] == ["organic", "general"]


def test_display_title_strips_extension_and_underscores():
    assert dashboard._display_title("농업기술길잡이_(10권) 관상화목류_2025.pdf") == "농업기술길잡이 (10권) 관상화목류 (2025)"
    assert dashboard._display_title("유기농 쌀 생산 2015.PDF") == "유기농 쌀 생산 (2015)"
    assert dashboard._display_title("감귤유기재배 매뉴얼(2017년 증보판).PDF") == "감귤유기재배 매뉴얼(2017년 증보판)"


def test_crop_list_filters_and_paginates_with_bound_params(monkeypatch):
    db = _CapturingDB([
        [{"total": 7}],
        [{"id": 1, "crop_name": "벼", "variety_name": "오대", "summary": "", "sections": []}],
    ])
    monkeypatch.setattr(pool, "execute", db.execute)

    result = crop_db.get_crop_list(crop="벼", query="오대", page=2, page_size=5)

    count_query, count_params = db.calls[0]
    assert "count(*)" in count_query
    assert count_params == ("벼", "%오대%", "%오대%", "%오대%")
    page_query, page_params = db.calls[1]
    assert "LIMIT %s OFFSET %s" in page_query
    assert "registered_at" in page_query
    assert page_params[-2:] == (5, 5)
    assert result["total"] == 7
    assert result["items"][0]["crop_name"] == "벼"
    assert result["data_date"] == "2019-09-25"
    assert result["is_historical"] is True
    assert "농림수산식품교육문화정보원" in result["source"]


def test_pest_categories_dedupe_and_sort(monkeypatch):
    db = _CapturingDB([
        [{"crop_name": "상추"}, {"crop_name": "고추"}, {"crop_name": None}, {"crop_name": ""}],
    ])
    monkeypatch.setattr(pool, "execute", db.execute)

    result = pest_db.get_crop_names()

    assert result["status"] == "ok"
    assert result["crops"] == ["고추", "상추"]
    assert result["data_date"] == "2019-09-25"
    assert result["is_historical"] is True
    assert "최신 자료" in result["notice"]
