"""Resolve the active learning store from a verified classroom session only."""
import hashlib
import time
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from pathlib import Path

from fastapi import HTTPException, Request, Response
from backend import course


@dataclass(frozen=True)
class Account:
    uid: int
    scope: str
    name: str
    role: str
    expires: int


_active: ContextVar[Account | None] = ContextVar("learning_account", default=None)


def _account(row):
    # Recreating a course database and reusing a numeric uid must not resurrect another archive.
    key = hashlib.sha256(b"modelplanet/student-store/v1:" + row["salt"]).hexdigest()[:32]
    return Account(row["id"], key, row["name"], row["role"], row["expires"])


def resolve(request: Request) -> Account | None:
    token = course.session_token(request)
    if not token:
        return None
    with course.database() as db:
        row = db.execute("""SELECT u.id,u.salt,u.name,u.role,s.expires
                          FROM sessions s JOIN users u ON u.id=s.uid
                          WHERE s.token=? AND s.expires>?""",
                         (course.fingerprint(token), time.time())).fetchone()
    if not row or (not course.local(request) and row["role"] != "student"):
        return None
    return _account(row)


@contextmanager
def activate(account):
    token = _active.set(account)
    try:
        yield
    finally:
        _active.reset(token)


@contextmanager
def for_user(user_id: int):
    """Internal only. Caller must verify class membership before reading someone else's summary."""
    if user_id == current_uid():
        yield
        return
    with course.database() as db:
        row = db.execute("SELECT id,salt,name,role,0 AS expires FROM users WHERE id=?", (user_id,)).fetchone()
    if not row:
        raise HTTPException(404, "没有找到该账号。")
    with activate(_account(row)):
        yield


def current_uid() -> int | None:
    account = _active.get()
    return account.uid if account else None


def scope_key() -> str:
    account = _active.get()
    return account.scope if account else "guest"


def account_dir(root: Path) -> Path:
    account = _active.get()
    return root / "accounts" / account.scope if account else root


def learning_path(legacy: Path) -> Path:
    if current_uid() is None:
        return legacy
    return account_dir(legacy.parent) / legacy.name


def session_info(request: Request, response: Response):
    account = _active.get()
    response.headers["Cache-Control"] = "private, no-store"
    if account and not request.cookies.get(course.COOKIE):
        # A legacy cookie only reached /api/course. Reuse the live session without extending it.
        course.issue_cookie(response, request, course.session_token(request),
                            max(1, account.expires - int(time.time())))
    elif not account and request.cookies.get(course.COOKIE) and course.local(request):
        response.delete_cookie(course.COOKIE, path="/")
    return {"local": course.local(request), "user": None if not account else
            {"id": account.uid, "name": account.name, "role": account.role,
             "scope": account.scope, "expires": account.expires}}
