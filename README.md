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

Replace `--once 120` with `--interactive` for interactive lift and return. Enter a lower volume to simulate a sip or a higher volume to refill. Changes of 10 ml or less are ignored. Use `--auto 15` for repeated movements or omit all flags for random drinks every 20–60 seconds. Simulated sips persist like sensor readings. Wait a minute without a sip for the reminder.

## Configuration

Copy backend/.env.example to backend/.env to change server settings. The simulator reads PORT from the shell or accepts --url. All dates use Singapore local time. The goal and scheduled volumes are general demo estimates.

OpenAI is the default provider for both the lifestyle plan and coach. To enable remote generation, set `OPENAI_API_KEY` in the server environment or an untracked `backend/.env` and restart Flask. The default model is `gpt-4.1-mini`. Override it with `OPENAI_MODEL`. With a key, plan generation sends the profile including notes to OpenAI. The coach also sends the plan and current readings.

For local-only use, set `ENABLE_OPENAI=0` or leave the key unset. Missing credentials, provider errors, timeouts and invalid responses use local rules. The SDK timeout is 30 seconds with no retries. The dashboard allows 40 seconds for either request. Coach suggestions are cached for up to 60 seconds.

## Tests

```sh
.venv/bin/python -m unittest discover -s backend
node --test frontend/tests/fixtures.test.mjs
```
