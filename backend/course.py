"""Account-scoped teaching data. Kept separate from legacy single-user archives."""
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from backend.course_catalog import chapter, LESSONS
from backend.coach import ai_notice
from backend.wheat_lesson import Inquiry, ask

router = APIRouter(prefix="/course")
SESSION = 12 * 3600
COOKIE = "mp_session"
DB = Path(os.getenv("FITLAB_COURSE_DB", Path(__file__).resolve().parents[1]/"data"/"classes.sqlite"))
SCHEMA = """
CREATE TABLE IF NOT EXISTS users(
 id INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
 role TEXT NOT NULL, salt BLOB NOT NULL, digest BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(
 token TEXT PRIMARY KEY, uid INTEGER NOT NULL REFERENCES users, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS rooms(
 id INTEGER PRIMARY KEY, name TEXT NOT NULL, owner INTEGER NOT NULL REFERENCES users,
 code TEXT NOT NULL UNIQUE, live INTEGER, stage INTEGER DEFAULT 0, message TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS members(
 room INTEGER REFERENCES rooms, uid INTEGER REFERENCES users, PRIMARY KEY(room,uid));
CREATE TABLE IF NOT EXISTS plans(
 room INTEGER REFERENCES rooms, ch INTEGER NOT NULL, task TEXT NOT NULL DEFAULT '',
 published INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(room,ch));
CREATE TABLE IF NOT EXISTS work(
 room INTEGER, ch INTEGER, uid INTEGER REFERENCES users, vote INTEGER, note TEXT DEFAULT '',
 answer INTEGER, revision INTEGER DEFAULT 0, updated INTEGER, PRIMARY KEY(room,ch,uid));
CREATE TABLE IF NOT EXISTS labs(
 room INTEGER, uid INTEGER REFERENCES users, state TEXT NOT NULL,
 revision INTEGER NOT NULL, updated INTEGER, PRIMARY KEY(room,uid));
CREATE TABLE IF NOT EXISTS attempts(login TEXT PRIMARY KEY, failures INTEGER, until_time INTEGER);
CREATE TABLE IF NOT EXISTS reviews(
 room INTEGER, ch INTEGER, uid INTEGER REFERENCES users, mode TEXT, model TEXT, content TEXT,
 notice TEXT, seen INTEGER, evaluated INTEGER, rating TEXT, comment TEXT, marked INTEGER,
 PRIMARY KEY(room,ch,uid));
CREATE TABLE IF NOT EXISTS trials(
 id INTEGER PRIMARY KEY AUTOINCREMENT, room INTEGER, ch INTEGER, uid INTEGER REFERENCES users,
 i INTEGER, j INTEGER, metrics TEXT NOT NULL, updated INTEGER, UNIQUE(room,ch,uid,i,j));
CREATE TABLE IF NOT EXISTS interaction_bank(
 id INTEGER PRIMARY KEY AUTOINCREMENT, owner INTEGER NOT NULL REFERENCES users,
 ch INTEGER NOT NULL, draft TEXT NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS interactions(
 id INTEGER PRIMARY KEY,room INTEGER NOT NULL REFERENCES rooms,ch INTEGER NOT NULL,
 kind TEXT NOT NULL,title TEXT NOT NULL,anonymous INTEGER NOT NULL,questions TEXT NOT NULL,
 created INTEGER NOT NULL,closed INTEGER,picked INTEGER REFERENCES users);
CREATE UNIQUE INDEX IF NOT EXISTS one_live_activity ON interactions(room) WHERE closed IS NULL;
CREATE INDEX IF NOT EXISTS activity_history ON interactions(room,ch,id);
CREATE TABLE IF NOT EXISTS interaction_answers(
 activity INTEGER REFERENCES interactions,uid INTEGER REFERENCES users,answers TEXT NOT NULL,
 correct INTEGER,total INTEGER,submitted INTEGER NOT NULL,PRIMARY KEY(activity,uid));
CREATE INDEX IF NOT EXISTS learner_activities ON interaction_answers(uid,activity);
CREATE TABLE IF NOT EXISTS anonymous_receipts(
 activity INTEGER REFERENCES interactions,uid INTEGER REFERENCES users,PRIMARY KEY(activity,uid)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS anonymous_ballots(
 activity INTEGER REFERENCES interactions,nonce BLOB,answers TEXT NOT NULL,PRIMARY KEY(activity,nonce)
) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS forget_receipts AFTER UPDATE OF closed ON interactions
 WHEN NEW.closed IS NOT NULL AND NEW.anonymous=1 BEGIN
 DELETE FROM anonymous_receipts WHERE activity=NEW.id;
 END;
"""


