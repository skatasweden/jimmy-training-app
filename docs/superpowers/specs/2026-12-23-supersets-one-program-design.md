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

Listed in §G of this file once the hunt has reported; each has one owner.

## Rules for everybody who builds

- Work only in `/Users/erikwennberg/Desktop/jt-superset`. Never touch the main folder. No `git`
  command that changes anything (no commit, stash, checkout, reset): the lead commits.
- Edit only the files you own. Need a change elsewhere: say so in your report.
- Migrations are done. Do not add or edit one. Never `supabase db reset`; the local database is
  shared with other sessions.
- Tests: write the failing test first for a bug. Server tests run in workerd
  (`npx vitest run <file>`), app tests `npm run test:app -- <file>`. Never a bare `npx tsc`.
- UI text: `t()` with Swedish as the source, plus English and Finnish. Plain Swedish.
- Dev server for this branch: port 5199. Never 5190, 5195–5198.
- Smallest change that works. Delete what is no longer used. No security work.
