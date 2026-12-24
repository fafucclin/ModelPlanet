"""One account, one read model. No answers or chat transcripts are copied here.

Course evidence stays in the classroom database. Independent study evidence is
read from the same per-account database used by the actual learning tools.
"""
from collections import Counter, defaultdict
from contextlib import closing
from dataclasses import dataclass, field
from datetime import datetime
import json
from typing import Literal, get_args

from fastapi import APIRouter, Depends, Query, Response

from backend import course
from backend.account_scope import for_user
from backend.course_catalog import chapter
from backend.course_extensions import pair
from backend.curriculum import BY_ID, LESSONS, checked_attempt
from backend.planet_models import MODELS
from backend.study_api import OPERATIONS, PANELS, STAGES


Source = Literal["教材", "实训", "工坊", "课堂", "互动", "专项", "评价"]
ACTIVITIES = {"ask": "即时提问", "poll": "快速投票", "survey": "问卷调查",
              "quiz": "随堂测验", "draw": "随机点名", "feedback": "课堂反馈"}
HISTORY = "/#classroom/experiments"

# Existing course profile areas. Each study unit, completed workshop and
# classroom task contributes once, in its own unit. No synthetic mastery score.
AREAS = (
    ("学习基础与优化", (1, 2), ("ml-intro", "train-infer", "features", "linear", "splits"),
     ("error", "sensitivity"), ("linear", "ridge", "lasso", "elastic", "poisson", "svr")),
    ("分类与判别", (3, 4, 5), ("local-models", "metrics"),
     ("regularization",), ("logistic", "gaussian_nb", "svc")),
    ("树模型与集成", (6, 7, 8), ("trees", "generalize", "controlled"),
     ("forest",), ("knn_c", "knn_r", "tree_c", "tree_r", "forest_c", "forest_r", "boost_c", "boost_r")),
    ("无监督学习", (9, 10), ("task-types", "preprocess"), (), ()),
    ("神经网络与决策", (11, 12, 13),
     ("transformers", "transfer", "rag", "multimodal", "agents", "responsible"), (), ()),
)
# Related reading, not equivalent coursework. A lesson check never submits an exit ticket.
READING = {
    1: "features", 2: "linear", 3: "metrics", 4: "local-models", 5: "metrics",
    6: "trees", 7: "trees", 8: "generalize", 9: "task-types", 10: "preprocess",
    11: "transformers", 12: "transformers", 13: "agents",
}


def _seconds(value):
    if isinstance(value, int):
        return value
    try:
        return int(datetime.fromisoformat(value).timestamp())
    except (TypeError, ValueError, OSError, OverflowError):
        # Older imports may have no usable time. Never invent a time of activity.
        return 0


@dataclass
class Evidence:
    teacher_view: bool
    events: list = field(default_factory=list)
    passed: set = field(default_factory=set)
    visits: dict = field(default_factory=dict)
    mechanisms: set = field(default_factory=set)
    models: Counter = field(default_factory=Counter)
    tasks: list = field(default_factory=list)

    def add(self, stamp, source, title, detail, href=HISTORY, room_label=None, activity=None):
        if self.teacher_view and room_label is None:
            return
        event = dict(at=_seconds(stamp), source=source, title=title, detail=detail,
                     href="" if self.teacher_view else href)
        if room_label is not None:
            event["roomLabel"] = room_label
        if activity:
            # Teacher-entered titles belong only on the local timeline.
            event["activity"] = activity
        self.events.append(event)


