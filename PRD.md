# Thirsty Coaster — Product Requirements (PRD)

Codex Community Hackathon, Singapore, 22 Dec 2026. Team of 3. Build time: about 6 hours.

## 1. Problem
Singapore is hot and humid all year. Students who are deep in assignments or revision forget to drink water, and fixed "drink 2 litres a day" advice ignores heat and effort. There is no easy way to see how much you actually drank, or to be reminded at the right moment.

## 2. Solution
Thirsty Coaster is a smart hydration coaster with a live web dashboard.
- The coaster measures how much water leaves your cup and logs each sip automatically.
- Your daily goal adapts to room temperature and how long you have been studying.
- When you forget to drink, the coaster lights up and beeps, and the dashboard shows a reminder.
- The dashboard shows today's progress, a calendar of past days, weekly stats and a short AI coaching tip.
- **AI lifestyle plan:** the user describes their lifestyle once (body weight, activity, exercise, caffeine, sleep and study habits). AI curates a personal hydration regime: their own base daily goal, a drinking schedule across the day, and tailored tips. The live goal and reminders then build on that personal plan.

## 3. Target user
A university student studying at a desk for long stretches in a warm room (dorm, home, library corner).

## 4. User stories
1. As a student, I want my sips logged without typing anything, so tracking takes no effort.
2. As a student, I want my goal to go up when it is hot or I have studied for hours, so it reflects what my body needs.
3. As a student, I want a reminder when I have not drunk for a while, so I do not get dehydrated without noticing.
4. As a student, I want to see past days and weekly averages, so I can spot bad habits.
5. As a student, I want a short, specific tip, so I know what to do right now.
6. As a student, I want to describe my lifestyle once and get a hydration plan made for me, so the goal and schedule fit my day instead of a generic "2 litres".

## 5. Features and priority

### Must have (working by the 12:45 checkpoint or soon after)
- **M1 Sip detection:** button toggles "cup lifted / cup down"; on put-down, weight drop is logged as a sip, weight rise is a refill (not counted).
- **M2 Live sync:** ESP32 sends sips and telemetry to the backend over WiFi.
- **M3 Today view:** progress ring (intake vs goal), room temperature, adjusted goal, last sip time, list of today's sips. Updates within 2 seconds of a sip.
- **M4 Adaptive goal:** `goal_ml = base_goal_ml + 100 × max(0, temp_c − 26) + 250 × study_hours`, rounded to 50 ml. `base_goal_ml` comes from the AI lifestyle plan (S6), or 2000 if no plan exists yet.
- **M5 Reminders:** after `REMIND_AFTER_MIN` minutes with no sip (1 for the demo), LED + buzzer on the coaster and a banner on the dashboard.

### Should have (by 15:30 feature freeze)
- **S1 Calendar heatmap** of the last 5 weeks, coloured by % of goal; click a day to see its sips.
- **S2 Weekly stats:** 7-day average, streak of days on goal, best day, worst day.
- **S3 Study timer:** Start / Stop Study buttons on the dashboard.
- **S4 AI coach card:** one tip under 30 words from the OpenAI API, with a rule-based fallback.
- **S5 OLED on the coaster** shows intake / goal with a progress bar.
- **S6 AI lifestyle plan:** a "Your lifestyle" form (weight, activity level, daily exercise, caffeine, wake and sleep times, typical study hours, free-text notes). AI returns a personal plan: `base_goal_ml`, a schedule of drink times with amounts, 3 tailored tips and a one-line rationale. The plan sets the base goal (M4), shows as a "Your plan" card with a timeline, highlights the next scheduled drink, and feeds the AI coach (S4). Rule-based fallback if the AI call fails. Build this after M1–M5 work.

### Nice to have (only if everything above works)
- **N1** Temperature vs intake chart.
- **N2** Festive snowfall animation when the goal is reached.

### Out of scope today
User accounts, multiple users, mobile app, push notifications, cloud deployment, real load cell.

## 6. Success criteria for the demo
- A real press → turn → press on the coaster shows a new sip on the dashboard within 2 seconds.
- A refill is not counted as drinking.
- The reminder fires on the coaster and the dashboard during the demo.
- The calendar, stats and AI tip are visible and look polished.
- Filling in the lifestyle form produces a personal plan in under 10 seconds, and the goal on the dashboard and coaster changes to match.
- The demo still works if the AI call fails (fallback tip) or WiFi drops briefly (coaster keeps working, dashboard shows "reconnecting").

## 7. Honest disclosures for the pitch
- A potentiometer simulates the load cell. A real version uses an HX711 load-cell module.
- Past days in the calendar are seeded sample data; today is live.
- The AI plan is general wellness guidance, not medical advice. The base goal is kept within 1,500–4,000 ml, and if the user mentions a medical condition the plan tells them to check with a doctor.

## 8. Team and ownership
| Area | Owner | Folder |
|---|---|---|
| Coaster firmware, wiring, operating the coaster in the demo | Teammate B | `firmware/` |
| Repo and docs, API, database, simulator, AI coach and lifestyle plan, pitch | Ashray | `backend/` |
| Dashboard UI, pitch deck | Teammate C | `frontend/` |
