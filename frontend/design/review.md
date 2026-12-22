# Dashboard review

## Direction

The supplied [visual guide](DESIGN.md) sets the page order, palette, two typefaces, 280 px ring, 18 px stroke, 16 px corners and 24 px desktop padding. I used the circular shape of the physical coaster to frame one measurement. The daily number answers the first question from across a room. The adjacent rows explain why the goal changed. The calendar is for closer inspection.

The primary reference was [Waterllama](https://apps.apple.com/us/iphone/story/id1554641308) for immediate feedback when a drink is logged. The app uses a dial and a time-stamped entry in place of the reference's characters. The secondary reference was [Gentler Streak](https://developer.apple.com/design/awards/2024/) for comparing activity to one's own history. The score system and fitness illustrations were left out. [Research notes](research-notes.md) cover the sources and AI recommendations.

The main action in the demo is **Simulate sip**. In live mode the coaster supplies that event. The ring, units, last sip, temperature, study timer and goal breakdown remain readable without the wave drawing. The plan connects changing intake to a concrete schedule. The source of the demo numbers is visible in the header. The local sample profile does not call a model.

## Verification

- The five fixture tests passed. The six sips sum to 900 ml and the plan, heat and study contributions sum to 2,600 ml. The thirty consecutive sample dates end on the sample day.
- An in-app browser check covered 320, 375, 390, 430, 768, 820, 960, 1024, 1280 and 1440 px. After fixing a narrow time input and overlapping calendar cells, all seven weekday columns have 8 px gaps. There is no page-width overflow at the tested sizes. Below 401 px, targets are 44 px tall and use the available column width.
- At 1440 × 900 the progress, goal, coach, schedule and tips fit together. The intake readout is 80 px. Actual projection at three metres remains untested.
- Simulating a sip changed 900 to 1,020 ml. Repeated simulated sips turned the ring green and triggered snowfall once. A further sip did not restart it. Reduced motion suppresses animations.
- The profile dialog opened from **Edit lifestyle**. It supports keyboard dismissal, and submission showed the busy state before reloading the fixture. The activity pills, numeric fields, sliders, time pickers and notes are browser-native controls.
- A temporary local API fixture served the same JavaScript with mock mode disabled. It returned no plan to exercise automatic onboarding. It received all eight profile fields, both study actions and requests for separate calendar dates. A deliberately delayed response did not replace a newer selection.
- Two failed polls left 900 ml on screen with the reconnecting indicator. Recovery after a new sip restored live status, showed 1,020 ml and removed the 67-minute reminder. This test used synthetic replies. No physical coaster, production API or OpenAI credentials were used.

## Design checks

Anti-slop lint scored 95/100, with zero banned hits and one warning about pill shapes. The visual guide explicitly asks for pill buttons and pill choices. Copy lint found zero failures and zero warnings. The general design skill's cyan restriction also yields to the supplied navy and aqua palette.

My visual review scored 43/50. Direction 9, hierarchy 9, restraint 8, realness 8 and craft 9. The schedule and the measured response give the dashboard its identity. The demo data and lack of a physical projector check limit what this review establishes.

## Design Taste results

`GATE: OPEN 31 (rounds used up)`

The performance check passed with zero failures or warnings. The site checker reported 31 open findings and 26 warnings. No waivers were applied. The checks use a marketing site as their model. Here is how I assessed each group against the requested operating dashboard.

| Checks | Count | Reason retained |
| --- | ---: | --- |
| hero-fill, hero-screen, section-height, one-section, one-heading | 5 | Multiple dashboard panels must be simultaneously visible. |
| flush | 2 | The study action and goal occupy parallel columns. The decorative water line extends to the coach panel edge. |
| sample-label | 1 | Students and judges need to know when fixtures are displayed. |
| overlap-text | 1 | The SVG bounding box surrounds the percentage. The actual stroke stays outside the text. |
| no-visual | 2 | The sip list and goal include readable numeric rows and icons. |
| cta | 2 | The intake panel has a study control, and each available date is selectable. Neither section needs a sales action. |
| copy-headline | 1 | The header uses the requested product name. |
| heading-scale | 2 | The total and goal figures intentionally outrank the headings for projection. |
| moment-none | 1 | Feedback occurs when a sip arrives or a goal is reached. The page does not use a scroll-driven scene. |
| container-edges | 7 | The top bar, dashboard, skip link, date heading, base label, goal and coach panels use outer and inset alignments specified by the dashboard. |
| row-lines | 2 | Three tips and four weekly values use independent tracks within their panels. |
| split-pair | 1 | The calendar and its details split the available panel equally. The upper row uses different column widths. |
| row-gap | 1 | The last fixture date is Tuesday. Leaving Wednesday through Sunday blank preserves weekday alignment. |
| off-grid | 1 | The temperature follows its icon. |
| edge-left | 2 | The goal and coach occupy the right column, as shown in section 4. |

The UI is a local software dashboard for students. The primary interactive check is taking a sip during study. The supplied navy and aqua system, Space Grotesk numerals and Inter labels support that use. The voice is short, concrete and time-specific. No marketing photos, customer quotes, external submission or public domain are needed.

### In your cup
The label and measured amount read together even without the glass. The ring remains the main total. The waterline is the only new chart and the lift has a text alternative. Existing pill controls follow DESIGN.md and account for the single lint warning (95/100, no bans). Chromium screenshots at 320, 768 and 1280 show no clipping or horizontal overflow. Verified 380 ml live, 320 ml, lifted, empty, full and absent readings in isolated browser tests. Reduced motion switches the 500 ms transition off. Direction 9, hierarchy 9, restraint 9, realness 10, craft 9. Total 46/50.
