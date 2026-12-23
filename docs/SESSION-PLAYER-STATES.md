# The session player — every state and its ways out

The owner's rule (list of 2026-12-16, §10 "Man ska aldrig fastna i ett pass"): from every state of
a session there is always a way on. This file is the contract for the player
(`app/src/features/train/session/SessionPage.tsx`, the clock in `CoachClockView.tsx` and
`coach/useCoachClock.ts`) and for the server engines behind it (`server/session/`). Change the
player → change this table in the same PR.

## Rules that hold in every state

- **Every exercise is open** (2026-12-23, spec `2026-12-23-session-view-design.md`). A card is never folded, and
  nothing opens, closes or scrolls by itself: saving a set ticks its row and nothing else (one exception: a "max reps"
  set the clock has run asks for its number). So without a clock the
  page itself is the way to every exercise: scroll, or "Hoppa till" behind the title of a long workout.
- **A set is changed alone on the screen** (`SetModule`). A row opens it, "Spara set 3" writes that set and closes
  it, the X closes it and forgets what was typed (not for a set the clock is running: that one is saved with it).
- **"Back" on the phone closes what is open** (2026-12-23, `useBackLayers.ts`): the swipe from the edge from a set,
  a film, the large clock or a sheet goes back to the exercises (from a menu over the large clock: to the clock).
  Only from the exercises themselves it goes to Idag. It does what the X of that layer does.
- **Every rest can be started by hand** (2026-12-23, `RestRow.tsx`): it stands under the set or the round it comes after,
  between two exercises of a superset too. One tap starts it whether the set is saved or not; saving a set starts the
  same rest by itself. A rest the person started counts as taken: a set saved during it or after it, up to that
  one, starts no new one. The sets before it may be done and not written down, so the clock names the set after
  it, "Nästa" goes on without skipping anything, and nothing starts by itself when it runs out.
- **While a clock runs "Nästa övning" is one tap**: on the dock (the small clock) and on the full-screen clock. On
  the last exercise it reads "Till avslutet" and opens the finish sheet.
- **Two menus, nothing else.** The dots of a card hold what is about that exercise: add a set or a round, swap, do
  it later, skip what is left, how it is done, your own pictures. The dots at the top hold what is about the
  session: the clock (end the set now, pause / resume, skip the rest, next exercise), sound, start over, end.
- **Only the person ends the session.** The last set opens nothing; "Klar med passet" is the last thing on the page.
- **One answer to "what is next"** (2026-12-23, `coach/flow.ts` `nextOpen`): what is left of the exercise
  or superset of the last ticked set, else the first open set after it, else the first open one at all.
  The clock's "Sedan" and "Nästa" both use it. An exercise begun out of order is
  therefore finished before the clock goes on; any row can be tapped at any time.
- **Added sets are sets like the others.** They come after the planned ones of their exercise (in a
  superset "Lägg till varv" adds one set of every exercise: one more round), run on the clock, rest like the
  planned ones, and the clock names them before the next exercise. Adding one opens nothing: it is one more row.
- **An ordinary superset is ONE card, one row and one tap per go** (2026-12-23, `SupersetCard.tsx`). A *go* is what
  is done without a rest: every set of the round up to the first one with a rest after it (`coach/flow.ts`
  `goInHand`). Its module holds a card per exercise, and "Spara varv 2" ticks the whole go, one write per set in the
  order they were done; the rest starts once, after the last one. A rest between two exercises gives a row per
  exercise with the clock between; a set with a clock of its own is always a go of its own. A round holds the
  exercises that have a set in it. One exercise can be left out of a round before it is saved, and a saved round is
  corrected the same way: only what was changed is written. Order, rounds and rests are the coach script's.
- **Intervals are ONE card and one result** (`IntervalCard.tsx`): four or more sets that are only a time. The clock
  plays them from the first one that is left. Without it the person says how many: those are logged as planned, the
  others skipped. **Four or more exercises of one set each in a row are ONE list** (`ListCard.tsx`): "Allt i listan
  är gjort" logs what is left as planned; a list has no rest after its sets unless the plan gives one. "Ångra" takes
  back exactly what the one tap wrote.
