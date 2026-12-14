"""ORFA 상담 SSE 스트리밍 + 대화 히스토리 API 라우터."""

import asyncio
import json
import logging
import re
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from typing import Literal
from urllib.parse import quote
from fastapi import APIRouter, File, HTTPException, Request, Response, UploadFile
from fastapi.responses import StreamingResponse
from openai import OpenAIError
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from backend.api.pdf_map import load_pdf_map
from backend.config import settings
from backend.openai_client import create_openai_client
from backend.openai_observability import (
    OpenAIProviderBudgetExceeded,
    record_openai_usage,
    require_openai_provider_budget,
)
from backend.chat.retriever import filter_chunks_by_similarity, retrieve, retrieve_candidates
from backend.chat.speech import sanitize_text_for_speech
from backend.chat.generator import generate_stream, rerank_candidates, rerank_chunks
from backend.chat.search_policy import WebSearchDecision, should_use_web_search
from backend.chat.tools import (
    DOCUMENT_SEARCH_TOOL,
    TOOL_LABELS,
    ToolCallOutcome,
    ToolExecution,
    data_tool_calls,
    document_search_query,
    execute_planned_call,
    plan_tool_calls,
    should_run_rag,
)
from backend.chat.web_search import search_web
from backend.db.operations import get_documents_by_ids
from backend.auth.session import ensure_session, require_session_user_id
from backend.chat.history import (
    create_conversation,
    add_message,
    record_answer_feedback,
    update_answer_feedback,
    get_conversations,
    get_messages,
    delete_conversation,
    update_conversation,
)

router = APIRouter(prefix="/api", tags=["chat"])
logger = logging.getLogger(__name__)

AUDIO_TRANSCRIPTION_MODEL = "gpt-4o-transcribe"
MAX_AUDIO_BYTES = 15 * 1024 * 1024
# TTS(답변 읽어주기) 입력 상한 — 프론트 speech-playback.ts 의 절삭 한도와 짝.
MAX_SPEECH_INPUT_CHARS = 4000
# OpenAI TTS 공식 보이스 화이트리스트 — 임의 문자열 주입을 400으로 차단한다.
ALLOWED_TTS_VOICES = {
    "alloy", "ash", "ballad", "coral", "echo", "fable",
    "nova", "onyx", "sage", "shimmer", "verse", "marin", "cedar",
}
# gpt-4o-mini-tts 계열 전용 톤 지시 (tts-1 계열은 instructions 미지원이라 생략).
TTS_INSTRUCTIONS = "차분하고 또렷한 한국어 농업 상담원 톤으로 자연스럽게 읽어주세요."
CHAT_RETRIEVE_MATCH_COUNT = 12
# rrf 모드: 리랭커에 넘기는 후보 수(600자씩). 10-05 평가(3만 조각)에선 30개로 충분했으나
# 10-06 코퍼스 4.8만 조각에서 40개가 기존 질문 회수율을 되찾았다(docs/rag-retrieval-2026-10.md).
CHAT_RERANK_CANDIDATES = 40
CHAT_CONTEXT_TOP_K = 10
CHAT_PLANNER_TIMEOUT_SECONDS = 25
CHAT_ENRICHMENT_TIMEOUT_SECONDS = 75
CHAT_BLOCKING_WORKERS = 8
CHAT_QUERY_MAX_CHARS = 8_000
# asyncio cancellation cannot safely kill a Python thread that is already inside a
# provider SDK. Dedicated fixed-size pools bound those late workers; queued futures
# are still cancellable when wait_for reaches its deadline.
_CHAT_ENRICHMENT_EXECUTOR = ThreadPoolExecutor(
    max_workers=CHAT_BLOCKING_WORKERS,
    thread_name_prefix="orfa-chat-enrichment",
)
_CHAT_STREAM_EXECUTOR = ThreadPoolExecutor(
    max_workers=CHAT_BLOCKING_WORKERS,
    thread_name_prefix="orfa-chat-stream",
)
RERANK_WEAK_SIMILARITY_THRESHOLD = 0.72
FALLBACK_AUDIO_MIME_TYPE = "audio/webm"
ALLOWED_AUDIO_MIME_TYPES = {
    "application/octet-stream",
    "video/mp4",
    "video/quicktime",
    "video/webm",
}


class ChatRequest(BaseModel):
    query: str = Field(min_length=1, max_length=CHAT_QUERY_MAX_CHARS)
    user_id: str | None = None  # Deprecated: owner is derived from signed server session.
    conversation_id: str | None = None
    web_search_mode: Literal["auto", "off", "force"] = "auto"
    # 컴포저의 '고급 답변' 토글: advanced 면 settings.llm_model_advanced 로 라우팅.
    # 임의 모델명 주입을 막기 위해 문자열이 아닌 티어 enum 만 받는다.
    model_tier: Literal["standard", "advanced"] = "standard"


class FeedbackRequest(BaseModel):
    assistant_message_id: str
    rating: Literal["positive", "negative"]
    user_id: str | None = None  # Deprecated: owner is derived from signed server session.


async def _run_chat_blocking(func, *args, **kwargs):
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(
        _CHAT_ENRICHMENT_EXECUTOR,
        partial(func, *args, **kwargs),
    )


