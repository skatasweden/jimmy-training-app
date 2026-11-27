# Entering your own abilities on the phone — design (short)

**Date:** 2026-11-27 · **Size:** a small change (frontend + docs; no migration, no server route,
no `/api/v1` change) · **Status:** approved by Erik in chat ("Gör det smartaste som du tycker").

## Intent

Erik, 2026-11-27: "On the phone you want to be able to enter your own ability manually — so it is
not only an AI that can do it through the API." Today the phone's Förmåga page
(`/o/:orgId/train/abilities`, Konto → Förmåga) only shows the numbers and says "change them on the
computer". A person who trains with the phone and has no AI connected cannot tell the app what
they can do.

Erik, same day: "Important to think about the timestamp, so it is saved when you log an ability
and comes out right the way we built it before" — the ability history (PR #97,
`athlete_ability_history`) must show the right dates for what is entered on the phone.

**This reverses** goal 7 and the first non-goal of
`docs/superpowers/specs/2026-11-23-abilities-zones-mcp-design.md` ("the phone shows the numbers,
it never asks for them" / "Editing abilities on the phone") and the matching CLAUDE.md invariant
line. The player (the session) still only shows abilities — it never asks for them mid-workout.

## Goals

1. On the phone's Förmåga page a person can set, change and remove each of the five metrics
   (max heart rate, FTP, threshold pace, VO2max, body weight).
2. They can set, change and remove the max of an exercise — the max itself or "work it out from a
   set" (kilos × reps) — and add a max for an exercise not yet listed (search the shared list).
3. A suggestion from the logs ("the logs point at 95 kg") has "Använd", as on the computer.
4. Every in-app save carries the day the value was measured (`measured_on`), so the history is
   right. The time of the change (`recorded_at`) is already set by the database trigger for every
   path and needs nothing.

## Non-goals

- Zones stay read-only (they are calculated from the metrics).
- Other people's profiles (`PersonPage`, which reuses the phone's `Metrics` / `Strength`) stay
  read-only.
- No history view in the UI (the API has it; showing it is a separate piece).
- No server change: `PUT/DELETE /api/abilities/:orgId/…` already take `measured_on`; `/api/v1`
  and MCP already can do all of this.

## Anti-goals

- A phone page that scrolls sideways, or a sheet that hides its Save button under the keyboard
  (the phone frame, `app/DESIGN_SYSTEM.md`).
- A second engine: no maths in the client — the server works out a max from a set, the zones and
  the estimates, as today.
- A date in UTC: a value saved at 00:30 Swedish time must be dated today, not yesterday.

## Approaches considered

- **A — stamp today automatically, no field.** Simplest; wrong for a test done a few days ago (an
  FTP test last Tuesday lands on today in the history).
- **B — a "Mätdag" date field in the edit sheet, prefilled with today, not in the future.** Costs no
  tap in the normal case, right when an old test is entered. **Chosen** (Claude's call, Erik:
  "do the smartest").
- **C — the server defaults `measured_on` to today when missing.** Would change what `/api/v1`
  stores for callers that omit it, and the server's "today" is UTC. Rejected.

## The design

**Phone page (`TrainAbilitiesPage`)** keeps its three parts and look; the lead line no longer says
"on the computer".

- **Metrics:** each row (label · value, ≥ 64px, a chevron) is a button that opens THE `Sheet`
  named after the metric: one big number field (pace typed as `4:10`), its unit and range hint,
  the "Mätdag" date (prefilled today, `max` today), Spara (primary) and — when a value is set —
  Ta bort. Out of range → the field turns `border-danger` with what it takes; nothing is sent.
- **Strength:** each row opens a `Sheet` named after the exercise: `Segmented` "Max" / "Räkna ut
  från ett set" (kilos × reps, Epley — the four-formula choice stays on the computer; a max entered
  there with another formula keeps its formula when re-saved unchanged), the "Mätdag" date, Spara,
  Ta bort when entered. A suggestion line with "Använd" sits under its row, outside the sheet.
- **"Lägg till max":** a button on the Strength heading opens a `Sheet` with the exercise search
  (the shared list); picking one turns the sheet into that exercise's form.
- Entered rows show their date: "Angivet · 27 nov" (`measured_on ?? updated_at`).

**Dates (one helper, every in-app path):**

- `localDay(date = new Date())` → `YYYY-MM-DD` of the device's own calendar day (not
  `toISOString`). The ability hooks send `measured_on` on every set; the caller passes it, and a
  caller that does not gets `localDay()`.
- Phone sheets: the "Mätdag" field's value.
- Computer page (`AbilitiesPage`): no new field — saves stamp `localDay()`.
- "Använd" on a suggestion (phone and computer): `localDay(new Date(estimated.from.date))` — the day
  of the logged set the suggestion comes from.

**Docs in the same PR:** the 2026-11-23 spec (goal 7 and the non-goal struck through, "Reversed
2026-11-27"), CLAUDE.md's abilities invariant, `app/DESIGN_SYSTEM.md` (the Konto sheet row says
Förmåga is no longer read-only; the edit-sheet pattern), `ARCHITECTURE_PRD.md` if the page status
lists it as read-only, the `AbilitiesPage` / `TrainAbilitiesPage` doc comments, sv + en locale
texts.

**After review (2026-11-27, Claude's calls):** the field is named "Mätdag" ("Mätt" also reads
"not hungry"); Spara with nothing changed sends nothing (a re-save would move a stored day to
today); the pace field uses the decimal keypad (a phone's numeric one has no ":" or ","); no field
takes the focus when a sheet opens (THE Sheet's focus return); the max sheet's mode switch is the
48px `Segmented size="lg"`.

## Left to the builder

Component split (reuse `parsePace`, `shown`, `METRIC_RANGE`, `ExercisePicker` — which may need a
phone-friendly list height inside a sheet), test placement, exact copy within the glossary.

## Done when

Typecheck, `npx vitest run`, `npm run test:app`, `npx vite build` green; the phone frame check at
320 and 375 px with every sheet open (the longest exercise name, the keyboard up); a value saved on
the phone appears in `GET /api/abilities/:orgId/history` with today's local date (and the chosen
date when changed); screenshots to Erik before the PR is merged.
