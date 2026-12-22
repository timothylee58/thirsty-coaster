# Thirsty Coaster — Design Guide

Read this before building or changing any screen. The dashboard is shown on a projector to judges, so it must be readable from 3 metres and must not look like a generic AI template.

## 1. Feel
Calm, cool and clean, like cold water on a hot day. Confident, not cute. One small festive touch (snowfall when the goal is reached), nothing more.

## 2. Colours
| Role | Hex | Use |
|---|---|---|
| Background | `#0B1D33` | Page background (deep navy) |
| Surface | `#12294A` | Cards |
| Surface raised | `#1A3560` | Hover, selected day |
| Primary | `#3FD0E0` | Progress ring, key numbers, buttons |
| Primary soft | `#9BE7EF` | Secondary accents, chart fills |
| Text | `#EAF6FA` | Main text |
| Text muted | `#8FA9C2` | Labels, captions |
| Warning | `#FFB454` | Reminder banner |
| Success | `#5BE3A1` | Goal met, streaks |

Heatmap scale (0% → 100%+ of goal): `#16304F` → `#1F5A7A` → `#2A8CA8` → `#3FD0E0`.

Use only these colours. No purple gradients.

## 3. Typography
- **Headings and big numbers:** "Space Grotesk" (Google Fonts), weight 600–700.
- **Body and labels:** "Inter" (Google Fonts), weight 400–500.
- Sizes: hero number 64–80 px, card titles 20 px, body 16 px, captions 13 px.
- Numbers use tabular figures (`font-variant-numeric: tabular-nums`) so they do not jump when they change.

## 4. Layout (desktop, 1440 × 900 projector)
```
┌──────────────────────────────────────────────────────────┐
│ Thirsty Coaster                          31.2°C · 72%  ● live   │
├──────────────────────────────────────────────────────────┤
│ [Reminder banner — only when remind = true]              │
├───────────────────────────┬──────────────────────────────┤
│                           │  Why today's goal is 2,650   │
│      PROGRESS RING        │  2,000 base + 500 heat       │
│       900 / 2,650 ml      │  + 150 study                 │
│      Last sip 4 min ago   ├──────────────────────────────┤
│                           │  AI Hydration Coach          │
│  [Start Study] 1h 35m     │  "It's 31°C and ..."         │
├───────────────────────────┴──────────────────────────────┤
│ Your plan (AI)   base 2,400 ml · "Gym 4×/week + 2 coffees"│
│ 08:00 ●──── 10:30 ●──── 13:00 ◉ next ──── 15:30 ○ ──── … │
│ 3 tips · [Edit lifestyle]                                 │
├──────────────────────────────────────────────────────────┤
│ Today's sips (newest first)                               │
├──────────────────────────────────────────────────────────┤
│ Weekly stats: Avg 2.1L · Streak 3 days · Best · Worst     │
├──────────────────────────────────────────────────────────┤
│ Calendar heatmap (5 weeks)          │ Selected day panel │
└──────────────────────────────────────────────────────────┘
```
On narrow screens, stack everything in one column in the same order.

## 5. Components
- **Cards:** surface colour, 16 px corner radius, 24 px padding, subtle 1 px border `rgba(255,255,255,0.06)`. No heavy drop shadows.
- **Progress ring:** 280 px wide, 18 px stroke, primary colour on a dark track; animates smoothly (600 ms ease-out) when intake changes. Turns success green when the goal is met.
- **Sip list item:** time on the left, amount on the right, small water-drop icon. New sips slide in from the top with a short glow.
- **Reminder banner:** warning colour, full width, pulsing water-drop icon, text "You haven't had water in X min". Disappears after the next sip.
- **Buttons:** pill shape, primary fill with navy text; secondary = outline.
- **Lifestyle form ("Tell us about your day"):** opens as a centred modal on first visit (if no profile exists) and from the "Edit lifestyle" button. One short screen, friendly labels, sensible defaults:
  - Body weight (kg) — number
  - Activity level — 3 pill choices: Mostly sitting / Some walking / Very active
  - Exercise per day (min) — slider 0–120
  - Caffeine (cups per day) — stepper 0–6
  - Wake time and sleep time — time pickers
  - Typical study hours per day — slider 0–12
  - Anything else? — optional text box ("I play badminton on Tuesdays", "I get headaches in the afternoon")
  - Primary button "Build my plan". While waiting, show a calm loading state ("Designing your plan…" with a filling water-drop), never a blank screen.
  - Small muted line under the button: "General wellness guidance, not medical advice."
- **Your plan card:** headline base goal (big number) plus the one-line rationale; a horizontal timeline of scheduled drinks from wake to sleep — filled dot = done, ringed dot = next (primary colour, gentle pulse), hollow dot = later; under it, 3 tips as short bullet rows with small icons; "Edit lifestyle" as a secondary button. In the goal-breakdown card, label the base line "Your plan base".
- **Live indicator:** small dot in the header: green = connected, amber "reconnecting" pill when the backend is unreachable.
- **Heatmap cells:** rounded squares, 7 columns (Mon–Sun), tooltip with date and ml / goal. Selected day gets a primary outline.

## 6. Motion
Subtle and fast (200–600 ms). Only animate: ring progress, new sips, banner appearing, the plan card revealing its timeline dot by dot when a new plan arrives, snowfall when the goal is reached (plays once, 4 seconds).

## 7. Coaster OLED (128 × 64)
- Line 1: water-drop icon + `900/2650` (large)
- Line 2: progress bar across the full width
- Line 3: `31.2C` on the left, WiFi icon or `offline` on the right
- While the cup is lifted: big centred "Drinking..."
- After a sip: "+120 ml" for 2 seconds; after a refill: "Refill"

## 8. Coaster LED
- Soft green: on track
- Blue: cup lifted
- Pulsing red + 2 beeps every 10 s: reminder

## 9. Copy tone
Short, friendly, specific. "Have a glass now — it's 31°C." Not "Please remember to stay hydrated!"

## Dashboard implementation

The earlier direction study included Deep Ocean. This pass uses its quiet contrast and a circular dial the shape of the coaster. The same droplet marks a logged sip. Space Grotesk puts broad numerals at presentation size and Inter keeps the denser time and volume rows legible. The display has one dominant number, with a medium-density log and calendar further down the page. The supplied palette, dimensions and section order take precedence over general landing-page recipes.

### Cup display
Night Laboratory informs measurement hierarchy only. Keep the palette, typography and panel dimensions above. The ring stays dominant.
```
[ intake ring ] [ glass  In your cup       ml ]
[             ] [ goal breakdown             ]
[ study       ] [ coach                      ]
```
A horizontal waterline moves over 500 ms. Dim the glass during a lift and gently pulse the label. Reduced motion skips both animations.