def _normalize_audio_mime_type(content_type: str) -> str:
    normalized = (content_type or "").split(";", 1)[0].strip().lower()
    return normalized or FALLBACK_AUDIO_MIME_TYPE


def _is_supported_audio_type(content_type: str) -> bool:
    normalized = _normalize_audio_mime_type(content_type)
    return not normalized or normalized.startswith("audio/") or normalized in ALLOWED_AUDIO_MIME_TYPES


def _openai_audio_mime_type(content_type: str) -> str:
    normalized = _normalize_audio_mime_type(content_type)
    if normalized in {"video/webm", "application/octet-stream"}:
        return FALLBACK_AUDIO_MIME_TYPE
    if normalized in {"video/mp4", "video/quicktime"}:
        return "audio/mp4"
    return normalized


def _extract_transcription_text(response) -> str:
    if isinstance(response, dict):
        return str(response.get("text") or "").strip()
    return str(getattr(response, "text", "") or "").strip()


@router.get("/session")
async def get_or_create_session(request: Request, response: Response):
    """Issue or refresh the httpOnly chat-history session cookie."""
    ensure_session(request, response)
    return {"status": "ok"}


@router.post("/audio/transcribe")
async def transcribe_audio(request: Request, file: UploadFile = File(...)):
    """마이크 녹음 파일을 서버에서만 OpenAI 음성 전사 API로 변환한다."""
    require_session_user_id(request)
    content_type = file.content_type or FALLBACK_AUDIO_MIME_TYPE
    if not _is_supported_audio_type(content_type):
        raise HTTPException(status_code=400, detail="audio file required")
    openai_content_type = _openai_audio_mime_type(content_type)

    audio_bytes = await file.read(MAX_AUDIO_BYTES + 1)
    await file.close()
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="empty audio file")
    if len(audio_bytes) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="audio file too large")

    filename = file.filename or "orfa-voice.webm"

    def _transcribe():
        client = create_openai_client()
        require_openai_provider_budget(transcription_bytes=len(audio_bytes))
        try:
            response = client.audio.transcriptions.create(
                model=AUDIO_TRANSCRIPTION_MODEL,
                file=(filename, audio_bytes, openai_content_type),
                language="ko",
                response_format="json",
            )
        except Exception:
            record_openai_usage(
                "transcription",
                outcome="error",
                model=AUDIO_TRANSCRIPTION_MODEL,
                input_units=len(audio_bytes),
            )
            raise
        record_openai_usage(
            "transcription",
            response,
            model=AUDIO_TRANSCRIPTION_MODEL,
            input_units=len(audio_bytes),
        )
        return response

    try:
        transcription = await run_in_threadpool(_transcribe)
    except OpenAIProviderBudgetExceeded as exc:
        raise HTTPException(
            status_code=429,
            detail="voice provider busy",
            headers={"Retry-After": str(exc.retry_after_seconds)},
        ) from exc
    except OpenAIError as exc:
        raise HTTPException(status_code=502, detail="voice transcription failed") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="voice transcription unavailable") from exc

    text = _extract_transcription_text(transcription)
    if not text:
        raise HTTPException(status_code=422, detail="voice text not detected")
    return {"text": text}


class SpeechRequest(BaseModel):
    text: str
    voice: str | None = None


@router.post("/audio/speech")
async def synthesize_speech(request: Request, payload: SpeechRequest):
    """어시스턴트 답변을 OpenAI TTS로 합성해 mp3(audio/mpeg)로 돌려준다.

    비용이 나가는 엔드포인트라 chat과 동일하게 서버 세션을 요구한다
    (무인증 대량 호출 차단). 텍스트는 합성 전 낭독용으로 정제한다.
    """
    require_session_user_id(request)

    raw_text = payload.text or ""
    if len(raw_text) > MAX_SPEECH_INPUT_CHARS:
        raise HTTPException(status_code=413, detail="speech text too long")
    text = sanitize_text_for_speech(raw_text)
    if not text:
        raise HTTPException(status_code=400, detail="speech text required")

    voice = (payload.voice or settings.tts_voice or "nova").strip().lower()
    if voice not in ALLOWED_TTS_VOICES:
        raise HTTPException(status_code=400, detail="unsupported voice")

    def _synthesize() -> bytes:
        client = create_openai_client()
        extra_kwargs = {}
        if settings.tts_model.startswith("gpt-"):
            extra_kwargs["instructions"] = TTS_INSTRUCTIONS
        require_openai_provider_budget(speech_chars=len(text))
        try:
            response = client.audio.speech.create(
                model=settings.tts_model,
                voice=voice,
                input=text,
                response_format="mp3",
                **extra_kwargs,
            )
        except Exception:
            record_openai_usage(
                "speech",
                outcome="error",
                model=settings.tts_model,
                input_units=len(text),
            )
            raise
        record_openai_usage(
            "speech",
            response,
            model=settings.tts_model,
            input_units=len(text),
        )
        return response.content

    try:
        audio_bytes = await run_in_threadpool(_synthesize)
    except OpenAIProviderBudgetExceeded as exc:
        raise HTTPException(
            status_code=429,
            detail="speech provider busy",
            headers={"Retry-After": str(exc.retry_after_seconds)},
        ) from exc
    except OpenAIError as exc:
        raise HTTPException(status_code=502, detail="speech synthesis failed") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="speech synthesis unavailable") from exc

    return Response(
        content=audio_bytes,
        media_type="audio/mpeg",
        headers={"Cache-Control": "no-store", "X-AI-Generated-Audio": "true"},
    )


