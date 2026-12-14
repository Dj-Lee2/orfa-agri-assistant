"""대화 히스토리 CRUD — Postgres 직결."""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from typing import Any

from psycopg.types.json import Json

from backend.db.pool import execute

FEEDBACK_SOURCE_TYPE = "_orfa_feedback"
FeedbackRating = str
logger = logging.getLogger(__name__)


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _plain_value(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, uuid.UUID):
        return str(value)
    return value


def _iso_row(row: dict | None) -> dict | None:
    """datetime·uuid 값을 문자열로 정규화(SSE json.dumps 호환)."""
    if row is None:
        return None
    return {key: _plain_value(value) for key, value in row.items()}


def _is_feedback_source(item: Any) -> bool:
    return isinstance(item, dict) and item.get("type") == FEEDBACK_SOURCE_TYPE


def _split_sources_and_feedback(sources: Any) -> tuple[list[dict], dict | None]:
    """Return visible sources and hidden feedback metadata stored in messages.sources."""
    if not isinstance(sources, list):
        return [], None

    visible: list[dict] = []
    feedback: dict | None = None
    for item in sources:
        if _is_feedback_source(item):
            feedback = item
            continue
        if isinstance(item, dict):
            visible.append(item)
    return visible, feedback


def _require_conversation_owner(conversation_id: str, user_id: str) -> dict:
    """Return the conversation only when it belongs to the supplied user id."""
    rows = execute(
        "SELECT id, user_id FROM conversations WHERE id = %s::uuid AND user_id = %s LIMIT 1",
        (conversation_id, user_id),
    )
    if not rows:
        raise ValueError("conversation not found")
    return _iso_row(rows[0])


def create_conversation(title: str, user_id: str = "anonymous") -> dict:
    """새 대화를 생성하고 반환한다."""
    rows = execute(
        "INSERT INTO conversations (title, user_id) VALUES (%s, %s) RETURNING *",
        (title, user_id),
    )
    return _iso_row(rows[0])


def add_message(
    conversation_id: str,
    role: str,
    content: str,
    sources: list[dict] | None = None,
) -> dict:
    """대화에 메시지를 추가한다."""
    rows = execute(
        "INSERT INTO messages (conversation_id, role, content, sources)"
        " VALUES (%s::uuid, %s, %s, %s) RETURNING *",
        (conversation_id, role, content, Json(sources) if sources else None),
    )
    execute(
        "UPDATE conversations SET updated_at = %s::timestamptz WHERE id = %s::uuid",
        (_utc_now(), conversation_id),
    )
    return _iso_row(rows[0])


def get_conversations(user_id: str = "anonymous", limit: int = 50) -> list[dict]:
    """해당 사용자의 최근 대화 목록을 반환한다 (고정 대화 우선)."""
    try:
        rows = execute(
            "SELECT id, title, created_at, updated_at, pinned FROM conversations"
            " WHERE user_id = %s ORDER BY pinned DESC NULLS LAST, updated_at DESC LIMIT %s",
            (user_id, limit),
        )
    except Exception:
        # pinned 컬럼 마이그레이션 이전 스키마 호환: 기존 정렬로 폴백.
        rows = execute(
            "SELECT id, title, created_at, updated_at FROM conversations"
            " WHERE user_id = %s ORDER BY updated_at DESC LIMIT %s",
            (user_id, limit),
        )
    return [_iso_row(row) for row in rows]


def update_conversation(
    conversation_id: str,
    user_id: str,
    *,
    title: str | None = None,
    pinned: bool | None = None,
) -> dict:
    """대화 제목/고정 상태를 갱신한다 (소유자 검증 포함)."""
    _require_conversation_owner(conversation_id, user_id)

    sets: list[str] = []
    params: list[Any] = []
    if title is not None:
        cleaned = title.strip()
        if cleaned:
            sets.append("title = %s")
            params.append(cleaned[:100])
    if pinned is not None:
        sets.append("pinned = %s")
        params.append(pinned)
    if not sets:
        raise ValueError("nothing to update")

    params.extend([conversation_id, user_id])
    rows = execute(
        f"UPDATE conversations SET {', '.join(sets)}"
        " WHERE id = %s::uuid AND user_id = %s RETURNING *",
        params,
    )
    return _iso_row(rows[0]) if rows else {}


