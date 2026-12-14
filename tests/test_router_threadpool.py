"""대시보드 계열 라우터의 이벤트루프 블로킹 방지 가드.

이 라우터들은 내부에서 동기 `requests` 기반 클라이언트(kamis/nongsaro/기상 등)를
호출한다. 핸들러가 `async def`면 그 동기 호출이 이벤트루프를 세워 업스트림
지연(예: 2026-07 KAMIS 해외 차단 때 35s)이 전체 사용자에게 전파된다.
동기 작업 핸들러는 `def`로 선언해 FastAPI가 스레드풀에서 돌리게 한다.
(2026-07-22 리팩토링 A1 — 뉴스 발행 제거 후 async 예외 핸들러 없음)
"""
import inspect

from fastapi.routing import APIRoute

from backend.routers import dashboard, organic, soil_score


def _iter_endpoints(router):
    for route in router.routes:
        if isinstance(route, APIRoute):
            yield route.endpoint


def test_sync_work_endpoints_run_in_threadpool():
    offenders = []
    for module in (dashboard, organic, soil_score):
        for endpoint in _iter_endpoints(module.router):
            if inspect.iscoroutinefunction(endpoint):
                offenders.append(f"{module.__name__}.{endpoint.__name__}")
    assert not offenders, (
        "동기 작업 핸들러가 async로 선언돼 이벤트루프를 블로킹할 수 있습니다: "
        + ", ".join(offenders)
    )