def _personal(connect, uid, data):
    """Use only fixed labels and validated identifiers, never free text from imports."""
    with for_user(uid), closing(connect()) as c:
        c.execute("BEGIN")
        tables = {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}

        def documents(table):
            # All table names are constants in this function.
            if table in tables:
                for row in c.execute(f"SELECT content FROM {table} ORDER BY rowid"):
                    yield json.loads(row[0])

        for item in documents("study_progress"):
            key = item["id"]
            if key not in BY_ID:
                continue
            lesson = BY_ID[key]
            href = "/#classroom/learning/" + key
            opened = item.get("last_opened_at") or item.get("first_opened_at")
            if opened:
                data.visits[key] = _seconds(opened)
                data.add(opened, "教材", lesson["title"], "打开课题", href)
            if item.get("read_at"):
                data.add(item["read_at"], "教材", lesson["title"], "已读完课题", href)
            for i, attempt in enumerate(item["attempts"]):
                passed = checked_attempt(lesson, attempt, item.get("version", 1))["correct"]
                if passed:
                    data.passed.add(key)
                result = "检查通过" if passed else "需要复习"
                data.add(attempt["submitted_at"], "教材", lesson["title"],
                         f"第 {i + 1} 次检查 · {result}", href)

        for item in documents("island_attempts"):
            panel = item.get("panel")
            if panel not in PANELS:
                continue
            done = item["stage"] == "complete"
            if done:
                data.mechanisms.add(panel)
            href = "/#mechanisms/classification" if panel == "forest" else "/#mechanisms/concepts/" + panel
            data.add(item.get("updated_at") or item.get("created_at"), "工坊", PANELS[panel],
                     "已完成探索" if done else "探索进行中", href)

        if "planet_runs" in tables:
            runs = c.execute("""
                SELECT json_extract(content,'$.operation'),json_extract(content,'$.state'),
                       json_extract(content,'$.spec.model'),json_extract(content,'$.created_at')
                FROM planet_runs ORDER BY rowid""")
            for operation, state, model, at in runs:
                if operation not in OPERATIONS or model not in MODELS:
                    continue
                if state == "completed" and operation in ("train", "decision"):
                    data.models[model] += 1
                if not data.teacher_view:
                    status = {"completed": "完成", "restored": "等待复算", "failed": "未完成",
                              "cancelled": "已取消"}.get(state, "尚未完成")
                    data.add(at, "实训", MODELS[model]["title"], OPERATIONS[operation] + " · " + status)

        if data.teacher_view:
            return
        for item in documents("study_events"):
            # Checks, reads and opens were taken from the authoritative lesson above.
            if item["kind"] == "step_open":
                data.add(item["created_at"], "实训", "实验步骤", STAGES[item.get("step") or 0])
            elif item["kind"] == "config_change":
                data.add(item["created_at"], "实训", "配置调整", "修改实验配置")
        for item in documents("planet_plans"):
            data.add(item["created_at"], "实训", "对照实验建议",
                     "已发起验证" if item.get("execution_id") else "已生成建议")
        for item in documents("planet_quizzes"):
            if item.get("answer"):
                data.add(item["answer"].get("submitted_at"), "实训", "迁移情境", "已提交理解检查")
        # Legacy foundations count neither as workshop completions nor as course credits.
        if "records" in tables:
            for row in c.execute("SELECT created_at FROM records ORDER BY id"):
                data.add(row[0], "实训", "基础实验", "已保存实验记录")
        for item in documents("learning_attempts"):
            data.add(item.get("completed_at") or item.get("created_at"), "工坊", "基础实验",
                     "已完成" if item.get("completed_at") else "已开始", "/#mechanisms/studio")
        for table in ("action_plans", "island_actions"):
            for item in documents(table):
                execution = item.get("execution") or {}
                data.add(execution.get("executed_at") or item.get("created_at"), "工坊",
                         "基础实验建议", "已验证" if execution else "已生成建议")

