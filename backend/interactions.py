"""Teacher-led, ad hoc rounds. A published round owns a snapshot, independent of the bank."""
from collections import Counter, defaultdict
import json
import secrets
import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import Field, StrictInt, StringConstraints

from backend import interaction_ai
from backend.course import Strict, database, identity, require, room_for, write_guard
from backend.course_catalog import chapter
from backend.course_extensions import RequestKey, pair, summarize

router = APIRouter(prefix="/course/interactions")
writes = [Depends(write_guard)]
Chapter = Annotated[int, Query(ge=1, le=13)]
Choice = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Form = Literal["single", "multiple", "boolean", "text"]
MIN_ANONYMOUS = 3


class Question(Strict):
    type: Form
    prompt: str = Field(min_length=1, max_length=500)
    options: list[Choice] = Field(max_length=8)
    correct: list[StrictInt] = Field(default_factory=list, max_length=8)
    explanation: str = Field("", max_length=500)


class Draft(Strict):
    kind: Literal["ask", "poll", "survey", "quiz", "feedback", "draw"]
    title: str = Field(min_length=1, max_length=80)
    anonymous: bool = False
    questions: list[Question] = Field(max_length=12)

    def checked(self):
        self.title = self.title.strip()
        require(self.title, "请填写活动标题。", 422)
        require(not self.anonymous or self.kind == "survey", "只有问卷调查可以匿名。", 422)
        size = len(self.questions)
        if self.kind == "draw":
            require(not size, "点名不需要答题。", 422)
            return self
        require(size and (size == 1 or self.kind in ("quiz", "survey")), "请检查题目数量。", 422)
        for n, q in enumerate(self.questions, 1):
            q.prompt = q.prompt.strip()
            q.explanation = q.explanation.strip()
            require(q.prompt, f"请填写第 {n} 题的题干。", 422)
            if self.kind == "ask":
                require(q.type == "text", "即时提问需要文字作答。", 422)
            if self.kind == "feedback":
                require(q.type == "single", "课堂反馈请选择单选题。", 422)
            if q.type == "text":
                require(not q.options and self.kind in ("ask", "survey"), "请检查文字题类型。", 422)
            else:
                require(2 <= len(q.options) == len(set(q.options)), f"第 {n} 题至少要有两个不同选项，且不能重复。", 422)
                if q.type == "boolean":
                    require(q.options == ["正确", "错误"], "判断题选项应为正确、错误。", 422)
            if self.kind == "quiz":
                require((len(q.correct) >= 2 if q.type == "multiple" else len(q.correct) == 1)
                        and len(set(q.correct)) == len(q.correct)
                        and all(0 <= i < len(q.options) for i in q.correct),
                        f"请检查第 {n} 题的正确答案，多选题至少选两项。", 422)
                q.correct.sort()
            else:
                require(not q.correct and (self.kind == "ask" or not q.explanation),
                        "请检查题型和答案。", 422)
        return self


class Publish(RequestKey):
    draft: Draft


class Save(Publish):
    id: int | None = None


class Target(RequestKey):
    id: int


class Response(Target):
    answers: list[str | list[StrictInt]] = Field(min_length=1, max_length=12)


class Generate(RequestKey):
    id: int | None = Field(None, ge=1)
    prompt: str = Field("", max_length=500)
    form: Form
    offline: bool = False


class Analyze(RequestKey):
    id: int | None = None
    offline: bool = False


def _owner(c, room, user, uid=None):
    require(user["role"] == "teacher" and (uid is None or uid == user["id"]))
    return room_for(c, room, user)


def _get(c, room, ch, activity):
    row = c.execute("SELECT * FROM interactions WHERE id=? AND room=? AND ch=?",
                    (activity, room, ch)).fetchone()
    require(row, "该互动不在本班本章。", 404)
    return row


def _template(row):
    return dict(id=row["id"], updated=row["updated"], ch=row["ch"], **json.loads(row["draft"]))


@router.get("/bank")
def bank(room: int, ch: Chapter, user=Depends(identity)):
    with database() as c:
        _owner(c, room, user)
        return [_template(row) for row in c.execute(
            "SELECT * FROM interaction_bank WHERE owner=? ORDER BY updated DESC,id DESC", (user["id"],))]


