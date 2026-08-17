# Design library

Self-contained HTML reference files that state the training app's design language precisely
enough that any AI session or new team member can build correct UI from them. Nothing in here
depends on another repository or on a file outside this one — the project stands on its own.

Authority chain: [`../app/DESIGN_SYSTEM.md`](../app/DESIGN_SYSTEM.md) (page-level rules) and the
shipped reference pages win over this library; if they disagree, the app + DESIGN_SYSTEM.md are
right and the brandbook gets fixed in the same PR. [`../DESIGN.md`](../DESIGN.md) is the written
record of the same world (tokens, type, motion, law book, bootstrapping files).

## Entries

| Entry | Status | What |
|---|---|---|
| [`brandbook.html`](brandbook.html) | **Edition 1 — the spec the app is built from** | The material (all palette tokens as chips, live type specimens for Fraunces / DM Sans / Azeret Mono, radii, shadows, motion), every building block with its exact copyable class string (card, sheet, buttons incl. athlete size, badge, icon container, InfoDot, stat box, dropdown, inset, callout, inputs with focus/error, loading/empty/disabled states), two full product specimens (coach dashboard with sidebar + exercise sheet + week × weekday program grid; athlete "I dag" and in-session set logging in phone frames), the twelve laws and the "what we do not do" list. Demo data is constructed but arithmetically exact (§ 3). |

## Rules for this folder

- **Self-contained.** One `.html` per entry, inline CSS, no build step. Fonts come from Google
  Fonts (Fraunces, DM Sans, Azeret Mono) — the same link as `app/index.html`.
- **English prose, Swedish UI.** The book's own text is English (repo convention); every UI
  string inside a specimen is Swedish with proper å ä ö, exactly as it would render in the app.
- **New pattern → new block, same PR.** When a shipped page establishes a reusable pattern, add
  it to the building-blocks chapter with its exact class string, and to `app/DESIGN_SYSTEM.md`.
- **Numbers add up.** Any specimen with numbers must be arithmetically exact — a brandbook with
  wrong math teaches wrong math.
- **Open it in a browser** (`open design-library/brandbook.html`) — there is nothing to run.
