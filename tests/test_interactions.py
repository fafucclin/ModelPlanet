"""Exercise live rounds through the real course routes, using only temporary stores."""
import json
import time

from fastapi.testclient import TestClient
import httpx
import pytest

from backend import course, deepseek, interaction_ai, main
from backend.course_catalog import chapter


def draft(kind, *questions, anonymous=False, title="比较两棵树"):
    return dict(kind=kind, title=title, anonymous=anonymous, questions=list(questions))


SINGLE = dict(type="single", prompt="哪个指标最重要？", options=["训练准确率", "验证准确率", "树深"])
BOOL = dict(type="boolean", prompt="训练越好越能泛化。", options=["正确", "错误"])
TEXT = dict(type="text", prompt="你还想看什么证据？", options=[])
POLL = draft("poll", SINGLE)
SURVEY = draft("survey", SINGLE, TEXT, anonymous=True)
QUIZ = draft("quiz",
             dict(BOOL, correct=[1], explanation="private-key"),
             dict(SINGLE, type="multiple", prompt="哪些可以用作观察指标？",
                  correct=[1, 0], explanation="private-key"))


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "DB_PATH", tmp_path/"personal.sqlite")
    monkeypatch.setattr(course, "DB", tmp_path/"course.sqlite")
    monkeypatch.setenv("AI_ENABLED", "0")
    with course.database(True) as c:
        for uid in range(1, 7):
            c.execute("INSERT INTO users VALUES(?,?,?,?,?,?)",
                      (uid, f"private-login-{uid}", f"private-name-{uid}",
                       "teacher" if uid in (1, 5) else "student", bytes([uid]), b"_"))
            c.execute("INSERT INTO sessions VALUES(?,?,?)",
                      (course.fingerprint(f"ticket-{uid}"), uid, int(time.time()) + 3600))
        c.executemany("INSERT INTO rooms(id,name,owner,code) VALUES(?,?,?,?)",
                      [(11, "private-first", 1, "A"), (12, "private-other", 5, "B")])
        c.executemany("INSERT INTO members VALUES(?,?)", [(11, 2), (11, 3), (11, 4), (12, 6)])
        c.executemany("INSERT INTO plans(room,ch) VALUES(?,?)",
                      [(r, ch) for r in (11, 12) for ch in range(1, 14)])

    with TestClient(main.app) as client:
        def call(path, actor=1, *, room=11, ch=6, status=200, write=True, **fields):
            client.cookies.clear()
            if actor:
                client.cookies.set(course.COOKIE, f"ticket-{actor}")
            args = dict(room=room, ch=ch, **fields)
            base = "/course/" if path in {"control", "work", "practice", "board", "profile", "report"} else "/course/interactions/"
            if path in {"history", "detail", "board", "bank", "profile", "report"}:
                r = client.get(base + path, params=args)
            else:
                args.setdefault("uid", actor)
                r = client.post(base + path, json=args, headers={"X-Course-Action": "1"} if write else {})
            assert r.status_code == status, (path, actor, r.text)
            return r.json()

        call("control", action="start")
        yield call


def test_teacher_and_room_scope(api):
    api("bank", 0, status=401)
    api("bank", 2, status=403)
    api("publish", draft=POLL, write=False, status=403)
    api("publish", draft=POLL, uid=5, status=403)
    api("publish", draft=POLL, ch=5, status=409)
    api("publish", draft=POLL, room=12, status=403)
    rid = api("publish", draft=POLL)["id"]
    for path, fields in (("publish", dict(draft=POLL)), ("save", dict(draft=POLL)),
                         ("close", dict(id=rid)), ("remove", dict(id=rid)),
                         ("generate", dict(form="single"))):
        api(path, 2, **fields, status=403)
    api("publish", draft=POLL, status=409)
    api("detail", 2, id=rid, ch=5, status=404)
    api("detail", 5, id=rid, status=403)
    api("detail", 5, room=12, id=rid, status=404)
    api("close", 5, room=12, id=rid, status=404)
    for path, fields in (("analyze", {}), ("generate", {"form": "text"})):
        api(path, 2, id=rid, **fields, status=403)
        api(path, 5, id=rid, **fields, status=403)
        api(path, 5, room=12, id=rid, **fields, status=404)
        api(path, ch=5, id=rid, **fields, status=404)
    api("history", 6, status=403)
    api("submit", 6, id=rid, answers=[[0]], status=403)
    api("submit", 1, id=rid, answers=[[0]], status=403)
    api("submit", 2, uid=3, id=rid, answers=[[0]], status=403)
    assert api("detail", id=rid)["submitted"] == 0