@router.post("/save", dependencies=writes)
def save(p: Save, user=Depends(identity)):
    with database(True) as c:
        _owner(c, p.room, user, p.uid)
        values = (p.ch, p.draft.checked().model_dump_json(), int(time.time()), p.uid)
        if p.id is None:
            key = c.execute("INSERT INTO interaction_bank(ch,draft,updated,owner) VALUES(?,?,?,?)",
                            values).lastrowid
        else:
            key = p.id
            changed = c.execute("UPDATE interaction_bank SET ch=?,draft=?,updated=? WHERE owner=? AND id=?",
                                (*values, key))
            require(changed.rowcount == 1, "题库里已没有这项活动。", 404)
        return _template(c.execute("SELECT * FROM interaction_bank WHERE id=?", (key,)).fetchone())


@router.post("/remove", dependencies=writes)
def remove(p: Target, user=Depends(identity)):
    with database(True) as c:
        _owner(c, p.room, user, p.uid)
        result = c.execute("DELETE FROM interaction_bank WHERE owner=? AND id=?", (p.uid, p.id))
        require(result.rowcount, "题库里已没有这项活动。", 404)
        return {"ok": True}


def _summary(row, submitted):
    return dict(id=row["id"], kind=row["kind"], title=row["title"], anonymous=bool(row["anonymous"]),
                created=row["created"], closed=row["closed"], submitted=submitted)


def _stats(questions, entries):
    result = []
    for i, q in enumerate(questions):
        answers = [entry["answers"][i] for entry in entries]
        texts = answers if q["type"] == "text" else []
        counts = Counter(index for choices in answers if isinstance(choices, list) for index in choices)
        right = sum(a == q["correct"] for a in answers) if q["correct"] else None
        result.append(dict(counts=[counts[n] for n in range(len(q["options"]))], right=right,
                           textCount=len(texts), signals=interaction_ai.text_signals(texts) if texts else {}))
    return result


def _entries(c, row):
    if row["anonymous"]:
        rows = c.execute("SELECT answers FROM anonymous_ballots WHERE activity=? ORDER BY random()", (row["id"],))
        return [dict(name="", answers=json.loads(item["answers"]), correct=None, total=None) for item in rows]
    rows = c.execute("""SELECT a.*,u.name FROM interaction_answers a JOIN users u ON u.id=a.uid
                        JOIN members m ON m.uid=a.uid AND m.room=? WHERE a.activity=? ORDER BY a.uid""",
                     (row["room"], row["id"]))
    return [dict(name=item["name"], answers=json.loads(item["answers"]),
                 correct=item["correct"], total=item["total"]) for item in rows]


def _view(c, row, user):
    teacher = user["role"] == "teacher"
    closed = row["closed"] is not None
    key = (row["id"], user["id"])
    questions = json.loads(row["questions"])
    data = dict(questions=questions, picked=None, sealed=False, stats=[], entries=[],
                responded=False, mine=None, correct=None, total=None)
    submitted = 0
    if row["picked"] is not None:
        data["picked"] = dict(c.execute("SELECT name FROM users WHERE id=?", (row["picked"],)).fetchone())
    elif teacher:
        if row["anonymous"]:
            submitted = c.execute("SELECT count(*) FROM anonymous_ballots WHERE activity=?", key[:1]).fetchone()[0]
            data["sealed"] = not closed or submitted < MIN_ANONYMOUS
        if not data["sealed"]:
            entries = _entries(c, row)
            submitted = len(entries)
            data.update(entries=entries, stats=_stats(questions, entries))
    elif row["anonymous"]:
        data["responded"] = bool(c.execute(
            "SELECT 1 FROM anonymous_receipts WHERE activity=? AND uid=?", key).fetchone())
    else:
        own = c.execute("SELECT * FROM interaction_answers WHERE activity=? AND uid=?", key).fetchone()
        if own:
            data.update(responded=True, mine=json.loads(own["answers"]))
            if closed:
                data.update(correct=own["correct"], total=own["total"])
        if not closed or not own or row["kind"] != "quiz":
            for q in questions:
                q.update(correct=[], explanation="")
    return {**_summary(row, submitted), **data}


def live_activity(c, room, user):
    row = c.execute("SELECT * FROM interactions WHERE room=? AND closed IS NULL", (room,)).fetchone()
    return _view(c, row, user) if row else None


def _pick(c, room):
    # Prefer the least often selected current members. Choose uniformly within ties.
    rows = c.execute("""SELECT m.uid,count(i.id) AS times FROM members m
        LEFT JOIN interactions i ON i.room=m.room AND i.picked=m.uid
        WHERE m.room=? GROUP BY m.uid ORDER BY times""", (room,)).fetchall()
    require(rows, "班级中还没有学生，加入后再点名。", 409)
    return secrets.choice([r["uid"] for r in rows if r["times"] == rows[0]["times"]])


