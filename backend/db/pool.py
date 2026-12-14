"""Postgres 직결 커넥션 풀.

VPS 로컬 Postgres(pgvector)에 psycopg3 + psycopg_pool 로 붙는다. DB 함수는
`SELECT * FROM 함수명(인자 := %s, …)` SQL 로 부른다.

- 풀은 앱 시작 시가 아니라 첫 쿼리에서 lazy 초기화한다 — 테스트/수집 스크립트가
  DB 없이 backend 모듈을 import 해도 안전하다.
- 커넥션은 autocommit + dict_row. 문장 단위로 커밋된다.
- 종료는 main.py shutdown 훅에서 close_pool().
"""

from __future__ import annotations

import logging
import re
from typing import Any, Sequence

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from backend.config import settings

logger = logging.getLogger(__name__)

POOL_MIN_SIZE = 4
POOL_MAX_SIZE = 8
# SQL identifier 화이트리스트 — RPC 이름 등 식별자를 문자열 조립할 때 검증한다.
_SAFE_IDENTIFIER_RE = re.compile(r"^[a-z_][a-z0-9_]*$")

_pool: ConnectionPool | None = None


def get_pool() -> ConnectionPool:
    """풀 싱글턴을 반환한다 (최초 호출 시 생성)."""
    global _pool
    if _pool is None:
        conninfo = (settings.database_url or "").strip()
        if not conninfo:
            raise RuntimeError("DATABASE_URL is not configured")
        _pool = ConnectionPool(
            conninfo,
            min_size=POOL_MIN_SIZE,
            max_size=POOL_MAX_SIZE,
            kwargs={"row_factory": dict_row, "autocommit": True},
            name="orfa-db",
            open=True,
        )
    return _pool


def close_pool() -> None:
    """앱 종료 훅 — 열려 있으면 풀을 닫는다 (미초기화면 no-op)."""
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


def execute(query: str, params: Sequence[Any] | None = None) -> list[dict]:
    """쿼리 실행 후 dict 행 목록을 반환한다 (행이 없는 문장은 [])."""
    with get_pool().connection() as conn:
        cur = conn.execute(query, params)
        if cur.description is None:
            return []
        return cur.fetchall()


def executemany(query: str, params_seq: Sequence[Sequence[Any]]) -> None:
    """동일 문장 반복 실행 (배치 upsert 등, 반환값 없음)."""
    if not params_seq:
        return
    with get_pool().connection() as conn:
        with conn.cursor() as cur:
            cur.executemany(query, params_seq)


def ensure_safe_identifier(name: str) -> str:
    """식별자(함수·테이블명)가 화이트리스트 패턴이 아니면 예외를 던진다."""
    if not _SAFE_IDENTIFIER_RE.match(name):
        raise ValueError(f"unsafe SQL identifier: {name!r}")
    return name


def to_vector_literal(values: Sequence[float]) -> str:
    """임베딩 list[float] → pgvector 리터럴 '[0.1,0.2,…]' 문자열.

    psycopg 는 vector 타입을 모른다 — 문자열로 넘기고 SQL 쪽에서 `%s::vector`
    캐스팅한다. float() 강제 변환이라 숫자 외 값은 여기서 바로 터진다.
    """
    return "[" + ",".join(repr(float(v)) for v in values) + "]"