def _build_internal_sources(chunks: list[dict]) -> list[dict]:
    """Build source payload for ORFA internal/manual documents.

    Domestic legacy rows resolve against the `documents` table. Dormant mixed/overseas
    rows may still arrive in tests or future experiments, so this formatter keeps
    a safe fallback for rows that already include their own source metadata.
    """
    legacy_doc_ids = [
        c.get("document_id")
        for c in chunks
        if c.get("document_id") and c.get("source_group") != "overseas"
    ]

    def _snippet(text: object, limit: int = 180) -> str:
        """출처 미리보기 스니펫 — 표 마크다운 기호 제거 + 공백 정규화 (검색결과식 발췌)."""
        if not text:
            return ""
        raw = str(text).replace("<br>", " ").replace("|", " ")
        # 표 구분행(---) 잔재 제거
        raw = re.sub(r"-{3,}", " ", raw)
        flat = " ".join(raw.split())
        return flat[:limit] + ("…" if len(flat) > limit else "")

    docs_meta = get_documents_by_ids(legacy_doc_ids) if legacy_doc_ids else {}
    sources_data = []
    for i, chunk in enumerate(chunks, 1):
        filename = chunk.get("filename") or chunk.get("title") or "unknown"
        title = chunk.get("title") or filename
        page_start = chunk.get("page_start") or 0
        page_end = chunk.get("page_end") or page_start
        source_url = chunk.get("source_url") or chunk.get("drive_url") or ""
        source_group = chunk.get("source_group")
        doc = docs_meta.get(chunk.get("document_id")) or {}
        meta = doc.get("metadata") or {}
        document_type = chunk.get("document_type") or meta.get("document_type")

        if document_type == "markdown" or filename.lower().endswith(".md"):
            kind = "note"
            label = filename[:-3] if filename.lower().endswith(".md") else filename
            url = meta.get("publish_url") or source_url
        elif source_group == "overseas":
            kind = "pdf"
            label = title
            url = source_url
        elif filename != "unknown" and filename in load_pdf_map():
            # 국내 PDF는 자체 뷰어(/api/pdf → 로컬 ORFA_PDF_DIR)를 우선한다.
            # v2 메타의 source_url(구 MVP 드라이브 링크)은 비공개 파일이라 일반 방문자에게
            # 401이 나고 페이지 앵커도 없다 — pdf_map 미등록 파일의 폴백으로만 쓴다.
            kind = "pdf"
            if page_start:
                label = f"{filename}, p.{page_start}" if page_start == page_end else f"{filename}, p.{page_start}-{page_end}"
                url = f"/api/pdf/{quote(filename, safe='')}#page={page_start}"
            else:
                # v2 재구축 소스(MVP 정제 청크)에는 페이지 정보가 없다 — 제목만 표기.
                label = title
                url = f"/api/pdf/{quote(filename, safe='')}"
        elif source_url:
            kind = "pdf"
            label = title
            url = source_url
        else:
            kind = "pdf"
            label = f"{filename}, p.{page_start}" if page_start == page_end else f"{filename}, p.{page_start}-{page_end}"
            url = f"/api/pdf/{quote(filename, safe='')}#page={page_start}" if filename != "unknown" else ""

        sources_data.append({
            "index": i,
            "filename": filename,
            "page_start": page_start,
            "page_end": page_end,
            "label": label,
            "kind": kind,
            "url": url,
            "source_group": source_group,
            "country_region": chunk.get("country_region"),
            "source_org": chunk.get("source_org"),
            "snippet": _snippet(chunk.get("content")),
        })
    return sources_data


def _build_all_sources(
    chunks: list[dict],
    web_results: list,
    tool_outcomes: list | None = None,
) -> list[dict]:
    """내부 RAG 청크 → 실시간 조회(도구) → 웹 순서로 연속 인덱스를 부여한다.

    generator.build_context가 같은 순서·같은 시작 번호로 컨텍스트를 만들기 때문에
    답변 인용 [N]과 여기 소스 인덱스가 1:1로 맞는다 (_validate_answer_citations 전제).
    실시간 조회는 성공했고 자체 소스를 만드는 결과만 번호를 받는다
    (generator._citable_tool_outcomes와 동일 기준).
    """
    sources_data = _build_internal_sources(chunks)
    citable_tools = [
        outcome
        for outcome in (tool_outcomes or [])
        if getattr(outcome, "ok", False) and getattr(outcome, "emits_source", True)
    ]
    start_index = len(chunks) + 1
    for offset, outcome in enumerate(citable_tools):
        sources_data.append(outcome.as_source(start_index + offset))
    start_index += len(citable_tools)
    for offset, result in enumerate(web_results):
        if hasattr(result, "as_source"):
            sources_data.append(result.as_source(start_index + offset))
    return sources_data