@contextmanager
def database(write=False):
    DB.parent.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(DB, timeout=8)
    c.row_factory = sqlite3.Row
    try:
        c.execute("PRAGMA foreign_keys=ON")
        if not c.execute("SELECT 1 FROM sqlite_master WHERE name='forget_receipts'").fetchone():
            c.executescript("BEGIN IMMEDIATE;\n"+SCHEMA+"\nCOMMIT;")
        with c:
            c.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            yield c
    finally:
        c.close()


def require(ok, message="没有访问权限。", code=403):
    if not ok:
        raise HTTPException(code, message)


def local(request):
    return request.headers.get("x-course-access") != "student"


def write_guard(request: Request):
    require(request.headers.get("x-course-action") == "1" and
            request.headers.get("content-type", "").split(";")[0] == "application/json")


def fingerprint(token):
    return hashlib.sha256(token.encode()).hexdigest()


def session_token(request: Request):
    return request.cookies.get(COOKIE) or request.cookies.get("classroom", "")


def issue_cookie(response, request, token, lifetime=SESSION):
    response.set_cookie(COOKIE, token, httponly=True, samesite="strict", max_age=lifetime,
                        secure=request.headers.get("x-course-secure") == "1", path="/")


def identity(request: Request):
    classroom = session_token(request)
    with database() as c:
        user = c.execute("""SELECT u.id,u.name,u.login,u.role FROM sessions s JOIN users u ON s.uid=u.id
                            WHERE token=? AND expires>?""", (fingerprint(classroom), time.time())).fetchone()
    require(user, "请重新登录。", 401)
    require(local(request) or user["role"] == "student")
    return dict(user)


def password_hash(password, salt):
    return hashlib.scrypt(password.encode(), salt=salt, n=32768, r=8, p=3, maxmem=64*1024*1024)


def invite():
    return secrets.token_hex(5).upper()


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Login(Strict):
    mode: Literal["setup", "register", "login"]
    login: str = Field(pattern=r"^[a-zA-Z0-9_.-]{3,40}$")
    password: str = Field(min_length=8, max_length=128)
    name: str = Field(default="", max_length=32)
    code: str = Field(default="", max_length=16)


def by_code(c, code):
    row = c.execute("SELECT id FROM rooms WHERE code=?", (code.strip().upper(),)).fetchone()
    require(row, "邀请码无效，请向老师确认。", 422)
    return row["id"]


@router.get("/status")
def status(request: Request):
    with database() as c:
        return {"local": local(request), "setup": local(request) and not c.execute(
            "SELECT 1 FROM users WHERE role='teacher'").fetchone()}


@router.post("/auth", dependencies=[Depends(write_guard)])
def auth(p: Login, request: Request, response: Response):
    login, now = p.login.lower(), int(time.time())
    with database() as c:
        user = c.execute("SELECT * FROM users WHERE login=?", (login,)).fetchone()
        attempt = c.execute("SELECT * FROM attempts WHERE login=?", (login,)).fetchone()
    require(not attempt or attempt["until_time"] <= now or attempt["failures"] < 8,
            "登录失败次数过多，稍后再试。", 429)
    salt = user["salt"] if user else secrets.token_bytes(16)
    digest = password_hash(p.password, salt)
    token = secrets.token_urlsafe(32)
    with database(True) as c:
        uid = None
        if p.mode == "login":
            if user and hmac.compare_digest(user["digest"], digest) and (local(request) or user["role"]=="student"):
                uid = user["id"]
            else:
                c.execute("""INSERT INTO attempts VALUES(?,1,?) ON CONFLICT(login) DO UPDATE SET
                             failures=CASE WHEN until_time<=? THEN 1 ELSE failures+1 END,until_time=excluded.until_time""",
                          (login, now+120, now))
        else:
            require(p.name.strip(), "请输入显示名。", 422)
            if p.mode == "setup":
                require(local(request) and not c.execute("SELECT 1 FROM users WHERE role='teacher'").fetchone(),
                        "教师账号已初始化或当前入口仅供学生使用。")
                role = "teacher"
            else:
                role = "student"
                room = by_code(c, p.code)
            require(not c.execute("SELECT 1 FROM users WHERE login=?", (login,)).fetchone(), "账号已使用。", 409)
            uid = c.execute("INSERT INTO users(login,name,role,salt,digest) VALUES(?,?,?,?,?)",
                            (login, p.name.strip(), role, salt, digest)).lastrowid
            if role == "student":
                c.execute("INSERT INTO members VALUES(?,?)", (room,uid))
        if uid:
            c.execute("DELETE FROM attempts WHERE login=?", (login,))
            c.execute("DELETE FROM sessions WHERE expires<=? OR token IN (?,?)",
                      (now,fingerprint(session_token(request)),fingerprint(request.cookies.get("classroom",""))))
            c.execute("INSERT INTO sessions VALUES(?,?,?)", (fingerprint(token), uid, now+SESSION))
    require(uid, "账号或密码不正确，请检查登录入口。", 401)
    issue_cookie(response, request, token)
    return {"ok":True}


