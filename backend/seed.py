"""Run python seed.py to refresh sample data for the previous 30 days."""
import random
from datetime import datetime, time, timedelta

from app import app, db, now


def seed():
    today = now().date()
    rng = random.Random(42)
    with app.app_context(), db() as conn:
        conn.execute("DELETE FROM sips WHERE seeded = 1")
        for days in range(1, 31):
            day = today - timedelta(days=days)
            # Leave days with real measurements alone.
            if conn.execute("SELECT 1 FROM sips WHERE date(t) = ?", (day.isoformat(),)).fetchone():
                continue
            for hour in range(8, 8 + rng.randint(6, 13)):
                stamp = datetime.combine(day, time(hour, rng.randrange(60)))
                conn.execute("INSERT INTO sips(t, amount_ml, seeded) VALUES (?, ?, 1)",
                             (stamp.isoformat(), rng.randrange(150, 351, 25)))


if __name__ == "__main__":
    seed()
