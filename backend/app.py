import json
import os
import socket
import sqlite3
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from threading import Lock
from zoneinfo import ZoneInfo

from dotenv import load_dotenv
from flask import Flask, g, request, abort
from flask_cors import CORS
from pydantic import Field, ValidationError

if __package__:
    from . import planner
else:
    import planner

ROOT = Path(__file__).resolve().parent
load_dotenv(ROOT / ".env")
app = Flask(__name__, static_folder=str(ROOT.parent / "frontend"), static_url_path="")
app.config.update(
    DATABASE=os.getenv("COASTER_DB", str(ROOT / "thirsty_coaster.db")),
    MAX_CONTENT_LENGTH=16384,
)
CORS(app, origins=["http://localhost:8000", "http://127.0.0.1:8000"])
SG = ZoneInfo("Asia/Singapore")
INTERVAL = max(1, int(os.getenv("REMIND_AFTER_MIN", "1")))


def now():
    return datetime.now(SG).replace(tzinfo=None, microsecond=0)


started = now()


def db():
    if "db" not in g:
        g.db = sqlite3.connect(app.config["DATABASE"])
        g.db.row_factory = sqlite3.Row
    return g.db


@app.teardown_appcontext
def close(error):
    if "db" in g:
        g.db.close()


def init():
    db().executescript("""
    CREATE TABLE IF NOT EXISTS sips(id INTEGER PRIMARY KEY,t TEXT,amount_ml INTEGER,seeded INTEGER DEFAULT 0);
    CREATE INDEX IF NOT EXISTS sip_time ON sips(t);
    CREATE TABLE IF NOT EXISTS telemetry(id INTEGER PRIMARY KEY,t TEXT,weight_ml INTEGER,temp_c REAL,humidity REAL,lifted INTEGER);
    CREATE INDEX IF NOT EXISTS sensor_time ON telemetry(t);
    CREATE TABLE IF NOT EXISTS study_sessions(id INTEGER PRIMARY KEY,start TEXT,end TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS one_timer ON study_sessions((1)) WHERE end IS NULL;
    CREATE TABLE IF NOT EXISTS profile(id INTEGER PRIMARY KEY,created_at TEXT,profile_json TEXT,plan_json TEXT);
    """)


with app.app_context():
    init()


@app.before_request
def block_hidden_files():
    if any(part.startswith(".") for part in request.path.split("/")):
        abort(404)


@app.get("/")
def index():
    return app.send_static_file("index.html")


class Sip(planner.Input):
    amount_ml: int = Field(gt=0, le=500)


class Reading(planner.Input):
    weight_ml: int = Field(ge=0, le=500)
    temp_c: float = Field(ge=-40, le=85)
    humidity: float = Field(ge=0, le=100)
    lifted: bool


def payload(model):
    try:
        return model.model_validate(request.get_json(silent=True))
    except ValidationError:
        abort(400, "Invalid request fields")


@app.errorhandler(400)
def bad(error):
    return {"error": error.description}, 400


@app.post("/api/sip")
def sip():
    amount = payload(Sip).amount_ml
    with db() as con:
        con.execute(
            "INSERT INTO sips(t,amount_ml) VALUES (?,?)", (now().isoformat(), amount)
        )
    return {"ok": True}


@app.post("/api/telemetry")
def telemetry():
    r = payload(Reading)
    with db() as con:
        con.execute(
            "INSERT INTO telemetry VALUES(NULL,?,?,?,?,?)",
            (now().isoformat(), r.weight_ml, r.temp_c, r.humidity, r.lifted),
        )
    return {"ok": True}


@app.post("/api/study/<action>")
def study(action):
    with db() as con:
        stamp = now().isoformat()
        if action == "start":
            con.execute(
                "INSERT OR IGNORE INTO study_sessions(start) VALUES(?)", (stamp,)
            )
        elif action == "stop":
            con.execute("UPDATE study_sessions SET end=? WHERE end IS NULL", (stamp,))
        else:
            abort(404)
    return {"ok": True}


def saved(until):
    row = (
        db()
        .execute(
            "SELECT * FROM profile WHERE created_at<=? ORDER BY id DESC LIMIT 1",
            (until,),
        )
        .fetchone()
    )
    return {
        key: json.loads(row[key + "_json"]) if row else None
        for key in ("profile", "plan")
    }


@app.get("/api/profile")
def profile():
<<<<<<< HEAD
    return saved(now().isoformat())


@app.post("/api/profile")
def save():
    p = payload(planner.Profile)
    plan = planner.build(p)
    with db() as con:
        con.execute(
            "INSERT INTO profile VALUES(NULL,?,?,?)",
            (now().isoformat(), p.model_dump_json(), json.dumps(plan)),
        )
=======
    row = db().execute("SELECT * FROM profile ORDER BY id DESC LIMIT 1").fetchone()
    if not row:
        return {"profile": None, "plan": None}
    return {"profile": json.loads(row["profile_json"]), "plan": json.loads(row["plan_json"])}


coach_cache = {}
coach_lock = Lock()


@app.post("/api/profile")
def save_profile():
    data = body()
    if not coaching.valid_profile(data):
        return {"error": "Invalid lifestyle profile"}, 400
    plan = coaching.make_plan(data)
    with db() as conn:
        conn.execute("""INSERT INTO profile(created_at, profile_json, plan_json)
                        VALUES (?, ?, ?)""", (now().isoformat(), json.dumps(data), json.dumps(plan)))
    with coach_lock:
        coach_cache.clear()
