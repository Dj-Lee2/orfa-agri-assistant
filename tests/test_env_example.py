import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

REQUIRED_BACKEND_ENV_KEYS = {
    "DATABASE_URL",
    "ORFA_SNAPSHOT_DIR",
    "ORFA_PDF_DIR",
    "OPENAI_API_KEY",
    "OPENAI_TIMEOUT_SECONDS",
    "OPENAI_MAX_RETRIES",
    "EMBEDDING_MODEL",
    "EMBEDDING_DIMENSIONS",
    "LLM_MODEL",
    "CHAT_RAG_BACKEND",
    "ORFA_SESSION_SECRET",
    "RATE_LIMIT_ENABLED",
    "RATE_LIMIT_TRUSTED_PROXY_HOSTS",
    "RATE_LIMIT_SESSION_PER_MINUTE",
    "RATE_LIMIT_CHAT_PER_MINUTE",
    "RATE_LIMIT_AUDIO_PER_MINUTE",
    "RATE_LIMIT_DASHBOARD_PER_MINUTE",
    "RATE_LIMIT_SCIENCEON_PER_MINUTE",
    "RATE_LIMIT_SCIENCEON_GLOBAL_PER_MINUTE",
    "ORFA_MAX_REQUEST_BODY_BYTES",
    "ORFA_MAX_AUDIO_REQUEST_BODY_BYTES",
    "ORFA_CORS_ORIGINS",
    "WEB_SEARCH_ENABLED",
    "WEB_SEARCH_TIMEOUT",
    "WEB_SEARCH_MAX_RESULTS",
    "DATA_GO_KR_API_KEY",
    "KAMIS_CERT_KEY",
    "KAMIS_CERT_ID",
    "SCIENCEON_RUNTIME_AUTH_FILE",
    "SCIENCEON_ENDPOINT_URL",
    "SCIENCEON_TIMEOUT_SECONDS",
    "SCIENCEON_MAX_RETRIES",
    "MAFRA_API_KEY",
    "OBSIDIAN_PUBLISH_BASE_URL",
}

SECRET_PLACEHOLDER_RE = re.compile(r"^(YOUR_|change-me|$)")


def _env_example_pairs() -> dict[str, str]:
    env_path = ROOT / "backend" / ".env.example"
    pairs: dict[str, str] = {}
    for raw_line in env_path.read_text().splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        key, _, value = line.partition("=")
        pairs[key] = value
    return pairs


def test_backend_env_example_documents_required_keys():
    pairs = _env_example_pairs()

    assert REQUIRED_BACKEND_ENV_KEYS <= set(pairs)


def test_backend_env_example_uses_placeholders_for_secret_values():
    pairs = _env_example_pairs()
    for key, value in pairs.items():
        if key.endswith(("KEY", "TOKEN", "SECRET")) or "SERVICE" in key:
            assert SECRET_PLACEHOLDER_RE.match(value), f"{key} should use a placeholder"
