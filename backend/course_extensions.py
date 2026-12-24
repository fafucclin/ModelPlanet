"""Chapter experiments, formative reviews and aggregate teaching evidence."""
import json
import time
from collections import defaultdict
from typing import Literal

from fastapi import APIRouter, Depends, Query
from pydantic import Field

from backend import coach
from backend.course import Strict, check_plan, database, identity, require, room_for, write_guard
from backend.course_catalog import chapter
from backend.course_experiments import config, run

router = APIRouter(prefix="/course")
writes = [Depends(write_guard)]


class RequestKey(Strict):
    room: int
    ch: int = Field(ge=1, le=13)
    uid: int


class Params(RequestKey):
    i: int = Field(ge=0)
    j: int = Field(ge=0)


def access(c, room, ch, user):
    if user["role"] == "teacher":
        room_for(c, room, user)
    else:
        check_plan(c, room, ch, user)


def history(c, key):
    return [dict(i=r["i"], j=r["j"], metrics=json.loads(r["metrics"]), updated=r["updated"])
            for r in c.execute("SELECT * FROM trials WHERE room=? AND ch=? AND uid=? ORDER BY id DESC", key)]


def pair(rows):
    """Select the most recent pair differing on exactly one control."""
    for idx, a in enumerate(rows):
        for b in rows[idx+1:]:
            if (a["i"] == b["i"]) != (a["j"] == b["j"]):
                return [b, a]
    return []


@router.get("/practice")
def practice(room: int, ch: int = Query(ge=1, le=13), user=Depends(identity)):
    with database() as c:
        access(c,room,ch,user)
        rows=history(c,(room,ch,user["id"]))
    return dict(**config(ch), history=rows, latest=run(ch,rows[0]["i"],rows[0]["j"]) if rows else None)


@router.post("/practice", dependencies=writes)
def simulate(p: Params, user=Depends(identity)):
    require(p.uid == user["id"])
    with database() as c:
        access(c,p.room,p.ch,user)
    controls=config(p.ch)["controls"]
    require(p.i<len(controls[0]["options"]) and p.j<len(controls[1]["options"]), "参数超出实验范围。",422)
    data=run(p.ch,p.i,p.j)
    if user["role"]=="teacher":
        return dict(latest=data,history=[])
    key=p.room,p.ch,p.uid
    with database(True) as c:
        check_plan(c,p.room,p.ch,user)
        c.execute("""INSERT OR REPLACE INTO trials(room,ch,uid,i,j,metrics,updated) VALUES(?,?,?,?,?,?,?)""",
                  (*key,p.i,p.j,json.dumps(data["metrics"],ensure_ascii=False),int(time.time())))
        return dict(latest=data,history=history(c,key))


def review_access(c, key, user):
    room,ch,uid=key
    check_plan(c,room,ch,user)
    if user["role"]=="teacher":
        require(c.execute("SELECT 1 FROM members WHERE room=? AND uid=?",(room,uid)).fetchone())
    else:
        require(uid==user["id"])
    return c.execute("SELECT * FROM work WHERE room=? AND ch=? AND uid=?",key).fetchone()


def read_review(c,key):
    row=c.execute("SELECT * FROM reviews WHERE room=? AND ch=? AND uid=?",key).fetchone()
    rows=history(c,key)
    return dict(review=dict(row) if row else None, history=rows, controls=config(key[1])["controls"], paired=bool(pair(rows)),
                configured=coach.ai_status()["ai_configured"])


@router.get("/review")
def review(room:int, uid:int, ch:int=Query(ge=1,le=13), user=Depends(identity)):
    key=room,ch,uid
    with database() as c:
        review_access(c,key,user)
        return read_review(c,key)


def summarize(ch,rows):
    controls=config(ch)["controls"]
    return [{**{ctrl["label"]:ctrl["options"][r[index]] for ctrl,index in zip(controls,("i","j"))},
             **r["metrics"]} for r in rows]


class Evaluation(RequestKey):
    online: bool = False


