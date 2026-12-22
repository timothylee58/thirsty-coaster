# Thirsty Coaster — Technical Requirements

## 1. System overview
```
ESP32 coaster ──HTTP (WiFi)──▶ Flask + SQLite backend ──▶ OpenAI API (coach tip)
                                   │
                                   └── serves the dashboard (static HTML/CSS/JS)
                                            ▲
                         Browser on any laptop on the hotspot
```
All devices (ESP32 + 3 laptops) join **Ashray's phone hotspot, 2.4 GHz** ("Maximise Compatibility" on iPhone). Do not rely on venue WiFi; it often blocks device-to-device traffic.

## 2. Repository
```
thirsty-coaster/
  AGENTS.md              project context for Codex (points to the 3 docs below)
  CLAUDE.md              contains "@AGENTS.md" so Claude Code reads the same context
  PRD.md                 what we are building and why
  DESIGN.md              how it should look
  TECH-REQUIREMENTS.md   this file
  firmware/              Teammate B only
  backend/               Ashray only
  frontend/              Teammate C only
  .gitignore             .env, .venv/, __pycache__/, *.db
```
Rules: edit only your own folder; commit after each working step; `git pull --rebase` before `git push`.

## 3. Firmware (ESP32)
- Board: ESP32 Dev Module, Arduino IDE 2, "esp32 by Espressif Systems" core.
- Libraries: Adafruit SSD1306, Adafruit GFX, DHT sensor library (Adafruit) + Adafruit Unified Sensor, ArduinoJson. HTTP via the built-in `HTTPClient`.
- Pin map:

| Part | Pin | Notes |
|---|---|---|
| Potentiometer (wiper) | GPIO34 | ADC1 pin (ADC2 does not work while WiFi is on). Map 0–4095 → 0–500 ml |
| Button | GPIO27 | `INPUT_PULLUP`, other leg to GND, 200 ms debounce |
| DHT11 data | GPIO4 | Read at most every 2 s |
| OLED SDA / SCL | GPIO21 / GPIO22 | SSD1306, I2C address 0x3C |
| RGB LED R / G / B | GPIO25 / 26 / 32 | 220 Ω each; check common cathode vs anode |
| Active buzzer | GPIO33 | |

- Sip logic: press 1 = lifted (store `weight_before`); press 2 = down, wait 1 s, compare. Drop > 10 ml → sip; rise > 10 ml → refill (not sent as a sip); otherwise ignore. Lifted > 2 min → auto-reset.
- Networking: POST `/api/telemetry` and GET `/api/status` every 5 s; POST `/api/sip` on each sip. Timeouts ≤ 2 s. Never block the sip logic on the network; if offline, keep working and retry.
- Constants at the top of the sketch: `WIFI_SSID`, `WIFI_PASS`, `BACKEND_URL` (e.g. `http://172.20.10.3:5000`).

## 4. Backend
- Python 3.10+, Flask, flask-cors, python-dotenv, openai, requests. SQLite file `backend/thirsty_coaster.db`.
- Run with `python app.py` on host `0.0.0.0`, port `5000`; print the laptop's local IP at startup.
- Serves `../frontend/index.html` at `/` and other files from `../frontend/` as static.
- `.env` (never committed):
```
OPENAI_API_KEY=sk-...
OPENAI_MODEL=<cheap current mini model from platform.openai.com>
REMIND_AFTER_MIN=1
```
- Tables:
  - `sips(id, t TEXT ISO8601, amount_ml INTEGER, seeded INTEGER DEFAULT 0)`
  - `telemetry(id, t, weight_ml, temp_c, humidity, lifted)`
  - `study_sessions(id, start, end NULL)`
  - `profile(id, created_at, profile_json TEXT, plan_json TEXT)` — only the latest row is used