def _interactions(c, uid, room):
    """Only finalized, non-anonymous evidence from the learner's current classes."""
    rounds = defaultdict(list)
    for row in c.execute("""
        SELECT i.room,i.ch,i.id,i.kind,i.title,i.created,a.submitted,a.correct,a.total
        FROM members m JOIN interactions i ON m.room=i.room
        LEFT JOIN interaction_answers a ON a.activity=i.id AND a.uid=m.uid
        WHERE m.uid=? AND (? IS NULL OR m.room=?) AND i.anonymous=0
          AND i.closed IS NOT NULL AND ((i.kind='draw' AND i.picked=m.uid)
              OR (i.kind<>'draw' AND a.uid IS NOT NULL))
        ORDER BY i.closed,i.id""", (uid, room, room)):
        rounds[row["room"], row["ch"]].append(row)
    return rounds


def _add_rounds(data, rows, ch, href, room_label):
    """Keep drawing a name, submitting work and graded questions distinct."""
    draws = items = correct = 0
    review = None
    for row in rows:
        kind = row["kind"]
        title = f"第 {ch} 章 · {ACTIVITIES[kind]}"
        link = f"{href}&activity={row['id']}"
        if kind == "draw":
            draws += 1
            detail = "被点名，单独记录"
        elif kind == "quiz":
            items += row["total"]
            correct += row["correct"]
            misses = row["total"] - row["correct"]
            review = link if misses else None
            detail = f"答对 {row['correct']} / {row['total']} 题"
            if misses:
                detail += f" · {misses} 题待复习"
        else:
            detail = "已提交"
        data.add(row["submitted"] or row["created"], "互动", title, detail,
                 link, room_label, row["title"])
    return dict(interactions=len(rows) - draws, draws=draws, quizItems=items,
                quizCorrect=correct, quizReview=review)


def _classroom(c, uid, room, data):
    """Only current membership in a published class permits work to surface."""
    trials = defaultdict(list)
    for row in c.execute("""
        SELECT t.room,t.ch,t.i,t.j,t.updated FROM trials t JOIN members m
        ON m.room=t.room AND m.uid=t.uid
        WHERE t.uid=? AND (? IS NULL OR t.room=?) ORDER BY t.id DESC""", (uid, room, room)):
        trials[row["room"], row["ch"]].append(row)

    rounds = _interactions(c, uid, room)
    tasks = c.execute("""
        SELECT p.room,p.ch,r.name,r.live,w.vote,w.answer,w.updated,trim(w.note)<>'' AS noted,
               v.mode,v.evaluated,v.rating,v.marked,l.updated AS saved,
               json_extract(l.state,'$.step') AS step
        FROM members m JOIN rooms r ON r.id=m.room JOIN plans p ON p.room=m.room
        LEFT JOIN work w ON w.room=p.room AND w.uid=m.uid AND w.ch=p.ch
        LEFT JOIN reviews v ON v.room=p.room AND v.uid=m.uid AND v.ch=p.ch
        LEFT JOIN labs l ON l.room=p.room AND l.uid=m.uid AND p.ch=6
        WHERE m.uid=? AND p.published=1 AND (? IS NULL OR m.room=?)
        ORDER BY p.room,p.ch""", (uid, room, room))
    for row in tasks:
        ch, rid = row["ch"], row["room"]
        lesson = chapter(ch, True)
        name = f"第 {ch} 章 · {lesson['title']}"
        href = f"/course?room={rid}&ch={ch}"
        interactions = rounds[rid, ch]
        stats = _add_rounds(data, interactions, ch, href, row["name"])
        runs = trials[rid, ch]
        submitted = row["answer"] is not None
        correct = row["answer"] == lesson["correct"]
        compared = bool(pair(runs))
        has_lab = row["saved"] is not None
        started = bool(runs or row["vote"] is not None or row["noted"] or has_lab)
        latest = max(row["updated"] or 0, row["saved"] or 0, row["marked"] or 0,
                     runs[0]["updated"] if runs else 0,
                     max((r["submitted"] or 0 for r in interactions), default=0))
        data.tasks.append(dict(ch=ch, room=rid, roomLabel=row["name"], title=name, href=href,
                               trials=len(runs), submitted=submitted, correct=correct,
                               started=started, paired=compared, feedback=bool(row["rating"]),
                               wheat=has_lab, revise=row["rating"] == "需补证据",
                               live=ch == row["live"], at=latest, **stats))
        if runs:
            label = "已形成单变量对照" if compared else "尚缺单变量对照"
            data.add(runs[0]["updated"], "课堂", name, f"{len(runs)} 组实验参数 · {label}",
                     href, row["name"])
        if row["updated"] is not None:
            if submitted:
                result = "离堂题答对" if correct else "离堂题待复习"
            else:
                result = " · ".join(t for active, t in (
                    (row["vote"] is not None, "已有首答"), (row["noted"], "已记探究笔记"))
                                     if active) or "保存了草稿"
            data.add(row["updated"], "课堂", name, result, href, row["name"])
        if has_lab:
            data.add(row["saved"], "专项", "第 6 章 · 小麦识别实验",
                     f"已保存至第 {row['step'] + 1} 步，共 8 步", href + "&lab=1", row["name"])
        if row["evaluated"] is not None:
            label = "已获得 AI 评价" if row["mode"] == "online" else "已获得本地规则评价"
            data.add(row["evaluated"], "评价", name, label, href, row["name"])
        if row["marked"] is not None:
            # Feedback remains in the chapter and never enters the AI summary.
            label = "教师建议补充证据" if row["rating"] == "需补证据" else "教师已复核"
            data.add(row["marked"], "评价", name, label, href, row["name"])