@router.post("/logout", dependencies=[Depends(write_guard)])
def logout(response: Response, request: Request):
    with database(True) as c:
        c.execute("DELETE FROM sessions WHERE token IN (?,?)",
                  (fingerprint(session_token(request)),fingerprint(request.cookies.get("classroom",""))))
    response.delete_cookie(COOKIE, path="/")
    return {"ok":True}


def room_for(c, room, user):
    row = c.execute("SELECT * FROM rooms WHERE id=?", (room,)).fetchone()
    require(row and (row["owner"] == user["id"] or c.execute(
        "SELECT 1 FROM members WHERE room=? AND uid=?", (room,user["id"])).fetchone()))
    return row


class Command(Strict):
    uid: int
    action: Literal["create","join","rotate","remove","publish","start","stage","end","announce","rename"]
    room: int = 0
    ch: int = Field(1, ge=1, le=13)
    stage: int = Field(0, ge=0, le=4)
    text: str = Field("", max_length=1200)
    member: int = 0


@router.post("/control", dependencies=[Depends(write_guard)])
def control(p:Command, user=Depends(identity)):
    require(user["id"] == p.uid, "当前账号已切换，请刷新。", 409)
    room, text = p.room, p.text.strip()
    with database(True) as c:
        if p.action == "join":
            require(user["role"] == "student")
            room = by_code(c, text)
            c.execute("INSERT OR IGNORE INTO members VALUES(?,?)", (room,user["id"]))
            return {"room":room}
        require(user["role"] == "teacher")
        if p.action == "create":
            require(0 < len(text) <= 50, "请输入班级名，最多 50 字。", 422)
            room = c.execute("INSERT INTO rooms(name,owner,code) VALUES(?,?,?)",
                             (text, user["id"], invite())).lastrowid
            c.executemany("INSERT INTO plans(room,ch) VALUES(?,?)", [(room,n+1) for n in range(len(LESSONS))])
            return {"room":room}
        current = room_for(c, room, user)
        if p.action == "rename":
            require(0 < len(text) <= 50, "请输入班级名，最多 50 字。", 422)
            c.execute("UPDATE rooms SET name=? WHERE id=?", (text,room))
        elif p.action in ("rotate","remove"):
            if p.action == "remove":
                c.execute("DELETE FROM members WHERE room=? AND uid=?", (room,p.member))
            c.execute("UPDATE rooms SET code=? WHERE id=?", (invite(),room))
        elif p.action == "publish":
            c.execute("UPDATE plans SET task=?,published=1 WHERE room=? AND ch=?", (text,room,p.ch))
        elif p.action == "start":
            require(not current["live"], "请先结束当前课堂。", 409)
            c.execute("UPDATE plans SET published=1 WHERE room=? AND ch=?", (room,p.ch))
            c.execute("UPDATE rooms SET live=?,stage=0,message='' WHERE id=?", (p.ch,room))
        else:
            require(current["live"]==p.ch, "当前课堂已变化，请刷新。", 409)
            if p.action=="stage":
                c.execute("UPDATE rooms SET stage=? WHERE id=?", (p.stage,room))
            elif p.action=="announce":
                c.execute("UPDATE rooms SET message=? WHERE id=?", (text,room))
            elif p.action=="end":
                c.execute("UPDATE interactions SET closed=? WHERE room=? AND closed IS NULL",
                          (int(time.time()),room))
                c.execute("UPDATE rooms SET live=NULL,stage=0,message='' WHERE id=?", (room,))
    return {"room":room}