def get_messages(conversation_id: str, user_id: str | None = None) -> list[dict]:
    """특정 대화의 메시지 목록을 반환한다."""
    if user_id is not None:
        _require_conversation_owner(conversation_id, user_id)

    rows = execute(
        "SELECT id, role, content, sources, created_at FROM messages"
        " WHERE conversation_id = %s::uuid ORDER BY created_at ASC",
        (conversation_id,),
    )
    messages = [_iso_row(row) for row in rows]

    assistant_ids = [m["id"] for m in messages if m.get("role") == "assistant" and m.get("id")]
    feedback_by_assistant_id = get_feedback_by_assistant_messages(assistant_ids)

    for message in messages:
        visible_sources, inline_feedback = _split_sources_and_feedback(message.get("sources"))
        message["sources"] = visible_sources

        feedback = feedback_by_assistant_id.get(str(message.get("id"))) or inline_feedback
        if feedback:
            message["feedback_id"] = feedback.get("id")
            message["feedback_rating"] = feedback.get("rating")
            message["feedback_rated_at"] = feedback.get("rated_at")

    return messages


def delete_conversation(conversation_id: str, user_id: str) -> None:
    """대화와 관련 메시지를 삭제한다 (CASCADE)."""
    _require_conversation_owner(conversation_id, user_id)
    execute(
        "DELETE FROM conversations WHERE id = %s::uuid AND user_id = %s",
        (conversation_id, user_id),
    )


def record_answer_feedback(
    *,
    conversation_id: str,
    user_message_id: str,
    assistant_message_id: str,
    user_id: str,
    question: str,
    answer: str,
    sources: list[dict] | None = None,
) -> dict:
    """질문·답변 행을 분석용 피드백 저장소에 남긴다.

    1차 저장소는 기존 messages.sources JSONB의 숨김 메타데이터다 (구조 유지 —
    과거 답변과 표현 형식이 같아야 프론트 렌더링·기존 데이터가 그대로 동작한다).
    chat_answer_feedback 테이블에는 같은 내용을 분석용으로 동기화한다.
    """
    now = _utc_now()
    visible_sources = [item for item in sources or [] if isinstance(item, dict) and not _is_feedback_source(item)]
    inline_feedback = {
        "type": FEEDBACK_SOURCE_TYPE,
        "hidden": True,
        "conversation_id": conversation_id,
        "user_message_id": user_message_id,
        "assistant_message_id": assistant_message_id,
        "user_id": user_id,
        "question": question,
        "answer": answer,
        "rating": None,
        "rated_at": None,
        "created_at": now,
        "updated_at": now,
    }
    execute(
        "UPDATE messages SET sources = %s WHERE id = %s::uuid",
        (Json([*visible_sources, inline_feedback]), assistant_message_id),
    )

    try:
        rows = execute(
            "INSERT INTO chat_answer_feedback"
            " (conversation_id, user_message_id, assistant_message_id, user_id,"
            "  question, answer, sources, updated_at)"
            " VALUES (%s::uuid, %s::uuid, %s::uuid, %s, %s, %s, %s, %s::timestamptz)"
            " ON CONFLICT (assistant_message_id) DO UPDATE SET"
            "  conversation_id = EXCLUDED.conversation_id,"
            "  user_message_id = EXCLUDED.user_message_id,"
            "  user_id = EXCLUDED.user_id,"
            "  question = EXCLUDED.question,"
            "  answer = EXCLUDED.answer,"
            "  sources = EXCLUDED.sources,"
            "  updated_at = EXCLUDED.updated_at"
            " RETURNING *",
            (
                conversation_id,
                user_message_id,
                assistant_message_id,
                user_id,
                question,
                answer,
                Json(visible_sources),
                now,
            ),
        )
        return _iso_row(rows[0]) if rows else inline_feedback
    except Exception:
        logger.warning("chat_answer_feedback upsert failed; using inline feedback fallback", exc_info=True)
        return inline_feedback


def get_feedback_by_assistant_messages(assistant_message_ids: list[str]) -> dict[str, dict]:
    """assistant message id별 분석 테이블 피드백을 조회한다."""
    if not assistant_message_ids:
        return {}

    try:
        rows = execute(
            "SELECT id, assistant_message_id, rating, rated_at FROM chat_answer_feedback"
            " WHERE assistant_message_id = ANY(%s::uuid[])",
            ([str(i) for i in assistant_message_ids],),
        )
    except Exception:
        logger.warning("chat_answer_feedback lookup failed; using inline feedback only", exc_info=True)
        return {}

    return {
        str(row["assistant_message_id"]): _iso_row(row)
        for row in rows
        if row.get("assistant_message_id")
    }


