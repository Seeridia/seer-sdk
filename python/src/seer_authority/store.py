"""Local SQLite transactions shared by the durable and isolated demo stores."""

import json
import os
import sqlite3
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import asdict
from pathlib import Path
from threading import Lock
from typing import cast

from .models import AuthError, Flow, Outcome, Session

_SCHEMA = """
CREATE TABLE IF NOT EXISTS seer_flow (
    browser TEXT PRIMARY KEY, state TEXT NOT NULL, attempt TEXT, expires INTEGER NOT NULL,
    phase TEXT NOT NULL, payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS seer_attempt (
    id TEXT PRIMARY KEY, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS seer_session (
    id TEXT PRIMARY KEY, browser TEXT UNIQUE NOT NULL, attempt TEXT,
    expires INTEGER NOT NULL, payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS seer_flow_expiry ON seer_flow(expires);
CREATE INDEX IF NOT EXISTS seer_attempt_expiry ON seer_attempt(expires);
CREATE INDEX IF NOT EXISTS seer_session_expiry ON seer_session(expires);
"""


def now_ms() -> int:
    return time.time_ns() // 1_000_000


class SQLiteStore:
    """One local file per deployment. All keys supplied by Auth are scoped digests."""

    def __init__(self, path: str | Path) -> None:
        if not str(path) or str(path) == ":memory:":
            raise ValueError("Use a local SQLite file or explicitly choose MemoryStore()")
        self._path = Path(path).resolve()
        # Newly created databases should not inherit world-readable permissions.
        os.close(os.open(self._path, os.O_CREAT | os.O_RDWR, 0o600))
        with self._connect() as db:
            db.executescript(_SCHEMA)

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        db = sqlite3.connect(self._path, timeout=3, isolation_level=None)
        try:
            yield db
        finally:
            db.close()

    @contextmanager
    def _write(self) -> Iterator[sqlite3.Connection]:
        # Serialize read-modify-write across workers. Never hold this lock during I/O
        # to the issuer or while running application code.
        with self._connect() as db, db:
            db.execute("BEGIN IMMEDIATE")
            yield db

    def start(
        self,
        browser: str,
        old_browser: str,
        previous: str,
        state: str,
        attempt: str | None,
        flow: Flow,
        ttl: int,
    ) -> None:
        with self._write() as db:
            now = now_ms()
            expires = now + ttl
            db.execute("DELETE FROM seer_flow WHERE expires <= ?", (now,))
            db.execute("DELETE FROM seer_attempt WHERE expires <= ?", (now,))
            db.execute("DELETE FROM seer_session WHERE expires <= ?", (now,))
            if attempt:
                # A popup ID stays reserved after consumption, even across a cookie reset.
                inserted = db.execute(
                    "INSERT OR IGNORE INTO seer_attempt VALUES (?, ?)", (attempt, expires)
                )
                if not inserted.rowcount:
                    raise AuthError("attempt_expired")
            # Account switches immediately drop the old authority, including during review.
            db.execute("DELETE FROM seer_flow WHERE browser = ?", (old_browser,))
            db.execute(
                "DELETE FROM seer_session WHERE id = ? OR browser = ?", (previous, old_browser)
            )
            db.execute(
                "INSERT INTO seer_flow VALUES (?, ?, ?, ?, 'started', ?)",
                (browser, state, attempt, expires, json.dumps(asdict(flow))),
            )

    def claim(self, browser: str, state: str) -> Flow:
        with self._write() as db:
            row = db.execute(
                "SELECT payload FROM seer_flow WHERE browser = ? AND state = ? "
                "AND phase = 'started' AND expires > ?",
                (browser, state, now_ms()),
            ).fetchone()
            if not row:
                raise AuthError("attempt_expired")
            db.execute(
                "UPDATE seer_flow SET phase = 'verifying', payload = '' WHERE browser = ?",
                (browser,),
            )
            return Flow(**json.loads(row[0]))

    def finish(self, browser: str, state: str, result: Outcome, sid: str) -> None:
        with self._write() as db:
            # A different login, cancellation, expiry or logout can win during exchange.
            row = db.execute(
                "SELECT attempt FROM seer_flow WHERE browser = ? AND state = ? "
                "AND phase = 'verifying' AND expires > ?",
                (browser, state, now_ms()),
            ).fetchone()
            if not row:
                raise AuthError("attempt_expired")
            if row[0] is None:
                self._consume(db, browser, None, result, sid)
            else:
                db.execute(
                    "UPDATE seer_flow SET phase = 'ready', payload = ? WHERE browser = ?",
                    (json.dumps(asdict(result)), browser),
                )

    def take_result(self, browser: str, attempt: str) -> Outcome | None:
        with self._write() as db:
            row = db.execute(
                "SELECT phase, payload FROM seer_flow "
                "WHERE browser = ? AND attempt = ? AND expires > ?",
                (browser, attempt, now_ms()),
            ).fetchone()
            if not row:
                raise AuthError("attempt_expired")
            if row[0] == "cancelled":
                raise AuthError("cancelled")
            if row[0] in ("started", "verifying"):
                return None
            if row[0] != "ready":
                raise AuthError("attempt_expired")
            result = Outcome(**json.loads(row[1]))
            if result.session:
                db.execute(
                    "UPDATE seer_flow SET phase = 'issuing', payload = '' WHERE browser = ?",
                    (browser,),
                )
            else:
                db.execute("DELETE FROM seer_flow WHERE browser = ?", (browser,))
            return result

    def commit(self, browser: str, attempt: str, result: Outcome, sid: str) -> None:
        with self._write() as db:
            row = db.execute(
                "SELECT 1 FROM seer_flow WHERE browser = ? AND attempt = ? "
                "AND phase = 'issuing' AND expires > ?",
                (browser, attempt, now_ms()),
            ).fetchone()
            if not row:
                raise AuthError("attempt_expired")
            self._consume(db, browser, attempt, result, sid)

    @staticmethod
    def _consume(
        db: sqlite3.Connection, browser: str, attempt: str | None, result: Outcome, sid: str
    ) -> None:
        db.execute("DELETE FROM seer_flow WHERE browser = ?", (browser,))
        if result.session:
            expires = result.session["expiresAt"]
            if expires <= now_ms():
                raise AuthError("attempt_expired")
            db.execute(
                "INSERT INTO seer_session VALUES (?, ?, ?, ?, ?)",
                (sid, browser, attempt, expires, json.dumps(result.session)),
            )

    def cancel(self, browser: str, attempt: str, ttl: int) -> None:
        with self._write() as db:
            # The opener may abort before discovery has returned the login response.
            db.execute(
                "INSERT OR IGNORE INTO seer_attempt VALUES (?, ?)", (attempt, now_ms() + ttl)
            )
            db.execute(
                "UPDATE seer_flow SET phase = 'cancelled', payload = '' "
                "WHERE browser = ? AND attempt = ?",
                (browser, attempt),
            )
            # A concurrent completion may already have committed its cookie response.
            db.execute(
                "DELETE FROM seer_session WHERE browser = ? AND attempt = ?", (browser, attempt)
            )

    def logout(self, browser: str, sid: str) -> None:
        with self._write() as db:
            db.execute("DELETE FROM seer_flow WHERE browser = ?", (browser,))
            db.execute("DELETE FROM seer_session WHERE browser = ? OR id = ?", (browser, sid))

    def session(self, sid: str) -> Session | None:
        with self._connect() as db:
            row = db.execute(
                "SELECT payload FROM seer_session WHERE id = ? AND expires > ?", (sid, now_ms())
            ).fetchone()
            return cast(Session, json.loads(row[0])) if row else None


class MemoryStore(SQLiteStore):
    """A private, single-process in-memory database for demos and tests only."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._db = sqlite3.connect(":memory:", check_same_thread=False, isolation_level=None)
        self._db.executescript(_SCHEMA)

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            yield self._db

    def close(self) -> None:
        with self._lock:
            self._db.close()
