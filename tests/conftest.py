import pytest


@pytest.fixture(autouse=True)
def _disable_price_store_by_default(monkeypatch):
    """테스트 기본값: 가격 스냅샷 저장소 경로 차단.

    실서비스는 스냅샷 우선 서빙이지만, 테스트가 실제 스토리지를 읽으면
    네트워크 의존이 생기고 수집기가 올린 실데이터에 따라 결과가 흔들린다.
    스냅샷 서빙 자체를 검증하는 테스트(test_price_store_serving.py)는
    자체 fixture에서 이 env를 지우고 load_snapshot을 몽키패치한다.
    """
    monkeypatch.setenv("ORFA_PRICE_STORE_DISABLE", "1")
