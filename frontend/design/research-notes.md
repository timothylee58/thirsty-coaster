# Research notes

Reviewed 2026-12-22. Search axes included hydration tracking apps, student study timers, playful feedback for a habit, and responsive logging with a physical accessory. I started with award selections and galleries, then looked at logging flows and descriptions of shipped motion. No reference images, code or interface text were imported.

| Source and date | Job and audience | Principle | Mechanism | Leave behind |
|---|---|---|---|---|
| [Apple Design Awards 2024, Gentler Streak](https://developer.apple.com/design/awards/2024/) · 2026-12-22 | Show activity to people building a routine | Personal progress can be encouraging | Relate current activity to its own history | Fitness illustrations, charts and coaching language |
| [App Store, Waterllama](https://apps.apple.com/us/iphone/story/id1554641308) · 2026-12-22 | Help a person track a drink | Let a physical object explain the action | A serving changes through interaction with a vessel | Animal characters, drink controls, challenges and composition |
| [Pomodrone, Alex Fi, One Page Love archive](https://onepagelove.com/pomodrone) · 2026-12-22 | Demonstrate a timer for a focused task | Let the timer breathe | Separate timing feedback with space | Its phone mockup and scroll presentation |
| [Mobbin, logging and tracking flows](https://mobbin.com/explore/mobile/flows/logging-tracking) · 2026-12-22 | Confirm a logged activity | The activity history itself can prove the save | The recent activity arrives in the timeline | Mobile form sequence and screen layouts |
| [Gulpo, 60fps catalogue](https://60fps.design/apps/gulpo) · 2026-12-22 | Represent a liquid in a tracking app | Physical cues can carry feedback | Public listing describes a floating badge and liquid motion. Only the catalogue description was available | Dark liquid, badge, and perpetual animation |
| [Waterllama product site](https://waterllama.com/) · 2026-12-22 | Make tracking visible away from the app | Let people glance at progress | Widgets and watch support | Its widget shapes, branding and tone |

## People and products

- [Vitalii Mogylevets and Polina Komisarova-Mogylevets](https://apps.apple.com/us/iphone/story/id1554641308) created Waterllama and tied beverage logging to a character.
- [Gentler Stories](https://developer.apple.com/design/awards/2024/) received an Apple Design Award for Gentler Streak, which tracks activity with a gentle tone.
- [Alex Fi](https://onepagelove.com/pomodrone) used whitespace to demonstrate a study timer in this archived gallery entry.
- [Ultrahuman](https://mobbin.com/explore/mobile/flows/logging-tracking) closes the loop between logging a run and seeing it in history.

## Choices

Waterllama is the primary reference for physical feedback. A cup can explain changing volume. Leave the character collection, gestures, compositions and styles behind. Gentler Streak is the secondary reference for presenting progress without judgment. Avoid adopting its chart design, fitness scores or phrasing.

Both trackers keep a user's own activity at the center. Logging examples also show how a timeline can confirm a change. The study use case needs the latest change and next reminder visible at a glance from a laptop. Missing measurements must be labeled. None of these sources validate a fluid target or the accuracy of a load cell.

## What AI should do in the demo

**Recommendation.** Use the coach to explain a moment in the student's routine. Keep measured volume and reminder timing independent of generated text. A coaster can miss drinks taken elsewhere. Show when data is simulated or unavailable, and distinguish scheduled times from measured sips. Treat the goal as a demo estimate. Test whether students understand why the base and current goal differ.

These findings are from public material reviewed on 22 December 2026. They describe other products and adjacent studies. We have no Thirsty Coaster pilot data or interviews. Frequency signals below describe the sources, not population rates.

| Rank and user goal | What breaks and where | Observations | Severity, frequency and confidence | Product move |
|---|---|---|---|---|
| 1. Interpret a personal goal safely | Onboarding and coaching can make an estimate sound like a prescription | [Singapore HealthHub](https://www.healthhub.sg/well-being-and-lifestyle/food-diet-and-nutrition/the-best-refreshment) counts fluids from drinks and food. [National Kidney Foundation](https://www.kidney.org/kidney-topics/hydrate) explains why some people have individual fluid limits. | High severity, incidence unknown, strong evidence for caution | Label guidance and expose the goal breakdown. Do not infer dehydration, prescribe catch-up drinking, or describe a fixed caffeine or study increment as medical evidence. |
| 2. Trust a reminder while studying | A recently logged drink can contradict a reminder | A [WaterMinder review and reply](https://apps.apple.com/il/app/water-tracker-by-waterminder/id653031147?platform=iphone&see-all=reviews) report this exact conflict. A [small single-group study](https://pubmed.ncbi.nlm.nih.gov/33252930/) examined contextual reminders in kidney stone patients. | High impact, one explicit complaint, moderate confidence in the risk. No demonstrated benefit for students | Show elapsed time from the last log. Keep reminders tied to sensor state. Do not let generated text decide whether a reminder is due. |
| 3. Know whether a sip counted | Delayed or duplicate measurements can mislead an otherwise accurate coach | Separate HidrateSpark threads report [missing sips](https://www.reddit.com/r/HidrateSparks/comments/1r0iol0/pro_2_app_not_logging_sips/) and [repeated entries](https://www.reddit.com/r/HidrateSpark/comments/1u4mlqu/repeated_logs/). | High impact, several anecdotes, moderate confidence in failure modes | Keep the last reading on screen, mark reconnects and animate only genuinely new entries. Test reconnect and retry separately. |

**This week** — demonstrate one measured change, a lost connection and an unavailable coach. Keep sample guidance explicit.
**This quarter** — pilot break-based prompts and adjustable quiet hours. Track false prompts after recent drinks, time to see a sip and whether students can explain goal changes.
**Needs research** — test comprehension with students in Singapore and review the numeric formula with a qualified professional before recommending it for everyday use. Neither study time nor caffeine was established as an exact millilitre adjustment by the sources above.

The review and discussion searches yielded workflow and reliability examples. Public developer and social search produced no useful evidence about this prototype's setup, help, billing or API friction. No private user data was examined.

### Cup display
Reuse the dashboard research above. Waterllama is primary for reading a serving from a vessel, Gulpo secondary for liquid motion. Keep the existing identity and omit character art, badges and continuous waves.