@router.post("/evaluate",dependencies=writes)
async def evaluate(p:Evaluation,user=Depends(identity)):
    require(user["role"]=="student")
    key=p.room,p.ch,p.uid
    with database() as c:
        work=review_access(c,key,user)
        require(work and work["answer"] is not None,"请先完成本章提交。",409)
        saved=read_review(c,key)
        previous=saved["review"]
        rows=saved["history"]
        if previous and previous["seen"]==len(rows) and (previous["mode"]=="online" or not p.online):
            return saved
    lesson=chapter(p.ch,True)
    spec=config(p.ch)
    compared=pair(rows)
    correct=work["answer"]==lesson["correct"]
    first,second=spec["controls"]
    if compared:
        changed=first if compared[0]["i"]!=compared[1]["i"] else second
        before,after=compared
        delta="，".join(f"{k}从 {v} 到 {after['metrics'][k]}" for k,v in before["metrics"].items()
                     if v!=after["metrics"][k]) or "各项显示值保持一致"
        next_step=f"仅改变{changed['label']}时，{delta}。解释原因，并试一个新条件检验结论。"
    else:
        next_step=("已有实验，尚缺单变量对照。" if rows else "还没有本章交互实验记录。")+f"固定{second['label']}，只改变{first['label']}，对照两组结果。"
    fallback=("离堂题答对了。" if correct else "离堂题需要复习。")+lesson["feedback"]+"\n"+next_step
    # Send only curriculum text and server-derived outcomes. No notes or identifiers.
    evidence=dict(dataset=spec["source"],available_controls=spec["controls"],实验=spec["title"],
                  任务=spec["prompt"],学习目标=lesson["goal"],离堂题=lesson["question"],
                  选择=lesson["options"][work["answer"]],答对=correct,要点=lesson["feedback"],
                  单变量对照=bool(compared),实验结果=summarize(p.ch,compared or rows[:1]))
    if p.online:
        result=await coach.explain(evidence,"给学生形成性反馈，说明证据及局限，提出一个可验证的下一步。未提供笔记，不评价笔记质量。",fallback)
    else:
        result=dict(mode="rules",content=fallback,model=None,notice="")
    with database(True) as c:
        review_access(c,key,user)
        c.execute("""INSERT INTO reviews(room,ch,uid,mode,model,content,notice,seen,evaluated)
                     VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(room,ch,uid) DO UPDATE SET
                     mode=excluded.mode,model=excluded.model,content=excluded.content,notice=excluded.notice,
                     seen=excluded.seen,evaluated=excluded.evaluated
                     WHERE reviews.seen IS NULL OR reviews.seen<excluded.seen
                     OR (reviews.seen=excluded.seen AND reviews.mode!='online')""",
                  (*key,result["mode"],result["model"],result["content"],result["notice"],len(rows),int(time.time())))
        return read_review(c,key)


class Mark(RequestKey):
    rating: Literal["需补证据","基本达成","充分达成"]
    comment: str = Field(min_length=1,max_length=500)


@router.post("/mark",dependencies=writes)
def mark(p:Mark,user=Depends(identity)):
    require(user["role"]=="teacher" and p.comment.strip())
    key=p.room,p.ch,p.uid
    with database(True) as c:
        work=review_access(c,key,user)
        require(work and work["answer"] is not None,"学生尚未提交。",409)
        c.execute("""INSERT INTO reviews(room,ch,uid,rating,comment,marked) VALUES(?,?,?,?,?,?)
                     ON CONFLICT(room,ch,uid) DO UPDATE SET rating=excluded.rating,
                     comment=excluded.comment,marked=excluded.marked""",(*key,p.rating,p.comment.strip(),int(time.time())))
        return read_review(c,key)


