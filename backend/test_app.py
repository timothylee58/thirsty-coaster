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
        patch.object(app, "started", self.clock()).start()
        patch.object(app, "INTERVAL", 1).start()
        self.ask = patch.object(app.planner, "generate", return_value=None).start()
        patch.object(app, "cache", {}).start()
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
        self.assertEqual(self.get("status"), dict(remind=False, intake_ml=0, goal_ml=2400, behind_ml=0))
        self.post("telemetry", dict(weight_ml=350, temp_c=30.5, humidity=72, lifted=False))
        self.post("sip", {"amount_ml": 120})
        self.clock.return_value += timedelta(minutes=1)
        self.assertEqual(self.get("status"), dict(remind=True, intake_ml=120, goal_ml=2450, behind_ml=0))
        self.post("sip", {"amount_ml": 80})
        today = self.get("today")
        self.assertFalse(today["remind"])
        self.assertEqual(today["sips"], self.get("sips?date=2026-12-22"))
        self.assertEqual(today["sips"][0], dict(t="2026-12-22T10:01:00", amount_ml=80))
        self.assertEqual(self.get("history?days=2")[-1], dict(date="2026-12-22", intake_ml=200, goal_ml=2450))
        self.assertEqual(self.client.post("/api/sip", json={"amount_ml": -1}).status_code, 400)

    @patch.object(app, "REMIND_MODE", "schedule")
    def test_schedule_reminders(self):
        self.clock.return_value += timedelta(minutes=1)
        today = self.get("today")
        self.assertEqual(today["remind_mode"], "interval")
        self.assertTrue(today["remind"])

        self.clock.return_value = datetime(2026, 12, 23, 7, 30)
        first = self.post("profile", PROFILE)["schedule"][0]
        self.clock.return_value += timedelta(minutes=25)  # 07:45 + 10 minutes
        self.assertFalse(self.get("today")["remind"])
        self.clock.return_value += timedelta(seconds=1)
        today = self.get("today")
        self.assertEqual(today["remind_mode"], "schedule")
        self.assertEqual(today["expected_ml"], first["amount_ml"])
        self.assertEqual(self.get("status")["behind_ml"], first["amount_ml"])
        self.assertTrue(today["remind"])
        self.assertIn("behind schedule", self.get("coach")["message"])

        self.post("sip", {"amount_ml": first["amount_ml"] - 150})
        self.assertFalse(self.get("status")["remind"])
        self.post("sip", {"amount_ml": 150})
        self.assertEqual(self.get("today")["behind_ml"], 0)
        self.assertFalse(self.get("status")["remind"])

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
        self.clock.return_value = self.clock().replace(hour=7, minute=30)
        self.assertEqual(self.get("profile"), dict(profile=None, plan=None))
        plan = self.post("profile", PROFILE)
        self.assertEqual(plan["source"], "fallback")
        self.assertEqual(sum(i["amount_ml"] for i in plan["schedule"]), 2950)
        self.assertEqual(self.get("profile"), dict(profile=PROFILE, plan=plan))
        self.assertEqual(self.get("today")["goal_breakdown"], dict(base=2950, heat=400, study=0))
        self.assertIn(self.get("today")["next_scheduled"], plan["schedule"])
        self.ask.return_value = app.planner.Plan.model_validate(dict(plan, source="ai"))
        self.assertEqual(self.post("profile", PROFILE)["source"], "ai")
        self.ask.return_value.schedule[0].time = "03:00"
        self.assertEqual(self.post("profile", PROFILE)["source"], "fallback")
        self.ask.reset_mock()
        self.ask.return_value = None
        self.assertLess(len(self.get("coach")["message"].split()), 30)
        self.get("coach")
        self.ask.assert_called_once()

    def test_latest_plan_and_cache(self):
        self.clock.return_value = self.clock().replace(hour=7, minute=30)
        self.assertFalse(self.get("today")["has_plan"])
        self.assertIsNone(self.get("today")["next_scheduled"])
        for kg, goal in [(40, 1500), (150, 4000), (65, 2300)]:
            data = dict(PROFILE, weight_kg=kg, exercise_min_per_day=0, caffeine_cups=0)
            plan = self.post("profile", data)
            self.assertEqual(plan["base_goal_ml"], goal)
            self.assertEqual(self.get("profile"), dict(profile=data, plan=plan))
            self.assertTrue(self.get("today")["has_plan"])
            self.assertEqual(self.get("status")["goal_ml"], goal + 400)
            self.get("coach")
            self.assertEqual(self.ask.call_args.args[1]["plan"], plan)

    @patch.object(app, "REMIND_MODE", "schedule")
    def test_overnight_and_invalid_plans(self):
        self.clock.return_value = datetime(2026, 12, 22, 23, 55)
        data = dict(PROFILE, sleep_time="02:00")
        plan = self.post("profile", data)
        ai = app.planner.Plan.model_validate(dict(plan, source="ai", base_goal_ml=2930))
        ai.schedule[-1].time = "00:15"
        self.ask.return_value = ai
        result = self.post("profile", data)
        self.assertEqual(result["source"], "ai")
        self.assertEqual(result["base_goal_ml"], 2950)
        self.assertEqual(self.get("today")["next_scheduled"], result["schedule"][-1])
        expected = sum(row["amount_ml"] for row in result["schedule"][:-1])
        self.assertEqual(self.get("today")["expected_ml"], expected)
        self.clock.return_value += timedelta(minutes=10)
        self.assertEqual(self.get("today")["next_scheduled"]["time"], "00:15")
        self.assertEqual(self.get("today")["expected_ml"], 0)
        self.clock.return_value += timedelta(minutes=21)
        self.assertEqual(self.get("today")["expected_ml"], ai.schedule[-1].amount_ml)
        ai.schedule[-1].time = "02:01"
        self.assertEqual(self.post("profile", data), plan)
        ai.schedule = ai.schedule[:5]
        self.assertEqual(self.post("profile", data), plan)

    def test_clock_sorted_overnight_plan_and_diagnostic(self):
        plan = self.post("profile", PROFILE)
        ai = app.planner.Plan.model_validate(dict(plan, source="ai"))
        ai.schedule[-2].time = "23:30"
        ai.schedule[-1].time = "00:15"
        ai.schedule[-1].amount_ml = 200
        ai.schedule.sort(key=lambda row: row.time)
        self.ask.return_value = ai
        result = self.post("profile", PROFILE)
        self.assertEqual(result["source"], "ai")
        self.assertEqual(result["schedule"][-1]["time"], "00:15")
        ai.schedule[-1].time = "00:31"
        with patch("builtins.print") as log:
            self.assertEqual(self.post("profile", PROFILE)["source"], "fallback")
            self.assertIn("00:31 outside 07:30–00:30", log.call_args.args[0])

    @patch.object(app, "REMIND_MODE", "interval")
    def test_coach_priority_over_cache(self):
        self.post("profile", PROFILE)
        self.ask.reset_mock()
        self.ask.return_value = app.planner.Message(message="Your next drink is at 11:00.")
        self.assertIn("11:00", self.get("coach")["message"])
        self.clock.return_value += timedelta(minutes=1)
        self.assertIn("Drink some water now", self.get("coach")["message"])
        self.post("sip", {"amount_ml": 100})
        self.assertIn("11:00", self.get("coach")["message"])
        self.clock.return_value = self.clock().replace(hour=17)
        self.post("sip", {"amount_ml": 100})
        message = self.get("coach")["message"]
        self.assertIn("Drink some water now", message)
        self.assertNotIn("11:00", message)
        self.ask.assert_called_once()

    @patch.object(app, "REMIND_MODE", "interval")
    def test_coach_request_and_cache(self):
        patch.object(app, "INTERVAL", 30).start()
        plan = self.post("profile", PROFILE)
        self.post("telemetry", dict(weight_ml=300, temp_c=31, humidity=76, lifted=False))
        self.post("study/start")
        self.post("sip", {"amount_ml": 100})
        self.clock.return_value += timedelta(minutes=12)
        tip = "It's 31°C. Keep water close during your next study session."
        self.ask.reset_mock()
        self.ask.return_value = app.planner.Message(message=tip)
        with patch.object(app.time, "monotonic", return_value=100) as timer:
            self.assertEqual(self.get("coach"), {"message": tip})
            context = self.ask.call_args.args[1]
            self.assertEqual(context["profile"], PROFILE)
            self.assertEqual(context["plan"], plan)
            state = context["today"]
            self.assertEqual(state["goal_ml"], 3500)
            self.assertEqual(state["study_minutes"], 12)
            self.assertEqual(state["humidity"], 76)
            timer.return_value = 159
            self.assertEqual(self.get("coach"), {"message": tip})
            self.ask.assert_called_once()
            timer.return_value = 160
            self.ask.return_value = None
            fallback = self.get("coach")["message"]
            self.assertIn("study break", fallback)
            self.assertLess(len(fallback.split()), 30)
            self.assertEqual(self.ask.call_count, 2)

    def test_coach_fallback(self):
        self.ask.return_value = app.planner.Message(message="word " * 30)
        self.assertIn("30°C", self.get("coach")["message"])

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
