# Thirsty Coaster

Run these commands from the repository root with Python 3.10 or newer.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python backend/seed.py
PORT=5055 .venv/bin/python backend/app.py
```

Open [the dashboard](http://127.0.0.1:5055/). The optional seed fills empty dates in the previous 30 days with simulated records. Today's readings come from the API. The database lives in backend/thirsty_coaster.db. The single-user demo has no authentication. Keep it on loopback. The default port is 5000 when PORT is unset.

In a second terminal, run the simulated ESP32.

```sh
PORT=5055 .venv/bin/python backend/simulate_esp32.py --once 120
```

Omit `--once 120` for interactive lift and return. Enter a lower volume to simulate a sip or a higher volume to refill. Changes of 10 ml or less are ignored. Use `--auto 15` for repeated movements. Simulated sips persist like sensor readings. Wait a minute without a sip for the reminder.

## Configuration

Copy backend/.env.example to backend/.env to change server settings. The simulator reads PORT from the shell or accepts --url. All dates use Singapore local time. The goal and scheduled volumes are general demo estimates.

The default planner and coach run locally. Optional remote generation requires ENABLE_OPENAI=1 and OPENAI_API_KEY in the server environment, then a restart. That sends the profile including notes, plan and current readings to OpenAI. Leave it off for local-only use. The server checks structured responses and falls back to local rules on errors. Coach suggestions are cached for up to 60 seconds.

## Tests

```sh
.venv/bin/python -m unittest discover -s backend
node --test frontend/tests/fixtures.test.mjs
```