>>>>>>> 04b3a04 (backend: AI coach)
    return plan


def sips(day):
    rows = db().execute(
        "SELECT t,amount_ml FROM sips WHERE t>=? AND t<? ORDER BY t DESC,id DESC",
        (str(day), str(day + timedelta(days=1))),
    )
    return [dict(r) for r in rows]


@app.get("/api/sips")
def details():
    try:
        day = date.fromisoformat(request.args.get("date", ""))
        if str(day) != request.args["date"] or day == date.max:
            raise ValueError
    except ValueError:
        abort(400, "Expected YYYY-MM-DD")
    return sips(day)


def upcoming(saved_plan, stamp):
    plan, person = saved_plan["plan"], saved_plan["profile"]
    if not plan:
        return None
    wake = planner.minutes(person["wake_time"])
    elapsed = (stamp.hour * 60 + stamp.minute - wake) % 1440
    awake = (planner.minutes(person["sleep_time"]) - wake) % 1440
    if elapsed >= awake:
        return plan["schedule"][0]
    return next(
        (
            row
            for row in plan["schedule"]
            if (planner.minutes(row["time"]) - wake) % 1440 >= elapsed
        ),
        None,
    )


def summary(day, stamp):
    # Clip sessions at Singapore midnight, including a still-running session.
    start = datetime.combine(day, datetime.min.time())
    until = min(stamp, start + timedelta(days=1) - timedelta(seconds=1))
    end = until.isoformat()
    rows = db().execute(
        "SELECT * FROM study_sessions WHERE start<=? AND (end IS NULL OR end>?)",
        (end, start.isoformat()),
    )
    seconds = 0
    active = False
    for row in rows:
        active |= row["end"] is None
        finish = min(datetime.fromisoformat(row["end"] or end), until)
        seconds += (
            finish - max(start, datetime.fromisoformat(row["start"]))
        ).total_seconds()
    sensor = (
        db()
        .execute(
            "SELECT * FROM telemetry WHERE t<=? ORDER BY t DESC,id DESC LIMIT 1", (end,)
        )
        .fetchone()
    )
    temp = sensor["temp_c"] if sensor else 30
    record = saved(end)
    plan = record["plan"]
    base = plan["base_goal_ml"] if plan else 2000
    heat = max(0, temp - 26) * 100
    goal = planner.rounded(base + heat + 250 * seconds / 3600)
    events = sips(day)
    return dict(
        intake_ml=sum(r["amount_ml"] for r in events),
        goal_ml=goal,
        goal_breakdown=dict(
            base=base,
            heat=planner.rounded(heat),
            study=goal - base - planner.rounded(heat),
        ),
        has_plan=bool(plan),
        next_scheduled=upcoming(record, stamp),
        temp_c=temp,
        humidity=sensor["humidity"] if sensor else None,
        weight_ml=sensor["weight_ml"] if sensor else None,
        lifted=bool(sensor and sensor["lifted"]),
        studying=active,
        study_minutes=int(seconds // 60),
        sips=events,
    )


@app.get("/api/today")
def today():
    stamp = now()
    state = summary(stamp.date(), stamp)
    last = state["sips"][0]["t"] if state["sips"] else None
    anchor = (
        datetime.fromisoformat(last)
        if last
        else max(started, stamp.replace(hour=0, minute=0, second=0))
    )
    elapsed = max(0, int((stamp - anchor).total_seconds() // 60))
    return dict(
        state, last_sip_at=last, minutes_since_sip=elapsed, remind=elapsed >= INTERVAL
    )


@app.get("/api/status")
def status():
    state = today()
    return {k: state[k] for k in ("remind", "intake_ml", "goal_ml")}


@app.get("/api/history")
def history():
    days = request.args.get("days", type=int) if "days" in request.args else 35
    if days is None or not 1 <= int(days) <= 366:
        abort(400, "Expected 1–366 days")
    stamp = now()
    result = []
    for i in reversed(range(int(days))):
        day = stamp.date() - timedelta(days=i)
        state = summary(day, stamp)
        result.append(
            dict(date=str(day), intake_ml=state["intake_ml"], goal_ml=state["goal_ml"])
        )
    return result


lock = Lock()
cache = {}


@app.get("/api/coach")
def coach():
<<<<<<< HEAD
    with lock:
        context = profile()
        state = today()
        key = (context, state["last_sip_at"], state["studying"], state["goal_ml"])
        if cache.get("key") != key or time.monotonic() >= cache["expires"]:
            message = planner.coach(dict(context, today=state))
            cache.update(key=key, message=message, expires=time.monotonic() + 60)
        return {"message": cache["message"]}
=======
    # Simultaneous dashboard refreshes share a single OpenAI request.
    with coach_lock:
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
>>>>>>> 04b3a04 (backend: AI coach)


if __name__ == "__main__":
    host = os.getenv("HOST", "127.0.0.1")
    port = int(os.getenv("PORT", "5000"))
    try:
        address = (
            socket.gethostbyname(socket.gethostname()) if host == "0.0.0.0" else host
        )
    except OSError:
        address = host
    print(f"Thirsty Coaster http://{address}:{port}", flush=True)
    app.run(host=host, port=port)
