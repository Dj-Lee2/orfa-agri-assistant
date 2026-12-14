"""ORFA 영농 지원 서비스 - FastAPI 통합 엔트리포인트."""
# ruff: noqa: E402

import mimetypes
import os
import sys
from pathlib import Path, PurePosixPath
from urllib.parse import unquote

# 프로젝트 루트를 sys.path에 추가 (backend 패키지 import 지원)
PROJECT_ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from dotenv import load_dotenv
load_dotenv(Path(__file__).parent / ".env")

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.responses import FileResponse, PlainTextResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from backend.config import settings
from backend.api import price_store
from backend.auth.session import SessionCookieMigrationMiddleware
from backend.routers import calendar, chat, dashboard, organic, scienceon, soil_score
from backend.security import csp
from backend.security.body_size_limit import BodySizeLimitMiddleware
from backend.security.rate_limit import RateLimitMiddleware

# API 문서(/docs·/redoc·/openapi.json)는 기본으로 끈다 — 공개 운영에서 전체 경로·입력 명세를 내보이지 않는다.
# 로컬에서 볼 때만 ORFA_API_DOCS=1.
_API_DOCS_ENABLED = os.getenv("ORFA_API_DOCS", "").strip().lower() in ("1", "true", "yes")

app = FastAPI(
    title="ORFA 영농 지원 서비스",
    description="유기농업 자료와 농업 데이터를 제공하는 영농 지원 API",
    docs_url="/docs" if _API_DOCS_ENABLED else None,
    redoc_url="/redoc" if _API_DOCS_ENABLED else None,
    openapi_url="/openapi.json" if _API_DOCS_ENABLED else None,
)

# Gzip 압축 (1KB 이상 응답 압축)
app.add_middleware(GZipMiddleware, minimum_size=1000)

# JSON/multipart 과대 요청은 endpoint body parsing 전에 차단한다.
app.add_middleware(
    BodySizeLimitMiddleware,
    default_limit=settings.orfa_max_request_body_bytes,
    path_limits={
        "/api/audio/transcribe": settings.orfa_max_audio_request_body_bytes,
        csp.CSP_REPORT_PATH: csp.CSP_REPORT_MAX_BYTES,
    },
)

# https 브라우저의 옛 세션 쿠키(orfa_session)를 같은 토큰의 __Host-orfa_session으로 옮긴다(backend/auth/session.py).
app.add_middleware(SessionCookieMigrationMiddleware)

# Starlette는 나중에 등록한 middleware를 바깥쪽에서 먼저 실행한다.
# Rate limit 거부는 request body를 읽기 전에 수행해야 한다.
app.add_middleware(RateLimitMiddleware)

DEFAULT_CORS_ORIGINS = ("http://localhost:5173", "http://127.0.0.1:5173")
CORS_METHODS = ("GET", "POST", "PATCH", "DELETE", "OPTIONS")
CORS_HEADERS = (
    "Authorization",
    "Content-Type",
    "X-Orfa-Admin-Token",
    "X-Orfa-Ingest-Secret",
    "X-Orfa-Session",
)


def _configured_cors_origins(raw_origins: str = "") -> list[str]:
    raw = raw_origins or settings.orfa_cors_origins
    configured = [origin.strip() for origin in raw.split(",") if origin.strip()]
    return configured or list(DEFAULT_CORS_ORIGINS)


# CORS (개발 환경 + ORFA_CORS_ORIGINS로 명시한 외부 프론트만 허용)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_configured_cors_origins(),
    allow_credentials=True,
    allow_methods=list(CORS_METHODS),
    allow_headers=list(CORS_HEADERS),
)

# 라우터 등록
app.include_router(dashboard.router)
app.include_router(chat.router)
app.include_router(organic.router)
app.include_router(soil_score.router)
app.include_router(calendar.router)
app.include_router(scienceon.router)
app.include_router(csp.router)


def _configured_secret(name: str) -> bool:
    value = os.getenv(name, "").strip()
    return bool(value) and "여기에" not in value and "YOUR_" not in value.upper()


@app.get("/api/health")
async def health():
    # status는 컨테이너 생존 판정(HEALTHCHECK)이라 스냅샷 상태와 묶지 않는다. 스냅샷은 따로 보고해
    # 배포 점검·아침 점검이 '권한 때문에 못 읽음'(2026-10-01 장애)을 바로 잡게 한다.
    snapshots = price_store.snapshot_readability()
    return {
        "status": "ok",
        "has_data_go_kr_key": _configured_secret("DATA_GO_KR_API_KEY"),
        "has_openai_key": _configured_secret("OPENAI_API_KEY"),
        "has_database_url": _configured_secret("DATABASE_URL"),
        "has_kamis_key": _configured_secret("KAMIS_CERT_KEY"),
        "has_kamis_id": _configured_secret("KAMIS_CERT_ID"),
        "snapshots": snapshots,
        "snapshots_ok": all(state == "ok" for state in snapshots.values()),
    }