def _source_index_set(sources: list[dict]) -> set[int]:
    indexes: set[int] = set()
    for source in sources:
        value = source.get("index")
        if isinstance(value, int):
            indexes.add(value)
        elif isinstance(value, str) and value.isdigit():
            indexes.add(int(value))
    return indexes


def _citation_indexes(answer: str) -> list[int]:
    return [int(match.group(1)) for match in re.finditer(r"\[(\d+)\]", answer or "")]


def _remove_invalid_citations(answer: str, invalid_indexes: set[int]) -> str:
    if not invalid_indexes:
        return answer

    def replace(match: re.Match[str]) -> str:
        index = int(match.group(1))
        return "" if index in invalid_indexes else match.group(0)

    cleaned = re.sub(r"\[(\d+)\]", replace, answer or "")
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
    cleaned = re.sub(r"\s+([,.!?;:])", r"\1", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def _validate_answer_citations(answer: str, sources: list[dict], internal_source_count: int = 0) -> tuple[str, dict]:
    """Remove citations outside the actual source range and return audit metadata."""
    valid_source_indexes = _source_index_set(sources)
    cited_indexes = _citation_indexes(answer)
    valid_citations = sorted({index for index in cited_indexes if index in valid_source_indexes})
    invalid_citations = sorted({index for index in cited_indexes if index not in valid_source_indexes})
    sanitized_answer = _remove_invalid_citations(answer, set(invalid_citations))
    valid_internal_citations = [index for index in valid_citations if 1 <= index <= internal_source_count]
    claims_internal_context = bool(internal_source_count) and bool(
        re.search(r"ORFA|내부\s*자료|매뉴얼|PDF|자료", sanitized_answer or "")
    )
    no_valid_internal_citations = bool(internal_source_count) and not valid_internal_citations and (
        bool(cited_indexes) or claims_internal_context
    )

    if invalid_citations:
        logger.warning(
            "답변에서 범위 밖 RAG 인용을 제거했습니다",
            extra={
                "invalid_citations": invalid_citations,
                "valid_source_indexes": sorted(valid_source_indexes),
            },
        )
    if no_valid_internal_citations:
        logger.warning(
            "내부 RAG 자료가 제공됐지만 답변에 유효한 내부 인용이 없습니다",
            extra={"internal_source_count": internal_source_count, "cited_indexes": cited_indexes},
        )

    return sanitized_answer, {
        "valid_source_indexes": sorted(valid_source_indexes),
        "cited_indexes": cited_indexes,
        "valid_citations": valid_citations,
        "invalid_citations_removed": invalid_citations,
        "valid_internal_citations": valid_internal_citations,
        "no_valid_internal_citations": no_valid_internal_citations,
    }


async def _stream_blocking_tokens(generator_factory):
    """Run a blocking token generator in a worker thread for async SSE delivery."""
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[tuple[str, str | Exception | None]] = asyncio.Queue()

    def worker() -> None:
        try:
            for token in generator_factory():
                loop.call_soon_threadsafe(queue.put_nowait, ("token", token))
        except Exception as exc:  # propagate generator errors back to the async stream
            loop.call_soon_threadsafe(queue.put_nowait, ("error", exc))
        finally:
            loop.call_soon_threadsafe(queue.put_nowait, ("done", None))

    worker_future = loop.run_in_executor(_CHAT_STREAM_EXECUTOR, worker)
    while True:
        event, payload = await queue.get()
        if event == "token":
            yield str(payload)
        elif event == "error":
            raise payload  # type: ignore[misc]
        elif event == "done":
            break
    await worker_future


_TRAILING_UNCLOSED_CITATION_RE = re.compile(r"[ \t]*\[\d{0,6}$")
_TRAILING_CLOSED_CITATIONS_RE = re.compile(r"[ \t]*(?:\[\d+\][ \t]*)+$")


def _clean_stream_segment(segment: str, valid_indexes: set[int]) -> str:
    """Remove out-of-range [N] citations from a ready stream segment while preserving valid text."""
    if not segment:
        return ""
    cited = _citation_indexes(segment)
    invalid = {idx for idx in cited if idx not in valid_indexes}
    if not invalid:
        return segment

    def _replace(match: re.Match[str]) -> str:
        return "" if int(match.group(1)) in invalid else match.group(0)

    cleaned = re.sub(r"\[(\d+)\]", _replace, segment)
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
    cleaned = re.sub(r"[ \t]+([,.!?;:])", r"\1", cleaned)
    return cleaned


def _flush_citation_stream_buffer(
    buffer: str,
    valid_indexes: set[int],
    *,
    final: bool = False,
) -> tuple[str, str]:
    """Split streaming buffer into (ready_to_emit, remaining_buffer) for real-time citation filtering."""
    if not buffer:
        return "", ""
    if final:
        return _clean_stream_segment(buffer, valid_indexes).rstrip(" \t"), ""

    unclosed = _TRAILING_UNCLOSED_CITATION_RE.search(buffer)
    if unclosed:
        split_at = unclosed.start()
        return _clean_stream_segment(buffer[:split_at], valid_indexes), buffer[split_at:]

    closed = _TRAILING_CLOSED_CITATIONS_RE.search(buffer)
    if closed:
        tail = buffer[closed.start():]
        tail_indexes = _citation_indexes(tail)
        if any(idx not in valid_indexes for idx in tail_indexes):
            split_at = closed.start()
            return _clean_stream_segment(buffer[:split_at], valid_indexes), buffer[split_at:]

    return _clean_stream_segment(buffer, valid_indexes), ""


def _filter_used_sources(answer: str, sources: list[dict]) -> list[dict]:
    """Return only sources explicitly cited in the generated answer."""
    cited_indexes = set(_citation_indexes(answer))
    if not cited_indexes:
        return []
    valid_indexes = _source_index_set(sources)
    return [source for source in sources if source.get("index") in cited_indexes & valid_indexes]


def _chunk_key(chunk: dict) -> str:
    return str(chunk.get("id") or f"{chunk.get('document_id')}:{chunk.get('page_start')}:{chunk.get('filename')}")


def _is_note_chunk(chunk: dict) -> bool:
    filename = str(chunk.get("filename") or chunk.get("title") or "").lower()
    document_type = str(chunk.get("document_type") or (chunk.get("metadata") or {}).get("document_type") or "").lower()
    return filename.endswith(".md") or document_type == "markdown"


def _is_overseas_chunk(chunk: dict) -> bool:
    return chunk.get("source_group") == "overseas"


def _chunk_similarity(chunk: dict) -> float | None:
    for key in ("similarity", "score", "combined_score", "rank_score"):
        value = chunk.get(key)
        if isinstance(value, (int, float)):
            return float(value)
        if isinstance(value, str):
            try:
                return float(value)
            except ValueError:
                continue
    return None


def _max_similarity(chunks: list[dict]) -> float | None:
    values = [_chunk_similarity(chunk) for chunk in chunks]
    numeric = [value for value in values if value is not None]
    return max(numeric) if numeric else None


def _should_rerank_chunks(chunks: list[dict], top_k: int = CHAT_CONTEXT_TOP_K) -> bool:
    if len(chunks) <= top_k:
        return False
    max_similarity = _max_similarity(chunks)
    if max_similarity is None:
        return True
    return max_similarity < RERANK_WEAK_SIMILARITY_THRESHOLD


def _ensure_source_mix(raw_chunks: list[dict], reranked_chunks: list[dict], top_k: int = 10) -> list[dict]:
    """Keep domestic note chunks visible in the final chat context when available.

    The overseas summary layer is currently dormant because it is metadata-summary
    based rather than full-text chunked. Do not reserve overseas rows in normal ORFA
    chat context until that corpus is redesigned and explicitly re-enabled.
    """
    final: list[dict] = []
    existing_keys: set[str] = set()
    for chunk in reranked_chunks:
        if _is_overseas_chunk(chunk):
            continue
        final.append(chunk)
        existing_keys.add(_chunk_key(chunk))
        if len(final) >= top_k:
            break

    def fill_from_raw() -> None:
        for chunk in raw_chunks:
            if len(final) >= top_k:
                break
            if _is_overseas_chunk(chunk):
                continue
            key = _chunk_key(chunk)
            if key in existing_keys:
                continue
            final.append(chunk)
            existing_keys.add(key)

    fill_from_raw()

    required_groups = [
        [chunk for chunk in raw_chunks if _is_note_chunk(chunk) and not _is_overseas_chunk(chunk)],
    ]

    for candidates in required_groups:
        inserted_for_group = 0
        for chunk in candidates[:2]:
            key = _chunk_key(chunk)
            if key in existing_keys:
                inserted_for_group += 1
                continue
            if len(final) >= top_k:
                replacement_idx = None
                for idx in range(len(final) - 1, -1, -1):
                    existing = final[idx]
                    if not _is_note_chunk(existing):
                        replacement_idx = idx
                        break
                if replacement_idx is None:
                    replacement_idx = len(final) - 1
                removed = final.pop(replacement_idx)
                existing_keys.discard(_chunk_key(removed))
            insert_at = min(3 + inserted_for_group, len(final))
            final.insert(insert_at, chunk)
            existing_keys.add(key)
            inserted_for_group += 1
            if inserted_for_group >= 2:
                break

    return final[:top_k]


# Backward-compatible name used by older tests and review notes.
_ensure_overseas_context = _ensure_source_mix


@router.post("/chat")
async def chat(request: Request, payload: ChatRequest):
    """SSE 스트리밍으로 RAG 답변을 생성한다."""
    query = payload.query
    conversation_id = payload.conversation_id
    user_id = require_session_user_id(request)

    # 새 대화면 생성
    if not conversation_id:
        conv = await run_in_threadpool(create_conversation, query[:50], user_id=user_id)
        conversation_id = conv["id"]

    # 이전 대화 히스토리 가져오기 (기존 대화인 경우)
    history = []
    if payload.conversation_id:
        try:
            past = await run_in_threadpool(get_messages, conversation_id, user_id=user_id)
        except ValueError as exc:
            raise HTTPException(status_code=404, detail="conversation not found") from exc
        history = [{"role": m["role"], "content": m["content"]} for m in past]

    # 사용자 메시지 저장
    user_message = await run_in_threadpool(add_message, conversation_id, "user", query)

    async def run_rag_pipeline(search_query: str | None = None) -> list[dict]:
        """내부 매뉴얼 검색 + 리랭킹 + 소스 믹스 (블로킹 단계는 스레드풀).

        3안(2026-08-12 오너 승인): 매 질문 선실행하던 RAG를 planner 판정
        (tools.should_run_rag)에 따라 event_stream 안에서 데이터 도구와 병렬로
        실행한다. 실패는 빈 목록 — 검색 장애로 챗이 죽으면 안 된다.

        rrf(기본, 2026-10-05): planner가 대화 맥락을 채운 search_query로 RRF 후보 30개를
        찾고 매번 LLM 리랭크(점수 하한 미만 제외). legacy: 예전 경로(env로 롤백).
        """
        try:
            if settings.chat_rag_retrieval == "rrf":
                rag_query = search_query or query
                candidates = await _run_chat_blocking(
                    retrieve_candidates, query,
                    match_count=CHAT_RERANK_CANDIDATES, search_query=rag_query,
                )
                if not candidates:
                    return []
                reranked = await _run_chat_blocking(
                    rerank_candidates, rag_query, candidates, top_k=len(candidates),
                )
                selected = _ensure_source_mix(
                    reranked, reranked[:CHAT_CONTEXT_TOP_K], top_k=CHAT_CONTEXT_TOP_K,
                )
                logger.info(
                    "chat rag rrf: candidates=%d kept=%d rewritten=%s top_score=%s",
                    len(candidates), len(selected), bool(search_query and search_query != query),
                    reranked[0].get("rerank_score") if reranked else None,
                )
                return selected

            retrieved_chunks = await _run_chat_blocking(
                retrieve, query, match_count=CHAT_RETRIEVE_MATCH_COUNT,
            )
            raw_chunks = filter_chunks_by_similarity(retrieved_chunks, settings.chat_rag_min_similarity)
            if not raw_chunks:
                return []
            reranked = (
                await _run_chat_blocking(
                    rerank_chunks, query, raw_chunks, top_k=CHAT_CONTEXT_TOP_K,
                )
                if _should_rerank_chunks(raw_chunks, top_k=CHAT_CONTEXT_TOP_K)
                else raw_chunks[:CHAT_CONTEXT_TOP_K]
            )
            return _ensure_source_mix(raw_chunks, reranked, top_k=CHAT_CONTEXT_TOP_K)
        except Exception:
            logger.exception("chat RAG retrieval failed — 문헌 없이 계속한다")
            return []

    # 자료가 전혀 없어도 조기 종료하지 않는다 — 항상 생성 경로로 진행 (2026-07-24 A안):
    # 표준(폐쇄형)은 자료 부족 안내 + '고급 답변' 유도 문구로 마무리하고,
    # 고급(개방형)은 문헌 → 웹 → 일반 지식 3단 폴백 + "문헌 근거 없음" 라벨이 강제된다.

    # 스트리밍 답변 생성
    answer_model = (
        settings.llm_model_advanced if payload.model_tier == "advanced" else settings.llm_model
    )

    async def event_stream():
        yield f"data: {json.dumps({'type': 'conversation_id', 'content': conversation_id})}\n\n"
        # 어떤 모델이 답하는지 메타로 노출 — 고급 토글 동작을 클라이언트/스모크에서 검증 가능.
        yield f"data: {json.dumps({'type': 'model', 'content': answer_model})}\n\n"

        # 검색 계획(function calling) 단계 — planner가 실시간 도구와 문헌 검색
        # 필요성을 함께 판단한다(3안). planner/실행 실패는 도구 없이 계속(챗 생존
        # 우선)하고, 그 경우 should_run_rag가 기존 동작(항상 RAG)으로 폴백한다.
        planned_calls: list = []
        if settings.chat_tools_enabled:
            try:
                planned_calls = await asyncio.wait_for(
                    _run_chat_blocking(plan_tool_calls, query, history),
                    timeout=CHAT_PLANNER_TIMEOUT_SECONDS,
                )
            except asyncio.TimeoutError:
                logger.warning("chat planner exceeded deadline")
        data_calls = data_tool_calls(planned_calls)
        rag_needed, rag_reason = should_run_rag(planned_calls, query)
        if not rag_needed:
            logger.info("chat rag skipped (%s): %s", rag_reason, query[:80])

        tool_outcomes: list = []
        chunks: list[dict] = []

        for call in data_calls:
            yield f"data: {json.dumps({'type': 'tool_status', 'status': 'running', 'tool': call.name, 'label': call.label})}\n\n"
        # 문헌 검색도 데이터 도구와 함께 돌 때는 진행 칩으로 보여준다.
        # (문헌만 도는 일반 지식 질문은 기존 UX 그대로 — 칩 없음.)
        show_document_chip = rag_needed and bool(data_calls)
        if show_document_chip:
            yield f"data: {json.dumps({'type': 'tool_status', 'status': 'running', 'tool': DOCUMENT_SEARCH_TOOL, 'label': TOOL_LABELS[DOCUMENT_SEARCH_TOOL]})}\n\n"

        # 실시간 도구와 RAG를 병렬 실행 — RAG 태스크는 마지막에 붙여 순서를 고정한다.
        tasks = [_run_chat_blocking(execute_planned_call, call) for call in data_calls]
        if rag_needed:
            tasks.append(run_rag_pipeline(document_search_query(planned_calls)))
        try:
            results = (
                await asyncio.wait_for(
                    asyncio.gather(*tasks),
                    timeout=CHAT_ENRICHMENT_TIMEOUT_SECONDS,
                )
                if tasks else []
            )
        except asyncio.TimeoutError:
            logger.warning("chat enrichment exceeded deadline")
            results = [
                ToolExecution(
                    call=call,
                    outcome=ToolCallOutcome(
                        tool=call.name,
                        label=call.label,
                        ok=False,
                        summary="외부 자료 조회 시간이 초과되어 이번 답변에서는 제외했습니다.",
                    ),
                )
                for call in data_calls
            ]
            if rag_needed:
                results.append([])
        if rag_needed and results:
            chunks = results[-1]
            executions = results[:-1]
        else:
            executions = results

        for execution in executions:
            tool_outcomes.append(execution.outcome)
            # 진행 표시는 '조회 중'과 같은 이름(call.label)으로 끝낸다 — 결과 이름(outcome.label,
            # 예: '기상 단기예보 · 경기도 가평군 설악면')으로 보내면 '조회 중' 줄이 남는다.
            status_payload = {
                "type": "tool_status",
                "status": "done" if execution.outcome.ok else "error",
                "tool": execution.outcome.tool,
                "label": execution.call.label,
            }
            yield f"data: {json.dumps(status_payload)}\n\n"
        if show_document_chip:
            yield f"data: {json.dumps({'type': 'tool_status', 'status': 'done', 'tool': DOCUMENT_SEARCH_TOOL, 'label': TOOL_LABELS[DOCUMENT_SEARCH_TOOL]})}\n\n"

        # 웹 검색: 문헌 경로일 때만 기존 정책을 적용한다. 순수 실시간 조회면 웹도
        # 건너뛴다(도구 데이터가 더 신선·공식) — 명시적 force 모드만 예외.
        if rag_needed or payload.web_search_mode == "force":
            web_decision = should_use_web_search(query, chunks, mode=payload.web_search_mode)
        else:
            web_decision = WebSearchDecision(False, "realtime_tools_only")
        web_results = await _run_chat_blocking(search_web, query) if web_decision.enabled else []

        all_sources_data = _build_all_sources(chunks, web_results, tool_outcomes)
        valid_source_indexes = _source_index_set(all_sources_data)

        # 화면에 이미 보낸 글 — 생성 도중 오류가 나도 화면과 저장 내용이 같게 하려고 따로 센다
        streamed_text = ""
        answer_saved = False
        try:
            generated_response = ""
            stream_buffer = ""
            async for token in _stream_blocking_tokens(
                lambda: generate_stream(
                    query,
                    chunks,
                    history=history,
                    web_sources=web_results,
                    web_search_used=web_decision.enabled,
                    tool_sources=tool_outcomes,
                    model=answer_model,
                    # 고급 티어만 자료 밖 내용을 일반 지식으로 답변(라벨 강제) — A안(2026-07-24)
                    open_knowledge=payload.model_tier == "advanced",
                )
            ):
                generated_response += token
                stream_buffer += token
                ready_chunk, stream_buffer = _flush_citation_stream_buffer(
                    stream_buffer, valid_source_indexes, final=False,
                )
                if ready_chunk:
                    streamed_text += ready_chunk
                    yield f"data: {json.dumps({'type': 'token', 'content': ready_chunk})}\n\n"

            tail_chunk, _ = _flush_citation_stream_buffer(
                stream_buffer, valid_source_indexes, final=True,
            )
            if tail_chunk:
                streamed_text += tail_chunk
                yield f"data: {json.dumps({'type': 'token', 'content': tail_chunk})}\n\n"

            # 참고자료 (번호 매핑): 생성 완료 후 범위 밖 인용을 제거하고,
            # 실제 답변에 남은 유효 인용의 출처만 전달한다.
            full_response, citation_validation = _validate_answer_citations(
                generated_response,
                all_sources_data,
                internal_source_count=len(chunks),
            )
            sources_data = _filter_used_sources(full_response, all_sources_data)
            sources_payload = {
                "type": "sources",
                "items": sources_data,
                "citation_validation": citation_validation,
                "web_search": {
                    "attempted": web_decision.enabled,
                    "used": bool(web_results),
                    "reason": web_decision.reason,
                },
            }
            yield f"data: {json.dumps(sources_payload)}\n\n"

            # 어시스턴트 메시지 저장 및 평가 수집용 질문·답변 행 생성
            assistant_message = await run_in_threadpool(
                add_message,
                conversation_id,
                "assistant",
                full_response,
                sources=sources_data,
            )
            answer_saved = True
            feedback_row = await run_in_threadpool(
                record_answer_feedback,
                conversation_id=conversation_id,
                user_message_id=user_message["id"],
                assistant_message_id=assistant_message["id"],
                user_id=user_id,
                question=query,
                answer=full_response,
                sources=sources_data,
            )
            yield f"data: {json.dumps({'type': 'message_saved', 'assistant_message_id': assistant_message['id'], 'user_message_id': user_message['id'], 'feedback_id': feedback_row.get('id')})}\n\n"
        except Exception as exc:
            if isinstance(exc, OpenAIProviderBudgetExceeded):
                retry_after = max(1, int(getattr(exc, "retry_after_seconds", 1)))
                logger.warning(
                    "chat answer provider budget exhausted (retry_after=%s)",
                    retry_after,
                )
                if retry_after > 60:
                    error_msg = (
                        "오늘의 AI 사용량 보호 한도에 도달했습니다. "
                        "한도가 갱신된 뒤 다시 시도해 주세요."
                    )
                else:
                    error_msg = (
                        "현재 AI 요청이 많아 잠시 대기 중입니다. "
                        f"약 {retry_after}초 뒤 다시 시도해 주세요."
                    )
            else:
                # 원인 추적 가능하게 반드시 로그를 남긴다 (침묵 삼킴 금지 — gpt-5.5
                # temperature 거부 회귀가 이 블록에 숨어 디버깅이 지연된 전례).
                logger.exception("chat answer generation failed (model=%s)", answer_model)
                error_msg = "답변 생성 중 오류가 발생했습니다. 다시 시도해주세요."
            if answer_saved:
                # 답변은 이미 저장됐고 평가 행만 실패 — 오류 문구를 덧붙이거나 메시지를 하나 더 만들지 않는다
                yield f"data: {json.dumps({'type': 'message_saved', 'assistant_message_id': assistant_message['id'], 'user_message_id': user_message['id'], 'feedback_id': None})}\n\n"
                yield "data: [DONE]\n\n"
                return
            # 답변이 중간까지 나갔으면 그 글 뒤에 오류 문구를 이어 붙이고, 저장도 화면과 같게 한다
            # (실시간 스트리밍 전에는 다 만든 뒤 보냈으므로 이런 어긋남이 없었다)
            shown_error = f"\n\n{error_msg}" if streamed_text else error_msg
            saved_text = streamed_text + shown_error
            yield f"data: {json.dumps({'type': 'token', 'content': shown_error})}\n\n"
            assistant_message = await run_in_threadpool(add_message, conversation_id, "assistant", saved_text)
            feedback_row = await run_in_threadpool(
                record_answer_feedback,
                conversation_id=conversation_id,
                user_message_id=user_message["id"],
                assistant_message_id=assistant_message["id"],
                user_id=user_id,
                question=query,
                answer=saved_text,
                sources=[],
            )
            yield f"data: {json.dumps({'type': 'message_saved', 'assistant_message_id': assistant_message['id'], 'user_message_id': user_message['id'], 'feedback_id': feedback_row.get('id')})}\n\n"

        yield "data: [DONE]\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@router.post("/chat/feedback")
async def submit_feedback(request: Request, payload: FeedbackRequest):
    """답변 좋아요/싫어요 평가를 Postgres에 저장한다."""
    user_id = require_session_user_id(request)
    try:
        feedback = await run_in_threadpool(
            update_answer_feedback,
            assistant_message_id=payload.assistant_message_id,
            rating=payload.rating,
            user_id=user_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="assistant message not found") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="feedback save failed") from exc

    return {"status": "ok", "feedback": feedback}


