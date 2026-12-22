"""Insert sample data only on empty dates before today."""

import random
from datetime import timedelta
from app import app, db, now


def seed():
    midnight = now().replace(hour=0, minute=0, second=0)
    with db() as con:
        con.execute("BEGIN IMMEDIATE")
        for i in range(1, 31):
            day = midnight - timedelta(days=i)
            if con.execute(
                "SELECT 1 FROM sips WHERE t>=? AND t<? LIMIT 1",
                (day.isoformat(), (day + timedelta(days=1)).isoformat()),
            ).fetchone():
                continue
            rng = random.Random(str(day))
            for j in range(rng.randint(11, 18)):
                stamp = day + timedelta(minutes=450 + 48 * j + rng.randrange(30))
                con.execute(
                    "INSERT INTO sips(t,amount_ml,seeded) VALUES(?,?,1)",
                    (stamp.isoformat(), rng.randrange(100, 231, 10)),
                )


if __name__ == "__main__":
    with app.app_context():
        seed()