- **A round that ends with a skip rests like the round** (`restBeforeNext`, `roundEndedBy`): with the last
  exercise skipped, the rest after the round comes after the last set that was done. A round nobody did
  anything of has no rest. When the last rounds hold fewer exercises, they rest as the superset's last
  exercise does, also before a round that was added (`restAfter`). After the last go of the whole session no
  rest comes.
- **"Nästa" says what it does.** With sets left in a superset it reads "Hoppa över resten av varven".
  Skipping only one of its exercises: in the module for the round, behind the dots for the rest of the session.
- **Nästa in the middle of an exercise saves what was done.** A running timed set is saved with
  the time actually done (40 of 60 s → `time_s: 40`); the sets not done are marked `skipped` on
  the server (`POST …/rows/:position/skip-rest`) — never `done`. In a superset / circuit the whole
  block is ended. **While it rests after a finished exercise, Nästa goes to the one the clock names and
  skips nothing** — that one has not begun.
- **Only the clock's own set stops the clock.** Correcting a ticked set, skipping another set or
  "Hoppa över övningen" on another card leaves the running clock alone. Ticking another set or starting
  another clock saves the running set with its time first. A rest that runs out never starts a set over
  another one the person has open; while something is being written for a set that is done, the next
  one starts with the clock minimised, under it.
- **What the clock logs by itself**: the time, and for a loaded exercise the kilos its row shows
  (changed kilos come along to the sets after it that ask for the same). What is typed for a set counts whoever
  starts its clock: before it, in the rest, or while it runs; a time typed before it starts is the time it
  runs. Never reps nobody has written: a "max reps" set opens by itself in the next rest to ask for its number,
  every round, the first one that lacks it first, and the finish sheet says how many still do.
- **"Ångra" instead of "are you sure?"** Skip, do later and swap show a toast with "Ångra" for
  5 s (`UNDO_MS`). Only throwing away what is logged asks first: "Släng passet" and "Starta om passet".
