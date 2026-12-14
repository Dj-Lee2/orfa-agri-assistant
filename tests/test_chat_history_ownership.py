import pytest

from backend.chat import history


class FakeDb:
    """history.execute 페이크 — (query, params) 호출을 기록하고 시나리오별 행을 돌려준다."""

    def __init__(self, *, conversation=None, assistant_message=None, messages=None):
        self.conversation = conversation
        self.assistant_message = assistant_message
        self.messages = messages or []
        self.calls: list[tuple[str, tuple]] = []

    def execute(self, query: str, params=None):
        params = tuple(params or ())
        self.calls.append((query, params))
        q = " ".join(query.split())
        if "FROM conversations WHERE id" in q:
            return [self.conversation] if self.conversation else []
        if q.startswith("DELETE FROM conversations"):
            return []
        if "FROM messages WHERE id" in q:
            return [self.assistant_message] if self.assistant_message else []
        if "FROM messages WHERE conversation_id" in q:
            return list(self.messages)
        if "chat_answer_feedback" in q:
            return []
        if q.startswith("UPDATE messages SET sources"):
            return []
        return []

    def calls_matching(self, fragment: str) -> list[tuple[str, tuple]]:
        return [(q, p) for q, p in self.calls if fragment in " ".join(q.split())]


def test_get_messages_rejects_conversation_not_owned_by_user(monkeypatch):
    fake = FakeDb(conversation=None)
    monkeypatch.setattr(history, "execute", fake.execute)

    with pytest.raises(ValueError, match="conversation not found"):
        history.get_messages("conv-1", user_id="owner-1")

    owner_calls = fake.calls_matching("FROM conversations WHERE id")
    assert owner_calls, "소유자 검증 쿼리가 실행되어야 한다"
    _query, params = owner_calls[0]
    assert "user_id = %s" in _query
    assert params == ("conv-1", "owner-1")


def test_delete_conversation_scopes_delete_by_owner(monkeypatch):
    fake = FakeDb(conversation={"id": "conv-1", "user_id": "owner-1"})
    monkeypatch.setattr(history, "execute", fake.execute)

    history.delete_conversation("conv-1", user_id="owner-1")

    delete_calls = fake.calls_matching("DELETE FROM conversations")
    assert delete_calls, "삭제 쿼리가 실행되어야 한다"
    query, params = delete_calls[0]
    assert "user_id = %s" in query
    assert params == ("conv-1", "owner-1")


def test_update_feedback_rejects_assistant_message_outside_user(monkeypatch):
    fake = FakeDb(
        conversation=None,
        assistant_message={
            "id": "msg-1",
            "conversation_id": "conv-1",
            "role": "assistant",
            "content": "답변",
            "sources": [],
            "created_at": "2026-06-05T00:00:00+00:00",
        },
    )
    monkeypatch.setattr(history, "execute", fake.execute)

    with pytest.raises(ValueError, match="conversation not found"):
        history.update_answer_feedback(
            assistant_message_id="msg-1",
            rating="positive",
            user_id="owner-1",
        )

    assert fake.calls_matching("UPDATE messages SET sources") == []
