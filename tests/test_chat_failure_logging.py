import logging

from backend.chat import history, retriever


def _execute_feedback_table_raises(query: str, params=None):
    """chat_answer_feedback 문장만 실패시키고 나머지는 성공시키는 execute 페이크."""
    if "chat_answer_feedback" in query:
        raise RuntimeError("feedback table unavailable")
    return [{"id": "message-1"}]


def test_record_answer_feedback_logs_table_fallback(monkeypatch, caplog):
    monkeypatch.setattr(history, "execute", _execute_feedback_table_raises)
    caplog.set_level(logging.WARNING, logger="backend.chat.history")

    row = history.record_answer_feedback(
        conversation_id="conversation-1",
        user_message_id="message-user",
        assistant_message_id="message-assistant",
        user_id="session-user",
        question="질문",
        answer="답변",
        sources=[],
    )

    assert row["assistant_message_id"] == "message-assistant"
    assert any("chat_answer_feedback upsert failed" in record.message for record in caplog.records)


def test_feedback_lookup_logs_and_falls_back(monkeypatch, caplog):
    monkeypatch.setattr(history, "execute", _execute_feedback_table_raises)
    caplog.set_level(logging.WARNING, logger="backend.chat.history")

    result = history.get_feedback_by_assistant_messages(["message-assistant"])

    assert result == {}
    assert any("chat_answer_feedback lookup failed" in record.message for record in caplog.records)


def test_retrieve_logs_unexpected_failure(monkeypatch, caplog):
    monkeypatch.setattr(retriever, "expand_agri_query", lambda query: query)
    monkeypatch.setattr(retriever, "embed_texts", lambda _texts: (_ for _ in ()).throw(RuntimeError("embedding failed")))
    caplog.set_level(logging.ERROR, logger="backend.chat.retriever")

    rows = retriever.retrieve("배추 병해충", match_count=3)

    assert rows == []
    assert any(record.message == "검색 실패" for record in caplog.records)
