"""답변 읽어주기(TTS) — 정제 함수 단위 + /api/audio/speech 계약 테스트."""

from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient
from openai import OpenAIError

from backend.auth.session import SESSION_COOKIE_NAME
from backend.chat.speech import sanitize_text_for_speech
from backend.config import settings
from backend.routers import chat as chat_router
from backend.openai_observability import OpenAIProviderBudgetExceeded
from backend.security.rate_limit import DEFAULT_RATE_LIMIT_RULES


def make_client() -> TestClient:
    app = FastAPI()
    app.include_router(chat_router.router)
    return TestClient(app)


def establish_session(client: TestClient) -> None:
    assert client.get("/api/session").status_code == 200
    assert client.cookies.get(SESSION_COOKIE_NAME)


def _install_fake_tts(monkeypatch, *, content: bytes = b"\xff\xf3fake-mp3-bytes", error: Exception | None = None):
    """chat 라우터의 OpenAI 클라이언트를 TTS 호출 기록용 가짜로 바꾼다."""
    calls: list[dict] = []

    def fake_create(**kwargs):
        calls.append(kwargs)
        if error is not None:
            raise error
        return SimpleNamespace(content=content)

    fake_client = SimpleNamespace(audio=SimpleNamespace(speech=SimpleNamespace(create=fake_create)))
    monkeypatch.setattr(chat_router, "create_openai_client", lambda: fake_client)
    return calls


# -- 정제 함수 단위 테스트 --

def test_sanitize_removes_citation_markers():
    assert sanitize_text_for_speech("천적을 활용하세요 [1][5].") == "천적을 활용하세요."
    assert sanitize_text_for_speech("진딧물 방제 [2] 후 관찰 [12]") == "진딧물 방제 후 관찰"


def test_sanitize_strips_markdown_symbols():
    text = "## 방제 요령\n**핵심**: `님오일` 사용\n- 무당벌레 방사\n* 은행잎 추출물\n> 참고 사항"
    cleaned = sanitize_text_for_speech(text)
    for marker in ("#", "**", "`", "- ", "* ", ">"):
        assert marker not in cleaned
    assert "방제 요령" in cleaned
    assert "핵심: 님오일 사용" in cleaned
    assert "무당벌레 방사" in cleaned
    assert "참고 사항" in cleaned


def test_sanitize_flattens_tables_and_links():
    text = "| 자재 | 배수 |\n|---|---|\n| 님오일 | 1000배 |\n[방제 지침](https://example.com/a.pdf) 참고"
    cleaned = sanitize_text_for_speech(text)
    assert "|" not in cleaned
    assert "---" not in cleaned
    assert "https://" not in cleaned
    assert "자재 배수" in cleaned
    assert "님오일 1000배" in cleaned
    assert "방제 지침 참고" in cleaned


def test_sanitize_removes_emoji():
    assert sanitize_text_for_speech("친환경 방제 ✨🌱 시작 🐞") == "친환경 방제 시작"
    assert sanitize_text_for_speech("좋아요 👍🏻 확인 ✅") == "좋아요 확인"


def test_sanitize_keeps_safety_label_sentence():
    text = "일반 지식으로 안내드립니다.\n\n※ 문헌 근거 없음 — 아래는 일반 농학 지식 기반 답변입니다."
    cleaned = sanitize_text_for_speech(text)
    assert "※ 문헌 근거 없음 — 아래는 일반 농학 지식 기반 답변입니다." in cleaned


def test_sanitize_collapses_extra_whitespace():
    text = "첫  줄   내용\n\n\n\n둘째 줄\t\t내용"
    assert sanitize_text_for_speech(text) == "첫 줄 내용\n\n둘째 줄 내용"


def test_sanitize_symbol_only_text_becomes_empty():
    assert sanitize_text_for_speech("") == ""
    assert sanitize_text_for_speech("**[1]** ✨\n---") == ""


# -- /api/audio/speech 계약 테스트 --


def _install_fake_transcription(monkeypatch, *, text: str = "벼 병해충 예찰"):
    calls: list[dict] = []

    def fake_create(**kwargs):
        calls.append(kwargs)
        return SimpleNamespace(text=text)

    fake_client = SimpleNamespace(
        audio=SimpleNamespace(transcriptions=SimpleNamespace(create=fake_create))
    )
    monkeypatch.setattr(chat_router, "create_openai_client", lambda: fake_client)
    return calls


def test_transcription_requires_server_session(monkeypatch):
    calls = _install_fake_transcription(monkeypatch)
    client = make_client()

    response = client.post(
        "/api/audio/transcribe",
        files={"file": ("voice.webm", b"fake-audio", "audio/webm")},
    )

    assert response.status_code == 401
    assert calls == []


