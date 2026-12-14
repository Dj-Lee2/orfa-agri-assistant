"""DB 표 정의 파일(backend/db/*.sql)이 지켜야 할 것.

운영 DB는 VPS Postgres다. 새로 DB를 세울 때 쓰는 표 정의 파일이 대화 기록 보호(RLS)·사용자 칸을
갖추고, 호스팅 DB 전용 역할(anon·authenticated·service_role)에 기대지 않는지 본다.
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / "backend" / "db"


def _sql(name: str) -> str:
    return (DB / name).read_text(encoding="utf-8").lower()


def test_schema_files_keep_row_level_security() -> None:
    expectations = {
        "history_schema.sql": ["conversations", "messages", "chat_answer_feedback"],
        "crop_schema.sql": ["crops"],
        "pest_schema.sql": ["pests"],
        "chunks_recursive_v3.sql": ["chunks_recursive_v3"],
    }
    for name, tables in expectations.items():
        sql = _sql(name)
        for table in tables:
            assert f"alter table {table} enable row level security" in sql, (name, table)
            assert f"alter table {table} force row level security" in sql, (name, table)


def test_conversation_schema_has_owner_column_and_feedback_table() -> None:
    sql = _sql("history_schema.sql")
    assert "user_id text not null default 'anonymous'" in sql
    assert "idx_conversations_user_updated" in sql
    assert "create table if not exists chat_answer_feedback" in sql


def test_schema_files_use_no_hosted_db_roles() -> None:
    for path in DB.glob("*.sql"):
        sql = path.read_text(encoding="utf-8").lower()
        assert not re.search(r"\b(anon|authenticated|service_role)\b", sql), path.name