def _totals(tasks):
    return dict(published=len(tasks), **{
        field: sum(t[field] for t in tasks)
        for field in ("submitted", "correct", "trials", "paired", "feedback", "wheat",
                      "interactions", "draws", "quizItems", "quizCorrect")
    })


def _recommend(data, tasks, lessons):
    """Actionable next step, based on observable gaps only. No answer key or raw text."""
    ordered = sorted(tasks, key=lambda t: -t["at"])
    for check, destination, hint in (
        (lambda t: t["live"] and not t["submitted"], "href", "课堂正在进行，跟随教师提示完成本章活动。"),
        (lambda t: t["revise"], "href", "查看教师反馈，补做一组实验，核对原有解释。"),
        (lambda t: t["quizReview"], "quizReview", "查看本章最近一次随堂测验的错题，重新说明判断依据。"),
        (lambda t: t["submitted"] and not t["correct"], "href", "离堂题需要复习，回看讲评并重新验证。"),
        (lambda t: t["started"] and not t["submitted"], "href", "接着上次的课堂探究，补齐记录并提交离堂题。"),
        (lambda t: t["submitted"] and not t["paired"], "href", "本章尚缺单变量对照，试着只改一个条件重新实验。"),
        (lambda t: not t["submitted"], "href", "教师已发布任务，先独立判断，再用实验验证。"),
    ):
        target = next((t for t in ordered if check(t)), None)
        if target:
            lesson = READING[target["ch"]]
            if not data.teacher_view and not target["live"]:
                action = "回看" if lesson in data.passed else "可先读"
                hint += f"{action}《{BY_ID[lesson]['title']}》。"
            return dict(ch=target["ch"], title=target["title"], room=target["room"],
                        roomLabel=target["roomLabel"], hint=hint, lesson=lesson,
                        href="" if data.teacher_view else target[destination])

    if data.teacher_view:
        return dict(ch=None, lesson=None, room=None, href="", title="课堂学习记录",
                    hint="结合本章对照结果开展反馈。" if tasks else "本领域尚无已发布的课堂任务。")
    todo = [key for key in lessons if key not in data.passed]
    if todo:
        opened = [key for key in todo if key in data.visits]
        related = next((READING[t["ch"]] for t in ordered if READING[t["ch"]] in todo), None)
        lesson = max(opened, key=data.visits.get) if opened else related or todo[0]
        hint = ("继续上次的自主学习，完成课后小检查。" if opened else
                "结合已完成的课堂任务，复习对应知识并自测。" if related else
                "打开课题，读完后独立完成小检查。")
        return dict(ch=None, room=None, lesson=lesson, title=BY_ID[lesson]["title"], hint=hint,
                    href="/#classroom/learning/" + lesson)
    return dict(ch=None, room=None, lesson=None, href="/#classroom/classification",
                title="迁移到新的分类任务", hint="换一组样本，检验原来的判断是否仍然成立。")