# -- 대화 히스토리 CRUD --

@router.get("/conversations")
async def list_conversations(request: Request):
    owner_user_id = require_session_user_id(request)
    conversations = await run_in_threadpool(get_conversations, user_id=owner_user_id)
    return {"conversations": conversations}


@router.get("/conversations/{conversation_id}")
async def get_conversation(conversation_id: str, request: Request):
    owner_user_id = require_session_user_id(request)
    try:
        messages = await run_in_threadpool(
            get_messages, conversation_id, user_id=owner_user_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="conversation not found") from exc
    return {"conversation_id": conversation_id, "messages": messages}


class ConversationPatch(BaseModel):
    """사이드바 대화 메뉴(고정/이름 변경)용 부분 갱신."""
    title: str | None = None
    pinned: bool | None = None


@router.patch("/conversations/{conversation_id}")
async def patch_conversation(conversation_id: str, payload: ConversationPatch, request: Request):
    owner_user_id = require_session_user_id(request)
    title = payload.title.strip() if payload.title is not None else None
    if title is not None and not title:
        raise HTTPException(status_code=422, detail="title must not be empty")
    if title is None and payload.pinned is None:
        raise HTTPException(status_code=422, detail="nothing to update")
    try:
        row = await run_in_threadpool(
            update_conversation,
            conversation_id,
            owner_user_id,
            title=title,
            pinned=payload.pinned,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="conversation not found") from exc
    except Exception as exc:
        # pinned 컬럼 마이그레이션 이전이면 명확한 안내로 응답.
        if "pinned" in str(exc):
            raise HTTPException(
                status_code=400,
                detail="pinned column not migrated yet",
            ) from exc
        raise
    return {"status": "ok", "conversation": row}


@router.delete("/conversations/{conversation_id}")
async def remove_conversation(conversation_id: str, request: Request):
    owner_user_id = require_session_user_id(request)
    try:
        await run_in_threadpool(
            delete_conversation, conversation_id, user_id=owner_user_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="conversation not found") from exc
    return {"status": "ok"}
