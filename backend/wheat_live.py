"""Anonymous, session-scoped wheat classroom. Keep identity and free text out of ballots."""
import hmac
import secrets
import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import Field

from backend import course, wheat_lesson

router = APIRouter(prefix="/course/wheat-live", dependencies=[Depends(course.write_guard)])
LIFETIME = 3 * 3600
COOKIE_PATH = "/api/course/wheat-live"
EXIT_KEY = (1, 0, 1)  # src/components/wheat/lesson.ts quiz (zero-based option indexes).
Choice = Annotated[int, Field(strict=True, ge=0, le=1)]


class Classroom(course.Strict):
    code: str = Field(pattern=r"^[0-9]{6}$")


class Teacher(Classroom):
    owner: str = Field(min_length=1, max_length=128)


class Vote(Classroom):
    vote: int = Field(strict=True, ge=0, le=2)


class Exit(Classroom):
    exit: tuple[Choice, Choice, Choice]


class Question(Classroom):
    topic: Literal["diagnosis", "verify", "review"]
    leaf: Literal[1, 2, 3, 5, 8] = 1


def initialize(c):
    # Run under the same BEGIN IMMEDIATE transaction as session creation.
    c.execute("""CREATE TABLE IF NOT EXISTS wheat_sessions(
        code TEXT PRIMARY KEY, owner_hash TEXT NOT NULL, expires INTEGER NOT NULL,
        ended INTEGER NOT NULL DEFAULT 0)""")
    c.execute("""CREATE TABLE IF NOT EXISTS wheat_ballots(
        code TEXT NOT NULL REFERENCES wheat_sessions(code), ticket_hash TEXT NOT NULL,
        vote INTEGER, q1 INTEGER, q2 INTEGER, q3 INTEGER, coach_after INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(code,ticket_hash))""")


def lookup(c, code):
    if c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wheat_sessions'").fetchone():
        row = c.execute("SELECT * FROM wheat_sessions WHERE code=?", (code,)).fetchone()
        if row:
            return row
    raise HTTPException(404, "未找到课堂，请核对六位课堂码。")


def active(room):
    return not room["ended"] and room["expires"] > time.time()


def summary(c, room):
    # The teacher receives only counts. Count first answers even if the student has left.
    counts = [0, 0, 0]
    correct = [0, 0, 0]
    submitted = all_correct = chose_validation = 0
    for vote, a, b, d in c.execute(
        "SELECT vote,q1,q2,q3 FROM wheat_ballots WHERE code=? AND vote IS NOT NULL", (room["code"],)
    ):
        counts[vote] += 1
        if a is not None:
            submitted += 1
            chose_validation += vote == 1
            for i, value in enumerate((a, b, d)):
                correct[i] += value == EXIT_KEY[i]
            all_correct += (a, b, d) == EXIT_KEY
    return dict(code=room["code"], expires=room["expires"], active=active(room),
                counts=counts, total=sum(counts), submitted=submitted, correct=correct,
                all_correct=all_correct, chose_validation=chose_validation)


@router.post("/create")
def create(request: Request, p: course.Strict):
    course.require(course.local(request))
    owner = secrets.token_urlsafe(32)
    with course.database(True) as c:
        initialize(c)
        for _ in range(20):
            code = f"{secrets.randbelow(1_000_000):06d}"
            if c.execute("""INSERT INTO wheat_sessions(code,owner_hash,expires) VALUES(?,?,?)
                            ON CONFLICT(code) DO NOTHING""",
                         (code, course.fingerprint(owner), int(time.time()) + LIFETIME)).rowcount:
                return dict(summary(c, lookup(c, code)), owner=owner)
    raise HTTPException(503, "暂时无法生成课堂码，请重试。")


def manage(request, p, close):
    course.require(course.local(request))
    with course.database(close) as c:
        room = lookup(c, p.code)
        course.require(hmac.compare_digest(room["owner_hash"], course.fingerprint(p.owner)),
                       "请使用创建本课堂的教师浏览器。")
        if close:
            c.execute("UPDATE wheat_sessions SET ended=1 WHERE code=?", (p.code,))
            room = lookup(c, p.code)
        return summary(c, room)


@router.post("/status")
def status(request: Request, p: Teacher):
    return manage(request, p, False)


@router.post("/end")
def end(request: Request, p: Teacher):
    return manage(request, p, True)


def student(c, code, request, response=None):
    room = lookup(c, code)
    course.require(active(room), "本次课堂已结束，请向老师确认新课堂码。", 410)
    name = "wheat_" + code
    token = request.cookies.get(name, "")
    key = (code, course.fingerprint(token))
    if token and c.execute("SELECT 1 FROM wheat_ballots WHERE code=? AND ticket_hash=?", key).fetchone():
        return room, key
    course.require(response is not None, "请先使用课堂码加入本次课堂。", 401)
    token = secrets.token_urlsafe(32)
    key = (code, course.fingerprint(token))
    c.execute("INSERT INTO wheat_ballots(code,ticket_hash) VALUES(?,?)", key)
    response.set_cookie(name, token, path=COOKIE_PATH, httponly=True, samesite="strict",
                        max_age=max(1, room["expires"] - int(time.time())),
                        secure=request.headers.get("x-course-secure") == "1")
    return room, key


def own_answers(c, room, key):
    vote, a, b, d = c.execute(
        "SELECT vote,q1,q2,q3 FROM wheat_ballots WHERE code=? AND ticket_hash=?", key
    ).fetchone()
    return dict(code=room["code"], expires=room["expires"], active=True, vote=vote,
                exit=None if a is None else [a, b, d])


@router.post("/join")
def join(p: Classroom, request: Request, response: Response):
    with course.database(True) as c:
        return own_answers(c, *student(c, p.code, request, response))


@router.post("/check")
def check(p: Classroom, request: Request):
    # Polling never allocates a ticket or refreshes a cookie.
    with course.database(False) as c:
        return own_answers(c, *student(c, p.code, request))


@router.post("/vote")
def vote(p: Vote, request: Request):
    with course.database(True) as c:
        room, key = student(c, p.code, request)
        c.execute("UPDATE wheat_ballots SET vote=? WHERE code=? AND ticket_hash=? AND vote IS NULL",
                  (p.vote, *key))
        return own_answers(c, room, key)


@router.post("/exit")
def complete(p: Exit, request: Request):
    with course.database(True) as c:
        room, key = student(c, p.code, request)
        c.execute("""UPDATE wheat_ballots SET q1=?,q2=?,q3=? WHERE code=? AND ticket_hash=?
                     AND vote IS NOT NULL AND q1 IS NULL""", (*p.exit, *key))
        answers = own_answers(c, room, key)
        course.require(answers["vote"] is not None, "请先提交首答。", 409)
        return answers


def personal_question(p, request):
    with course.database(True) as c:
        room, key = student(c, p.code, request)
        choice = own_answers(c, room, key)["vote"]
        course.require(choice is not None, "请先提交首答。", 409)
        now = int(time.time())
        allowed = c.execute("""UPDATE wheat_ballots SET coach_after=?
                               WHERE code=? AND ticket_hash=? AND coach_after<=?""",
                            (now + 5, *key, now)).rowcount
        course.require(allowed, "请求过于频繁，请稍后再试。", 429)
    return wheat_lesson.Inquiry(topic=p.topic, leaf=p.leaf, vote=choice)


@router.post("/coach")
async def coach(p: Question, request: Request):
    # No open transaction, join code or cookie accompanies the model request.
    inquiry = await run_in_threadpool(personal_question, p, request)
    return await wheat_lesson.ask(inquiry)
