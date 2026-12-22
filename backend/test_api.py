import json
import os
from pathlib import Path

import httpx
import tempfile
import unittest
from unittest.mock import patch
from datetime import timedelta

tmp = tempfile.TemporaryDirectory()
os.environ.update(COASTER_DB=tmp.name + "/test.db", ENABLE_OPENAI="0")
import app
import planner
from seed import seed
from simulate_esp32 import classify


class TestCoaster(unittest.TestCase):
    def setUp(self):
        self.context = app.app.app_context()
        self.context.push()
        self.addCleanup(self.context.pop)
        for table in ("sips", "study_sessions", "telemetry", "profile"):
            app.db().execute("DELETE FROM " + table)
        app.db().commit()
        app.cache.clear()
        self.client = app.app.test_client()

    def test_sensor(self):
        self.assertEqual(classify(300, 400), 0)
        self.assertEqual(classify(300, 290), 0)
        self.assertEqual(classify(300, 180), 120)
        self.assertEqual(
            self.client.post("/api/sip", json={"amount_ml": -1}).status_code, 400
        )
        self.client.post(
            "/api/telemetry",
            json=dict(weight_ml=350, temp_c=29.5, humidity=74, lifted=False),
        )
        self.client.post("/api/sip", json=dict(amount_ml=120))
        self.assertEqual(app.status(), dict(intake_ml=120, goal_ml=2350, remind=False))
        with patch("app.now", return_value=app.now() + timedelta(minutes=1)):
            self.assertTrue(app.status()["remind"])
            self.client.post("/api/sip", json=dict(amount_ml=20))
            self.assertFalse(app.status()["remind"])

    def test_timer(self):
        start = app.now().replace(hour=10)
        with patch("app.now", return_value=start):
            for _ in range(2):
                self.client.post("/api/study/start")
        with patch("app.now", return_value=start + timedelta(hours=1)):
            self.client.post("/api/study/stop")
            self.assertEqual(app.today()["study_minutes"], 60)
            self.assertEqual(app.status()["goal_ml"], 2650)

    def test_plan(self):
        data = dict(
            weight_kg=65,
            activity_level="sitting",
            exercise_min_per_day=45,
            caffeine_cups=2,
            wake_time="07:30",
            sleep_time="00:30",
            study_hours_per_day=6,
            notes="medical concern",
        )
        r = self.client.post("/api/profile", json=data).json
        self.assertEqual(r["base_goal_ml"], 2950)
        self.assertIn("doctor", r["tips"][-1])
        self.assertEqual(sum(x["amount_ml"] for x in r["schedule"]), 2950)
        self.assertEqual(app.profile()["plan"], r)
        self.assertEqual(app.today()["goal_ml"], 3350)
        ai = planner.Plan.model_validate(r)
        with patch("planner.generate", return_value=ai):
            self.assertEqual(planner.build(planner.Profile(**data))["source"], "ai")
            ai.schedule[0].time = "04:00"
            self.assertEqual(
                planner.build(planner.Profile(**data))["source"], "fallback"
            )

    def test_history(self):
        seed()
        seed()
        rows = self.client.get("/api/history?days=35").json
        self.assertEqual(len(rows), 35)
        self.assertEqual(sum(r["intake_ml"] > 0 for r in rows), 30)
        self.assertEqual(rows[-1]["intake_ml"], 0)
        self.assertEqual(self.client.get("/api/history?days=banana").status_code, 400)
        self.assertEqual(self.client.get("/api/sips?date=bad").status_code, 400)

    def test_coach(self):
        with patch("coaching.ask", return_value=None) as call:
            for _ in range(2):
                self.assertLess(len(app.coach()["message"].split()), 30)
            self.assertEqual(call.call_count, 1)

    @patch.dict(os.environ, {"OPENAI_API_KEY": "offline-test"}, clear=True)
    @patch("httpx.Client.send")
    def test_openai_default(self, send):
        # Exercise the installed SDK and its parser without sending profile data.
        fixture = json.loads((app.ROOT.parent / "frontend/mock/profile.json").read_text())
        plan = fixture["plan"]
        plan.pop("source")
        message = {"message": "Take a break between classes."}


        def respond(request, **kwargs):
            if request.url.path == "/v1/chat/completions":
                return httpx.Response(200, request=request, json={
                    "id": "chat_local", "object": "chat.completion", "created": 1,
                    "model": "gpt-4.1-mini", "choices": [{"index": 0, "finish_reason": "stop",
                    "message": {"role": "assistant", "content": message["message"]}}],
                })
            return httpx.Response(200, request=request, json={
                "id": "resp_test", "object": "response", "created_at": 1,
                "model": "gpt-4.1-mini", "status": "completed",
                "output": [{"id": "msg_test", "type": "message", "role": "assistant",
                            "status": "completed", "content": [{"type": "output_text",
                            "annotations": [], "text": json.dumps(plan)}]}],
            })

        send.side_effect = respond
        result = self.client.post("/api/profile", json=fixture["profile"]).json
        self.assertEqual(result["source"], "ai")
        self.assertEqual(self.client.get("/api/profile").json["plan"], result)
        self.assertEqual(self.client.get("/api/coach").json, message)
        self.assertEqual(send.call_count, 2)
        for call, endpoint in zip(send.call_args_list, ["responses", "chat/completions"]):
            request = call.args[0]
            self.assertEqual(str(request.url), "https://api.openai.com/v1/" + endpoint)
            self.assertEqual(request.extensions["timeout"]["read"], 30)
            self.assertFalse(json.loads(request.content)["store"])

    @patch.dict(os.environ, {}, clear=True)
    @patch("httpx.Client.send", side_effect=httpx.ReadTimeout("offline"))
    def test_local_and_timeout_fallback(self, send):
        profile = json.loads((app.ROOT.parent / "frontend/mock/profile.json").read_text())["profile"]
        for env, expected in [({}, 0), ({"OPENAI_API_KEY": "test", "ENABLE_OPENAI": "0"}, 0),
                              ({"OPENAI_API_KEY": "test"}, 2)]:
            with self.subTest(expected=expected), patch.dict(os.environ, env):
                app.cache.clear()
                result = self.client.post("/api/profile", json=profile).json
                self.assertEqual(result["source"], "fallback")
                self.assertTrue(self.client.get("/api/coach").json["message"])
                self.assertEqual(send.call_count, expected)
