import base64
import hashlib
import json
import logging
import os
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.main import SPAFallbackMiddleware
from backend.security import csp
from backend.security.body_size_limit import BodySizeLimitMiddleware
from backend.security.rate_limit import (
    DEFAULT_RATE_LIMIT_RULES,
    InMemoryRateLimiter,
    RateLimitMiddleware,
)

INLINE_A = "try { if (localStorage.getItem('orfa.sidebar.open') === '0') document.documentElement.classList.add('orfa-sidebar-closed') } catch (e) {}"
INLINE_B = "(function(){var m={\"/map\":[\"/assets/a.js\"]};})()"
INDEX_HTML = f"""<!doctype html>
<html lang="ko"><head>
<title>ORFA</title>
<script>{INLINE_B}</script>
<style>html{{background:#f3f5f9}}</style>
<script>{INLINE_A}</script>
<script type="module" crossorigin src="/assets/index-abc.js"></script>
</head><body><div id="root"></div></body></html>
"""


def _sha(text: str) -> str:
    return base64.b64encode(hashlib.sha256(text.encode("utf-8")).digest()).decode("ascii")


def make_dist(tmp_path: Path, html: str = INDEX_HTML) -> Path:
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text(html, encoding="utf-8")
    (dist / "assets" / "index-abc.js").write_text("console.log(1)", encoding="utf-8")
    return dist


def make_client(dist: Path) -> TestClient:
    inner = FastAPI()
    inner.include_router(csp.router)

    @inner.get("/api/ping")
    async def ping():
        return {"ok": True}

    return TestClient(SPAFallbackMiddleware(inner, dist))


def test_inline_script_hashes_cover_every_inline_script_and_skip_external():
    assert csp.inline_script_hashes(INDEX_HTML) == [_sha(INLINE_B), _sha(INLINE_A)]
    # CRLF는 브라우저 파서가 LF로 바꾼 뒤 해시한다.
    assert csp.inline_script_hashes("<script>a\r\nb</script>") == [_sha("a\nb")]


def test_html_document_gets_enforced_csp_with_hashes(tmp_path: Path):
    client = make_client(make_dist(tmp_path))

    for path in ("/", "/chat", "/map", "/weather", "/materials", "/research", "/index.html"):
        response = client.get(path)
        assert response.status_code == 200
        policy = response.headers["content-security-policy"]
        assert "content-security-policy-report-only" not in response.headers  # 보고 모드 아님(막는 모드)
        assert f"'sha256-{_sha(INLINE_A)}'" in policy
        assert f"'sha256-{_sha(INLINE_B)}'" in policy
        directives = {part.split(" ", 1)[0]: part for part in policy.split("; ")}
        assert directives["default-src"] == "default-src 'self'"
        assert directives["object-src"] == "object-src 'none'"
        assert directives["base-uri"] == "base-uri 'none'"
        assert directives["frame-ancestors"] == "frame-ancestors 'self'"
        assert directives["form-action"] == "form-action 'self'"
        assert directives["connect-src"] == "connect-src 'self' https://tiles.openfreemap.org"
        assert directives["worker-src"] == "worker-src 'self' blob:"
        assert directives["report-uri"] == "report-uri /api/csp-report"
        assert directives["report-to"] == "report-to csp-endpoint"
        assert "'unsafe-eval'" not in policy
        assert "require-trusted-types-for" not in policy
        assert response.headers["reporting-endpoints"] == 'csp-endpoint="/api/csp-report"'
        assert response.headers["cross-origin-opener-policy"] == "same-origin"
        assert response.headers["x-content-type-options"] == "nosniff"


def test_csp_is_not_added_to_api_or_static_assets(tmp_path: Path):
    client = make_client(make_dist(tmp_path))

    for path in ("/api/ping", "/assets/index-abc.js"):
        response = client.get(path)
        assert response.status_code == 200
        assert "content-security-policy" not in response.headers
        assert "content-security-policy-report-only" not in response.headers
        assert "reporting-endpoints" not in response.headers
        assert response.headers["x-content-type-options"] == "nosniff"


def test_policy_follows_rebuilt_index_html(tmp_path: Path):
    dist = make_dist(tmp_path)
    client = make_client(dist)
    first = client.get("/").headers["content-security-policy"]

    index = dist / "index.html"
    index.write_text(INDEX_HTML.replace(INLINE_B, "console.log('new build')"), encoding="utf-8")
    stat = index.stat()
    os.utime(index, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000_000))

    second = client.get("/").headers["content-security-policy"]
    assert second != first
    new_hash = _sha("console.log('new build')")
    assert f"'sha256-{new_hash}'" in second
    assert f"'sha256-{_sha(INLINE_B)}'" not in second


