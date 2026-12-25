"""Postgres access. Drizzle owns the schema (web/db/schema.ts); this file only connects to it."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from functools import lru_cache
from typing import Any

from psycopg import Connection
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

from .config import settings

Row = dict[str, Any]


@lru_cache
def pool() -> ConnectionPool:
    if not settings.database_url:
        raise RuntimeError("DATABASE_URL is not set")
    return ConnectionPool(settings.database_url, min_size=1, max_size=8, kwargs={"row_factory": dict_row}, open=True)


@contextmanager
def tx() -> Iterator[Connection[Row]]:
    """One transaction: commits on success, rolls back on any error."""
    with pool().connection() as conn:
        yield conn


def one(conn: Connection[Row], query: str, *args: Any) -> Row | None:
    return conn.execute(query, args).fetchone()


def rows(conn: Connection[Row], query: str, *args: Any) -> list[Row]:
    return conn.execute(query, args).fetchall()


def audit(
    conn: Connection[Row], team_id, action: str, entity: str, entity_id, detail: dict | None = None, user_id=None
) -> None:
    conn.execute(
        "insert into audit_log (team_id, user_id, action, entity, entity_id, detail) values (%s, %s, %s, %s, %s, %s)",
        (team_id, user_id, action, entity, str(entity_id), Jsonb(detail or {})),
    )


def enqueue(conn: Connection[Row], kind: str, payload: dict, delay_s: float = 0) -> None:
    conn.execute(
        "insert into job (kind, payload, run_after) values (%s, %s, now() + make_interval(secs => %s))",
        (kind, Jsonb(payload), delay_s),
    )