def check_plan(c, room, ch, user):
    room_for(c, room, user)
    row = c.execute("SELECT published FROM plans WHERE room=? AND ch=?", (room,ch)).fetchone()
    require(row and row["published"], "该章尚未发布。")


class Work(Strict):
    uid: int
    room: int
    ch: int = Field(ge=1, le=13)
    revision: int = Field(ge=0)
    vote: Literal[0,1,2] | None = None
    answer: Literal[0,1,2] | None = None
    note: str = Field("", max_length=1600)


@router.post("/work", dependencies=[Depends(write_guard)])
def save_work(p:Work,user=Depends(identity)):
    require(user["role"]=="student" and user["id"]==p.uid)
    key = (p.room,p.ch,p.uid)
    with database(True) as c:
        check_plan(c,p.room,p.ch,user)
        old = c.execute("SELECT * FROM work WHERE room=? AND ch=? AND uid=?",key).fetchone()
        require((old["revision"] if old else 0)==p.revision, "其他页面已更新这份作答，请刷新后继续。",409)
        require(not old or old["answer"] is None, "已提交离堂题，记录已锁定。",409)
        require(not old or old["vote"] is None or old["vote"]==p.vote, "首次投票已保留。",409)
        require(p.answer is None or (p.vote is not None and p.note.strip()), "请先投票并填写探究记录。",422)
        c.execute("INSERT OR REPLACE INTO work VALUES(?,?,?,?,?,?,?,?)",
                  (*key,p.vote,p.note,p.answer,p.revision+1,int(time.time())))
    return {"revision":p.revision+1}


class WheatSave(Strict):
    uid:int
    room:int
    revision:int = Field(ge=0)
    state:dict


@router.post("/lab", dependencies=[Depends(write_guard)])
def save_lab(p:WheatSave,user=Depends(identity)):
    require(user["role"]=="student" and user["id"]==p.uid)
    s=p.state
    raw=json.dumps(s,ensure_ascii=False)
    a=s.get("answer")
    require(len(raw)<160000 and type(s.get("step")) is int and 0<=s["step"]<=7 and
            s.get("depth") in range(1,9) and s.get("sample") in (0,1) and s.get("leaf") in (1,2,3,5,8)
            and isinstance(a,dict) and a.get("vote") in (-1,0,1,2) and isinstance(a.get("exit"),list)
            and len(a["exit"])==3 and all(v in (-1,0,1) for v in a["exit"])
            and isinstance(a.get("trials"),list) and all(v in (1,2,3,5,8) for v in a["trials"])
            and isinstance(a.get("depthLog"),list) and isinstance(a.get("replies"),dict),
            "实验进度格式有误。",422)
    with database(True) as c:
        check_plan(c,p.room,6,user)
        old=c.execute("SELECT revision FROM labs WHERE room=? AND uid=?",(p.room,p.uid)).fetchone()
        require((old["revision"] if old else 0)==p.revision,"其他设备已更新实验，请刷新。",409)
        c.execute("INSERT OR REPLACE INTO labs VALUES(?,?,?,?,?)",
                  (p.room,p.uid,raw,p.revision+1,int(time.time())))
    return {"revision":p.revision+1}


@router.post("/coach", dependencies=[Depends(write_guard)])
async def classroom_coach(p:Inquiry,room:int,user=Depends(identity)):
    require(user["role"]=="student")
    with database() as c:
        check_plan(c,room,6,user)
    return await ask(p)


@router.get("/lab")
def read_lab(room:int,user=Depends(identity)):
    require(user["role"]=="student")
    with database() as c:
        check_plan(c,room,6,user)
        row=c.execute("SELECT * FROM labs WHERE room=? AND uid=?",(room,user["id"])).fetchone()
        return {"revision":row["revision"],"state":json.loads(row["state"])} if row else {"revision":0,"state":None}


