"""Content-Security-Policy (enforced) for the ORFA SPA document + report sink.

The policy is computed from the ``frontend/dist/index.html`` that is actually
served: every inline ``<script>`` gets a ``'sha256-…'`` source. Hashing at
backend startup (cached by the file's mtime/size) instead of in a Vite plugin
means the hashes can never drift from the served file — no plugin-order issue
with the other ``transformIndexHtml`` post hooks, no extra build artifact to
copy into the image, and a hand-edited/rebuilt index.html is picked up as is.

Reports: browsers POST violations to ``/api/csp-report`` (``report-uri``,
``application/csp-report``) or via the Reporting API (``report-to`` +
``Reporting-Endpoints``, ``application/reports+json``). Each violation becomes
ONE compact WARNING log line ``csp-violation directive=… blocked=… disposition=…``
with only the blocked scheme+host (no paths, query strings, IPs or cookies).
Nothing is stored. Rate/size limits come from RateLimitMiddleware
(``csp_report`` rule) and BodySizeLimitMiddleware (``CSP_REPORT_MAX_BYTES``).
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import re
from pathlib import Path
from threading import Lock
from urllib.parse import urlsplit

from fastapi import APIRouter, Request
from starlette.responses import Response

logger = logging.getLogger(__name__)

CSP_REPORT_PATH = "/api/csp-report"
CSP_REPORT_GROUP = "csp-endpoint"
CSP_REPORT_MAX_BYTES = 64 * 1024
MAX_VIOLATIONS_PER_REPORT = 20

# Third-party hosts the app really talks to at runtime (grep frontend/src):
# MapLibre glyphs + detail vector tiles (EnvMapPage.tsx BASE_STYLE.glyphs, DETAIL_TILES).
CONNECT_HOSTS = ("https://tiles.openfreemap.org",)


def _directives(script_hashes: list[str]) -> list[tuple[str, list[str]]]:
    return [
        ("default-src", ["'self'"]),
        ("script-src", ["'self'", *(f"'sha256-{digest}'" for digest in script_hashes)]),
        # index.html inline <style>, React style={…} attributes, MapLibre/Base UI inline styles.
        ("style-src", ["'self'", "'unsafe-inline'"]),
        # data: = MapLibre/inline SVG icons, blob: = canvas/object URLs. External images are blocked in markdown.
        ("img-src", ["'self'", "data:", "blob:"]),
        ("font-src", ["'self'", "data:"]),
        ("connect-src", ["'self'", *CONNECT_HOSTS]),
        # 답변 읽어주기(TTS)는 받은 mp3를 blob: URL로 재생한다(lib/speech-playback.ts).
        ("media-src", ["'self'", "blob:"]),
        ("worker-src", ["'self'", "blob:"]),
        ("manifest-src", ["'self'"]),
        ("object-src", ["'none'"]),
        ("base-uri", ["'none'"]),
        ("frame-ancestors", ["'self'"]),
        ("form-action", ["'self'"]),
        ("report-uri", [CSP_REPORT_PATH]),
        ("report-to", [CSP_REPORT_GROUP]),
    ]


def build_policy(script_hashes: list[str]) -> str:
    return "; ".join(f"{name} {' '.join(values)}" for name, values in _directives(script_hashes))


REPORTING_ENDPOINTS_VALUE = f'{CSP_REPORT_GROUP}="{CSP_REPORT_PATH}"'

_SCRIPT_RE = re.compile(r"<script\b([^>]*)>(.*?)</script\s*>", re.IGNORECASE | re.DOTALL)
_SRC_ATTR_RE = re.compile(r"(?:^|\s)src\s*=", re.IGNORECASE)


def inline_script_hashes(html: str) -> list[str]:
    """base64 sha256 of every inline <script> body, in document order (deduplicated)."""
    # The HTML parser normalizes CRLF/CR to LF before the browser hashes the text.
    normalized = html.replace("\r\n", "\n").replace("\r", "\n")
    hashes: list[str] = []
    for match in _SCRIPT_RE.finditer(normalized):
        attrs, body = match.group(1), match.group(2)
        if _SRC_ATTR_RE.search(attrs):
            continue
        digest = base64.b64encode(hashlib.sha256(body.encode("utf-8")).digest()).decode("ascii")
        if digest not in hashes:
            hashes.append(digest)
    return hashes


class IndexHtmlCsp:
    """Enforced policy for one index.html, recomputed only when the file changes."""

    def __init__(self, index_path: Path) -> None:
        self.index_path = index_path
        self._key: tuple[int, int] | None = None
        self._policy = build_policy([])
        self._lock = Lock()

    def policy(self) -> str:
        try:
            stat = self.index_path.stat()
        except OSError:
            return self._policy
        key = (stat.st_mtime_ns, stat.st_size)
        if key != self._key:
            with self._lock:
                if key != self._key:
                    try:
                        html = self.index_path.read_text(encoding="utf-8")
                    except OSError:
                        return self._policy
                    self._policy = build_policy(inline_script_hashes(html))
                    self._key = key
        return self._policy

    def headers(self) -> dict[str, str]:
        return {
            "Content-Security-Policy": self.policy(),
            "Reporting-Endpoints": REPORTING_ENDPOINTS_VALUE,
            # 열린 창이 opener로 ORFA 창을 건드리지 못하게. ORFA는 opener가 필요한 팝업(로그인·결제)을 쓰지 않는다.
            "Cross-Origin-Opener-Policy": "same-origin",
        }


# ---------------------------------------------------------------- report sink

router = APIRouter()

_KEYWORD_SOURCES = {"inline", "eval", "wasm-eval", "self", "trusted-types-policy", "trusted-types-sink"}
_DIRECTIVE_RE = re.compile(r"^[a-z][a-z-]{0,39}$")
_HOST_RE = re.compile(r"^[a-z0-9.\-\[\]:]{1,120}$")


def _safe_directive(value: object) -> str:
    text = str(value or "").strip().lower().split(" ", 1)[0]
    return text if _DIRECTIVE_RE.match(text) else "?"


def _safe_blocked(value: object) -> str:
    """Only scheme + host[:port] (or a keyword like inline/eval) — never path or query."""
    text = str(value or "").strip()
    if not text:
        return "-"
    lowered = text.lower()
    if lowered in _KEYWORD_SOURCES:
        return lowered
    try:
        parts = urlsplit(text)
    except ValueError:
        return "?"
    scheme = (parts.scheme or "").lower()
    if scheme in {"http", "https", "ws", "wss"}:
        host = (parts.netloc.rsplit("@", 1)[-1] or "").lower()
        return f"{scheme}://{host}" if _HOST_RE.match(host) else f"{scheme}://?"
    if scheme and re.fullmatch(r"[a-z][a-z0-9+.\-]{0,19}", scheme):
        return f"{scheme}:"
    return "?"


def _safe_disposition(value: object) -> str:
    text = str(value or "").strip().lower()
    return text if text in {"report", "enforce"} else "-"


def _violations(content_type: str, payload: object) -> list[tuple[str, str, str]]:
    found: list[tuple[str, str, str]] = []
    if content_type == "application/csp-report" or (isinstance(payload, dict) and "csp-report" in payload):
        body = payload.get("csp-report") if isinstance(payload, dict) else None
        if isinstance(body, dict):
            found.append(
                (
                    _safe_directive(body.get("effective-directive") or body.get("violated-directive")),
                    _safe_blocked(body.get("blocked-uri")),
                    _safe_disposition(body.get("disposition")),
                )
            )
        return found

    reports = payload if isinstance(payload, list) else [payload]
    for report in reports[:MAX_VIOLATIONS_PER_REPORT]:
        if not isinstance(report, dict) or report.get("type") != "csp-violation":
            continue
        body = report.get("body")
        if not isinstance(body, dict):
            continue
        found.append(
            (
                _safe_directive(body.get("effectiveDirective") or body.get("violatedDirective")),
                _safe_blocked(body.get("blockedURL")),
                _safe_disposition(body.get("disposition")),
            )
        )
    return found


@router.post(CSP_REPORT_PATH, include_in_schema=False)
async def receive_csp_report(request: Request) -> Response:
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if content_type not in {"application/csp-report", "application/reports+json", "application/json"}:
        return Response(status_code=415)
    raw = await request.body()
    if len(raw) > CSP_REPORT_MAX_BYTES:
        return Response(status_code=413)
    try:
        payload = json.loads(raw or b"null")
    except (ValueError, UnicodeDecodeError):
        return Response(status_code=400)
    for directive, blocked, disposition in _violations(content_type, payload)[:MAX_VIOLATIONS_PER_REPORT]:
        logger.warning("csp-violation directive=%s blocked=%s disposition=%s", directive, blocked, disposition)
    return Response(status_code=204)
