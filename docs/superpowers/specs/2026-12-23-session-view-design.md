# The session view: everything open, one set at a time — design

2026-12-23. **Live 2026-12-23** (PR #136, tag `728bdf3`), together with the superset work it stands on. App only: no migration, no new
endpoint, no change of the open API.

## 0. Why

Erik trains with the app and is tired in the head at the gym. His words, translated: "you have made a
system that is meant to be smart, but it gets stupid for a human". What he asked for:

- Every exercise is always open. Nothing is tapped open, nothing closes by itself.
- The demo video is always visible under the name of the exercise (no "Teknik" button), the reps and
  the small text under the video.
- Sets are clean rows without buttons. Tapping one shows **only that set**, and saving it saves only
  that set.
- "Klar" sits at the very bottom.

He approved a clickable test of the ordinary sets ("Så jävla bra"), then saw a second test with every
kind of workout and said "Bygg det". He never chose between a full-screen module and one inside the
card; the second test used full screen, and that is what is built.

Points marked **(call)** are the builder's decision, not something Erik said. He can change them.

## 1. What changes

| Part | Today | After |
|---|---|---|
| Exercise card | Closed line, one open at a time | Always open: name, video, ask, notes, last time, the sets |
| A set | Steppers inside the card | A row; tap = `SetModule`, full screen, that set only |
| After saving | The page takes the next set in hand and scrolls to it | The page stays where it is; the rest starts in the dock |
| Superset, circuit | A round unfolds in the card | One card: the videos, one row per round; tap = the round in the module, one save |
| Intervals | A list of timed sets | One card with a summary and "Starta klockan" **(call)** |
| AMRAP, for time, EMOM | Closed or open card | The same card, always open |
| Many small single sets in a row | One card each | One list card with "Allt i listan är gjort" **(call)** |
| Bar at the bottom | Back, "Nästa övning", menu | Gone **(call)**: the next exercise is a scroll away |

## 2. What stays

- The clocks and the pause button (Erik: "great, keep them"), full screen and as the dock.
- Order, rounds and rests are the coach script's (`coach/flow.ts`). The view decides none of them.
- What a save writes: one write per set, through the same hooks.
- Everything a session can do keeps a way in: add a set or a round, swap, skip an exercise, add a photo
  or video from the card's menu; skip or undo a set from its module; the rest from the session's menu.
- "Never stuck" (`docs/SESSION-PLAYER-STATES.md`): with every card open, any set is reachable from any
  state. The table is rewritten in the same change.

## 3. Rules

1. The page never moves, opens or closes anything by itself.
2. One thing on screen while logging.
3. One green button per screen: "Klar med passet" is quiet while a clock block waits.
4. An exercise without a video shows no empty box.
5. No sideways scroll at 320 and 375 px, in the page, the module, the clock and every sheet.

## 4. Done when

- `npm run typecheck`, `npx vitest run`, `npm run test:app` and `npx vite build` pass, with the session
  tests rewritten for the new behaviour, not deleted.
- Every case is walked through in the running app at 320 and 375 px.
- `app/DESIGN_SYSTEM.md` and `docs/SESSION-PLAYER-STATES.md` describe the new view.
- Erik has seen it locally. Nothing is merged or deployed before that.

## After the first look at it on the phone (Erik, 2026-12-23)

"It says rest between the sets and after the sets, but there is no clock to start. It should be super easy. Between
supersets and all that. And when you go in to log a set and swipe back, you end up on Idag — you should come back to
the exercises of the workout."

- **The rest is a row of its own under the set** (`RestRow`), in every kind of card with sets, and one tap starts it. The
  text about the rest is gone from the ask: what says a rest is what starts it. One button per card was the other way;
  it cannot say which set it comes after, which is what the clock, the round and a different rest per set need.
- **Back closes the open layer** (`useBackLayers`). Each layer has its own step in the browser's history.
