"""Run with python app.py. All stored timestamps are Singapore local time."""
import json
import os
import socket
import sqlite3
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from dotenv import load_dotenv
from flask import Flask, g, request
from flask_cors import CORS

if __package__:
    from . import coaching
else:
    import coaching

HERE = Path(__file__).resolve().parent
load_dotenv(HERE / ".env")
app = Flask(__name__, static_folder=str(HERE.parent / "frontend"), static_url_path="")
app.config["DATABASE"] = HERE / "thirsty_coaster.db"
CORS(app)
REMIND_AFTER_MIN = int(os.getenv("REMIND_AFTER_MIN", "1"))


def now():
    return datetime.now(ZoneInfo("Asia/Singapore")).replace(tzinfo=None, microsecond=0)


started_at = now()


def db():
    # Each request gets its own connection, including concurrent ESP32 posts.
    if "db" not in g:
        g.db = sqlite3.connect(app.config["DATABASE"])
        g.db.row_factory = sqlite3.Row
    return g.db


@app.teardown_appcontext
def close_db(error):
    connection = g.pop("db", None)
    if connection is not None:
        connection.close()


def init_db():
    db().executescript("""
        CREATE TABLE IF NOT EXISTS sips (
            id INTEGER PRIMARY KEY, t TEXT, amount_ml INTEGER, seeded INTEGER DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS telemetry (
            id INTEGER PRIMARY KEY, t TEXT, weight_ml INTEGER, temp_c REAL,
            humidity REAL, lifted INTEGER
        );
        CREATE TABLE IF NOT EXISTS study_sessions (
            id INTEGER PRIMARY KEY, start TEXT, end TEXT NULL
        );
        CREATE TABLE IF NOT EXISTS profile (
            id INTEGER PRIMARY KEY, created_at TEXT, profile_json TEXT, plan_json TEXT
        );
        CREATE INDEX IF NOT EXISTS telemetry_time ON telemetry(t);
        CREATE INDEX IF NOT EXISTS sip_time ON sips(t);
    """)


with app.app_context():
    init_db()


@app.get("/")
def dashboard():
    return app.send_static_file("index.html")


def body():
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


@app.post("/api/sip")
def sip():
    amount = body().get("amount_ml")
    if type(amount) is not int or not 0 < amount < 2**63:
        return {"error": "Expected a positive integer amount_ml"}, 400
    with db() as conn:
        conn.execute("INSERT INTO sips(t, amount_ml) VALUES (?, ?)", (now().isoformat(), amount))
    return {"ok": True}


@app.post("/api/telemetry")
def telemetry():
    data = body()
    readings = [data.get(k) for k in ("weight_ml", "temp_c", "humidity")]
    if not all(coaching.number(v) for v in readings) or type(data.get("lifted")) is not bool:
        return {"error": "Invalid telemetry"}, 400
    with db() as conn:
        conn.execute("""INSERT INTO telemetry(t, weight_ml, temp_c, humidity, lifted)
                        VALUES (?, ?, ?, ?, ?)""", (now().isoformat(), *readings, data["lifted"]))
    return {"ok": True}


@app.post("/api/study/start")
def start():
    # A repeated click or retry must not start a second timer.
    with db() as conn:
        conn.execute("""INSERT INTO study_sessions(start)
                        SELECT ? WHERE NOT EXISTS
                        (SELECT 1 FROM study_sessions WHERE end IS NULL)""", (now().isoformat(),))
    return {"ok": True}


@app.post("/api/study/stop")
def stop():
    with db() as conn:
        conn.execute("UPDATE study_sessions SET end = ? WHERE end IS NULL", (now().isoformat(),))
    return {"ok": True}


