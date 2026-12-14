import pytest

from scripts import smoke_scienceon_live as smoke


class _Response:
    def __init__(self, status_code=200, payload=None, headers=None):
        self.status_code = status_code
        self._payload = payload or {}
        self.headers = headers or {}

    def json(self):
        return self._payload


class _Session:
    def __init__(self, *, forbidden=False, raw_reference=False, report_status=200):
        self.calls = []
        self.forbidden = forbidden
        self.raw_reference = raw_reference
        self.report_status = report_status

    def get(self, url, *, params=None, timeout=None):
        self.calls.append((url, params, timeout))
        if url.endswith('/api/session'):
            return _Response(payload={'status': 'ok'})
        if url.endswith('/api/scienceon/search'):
            assert params is not None
            material_type = params['material_type']
            if material_type == 'report' and self.report_status != 200:
                return _Response(status_code=self.report_status, payload={'status': 'error'})
            token = 'a' * 32 if material_type == 'article' else 'b' * 32
            item = {
                'material_type': material_type,
                'document_type': 'national_rd_report' if material_type == 'report' else 'domestic_article',
                'title': '검증 자료',
                'detail_url': f'/api/scienceon/detail/{token}',
            }
            if self.forbidden:
                item['CN'] = 'INTERNAL'
            if self.raw_reference:
                item['source_url'] = 'https://scienceon.kisti.re.kr/detail?dbt=JAKO&cn=JAKO202600000000001'
            return _Response(payload={
                'status': 'ok',
                'material_type': material_type,
                'query': '토양',
                'page': 1,
                'limit': 1,
                'total_count': 1,
                'items': [item],
                'facets': {
                    'scope': 'page',
                    'document_types': [{'value': item['document_type'], 'count': 1}],
                    'published_years': [],
                    'sources': [],
                },
            })
        if '/api/scienceon/detail/' in url:
            return _Response(payload={
                'status': 'ok',
                'material_type': 'report' if url.endswith('b' * 32) else 'article',
                'document_type': 'national_rd_report' if url.endswith('b' * 32) else 'domestic_article',
                'title': '상세 자료',
                'related_documents': {'total_count': 0, 'truncated': False, 'items': []},
                'citing_documents': {'total_count': 0, 'truncated': False, 'items': []},
                'reference_documents': {'total_count': 0, 'truncated': False, 'items': []},
            })
        raise AssertionError(f'unexpected URL: {url}')


def test_live_scienceon_smoke_checks_both_material_types_and_details():
    session = _Session()

    result = smoke.run_smoke(session, 'https://www.orfa.shop', timeout_seconds=7)

    assert result == {'article_items': 1, 'report_items': 1, 'details': 2}
    assert [call[1].get('material_type') for call in session.calls if call[1]] == ['article', 'report']
    assert all(call[2] == 7 for call in session.calls)


def test_live_scienceon_smoke_rejects_internal_provider_fields():
    with pytest.raises(smoke.SmokeFailure, match='forbidden'):
        smoke.run_smoke(_Session(forbidden=True), 'https://www.orfa.shop', retry_delay=0)


def test_live_scienceon_smoke_rejects_internal_provider_values_and_urls():
    with pytest.raises(smoke.SmokeFailure, match='internal provider reference'):
        smoke.run_smoke(_Session(raw_reference=True), 'https://www.orfa.shop', retry_delay=0)


@pytest.mark.parametrize('key', ['CN', 'clientId', 'access_token', 'refreshToken'])
def test_forbidden_key_detection_covers_provider_key_styles(key):
    assert smoke._forbidden_keys({key: 'hidden'})


def test_live_scienceon_smoke_fails_closed_on_non_200_provider_path():
    # 일시 장애 코드(503)라도 3번 모두 실패하면 실패 — 배포는 롤백된다
    session = _Session(report_status=503)
    with pytest.raises(smoke.SmokeFailure, match='report search status=503'):
        smoke.run_smoke(session, 'https://www.orfa.shop', retry_delay=0)
    report_calls = [c for c in session.calls if c[1] and c[1].get('material_type') == 'report']
    assert len(report_calls) == smoke.RETRY_ATTEMPTS


def test_live_scienceon_smoke_does_not_retry_client_errors():
    session = _Session(report_status=404)
    with pytest.raises(smoke.SmokeFailure, match='report search status=404'):
        smoke.run_smoke(session, 'https://www.orfa.shop', retry_delay=0)
    assert len([c for c in session.calls if c[1] and c[1].get('material_type') == 'report']) == 1


class _FlakySession(_Session):
    """처음 n번은 상세 요청이 502(또는 연결 끊김), 그다음부터 정상."""

    def __init__(self, failures, mode='502'):
        super().__init__()
        self.failures = failures
        self.mode = mode

    def get(self, url, *, params=None, timeout=None):
        if '/api/scienceon/detail/' in url and self.failures > 0:
            self.failures -= 1
            self.calls.append((url, params, timeout))
            if self.mode == 'timeout':
                raise smoke.requests.Timeout('slow upstream')
            return _Response(status_code=502, payload={'status': 'error'})
        return super().get(url, params=params, timeout=timeout)


def test_live_scienceon_smoke_retries_transient_upstream_errors(capsys):
    session = _FlakySession(failures=2)
    result = smoke.run_smoke(session, 'https://www.orfa.shop', retry_delay=0)
    assert result == {'article_items': 1, 'report_items': 1, 'details': 2}
    assert capsys.readouterr().out.count('SCIENCEON_SMOKE_RETRY') == 2


def test_live_scienceon_smoke_retries_timeouts_then_fails_closed():
    assert smoke.run_smoke(_FlakySession(failures=1, mode='timeout'), 'https://www.orfa.shop', retry_delay=0)
    with pytest.raises(smoke.SmokeFailure, match='after 3 attempts: Timeout'):
        smoke.run_smoke(_FlakySession(failures=9, mode='timeout'), 'https://www.orfa.shop', retry_delay=0)


def test_retry_never_masks_contract_failures():
    # 노출 검사는 재시도 대상이 아니다(200 응답의 내용 문제)
    with pytest.raises(smoke.SmokeFailure, match='forbidden'):
        smoke.run_smoke(_Session(forbidden=True), 'https://www.orfa.shop', retry_delay=0)
