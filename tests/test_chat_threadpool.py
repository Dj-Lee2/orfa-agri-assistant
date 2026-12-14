import inspect
import re

from backend.routers import chat


def test_chat_expensive_sync_work_is_offloaded_from_event_loop():
    source = inspect.getsource(chat.chat)
    helper_source = inspect.getsource(chat._run_chat_blocking)

    assert re.search(r"await\s+_run_chat_blocking\(\s*retrieve\b", source)
    assert re.search(r"await\s+_run_chat_blocking\(\s*rerank_chunks\b", source)
    assert re.search(r"await\s+_run_chat_blocking\(\s*search_web\b", source)
    assert "await run_in_threadpool(create_conversation" in source
    assert "await run_in_threadpool(add_message" in source
    assert "async def event_stream" in source
    assert "_stream_blocking_tokens" in source
    assert "await run_in_threadpool(" in source
    assert "record_answer_feedback" in source
    assert "run_in_executor" in helper_source
    assert chat._CHAT_ENRICHMENT_EXECUTOR._max_workers == chat.CHAT_BLOCKING_WORKERS
    assert chat._CHAT_STREAM_EXECUTOR._max_workers == chat.CHAT_BLOCKING_WORKERS


def test_chat_history_and_feedback_endpoints_offload_db_to_threadpool():
    for fn, db_helper in (
        (chat.submit_feedback, "update_answer_feedback"),
        (chat.list_conversations, "get_conversations"),
        (chat.get_conversation, "get_messages"),
        (chat.patch_conversation, "update_conversation"),
        (chat.remove_conversation, "delete_conversation"),
    ):
        src = inspect.getsource(fn)
        assert "await run_in_threadpool" in src, f"{fn.__name__} must use run_in_threadpool"
        assert db_helper in src