- Goal: `base_goal_ml + 100 × max(0, temp_c − 26) + 250 × study_hours`, rounded to 50. `base_goal_ml` comes from the latest plan, or 2000 if none. If no telemetry yet, assume 30 °C.
- `remind = minutes_since_sip >= REMIND_AFTER_MIN`.
- AI coach: cache 60 s; one tip under 30 words; rule-based fallback if the API fails or no key. Include the lifestyle profile and plan in the coach prompt so tips are personal.
- **AI lifestyle plan** (`POST /api/profile`):
  - Send the profile to the OpenAI API and ask for **JSON only** matching the plan schema in section 5 (use the API's JSON / structured output mode).
  - Prompt guidance: Singapore climate; spread drinks between wake and sleep time; extra around exercise; account for caffeine; avoid large amounts in the hour before sleep; 6–10 schedule items of 150–400 ml; 3 short tips; a one-line rationale; friendly tone; general wellness, not medical advice.
  - Validate the response: clamp `base_goal_ml` to 1500–4000 and round to 50; schedule times must be HH:MM between wake and sleep; schedule amounts should add up to roughly `base_goal_ml`. If the notes mention a medical condition, one tip must say to check with a doctor.
  - **Fallback** (API error, invalid JSON, or no key): `base_goal_ml = 35 × weight_kg + 10 × exercise_min_per_day + 100 × caffeine_cups`, clamped and rounded; evenly spaced schedule; 3 generic tips; `"source": "fallback"`.
  - Store both profile and plan in the `profile` table. Timeout 15 s.
- Extra scripts: `seed.py` (30 days of history, safe to rerun), `simulate_esp32.py` (fake coaster for testing without hardware).

## 5. API contract (do not change without telling the team)
Base: `http://<BACKEND_IP>:5000`. The dashboard uses relative URLs.

| Method | Path | Body / query | Response |
|---|---|---|---|
| POST | `/api/sip` | `{"amount_ml": 120}` | `{"ok": true}` |
| POST | `/api/telemetry` | `{"weight_ml": 350, "temp_c": 30.5, "humidity": 72, "lifted": false}` | `{"ok": true}` |
| GET | `/api/status` | – | `{"remind": bool, "intake_ml": int, "goal_ml": int}` |
| GET | `/api/today` | – | see below |
| GET | `/api/history` | `?days=35` | `[{"date": "2026-12-01", "intake_ml": 2100, "goal_ml": 2400}]` |
| GET | `/api/sips` | `?date=YYYY-MM-DD` | `[{"t": "...", "amount_ml": 150}]` |
| POST | `/api/study/start` | – | `{"ok": true}` |
| POST | `/api/study/stop` | – | `{"ok": true}` |
| GET | `/api/coach` | – | `{"message": "..."}` |
| POST | `/api/profile` | lifestyle profile (below) | the generated plan (below) |
| GET | `/api/profile` | – | `{"profile": {...} or null, "plan": {...} or null}` |

Lifestyle profile (body of `POST /api/profile`):
```json
{
  "weight_kg": 65,
  "activity_level": "sitting",          // "sitting" | "walking" | "active"
  "exercise_min_per_day": 45,
  "caffeine_cups": 2,
  "wake_time": "07:30", "sleep_time": "00:30",
  "study_hours_per_day": 6,
  "notes": "Gym 4x a week after class, play badminton on Tuesdays"
}
```

Plan (response of `POST /api/profile`, also inside `GET /api/profile`):
```json
{
  "base_goal_ml": 2400,
  "rationale": "Gym 4×/week and 2 coffees a day push you above the usual 2 L.",
  "schedule": [
    {"time": "07:45", "amount_ml": 300, "note": "Wake-up glass"},
    {"time": "10:30", "amount_ml": 250, "note": "Mid-morning study break"}
  ],
  "tips": ["...", "...", "..."],
  "source": "ai"                         // "ai" | "fallback"
}
```

`/api/today` response:
```json
{
  "intake_ml": 900, "goal_ml": 2650,
  "goal_breakdown": {"base": 2000, "heat": 500, "study": 150},
  "has_plan": true,
  "next_scheduled": {"time": "13:00", "amount_ml": 250, "note": "After lunch"},
  "temp_c": 31.2, "humidity": 72,
  "weight_ml": 350, "lifted": false,
  "last_sip_at": "2026-12-22T13:05:00", "minutes_since_sip": 4,
  "remind": false,
  "studying": true, "study_minutes": 95,
  "sips": [{"t": "2026-12-22T13:05:00", "amount_ml": 120}]
}
```

## 6. Frontend
- Plain HTML + CSS + JS, no build step. Chart.js from a CDN. Google Fonts per DESIGN.md.
- Files: `frontend/index.html`, `styles.css`, `app.js`, `mock/*.json`.
- `const USE_MOCK = true` in `app.js` switches between mock files and the live API.
- Poll `/api/today` every 2 s; `/api/coach` every 60 s; `/api/history` on load.
- If the backend is unreachable, keep the last data on screen and show a "reconnecting" pill.
- Preview while building: `cd frontend && python -m http.server 8000` → `http://localhost:8000`.

## 7. Non-functional requirements
- Sip appears on the dashboard within 2 s.
- Demo never crashes because of the network or the AI API (fallbacks everywhere).
- AI plan returns in under 10 s (show a loading state while waiting) and always returns something usable thanks to the fallback.
- No secrets in git. No API keys in chat or screenshots.
- Code stays simple and commented so beginners can follow and fix it.

## 8. Troubleshooting
- **ESP32 will not connect:** hotspot must be 2.4 GHz; check SSID/password spelling; keep the phone close.
- **Laptop cannot open the backend:** same hotspot? Allow Python through the firewall (Windows: "private networks"; Mac: System Settings → Network → Firewall).
- **Pot reading stuck at 0 with WiFi on:** you are on an ADC2 pin; use GPIO34.
- **Dashboard shows old files:** the backend laptop must `git pull` to get the latest frontend.