@router.post("/publish", dependencies=writes)
def publish(p: Publish, user=Depends(identity)):
    with database(True) as c:
        current = _owner(c, p.room, user, p.uid)
        require(current["live"] == p.ch, "请先在本章开始授课。", 409)
        require(not c.execute("SELECT id FROM interactions WHERE room=? AND closed IS NULL", (p.room,)).fetchone(),
                "本班已有进行中的互动，请先结束。", 409)
        d = p.draft.checked()
        picked = _pick(c, p.room) if d.kind == "draw" else None
        key = c.execute("""INSERT INTO interactions(room,ch,kind,title,anonymous,questions,created,picked)
                           VALUES(?,?,?,?,?,?,?,?)""",
                        (p.room, p.ch, d.kind, d.title, d.anonymous,
                         json.dumps([q.model_dump() for q in d.questions], ensure_ascii=False),
                         int(time.time()), picked)).lastrowid
        return _view(c, _get(c, p.room, p.ch, key), user)


@router.post("/close", dependencies=writes)
def close(p: Target, user=Depends(identity)):
    with database(True) as c:
        _owner(c, p.room, user, p.uid)
        row = _get(c, p.room, p.ch, p.id)
        if row["closed"] is None:
            c.execute("UPDATE interactions SET closed=? WHERE id=?", (int(time.time()), p.id))
        return _view(c, _get(c, p.room, p.ch, p.id), user)


def _grade(questions, answers):
    require(len(questions) == len(answers), "请完成所有题目后再提交。", 422)
    checked, score = [], 0
    for n, (q, a) in enumerate(zip(questions, answers), 1):
        if q["type"] == "text":
            require(isinstance(a, str) and 0 < len(a.strip()) <= 1000,
                    f"第 {n} 题请填写 1 至 1000 字的回答。", 422)
            checked.append(a.strip())
        else:
            require(isinstance(a, list) and 0 < len(a) == len(set(a))
                    and (q["type"] == "multiple" or len(a) == 1)
                    and all(0 <= i < len(q["options"]) for i in a),
                    f"第 {n} 题选项有误。", 422)
            checked.append(sorted(a))
            score += sorted(a) == q["correct"]
    return json.dumps(checked, ensure_ascii=False), score


@router.post("/submit", dependencies=writes)
def submit(p: Response, user=Depends(identity)):
    require(user["role"] == "student" and user["id"] == p.uid)
    with database(True) as c:
        room = room_for(c, p.room, user)
        row = _get(c, p.room, p.ch, p.id)
        require(room["live"] == p.ch and row["closed"] is None, "本轮互动已经结束。", 409)
        require(row["kind"] != "draw", "点名无需提交答案。", 422)
        answers, score = _grade(json.loads(row["questions"]), p.answers)
        key = (p.id, p.uid)
        if row["anonymous"]:
            receipt = c.execute("INSERT OR IGNORE INTO anonymous_receipts VALUES(?,?)", key)
            require(receipt.rowcount == 1, "你已提交本轮问卷。", 409)
            # No identity, timestamp, shared id or insertion sequence in the ballot table.
            c.execute("INSERT INTO anonymous_ballots VALUES(?,?,?)", (p.id, secrets.token_bytes(16), answers))
        else:
            quiz = row["kind"] == "quiz"
            result = c.execute("INSERT OR IGNORE INTO interaction_answers VALUES(?,?,?,?,?,?)",
                               (*key, answers, score if quiz else None,
                                len(p.answers) if quiz else None, int(time.time())))
            require(result.rowcount == 1, "你已提交本轮作答。", 409)
        return _view(c, row, user)


@router.get("/history")
def history(room: int, ch: Chapter, user=Depends(identity)):
    with database() as c:
        room_for(c, room, user)
        if user["role"] == "student":
            rows = c.execute("""SELECT i.* FROM interactions i LEFT JOIN interaction_answers a
                ON a.activity=i.id AND a.uid=? WHERE i.room=? AND i.ch=? AND i.anonymous=0
                AND i.closed IS NOT NULL AND (i.picked=? OR a.uid IS NOT NULL) ORDER BY i.id DESC""",
                             (user["id"], room, ch, user["id"]))
            return [_summary(row, 0) for row in rows]
        rows = c.execute("""SELECT i.*, CASE WHEN i.anonymous=1 THEN
            (SELECT count(*) FROM anonymous_ballots WHERE activity=i.id)
            ELSE (SELECT count(*) FROM interaction_answers a JOIN members m ON m.uid=a.uid AND m.room=i.room
            WHERE a.activity=i.id) END AS submitted FROM interactions i
            WHERE i.room=? AND i.ch=? AND i.closed IS NOT NULL ORDER BY i.id DESC""", (room, ch))
        return [_summary(row, row["submitted"]) for row in rows]


