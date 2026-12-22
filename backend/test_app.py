"""Run from backend with python -m unittest."""
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

import app
import seed

PROFILE = dict(weight_kg=65, activity_level="sitting", exercise_min_per_day=45,
               caffeine_cups=2, wake_time="07:30", sleep_time="00:30",
               study_hours_per_day=6, notes="Gym after class")


class BackendTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(dir=app.ROOT)
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.addCleanup(patch.stopall)
        patch.dict(app.app.config, DATABASE=self.folder / "test.db", TESTING=True).start()
        self.addCleanup(setattr, app.app, "static_folder", app.app.static_folder)
        app.app.static_folder = str(self.folder)
        self.clock = patch.object(app, "now", return_value=datetime(2026, 12, 22, 10)).start()
<<<<<<< HEAD
        patch.object(app, "started", self.clock()).start()
        patch.object(app, "INTERVAL", 1).start()
        self.ask = patch.object(app.planner, "generate", return_value=None).start()
        patch.object(app, "cache", {}).start()
=======
        patch.object(app, "started_at", self.clock()).start()
        patch.object(app, "REMIND_AFTER_MIN", 1).start()
        self.ask_patch = patch.object(app.coaching, "ask", return_value=None)
        self.ask = self.ask_patch.start()
        patch.object(app, "coach_cache", {}).start()
>>>>>>> 04b3a04 (backend: AI coach)
        with app.app.app_context():
            app.init()
        self.client = app.app.test_client()

    def get(self, path):
        response = self.client.get("/api/" + path)
        self.assertEqual(response.status_code, 200)
        return response.json

    def post(self, path, data=None):
        response = self.client.post("/api/" + path, json=data)
        self.assertEqual(response.status_code, 200)
        if path != "profile":
            self.assertEqual(response.json, {"ok": True})
        return response.json

    def test_device(self):
        self.assertEqual(self.get("status"), dict(remind=False, intake_ml=0, goal_ml=2400))
        self.post("telemetry", dict(weight_ml=350, temp_c=30.5, humidity=72, lifted=False))
        self.post("sip", {"amount_ml": 120})
        self.clock.return_value += timedelta(minutes=1)
        self.assertEqual(self.get("status"), dict(remind=True, intake_ml=120, goal_ml=2450))
        self.post("sip", {"amount_ml": 80})
        today = self.get("today")
        self.assertFalse(today["remind"])
        self.assertEqual(today["sips"], self.get("sips?date=2026-12-22"))
        self.assertEqual(today["sips"][0], dict(t="2026-12-22T10:01:00", amount_ml=80))
        self.assertEqual(self.get("history?days=2")[-1], dict(date="2026-12-22", intake_ml=200, goal_ml=2450))
        self.assertEqual(self.client.post("/api/sip", json={"amount_ml": -1}).status_code, 400)

    def test_study(self):
        self.clock.return_value = datetime(2026, 12, 22, 23)
        self.post("study/start")
        self.post("study/start")
        self.clock.return_value += timedelta(hours=3)
        self.assertTrue(self.get("today")["studying"])
        self.post("study/stop")
        self.clock.return_value += timedelta(hours=1)
        self.assertEqual(self.get("today")["study_minutes"], 120)
        self.assertEqual([d["goal_ml"] for d in self.get("history?days=2")], [2650, 2900])

    def test_profile(self):
        self.assertEqual(self.get("profile"), dict(profile=None, plan=None))
        plan = self.post("profile", PROFILE)
        self.assertEqual(plan["source"], "fallback")
        self.assertEqual(sum(i["amount_ml"] for i in plan["schedule"]), 2950)
        self.assertEqual(self.get("profile"), dict(profile=PROFILE, plan=plan))
        self.assertEqual(self.get("today")["goal_breakdown"], dict(base=2950, heat=400, study=0))
        self.assertIn(self.get("today")["next_scheduled"], plan["schedule"])
        self.ask.return_value = app.planner.Plan.model_validate(plan)
        self.assertEqual(self.post("profile", PROFILE)["source"], "ai")
        self.ask.return_value.schedule[0].time = "03:00"
        self.assertEqual(self.post("profile", PROFILE)["source"], "fallback")
        self.ask.reset_mock()
        self.ask.return_value = None
        self.assertLess(len(self.get("coach")["message"].split()), 30)
        self.get("coach")
        self.ask.assert_called_once()

    def test_coach_request_and_cache(self):
        self.ask_patch.stop()
        self.post("telemetry", dict(weight_ml=300, temp_c=31, humidity=76, lifted=False))
        self.post("study/start")
        self.post("sip", {"amount_ml": 100})
        self.clock.return_value += timedelta(minutes=12)
        tip = "It's 31°C. Keep water close during your next study session."
        with patch.dict("os.environ", OPENAI_API_KEY="test", OPENAI_MODEL="test-model"), \
                patch.object(app.coaching, "OpenAI") as sdk, \
                patch.object(app.time, "monotonic", return_value=100) as timer:
            create = sdk.return_value.__enter__.return_value.chat.completions.create
            create.return_value.choices[0].message.content = tip
            self.assertEqual(self.get("coach"), {"message": tip})
            args = create.call_args.kwargs
            self.assertEqual(args["model"], "test-model")
            self.assertIn("Singapore", args["messages"][0]["content"])
            self.assertEqual(json.loads(args["messages"][1]["content"])["today"], {
                "intake_ml": 100, "goal_ml": 2550, "temp_c": 31, "humidity": 76,
                "study_minutes": 12, "minutes_since_sip": 12, "studying": True,
            })
            timer.return_value = 159
            self.assertEqual(self.get("coach"), {"message": tip})
            create.assert_called_once()
            timer.return_value = 160
            create.side_effect = TimeoutError()
            fallback = self.get("coach")["message"]
            self.assertIn("12 minutes", fallback)
            self.assertLess(len(fallback.split()), 30)
            self.assertEqual(create.call_count, 2)

    def test_coach_fallback(self):
        self.ask.return_value = "word " * 30
        fallback = self.get("coach")
        self.assertIn("30°C", fallback["message"])
        app.coach_cache.clear()
        self.ask_patch.stop()
        with patch.dict("os.environ", OPENAI_API_KEY=""), patch.object(app.coaching, "OpenAI") as sdk:
            self.assertEqual(self.get("coach"), fallback)
            sdk.assert_not_called()

    def test_seed(self):
        self.post("sip", {"amount_ml": 25})
        seed.seed()
        history = self.get("history")
        seed.seed()
        self.assertEqual(self.get("history"), history)
        self.assertEqual(len(history), 35)
        self.assertEqual(sum(day["intake_ml"] > 0 for day in history), 31)
        self.assertEqual(history[-1]["intake_ml"], 25)

    def test_files_and_cors(self):
        for path, name in [("/", "index.html"), ("/styles.css", "styles.css")]:
            (self.folder / name).write_text(name)
            with self.client.get(path) as response:
                self.assertEqual(response.data.decode(), name)
        response = self.client.get("/api/status", headers={"Origin": "http://localhost:8000"})
        self.assertEqual(response.headers["Access-Control-Allow-Origin"], "http://localhost:8000")
