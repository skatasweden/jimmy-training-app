# The session player — every state and its ways out

The owner's rule (list of 2026-12-16, §10 "Man ska aldrig fastna i ett pass"): from every state of
a session there is always a way on. This file is the contract for the player
(`app/src/features/train/session/SessionPage.tsx`, the clock in `CoachClockView.tsx` and
`coach/useCoachClock.ts`) and for the server engines behind it (`server/session/`). Change the
player → change this table in the same PR.

## Rules that hold in every state

- **"Nästa övning" is always on screen**, one tap: on the player bar when no clock runs, on the dock
  (the small clock), and on the full-screen clock. On the last exercise it reads "Till avslutet"
  and opens the finish sheet. So the next exercise is at most **one** tap away from any state
  (two when a sheet is open: close it, or use "Nästa övning" in the menu).
- **Everything else is in ONE menu** (the "Mer" circle on the bar, the header, and the full clock):
  end the set now, pause / resume the clock, skip the rest, next exercise, previous exercise, do
  this exercise later, swap the exercise, sound, end the session.
- **Nästa in the middle of an exercise saves what was done.** A running timed set is saved with
  the time actually done (40 of 60 s → `time_s: 40`); the sets not done are marked `skipped` on
  the server (`POST …/rows/:position/skip-rest`) — never `done`. In a superset / circuit the whole
  block is ended.
- **"Ångra" instead of "are you sure?"** Skip, do later and swap show a toast with "Ångra" for
  5 s (`UNDO_MS`). Only throwing the whole session away asks first.
- **A double tap moves one step.** Every action that moves the session on (Klar, Hoppa över,
  Nästa, Föregående, end set, pause, skip rest, start a clock) goes through one tap guard
  (`coach/tapGuard.ts`, 450 ms).
- **Skipped is not a failure.** `skipped` sets never feed the estimated max
  (`server/ability/learn.ts`), and the system never suggests a lower ability because something was
  skipped.
- **A block with a clock around it (for time, AMRAP, EMOM) is ONE exercise** (2026-12-23): one card,
  one clock (`coach/useWodClock.ts` over the pure `coach/wodTimeline.ts`), one result instead of sets to
  tick, one step of the progress. Its first set never starts by itself — the person starts the clock,
  which counts in 10 s. Ending the clock never loses anything: the run (`fs.coach.wod.<sessionId>`) is
  kept until its result is saved, also when the sheet is closed or the save fails. It never runs
  together with the other clock: starting one settles or pauses the other.
- **The clock lives on the wall.** It is stored as timestamps in `localStorage`
  (`fs.coach.clock.<sessionId>`); a locked screen, a call, another app, a crash or a dead battery
  give the right time back on return. Extra sets not yet ticked are kept the same way
  (`fs.coach.extras.<sessionId>`). Every ticked set is on the server the moment it is ticked.

## States