- **Nothing is thrown away later than it was asked for.** Without signal both are refused at once ("Ingen
  anslutning"). On a slow line they wait for the ticks before them, and until they go out themselves "Avbryt",
  closing the sheet or leaving the page takes them back.
- **A double tap moves one step.** Every action that moves the session on (Spara, Hoppa över,
  Nästa, end set, pause, skip rest, start a clock) and the tap on a row goes through one tap guard
  (`coach/tapGuard.ts`, 450 ms): the second tap of one on "Spara" lands on the page and does nothing.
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
  (`fs.coach.clock.<sessionId>`), with the address of its set ("position:set", never its place in the
  list: that changes when the session is reordered); a locked screen, a call, another app, a crash or a dead
  battery give the right time back on return.
- **Nothing starts by itself behind the person's back.** A timed set that ran out while the phone was locked
  is ticked, and its rest counts from when it ended, not from when somebody looked. A rest that ran out more
  than 5 s ago (`LATE_MS`) starts nothing: the next set waits for a tap. A set that ran out more than 10 min
  ago (`TICK_LATE_MS`) is not ticked, it stays open. A session that opens with the stale sheet has no clock.
- **What the phone keeps** (`coach/stored.ts`): the clock, a block's run (`wod`), added sets not yet ticked
  (`extras`) and what is written in the finish sheet (`finish`), each as `fs.coach.<part>.<sessionId>`.
  `forgetSession()` removes them all when the session is finished, thrown away or started over.
- **The session's writes go in one queue**, in the order they were made (`useSessions.ts`, `scope`):
  saving, throwing away or starting over comes after every tick still on its way, for saving also the ones
  made offline. A tick that fails takes back only itself and says so.

## States

| State | What is on screen | Ways out |
|---|---|---|
| **The page** (no clock) | Every exercise open: film, what to do, a row per set; "Klar med passet" last | tap a row = that set alone · the dots of a card = add / swap / later / skip / how it is done · Starta klockan (intervals, a block with a clock) · Allt i listan är gjort (a list) · the title = Hoppa till · menu · Klar med passet · close (×) = leave, the session stays open |
| **A set open** (the module) | That set alone: which one, the plan, its steppers | Spara set N (tick, then rest) · Starta (a timed set; Klar utan klocka) · Hoppa över (an added one is taken away) · X (nothing written) · logged: Spara = correct it, Ta bort loggningen · skipped: Spara = done after all, Ångra att du hoppade över · running: Visa klockan |
| **A round open** (a superset's module) | A card per exercise of the go, one button | Spara varv N (ticks the go, then rest) · Hoppa över on one exercise (left out, Ångra before saving) · Hoppa över hela varvet · X · logged: correct, Ta bort loggningen |
| **Work running** (timed set, full clock) | Green clock, the time left, the segment row | Klar = end the set now (saved with the time done) · Pausa · **Nästa övning** (saves the time done, skips the rest of the exercise) · minimise (the dock) · menu → end set / pause / end session |
| **Work running, minimised** (the dock) | The ink dock over the list | Pausa · **Nästa** (circle) · tap the dock = full clock · save another set (the running set is saved with its time first) · start another set's clock (same) · menu in the header |
| **Work paused** | The clock frozen, "Pausad" | Fortsätt · **Nästa** (saves the time done before the pause) · menu → end the set now / resume / end session |
| **Block with a clock, not started** | Its card: format, movements, goal | Starta klockan · Skriv in utan klocka · tap a movement = its film and how it is done (Byt övning behind its dots) · the dots = later / skip |
| **Block clock running** (full screen or dock) | Count-in, then time up (for time) or down (AMRAP, EMOM); round, movements | Varv klart / Klar (Ångra varvet) · Pausa · **Avsluta klockan** (= Nästa: the result sheet) · minimise · menu |
| **Block clock paused** | The time frozen, "Pausad" | Fortsätt · **Avsluta klockan** · menu |
| **Block ended, no result yet** | The result sheet, filled in from the clock; closed: the card with "Skriv in resultatet · 12:34" | Spara resultatet · Hoppa över utan resultat (Ångra) · close · Fortsätt klockan · Börja om klockan |
| **Block with a result** | The card ticked, with the score | tap the result = change it · the dots → Ta bort resultatet (the block is open again) |
| **Rest counting down** | Sand clock, the time left, what comes next | +15 s · Hoppa över vilan · Pausa · **Nästa övning** (ends the exercise if sets are left, else goes to the one the clock names, nothing skipped) · save the next set early · menu |
| **Rest paused** | The rest frozen | Fortsätt · Hoppa över vilan · **Nästa övning** · menu |
| **Count-up rest** (no rest given) | Time since the last set | Hoppa över vilan · **Nästa övning** · save the next set · menu |
| **Last set logged / all done** | The page, every card green, no clock | Klar med passet · tap any row to correct it |
| **"Till avslutet"** (Nästa on the clock of the last exercise) | The rest of the last exercise is skipped, the finish sheet opens; "Ångra" un-skips | As the finish sheet |
| **Finish sheet** | What is missing, card by card ("set 3 och 4 saknas", Tillbaka till passet), else the praise; summary, RPE, note, description, media; how many "max" sets lack their number (**Skriv in** opens the first of them). "Klar med passet" pauses the clock, and asks for the result first when a block's clock was started and no result is written | **Spara och avsluta** (complete; a running set is saved first with its time; if it fails the sheet stays, with the reason and everything written) · **Fortsätt senare** (leave it open, back to Idag; a running set is saved first) · **Släng passet** → inline confirm → abandoned + deleted (restorable from deleted sessions; without signal: an error line, nothing thrown away) · close (the clock stays paused, what is written is kept) |
| **"Starta om passet"** (menu, above "Klar med passet"; not for a correction) | One question: everything logged goes and the clock starts again | Starta om (`POST …/restart`: the same workout as a new session, in the same place in the history of the browser) · Avbryt (also while it waits for the last ticks: nothing is sent, the clock stays paused) · without signal: an error line, everything goes on · if it fails: the session as it was, the clock paused, and an error line |
| **Session open for hours** (more than 4 h since its last set, on opening it) | The stale sheet: "Du startade det …" | Spara som klart (dated by its last set — `server/session/times.ts`; a block's clock without a saved result asks for the result first, then the finish sheet — the sets of that result are dated now, and the session with them) · Fortsätt träna nu · Släng (asks first) |
| **Starting a new session while one is open** (409 `session_in_progress`) | "Du har ett pass igång — Fortsätta, spara eller slänga det?" with the old one's start date | Fortsätt det (opens the open one, nothing new starts) · Spara det (complete, then start) · Släng det → inline confirm → discard, then start · Avbryt |
| **A sheet is open** (menu, swap) | The sheet over the player | Close (×, scrim, Escape, drag down) · the menu's own rows |
| **Network gone** | The player stays (a failed refresh keeps what is shown); a write that fails shows an error line | A tick made offline is shown at once and waits in the session's own mutation queue (TanStack pauses mutations while offline and sends them, in order, when the phone is back online); the session can be reopened later from Idag |

## Scenarios (§10) and their tests

| # | Scenario | Test |
|---|---|---|
| 1 | Interval 3 of 8 stopped, go to the next exercise | `SessionPage.test.tsx` "the bug, reproduced and fixed — scenario 1", "scenario 1 (paused)"; `tests/integration/session-never-stuck.test.ts` scenario 1 |
| 2 | Skip a whole exercise, come back to it later | `SessionPage.test.tsx` scenario 2 (later, and done after all); integration scenario 2 |
| 3 | Swap / reorder an exercise mid-session | `SessionPage.test.tsx` scenario 3; integration scenario 3; `tests/unit/session-never-stuck.test.ts` |
| 4 | Superset / circuit: skip one exercise in a round, end the circuit after round N | `SessionPage.test.tsx` scenario 4; integration scenario 4 |
| 5 | More or fewer sets than planned | `SessionPage.test.tsx` scenario 5; integration scenario 5 |
| 6 | Forgot to start/stop — correct the time afterwards | `SessionPage.test.tsx` scenario 6; integration scenario 6 |
| 7 | Locked screen / call / other app — the clock is right on return | `SessionPage.test.tsx` "scenarios 7 and 8" |
| 8 | Crash / battery / network — the session survives | `SessionPage.test.tsx` "scenarios 7 and 8", "a refresh that fails mid-session" |
| 9 | Old session open when starting a new one | `TrainHomePage.test.tsx` scenario 9 (×2), `FavoritesPage.test.tsx`; integration scenario 9 |
| 10 | Session open for days | `SessionPage.test.tsx` scenario 10; integration scenario 10; unit `finishTimes` |
| 11 | Nästa on the clock of the last exercise → the finish | `SessionPage.test.tsx` scenario 11 (×2) |
| 12 | A double tap never skips two steps | `SessionPage.test.tsx` scenario 12 |
| 13 | A block with a clock: every way in, through and out | `SessionWod.test.tsx`; the timeline `coach/wodTimeline.test.ts`; `tests/integration/wod-blocks.test.ts` |
| 14 | The clock, the rows and "Nästa" agree: superset, circuit, added sets, out of order, reordered while it runs | `SessionPage.test.tsx` "the clock and the sets agree"; `coach/flow.test.ts` |
| 15 | Ticks still on their way, or refused, when the session is saved, thrown away or started over | `app/src/hooks/sessionWrites.test.tsx` |
| 16 | A superset: two or three exercises, rest between them, different rests and numbers of sets (also last in the workout), a timed one, "max reps" on a clock, kilos, correct / undo / skip / swap one, added round, reload mid-round | `SessionPage.test.tsx` "the superset card"; `coach/flow.test.ts`; without signal: `sessionWrites.test.tsx` |
| 17 | Start the session over; without signal, and taken back on a slow line (the same for "Släng passet") | `SessionPage.test.tsx` "start the session over"; `sessionWrites.test.tsx`; `tests/integration/session-restart.test.ts` |
| 18 | Every exercise open, a set alone on the screen, saving one set changes only its row, nothing opens or ends by itself | `SessionPage.test.tsx` "the player" |
| 19 | Intervals with and without the clock, a list, Hoppa till, one green button, what is missing at the finish | `SessionPage.test.tsx` "intervals and lists"; `ask.test.ts` |
