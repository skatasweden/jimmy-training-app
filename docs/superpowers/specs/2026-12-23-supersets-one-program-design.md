# Supersets, restart, one program at a time — design

2026-12-23. Branch `work/superset`. Open API 1.17.0.

## 0. Why

Erik trains with the app and named what is in the way:

- The clock and the pause button are great. **Keep them.**
- Supersets do not work: front squat, straight on to back squat, then rest.
- A session cannot be started over once you are in it. There is only an end button.
- Following two programs makes Idag confusing. Better: favourite the programs you like, follow one.
- An AI should be able to build supersets (and everything else) easily, and they should show simply.
- Added by Erik 2026-12-23, "very important" (translated): "you must be able to set any rest you
  like, also inside the same round … between sets and so on … more flexible, so the AI can do more
  what it wants."

**The frame (Erik's words, translated): "we do nothing with how it looks, except supersets and
everything that gets weird."** So: no redesign. New parts reuse the shapes that exist (soft cards,
sheets, pills, the phone frame in `app/DESIGN_SYSTEM.md`). Nothing goes to production before Erik
has seen it locally.

Points marked **(call)** are the builder's decision, not something Erik said. He can change them.

## A. The superset card in the session player

Today each exercise of a superset is its own card, only one is open, you tap "Klar" between the
exercises, and nothing says "go straight on".

- A block of two or more rows with one `superset_group` and **no** format in `blocks` is **one
  card** (`SupersetCard`). Format blocks (for time / AMRAP / EMOM) keep `WodCard`.
