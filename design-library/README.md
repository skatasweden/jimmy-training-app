# Design library

Self-contained HTML reference files that state the training app's design language precisely
enough that any AI session or new team member can build correct UI from them. Nothing in here
depends on another repository or on a file outside this one — the project stands on its own.

Authority chain: the shipped start page (`../app/src/features/start/`),
[`../app/DESIGN_SYSTEM.md`](../app/DESIGN_SYSTEM.md) (page-level rules) and the shipped reference
pages win over this library; if they disagree, the app + DESIGN_SYSTEM.md are
right and the brandbook gets fixed in the same PR. [`../DESIGN.md`](../DESIGN.md) is the written
record of the same world (tokens, type, motion, law book, bootstrapping files).

## Entries

| Entry | Status | What |
|---|---|---|
| [`brandbook.html`](brandbook.html) | **Edition 2 (2026-08-18) — the spec the app is built from** | The start page's world for every surface: the material (all palette tokens as chips — paper / ink / one green / hairlines / danger, live type specimens for Bricolage Grotesque / Inter / system mono, 3px radius, no shadows, motion), every building block with its exact copyable class string (panel, rows, buttons primary/ghost/light/danger incl. athlete size, segmented control, tag, field + input with focus/error/disabled, page header, empty state, app header, dark surface (start page footer only), athlete bottom bar, eyebrow/link/nav-link, loading), two full product specimens (coach dashboard with the start page header + members rows + week × weekday program grid; athlete "Idag" and in-session set logging in phone frames), the twelve laws and the "what we do not do" list. Demo data is constructed but arithmetically exact. Edition 1 (paper-and-ink / Fraunces / rounded white cards) is retired. |

## Rules for this folder

- **Self-contained.** One `.html` per entry, inline CSS, no build step. Fonts come from Google
  Fonts (Bricolage Grotesque, Inter) — the same link as `app/index.html`; mono is the system stack.
- **English prose, Swedish UI.** The book's own text is English (repo convention); every UI
  string inside a specimen is Swedish with proper å ä ö, exactly as it would render in the app.
- **New pattern → new block, same PR.** When a shipped page establishes a reusable pattern, add
  it to the building-blocks chapter with its exact class string, and to `app/DESIGN_SYSTEM.md`.
- **Numbers add up.** Any specimen with numbers must be arithmetically exact — a brandbook with
  wrong math teaches wrong math.
- **Open it in a browser** (`open design-library/brandbook.html`) — there is nothing to run.