@router.get("/detail")
def detail(room: int, ch: Chapter, id: int, user=Depends(identity)):
    with database() as c:
        room_for(c, room, user)
        row = _get(c, room, ch, id)
        result = _view(c, row, user)
        if user["role"] == "student" and row["closed"] is not None:
            require(not row["anonymous"] and (result["responded"] or row["picked"] == user["id"]))
        return result


def _aggregate(c, row, user):
    if row["kind"] == "draw":
        return None
    activity = _view(c, row, user)
    if activity["sealed"]:
        return None
    # Deliberately exclude the response rows, explanations, roster and student identifiers.
    questions = [
        dict(**{k: q[k] for k in ("prompt", "options", "type", "correct")}, **stat)
        for q, stat in zip(activity["questions"], activity["stats"])
    ]
    return dict(kind=row["kind"], title=row["title"], submitted=activity["submitted"], questions=questions)


def _evidence(p, user, focus=None):
    with database() as c:
        _owner(c, p.room, user, p.uid)
        key = (p.room, p.ch)
        if focus is not None:
            selected = _aggregate(c, _get(c, *key, focus), user)
            require(selected, "点名不评分，匿名问卷须结束且满 3 份后才能分析。", 409)
            return dict(focus=selected, offline=p.offline)

        lesson = chapter(p.ch, True)
        plan = c.execute("SELECT task FROM plans WHERE room=? AND ch=?", key).fetchone()
        work = c.execute("""SELECT w.vote,w.answer FROM members m LEFT JOIN work w
            ON m.room=w.room AND m.uid=w.uid AND w.ch=? WHERE m.room=?""", (p.ch, p.room)).fetchall()
        votes = Counter(w["vote"] for w in work)
        trials, frequency, examples = defaultdict(list), Counter(), {}
        for row in c.execute("""SELECT t.uid,t.i,t.j,t.metrics FROM trials t JOIN members m
            ON t.room=m.room AND t.uid=m.uid WHERE t.room=? AND t.ch=? ORDER BY t.id DESC""", key):
            trials[row["uid"]].append(row)
            params = (row["i"], row["j"])
            frequency[params] += 1
            examples[params] = row
        common = [examples[k] for k, _ in frequency.most_common(4)]
        samples = summarize(p.ch, [dict(i=r["i"], j=r["j"], metrics=json.loads(r["metrics"])) for r in common])
        recent = []
        for row in c.execute("""SELECT * FROM interactions i WHERE room=? AND ch=? AND kind!='draw'
                AND (anonymous=0 OR (closed IS NOT NULL AND
                  (SELECT count(*) FROM anonymous_ballots WHERE activity=i.id)>=?))
                ORDER BY id DESC LIMIT 3""", (*key, MIN_ANONYMOUS)):
            item = _aggregate(c, row, user)
            if item:
                recent.append(item)
        return dict(task=plan["task"] or lesson["activity"], classSize=len(work),
                    voteCounts=[votes[i] for i in range(len(lesson["choices"]))],
                    exitSubmitted=sum(w["answer"] is not None for w in work),
                    exitCorrect=sum(w["answer"] == lesson["correct"] for w in work),
                    experimentStudents=len(trials), experimentRuns=sum(frequency.values()),
                    comparisons=sum(bool(pair(rows)) for rows in trials.values()),
                    experimentSamples=samples, focus=None, recent=recent, offline=p.offline)


@router.post("/generate", dependencies=writes)
async def generate(p: Generate, user=Depends(identity)):
    # End the read transaction before the model call. Never publish on a model's behalf.
    evidence = _evidence(p, user, p.id)
    result = await interaction_ai.generate(p.ch, p.prompt.strip(), p.form, evidence)
    result["draft"] = Draft.model_validate(result["draft"]).checked().model_dump()
    return result


@router.post("/analyze", dependencies=writes)
async def analyze(p: Analyze, user=Depends(identity)):
    evidence = _evidence(p, user, p.id)
    return await interaction_ai.analyze(p.ch, evidence)
