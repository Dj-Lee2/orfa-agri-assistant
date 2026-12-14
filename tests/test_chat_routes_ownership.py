from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.auth.session import SESSION_COOKIE_NAME, user_id_from_session_token
from backend.routers import chat as chat_router


def make_client() -> TestClient:
    app = FastAPI()
    app.include_router(chat_router.router)
    return TestClient(app)


def establish_session(client: TestClient) -> str:
    response = client.get("/api/session")
    assert response.status_code == 200
    cookie = client.cookies.get(SESSION_COOKIE_NAME)
    assert cookie
    user_id = user_id_from_session_token(cookie)
    assert user_id
    return user_id


def test_conversation_routes_require_server_session_cookie():
    client = make_client()

    assert client.post("/api/chat", json={"query": "상추", "user_id": "attacker"}).status_code == 401
    assert client.get("/api/conversations").status_code == 401
    assert client.get("/api/conversations/conv-1").status_code == 401
    assert client.delete("/api/conversations/conv-1").status_code == 401
    response = client.post(
        "/api/chat/feedback",
        json={"assistant_message_id": "msg-1", "rating": "positive"},
    )
    assert response.status_code == 401


def test_session_endpoint_issues_httponly_signed_cookie():
    client = make_client()

    response = client.get("/api/session")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    set_cookie = response.headers.get("set-cookie", "")
    assert f"{SESSION_COOKIE_NAME}=" in set_cookie
    assert "HttpOnly" in set_cookie
    assert "SameSite=lax" in set_cookie
    assert user_id_from_session_token(client.cookies.get(SESSION_COOKIE_NAME) or "")


def test_query_user_id_alone_does_not_authorize_history_routes():
    client = make_client()

    assert client.get("/api/conversations?user_id=anonymous").status_code == 401
    assert client.get("/api/conversations/conv-1?user_id=user-1").status_code == 401
    assert client.delete("/api/conversations/conv-1?user_id=user-1").status_code == 401


def test_get_conversation_derives_owner_from_session_cookie(monkeypatch):
    seen: dict[str, str] = {}

    def fake_get_messages(conversation_id: str, user_id: str | None = None):
        seen["conversation_id"] = conversation_id
        seen["user_id"] = user_id or ""
        return []

    monkeypatch.setattr(chat_router, "get_messages", fake_get_messages)
    client = make_client()
    owner_user_id = establish_session(client)

    response = client.get("/api/conversations/conv-1?user_id=attacker")

    assert response.status_code == 200
    assert response.json() == {"conversation_id": "conv-1", "messages": []}
    assert seen == {"conversation_id": "conv-1", "user_id": owner_user_id}


def test_chat_derives_owner_from_session_cookie(monkeypatch):
    seen: dict[str, str] = {}

    def fake_create_conversation(title: str, user_id: str):
        seen["title"] = title
        seen["user_id"] = user_id
        return {"id": "conv-1"}

    def fake_add_message(conversation_id: str, role: str, content: str, sources=None):
        return {"id": f"{role}-1", "conversation_id": conversation_id, "role": role, "content": content}

    def fake_record_answer_feedback(**kwargs):
        seen["feedback_user_id"] = kwargs["user_id"]
        return {"id": "feedback-1"}

    monkeypatch.setattr(chat_router, "create_conversation", fake_create_conversation)
    monkeypatch.setattr(chat_router, "add_message", fake_add_message)
    monkeypatch.setattr(chat_router, "record_answer_feedback", fake_record_answer_feedback)
    monkeypatch.setattr(chat_router, "retrieve", lambda *_args, **_kwargs: [])
    monkeypatch.setattr(chat_router, "search_web", lambda *_args, **_kwargs: [])

    client = make_client()
    owner_user_id = establish_session(client)

    response = client.post(
        "/api/chat",
        json={"query": "상추", "user_id": "attacker", "web_search_mode": "off"},
    )

    assert response.status_code == 200
    assert '"conversation_id"' in response.text
    assert '"message_saved"' in response.text
    assert seen["user_id"] == owner_user_id
    assert seen["feedback_user_id"] == owner_user_id



def test_delete_conversation_translates_wrong_owner_to_not_found(monkeypatch):
    client = make_client()
    owner_user_id = establish_session(client)

    def fake_delete_conversation(conversation_id: str, user_id: str):
        assert conversation_id == "conv-1"
        assert user_id == owner_user_id
        raise ValueError("conversation not found")

    monkeypatch.setattr(chat_router, "delete_conversation", fake_delete_conversation)

    response = client.delete("/api/conversations/conv-1?user_id=attacker")

    assert response.status_code == 404
    assert response.json()["detail"] == "conversation not found"