def test_bank_is_private_and_publishing_freezes_a_snapshot(api):
    bank_id = api("save", draft=POLL, ch=7)["id"]
    assert api("bank", ch=6)[0]["ch"] == 7
    assert api("bank", 5, room=12) == []
    api("remove", 5, room=12, id=bank_id, status=404)
    api("save", 5, room=12, id=bank_id, draft=QUIZ, status=404)
    aid = api("publish", draft=POLL)["id"]
    changed = api("save", draft=QUIZ, id=bank_id)
    assert changed["kind"] == "quiz" and changed["id"] == bank_id
    api("remove", id=bank_id)
    assert not api("bank")
    assert api("close", id=aid)["questions"][0]["prompt"] == SINGLE["prompt"]
    assert api("detail", id=aid)["kind"] == "poll"


def test_repeated_rounds_do_not_overwrite_first_answers(api):
    api("work", 2, vote=1, revision=0, note="private-note")
    previous = api("board", 2)["work"]
    ids = []
    for option in (2, 0):
        aid = api("publish", draft=POLL)["id"]
        ids.append(aid)
        api("control", action="stage", stage=option)
        assert api("board", 2, ch=5)["interaction"]["id"] == aid
        assert api("submit", 2, id=aid, answers=[[option]])["mine"] == [[option]]
        api("submit", 2, id=aid, answers=[[1]], status=409)
        assert api("detail", id=aid)["stats"][0]["counts"][option] == 1
        api("close", id=aid)
        api("submit", 3, id=aid, answers=[[1]], status=409)
        assert api("board", 2)["interaction"] is None
    assert ids[0] != ids[1]
    assert [i["id"] for i in api("history", 2)] == ids[::-1]
    assert api("history", 3) == []
    assert api("detail", 2, id=ids[0])["mine"] == [[2]]
    assert api("board", 2)["work"] == previous
    api("work", 2, vote=0, revision=1, status=409)


def test_model_sees_only_selected_votes_even_when_rounds_share_a_title(api, monkeypatch):
    requests = []

    async def post(client, url, **kwargs):
        messages = kwargs["json"]["messages"]
        requests.append(json.loads(next(m["content"] for m in messages if m["role"] == "user")))
        answer = dict(interpretation="需要核实选择理由。", suggestion="请学生举例。", followup="什么证据支持你的选择？")
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(answer)}}]})

    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    monkeypatch.setenv("AI_ENABLED", "1")
    monkeypatch.setenv("AI_API_KEY", "test-only")
    monkeypatch.setenv("AI_MODEL", "deepseek-flash")
    monkeypatch.setenv("AI_BASE_URL", deepseek.BASE_URL)
    api("work", 2, vote=2, revision=0)
    first = api("publish", draft=POLL)["id"]
    api("submit", 2, id=first, answers=[[0]])
    api("close", id=first)
    current = api("publish", draft=POLL)["id"]
    empty = api("analyze", id=current)
    assert empty["mode"] == "local" and not empty["followup"] and not requests
    assert "首答" not in empty["content"] and "训练准确率" not in empty["content"]
    for student in (2, 3):
        api("submit", student, id=current, answers=[[1]])
    for rid, counts in ((current, [0, 2, 0]), (first, [1, 0, 0])):
        out = api("analyze", id=rid)
        assert out["mode"] == "deepseek" and "首答" not in out["content"]
        data = requests[-1]
        assert data["focus"]["submitted"] == sum(counts)
        assert data["focus"]["questions"][0]["counts"] == counts
        assert not {"poll", "choices", "voteCounts", "recent"} & data.keys()
    assert len(requests) == 2


def test_invalid_drafts_and_responses_are_rejected_before_writing(api):
    for bad in (draft("poll", SINGLE, anonymous=True), draft("poll", BOOL, BOOL),
                draft("ask", BOOL), draft("feedback", TEXT), draft("quiz", TEXT),
                draft("poll", dict(SINGLE, options=["A", " A "])),
                draft("quiz", dict(BOOL, correct=[2])),
                draft("quiz", dict(SINGLE, type="multiple", correct=[0, 0]))):
        api("publish", draft=bad, status=422)
    aid = api("publish", draft=draft("survey", SINGLE, TEXT))["id"]
    for bad in ([], [[1]], [[3], "ok"], [[-1], "ok"], [[0, 1], "ok"], [[1], "   "],
                [[True], "ok"], [["0"], "ok"], ["0", "ok"], [[1], [0]], [[1], "x"*1001]):
        api("submit", 2, id=aid, answers=bad, status=422)
    assert api("detail", id=aid)["submitted"] == 0
    api("submit", 2, id=aid, answers=[[0], "  需要验证  "])
    assert api("close", id=aid)["entries"][0]["answers"] == [[0], "需要验证"]


