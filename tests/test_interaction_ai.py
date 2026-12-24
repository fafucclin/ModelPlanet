"""No classroom database, settings file, or network calls are needed."""
import asyncio
import json
import os
import unittest
from unittest.mock import patch

import httpx

from backend import deepseek, interaction_ai as ai
from backend.interactions import Draft


def evidence(**extra):
    base = dict(classSize=8, task="比较小麦实验中不同的树深", voteCounts=[0, 0, 0], exitSubmitted=0,
                exitCorrect=0, experimentStudents=0, experimentRuns=0, comparisons=0, recent=[], focus=None)
    return {**base, **extra}


def focus(**question):
    q = dict(prompt="哪些条件应保持不变？", type="multiple", options=["数据", "种子", "深度"],
             counts=[4, 2, 1], correct=[0, 1], right=2, textCount=0, signals={})
    return dict(kind="quiz", title="对照练习", submitted=4, questions=[{**q, **question}])


def provider(value):
    message = dict(content=json.dumps(value, ensure_ascii=False), reasoning_content="private-deliberation")
    return httpx.Response(200, json=dict(choices=[dict(message=message)], usage=dict(
        total_tokens=42, extra="private-field")))


class InteractionCoachTests(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ, AI_API_KEY="test-secret", AI_MODEL="deepseek-flash", AI_ENABLED="1",
                         AI_BASE_URL=deepseek.BASE_URL, AI_TIMEOUT="10", AI_MAX_TOKENS="8000")
        env.start()
        self.addCleanup(env.stop)
        request = patch.object(httpx.AsyncClient, "post")
        self.post = request.start()
        self.addCleanup(request.stop)

    def assert_classroom_question(self, text):
        self.assertLessEqual(len(text), 36)
        self.assertRegex(text, r"^[^？?。！!；;\r\n]+[？?]$")

    def request_data(self):
        messages = self.post.call_args.kwargs["json"]["messages"]
        return json.loads(next(m["content"] for m in messages if m["role"] == "user"))

    def test_offline_all_chapters_and_forms_keep_a_valid_key(self):
        for ch in range(1, 14):
            for form in ("text", "single", "multiple", "boolean"):
                result = asyncio.run(ai.generate(ch, "", form, evidence(offline=True)))
                self.assertEqual(result["mode"], "local")
                self.assertIn("离线", result["notice"])
                draft = result["draft"]
                self.assertEqual(Draft.model_validate(draft).checked().model_dump(), draft)
                q = draft["questions"][0]
                self.assertFalse(draft["anonymous"])
                self.assertEqual(q["type"], form)
                self.assertTrue(q["explanation"])
                self.assertEqual(len(q["correct"]), {"multiple": 2, "text": 0}.get(form, 1))
                self.assertTrue(all(0 <= i < len(q["options"]) for i in q["correct"]))
                if form == "text":
                    self.assertEqual(draft["kind"], "ask")
                    self.assertFalse(q["options"])
                    self.assert_classroom_question(q["prompt"])
                    self.assertLessEqual(len(q["explanation"]), 80)
                else:
                    self.assertEqual(draft["kind"], "quiz")
                if form == "boolean":
                    self.assertEqual(q["options"], ["正确", "错误"])
        self.post.assert_not_called()

    def test_offline_contrast_only_cites_matched_observations(self):
        os.environ["AI_ENABLED"] = "0"
        samples = [
            {"邻居数 K": 5, "最大树深": 4, "树训练准确率": "92.1%", "树验证准确率": "90.5%"},
            {"邻居数 K": 5, "最大树深": 8, "树训练准确率": "99.2%", "树验证准确率": "88.1%"},
        ]
        def stem(prompt="判断过拟合", form="single"):
            out = asyncio.run(ai.generate(6, prompt, form, evidence(experimentSamples=samples)))
            return out["draft"]["questions"][0]["prompt"]
        self.assertIn("90.5% 变为 88.1%", stem())
        self.assertNotIn("90.5%", stem("近邻分类"))
        self.assert_classroom_question(stem(form="text"))
        analysis = asyncio.run(ai.analyze(6, evidence(experimentSamples=samples, focus=focus(prompt="改变树深时应固定什么？"))))
        self.assertNotIn("90.5%", analysis["content"])
        self.assert_classroom_question(analysis["followup"])
        samples[0]["邻居数 K"] = 1
        self.assertNotIn("90.5%", stem())
        self.post.assert_not_called()

    def test_provider_inputs_and_output_are_allowlisted(self):
        answers = ["过拟合，过拟合，验证", "验证数据 private-text", "private-text"]
        signals = ai.text_signals(answers)
        self.assertEqual(signals, {"验证": 2, "过拟合": 1})
        item = focus(type="text", options=[], counts=[], correct=[], right=None, textCount=3,
                     answers=answers, signals={**signals, "private-text": 2})
        item.update(kind="ask", entries=[dict(name="private-name")], submitted=3)
        ctx = evidence(recent=[item], experimentSamples=[{"树训练准确率": "95.2%"}],
                       email="private-identity", voteCounts=[1, 2, 3])
        self.post.return_value = provider(dict(title="过拟合", prompt="仅依据训练表现就能判断泛化能力。",
                                               options=["正确", "错误"], correct=[1], explanation="需独立验证。"))
        for depth in ("none", "low", "high", "max", "xhigh"):
            os.environ["AI_REASONING_EFFORT"] = depth
            out = asyncio.run(ai.generate(6, "设计判断题", "boolean", ctx))
            self.assertEqual(out["mode"], "deepseek")
            self.assertEqual(out["draft"]["questions"][0]["correct"], [1])
            self.assertEqual(out["usage"], {"total_tokens": 42})
            self.assertEqual(self.post.call_args.args[0], deepseek.BASE_URL + "/chat/completions")
            payload = self.post.call_args.kwargs["json"]
            self.assertEqual(payload["reasoning_effort"], depth)
            self.assertEqual(payload["thinking"]["type"], "disabled" if depth == "none" else "enabled")
            encoded = json.dumps([payload, out], ensure_ascii=False)
            self.assertIn("95.2%", encoded)
            self.assertIn("比较小麦实验", encoded)
            self.assertIn("设计判断题", encoded)
            self.assertNotIn("private-", encoded)
            self.assertNotIn("test-secret", encoded)
            self.assertEqual(self.request_data()["voteCounts"], [1, 2, 3])

    def test_round_analysis_and_followup_send_only_the_selected_aggregates(self):
        item = focus(type="text", options=[], counts=[], correct=[], right=None, textCount=4,
                     signals={"验证": 3, "private-term": 1}, answers=["private-text"])
        item.update(kind="ask", entries=[dict(name="private-name")])
        other = {**focus(prompt="上一轮错误题干"), "title": "上一轮标题"}
        ctx = evidence(focus=item, recent=[other], voteCounts=[6, 1, 0], exitSubmitted=7,
                       experimentSamples=[{"树验证准确率": "91.5%"}])
        question = "比较两棵不同深度的决策树时，为什么要让它们都在同一批验证样本上接受检验？"
        self.assertEqual(len(question), 36)
        reply = dict(interpretation="学生提到了验证。", suggestion="请学生说明理由。", followup=question)
        self.post.return_value = provider(reply)
        analysis = asyncio.run(ai.analyze(6, ctx))
        self.assertEqual(analysis["mode"], "deepseek")
        self.assertEqual(analysis["followup"], question)
        analysis_data = self.request_data()
        self.post.return_value = provider(dict(title="决策树", prompt=question, explanation="比较验证表现。",
                                               options=[], correct=[]))
        draft = asyncio.run(ai.generate(6, "给出追问", "text", ctx))
        self.assertEqual(draft["mode"], "deepseek")
        self.assertEqual(draft["draft"]["questions"][0]["prompt"], question)
        draft_data = self.request_data()
        self.assertEqual(set(analysis_data), {"focus"})
        self.assertEqual(draft_data, {**analysis_data, "request": "给出追问"})
        self.assertEqual(analysis_data["focus"]["questions"][0]["signals"], {"验证": 3})
        rendered = json.dumps([analysis_data, draft_data, analysis, draft], ensure_ascii=False)
        for token in ("private-", "上一轮", "比较小麦实验", "91.5%"):
            self.assertNotIn(token, rendered)

    def test_unsolicited_first_vote_comparisons_are_rejected_for_a_round(self):
        ctx = {"focus": focus(), "offline": False}
        self.post.return_value = provider(dict(interpretation="比首答有进步。", suggestion="请学生说明理由。",
                                               followup="怎样控制变量？"))
        out = asyncio.run(ai.analyze(6, ctx))
        self.assertEqual(out["mode"], "local")
        self.assertNotIn("首答", out["content"])
        self.post.return_value = provider(dict(title="验证", prompt="首答和现在有何不同？", options=[],
                                               correct=[], explanation="比较两次理由。"))
        out = asyncio.run(ai.generate(6, "追问", "text", ctx))
        self.assertEqual(out["mode"], "local")
        self.assertNotIn("首答", str(out["draft"]))

    def test_projected_title_does_not_repeat_the_oral_question(self):
        question = "训练集全对为什么不能说明泛化更好？"
        self.post.return_value = provider(dict(title=question, prompt=question, options=[],
                                               correct=[], explanation="比较验证集表现。"))
        out = asyncio.run(ai.generate(6, "继续追问", "text", {"focus": focus()}))
        self.assertEqual(out["mode"], "deepseek")
        self.assertEqual(out["draft"]["title"], "课堂追问")
        self.assertEqual(out["draft"]["questions"][0]["prompt"], question)

    def test_long_or_compound_questions_fall_back_without_truncating(self):
        ctx = {"focus": focus(), "offline": False}
        advice = dict(interpretation="需要核查变量控制。", suggestion="请用反例说明。")
        draft = dict(title="验证", options=[], correct=[], explanation="需固定验证集。")
        for invalid in ("你能用自己的话详细解释为什么在比较不同深度的决策树时必须使用同一个验证集吗？",
                        "你选哪个？为什么？", "你选哪个，为什么？", "请先给出判断。你用什么证据？"):
            with self.subTest(question=invalid):
                self.post.return_value = provider(dict(**advice, followup=invalid))
                out = asyncio.run(ai.analyze(6, ctx))
                self.assertEqual(out["mode"], "local")
                self.assertIn("校验", out["notice"])
                self.assert_classroom_question(out["followup"])
                self.assertNotIn(invalid, out["content"])
                self.post.return_value = provider(dict(**draft, prompt=invalid))
                out = asyncio.run(ai.generate(6, "请追问", "text", ctx))
                self.assertEqual(out["mode"], "local")
                self.assertIn("校验", out["notice"])
                self.assert_classroom_question(out["draft"]["questions"][0]["prompt"])
        self.post.return_value = provider({**draft, "prompt": "怎么判断？", "explanation": "验证集" * 27})
        out = asyncio.run(ai.generate(6, "请追问", "text", ctx))
        self.assertEqual(out["mode"], "local")
        self.assertLessEqual(len(out["draft"]["questions"][0]["explanation"]), 80)

    def test_unusable_provider_results_revert_to_a_valid_draft(self):
        original = dict(title="核对", prompt="请选择", options=["正确", "错误"], correct=[0], explanation="说明")
        for bad in (dict(correct=[2]), dict(correct=[False]), dict(correct=[0, 0]), dict(extra="private"),
                    dict(options=["正确", "正确"]), dict(explanation="准确率为 98.7%"), dict(explanation=" ")):
            self.post.return_value = provider({**original, **bad})
            result = asyncio.run(ai.generate(6, "设计题目", "boolean", evidence()))
            self.assertEqual(result["mode"], "local")
            self.assertIn("校验", result["notice"])
            self.assertNotIn("98.7%", result["draft"]["questions"][0]["explanation"])
        self.post.return_value = httpx.Response(503)
        result = asyncio.run(ai.generate(6, "", "multiple", evidence()))
        self.assertIn("503", result["notice"])
        self.assertEqual(result["mode"], "local")

    def test_analysis_uses_exact_multi_select_grading_and_ungraded_responses(self):
        ctx = evidence(offline=True, focus=focus())
        result = asyncio.run(ai.analyze(6, ctx))
        self.assertIn("答对 2/4 人（50.0%）", result["content"])
        self.assertIn("2 人漏选了「种子」", result["content"])
        item = focus(type="text", options=[], counts=[], right=None, correct=[], textCount=4,
                     signals={"验证": 3, "过拟合": 1})
        item["kind"] = "ask"
        out = asyncio.run(ai.analyze(6, evidence(focus=item, offline=True)))
        self.assertIn("「验证」3 人", out["content"])
        self.assertNotIn("答对", out["content"])
        item = focus(type="single", counts=[1, 2, 1], right=None, correct=[])
        item["kind"] = "survey"
        out = asyncio.run(ai.analyze(6, evidence(focus=item, offline=True)))
        self.assertIn("「种子」（2 人）", out["content"])
        self.assertNotIn("答对", out["content"])
        self.post.assert_not_called()

    def test_zero_responses_do_not_trigger_a_diagnosis(self):
        for ctx in (evidence(), evidence(voteCounts=[1, 2, 0], focus={**focus(), "submitted": 0})):
            out = asyncio.run(ai.analyze(6, ctx))
            self.assertIn("缺少作答证据", out["content"])
            self.assertEqual(out["mode"], "local")
            self.assertFalse(out["followup"])
        self.post.assert_not_called()

    def test_chapter_summary_uses_a_real_distractor_and_separates_feedback(self):
        quiz = focus(type="single", correct=[0], right=1, counts=[1, 2, 1])
        feedback = focus(type="single", correct=[], right=None, counts=[4, 0, 0],
                         options=["听懂了", "还没听懂", "有疑问"])
        feedback.update(kind="feedback", title="反馈")
        out = asyncio.run(ai.analyze(6, evidence(recent=[quiz, feedback], offline=True)))
        self.assertIn("2 人误选了「种子」", out["content"])
        self.assertNotIn("漏选", out["content"])
        self.assertIn("「反馈」收到 4 份", out["content"])
        out = asyncio.run(ai.analyze(6, evidence(focus=feedback, offline=True)))
        self.assertIn("自评听懂", out["content"])
        self.post.assert_not_called()

    def test_provider_adds_qualitative_advice_without_own_statistics(self):
        ctx = evidence(exitSubmitted=4, exitCorrect=2, experimentRuns=6, experimentStudents=3, comparisons=1)
        reply = dict(interpretation="需要核查变量控制。", suggestion="只改变树深。", followup="怎样让比较更公平？")
        self.post.return_value = provider(reply)
        out = asyncio.run(ai.analyze(6, ctx))
        self.assertEqual(out["mode"], "deepseek")
        self.assertIn("其中 2 人答对", out["content"])
        self.assertIn("怎样让比较更公平", out["content"])
        self.post.return_value = provider({**reply, "interpretation": "94% 已掌握。"})
        out = asyncio.run(ai.analyze(6, ctx))
        self.assertEqual(out["mode"], "local")
        self.assertNotIn("94%", out["content"])
        self.assertIn("只改变", out["content"])


if __name__ == "__main__":
    unittest.main()
