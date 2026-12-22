# Thirsty Coaster dashboard

For standalone mock mode, set USE_MOCK to true in app.js. Run `python3 -m http.server 8000 --bind 127.0.0.1` from this folder and open [the local dashboard](http://127.0.0.1:8000/). There is no build step. The fonts and icons are local. Chart.js loads locally, with simple bars and a time-stamped list if the script is unavailable.

## Demo

The sample day starts at 900 / 2600 ml. Use **Simulate sip** to add 120 ml to the ring and log. Leave the page open for one minute to see a reminder. Another sip clears it. Crossing the goal plays four seconds of snowfall once for the sample day. Reduced motion disables the animation.

**Start Study** and **Stop Study** control a local timer. The fixture includes an hour of study already. Each completed minute is included when recalculating the rounded goal. The date and times in the fixtures are in Singapore time.

**Edit lifestyle** opens a sample profile. **Build my plan** waits two seconds and reloads `mock/profile.json`. Mock answers are discarded and no model is called. Refreshing the page resets the demo. The calendar uses thirty dated totals from `mock/history.json`. The selected day's sample sips are derived from the sip fixture and sum to that date’s total.

## API mode

Set the first line of `app.js` to `const USE_MOCK = false;` and serve this directory from the same origin as the API. A plain static server on its own does not provide the live endpoints.

| Request | When |
| --- | --- |
| GET `/api/today` | On load and every two seconds |
| GET `/api/coach` | On connection, every minute and after saving a plan |
| GET `/api/history?days=35` | On connection and day change |
| GET `/api/sips?date=YYYY-MM-DD` | When selecting a day |
| POST `/api/study/start` or `/api/study/stop` | On the study button |
| GET `/api/profile` | On connection and after a change to the saved plan |
| POST `/api/profile` | On form submission |

The server owns the live target, reminder flag and coaching. The page retains the last successful readings during connection failures. API credentials belong on the server. Use sample details during a shared demo.

The weekly average, best and worst use intake for the most recent seven calendar dates, including the current partial day. A streak through yesterday remains active until today ends. Streak length is limited to the history returned. The calendar uses Monday through Sunday columns and up to 35 dates. On a narrow screen, the day panel appears below it.

The timeline fills as cumulative scheduled volumes are covered by intake. The ringed entry identifies the server’s next scheduled drink. Both plan sources use the same presentation.

## Checks and design notes

Run `node --test tests/fixtures.test.mjs` for the five data checks. Node is optional for the demo.

- [Visual guide](design/DESIGN.md)
- [AI coaching research and sources](design/research-notes.md)
- [Verification](design/review.md)

Inter and Space Grotesk are bundled with their OFL licences in `assets/`. The static icon sprite uses [Remix Icon](https://github.com/Remix-Design/RemixIcon) 4.9.0. The coaster mark is original.