def test_live_quiz_secrecy_multi_select_and_class_end(api):
    aid = api("publish", draft=QUIZ)["id"]
    assert "private-key" not in str(api("board", 2))
    api("submit", 2, id=aid, answers=[[1], [0, 0]], status=422)
    strong = api("submit", 2, id=aid, answers=[[1], [1, 0]])
    partial = api("submit", 3, id=aid, answers=[[1], [0]])
    for current in (strong, partial, api("detail", 2, id=aid), api("board", 4)["interaction"]):
        assert current["correct"] is current["total"] is None
        assert all(not q["correct"] and not q["explanation"] for q in current["questions"])
        assert not current["entries"] and not current["stats"]
    live = api("board")["interaction"]
    assert [s["right"] for s in live["stats"]] == [2, 1]
    assert live["stats"][1]["counts"] == [2, 1, 0]
    api("control", action="end")
    api("publish", draft=POLL, status=409)
    api("submit", 4, id=aid, answers=[[0], [0, 1]], status=409)
    api("detail", 4, id=aid, status=403)
    own = api("detail", 2, id=aid)
    assert own["correct"] == own["total"] == 2 and own["questions"][0]["explanation"] == "private-key"
    assert api("detail", 3, id=aid)["correct"] == 1
    assert len(api("history")) == 1 and api("history")[0]["submitted"] == 2
    api("control", action="start")
    assert api("board", 2)["interaction"] is None


@pytest.mark.parametrize("size", [2, 3])
def test_anonymous_survey_threshold_and_discarded_receipts(api, size):
    aid = api("publish", draft=SURVEY)["id"]
    for actor in range(2, 2 + size):
        own = api("submit", actor, id=aid, answers=[[actor-2], "private-text"])
        assert own["responded"] and own["mine"] is None
        api("submit", actor, id=aid, answers=[[0], "private-text"], status=409)
    live = api("detail", id=aid)
    assert live["submitted"] == size and live["sealed"] and not live["entries"] and not live["stats"]
    api("analyze", id=aid, offline=True, status=409)
    api("generate", id=aid, form="text", offline=True, status=409)
    if size == 2:
        api("control", action="end")
    else:
        api("close", id=aid)
    result = api("detail", id=aid)
    if size == 2:
        assert result["sealed"] and not result["entries"] and not result["stats"]
        api("analyze", id=aid, offline=True, status=409)
        api("generate", id=aid, form="text", offline=True, status=409)
    else:
        assert not result["sealed"] and result["stats"][0]["counts"] == [1, 1, 1]
        assert len(result["entries"]) == 3
        assert all(not e["name"] and not ({"uid", "submitted", "login"} & e.keys())
                   for e in result["entries"])
        assert "private-name" not in str(result)
    assert api("history")[0]["submitted"] == size
    assert api("history", 2) == []
    api("detail", 2, id=aid, status=403)
    with course.database() as c:
        assert c.execute("SELECT COUNT(*) FROM anonymous_receipts").fetchone()[0] == 0
        assert c.execute("SELECT COUNT(*) FROM interaction_answers").fetchone()[0] == 0
        assert c.execute("SELECT COUNT(*) FROM anonymous_ballots").fetchone()[0] == size
        assert {r[1] for r in c.execute("PRAGMA table_info(anonymous_ballots)")} == {"activity", "nonce", "answers"}


def test_draw_rotates_among_current_class_members(api):
    names = set()
    for _ in range(3):
        draw = api("publish", draft=draft("draw"))
        names.add(draw["picked"]["name"])
        assert api("board", 2)["interaction"]["picked"] == draw["picked"]
        api("submit", 2, id=draw["id"], answers=["hello"], status=422)
        api("analyze", id=draw["id"], offline=True, status=409)
        api("generate", id=draw["id"], form="text", offline=True, status=409)
        api("close", id=draw["id"])
    assert names == {f"private-name-{n}" for n in (2, 3, 4)}
    for uid in (2, 3, 4):
        assert len(api("history", uid)) == 1