# 프로덕션: React SPA 서빙
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"
# 지도 바탕 경계(.geojson, 약 400KB)가 application/octet-stream으로 나가 압축(Caddy encode)에서 빠졌다 — JSON 형식으로 알려 gzip/zstd로 보낸다.
mimetypes.add_type("application/geo+json", ".geojson")
SPA_FALLBACK_METHODS = {"GET", "HEAD"}
SPA_FALLBACK_EXCLUDED_PREFIXES = ("/docs", "/openapi")
SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "SAMEORIGIN",
    "Permissions-Policy": "camera=(), microphone=(self), geolocation=()",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
}


class SPAFallbackMiddleware:
    """API 라우트에 매칭되지 않는 SPA 문서 요청을 index.html로 폴백.
    정적 파일에는 장기 캐시 헤더를 추가한다."""

    def __init__(self, app: ASGIApp, frontend_dist: Path = FRONTEND_DIST):
        self.app = app
        self.frontend_dist = frontend_dist
        self.frontend_dist_resolved = frontend_dist.resolve()
        # CSP는 막는 모드(2026-11-28부터, 위반은 막고 보고도 받음). 되돌리는 법: docs/OPERATIONS-VPS.md 'CSP 보고 읽기'.
        self.csp = csp.IndexHtmlCsp(frontend_dist / "index.html")

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] == "http":
            path = scope["path"]
            method = scope["method"]
            if path.startswith("/api/"):
                await self.app(scope, receive, self._send_with_security_headers(send))
                return

            secure_send = self._send_with_security_headers(send, self.csp.headers)

            file_path, unsafe_path = self._resolve_static_file(path)
            if unsafe_path:
                response = PlainTextResponse("Not found", status_code=404)
                await response(scope, receive, secure_send)
                return
            if file_path and file_path.is_file():
                # 해시된 파일(assets/)은 1년 캐시, 나머지는 no-cache
                if "/assets/" in path:
                    headers = {"Cache-Control": "public, max-age=31536000, immutable"}
                else:
                    headers = {"Cache-Control": "no-cache"}
                response = FileResponse(str(file_path), headers=headers)
                await response(scope, receive, secure_send)
                return

            if method in SPA_FALLBACK_METHODS and not path.startswith(SPA_FALLBACK_EXCLUDED_PREFIXES):
                response = FileResponse(
                    str(self.frontend_dist / "index.html"),
                    headers={"Cache-Control": "no-cache"},
                )
                await response(scope, receive, secure_send)
                return
        await self.app(scope, receive, send)

    def _resolve_static_file(self, path: str) -> tuple[Path | None, bool]:
        """Resolve a browser path to `frontend/dist` without allowing traversal."""
        decoded = path
        for _ in range(3):
            next_decoded = unquote(decoded)
            if next_decoded == decoded:
                break
            decoded = next_decoded

        normalized = decoded.replace("\\", "/").lstrip("/")
        if any(part == ".." for part in PurePosixPath(normalized).parts):
            return None, True

        candidate = (self.frontend_dist_resolved / normalized).resolve()
        try:
            candidate.relative_to(self.frontend_dist_resolved)
        except ValueError:
            return None, True
        return candidate, False

    @staticmethod
    def _send_with_security_headers(send: Send, html_headers=None) -> Send:
        """공통 보안 헤더 + (HTML 문서 응답에만) CSP·Reporting-Endpoints·COOP."""

        async def send_with_security_headers(message):
            if message["type"] == "http.response.start":
                raw_headers = list(message.get("headers", []))
                existing_headers = {key.lower() for key, _ in raw_headers}
                extra = dict(SECURITY_HEADERS)
                content_type = next((value for key, value in raw_headers if key.lower() == b"content-type"), b"")
                if html_headers is not None and content_type.lower().startswith(b"text/html"):
                    extra.update(html_headers())
                for key, value in extra.items():
                    encoded_key = key.lower().encode("latin-1")
                    if encoded_key not in existing_headers:
                        raw_headers.append((key.encode("latin-1"), value.encode("latin-1")))
                message = {**message, "headers": raw_headers}
            await send(message)

        return send_with_security_headers


if FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIST / "assets")), name="assets")
    app = SPAFallbackMiddleware(app, FRONTEND_DIST)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("backend.main:app", host="0.0.0.0", port=8000, reload=True)
