"""Cross-space read model tests. All stores, credentials and activities are isolated."""
from contextlib import closing
import json
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch
import uuid

from fastapi.testclient import TestClient

from backend import account_scope, course, curriculum, main, portfolio
from backend.course_catalog import chapter


class PortfolioTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        for module, key, value in (
            (main, "DB_PATH", root / "independent.sqlite"),
            (course, "DB", root / "course.sqlite"),
        ):
            p = patch.object(module, key, value)
            p.start()
            self.addCleanup(p.stop)
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)
        with course.database(True) as c:
            for uid in range(1, 5):
                role = "teacher" if uid in (1, 4) else "student"
                c.execute("INSERT INTO users VALUES(?,?,?,?,?,?)", (
                    uid, f"account{uid}", f"secret-student{uid}", role, bytes([uid]), b"_",
                ))
                c.execute("INSERT INTO sessions VALUES(?,?,?)",
                          (course.fingerprint("ticket" + str(uid)), uid, int(time.time()) + 3600))
            c.executemany("INSERT INTO rooms(id,name,owner,code) VALUES(?,?,?,?)",
                          [(11, "教学一班", 1, "CODE11"), (12, "另一班", 4, "CODE12")])
            c.executemany("INSERT INTO members VALUES(?,?)", [(11, 2), (12, 2), (12, 3)])
            c.executemany("INSERT INTO plans(room,ch,task,published) VALUES(?,?,'secret-task',?)",
                          [(11, 6, 1), (12, 2, 1), (11, 5, 0)])
        self.as_user(2)

    def as_user(self, uid):
        self.client.cookies.clear()
        if uid:
            self.client.cookies.set(course.COOKIE, "ticket" + str(uid))

    def fetch(self, **params):
        res = self.client.get("/course/portfolio", params=params)
        self.assertEqual(res.status_code, 200, res.text)
        self.assertIn("no-store", res.headers["cache-control"])
        return res.json()

    def post(self, path, data=None):
        res = self.client.post(path, json=data or {}, headers={"x-course-action": "1"})
        self.assertEqual(res.status_code, 200, res.text)
        return res.json()

    def study(self, key="trees"):
        lesson = curriculum.BY_ID[key]
        prefix = "/study/lessons/" + key
        self.post(prefix + "/open")
        self.post(prefix + "/read")
        for _ in range(2):
            self.post(prefix + "/answer", {"id": uuid.uuid4().hex, "choice": lesson["_answer"]})

    def submit(self):
        task = dict(room=11, uid=2, ch=6)
        self.post("/course/work", {**task, "revision": 0, "vote": 1, "note": "secret-work",
                                   "answer": chapter(6, True)["correct"]})
        self.post("/course/lab", dict(room=11, uid=2, revision=0, state={
            "step": 4, "depth": 2, "leaf": 3, "sample": 0,
            "answer": {"vote": 1, "exit": [-1, -1, -1], "trials": [1], "depthLog": [],
                       "replies": {"why": "secret-lab"}},
        }))
        for j in [0, 1, 1]:
            self.post("/course/practice", {**task, "i": 0, "j": j})
        self.post("/course/evaluate", {**task, "online": False})
        self.as_user(1)
        self.post("/course/mark", {**task, "rating": "需补证据", "comment": "secret-feedback"})
        self.as_user(2)

    def test_untouched_account_and_permissions(self):
        blank = self.fetch()
        self.assertEqual(blank["scope"], "self")
        self.assertEqual(blank["timeline"], [])
        self.assertEqual(blank["totals"]["lessonTotal"], 18)
        self.assertEqual(blank["totals"]["mechanismTotal"], 4)
        self.assertEqual(blank["totals"]["published"], 2)
        self.assertEqual(blank["next"]["ch"], 6)
        self.assertNotIn("secret-", str(blank))
        self.assertEqual(self.client.get("/course/portfolio?room=11&uid=3").status_code, 403)
        self.as_user(None)
        self.assertEqual(self.client.get("/course/portfolio").status_code, 401)
        self.as_user(1)
        for query in ("room=11", "uid=2", "room=12&uid=2", "room=11&uid=3"):
            self.assertEqual(self.client.get("/course/portfolio?" + query).status_code, 403)

    def test_personal_progress_and_pagination(self):
        self.study()
        stamp = "2025-09-16T12:00:00+08:00"
        with account_scope.for_user(2), closing(main.connect()) as c, c:
            c.execute("CREATE TABLE planet_runs(id TEXT PRIMARY KEY, content TEXT NOT NULL)")
            for i, state in enumerate(("completed", "failed", "restored", "queued")):
                c.execute("INSERT INTO planet_runs VALUES(?,?)", (str(i), json.dumps({
                    "state": state, "operation": "train", "spec": {"model": "tree_c"},
                    "created_at": stamp, "dataset_title": "secret-data",
                })))
            for i in range(2):
                c.execute("INSERT INTO island_attempts VALUES(?,?)", (str(i), json.dumps({
                    "stage": "complete", "panel": "forest", "updated_at": stamp,
                })))
        own = self.fetch()
        topic = next(r for r in own["domains"] if r["title"] == "树模型与集成")
        for key in ("lessons", "mechanisms", "experiments"):
            self.assertEqual(topic[key], 1)
            self.assertEqual(own["totals"][key], 1)
        self.assertEqual(own["totals"]["submitted"], 0)
        self.assertEqual([item["at"] for item in own["timeline"]],
                         sorted((item["at"] for item in own["timeline"]), reverse=True))
        self.assertNotIn("secret-", str(own))
        subset = self.fetch(source="教材", offset=1, limit=2)
        self.assertEqual(len(subset["timeline"]), 2)
        self.assertEqual(subset["timelineTotal"], own["timelineCounts"]["教材"])
        self.assertTrue(all(item["source"] == "教材" for item in subset["timeline"]))
        self.assertEqual(self.client.get("/course/portfolio?limit=200").status_code, 422)
        self.as_user(3)
        other = self.fetch()
        self.assertEqual(other["timelineTotal"], 0)
        self.assertEqual(other["totals"]["lessons"], 0)
        self.assertEqual(other["totals"]["published"], 1)

    def test_review_and_transfer_of_guidance(self):
        self.submit()
        self.study()
        p = self.fetch()
        self.assertEqual(p["next"]["href"], "/course?room=11&ch=6")
        self.assertIn("教师反馈", p["next"]["hint"])
        self.assertIn("回看", p["next"]["hint"])
        for key in ("wheat", "correct", "paired", "submitted", "feedback"):
            self.assertEqual(p["totals"][key], 1)
        self.assertEqual(p["totals"]["trials"], 2)
        self.assertEqual(self.fetch(source="专项")["timeline"][0]["href"], "/course?room=11&ch=6&lab=1")
        self.assertEqual(p["timelineCounts"]["评价"], 2)
        self.assertNotIn("secret-", str(p))
        brief = portfolio.portfolio_summary(main.connect, 2)
        self.assertEqual(brief["next"]["lesson"], "trees")
        self.assertEqual(brief["totals"], p["totals"])
        self.assertEqual(len(brief["recent"]), 4)
        self.assertNotIn("secret-", str(brief))
        self.assertNotIn("教学一班", str(brief))
        self.assertIsNone(account_scope.current_uid())

    def test_classroom_work_guides_the_next_independent_lesson(self):
        self.as_user(3)
        task = dict(room=12, ch=2, uid=3)
        self.post("/course/work", {**task, "revision": 0, "vote": 0, "note": "secret-work",
                                   "answer": chapter(2, True)["correct"]})
        self.assertEqual(self.fetch()["next"]["ch"], 2)
        for i in [0, 1]:
            self.post("/course/practice", {**task, "i": i, "j": 0})
        action = self.fetch()["next"]
        self.assertEqual(action["lesson"], "linear")
        self.assertEqual(action["href"], "/#classroom/learning/linear")
        self.study("linear")
        profile = self.fetch()
        self.assertEqual(profile["totals"]["submitted"], 1)
        self.assertEqual(profile["totals"]["lessons"], 1)
        self.assertNotEqual(profile["next"]["lesson"], "linear")

    def test_teacher_view_is_scoped_and_revocable(self):
        self.study()
        self.submit()
        self.post("/course/work", dict(room=12, ch=2, uid=2, revision=0, vote=2))
        self.as_user(1)
        report = self.fetch(room=11, uid=2)
        self.assertEqual(report["scope"], "teacher")
        self.assertEqual(report["totals"]["published"], 1)
        self.assertEqual(report["totals"]["lessons"], 1)
        self.assertEqual(self.fetch()["totals"]["lessons"], 0)
        self.assertEqual(report["timelineCounts"]["教材"], 0)
        self.assertNotIn("另一班", str(report))
        self.assertNotIn("secret-", str(report))
        self.assertTrue(all(not item["href"] for item in report["timeline"]))
        self.post("/course/control", dict(room=11, uid=1, action="remove", member=2))
        self.assertEqual(self.client.get("/course/portfolio?room=11&uid=2").status_code, 403)
        self.as_user(2)
        after = self.fetch()
        self.assertEqual(after["totals"]["lessons"], 1)
        self.assertEqual(after["totals"]["submitted"], 0)
        self.assertNotIn("教学一班", str(after))

    def test_all_study_topics_have_exactly_one_area(self):
        for index, expected in ((1, range(1, 14)), (2, curriculum.BY_ID), (3, portfolio.PANELS),
                                (4, portfolio.MODELS)):
            self.assertCountEqual([key for area in portfolio.AREAS for key in area[index]], list(expected))
