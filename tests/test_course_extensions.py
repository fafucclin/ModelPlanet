"""No real classrooms or network access needed."""
import asyncio
import json
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

from backend import course, course_extensions as ext
from backend.course_experiments import SPECS, run


class CourseTests(unittest.TestCase):
    def test_ai_notices(self):
        with patch.dict(os.environ, AI_ENABLED="1", AI_API_KEY="", AI_MODEL="deepseek-flash",
                        AI_BASE_URL="https://api.deepseek.com/v1"):
            self.assertIn("未配置", ext.coach.ai_notice())
            self.assertIn("DeepSeek", asyncio.run(ext.coach.explain({}, "", "本地提示"))["notice"])
            self.assertIn("未配置", asyncio.run(ext.coach.suggest({}, []))["notice"])
            os.environ["AI_API_KEY"]="test-only"
            os.environ["AI_ENABLED"]="0"
            self.assertIn("已关闭", ext.coach.ai_notice())
            os.environ["AI_ENABLED"]="1"
            self.assertEqual(ext.coach.ai_notice(), "")
            os.environ["AI_MODEL"]="invalid"
            self.assertIn("设置有误", ext.coach.ai_notice())

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        db = Path(temp.name)/"class.sqlite"
        override = patch.object(course, "DB", db)
        override.start()
        self.addCleanup(override.stop)
        # Old schema with a saved submission, before the chapter experiments existed.
        c = sqlite3.connect(db)
        c.executescript(course.SCHEMA.split("CREATE TABLE IF NOT EXISTS reviews")[0])
        c.executescript("""
            INSERT INTO users VALUES(1,'teacher','Owner','teacher',x'00',x'00');
            INSERT INTO users VALUES(2,'student','Private Name','student',x'00',x'00');
            INSERT INTO rooms(id,name,owner,code) VALUES(1,'Room Name',1,'Private Code');
            INSERT INTO members VALUES(1,2);
            INSERT INTO plans(room,ch,published) VALUES(1,1,1);
            INSERT INTO work VALUES(1,1,2,1,'Private Note',0,4,500);
        """)
        c.close()
        self.teacher = dict(id=1,role="teacher")
        self.student = dict(id=2,role="student")
        self.params = dict(room=1,uid=2,ch=1)

    def test_upgrade_comparison_and_isolation(self):
        self.assertEqual(course.board(1,1,self.student)["work"]["revision"],4)
        for i,j in [(0,0),(1,1),(1,1)]:
            result=ext.simulate(ext.Params(**self.params,i=i,j=j),self.student)
        self.assertEqual(len(result["history"]),2)
        self.assertFalse(ext.pair(result["history"]))
        ext.simulate(ext.Params(**self.params,i=0,j=1),self.student)
        report=ext.report(1,self.teacher)
        self.assertEqual(report["chapters"][0]["paired"],1)
        self.assertNotIn("Private",json.dumps(report))
        profile=ext.profile(1,self.student)
        self.assertNotIn("detail",profile["chapters"][0])
        self.assertEqual(profile["next"]["ch"],1)
        for action in [lambda:ext.report(1,self.student),
                       lambda:ext.simulate(ext.Params(**self.params,i=99,j=0),self.student),
                       lambda:ext.review(1,3,1,self.student)]:
            with self.assertRaises(HTTPException):
                action()

    def test_assessment_handoff(self):
        request=ext.Evaluation(**self.params,online=True)
        with patch.dict(os.environ,AI_ENABLED="0",AI_API_KEY=""):
            result=asyncio.run(ext.evaluate(request,self.student))
        self.assertEqual(result["review"]["mode"],"rules")
        ext.mark(ext.Mark(**self.params,rating="需补证据",comment="Private feedback"),self.teacher)
        ext.simulate(ext.Params(**self.params,i=0,j=0),self.student)
        ext.simulate(ext.Params(**self.params,i=1,j=0),self.student)
        async def provider(evidence,question,fallback):
            self.assertNotIn("Private",json.dumps(evidence))
            self.assertNotIn("Room Name",json.dumps(evidence))
            self.assertEqual(len(evidence["实验结果"]),2)
            self.assertFalse(evidence["答对"])
            return dict(mode="online",model="test-double",content="test response",notice="")
        with patch.object(ext.coach,"explain",provider):
            result=asyncio.run(ext.evaluate(request,self.student))
        self.assertEqual(result["review"]["rating"],"需补证据")
        row=ext.report(1,self.teacher)["chapters"][0]
        self.assertEqual((row["rules"],row["online"],row["marked"],row["correct"]),(0,1,1,0))

    def test_grid(self):
        self.assertEqual(len(SPECS),13)
        for ch,spec in enumerate(SPECS,1):
            for i in range(len(spec[2])):
                for j in range(len(spec[4])):
                    result=run(ch,i,j)
                    self.assertTrue(result["metrics"] and result["plots"])
                    json.dumps(result,allow_nan=False)
        self.assertEqual(run(5,2,2)["metrics"]["一次报警后"],"47.1%")
        curve=run(6,0,7)["plots"][0]
        self.assertLess(curve["series"]["验证"][7],curve["series"]["验证"][3])
        self.assertGreater(curve["series"]["训练"][7],curve["series"]["训练"][3])
        self.assertEqual(run(12,0,0)["metrics"]["未来权重"],"0.0%")


if __name__=="__main__":
    unittest.main()
