# CrossFit workout formats — design

**Date:** 2026-12-23 · **Status:** live in production 2026-12-23 (PRs #131, #132, tag `5f9c7dd`).
Choices marked **ERIK** are his; every other choice is Claude's call and can be overruled.

## 1. What Erik asked for

- **ERIK, 2026-12-23** (translated): Jimmy wants CrossFit workouts in the app. "Write it down and
  fix the app so it can show the workouts correctly" — then recreate workouts in it. "Start the
  build work."
- Jimmy is an Olympic weightlifting coach, not a CrossFit expert: the app has to say what a format
  means, not assume it is known.

## 2. What the workouts need

A review of real CrossFit programming (roughly 900 gym days and one month of daily workouts) shows
the same few shapes over and over. The conditioning part is:

| Shape | How common | In the app today |
|---|---|---|
| **For time** — rounds, rep schemes (21-15-9), one long list; often a time cap | about half | Rows in rounds, but no running clock, no cap, no finishing time |
| **AMRAP** — as many rounds and reps as possible in X minutes, sometimes in several windows | about a quarter | Not expressible |
| **EMOM / every X minutes** — a new start every interval, what is left is rest; stations may alternate | about a sixth | Not expressible |
| Work / rest intervals, Tabata, sets for load, for quality | the rest | Works (timed sets, rest, supersets) |

Around the shapes: calories as a target, "as many as you can", two loads side by side
("60/42.5 kg"), a buy-in or a finisher done once, an intended effort ("80 %") and goal ("under
10 min"), and a scaled version on more than half of the days.

## 3. Goals, non-goals, anti-goals

**Goals**

1. A workout in any of the three shapes is stored as data, reads correctly everywhere a workout is
   shown, and runs on the right clock.
2. The person gets a score (a time, or rounds + reps) that is kept with the session.
3. What was done still lands as set logs on the shared exercises, so statistics keep working.
4. An AI writes the same thing through `/api/v1` and MCP, in one call.

**Non-goals (now):** leaderboards, comparing scores between people, partner workouts as their own
shape, a second set of rows per scaling level, storing the person's sex.

**Anti-goals:** a second definition of how a workout runs (the page keeps playing what the server
computed); changing what an existing workout means; guessing which of two loads somebody lifted.

## 4. Approaches

| | What | Trade-off |
|---|---|---|
| A | **Chosen.** `workouts.blocks` — a JSONB object keyed by the superset letter: `{ "A": { "format": "amrap", "duration_s": 720 } }` | One column. Rows, rounds and rep schemes stay exactly as they are; a workout without `blocks` is untouched. The letters have to be kept in step with the rows |
| B | The same object inside one row's `prescription` | No migration and it copies by itself, but the block's truth would sit on whichever row happens to be first, and break when rows are reordered |
| C | A `workout_blocks` table, rows pointing at it | The cleanest relationally, but every write path, the copy RPC and every read gets another table for what is a handful of settings |

A, because a CrossFit block *is* a superset with a clock around it. Rounds and rep schemes are
already said by the sets: 5 rounds = five sets on each row, 21-15-9 = three sets.

## 5. The design

### 5.1 The block (`server/workout/blocks.ts`)

| Field | Applies to | Meaning |
|---|---|---|
| `format` | all | `for_time` · `amrap` · `emom` |
| `time_cap_s` | for_time | Optional. The clock stops here |
| `duration_s` | amrap | Required. Length of one window |
| `windows` | amrap | Optional, default 1. Several windows with `rest_s` between |
| `every_s` | emom | Required. 60 = every minute, 120 = every other minute |
| `alternate` | emom | One row per interval (stations) instead of all rows in every interval |
| `rest_s` | all | for_time: between rounds · amrap: between windows · emom: after each round |
| `effort_percent`, `goal` | all | "80 %", "Under 10 min" — shown, never calculated on |
| `versions` | all | `[{ level: elite|rx|scaled|beginner, text }]` — what to change, in words |

A single row can be a block too ("2000 m row for time"). A block whose letter no row carries is
refused; a letter without a block is an ordinary superset, as today. Replacing the rows without
sending `blocks` keeps the blocks whose letter is still there.

### 5.2 The prescription, additions only

- `calories` — a fifth target beside reps, reps_range, time_s and distance_m.
- `max: reps | calories | distance_m` — "as many as you can": alone (to the end of the clock),
  with `time_s` ("2 min bike for calories"), or `reps` + `max: reps` ("5+").
- `women: { kg?, calories?, distance_m?, reps?, time_s? }` — the second number of a pair. Only for
  a value the set itself has. Shown as "60/42,5 kg".
- `once: start | end` on the prescription — a buy-in, or a finisher after the last round.

### 5.3 The coach script

`buildCoachScript` stays the ONE definition. `steps` keep their shape. New beside them: `blocks`,
one per block in performing order, each with its settings and its `phases` — what the clock plays:

- **for_time:** one open phase per round (the person says when it is done), a counted rest between
  rounds when there is one; the total counts up, to the cap.
- **amrap:** one counted phase per window, with every step of the round in it.
- **emom:** one counted phase per interval with the steps that belong to it.

A block with a format never warns about missing rest: the clock around it is the rest.

### 5.4 The score

`workout_sessions.block_results` — `{ "A": { time_s?, rounds?, reps?, capped?, level?, variant?,
splits_s?, … } }`, frozen with the session. Written by ONE engine, `server/session/block-result.ts`,
which in the same transaction writes the set logs the score stands for:

- finished for time → every set done as prescribed;
- an AMRAP, or stopped by the cap → the full rounds, then the reps of the unfinished one in order;
  the planned sets never reached are skipped;
- EMOM → the rounds completed.

`variant: men | women` says which number of a pair was used. **Unsaid is never guessed:** the
affected value is then logged empty. Removing a score removes the block's logs.

### 5.5 The phone

The player shows a formatted block as ONE card (the format in words, the movements of a round, the
goal, the versions) with one button that starts the clock. The clock is full screen: the time, the
round, what to do in it, and one big button to count a round. It counts down ten seconds first,
beeps on 3-2-1, survives a locked phone and a reload, and can be paused. When it ends — or the
person says "Klar" — a sheet asks only what the clock does not know: extra reps, the loads used,
the version. "Nästa" keeps working in every state.

### 5.6 Everywhere else

The format line ("AMRAP 12 min", "På tid · 5 varv · tak 20 min", "Varje minut i 20 min") stands
over its movements in the program content, the builder, the finished session and the API.
`/api/v1` takes and answers `blocks` on workouts, and gets
`PUT` / `DELETE /sessions/{id}/blocks/{group}/result`; MCP gets the matching tools. Additive only.

## 6. Left to the builder

Exact component split, wording in the three languages, how the in-app builder edits a pair of
loads (a row it cannot express is already kept untouched).

## 7. Known limits

- The words in `goal` and `versions` have the original (Swedish) and `<field>_translations` beside
  them (1.16.0, same day); without a translation the reader gets English, then the original.
- A station holding several movements in an alternating EMOM needs its own exercise or a note.
- A ladder without an end ("2-4-6-8 …") is written as the rounds somebody could reach; past the
  last one the list starts over.
