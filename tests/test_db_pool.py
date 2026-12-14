"""backend/db/pool.py — psycopg3 풀 헬퍼 단위테스트 (실 DB 없이 계약만 검증)."""

import pytest

from backend.db import pool


@pytest.fixture(autouse=True)
def _reset_pool_singleton(monkeypatch):
    monkeypatch.setattr(pool, "_pool", None)
    yield
    pool._pool = None


class _FakeCursor:
    def __init__(self, rows, description):
        self._rows = rows
        self.description = description

    def fetchall(self):
        return self._rows


class _FakeConnection:
    def __init__(self, rows, description):
        self.rows = rows
        self.description = description
        self.executed: list[tuple[str, object]] = []

    def execute(self, query, params=None):
        self.executed.append((query, params))
        return _FakeCursor(self.rows, self.description)


class _FakePool:
    def __init__(self, conn):
        self._conn = conn
        self.closed = False

    def connection(self):
        conn = self._conn

        class _Ctx:
            def __enter__(self):
                return conn

            def __exit__(self, *args):
                return False

        return _Ctx()

    def close(self):
        self.closed = True


def test_get_pool_requires_database_url(monkeypatch):
    monkeypatch.setattr(pool.settings, "database_url", "")

    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        pool.get_pool()


def test_execute_returns_dict_rows_from_pool(monkeypatch):
    conn = _FakeConnection(rows=[{"id": "a"}], description=[("id",)])
    monkeypatch.setattr(pool, "_pool", _FakePool(conn))

    rows = pool.execute("SELECT id FROM documents WHERE filename = %s", ("f.pdf",))

    assert rows == [{"id": "a"}]
    assert conn.executed == [("SELECT id FROM documents WHERE filename = %s", ("f.pdf",))]


def test_execute_returns_empty_list_for_non_returning_statements(monkeypatch):
    conn = _FakeConnection(rows=[], description=None)
    monkeypatch.setattr(pool, "_pool", _FakePool(conn))

    assert pool.execute("DELETE FROM crops") == []


def test_close_pool_is_noop_without_pool_and_closes_when_open(monkeypatch):
    pool.close_pool()  # 미초기화 no-op

    fake = _FakePool(_FakeConnection([], None))
    monkeypatch.setattr(pool, "_pool", fake)
    pool.close_pool()

    assert fake.closed is True
    assert pool._pool is None


def test_to_vector_literal_formats_pgvector_input():
    assert pool.to_vector_literal([0.25, -1.0, 2]) == "[0.25,-1.0,2.0]"
    assert pool.to_vector_literal([]) == "[]"


def test_to_vector_literal_rejects_non_numeric_values():
    with pytest.raises((TypeError, ValueError)):
        pool.to_vector_literal(["1; DROP TABLE documents"])  # type: ignore[list-item]


def test_ensure_safe_identifier_accepts_rpc_names_and_rejects_injection():
    assert pool.ensure_safe_identifier("hybrid_search_recursive_v3") == "hybrid_search_recursive_v3"

    with pytest.raises(ValueError):
        pool.ensure_safe_identifier("fn(); DROP TABLE documents; --")
