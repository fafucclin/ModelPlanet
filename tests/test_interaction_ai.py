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
        def stem(prompt="判断过拟合"):
            out = asyncio.run(ai.generate(6, prompt, "text", evidence(experimentSamples=samples)))
            return out["draft"]["questions"][0]["prompt"]
        self.assertIn("90.5% 变为 88.1%", stem())
        self.assertNotIn("90.5%", stem("近邻分类"))
        analysis = asyncio.run(ai.analyze(6, evidence(experimentSamples=samples, focus=focus(prompt="改变树深时应固定什么？"))))
        self.assertIn("90.5% 变为 88.1%", analysis["content"])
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
