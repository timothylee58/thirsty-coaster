"""Run python reset_today.py to clear today's Singapore activity."""
from datetime import timedelta

from app import app, db, now


def reset_today():
    midnight = now().replace(hour=0, minute=0, second=0, microsecond=0)
    bounds = (midnight.isoformat(), (midnight + timedelta(days=1)).isoformat())

    # Commit all changes together, or roll them all back if a query fails.
    with app.app_context(), db() as conn:
        sips = conn.execute(
            "DELETE FROM sips WHERE t >= ? AND t < ?", bounds
        ).rowcount
        readings = conn.execute(
            "DELETE FROM telemetry WHERE t >= ? AND t < ?", bounds
        ).rowcount
        sessions = conn.execute(
            "DELETE FROM study_sessions WHERE start >= ? AND start < ?", bounds
        ).rowcount

        # Preserve yesterday's part of any session that continued past midnight.
        trimmed = conn.execute(
            """UPDATE study_sessions SET end = ?
               WHERE start < ? AND (end IS NULL OR end > ?)""",
            (bounds[0], bounds[0], bounds[0]),
        ).rowcount

    print(f"{midnight.date()} Singapore: deleted {sips + readings + sessions} rows "
          f"({sips} sips, {readings} telemetry readings, {sessions} study sessions).")
    if trimmed:
        print(f"Ended {trimmed} overnight study sessions at midnight.")


if __name__ == "__main__":
    reset_today()