def update_answer_feedback(
    *,
    assistant_message_id: str,
    rating: FeedbackRating,
    user_id: str = "anonymous",
) -> dict:
    """답변 평가를 저장하고 반환한다.

    1차 저장소는 messages.sources JSONB의 숨김 메타데이터(기존 데이터 호환),
    chat_answer_feedback 테이블에 같은 평가를 분석용으로 동기화한다.
    """
    if rating not in {"positive", "negative"}:
        raise ValueError("rating must be 'positive' or 'negative'")

    now = _utc_now()

    rows = execute(
        "SELECT id, conversation_id, role, content, sources, created_at FROM messages"
        " WHERE id = %s::uuid LIMIT 1",
        (assistant_message_id,),
    )
    assistant_message = _iso_row(rows[0]) if rows else None
    if not assistant_message or assistant_message.get("role") != "assistant":
        raise ValueError("assistant message not found")
    _require_conversation_owner(str(assistant_message["conversation_id"]), user_id)

    sources = assistant_message.get("sources")
    visible_sources, inline_feedback = _split_sources_and_feedback(sources)
    inline_feedback = {
        **(inline_feedback or {}),
        "type": FEEDBACK_SOURCE_TYPE,
        "hidden": True,
        "assistant_message_id": assistant_message_id,
        "rating": rating,
        "rated_at": now,
        "user_id": user_id,
        "updated_at": now,
    }
    updated_sources = [*visible_sources, inline_feedback]

    execute(
        "UPDATE messages SET sources = %s WHERE id = %s::uuid",
        (Json(updated_sources), assistant_message_id),
    )

    feedback_row = _upsert_feedback_table_rating(
        assistant_message=assistant_message,
        rating=rating,
        rated_at=now,
        user_id=user_id,
        visible_sources=visible_sources,
    )

    return {
        "assistant_message_id": assistant_message_id,
        "rating": rating,
        "rated_at": now,
        "feedback_id": feedback_row.get("id"),
    }


def _upsert_feedback_table_rating(
    *,
    assistant_message: dict,
    rating: FeedbackRating,
    rated_at: str,
    user_id: str,
    visible_sources: list[dict],
) -> dict:
    """chat_answer_feedback에 최신 평가를 동기화한다."""
    assistant_message_id = str(assistant_message["id"])

    try:
        rows = execute(
            "UPDATE chat_answer_feedback SET rating = %s, rated_at = %s::timestamptz,"
            " updated_at = %s::timestamptz, user_id = %s"
            " WHERE assistant_message_id = %s::uuid RETURNING *",
            (rating, rated_at, rated_at, user_id, assistant_message_id),
        )
        if rows:
            return _iso_row(rows[0])
    except Exception:
        logger.warning("chat_answer_feedback rating update failed; trying insert fallback", exc_info=True)

    # 과거 답변을 처음 평가하는 경우 질문/답변을 복원해 행을 만든다.
    try:
        prev_rows = execute(
            "SELECT id, content FROM messages"
            " WHERE conversation_id = %s::uuid AND role = 'user' AND created_at < %s::timestamptz"
            " ORDER BY created_at DESC LIMIT 1",
            (str(assistant_message["conversation_id"]), assistant_message["created_at"]),
        )
        user_message = _iso_row(prev_rows[0]) if prev_rows else None
        rows = execute(
            "INSERT INTO chat_answer_feedback"
            " (conversation_id, user_message_id, assistant_message_id, user_id,"
            "  question, answer, sources, rating, rated_at, updated_at)"
            " VALUES (%s::uuid, %s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s::timestamptz, %s::timestamptz)"
            " RETURNING *",
            (
                str(assistant_message["conversation_id"]),
                str(user_message["id"]) if user_message else None,
                assistant_message_id,
                user_id,
                (user_message or {}).get("content") or "",
                assistant_message.get("content") or "",
                Json(visible_sources),
                rating,
                rated_at,
                rated_at,
            ),
        )
        return _iso_row(rows[0]) if rows else {}
    except Exception:
        logger.warning("chat_answer_feedback insert fallback failed", exc_info=True)
        return {}