@router.get("/board")
def board(room:int=0,ch:int=0,user=Depends(identity)):
    teacher=user["role"]=="teacher"
    with database() as c:
        rooms=[dict(r) for r in c.execute("""SELECT id,name,live FROM rooms WHERE owner=? OR
            id IN (SELECT room FROM members WHERE uid=?) ORDER BY id DESC""",(user["id"],user["id"]))]
        result=dict(user=user,rooms=rooms,ai_notice=ai_notice())
        if not rooms:
            return result
        recent=None
        if not teacher:
            recent=c.execute("""SELECT x.room,x.ch,x.lab FROM (
                SELECT room,ch,updated,uid,0 AS lab FROM work
                UNION ALL SELECT room,6,updated,uid,1 FROM labs
                UNION ALL SELECT room,ch,updated,uid,0 FROM trials
                UNION ALL SELECT i.room,i.ch,a.submitted,a.uid,0 FROM interaction_answers a
                    JOIN interactions i ON i.id=a.activity WHERE i.closed IS NOT NULL AND i.anonymous=0
              ) x INNER JOIN members m ON x.uid=m.uid AND x.room=m.room
              WHERE x.uid=? ORDER BY x.updated DESC,x.lab DESC LIMIT 1""",(user["id"],)).fetchone()
            if recent:
                result["recent"]=dict(recent)
        room=room or next((r["id"] for r in rooms if r["live"]),None) or (recent["room"] if recent else rooms[0]["id"])
        r=room_for(c,room,user)
        require(0<=ch<=len(LESSONS),"章节不存在。",422)
        plans=[dict(p) for p in c.execute("SELECT * FROM plans WHERE room=? ORDER BY ch",(room,))]
        ch=ch or r["live"] or (recent["ch"] if recent and room==recent["room"] else None) or next((p["ch"] for p in plans if p["published"]),1)
        for plan in plans:
            plan["title"]=LESSONS[plan["ch"]-1][0]
        result.update(room=room,ch=ch,plans=plans,live=r["live"],stage=r["stage"],message=r["message"])
        if r["live"] and (not teacher or ch==r["live"]):
            from backend.interactions import live_activity
            result["interaction"]=live_activity(c,room,user)
        if teacher:
            result["code"]=r["code"]
            result["members"]=[dict(row) for row in c.execute("""SELECT u.id,u.login,u.name,w.vote,w.answer,w.note,w.updated,
              (SELECT COUNT(*) FROM trials WHERE room=m.room AND uid=u.id AND ch=?) AS trials,
              (SELECT COUNT(*) FROM work p WHERE p.uid=u.id AND p.room=m.room AND p.answer IS NOT NULL) AS completed,
              (SELECT json_extract(state,'$.step') FROM labs WHERE uid=u.id AND room=m.room) AS lab
              FROM members m JOIN users u ON m.uid=u.id LEFT JOIN work w ON w.room=m.room AND w.uid=m.uid AND w.ch=?
              WHERE m.room=? ORDER BY u.id""",(ch,ch,room))]
            result["lesson"]=chapter(ch,True)
        else:
            works={row["ch"]:dict(row) for row in c.execute("SELECT * FROM work WHERE room=? AND uid=?",(room,user["id"]))}
            lab=c.execute("SELECT 1 FROM labs WHERE room=? AND uid=?",(room,user["id"])).fetchone()
            practiced={r[0] for r in c.execute("SELECT DISTINCT ch FROM trials WHERE room=? AND uid=?",(room,user["id"]))}
            practiced.update(r[0] for r in c.execute("""SELECT DISTINCT i.ch FROM interaction_answers a
                JOIN interactions i ON a.activity=i.id WHERE i.room=? AND a.uid=?
                AND i.anonymous=0 AND i.closed IS NOT NULL""", (room,user["id"])))
            for plan in plans:
                w=works.get(plan["ch"])
                plan["progress"]="已提交" if w and w["answer"] is not None else "学习中" if w or plan["ch"] in practiced or (plan["ch"]==6 and lab) else "待学习"
            if plans[ch-1]["published"]:
                result["work"]=works.get(ch) or dict(revision=0,vote=None,answer=None,note="")
                result["lesson"]=chapter(ch,result["work"]["answer"] is not None)
    return result