def _collect(connect, uid, viewer=None, room=None):
    data = Evidence(teacher_view=viewer is not None)
    with course.database() as c:
        if data.teacher_view:
            # Verify both joins before selecting the target account's personal database.
            allowed = c.execute("""
                SELECT 1 FROM rooms r JOIN members m ON r.id=m.room
                JOIN users u ON m.uid=u.id AND u.role='student'
                WHERE r.owner=? AND r.id=? AND m.uid=?""", (viewer, room, uid)).fetchone()
            course.require(allowed, "只能查看本人所授班级中的学生。")
        _classroom(c, uid, room, data)
    _personal(connect, uid, data)
    # Several writes can share a second. Surface the later feedback before the activity.
    data.events.reverse()
    data.events.sort(key=lambda e: -e["at"])
    totals = dict(**_totals(data.tasks), lessons=len(data.passed), lessonTotal=len(LESSONS),
                  experiments=sum(data.models.values()), mechanisms=len(data.mechanisms),
                  mechanismTotal=len(PANELS))
    action = _recommend(data, data.tasks, [lesson["id"] for lesson in LESSONS])
    return data, totals, action


def _domains(data):
    for title, chapters, lessons, panels, models in AREAS:
        tasks = [t for t in data.tasks if t["ch"] in chapters]
        action = _recommend(data, tasks, lessons)
        yield dict(title=title, **_totals(tasks), lessons=len(data.passed.intersection(lessons)),
                   lessonTotal=len(lessons), mechanisms=len(data.mechanisms.intersection(panels)),
                   experiments=sum(data.models[key] for key in models),
                   hint=action["hint"], href=action["href"])


def portfolio_summary(connect, uid):
    """No identifiers or free text for model use. Keep room/href local to the UI."""
    data, totals, action = _collect(connect, uid)
    areas = [{key: row[key] for key in ("title", "lessons", "lessonTotal", "experiments",
                                       "mechanisms", "submitted", "published", "paired",
                                       "interactions", "quizItems", "quizCorrect")}
             for row in _domains(data)
             if row["lessons"] or row["experiments"] or row["mechanisms"] or row["published"]]
    return dict(totals=totals, areas=areas,
                next={key: action[key] for key in ("ch", "lesson", "title", "hint", "room", "href")},
                recent=[{k: e[k] for k in ("source", "title", "detail")} for e in data.events[:4]])


def make_router(connect):
    router = APIRouter(prefix="/course")

    @router.get("/portfolio")
    def portfolio(response: Response, uid: int | None = Query(None, ge=1, le=2**53-1),
                  room: int | None = Query(None, ge=1, le=2**53-1),
                  source: Source | None = None, offset: int = Query(0, ge=0),
                  limit: int = Query(50, ge=1, le=100), user=Depends(course.identity)):
        response.headers["Cache-Control"] = "private, no-store"
        if uid is not None or room is not None:
            course.require(user["role"] == "teacher" and uid is not None and room is not None)
            data, totals, action = _collect(connect, uid, user["id"], room)
        else:
            data, totals, action = _collect(connect, user["id"])
        counts = Counter(e["source"] for e in data.events)
        events = data.events if source is None else [e for e in data.events if e["source"] == source]
        return dict(scope="teacher" if data.teacher_view else "self", totals=totals,
                    next=action, domains=list(_domains(data)),
                    timeline=events[offset:offset + limit], timelineTotal=len(events),
                    timelineCounts={s: counts[s] for s in get_args(Source)})

    return router
