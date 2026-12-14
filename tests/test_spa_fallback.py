from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.main import SPAFallbackMiddleware


def make_client(frontend_dist: Path) -> TestClient:
    inner = FastAPI()

    @inner.get('/api/ping')
    async def ping():
        return {'ok': True}

    return TestClient(SPAFallbackMiddleware(inner, frontend_dist))


def test_spa_routes_return_index_for_head_requests(tmp_path: Path):
    dist = tmp_path / 'dist'
    dist.mkdir()
    (dist / 'index.html').write_text('<!doctype html><title>ORFA</title>', encoding='utf-8')

    client = make_client(dist)

    response = client.head('/fertilizer')

    assert response.status_code == 200
    assert response.headers['cache-control'] == 'no-cache'
    assert response.headers['content-type'].startswith('text/html')
    assert response.text == ''


def test_spa_fallback_still_leaves_api_routes_to_backend(tmp_path: Path):
    dist = tmp_path / 'dist'
    dist.mkdir()
    (dist / 'index.html').write_text('<!doctype html><title>ORFA</title>', encoding='utf-8')

    client = make_client(dist)

    response = client.get('/api/ping')

    assert response.status_code == 200
    assert response.json() == {'ok': True}


def test_spa_fallback_blocks_encoded_path_traversal(tmp_path: Path):
    dist = tmp_path / 'dist'
    dist.mkdir()
    (dist / 'index.html').write_text('<!doctype html><title>ORFA</title>', encoding='utf-8')
    (tmp_path / 'secret.txt').write_text('SECRET', encoding='utf-8')

    client = make_client(dist)

    traversal_paths = [
        '/%2e%2e/secret.txt',
        '/%2E%2E/secret.txt',
        '/..%2Fsecret.txt',
        '/%252e%252e/secret.txt',
    ]
    for path in traversal_paths:
        response = client.get(path)

        assert response.status_code == 404
        assert response.text != 'SECRET'


def test_geojson_is_served_as_json_so_proxy_compresses_it(tmp_path: Path):
    # 지도 바탕 경계 파일이 application/octet-stream이면 Caddy encode가 압축하지 않는다(약 400KB 그대로)
    dist = tmp_path / 'dist'
    (dist / 'geo').mkdir(parents=True)
    (dist / 'index.html').write_text('<!doctype html><div id="root"></div>', encoding='utf-8')
    (dist / 'geo' / 'sigungu.geojson').write_text('{"type":"FeatureCollection","features":[]}', encoding='utf-8')

    response = make_client(dist).get('/geo/sigungu.geojson')

    assert response.status_code == 200
    assert response.headers['content-type'].startswith('application/geo+json')