def test_transcription_runs_blocking_openai_call_in_threadpool(monkeypatch):
    calls = _install_fake_transcription(monkeypatch)
    threadpool_calls: list[object] = []

    async def fake_run_in_threadpool(func, *args, **kwargs):
        threadpool_calls.append(func)
        return func(*args, **kwargs)

    monkeypatch.setattr(chat_router, "run_in_threadpool", fake_run_in_threadpool)
    client = make_client()
    establish_session(client)

    response = client.post(
        "/api/audio/transcribe",
        files={"file": ("voice.webm", b"fake-audio", "audio/webm")},
    )

    assert response.status_code == 200
    assert response.json() == {"text": "벼 병해충 예찰"}
    assert len(calls) == 1
    assert len(threadpool_calls) == 1


# -- /api/audio/speech 계약 테스트 --

def test_speech_requires_server_session():
    client = make_client()

    response = client.post("/api/audio/speech", json={"text": "고추 진딧물 방제법"})

    assert response.status_code == 401


def test_speech_rejects_empty_text():
    client = make_client()
    establish_session(client)

    assert client.post("/api/audio/speech", json={"text": ""}).status_code == 400
    # 정제 후 아무것도 남지 않는 마커 전용 텍스트도 합성 비용을 쓰지 않는다.
    assert client.post("/api/audio/speech", json={"text": "**[1]** ✨"}).status_code == 400


def test_speech_rejects_over_limit_text():
    client = make_client()
    establish_session(client)

    response = client.post("/api/audio/speech", json={"text": "가" * 4001})

    assert response.status_code == 413


def test_speech_rejects_unknown_voice(monkeypatch):
    calls = _install_fake_tts(monkeypatch)
    client = make_client()
    establish_session(client)

    response = client.post("/api/audio/speech", json={"text": "안녕하세요", "voice": "attacker-voice"})

    assert response.status_code == 400
    assert calls == []


def test_speech_provider_budget_exhaustion_returns_429(monkeypatch):
    calls = _install_fake_tts(monkeypatch)
    monkeypatch.setattr(
        chat_router,
        "require_openai_provider_budget",
        lambda **_kwargs: (_ for _ in ()).throw(OpenAIProviderBudgetExceeded(7)),
    )
    client = make_client()
    establish_session(client)

    response = client.post("/api/audio/speech", json={"text": "안녕하세요"})

    assert response.status_code == 429
    assert response.headers["retry-after"] == "7"
    assert calls == []


def test_speech_returns_audio_mpeg_with_sanitized_input(monkeypatch):
    calls = _install_fake_tts(monkeypatch, content=b"\xff\xf3mp3-ok")
    client = make_client()
    establish_session(client)

    response = client.post("/api/audio/speech", json={"text": "**천적**을 활용하세요 [1] ✨"})

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("audio/mpeg")
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-ai-generated-audio"] == "true"
    assert response.content == b"\xff\xf3mp3-ok"
    assert len(calls) == 1
    assert calls[0]["input"] == "천적을 활용하세요"
    assert calls[0]["model"] == settings.tts_model
    assert calls[0]["voice"] == settings.tts_voice
    assert calls[0]["response_format"] == "mp3"


def test_speech_passes_instructions_only_for_gpt_tts_models(monkeypatch):
    calls = _install_fake_tts(monkeypatch)
    client = make_client()
    establish_session(client)

    monkeypatch.setattr(settings, "tts_model", "gpt-4o-mini-tts")
    assert client.post("/api/audio/speech", json={"text": "안녕하세요"}).status_code == 200
    assert calls[-1]["instructions"] == chat_router.TTS_INSTRUCTIONS

    monkeypatch.setattr(settings, "tts_model", "tts-1")
    assert client.post("/api/audio/speech", json={"text": "안녕하세요"}).status_code == 200
    assert "instructions" not in calls[-1]


def test_speech_accepts_allowed_voice_override(monkeypatch):
    calls = _install_fake_tts(monkeypatch)
    client = make_client()
    establish_session(client)

    response = client.post("/api/audio/speech", json={"text": "안녕하세요", "voice": "Shimmer"})

    assert response.status_code == 200
    assert calls[0]["voice"] == "shimmer"


def test_speech_maps_openai_error_to_502(monkeypatch):
    _install_fake_tts(monkeypatch, error=OpenAIError("tts unavailable"))
    client = make_client()
    establish_session(client)

    response = client.post("/api/audio/speech", json={"text": "안녕하세요"})

    assert response.status_code == 502
    assert response.json()["detail"] == "speech synthesis failed"


def test_speech_maps_unexpected_error_to_500(monkeypatch):
    _install_fake_tts(monkeypatch, error=RuntimeError("boom"))
    client = make_client()
    establish_session(client)

    response = client.post("/api/audio/speech", json={"text": "안녕하세요"})

    assert response.status_code == 500
    assert response.json()["detail"] == "speech synthesis unavailable"


def test_audio_rate_limit_bucket_covers_speech_endpoint():
    audio_rule = next(rule for rule in DEFAULT_RATE_LIMIT_RULES if rule.name == "audio")

    assert audio_rule.matches(method="POST", path="/api/audio/speech")
    assert audio_rule.matches(method="POST", path="/api/audio/transcribe")
    assert not audio_rule.matches(method="GET", path="/api/audio/speech")