- The card shows: "Superset", "Varv 1 av 3", and the exercises of the round in order, each with its
  sets for this round (reps, kilos / the person's own numbers) and "direkt till" between two
  exercises when the rest between them is 0.
- **One tap for what is done in one go (call).** "Klar" logs every open set from the current step up
  to and including the first step with a rest after it (`rest_after_s > 0`) or the last step of the
  round. An ordinary superset (0 between, 60 after) is one tap per round. A superset with a real
  rest between the exercises is one tap per exercise, with the rest clock in between, as the data says.
- A timed set keeps its clock: the go stops before a step that has a clock of its own, and that step
  runs as it does today (chained when the rest before it is 0).
- Kilos and reps stay editable per exercise before the tap, and a logged set can be changed after.
- Rows with different numbers of sets: a round shows the exercises that still have a set in it.
- After the round: the rest from the script (it can differ from round to round), then the next round. The dock and the big clock say the
  next round ("Varv 2 av 3"), not only the first exercise's name.
- **"Nästa övning" in a superset** moves on to the next block and asks nothing, as today, but its
  label says what it does ("Hoppa över resten av supersetet" when sets are left). Skipping only ONE
  exercise of a superset is possible from that exercise's line. The 5 s undo stays.
- Swap, technique/video, the previous result and notes stay reachable per exercise.
- The order, the rounds and the rests come from the coach script only. Never work them out in the client.

## B. Building a superset

- In the workout editor two neighbouring rows are joined with one button between them: **"Kör ihop
  med nästa övning"** / "Dela upp". No letter to type; letters are given automatically (A, B, …),
  and the row still shows A1/A2.
- When rows are joined, the rest between them starts at 0 and the rest of the last one is the rest
  after the round. A new row added inside a group follows the same rule. (The bug today: every new
  row has 60 s, so a superset got 60 s after each exercise.) These are **starting values only**.
- **Any rest, anywhere (Erik).** Every set can have its own rest (0–1800 s): between sets, between
  two exercises inside a round, and after each round, different from round to round ("1 min after
  round 1, 5 min after round 2"). One value for all is the simple way; "Olika vila per set" opens
  one field per set / per round. A set without its own value uses the row's.
- Existing workouts are not rewritten, and a rest between the exercises of a superset is a normal
  choice: it is shown and can be changed, never flagged as wrong.
- **Data loss to fix first:** `SetDraft` has no `rest_s` and `isExpressible()` does not look at it,
  so saving a workout in the editor drops every per-set rest an AI wrote. It must survive.
- Fields the editor does not show (translations, `blocks`, …) are carried through unchanged.

## C. Supersets for an AI (guide, MCP, API)

- **No warning for a rest inside a superset** (dropped after Erik's words above): it is a normal
  choice. The API already takes `rest_s` on every set and the coach script already plays it.
- The answer of a workout write says in words how each block will be played (additive field on the
  coach answer, built from the script): "3 varv: 3 front squat → direkt → 3 back squat → vila 60 s
  (varv 2: 300 s)", so an AI, and the person it talks to, can see at once that it became right.
- The guide and the tool text of `create_workout` / `replace_workout_rows` show one short superset
  example: same `superset_group`, `rest_s: 0` on all but the last row, the rest on the last one. A second one shows free rests: a rest between
  the exercises, and a different rest after each round (`rest_s` per set).
- Every summary of a prescription (the app's lists, the training page, the public page) shows rests
  that differ ("vila 60/300 s"), not only the row's value.

## D. "Starta om passet"

- In the session menu, above "Avsluta passet": **"Starta om passet"**. One question in a sheet
  ("Allt du har loggat i passet tas bort och klockan börjar om."), then the same workout from the start.
- Server: `restartSession()` in `server/session/restart.ts` → RPC `session_restart` (migration
  `20261224000003`): the open session is thrown away exactly like a discard (soft-deleted) and a new
  one starts in the same transaction, for the same plan item. The snapshot is built again from the
  live workout, so a workout fixed a minute ago is the fixed one; if the workout is gone the old
  snapshot is used **(call)**. `day` and `program` are copied from the old snapshot.
- `POST /api/sessions/:orgId/:sessionId/restart` → 201 + the new session. 409 `not_in_progress`,
  409 `is_correction`. Same engine for `POST /api/v1/sessions/{id}/restart` (scope `sessions:write`)
  and MCP `restart_session`.
- The client goes to the new session with `replace`, and the old session's local storage keys
  (`fs.coach.clock|extras|wod.<id>`) are removed. The wake lock, the sound choice and the fullscreen
  state behave as when a session starts.

## E. One followed program at a time

- A person has at most one `active` assignment in their space (partial UNIQUE `(org_id, athlete_user_id)`, migration `20261224000001`).
  Following or resuming a program pauses the active one. **Paused, not ended:** its place is kept.
- `createAssignment`, `followProgram` and resume answer with
  `paused_assignments: [{ id, program_id, program_name }]` (additive; `[]` when nothing was paused).
- Resume goes through the RPC `assignment_resume`; it returns false → 409 `invalid_transition`.
- Following somebody's program that you have paused: the app resumes it. The API keeps 409
  `already_assigned`; its hint names resume.
- **Idag** shows the active program only. Nothing active but something paused: one quiet card with
  the paused program's name and "Återuppta". Nothing at all: as today.
- **Before a switch** the follow/resume button asks once when another program is active: "Du följer
  redan X. Den pausas, och du kan återuppta den när du vill." → "Byt program" / "Avbryt".
- Paused programs are found under Program → Mina, marked "Pausat", with "Återuppta".
- **Stopping** (Sluta följa / Avsluta) a program with a session in progress asks what to do with the
  session first: save it, or throw it away. Then the program is stopped. Pausing leaves the open
  session alone: it can be finished, and finishing it still ticks its plan item off.
- The API does not refuse to stop: the answer of cancel / complete carries `open_session_id`
  (uuid or null) and the docs say to finish or discard it.

## F. Programs as favourites

- Table `program_favorites` (migration `20261224000002`), `server/favorites/programs.ts`.
- Can be saved: a live program of your own, or a public one. Listed: `{ program_id, created_at, own,
  program }`; public ones are read through `server/explore/` only, and one that is no longer public
  or was deleted drops out of the list.
- `GET /api/favorites/:orgId/programs`, `PUT|DELETE /api/favorites/:orgId/programs/:programId`
  (idempotent). v1: `GET /favorites/programs`, `PUT|DELETE /favorites/programs/{id}` with the scopes
  the workout favourites use. MCP: `list_favorite_programs`, `favorite_program`,
  `unfavorite_program`. Included in the GDPR export.
- UI: the same star (`FavoriteStar`) on a program's page and on program cards, and a "Program" part
  on the Favoriter page: tabs **Favoritpass · Favoritprogram · Alla pass (call)**. Tapping a
  favourite program opens its page, where you follow it.

## G. Confirmed bugs from the hunt

Eight agents looked, eight others tried to refute every finding by running the code. 64 findings,
57 different bugs. Decisions that belong to them **(call)**:

- **A pause is a pause (17).** `paused_at` is kept by the database. Resuming a weekly program moves
  what is left (and `start_date`) by the whole weeks between the Monday of the first required workout
  that was not late when the pause began (none: the Monday of the pause) and the Monday of today. What was late before the pause stays as late. A changed `start_date` moves the plan too.
- **A program never starts behind (20).** Following a weekly program without a `start_date`, when
  week 1 has a required workout on a weekday that has passed, starts it next Monday. It can be begun early.
- **A rest day never stands in the way (21)** and never keeps a program open.
- **Editing a program never finishes it (19).**
- **A trained workout can still be changed** (found while testing, migration `20261224000005`): replacing its
  rows without ids, or removing an exercise, was refused once a completed session had logged them.
- **"Sluta följa" asks once and offers Pausa (18)**: your place is lost when you stop.
- **A session thrown away by mistake can be continued (27):** restore brings an unfinished one back
  as in progress.
- **The plan's next workout started from a list counts in the plan (24).** Every other workout stays
  outside the plan, as before.
- A deleted session leaves its workout ticked in the plan, but without a dead link, and with one tap
  to put it back (23).

| # | Severity | What happens | Owner |
|---|---|---|---|
| 1 | high | "Nästa övning" while resting after a finished superset skips the whole next exercise | player-clock |
| 2 | medium | "Hoppa över övningen" on another card throws away the timed set that is running | player-clock |
| 3 | high | In a timed circuit, kilos you changed are only saved for the first set | player-clock |
| 4 | medium | "Starta 0:40" on an added timed set logs it as done without running the clock | player-clock |
| 5 | medium | The rest between rounds disappears when the last exercise of the superset has fewer sets or is skipped | server-session |
| 6 | medium | If you do an exercise out of order, the clock names one set and the page opens another | player-clock |
| 7 | medium | Added sets are forgotten, and logging one makes the clock point at or start the wrong set | player-clock |
| 8 | medium | Correcting a ticked set stops the timed set that is running, and circuits with max reps force you to do that | player-clock |
| 9 | high | "Spara och avsluta" overtakes sets still waiting to be sent, and those sets are lost | player-clock |
| 10 | high | The finish sheet does not stop the clock: intervals keep being ticked as done while you write, and a running set or an unsaved block time is dropped on save | player-clock |
| 11 | medium | Reopening a session you left with a clock running starts or ticks sets by itself and gives an old session today's date | player-clock |
| 12 | medium | When two ticks fail, the first is still shown as done although it was never saved, and a single failed tick can vanish without a message | player-clock |
| 13 | medium | The running clock follows a place in the list, so "Gör övningen senare", its "Ångra" or an AI reorder makes it log another exercise | player-clock |
| 14 | medium | An AMRAP in windows that ends in a finisher cannot be saved with the right result, and without a "Varv klart" tap the typed calories are recorded as skipped | player-clock, server-session |
| 15 | medium | The end of a rest ignores what you have in hand: typed reps disappear, another exercise's clock takes over, and correcting a set stops the running one | player-clock |
| 17 | high | Pausing a weekly program does not pause it: on resume, everything from the break is overdue | server-plan |
| 18 | medium | 'Sluta följa' is one tap and throws away your place in the program; 'Följ' starts from day 1 | today-follow |
| 19 | medium | Removing the last remaining day in the program editor silently ends the program you are following | server-plan |
| 20 | medium | Following a weekly program mid-week starts you behind, with no start date to choose | server-plan, today-follow, api |
| 21 | medium | In a weekly program, yesterday's rest day or a missed workout stands in front of today's workout | server-plan, today-follow |
| 22 | medium | Finishing a program by training its last workout ends with 'Inget program än' | player-clock, today-follow |
| 23 | low | Deleting a finished session leaves its workout ticked in the plan, so it cannot be done again there | server-plan, today-follow |
| 24 | low | The plan's own workout started from Favoriter or 'Alla pass' is not ticked off in the plan | today-follow, api |
| 26 | medium | After "Rätta" is thrown away, the original session can never be restored once it is deleted | server-session, history-record |
| 27 | medium | A session that was thrown away or stopped by mistake can never be continued, saved or counted | server-session, today-follow, history-record, api |
| 28 | medium | Correcting a session marked as a test makes it count again and puts it in the followers' feed | server-session |
| 29 | medium | What you wrote in the finish sheet disappears if the save fails or the sheet is closed | player-clock |
| 30 | medium | Historik shows "0 av 6 klara" for finished sessions once there are more than 1000 logged sets | server-session |
| 33 | medium | Letters "A1" and "A2" are accepted as a superset but play as two separate exercises, with no warning | server-session, workout-editor, api |
| 34 | low | A superset letter used twice in one workout merges two supersets into one, and the rows between them move | server-session |
| 36 | low | Rest written on the rows of a for time / AMRAP / EMOM block is thrown away silently, and an old format sticks to a new superset | server-session, workout-editor |
| 37 | medium | A rest day written the way the guide says is refused with "invalid_day" and no explanation | server-plan, api |
| 38 | medium | The create_workout tool never says how to write a superset, asks for rest on every row, and its blocks schema points to nothing | api |
| 39 | low | A refused workout does not say which row, set or exercise is wrong | server-plan, api |
| 40 | low | The tool says everybody following a program gets the change, but followers of a public program never do | api |
| 41 | high | Weekly program: adding a day anywhere but last gives it another day's id. After that nothing saves, and removing one day removes two | program-editor |
| 42 | high | An open or recently opened workout or program ignores what the AI changed, and the next edit overwrites it or can never be saved | program-editor |
| 43 | high | Changing anything in a workout deletes the per-set rest an AI wrote | workout-editor |
| 44 | medium | One value the server refuses stops the whole workout from saving, with no word about which field | workout-editor, program-editor |
| 45 | medium | Changing the number of sets erases the values of a pyramid | workout-editor |
| 46 | medium | Moving or removing an exercise in a superset puts the rest in the wrong place | workout-editor |
| 47 | medium | Deleting a workout that a program uses locks that program's day editor | server-plan, program-editor |
| 48 | low | An edit made while the previous save is still running can be lost although the chip says "Sparad" | program-editor |
| 49 | high | Historik never shows the kilos or reps you did when the set counts as 'Klar' | history-record |
| 50 | high | Rest written per set is shown wrong or not at all, and the builder deletes it | workout-editor |
| 52 | medium | The record of a timed block (for time, AMRAP, EMOM) hides the weight you used and shows the planned one | history-record |
| 53 | low | The preview on Idag does not show that exercises are a superset | today-follow |
| 54 | medium | The coach's note on an exercise is missing in Visa innehåll and in Historik | history-record |
| 55 | medium | RPE or RIR on one set is written as if it applied to all sets, and disappears in timed blocks | workout-editor |
| 56 | low | Historik stops at the latest 100 sessions, with no way to see older ones | server-session, history-record |
| 58 | medium | After swapping an exercise mid-way, the next set starts on the old exercise's kilos | player-clock, server-ability |
| 59 | medium | A swapped-in exercise never gets the person's own kilos, although their max is saved | server-session |
| 60 | medium | The question after the session compares with the wrong plan: the men's weight of a pair, or the exercise that was swapped away | server-ability |
| 61 | low | Back-off sets are worked out from the warm-up when the top set has no planned kilos | server-ability |
| 62 | low | 'Förra gången' mixes the sets when the same exercise is in the workout twice | server-session |
| 63 | low | 'Lättare start' keeps cutting 10 % for two weeks even after a new max is saved, and calls the lowered number 'Ditt max' | server-ability |
| 64 | medium | The computer page and the AI texts say an estimated max is in use, but it never gives any kilos | server-ability, api |

## Rules for everybody who builds

- Work only in `/Users/erikwennberg/Desktop/jt-superset`. Never touch the main folder. No `git`
  command that changes anything (no commit, stash, checkout, reset): the lead commits.
- Edit only the files you own. Shared files (locales, `app/src/hooks/useSessions.ts`,
  `server/session/shared.ts`) take small exact edits: re-read right before, never rewrite them whole.
  Need a change elsewhere: say so in your report.
- Migrations are done (`20261224000001`–`0004`). Do not add or edit one. Never `supabase db reset`; the local database is
  shared with other sessions.
- Tests: write the failing test first for a bug. Server tests run in workerd
  (`npx vitest run <file>`), app tests `npm run test:app -- <file>`. Never a bare `npx tsc`.
- UI text: `t()` with Swedish as the source, plus English and Finnish. Plain Swedish.
- Dev server for this branch: port 5199. Never 5190, 5195–5198.
- Smallest change that works. Delete what is no longer used. No security work.