def test_interactions_drive_progress_and_aggregates_without_changing_exit_counts(api):
    def metrics(path, actor):
        report = api(path, actor)
        assert "private-" not in str(report)
        row = report["chapters"][5]
        return [row[k] for k in ("participants", "interactions", "quizCorrect", "quizItems", "submitted")]

    hidden = api("publish", draft=SURVEY)["id"]
    api("submit", 2, id=hidden, answers=[[1], "private-text"])
    api("close", id=hidden)
    assert api("board", 2)["plans"][5]["progress"] == "待学习"
    quiz = api("publish", draft=QUIZ)["id"]
    api("submit", 2, id=quiz, answers=[[1], [1, 0]])
    api("submit", 3, id=quiz, answers=[[1], [0]])
    assert metrics("profile", 2) == metrics("report", 1) == [0, 0, 0, 0, 0]
    api("close", id=quiz)
    poll = api("publish", draft=POLL)["id"]
    api("submit", 2, id=poll, answers=[[0]])
    api("close", id=poll)
    assert metrics("report", 1) == [2, 3, 3, 4, 0]
    assert metrics("profile", 2) == [1, 2, 2, 2, 0]
    student = api("board", 2)
    assert student["recent"]["ch"] == 6
    assert student["plans"][5]["progress"] == "学习中"


def test_offline_drafts_require_teacher_publish_and_support_review(api):
    for form in ("single", "multiple", "boolean", "text"):
        generated = api("generate", form=form, offline=True)
        assert generated["mode"] == "local" and generated["notice"]
        assert api("board", 2)["interaction"] is None
        proposed = generated["draft"]
        question = proposed["questions"][0]
        assert question["type"] == form
        proposed["title"] = "教师修改稿"
        aid = api("publish", draft=proposed)["id"]
        live = api("board", 2)["interaction"]
        assert live["title"] == "教师修改稿" and not live["questions"][0]["explanation"]
        answer = question["correct"] if form != "text" else "需要核对验证集。"
        api("submit", 2, id=aid, answers=[answer])
        api("close", id=aid)
        analysis = api("analyze", id=aid, offline=True)
        assert analysis["mode"] == "local" and analysis["notice"] and analysis["content"]
        assert 0 < len(analysis["followup"]) <= 36


def test_ai_routes_supply_real_aggregate_evidence_and_never_publish_drafts(api, monkeypatch):
    calls = []

    async def generate(ch, prompt, form, evidence):
        assert (ch, prompt, form) == (6, "依据实验出题", "multiple")
        calls.append(evidence)
        return {"draft": QUIZ, "mode": "local"}

    async def analyze(ch, evidence):
        assert ch == 6
        calls.append(evidence)
        return {"content": "请核对验证集表现", "mode": "local"}

    monkeypatch.setattr(interaction_ai, "generate", generate)
    monkeypatch.setattr(interaction_ai, "analyze", analyze)
    api("control", action="publish", text="观察不同深度的树")
    api("work", 2, revision=0, vote=1, note="private-note", answer=chapter(6, True)["correct"])
    for j in (0, 1):
        api("practice", 2, i=0, j=j)
    ask = api("publish", draft=draft("ask", TEXT))["id"]
    api("submit", 2, id=ask, answers=["private-answer 训练 训练 验证"])
    api("submit", 3, id=ask, answers=["private-other 验证"])
    api("close", id=ask)
    feedback = api("publish", draft=draft("feedback", dict(SINGLE, options=["听懂", "有疑问"])))["id"]
    api("submit", 2, id=feedback, answers=[[1]])
    api("close", id=feedback)
    hidden = api("publish", draft=SURVEY)["id"]
    api("submit", 2, id=hidden, answers=[[0], "private-survey"])
    api("close", id=hidden)
    assert api("generate", prompt=" 依据实验出题 ", form="multiple")["draft"]["kind"] == "quiz"
    assert api("board")["interaction"] is None and not api("bank")
    assert api("analyze", id=ask, offline=True)["content"] == "请核对验证集表现"
    api("generate", id=ask, prompt="依据实验出题", form="multiple", offline=True)
    generated, analysis, followup = calls
    assert generated["classSize"] == 3 and generated["task"] == "观察不同深度的树"
    assert generated["voteCounts"] == [0, 1, 0]
    assert generated["exitSubmitted"] == generated["exitCorrect"] == 1
    assert generated["comparisons"] == generated["experimentStudents"] == 1
    assert generated["experimentRuns"] == len(generated["experimentSamples"]) == 2
    assert [r["kind"] for r in generated["recent"]] == ["feedback", "ask"]
    assert generated["recent"][0]["questions"][0]["counts"] == [0, 1]
    assert analysis == followup and set(analysis) == {"focus", "offline"}
    assert analysis["offline"] and analysis["focus"]["submitted"] == 2
    assert analysis["focus"]["questions"][0]["signals"] == {"验证": 2, "训练": 1}
    assert "private-" not in json.dumps(calls, ensure_ascii=False)
