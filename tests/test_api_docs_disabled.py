"""운영 기본값에서는 API 문서(/docs·/redoc·/openapi.json)를 내보내지 않는다(2026-11 점검)."""
from fastapi.testclient import TestClient

from backend import main


def test_api_docs_are_off_by_default():
    assert main._API_DOCS_ENABLED is False
    client = TestClient(main.app)

    for path in ("/docs", "/openapi.json"):
        assert client.get(path).status_code == 404, path
    # /redoc은 문서 대신 화면(없는 주소 안내)으로 넘어가거나 404 — 어느 쪽이든 API 명세가 나오지 않는다
    for path in ("/docs", "/redoc", "/openapi.json"):
        body = client.get(path).text.lower()
        assert "swagger" not in body and "redoc" not in body and '"openapi"' not in body, path

    assert client.get("/api/health").status_code == 200