| State | What is on screen | Ways out |
|---|---|---|
| **Set in hand** (no clock) | The open exercise card with the set's steppers; the player bar (back · Nästa övning · menu) | Klar (tick, then rest) · Hoppa över (this set skipped) · tap another set (take it in hand, also a ticked one to correct it) · Starta (a timed set) · Lägg till set · Hoppa över övningen · **Nästa övning** · Föregående övning · menu → do later / swap / end session · close (×) = leave, the session stays open |
| **Work running** (timed set, full clock) | Green clock, the time left, the segment row | Klar = end the set now (saved with the time done) · Pausa · **Nästa övning** (saves the time done, skips the rest of the exercise) · minimise (the dock) · menu → end set / pause / previous / later / swap / end session |
| **Work running, minimised** (the dock) | The ink dock over the list | Pausa · **Nästa** (circle) · tap the dock = full clock · tick another set (the running set is saved with its time first) · start another set's clock (same) · menu in the header |
| **Work paused** | The clock frozen, "Pausad" | Fortsätt · **Nästa** (saves the time done before the pause) · menu → end the set now / resume / previous / later / swap / end session |
| **Block with a clock, not started** | Its card: format, movements, goal | Starta klockan · Skriv resultatet utan klocka · Hoppa över · tap a movement = technique (and Byt övning) · **Nästa övning** · menu |
| **Block clock running** (full screen or dock) | Count-in, then time up (for time) or down (AMRAP, EMOM); round, movements | Varv klart / Klar (Ångra varvet) · Pausa · **Avsluta klockan** (= Nästa: the result sheet) · minimise · menu |
| **Block clock paused** | The time frozen, "Pausad" | Fortsätt · **Avsluta klockan** · menu |
| **Block ended, no result yet** | The result sheet, filled in from the clock; closed: the card with "Skriv in resultatet · 12:34" | Spara resultatet · Hoppa över utan resultat (Ångra) · close · Fortsätt klockan · Börja om |
| **Block with a result** | The card ticked, with the score | Ändra resultatet · Ta bort (the block is open again) |
| **Rest counting down** | Sand clock, the time left, what comes next | +15 s · Hoppa över vilan · Pausa · **Nästa övning** (ends the exercise if sets are left, else goes to the next) · tick the next set early · menu |
| **Rest paused** | The rest frozen | Fortsätt · Hoppa över vilan · **Nästa övning** · menu |
| **Count-up rest** (no rest given) | Time since the last set | Hoppa över vilan · **Nästa övning** · tick the next set · menu |
| **Last set ticked / all done** | The finish sheet opens by itself | Spara och avsluta · Fortsätt senare · Släng passet (asks first) · close the sheet = back to the session (correct a set) |
| **"Till avslutet"** (Nästa on the last exercise) | The rest of the last exercise is skipped, the finish sheet opens; "Ångra" un-skips | As above |
| **Finish sheet** | Summary, RPE, note, description, media | **Spara och avsluta** (complete) · **Fortsätt senare** (leave it open, back to Idag; a running set is saved first) · **Släng passet** → inline confirm → abandoned + deleted (restorable from deleted sessions) · close |
| **Session open for hours** (more than 4 h since its last set, on opening it) | The stale sheet: "Du startade det …" | Spara som klart (dated by its last set — `server/session/times.ts`) · Fortsätt träna nu · Släng (asks first) |
| **Starting a new session while one is open** (409 `session_in_progress`) | "Du har ett pass igång — Fortsätta, spara eller slänga det?" with the old one's start date | Fortsätt det (opens the open one, nothing new starts) · Spara det (complete, then start) · Släng det → inline confirm → discard, then start · Avbryt |
| **A sheet is open** (menu, technique, swap) | The sheet over the player | Close (×, scrim, Escape, drag down) · the menu's own rows |
| **Network gone** | The player stays (a failed refresh keeps what is shown); a write that fails shows an error line | A tick made offline is shown at once and waits in the session's own mutation queue (TanStack pauses mutations while offline and sends them, in order, when the phone is back online); the session can be reopened later from Idag |

## Scenarios (§10) and their tests

| # | Scenario | Test |
|---|---|---|
| 1 | Interval 3 of 8 stopped, go to the next exercise | `SessionPage.test.tsx` "the bug, reproduced and fixed — scenario 1", "scenario 1 (paused)"; `tests/integration/session-never-stuck.test.ts` scenario 1 |
| 2 | Skip a whole exercise, come back to it later | `SessionPage.test.tsx` scenario 2 (later, and previous); integration scenario 2 |
| 3 | Swap / reorder an exercise mid-session | `SessionPage.test.tsx` scenario 3; integration scenario 3; `tests/unit/session-never-stuck.test.ts` |
| 4 | Superset / circuit: skip one exercise in a round, end the circuit after round N | `SessionPage.test.tsx` scenario 4; integration scenario 4 |
| 5 | More or fewer sets than planned | `SessionPage.test.tsx` scenario 5; integration scenario 5 |
| 6 | Forgot to start/stop — correct the time afterwards | `SessionPage.test.tsx` scenario 6; integration scenario 6 |
| 7 | Locked screen / call / other app — the clock is right on return | `SessionPage.test.tsx` "scenarios 7 and 8" |
| 8 | Crash / battery / network — the session survives | `SessionPage.test.tsx` "scenarios 7 and 8", "a refresh that fails mid-session" |
| 9 | Old session open when starting a new one | `TrainHomePage.test.tsx` scenario 9 (×2), `FavoritesPage.test.tsx`; integration scenario 9 |
| 10 | Session open for days | `SessionPage.test.tsx` scenario 10; integration scenario 10; unit `finishTimes` |
| 11 | Nästa on the last exercise → the finish | `SessionPage.test.tsx` scenario 11 (×2) |
| 12 | A double tap never skips two steps | `SessionPage.test.tsx` scenario 12 |
| 13 | A block with a clock: every way in, through and out | `SessionWod.test.tsx`; the timeline `coach/wodTimeline.test.ts`; `tests/integration/wod-blocks.test.ts` |
