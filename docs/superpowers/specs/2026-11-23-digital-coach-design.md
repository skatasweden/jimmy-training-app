# The digital coach — design

**Date:** 2026-11-23 · **Status:** merged to `main` (PR #85, 2026-11-23) on Erik's go after he
was shown it locally; **live in production since 2026-11-23** (tag `45b02dd`, version `63c4dbd8…`,
staging first; sound and vibration still untested on a real phone) — decided by delegation (Erik: "review it
and surprise me"), so every choice below that is not marked **ERIK** is Claude's call and can be
overruled.

## 1. What Erik asked for

**ERIK, 2026-11-23** (translated):

- "The Idag page on the phone and the page you land on when you train are extremely bad UX. I like
  that you get an overview, but there is no page where you easily change reps, sets, weights — and
  the page ends up outside the screen."
- "Just because we made a design and a UX does not mean we keep it. Make a world-class front end:
  modern, a bit more Airbnb — nice, simple and clear."
- "If there are settings for intervals or time there should be a timer that tells you visually and
  shows what comes next, so you can train by it."
- "Very important: an AI is going to create the workouts and the intervals, and the system has to be
  built so well that these clocks and timers are always used — when you build with the AI API it
  always uses the system, so it comes out right on the training page and everybody always gets a
  really good digital coach."

## 2. Goals, non-goals, anti-goals

**Goals**

1. Changing reps, sets and kilos while training is the easiest thing on the page.
2. Every time in a workout runs on a clock that shows what comes next — without the athlete setting
   anything up.
3. Whatever writes a workout (an AI through `/api/v1`, the builder) gets the same clocks for
   everybody, because the clocks come from the structured fields and from nothing else.
4. Nothing ends up outside the screen, down to 320px.
5. The overview of the whole workout stays.

**Non-goals:** the other phone pages (Program, Favoriter, Historik, Konto) and the builders; EMOM
("every minute on the minute") as its own structure; logging set by set through `/api/v1`.

**Anti-goals:** a second place that decides the order of the sets or the rests (the page must not
re-derive them); refusing a workout because a clock is missing (an imperfect workout still trains).

## 3. Approaches

| | What | Trade-off |
|---|---|---|
| A | Restyle the two pages; derive the timers in the browser from the prescription | Fast, but the browser becomes a second definition of how a workout runs, and an AI writing through the API never learns what the athlete will see |
| B | **Chosen.** The server computes a *coach script* from the rows; the page plays it; the API returns it with warnings | One definition. A little more server code and one more field on two DTOs |
| C | A new "interval" object in the data model (rounds, work/rest blocks) | The cleanest for EMOM-style work, but a migration and a second way to say what sets + `time_s` + `rest_s` already say |

B, because Erik's last point is about the system, not the screen: the clocks must be a property of
what is written. C stays open for the day EMOM is asked for.

## 4. The design

### 4.1 The coach script (`server/coach/script.ts`)

`buildCoachScript(rows)` — pure. Every set in the order it is performed, each with `work_s` (the
set's `time_s`, else null) and `rest_after_s` (`set.rest_s ?? prescription.rest_s`; null = nothing
prescribed). Supersets run in rounds; inside a round a missing rest is 0 and the round's rest is the
last row's; the last set has no rest. Plus `totals` and `warnings` (`rest_missing`,
`timing_in_notes`, `timed_exercise_without_time`). It is in `WorkoutDto.coach` and
`SessionDto.coach` (of the snapshot) — computed on read, never stored.

### 4.2 The API teaches the writer (`/api/v1` 1.3.0, additive)

`coach` is in every workout answer. The prompt has a new rule — the app is a digital coach, every
clock comes from the numbers — with the interval patterns and "read `coach.warnings` after each
write; a workout is finished when it is `[]`". Warnings never refuse a write.

### 4.3 One set at a time

`PUT /api/sessions/:orgId/:sessionId/rows/:position/sets/:setNumber` (`{}` = as prescribed, any of
reps / weight_kg / time_s / distance_m / rpe / rir on top, `{skipped:true}`; a set beyond the plan
is an extra set) and `DELETE` (un-log). Same engine and RPC as the whole-row verdict. A set inside
the plan is `done` (reps inside a range, kilos against a % load and an unprescribed RPE are not
deviations), otherwise `adjusted`. A row's outcome is computed from its sets (`progress`). No
migration: `set_logs` already held one row per set.

### 4.4 The player (`/train/session/:id`)

Full screen. One card per exercise; the open one lists its sets, and the set in hand is an editor
with − / + on every value and one green "Klar". The set in hand follows the script, so a superset
alternates by itself; any set can be tapped instead. Ticking a set starts the script's rest in a
floating dock (count-down; count-up when nothing is prescribed — there is always a clock). A timed
set starts the full-screen clock — green for work, sand for rest, a ring, the bout, a segment per
bout, "Sedan" — which ticks the set off when it runs out; timed sets hand over to each other, so an
interval workout plays by itself. Beeps and a buzz at the turns, the screen stays on, and the clock
is kept as wall-clock end points so a locked phone or a reload is right. The last set opens the
finish sheet (time, sets, kilos lifted, RPE, note).

### 4.5 Idag

Same behaviour, new shape: the next workout is one big card with what it holds and a peek at its
exercises; one green pill; upcoming workouts as a sideways row of small cards.

### 4.6 The look — "soft cards"

White cards on the paper, 24px corners, one low shadow, full pills, sentence-case labels, big
Bricolage numbers. The palette and the typefaces stay. Rules in `app/DESIGN_SYSTEM.md`.

## 5. Claude's calls (overrule any of them)

- Timed sets chain automatically across exercises (warm-up → intervals → cool-down); a set in reps
  always waits for a tap.
- No rest prescribed → a clock that counts up, plus a warning to the writer.
- Warnings are advice, not a gate.
- The estimated length assumes 40 s for a set in reps and 60 s for an unprescribed rest.
- Sound is on by default; the switch is in the session's menu and on the full-screen clock.
- The session covers the app's menus; ✕ goes back to Idag and the session stays in progress.
- The old whole-row "Justera" form is gone (the per-set editor replaces it); skipping a whole
  exercise is still one tap while nothing in it is ticked.

## 6. Still open

1. Erik has not seen it on his own phone. Sound and vibration could only be checked in code — iOS
   Safari does not vibrate and needs the first tap before it beeps.
2. The other phone pages are still in the hairline style.
3. Set-by-set logging through `/api/v1`; EMOM as a structure; a spoken coach.
4. ~~The builder does not show `coach.warnings` yet.~~ Done 2026-12-18: the workout studio's
   outline shows the warnings in plain Swedish (each opens its row on the field it is about) and
   the totals (`studio/WorkoutOutline.tsx`, spec `2026-12-18-desktop-builder-studio-design.md`).
