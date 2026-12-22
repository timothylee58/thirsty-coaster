"""Run python seed.py to refresh the previous 30 days of demo history."""
import random
from datetime import datetime, time, timedelta

from app import app, daily, db, now, profile


def portions(rng, total, count):
    # Leave enough water for each remaining sip to be between 100 and 300 ml.
    for left in range(count - 1, -1, -1):
        low = max(100, total - left * 300)
        high = min(300, total - left * 100)
        average = total // (left + 1)
        amount = max(low, min(high, average + rng.randrange(-70, 71, 5)))
        yield amount
        total -= amount


def seed():
    current = now()
    today = current.date()
    first = today - timedelta(days=30)
    rng = random.Random(42)
    above = below = equal = skipped = total_sips = total_ml = 0
    with app.app_context(), db() as conn:
        # Telemetry has no seeded flag. Reserve negative IDs for demo readings
        # and only remove them when a seeded sip matches the timestamp.
        conn.execute("""DELETE FROM telemetry WHERE id < 0 AND t IN
                        (SELECT t FROM sips WHERE seeded = 1 AND t < ?)""", (today.isoformat(),))
        conn.execute("DELETE FROM sips WHERE seeded = 1 AND t < ?", (today.isoformat(),))
        plan = profile()["plan"]
        base = plan["base_goal_ml"] if plan else 2000
        reading_id = conn.execute("SELECT min(0, coalesce(min(id), 0)) FROM telemetry").fetchone()[0]

        for offset in range(30):
            day = first + timedelta(days=offset)
            # Avoid adding fictional intake or changing goals on real days.
            bounds = (day.isoformat(), (day + timedelta(days=1)).isoformat())
            if conn.execute("""SELECT 1 FROM sips WHERE t >= ? AND t < ?
                               UNION ALL SELECT 1 FROM telemetry WHERE t >= ? AND t < ?
                               LIMIT 1""", bounds + bounds).fetchone():
                skipped += 1
                continue

            # Mix lighter days with days when the user drinks more regularly.
            active = (offset == 0 or rng.random() < 0.45) and offset != 1
            count = 12 if active else rng.randint(6, 11)
            morning = datetime.combine(day, time(8))
            room = rng.uniform(27, 33)
            stamps = []
            for i in range(count):
                # One randomly timed drink per interval between 08:00 and 23:00.
                minute = int((i + rng.uniform(0.1, 0.9)) * 900 / count)
                stamp = (morning + timedelta(minutes=minute)).isoformat()
                stamps.append(stamp)
                temp = round(max(27, min(33, room + rng.uniform(-0.8, 0.8))), 1)
                reading_id -= 1
                conn.execute("""INSERT INTO telemetry(id, t, weight_ml, temp_c, humidity, lifted)
                                VALUES (?, ?, ?, ?, ?, 0)""",
                             (reading_id, stamp, rng.randint(50, 200), temp, rng.randint(60, 85)))

            # Use the dashboard's actual goal, including temperature and study time.
            goal = daily(day, current, base)["goal_ml"]
            target = goal + rng.randrange(50, 401, 25) if active else goal - rng.randrange(100, 701, 25)
            total = max(count * 100, min(count * 300, target))
            conn.executemany("INSERT INTO sips(t, amount_ml, seeded) VALUES (?, ?, 1)",
                             ((t, ml) for t, ml in zip(stamps, portions(rng, total, count))))
            total_sips += count
            total_ml += total
            above += total > goal
            below += total < goal
            equal += total == goal

    print(f"{first} through {today - timedelta(days=1)}: seeded {30 - skipped} days, "
          f"{total_sips} sips ({total_ml:,} ml) and {total_sips} matching readings.")
    print(f"Above goal: {above} | Below: {below} | On goal: {equal} | Skipped real days: {skipped}")


if __name__ == "__main__":
    seed()
