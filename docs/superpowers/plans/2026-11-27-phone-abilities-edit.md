# Entering your own abilities on the phone — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The phone's Förmåga page lets a person set, change and remove their metrics and maxes, and every in-app save carries the local day it was measured.

**Architecture:** Frontend only. The existing in-app routes (`PUT/DELETE /api/abilities/:orgId/…`) already accept `measured_on`; the ability hooks are changed so a set REQUIRES a measured day (typecheck forces every caller), the computer page passes today's local day, and the phone page gets edit sheets built on THE `Sheet`. The history trigger (`athlete_ability_history`) needs nothing.

**Tech Stack:** React 19, TanStack Query 5, i18next, Tailwind 3, vitest + Testing Library (jsdom).

**Spec:** `docs/superpowers/specs/2026-11-27-phone-abilities-edit-design.md`

## Global Constraints

- No server, migration, `/api/v1`, MCP or `wrangler.toml` change.
- `measured_on` is `YYYY-MM-DD` of the DEVICE's local calendar day — never `toISOString().slice(0, 10)`.
- A measured day is never in the future (the date field's `max` is today; a later day is refused in the client).
- All UI text via `t()`, Swedish source in `app/src/locales/sv/abilities.json`, English in `en/abilities.json` in the same commit; glossary term "förmåga = ability"; `npm run lint:locales` green.
- The phone frame (`app/DESIGN_SYSTEM.md`): 48px tap targets, 64px rows that open something, text columns `min-w-0 flex-1`, exercise names through `breakAfterSlash`, any own scroller `overflow-x-hidden`; buttons in sheets use the soft recipes (`PRIMARY`, `QUIET` from `components/soft/soft.ts`).
- Other people's profiles (`PersonPage`, which renders `Metrics` / `Strength` without edit props) stay read-only.
- Work in `/Users/erikwennberg/Desktop/jt-phone-abilities` (branch `work/phone-abilities`), dev server on port **5195**.

## Review Focus

1. **Just after midnight:** a save at 00:30 Swedish time is dated today, not yesterday → `localDay` test with a local-time Date at 00:30 (Task 1).
2. **A max entered on the computer with Brzycki, re-saved from the phone as a set** keeps `formula: 'brzycki'` → test in Task 3.
3. **The value changed elsewhere while the page is open** (an AI through MCP): a sheet opens with the CURRENT stored value, not one from first render → test in Task 3 (rerender with new data, open sheet, field shows the new value).
4. **Pace typed `4.10`, `4,10`, `4` or `0:30`**: the first three save as 250 / 250 / 240 s; out of range shows the error and sends nothing → test in Task 3.
5. **"Använd" on a suggestion** is dated the local day of the logged set (`estimated.from.date`), on both pages → tests in Tasks 2 and 3.

---

### Task 1: `localDay` and the hooks require a measured day

**Files:**
- Create: `app/src/lib/day.ts`, `app/src/lib/day.test.ts`
- Modify: `app/src/hooks/useAbilities.ts` (`useSetMetric`, `useSetExerciseMax`)

**Interfaces:**
- Produces: `localDay(date?: Date): string` — `YYYY-MM-DD` from `getFullYear/getMonth/getDate`, zero-padded; default `new Date()`.
- Produces: `useSetMetric(orgId).mutateAsync(p: { metric: PersonMetric; value: null } | { metric: PersonMetric; value: number; measuredOn: string })` — a number PUTs `{ value, measured_on: measuredOn }`, null DELETEs (unchanged).
- Produces: `useSetExerciseMax(orgId).mutateAsync(p: { exerciseId: string; input: ExerciseMaxInput; measuredOn: string })` — PUTs `{ ...input, measured_on: measuredOn }`.

- [ ] **Step 1: Write the failing test** `day.test.ts`:
  `it('is the local calendar day, also just after midnight')` → `expect(localDay(new Date(2026, 10, 28, 0, 30))).toBe('2026-11-28')`; `it('pads month and day')` → `expect(localDay(new Date(2026, 0, 5, 12))).toBe('2026-01-05')`.
- [ ] **Step 2:** `npm run test:app -- app/src/lib/day.test.ts` → FAIL (module not found).
- [ ] **Step 3:** Implement `localDay`; change the two hook parameter types and bodies as in Interfaces.
- [ ] **Step 4:** `npm run test:app -- app/src/lib/day.test.ts` → PASS. `npm run typecheck` → FAILS only at the callers in `AbilitiesPage.tsx` (fixed in Task 2 — do not commit yet).

### Task 2: The computer page dates every save

**Files:**
- Modify: `app/src/features/coach/abilities/AbilitiesPage.tsx` (`MetricsForm.commit`, `StrengthRow.acceptSuggestion`, `MaxForm.submit`, the page doc comment)
- Test: `app/src/features/coach/abilities/AbilitiesPage.test.tsx`

**Interfaces:**
- Consumes: `localDay`, the hook signatures from Task 1.

- [ ] **Step 1: Update the tests:** existing assertions on `setMetric` / `setMax` calls now expect `measuredOn: localDay()` (metric set, MaxForm save); add `it('"Använd" dates the max on the day of the logged set')` → with the suggestion fixture (`estimated.from.date: '2026-11-12T10:00:00Z'`), click Använd → `expect(setMax).toHaveBeenCalledWith({ exerciseId: 'e2', input: { one_rm_kg: <suggestion> }, measuredOn: localDay(new Date('2026-11-12T10:00:00Z')) })`. Clearing a metric still calls `{ metric, value: null }` with no `measuredOn`.
- [ ] **Step 2:** `npm run test:app -- app/src/features/coach/abilities` → FAIL.
- [ ] **Step 3:** Pass `measuredOn: localDay()` in `commit` (number branch only) and `submit`; `localDay(new Date(estimated.from.date))` in `acceptSuggestion` (make `estimated` reachable there). Rewrite the doc comment's "The phone never edits abilities…" sentence: the phone edits them too (its own sheets); this page is the desktop editor.
- [ ] **Step 4:** `npm run test:app -- app/src/features/coach/abilities app/src/lib/day.test.ts` → PASS; `npm run typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(abilities): every in-app save carries the local day it was measured`

### Task 3: Edit sheets on the phone

**Files:**
- Create: `app/src/features/train/abilities/AbilitySheets.tsx` (`MetricSheet`, `MaxSheet`)
- Modify: `app/src/features/train/abilities/TrainAbilitiesPage.tsx` (page, `Metrics`, `Strength`)
- Modify: `app/src/features/coach/workouts/ExercisePicker.tsx` (row: name `min-w-0 flex-1` + `breakAfterSlash`, `min-h-[48px]`)
- Modify: `app/src/locales/sv/abilities.json`, `app/src/locales/en/abilities.json` (`phone.*`)
- Test: `app/src/features/train/abilities/TrainAbilitiesPage.test.tsx`

**Interfaces:**
- Consumes: `localDay`, `useSetMetric`, `useSetExerciseMax`, `useDeleteExerciseMax`, `parsePace`, `shown`, `METRIC_RANGE`, `ONE_RM_REPS_MAX`, `Sheet`, `Segmented`, `NumberInput`, `ExercisePicker`, `PRIMARY` / `QUIET`.
- Produces: `MetricSheet({ orgId, metric: PersonMetric, current: MetricValue | null, onClose })`; `MaxSheet({ orgId, exercise: { id: string; name: string } | null, entered: ExerciseAbility['entered'], onClose })` — `exercise: null` = "Lägg till max": the sheet shows `ExercisePicker` first, picking one shows its form (an exercise already listed opens with its entered max).
- Produces: `Metrics` gains optional `onEdit?: (m: PersonMetric) => void`; `Strength` gains optional `onEdit?: (e: PublicExerciseAbility) => void`, `onAdd?: () => void`, `onUse?: (e: ExerciseAbility) => void`, `usePending?: boolean`. Without them the markup is exactly today's (PersonPage unchanged).

Behaviour the tests pin (sv copy shown; English alongside in `en`):
- Lead line: `phone.lead` = "Det du klarar i dag. Tryck på en rad för att ändra den — eller låt en AI fylla i den åt dig." The desktop link line stays (`lg` only).
- A metric row with `onEdit` is a `<button>` (`min-h-[64px]`, chevron, `aria-haspopup="dialog"`). The sheet: label `t('metrics.<m>.label')`, one field (pace `Input` `inputMode="numeric"` placeholder `4:10`; others `NumberInput`, decimal for vo2max / body weight) prefilled with `shown(current)`, its hint, **Mätt** (`phone.measuredOn`) `<input type="date" max={localDay()}>` prefilled `localDay()`, `PRIMARY` Spara, `QUIET` Ta bort (only when `current`). Save: out of range → `metrics.errors.*` under the field, nothing sent; a day after today → `phone.errors.future` ("Välj en dag som inte är i framtiden."); an empty day → today. Ta bort → `{ metric, value: null }`. Success closes the sheet; a failure shows `apiErrorText` in the sheet.
- A strength row with `onEdit` is a button the same way. `MaxSheet` label = exercise name; `Segmented` `form.mode.max` / `form.mode.set`; max mode: `form.oneRm`; set mode: `form.weight`, `form.reps` — formula `entered?.basis?.formula ?? 'epley'`, no formula choice; Mätt; Spara; Ta bort when entered. Errors `form.errors.max` / `form.errors.set`.
- "Lägg till max" (`strength.add`) = `QUIET` button beside the Strength heading (and the empty state's action). Empty text `phone.empty` = "Inga max ännu. Lägg till ett — eller logga några pass, så räknar appen ut dem av det du lyfter."
- A suggestion: under its row `border-l-2 border-accent pl-4` line `strength.suggestion` + a `QUIET` "Använd" → `{ exerciseId, input: { one_rm_kg }, measuredOn: localDay(new Date(estimated.from.date)) }`.
- Entered rows' source line gets the day: `phone.enteredOn` = "Angivet · {{date}}" (`day()` format) from `measured_on`, else `updated_at` when the row has one. The public DTO (PersonPage) has `measured_on` but no `updated_at`, so a profile shows the day only when it was measured, else plain "Angivet". A `from_set` entry keeps its set line and gets the day appended.
- `phone.zonesEmpty` = "Fyll i maxpuls, FTP eller tröskeltempo ovan, så räknas zonerna om till dina egna tal."
- Remove `phone.editOnComputer`.

- [ ] **Step 1: Rewrite the tests** (mock the three write hooks as in `AbilitiesPage.test.tsx`, `useExercises` too). Cases:
  - `'tapping a metric opens its sheet; Spara sends the value and today'` → click "Maxpuls (slag/min)", type `185`, Spara → `setMetric` called with `{ metric: 'max_hr_bpm', value: 185, measuredOn: localDay() }`.
  - `'a changed Mätt day is sent; a future day is refused'` → set date `2026-11-20` → `measuredOn: '2026-11-20'`; set `localDay(tomorrow)` → error text, `setMetric` not called.
  - `'pace accepts 4.10, 4,10 and 4; out of range sends nothing'` (Review Focus 4).
  - `'Ta bort clears the metric'` → `{ metric: 'ftp_w', value: null }`.
  - `'a sheet opens with the current value'` (Review Focus 3): rerender with `max_hr_bpm` 192, open → field value `192`.
  - `'a max from a set keeps the formula it was entered with'` (Review Focus 2): entered basis `{ 100, 5, 'brzycki' }`, set mode, Spara → `input: { from_set: { weight_kg: 100, reps: 5, formula: 'brzycki' } }`.
  - `'Lägg till max: search, pick, enter, save'` → pick "Bänkpress", `80`, Spara → `setMax({ exerciseId: 'e3', input: { one_rm_kg: 80 }, measuredOn: localDay() })`.
  - `'Använd dates the max on the day of the logged set'` (Review Focus 5).
  - `'entered rows show the day'` → "Angivet · 20 nov." for `updated_at '2026-11-20T08:00:00Z'` (use the `day()` output, not a hand-typed string).
  - Keep `'empty'` with the new texts.
- [ ] **Step 2:** `npm run test:app -- app/src/features/train/abilities` → FAIL.
- [ ] **Step 3:** Implement `AbilitySheets.tsx` and the page/prop changes; update both locale files; fix the `ExercisePicker` row.
- [ ] **Step 4:** `npm run test:app` (whole app suite — PersonPage, AppShell, styles tests included) → PASS; `npm run typecheck` → PASS; `npm run lint:locales` → PASS.
- [ ] **Step 5: Commit** `feat(abilities): enter your own abilities on the phone`

### Task 4: Docs, the phone-frame check and screenshots

**Files:**
- Modify: `docs/superpowers/specs/2026-11-23-abilities-zones-mcp-design.md` (goal 7 + first non-goal struck through, "Reversed 2026-11-27 (Erik)…" with a link to the new spec; §4.8 and §5 lines)
- Modify: `CLAUDE.md` (abilities invariant: "Abilities are edited in the web dashboard, on the phone's Förmåga page and through the API; the session player shows them and never asks for them.")
- Modify: `app/DESIGN_SYSTEM.md` (Konto sheet row: Förmåga no longer read-only; one row for the edit sheet pattern: tappable 64px row → `Sheet` with one field, Mätt, `PRIMARY` Spara, `QUIET` Ta bort)
- Modify: `ARCHITECTURE_PRD.md` if it lists `/train/abilities` as read-only (grep first)

- [ ] **Step 1:** Make the doc edits; `grep -rn "never asks for them\|read-only" CLAUDE.md app/DESIGN_SYSTEM.md ARCHITECTURE_PRD.md docs/EXTERNAL-API.md` shows no stale claim about the phone's Förmåga.
- [ ] **Step 2:** `npm run typecheck && npx vitest run && npm run test:app && npx vite build` → all green.
- [ ] **Step 3:** Start `nohup npx vite --port 5195 > /tmp/jt-phone-abilities.log 2>&1 &`; `curl` `/` and `/api/health` → 200 / 200.
- [ ] **Step 4: Phone-frame check** with Playwright at 320 × 640 and 375 × 812 as the local test account (`gitignored/local-test-account/`, `reference-local-test-account` memory), an exercise named "Valfri kondition (cykel/löpning/rodd/airbike/simning/längdskidor)" with a max: the page, every metric sheet, the max sheet in both modes, the add sheet with the search → `document.documentElement.scrollWidth === innerWidth` and each sheet `scrollWidth === clientWidth`.
- [ ] **Step 5: End to end:** save a metric on the phone with today and one with a changed Mätt day → `GET /api/abilities/:orgId/history` shows both with those `measured_on` days and a fresh `recorded_at`.
- [ ] **Step 6:** Screenshots at 375 (page, metric sheet, max sheet, add sheet) at `deviceScaleFactor: 2` → `SendUserFile` to Erik; wait for his OK before the PR is merged.
- [ ] **Step 7: Commit** `docs(abilities): the phone edits abilities too (reverses 2026-11-23 goal 7)`