def snapshot(c,room,uid=None):
    """Only current members count. Never return individual rows to the report."""
    def query(table,cols):
        return c.execute(f"""SELECT t.ch,t.uid,{cols} FROM {table} t JOIN members m
            ON m.room=t.room AND m.uid=t.uid WHERE t.room=? AND (? IS NULL OR t.uid=?)""",(room,uid,uid))
    work={(r["ch"],r["uid"]):r for r in query("work","vote,answer,trim(note)<>'' AS noted")}
    marks={(r["ch"],r["uid"]):r for r in query("reviews","mode,rating")}
    trials=defaultdict(list)
    for r in query("trials","i,j"):
        trials[r["ch"],r["uid"]].append(r)
    lab={r[0] for r in c.execute("""SELECT l.uid FROM labs l JOIN members m ON l.uid=m.uid AND l.room=m.room
          WHERE l.room=? AND (? IS NULL OR l.uid=?)""",(room,uid,uid))}
    ids=[uid] if uid else [r[0] for r in c.execute("SELECT uid FROM members WHERE room=?",(room,))]
    # Keep graded items separate from the fixed chapter exit question.
    participation = {row["ch"]: dict(row) for row in c.execute("""
        SELECT i.ch, count(*) AS interactions, count(DISTINCT a.uid) AS participants,
               coalesce(sum(a.correct),0) AS quizCorrect, coalesce(sum(a.total),0) AS quizItems
        FROM interaction_answers a JOIN interactions i ON i.id=a.activity
        JOIN members m ON i.room=m.room AND a.uid=m.uid
        WHERE i.room=? AND i.anonymous=0 AND i.closed IS NOT NULL AND (? IS NULL OR a.uid=?)
        GROUP BY i.ch""", (room,uid,uid))}
    chapters=[]
    for plan in c.execute("SELECT ch,published FROM plans WHERE room=? ORDER BY ch",(room,)):
        ch=plan["ch"]
        lesson=chapter(ch,True)
        summary=dict(ch=ch,title=lesson["title"],goal=lesson["goal"],published=bool(plan["published"]),
                     votes=0,notes=0,ran=0,paired=0,submitted=0,correct=0,online=0,rules=0,marked=0,revise=0)
        summary.update(participation.get(ch, dict(interactions=0,participants=0,quizCorrect=0,quizItems=0)))
        if uid is None:
            spec=config(ch)
            summary["detail"]=dict(case=lesson["case"],experiment=spec["title"],source=spec["source"],
                poll=lesson["poll"],choices=lesson["choices"],question=lesson["question"],
                options=lesson["options"],key=lesson["correct"],feedback=lesson["feedback"],
                first=[0,0,0],exit=[0,0,0])
        for student in ids:
            key=ch,student
            w=work.get(key,{})
            mark=marks.get(key,{})
            rows=trials.get(key,[])
            if w:
                summary["notes"]+=w["noted"]
                if w["vote"] is not None:
                    summary["votes"]+=1
                    if uid is None:
                        summary["detail"]["first"][w["vote"]]+=1
                if w["answer"] is not None:
                    summary["submitted"]+=1
                    summary["correct"]+=w["answer"]==lesson["correct"]
                    if uid is None:
                        summary["detail"]["exit"][w["answer"]]+=1
            summary["ran"]+=bool(rows)
            summary["paired"]+=bool(pair(rows))
            if mark:
                for mode in ("online","rules"):
                    summary[mode]+=mark["mode"]==mode
                summary["marked"]+=bool(mark["rating"])
                summary["revise"]+=mark["rating"]=="需补证据"
        chapters.append(summary)
    return dict(size=len(ids),wheat=len(lab),chapters=chapters,generated=int(time.time()))


@router.get("/report")
def report(room:int,user=Depends(identity)):
    require(user["role"]=="teacher")
    with database() as c:
        room_for(c,room,user)
        return snapshot(c,room)


@router.get("/profile")
def profile(room:int,user=Depends(identity)):
    require(user["role"]=="student")
    with database() as c:
        room_for(c,room,user)
        data=snapshot(c,room,user["id"])
    published=[r for r in data["chapters"] if r["published"]]
    for condition,hint in [
        (lambda r:r["revise"], "教师建议补充证据，请先看本章评语。"),
        (lambda r:r["submitted"] and not r["correct"],"回看错题讲评，再用实验检验你的解释。"),
        (lambda r:not r["submitted"] and (r["votes"] or r["ran"] or r["notes"] or (r["ch"]==6 and data["wheat"])),"继续未完成的探究并提交离堂题。"),
        (lambda r:r["submitted"] and not r["paired"],"尝试只改变一个参数，补做一组对照。"),
        (lambda r:not r["submitted"],"先投票，再做两组单变量对照。"),
    ]:
        target=next((r for r in published if condition(r)),None)
        if target:
            ch=target["ch"]
            controls=config(ch)["controls"]
            changed=1 if ch in (6,9,11,12) else 0
            change,fix=controls[changed],controls[1-changed]
            left,right=(4,8) if ch==6 else (change["options"][0],change["options"][-1])
            fixed=fix["options"][-1] if ch in (11,13) else fix["options"][0]
            comparison=f"固定{fix['label']}为 {fixed}，将{change['label']}从 {left} 改为 {right}，解释结果差异。"
            data["next"]=dict(ch=ch,hint=hint,goal=target["goal"],comparison=comparison)
            break
    return data
