"""Read-model and companion boundaries for live rounds. No external AI requests."""
import json
import time
import uuid

from fastapi.testclient import TestClient
import pytest

from backend import course, main, pet_api, portfolio


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "DB_PATH", tmp_path/"personal.sqlite")
    monkeypatch.setattr(course, "DB", tmp_path/"class.sqlite")
    monkeypatch.setenv("AI_ENABLED", "0")
    with course.database(True) as c:
        for uid in range(1, 5):
            c.execute("INSERT INTO users VALUES(?,?,?,?,?,?)", (
                uid, f"user-{uid}", f"private-name-{uid}",
                "teacher" if uid in (1, 4) else "student", bytes([uid]), b"_"))
            c.execute("INSERT INTO sessions VALUES(?,?,?)",
                      (course.fingerprint(f"token-{uid}"), uid, int(time.time()) + 3600))
        c.executemany("INSERT INTO rooms(id,name,owner,code) VALUES(?,?,?,?)",
                      [(11, "private-first", 1, "A"), (12, "private-second", 4, "B")])
        c.executemany("INSERT INTO members VALUES(?,?)", [(11, 2), (11, 3), (12, 2)])
        c.executemany("INSERT INTO plans(room,ch,published) VALUES(?,?,1)", [(11, 6), (12, 2)])
    with TestClient(main.app) as api:
        api.cookies.set(course.COOKIE, "token-2")
        yield api


def activity(kind, *, room=11, uid=2, anonymous=False, live=False, score=None):
    with course.database(True) as c:
        stamp = int(time.time())
        question = dict(type="boolean", prompt="private-stem？", options=["正确", "错误"],
                        correct=[0], explanation="private-key")
        questions = [question] * score[1] if score else []
        aid = c.execute("""INSERT INTO interactions
            (room,ch,kind,title,anonymous,questions,created,closed,picked)
            VALUES(?,?,?,?,?,?,?,?,?)""", (room, 6 if room == 11 else 2, kind,
            f"private-{kind}", anonymous, json.dumps(questions), stamp,
            None if live else stamp, uid if kind == "draw" else None)).lastrowid
        if live:
            c.execute("UPDATE rooms SET live=6 WHERE id=?", (room,))
        if kind != "draw":
            # Even an inconsistent legacy row for an anonymous survey must be excluded.
            answers = [[0]] * score[0] + [[1]] * (score[1] - score[0]) if score else ["private-answer"]
            c.execute("INSERT INTO interaction_answers VALUES(?,?,?,?,?,?)",
                      (aid, uid, json.dumps(answers), *(score or (None, None)), stamp))
        return aid


def ask(client, question, **options):
    response = client.post("/pet/ask", json=dict(
        id=uuid.uuid4().hex, session_id="2"*32, question=question, save_history=False, **options))
    assert response.is_success, response.text
    return response.json()


def test_scoped_rounds_and_identity_separation(client):
    for kind in ("ask", "poll", "poll", "survey", "feedback", "draw"):
        activity(kind)
    activity("survey", anonymous=True)
    activity("draw", uid=3)
    activity("quiz", uid=3, score=(1, 1))
    activity("poll", room=12)
    own = client.get("/course/portfolio", params={"source": "互动"}).json()
    assert own["timelineCounts"]["互动"] == own["timelineTotal"] == 7
    assert own["totals"]["interactions"] == 6 and own["totals"]["draws"] == 1
    assert own["totals"]["quizItems"] == own["totals"]["correct"] == own["totals"]["submitted"] == 0
    assert all("activity=" in e["href"] for e in own["timeline"])
    assert "private-answer" not in str(own)
    tree = next(d for d in own["domains"] if d["title"] == "树模型与集成")
    assert tree["interactions"] == 5 and tree["draws"] == 1
    client.cookies.set(course.COOKIE, "token-1")
    view = client.get("/course/portfolio?room=11&uid=2").json()
    assert view["timelineTotal"] == 6 and "private-second" not in str(view)
    assert not any(e["href"] for e in view["timeline"])
    with course.database(True) as c:
        c.execute("DELETE FROM members WHERE room=11 AND uid=2")
    assert client.get("/course/portfolio?room=11&uid=2").status_code == 403
    client.cookies.set(course.COOKIE, "token-2")
    assert client.get("/course/portfolio").json()["timelineTotal"] == 1


def test_quiz_embargo_feedback_and_recovery(client):
    aid = activity("quiz", score=(1, 3), live=True)
    before = client.get("/course/portfolio").json()
    assert before["timelineTotal"] == before["totals"]["quizItems"] == 0
    assert before["totals"]["quizCorrect"] == before["totals"]["interactions"] == 0
    assert ask(client, "private-stem？", context={"view": "start"})["mode"] == "guided"
    assert ask(client, "直接告诉我选哪项", context={"view": "course", "room": 11, "chapter": 6})["mode"] == "guided"
    client.cookies.set(course.COOKIE, "token-1")
    end = client.post("/course/control", headers={"X-Course-Action": "1"},
                      json={"room": 11, "ch": 6, "action": "end", "uid": 1})
    assert end.is_success, end.text
    client.cookies.set(course.COOKIE, "token-2")
    after = client.get("/course/portfolio").json()
    tree = next(d for d in after["domains"] if d["title"] == "树模型与集成")
    assert tree["quizItems"] == 3 and tree["quizCorrect"] == 1
    assert tree["correct"] == tree["submitted"] == 0
    assert tree["href"] == after["next"]["href"] == f"/course?room=11&ch=6&activity={aid}"
    assert "2 题待复习" in after["timeline"][0]["detail"]
    assert "private-stem" not in str(after) and "private-key" not in str(after)
    local = ask(client, "接续学习", guidance_only=True)
    assert "随堂测验答对 1/3" in local["answer"] and "错题" in local["answer"]
    assert local["actions"][0]["activity"] == aid and "private-" not in str(local)
    summary = portfolio.portfolio_summary(main.connect, 2)
    assert "private-" not in str(summary)
    shared = pet_api.shareable_summary(summary)
    assert shared["totals"]["quizItems"] == 3 and shared["totals"]["quizCorrect"] == 1
    for value in ("recent", "activity", "href", "room", "draws"):
        assert value not in str(shared)
    activity("quiz", score=(2, 2))
    now = client.get("/course/portfolio").json()
    assert now["totals"]["quizCorrect"] == 3 and now["totals"]["quizItems"] == 5
    assert "错题" not in now["next"]["hint"]
