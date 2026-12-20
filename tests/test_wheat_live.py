"""Independent browsers, temporary SQLite, and no external model calls."""
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend import course, student_gateway, wheat_live


URL = "/api/course/wheat-live/"
HEADERS = {"X-Course-Action": "1"}


class WheatLiveTests(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(course, "DB", Path(temp) / "class.sqlite"))
        self.app = FastAPI()
        self.app.include_router(wheat_live.router, prefix="/api")
        self.teacher = self.browser()
        self.alice = self.browser(student=True)
        self.bob = self.browser(student=True)
        self.room = self.create()
        self.code = {"code": self.room["code"]}

    def browser(self, student=False):
        headers = HEADERS | ({"X-Course-Access": "student"} if student else {})
        return TestClient(self.app, headers=headers)

    def create(self):
        result = self.teacher.post(URL + "create", json={})
        self.assertEqual(result.status_code, 200, result.text)
        info = result.json()
        self.assertRegex(info["code"], r"^[0-9]{6}$")
        self.assertEqual(info["counts"], [0, 0, 0])
        return {"code": info["code"], "owner": info["owner"]}

    def post(self, browser, path, payload=None, status=200):
        result = browser.post(URL + path, json=self.code if payload is None else payload)
        self.assertEqual(result.status_code, status, result.text)
        return result.json()

    def test_isolation_and_authorization(self):
        for path in ["create", "status", "end"]:
            self.post(self.alice, path, {} if path == "create" else self.room, 403)
        self.post(self.teacher, "status", self.code | {"owner": "wrong"}, 403)
        self.post(self.bob, "vote", self.code | {"vote": 1}, 401)
        self.post(self.bob, "join", self.code | {"name": "private"}, 422)
        self.post(self.bob, "join", {"code": "12345"}, 422)
        self.assertEqual(TestClient(self.app).post(URL + "join", json=self.code).status_code, 403)
        joined = self.alice.post(URL + "join", json=self.code)
        self.assertIn("HttpOnly", joined.headers["set-cookie"])
        self.assertEqual(set(joined.json()), {"active", "code", "vote", "exit", "expires"})
        self.post(self.alice, "exit", self.code | {"exit": [1, 0, 1]}, 409)
        self.post(self.alice, "vote", self.code | {"vote": True}, 422)
        self.post(self.alice, "vote", self.code | {"vote": 2})
        other = self.create()
        second = {"code": other["code"]}
        self.post(self.alice, "vote", second | {"vote": 1}, 401)
        self.assertIsNone(self.post(self.alice, "join", second)["vote"])
        self.post(self.alice, "vote", second | {"vote": 1})
        self.assertEqual(self.post(self.alice, "join")["vote"], 2)
        self.assertEqual(self.post(self.teacher, "status", other)["counts"], [0, 1, 0])
        counts = self.post(self.teacher, "status", self.room)
        self.assertEqual(counts["counts"], [0, 0, 1])
        self.assertNotIn("owner", counts)
        # Cookies and teacher secrets are never stored as plain text.
        with course.database() as c:
            dump = " ".join(c.iterdump())
            self.assertNotIn(self.room["owner"], dump)
            for ticket in self.alice.cookies.values():
                self.assertNotIn(ticket, dump)

    def test_check_uses_only_the_existing_ticket_and_never_changes_answers(self):
        self.post(self.bob, "check", self.code, 401)
        joined = self.post(self.alice, "join")
        self.assertEqual(self.post(self.alice, "check"), joined)
        self.post(self.alice, "vote", self.code | {"vote": 1})
        done = self.post(self.alice, "exit", self.code | {"exit": [1, 0, 1]})
        self.post(self.alice, "check", self.code | {"vote": 2}, 422)
        polled = self.alice.post(URL + "check", json=self.code)
        self.assertEqual(polled.json(), done)
        self.assertNotIn("set-cookie", polled.headers)
        self.post(self.bob, "check", self.code, 401)
        with course.database() as c:
            self.assertEqual(c.execute("SELECT COUNT(*) FROM wheat_ballots").fetchone()[0], 1)
        self.post(self.teacher, "end", self.room)
        self.post(self.alice, "check", self.code, 410)

    def test_first_answers_are_atomic_and_exit_counts_match_the_quiz(self):
        self.post(self.alice, "join")
        self.post(self.bob, "join")
        headers = {"Cookie": "; ".join(f"{k}={v}" for k, v in self.alice.cookies.items())}

        def concurrent_vote(i):
            return self.browser(True).post(URL + "vote", headers=headers,
                                            json=self.code | {"vote": i % 3}).json()["vote"]

        with ThreadPoolExecutor(max_workers=8) as pool:
            answers = list(pool.map(concurrent_vote, range(16)))
        self.assertEqual(len(set(answers)), 1)
        self.post(self.bob, "vote", self.code | {"vote": 1})
        self.assertEqual(self.post(self.bob, "vote", self.code | {"vote": 2})["vote"], 1)
        self.post(self.bob, "exit", self.code | {"exit": [1, 0, 2]}, 422)
        self.post(self.bob, "exit", self.code | {"exit": [1, 0, 1]})
        self.assertEqual(self.post(self.bob, "exit", self.code | {"exit": [0, 1, 0]})["exit"], [1, 0, 1])
        first = self.post(self.teacher, "status", self.room)
        self.assertEqual(first["total"], 2)
        self.assertEqual(first["submitted"], 1)
        self.assertEqual(first["chose_validation"], 1)
        self.post(self.alice, "exit", self.code | {"exit": [0, 0, 1]})
        summary = self.post(self.teacher, "end", self.room)
        self.assertFalse(summary["active"])
        self.assertEqual(summary["correct"], [1, 2, 2])
        self.assertEqual(summary["all_correct"], 1)
        self.assertEqual(summary["submitted"], 2)
        self.assertEqual(self.post(self.teacher, "end", self.room), summary)
        self.assertEqual(self.post(self.teacher, "status", self.room), summary)
        self.post(self.alice, "join", self.code, 410)
        self.post(self.alice, "vote", self.code | {"vote": 2}, 410)
        self.post(self.bob, "exit", self.code | {"exit": [0, 1, 0]}, 410)

    def test_student_coach_uses_own_vote_and_ends_with_class(self):
        inquiry = self.code | {"topic": "diagnosis", "leaf": 2}
        self.post(self.alice, "coach", inquiry, 401)
        self.post(self.alice, "join")
        self.post(self.alice, "coach", inquiry, 409)
        self.post(self.alice, "vote", self.code | {"vote": 2})
        self.post(self.alice, "coach", inquiry | {"counts": [1, 2, 3]}, 422)
        with patch.object(wheat_live.wheat_lesson, "ask", return_value={"mode": "rules"}) as ask:
            self.assertEqual(self.post(self.alice, "coach", inquiry), {"mode": "rules"})
            self.post(self.alice, "coach", inquiry, 429)
            ask.assert_awaited_once()
            self.assertEqual(ask.await_args.args[0].model_dump(),
                             dict(topic="diagnosis", leaf=2, vote=2, counts=(0, 0, 0)))
        with course.database(True) as c:
            c.execute("UPDATE wheat_sessions SET expires=0")
        self.assertFalse(self.post(self.teacher, "status", self.room)["active"])
        self.post(self.alice, "coach", inquiry, 410)

    def test_student_gateway_allowlist_and_cookie(self):
        seen = []

        async def respond(client, method, url, **kwargs):
            seen.append(kwargs["headers"])
            return httpx.Response(200, content=b"ok", headers={"set-cookie": "wheat_123456=test; HttpOnly"})

        gateway = TestClient(student_gateway.app, headers=HEADERS, follow_redirects=False)
        with patch.object(student_gateway, "WHEAT_ONLY", True), patch.object(httpx.AsyncClient, "request", respond):
            self.assertEqual(gateway.get("/").headers["location"], "/student")
            for path in ["/teacher", "/course", "/api/course/status", "/api/health"]:
                self.assertEqual(gateway.get(path).status_code, 404)
            for path in ["create", "status", "end"]:
                self.assertEqual(gateway.post(URL + path, json={}).status_code, 404)
            self.assertEqual(gateway.post("/api/wheat/coach", json={}).status_code, 404)
            self.assertEqual(gateway.get("/student?code=012345").status_code, 200)
            self.assertEqual(gateway.get("/api/wheat/data").status_code, 200)
            self.assertEqual(gateway.get("/_next/static/chunks/%5Bturbopack%5D_@swc.js").status_code, 200)
            self.assertEqual(gateway.get("/_next/static/chunks/asset.js.map").status_code, 404)
            for path in ["join", "check", "vote", "exit", "coach"]:
                res = gateway.post(URL + path, json=self.code)
                self.assertEqual(res.status_code, 200)
                self.assertIn("HttpOnly", res.headers["set-cookie"])
                self.assertEqual(seen[-1]["X-Course-Access"], "student")
            self.assertIn("wheat_123456=test", seen[-1]["Cookie"])
        with patch.object(student_gateway, "WHEAT_ONLY", False):
            self.assertEqual(gateway.get("/").headers["location"], "/course")


if __name__ == "__main__":
    unittest.main()