def test_legacy_csp_report_logs_one_compact_line(tmp_path: Path, caplog):
    client = make_client(make_dist(tmp_path))
    body = {
        "csp-report": {
            "document-uri": "https://www.orfa.shop/chat?secret=1",
            "referrer": "https://example.com/?q=private",
            "violated-directive": "img-src",
            "effective-directive": "img-src",
            "blocked-uri": "https://evil.example.com:8443/pixel.gif?token=abc#frag",
            "disposition": "report",
        }
    }
    with caplog.at_level(logging.WARNING, logger="backend.security.csp"):
        response = client.post(
            "/api/csp-report",
            json=body,
            headers={"content-type": "application/csp-report", "cookie": "orfa_session=v1.x.y"},
        )

    assert response.status_code == 204
    lines = [record.getMessage() for record in caplog.records if record.name == "backend.security.csp"]
    assert lines == ["csp-violation directive=img-src blocked=https://evil.example.com:8443 disposition=report"]
    joined = "\n".join(lines)
    for leaked in ("token", "pixel", "secret", "private", "v1.x.y", "testclient"):
        assert leaked not in joined


def test_reporting_api_batch_logs_each_violation_and_ignores_other_types(tmp_path: Path, caplog):
    client = make_client(make_dist(tmp_path))
    batch = [
        {"type": "csp-violation", "url": "https://www.orfa.shop/map", "body": {
            "effectiveDirective": "script-src-elem", "blockedURL": "inline", "disposition": "report",
            "sample": "alert(document.cookie)"}},
        {"type": "csp-violation", "body": {
            "effectiveDirective": "connect-src", "blockedURL": "wss://x.example.org/socket?id=1",
            "disposition": "enforce"}},
        {"type": "csp-violation", "body": {
            "effectiveDirective": "img-src\nFAKE LOG LINE", "blockedURL": "data:image/png;base64,AAAA",
            "disposition": "report"}},
        {"type": "deprecation", "body": {"id": "x"}},
    ]
    with caplog.at_level(logging.WARNING, logger="backend.security.csp"):
        response = client.post(
            "/api/csp-report",
            content=json.dumps(batch),
            headers={"content-type": "application/reports+json"},
        )

    assert response.status_code == 204
    lines = [record.getMessage() for record in caplog.records if record.name == "backend.security.csp"]
    assert lines == [
        "csp-violation directive=script-src-elem blocked=inline disposition=report",
        "csp-violation directive=connect-src blocked=wss://x.example.org disposition=enforce",
        "csp-violation directive=? blocked=data: disposition=report",
    ]
    assert all("\n" not in line for line in lines)
    assert "document.cookie" not in "".join(lines)


def test_csp_report_rejects_other_content_types_and_bad_json(tmp_path: Path):
    client = make_client(make_dist(tmp_path))

    assert client.post("/api/csp-report", content="x", headers={"content-type": "text/plain"}).status_code == 415
    assert client.post(
        "/api/csp-report", content="{not json", headers={"content-type": "application/csp-report"}
    ).status_code == 400


def test_csp_report_is_size_and_rate_limited():
    inner = FastAPI()
    inner.include_router(csp.router)
    app = BodySizeLimitMiddleware(inner, default_limit=1024 * 1024, path_limits={csp.CSP_REPORT_PATH: csp.CSP_REPORT_MAX_BYTES})
    client = TestClient(app)
    too_big = b"[" + b" " * (csp.CSP_REPORT_MAX_BYTES + 1) + b"]"
    response = client.post("/api/csp-report", content=too_big, headers={"content-type": "application/reports+json"})
    assert response.status_code == 413

    rule = next(rule for rule in DEFAULT_RATE_LIMIT_RULES if rule.name == "csp_report")
    assert rule.identity_mode == "ip" and rule.global_limit
    limited = TestClient(RateLimitMiddleware(inner, limiter=InMemoryRateLimiter()))
    statuses = [
        limited.post("/api/csp-report", json=[], headers={"content-type": "application/reports+json"}).status_code
        for _ in range(rule.limit + 1)
    ]
    assert statuses[:-1] == [204] * rule.limit
    assert statuses[-1] == 429