def daily(day, current, base):
    midnight = datetime.combine(day, datetime.min.time())
    tomorrow = midnight + timedelta(days=1)
    bounds = (midnight.isoformat(), tomorrow.isoformat())
    intake = db().execute("SELECT SUM(amount_ml) FROM sips WHERE t >= ? AND t < ?", bounds).fetchone()[0]
    sensor = db().execute("""SELECT * FROM telemetry WHERE t >= ? AND t < ?
                             ORDER BY t DESC, id DESC LIMIT 1""", bounds).fetchone()
    temp = sensor["temp_c"] if sensor else 30

    # Only count the part of each session that falls on this date.
    sessions = db().execute("""SELECT start, end FROM study_sessions
                               WHERE (end IS NULL OR end > ?) AND start < ?""", bounds)
    seconds = 0
    studying = False
    for row in sessions:
        begin = max(midnight, datetime.fromisoformat(row["start"]))
        end = datetime.fromisoformat(row["end"]) if row["end"] else current
        seconds += max(0, (min(end, tomorrow) - begin).total_seconds())
        studying |= row["end"] is None

    heat = 100 * max(0, temp - 26)
    study = 250 * seconds / 3600
    goal = coaching.round50(base + heat + study)
    # Allocate rounding to the displayed components so they sum to the goal.
    heat_ml = coaching.round50(heat)
    return {
        "intake_ml": intake or 0, "goal_ml": goal,
        "goal_breakdown": {"base": base, "heat": heat_ml, "study": goal - base - heat_ml},
        "temp_c": temp, "humidity": sensor["humidity"] if sensor else None,
        "weight_ml": sensor["weight_ml"] if sensor else 0,
        "lifted": bool(sensor and sensor["lifted"]),
        "studying": studying, "study_minutes": int(seconds // 60),
    }


def sip_list(day):
    rows = db().execute("""SELECT t, amount_ml FROM sips WHERE t >= ? AND t < ?
                           ORDER BY t DESC, id DESC""", (day.isoformat(), (day + timedelta(days=1)).isoformat()))
    return [dict(row) for row in rows]


@app.get("/api/sips")
def sips():
    try:
        day = date.fromisoformat(request.args["date"])
        if day.isoformat() != request.args["date"] or day == date.max:
            raise ValueError
    except (KeyError, ValueError):
        return {"error": "Expected date=YYYY-MM-DD"}, 400
    return sip_list(day)


@app.get("/api/history")
def history():
    current = now()
    try:
        days = int(request.args.get("days", "35"))
        first = current.date() - timedelta(days=days - 1)
        if days < 1:
            raise ValueError
    except (ValueError, OverflowError):
        return {"error": "Invalid days"}, 400
    plan = profile()["plan"]
    base = plan["base_goal_ml"] if plan else 2000
    result = []
    for offset in range(days):
        day = first + timedelta(days=offset)
        data = daily(day, current, base)
        result.append({"date": day.isoformat(), "intake_ml": data["intake_ml"], "goal_ml": data["goal_ml"]})
    return result


@app.get("/api/today")
def today():
    current = now()
    saved = profile()
    plan = saved["plan"]
    data = daily(current.date(), current, plan["base_goal_ml"] if plan else 2000)
    drinks = sip_list(current.date())
    last = drinks[0]["t"] if drinks else None
    # Before the first sip, start the reminder clock at startup or midnight.
    since = datetime.fromisoformat(last) if last else max(started_at, current.replace(hour=0, minute=0, second=0))
    minutes = int((current - since).total_seconds() // 60)
    upcoming = None
    if plan:
        upcoming = coaching.next_drink(plan, saved["profile"], current)
    return dict(data, sips=drinks, last_sip_at=last, minutes_since_sip=minutes,
                remind=minutes >= REMIND_AFTER_MIN, has_plan=bool(plan), next_scheduled=upcoming)


@app.get("/api/status")
def status():
    data = today()
    return {key: data[key] for key in ("remind", "intake_ml", "goal_ml")}


@app.get("/api/profile")
def profile():
    row = db().execute("SELECT * FROM profile ORDER BY id DESC LIMIT 1").fetchone()
    if not row:
        return {"profile": None, "plan": None}
    return {"profile": json.loads(row["profile_json"]), "plan": json.loads(row["plan_json"])}


coach_cache = {}


@app.post("/api/profile")
def save_profile():
    data = body()
    if not coaching.valid_profile(data):
        return {"error": "Invalid lifestyle profile"}, 400
    plan = coaching.make_plan(data)
    with db() as conn:
        conn.execute("""INSERT INTO profile(created_at, profile_json, plan_json)
                        VALUES (?, ?, ?)""", (now().isoformat(), json.dumps(data), json.dumps(plan)))
    coach_cache.clear()
    return plan


@app.get("/api/coach")
def coach():
    if time.monotonic() >= coach_cache.get("expires", 0):
        message = coaching.tip(today(), profile())
        coach_cache.update(message=message, expires=time.monotonic() + 60)
    return {"message": coach_cache["message"]}


def local_ip():
    try:
        # Ask the OS which interface it would use. No packet is sent.
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("8.8.8.8", 80))
            return sock.getsockname()[0]
    except OSError:
        try:
            return socket.gethostbyname(socket.gethostname())
        except OSError:
            return "127.0.0.1"


if __name__ == "__main__":
    print(f"Dashboard: http://{local_ip()}:5000", flush=True)
    app.run(host="0.0.0.0", port=5000)
