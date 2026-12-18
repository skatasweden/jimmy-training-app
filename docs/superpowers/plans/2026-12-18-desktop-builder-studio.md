# The desktop builder studio — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. TDD: write the listed tests first for every pure function.

**Goal:** At `lg` and up, the workout and program editors open as a three-pane studio (outline ·
the rows with an inline one-line editor · the exercise library) — Lenus' structure, our design
language — while the phone stays exactly as it is. Per-set rest stops being dropped on save.
Programs get Duplicera dagen / Duplicera veckan.

**Spec:** [`docs/superpowers/specs/2026-12-18-desktop-builder-studio-design.md`](../specs/2026-12-18-desktop-builder-studio-design.md)
— section numbers below (§n) point there.

**Architecture:** frontend only. Every write goes through the existing autosave engines (meta
PATCH, rows PUT, days PUT) and existing endpoints (workout create/duplicate). The draft state and
engines move into one hook per editor (`useWorkoutEditor`, `useProgramEditor`) that both the phone
layout and the studio use. A small chrome context lets the studio fold the AppShell sidebar away.

**Tech stack:** React 19, react-router 7, TanStack Query 5, i18next, Tailwind 3, dnd-kit (only via
`SortableRows`), vitest + Testing Library (jsdom).

---

## Global constraints (every track)

- **No server change.** No route, migration, `/api/v1`, MCP, `wrangler.toml` or secret. If a task
  seems to need one, stop and write it up as a follow-up instead (CLAUDE.md Definition of Done
  would then require the `/api/v1` route + MCP tool in the same change).
- **The phone is untouched.** Below `lg` (1024px) every page renders exactly as on `origin/main`.
  Existing phone tests (`WorkoutRowsBuilder.test.tsx`, `SequenceDaysBuilder.test.tsx`,
  `WeeklyGridEditor.test.tsx`, `ExercisesPage.test.tsx`, `AppShell.test.tsx`, …) stay green; a
  track may ADD cases, never weaken existing ones. `matchMedia` absent (jsdom default) = phone.
- **The coach script is the server's.** Totals, warnings and guides are read from `workout.coach`;
  never compute an order, rest, target or estimate in the client.
- **Design:** read `app/DESIGN_SYSTEM.md` (contract, "The phone frame", "Soft cards", "The builders
  on the phone") before writing UI. Soft recipes from `components/soft/soft.ts` (import, never
  retype). THE `Sheet` is the only overlay. No native `<select>`. `SortableRows` is the only
  drag-and-drop (Track D extends it, never replaces it). Every `overflow-y-auto|scroll` class
  string also carries `overflow-x-hidden` (`src/styles.test.ts`).
- **i18n:** every string via `t()`, Swedish source, English AND Finnish in the same commit
  (`build.json` and `workouts.json` exist in `sv/en/fi`); `npm run lint:locales` green; glossary
  terms (`app/src/locales/GLOSSARY.md`).
- **Never run a bare `npx tsc`** — `npm run typecheck`.
- **Worktrees** (CLAUDE.md "Parallel sessions"): never work in
  `/Users/erikwennberg/Desktop/Project-jimmy-training-app`. One worktree and one port per track:

  | Track | Worktree | Branch | Port |
  |---|---|---|---|
  | A | `../jt-studio-a` | `work/studio-workout` | 5195 |
  | B | `../jt-studio-b` | `work/program-duplicate` | 5196 |
  | C | `../jt-studio-c` (from main after A and B merged) | `work/studio-program` | 5197 |
  | D | `../jt-studio-d` (from main after A merged) | `work/studio-drag` | 5195 (A is done by then) |

  `git worktree add ../jt-studio-a -b work/studio-workout origin/main`, copy `.dev.vars` and
  `app/.env` from the main folder, `npm install`, `npx vite --port 5195`.
- **Definition of done per PR:** `npm run typecheck` · `npx vitest run` · `npm run test:app` ·
  `npm run lint:locales` · `npx vite build` green; dev server restarted on the track's port and
  `curl` 200 on `/` and `/api/health`; the manual checks listed in the track's last task;
  screenshots in the PR. **Do not merge before Erik has seen the screenshots** (his standing rule:
  visual changes are shown locally first). Conventional commits; PR via `gh`.

## Review focus (for every reviewer)

1. **Per-set rest round-trip** (A1): an API-written interval row keeps every `sets[].rest_s` after an
   unrelated edit in the studio AND on the phone.
2. **One write path:** the studio never calls a mutation directly for rows/days/meta — only the
   hook's `onDrafts` / `onValues` / `flushAll` (exceptions: create/duplicate workout in B4/C4,
   which are existing single-purpose endpoints).
3. **Structural vs typed:** + / remove / reorder / group / swap flush at once; typing debounces.
4. **Keys survive saves** (A5, C1): a row inserted and selected is still selected after its save
   adopts the server id.
5. **Phone identical below 1024px** — compare screenshots at 375 and 1023px with `origin/main`.

---

## File ownership — who may touch what

Two engineers can run A and B at the same time without touching the same file. C starts after A
and B are merged; D starts after A is merged and may run alongside C (their files are disjoint).

| File | A | B | C | D |
|---|---|---|---|---|
| `app/src/lib/prescription.ts` + `.test.ts` | **own** | | | |
| `app/src/lib/workout-rows.ts` + `.test.ts` (new) | **own** | | | |
| `app/src/lib/use-media-query.ts` + `.test.ts` (new) | **own** | | read | read |
| `app/src/components/shell/chrome.tsx` (new), `AppShell.tsx`, `AppShell.test.tsx` | **own** | | | |
| `app/src/features/build/BuildLayout.tsx` | **own** | | | |
| `app/src/features/build/workouts/*` (`WorkoutEditorPage`, `WorkoutRowsBuilder`, `PrescriptionEditor`, new `useWorkoutEditor.ts`, tests) | **own** | | read | |
| `app/src/features/build/exercises/ExerciseGallery.tsx`, `gallery-filter.ts` + test, new `QuickCreate.tsx` | **own** | | | |
| `app/src/features/build/studio/StudioFrame.tsx`, `StudioContext.tsx`, `RowsPane.tsx`, `StudioRow.tsx`, `LibraryPane.tsx` (new) | **own** | | read | **own after A** |
| `app/src/features/build/studio/WorkoutStudio.tsx`, `WorkoutOutline.tsx`, `coach-view.ts` + tests (new) | **own** | | read | |
| `app/src/lib/program-days.ts` + `.test.ts` | | **own** | read | |
| `app/src/features/build/programs/SequenceDaysBuilder.tsx`, `WeeklyGridEditor.tsx` + tests, new `DuplicateWeekSheet.tsx` | | **own** | **own after B** | |
| `app/src/features/build/programs/ProgramEditorPage.tsx`, new `useProgramEditor.ts` | | | **own** | |
| `app/src/features/build/studio/ProgramStudio.tsx`, `ProgramOutline.tsx`, `DayPanel.tsx`, `WorkoutsPane.tsx`, `RightTabs.tsx` + tests (new) | | | **own** | |
| `app/src/hooks/useWorkouts.ts` (only `mutationKey` on `useReplaceWorkoutRows`) | | | **own** | |
| `app/src/components/ui/SortableRows.tsx` + test | | | | **own** |
| `app/src/locales/{sv,en,fi}/workouts.json` | **own** | | | |
| `app/src/locales/{sv,en,fi}/build.json` → key `studio` (new object, appended AFTER `rows`, i.e. last) | **own** | | `studio.program` | `studio.drag` |
| `app/src/locales/{sv,en,fi}/build.json` → key `programs` (new object, inserted between `new` and `rows`) | | **own** | | |
| `app/src/locales/GLOSSARY.md` | **own** (studio-free UI, varv) | **own** row "duplicera" only — append at the END of the table | | |
| `app/DESIGN_SYSTEM.md` | **own**: the intro sentence of "The builders on the phone", the new section inserted immediately BEFORE `## Core identity`, the stale `features/coach/*` builder rows in "Component patterns" | **own**: ONE new row inserted directly after the "Ordered rows" row of the builders table (touch nothing else) | studio section: add program rows | the "Sortable rows" rule |
| `ARCHITECTURE_PRD.md` §4.2b | **own** (workout editor row) | — (C updates the program row) | **own** (program editor row) | |
| `app/FRONTEND.md`, `docs/superpowers/specs/2026-11-23-digital-coach-design.md` §6.4 | **own** | | `FRONTEND.md` program hook line | |

**JSON merge rule:** `build.json` keys are alphabetical (`about, days, gallery, hub, menu, new,
rows`). B inserts `"programs": {…}` after the closing `},` of `new`; A changes the closing `}` of
`rows` to `},` and appends `"studio": {…}`. The `rows` block separates the two edits, so git merges
them cleanly. Nobody reformats or re-sorts a locale file.

---

# Track A — the studio primitive and the workout studio

Engineer A. Order: A1 → A2 → A3 → A4 → A5 → A6 → A7 → A8 → A9 → A10. A1 is independent and may
ship as its own small PR first (`fix(builder): keep per-set rest`), recommended.

## A1 — Per-set rest is kept (bug fix, spec §9)

**Files:** modify `app/src/lib/prescription.ts`, `app/src/lib/prescription.test.ts`,
`app/src/features/build/workouts/PrescriptionEditor.tsx`,
`app/src/features/build/workouts/WorkoutRowsBuilder.test.tsx` (one new case),
`app/src/locales/{sv,en,fi}/workouts.json`.

- [ ] Write failing tests in `prescription.test.ts`:
  - uniform per-set rest: `{ sets: [{time_s:240, load:{kind:'zone',value:4}, rest_s:180} ×4] }` →
    `rowFromDraft(draftFromRow(row)).prescription` deep-equals the input.
  - varied per-set rest: sets `rest_s` 120/120/180 with row `rest_s: 90` → identical round-trip,
    and `draft.uniform === false`.
  - zone intervals "5 min easy / 30 s hard" ×6 with `rest_s: 0` on every set → identical
    round-trip (one target kind `time_s`, one load kind `zone` → expressible, varied, not `raw`).
  - editing set 1's value on the varied draft and saving keeps every `rest_s`.
  - `validateDraft` returns `'restInvalid'` for a set rest `'1801'` and `'x'`, and for row rest
    `'2000'`; `null` for `''` and `'0'`.
- [ ] `SetDraft` gains `rest: string`; `emptySet()` → `rest: ''`; `setDraftOf` reads
  `rest: str(s.rest_s)`; `sameSet` compares `rest`; `prescriptionFromDraft` writes
  `set.rest_s = int(s.rest)` when `s.rest.trim()` is non-empty; `validateDraft` checks the per-set
  and row rest (integer 0–1800: a `REST_S_MAX = 1800` constant in `prescription.ts` mirroring the server's
  `PRESCRIPTION_LIMITS.restSMax` — do not edit `hooks/useWorkouts.ts`, Track C owns it).
- [ ] `PrescriptionEditor`: in varied mode each set line gets
  `<Field label={t('rows.restAfter')}><NumberInput widthClass="w-[80px]" placeholder={draft.rest_s || '–'} …/></Field>`;
  in uniform mode the template line shows it only when `draft.sets[0].rest.trim() !== ''`. The
  "varied" switch already copies the template — make sure `rest` is copied too (it is, by spread).
  `setCount` growth copies the last set including `rest`.
- [ ] Locales: `workouts.rows.restAfter` "Vila efter" / "Rest after" / "Lepo jälkeen",
  `workouts.rows.restAfterHint` "Tomt = radens vila" / "Empty = the row's rest" / "Tyhjä = rivin
  lepo", `workouts.errors.restInvalid` "Vilan är 0–1800 sekunder." / "Rest is 0–1800 seconds." /
  "Lepo on 0–1800 sekuntia.".
- [ ] `WorkoutRowsBuilder.test.tsx`: a row with per-set rests, open its sheet, change reps, assert
  the harness' latest `rowFromDraft` still carries every `rest_s`.

**Acceptance:** all new tests green; manual check §14.5 of the spec (MCP-written intervals survive
an unrelated edit on the phone page).

## A2 — Row helpers (pure, spec §7)

**Files:** create `app/src/lib/workout-rows.ts`, `app/src/lib/workout-rows.test.ts`; modify
`app/src/features/build/workouts/WorkoutRowsBuilder.tsx` (import `starterDraft` instead of its
local `newDraft`; behaviour identical).

Signatures (load-bearing):

```ts
export function starterDraft(ex: { id: string; name: string; load_type: LoadType }): RowDraft
export function insertAfter(drafts: RowDraft[], anchorKey: string | null, add: RowDraft[]): RowDraft[]
export function isContiguous(drafts: RowDraft[], keys: readonly string[]): boolean
export function moveBlock(drafts: RowDraft[], keys: readonly string[], dir: -1 | 1): RowDraft[]
export function nextFreeGroup(drafts: RowDraft[]): string            // 'A'…'Z', then 'A2', 'B2' …
export function groupAsSuperset(drafts: RowDraft[], keys: readonly string[]): RowDraft[]  // no-op unless ≥2 and contiguous
export function ungroup(drafts: RowDraft[], keys: readonly string[]): RowDraft[]
export function swapExercise(d: RowDraft, ex: { id: string; name: string; load_type: LoadType }): RowDraft
export function removeKeys(drafts: RowDraft[], keys: readonly string[]): { next: RowDraft[]; undo: () => RowDraft[] }
```

- [ ] Tests first (spec §14 list): insert after middle/last/unknown/null; `isContiguous` with
  unordered keys; `moveBlock` up/down/edges/non-contiguous no-op; `nextFreeGroup` with A,C used →
  B, with all 26 → `A2`, case-insensitive (`'a'` counts as A); `groupAsSuperset` gives the new
  letter, and a group left with one row elsewhere is cleared (rows 1–2 in A, group rows 2–3 → row 1
  loses A); `ungroup` clears every row of every touched group; `swapExercise` keeps `key`, `id`,
  `superset_group`, `sets`, `rest_s`, `tempo`, `notes`, `raw`; `removeKeys` + `undo` restores the
  exact order.
- [ ] Implement; move the starter values from `WorkoutRowsBuilder.tsx` lines 148–158 verbatim
  (3 × 10 reps / 30 s / 400 m by load type, `reps_range` 8–12, rest 60).
- [ ] `WorkoutRowsBuilder.test.tsx` passes unchanged.

## A3 — Library data helpers

**Files:** modify `app/src/features/build/exercises/gallery-filter.ts` + `gallery-filter.test.ts`;
create `app/src/features/build/exercises/QuickCreate.tsx` (moved out of `ExerciseGallery.tsx`, with
a `submitLabel` prop so the studio can say "Skapa och lägg till"); modify `ExerciseGallery.tsx`
(import it; no visual change).

- [ ] Test + implement `similarTo(target: Exercise, all: readonly Exercise[]): Exercise[]` (spec
  §6.3.2): same `movement_pattern`, excludes `target.id`, score = 2 × shared primary + 1 × shared
  secondary (a muscle counts once, primary wins), sort by score desc then `name` (`localeCompare
  'sv'`); target without muscles → pattern only, by name.
- [ ] Move `QuickCreate` (no behaviour change); `ExercisesPage.test.tsx` / pick-mode tests stay
  green.

## A4 — Media query, chrome context, studio column

**Files:** create `app/src/lib/use-media-query.ts` (+ `.test.ts`), `app/src/components/shell/chrome.tsx`;
modify `app/src/components/shell/AppShell.tsx` (+ `AppShell.test.tsx`),
`app/src/features/build/BuildLayout.tsx`.

- [ ] `useMediaQuery(query: string): boolean` — `matchMedia` with a `change` listener, `false`
  when `window.matchMedia` is missing (jsdom/SSR → phone). Exports `DESKTOP = '(min-width: 1024px)'`,
  `WIDE = '(min-width: 1280px)'`, `useIsDesktop()`, `useIsWide()`. (Do not refactor
  `usePullToRefresh`/`useTabSwipe` — out of scope.)
- [ ] `chrome.tsx`: `ChromeProvider` (state `{ studio: boolean }`), `useChrome()`, and
  `useStudioChrome(active: boolean)` — sets `studio` in a `useLayoutEffect` while `active`, resets
  on cleanup (so no sidebar flash and no stale flag after navigation).
- [ ] `AppShell`: wrap the tree in `ChromeProvider`; `Sidebar` gets `lg:hidden` when
  `chrome.studio`. `PageColumn` gains `column="studio"`: identical to `build` below `lg`, at `lg`
  `lg:max-w-none lg:px-0 lg:pt-0 lg:pb-0`.
- [ ] `BuildLayout`: `column={useChrome().studio ? 'studio' : 'build'}`.
- [ ] Test (`AppShell.test.tsx`): mock `matchMedia` desktop; a test page calling
  `useStudioChrome(true)` hides the sidebar (`aside` not displayed via class); unmounting it shows
  it again. Existing AppShell cases untouched.

## A5 — `useWorkoutEditor` (extraction, no behaviour change) + keys survive saves

**Files:** create `app/src/features/build/workouts/useWorkoutEditor.ts`; modify
`WorkoutEditorPage.tsx`.

- [ ] Move everything stateful from `EditLoaded` (lines 96–197: mutations, `values`, `drafts`,
  `error`, `rowErrors`, both `useAutosave` engines, `onValues`, `onDrafts`, `flushAll`,
  `onDelete`, `onDuplicate`, `suspendedRef`) into `useWorkoutEditor(workout)` returning those plus
  `status`. `EditLoaded` keeps only the phone JSX and calls the hook. Diff of the JSX: none.
- [ ] Change adoption (spec §10.2): `sr && !d.id ? { ...d, id: sr.id } : d` — keep `key`.
- [ ] Add a test `useWorkoutEditor.test.tsx` (mocked `useReplaceWorkoutRows` resolving with server
  ids): insert a new draft with key `new-1`, flush, assert the draft is `{ key: 'new-1', id: 'r9' }`
  and the second flush sends `id: 'r9'` (no duplicate insert).
- [ ] All existing workout tests green.

## A6 — `StudioFrame` + `StudioContext`

**Files:** create `app/src/features/build/studio/StudioFrame.tsx`, `StudioContext.tsx`,
`StudioFrame.test.tsx`; locales `build.studio.panes.*`.

- [ ] `StudioFrame({ top, left, middle, right, leftRailExtra, forceRightOpen })`: the layout of
  spec §4 — `flex h-[100dvh] flex-col`; top bar slot; three panes with the exact width classes and
  scroller classes of §4.2/§4.3; 52px rails with 44px icon buttons (`aria-expanded`,
  `aria-controls`, `title`); calls `useStudioChrome(true)`.
- [ ] Pane state: `{ left: boolean; right: boolean; last: 'left' | 'right' }`, initial from
  `localStorage['studio.panes']` (try/catch), defaults xl+: both open, lg: right open. Below
  `WIDE`, opening one side closes the other. `forceRightOpen` (empty workout) wins.
- [ ] `StudioContext`: `StudioScope` provider holding `activeEditor: ActiveEditor | null` (set via
  `useRegisterEditor(editor)` in a layout effect) and `libraryMode`:

  ```ts
  interface ActiveEditor {
    insert(ex: Exercise): void              // after the selection's last row, or at the end
    insertAfter(rowKey: string, ex: Exercise): void
    swap(rowKey: string, ex: Exercise): void
    anchorName: string | null               // "Knäböj" for "Läggs in efter Knäböj"
    exerciseIds: ReadonlySet<string>        // "I passet"
    rowName(rowKey: string): string
  }
  type LibraryMode = { kind: 'browse' } | { kind: 'similar' | 'swap'; rowKey: string; exerciseId: string }
  ```
- [ ] Tests: at 1100px (`matchMedia` mock: DESKTOP true, WIDE false) opening the outline closes
  the library and vice versa; at 1300px both stay open; the stored choice is read back;
  `forceRightOpen` opens the library on its rail state; every scroller class has
  `overflow-x-hidden` (covered by `styles.test.ts`).

## A7 — The middle: `RowsPane` + `StudioRow`

**Files:** create `studio/RowsPane.tsx`, `studio/StudioRow.tsx`, `studio/RowsPane.test.tsx`;
locales `build.studio.row.*`, `build.studio.selection.*`, `build.studio.empty.*`.

- [ ] `RowsPane({ editor, workout })` — `editor` is the `useWorkoutEditor` result. Holds
  `RowSelection` (spec §6.4). Renders the sticky selection toolbar and ONE `SortableRows
  tone="soft"` (ids = draft keys; `onReorder` → `onDrafts(next, { structural: true })`). Registers
  the `ActiveEditor` (A6) built from `insertAfter`/`swapExercise` (A2) + `starterDraft`; after an
  insert it selects the new key and `scrollIntoView({ block: 'nearest' })`.
- [ ] `StudioRow`: the compact line per the table in spec §6.2 (each draft shape), `h-10`
  `NumberInput`s writing through `editor.onDrafts(next)` (not structural); unit words are buttons
  that expand the row and focus the kind pills; varied/raw rows show `summarizePrescription` +
  `FACT`; row actions ⇄ / ≈ / ⋯ / ✕ (⋯ = an inline action row: Öppna övningen · Duplicera raden ·
  Flytta upp · Flytta ner); **Mer** renders the existing `PrescriptionEditor` + superset `Input` +
  exercise link + "Med dina värden" guide chips (`guideChips` of the first `coach.steps` entry at
  the row's saved position — only when the row has an `id` and the status is `saved`).
- [ ] Superset rail + caption (`supersetLabels`, consecutive same group → `border-l-[3px]
  border-accent` on the row content; first row's caption "Superset A · N varv").
- [ ] Selection toolbar actions via A2 helpers, all structural; Ta bort keeps `undo` for 6 s
  (`role="status"` line "Borttagen · Ångra").
- [ ] Keyboard table of spec §6.4 (`onKeyDown` on the row's name button and the pane; `/` handled
  in `WorkoutStudio`, A10).
- [ ] Empty state card when `drafts.length === 0`.
- [ ] Tests (desktop mock): typing in sets calls `onDrafts` without `structural`; + via the
  registered editor inserts after the selected row and selects it; Shift-click range +
  Gruppera → both rows share the next free letter; Dela upp; ✕ then Ångra restores order; Esc
  collapses Mer then clears selection; Alt+↓ moves the selected row; a varied row shows its
  summary, a raw row shows "Skriven via API".

## A8 — The right: `LibraryPane`

**Files:** create `studio/LibraryPane.tsx`, `studio/LibraryPane.test.tsx`; locales
`build.studio.library.*`.

- [ ] Header (outside the scroller): `SEARCH` input (id `studio-search`, so `/` can focus it),
  movement pills, **Filter (n)** inline disclosure (load, equipment, video pills — same options as
  `FilterSheet`), the mode header (similar/swap, ✕), the insertion hint ("Läggs in efter
  {{name}}" / "Läggs in sist").
- [ ] List: `filterExercises` (browse) or `similarTo` (similar/swap until "Visa alla"); items per
  spec §6.3 (thumb from `useExerciseImages`, `breakAfterSlash`, meta, "I passet", ▶, + or Byt);
  inline preview (`useExerciseMediaUrls(orgId, id, open)`, `DemoVideo max-w-[220px]`); the dashed
  Skapa row → `QuickCreate submitLabel=…` → insert or swap.
- [ ] Enter in the search adds the first shown result and selects the search text; with no
  result and text → QuickCreate prefilled.
- [ ] No active editor (should not happen in A; a rest day in C) → items disabled with
  `title` = reason, passed in as `disabledReason`.
- [ ] Tests: + calls `activeEditor.insert`; Enter adds the first hit; similar mode lists only the
  same pattern, ranked; swap mode shows Byt and calls `swap`, then returns to browse; Skapa row
  appears only without an exact name; the filter disclosure narrows the list.

## A9 — The left: `WorkoutOutline` + `coach-view.ts`

**Files:** create `studio/WorkoutOutline.tsx`, `studio/coach-view.ts`, `studio/coach-view.test.ts`;
locales `build.studio.outline.*`, `build.studio.totals.*`, `build.studio.warnings.*`.

- [ ] `coach-view.ts` (pure): `warningsByKey(workout: Workout, drafts: RowDraft[]):
  Array<{ key: string; code: string; exercise: string }>` (position → `workout.rows[i].id` →
  draft with that `id`; unknown dropped); `totalsView(coach: CoachScript, rowCount: number)` →
  `{ minutes, sets, exercises, workMinutes }` (minutes = `Math.round(estimated_s / 60)`, min 1 when
  > 0); `equipmentOf(drafts, exercises: Exercise[]): Equipment[]` (distinct, in `EQUIPMENT` order,
  `bodyweight` dropped when anything else is present).
- [ ] Tests for the three (spec §14).
- [ ] `WorkoutOutline({ editor, workout, view, onView, onSelectRow, selectedKeys })`: header tabs
  (Övningar / Om passet), jump list (index · name · A1 · `summarizeTargets` · danger dot for
  `rowErrors[key]`, `bg-rest-ink` dot for warned rows), **Så går passet** (`FACT`s, the "angett"
  line when `est_duration_min` differs > 20 %, dimmed + stale note unless `status === 'saved'`),
  **Utrustning**, **Att se över** (code → `t('build:studio.warnings.<code>', { defaultValue:
  t('build:studio.warnings.unknown') })`, prefixed with the exercise name; click → select + expand
  + focus the rest field for `rest_missing`, the target pills for `timed_exercise_without_time`,
  the notes for `timing_in_notes`, the load pills for `intensity_missing`; hidden while not saved).
- [ ] Left rail extra: the warnings count badge.

## A10 — `WorkoutStudio`, the switch, docs, PR

**Files:** create `studio/WorkoutStudio.tsx`, `studio/WorkoutStudio.test.tsx`; modify
`WorkoutEditorPage.tsx`; docs: `app/DESIGN_SYSTEM.md`, `ARCHITECTURE_PRD.md` (§4.2b workout editor
row), `app/FRONTEND.md`, `docs/superpowers/specs/2026-11-23-digital-coach-design.md` §6.4,
`app/src/locales/GLOSSARY.md`.

- [ ] `WorkoutStudio({ workout, editor })`: `StudioScope` → `StudioFrame` with the top bar
  (BackLink to `/train/build/workouts` honouring `state.from`, the inline name input bound to
  `editor.values.name` → `editor.onValues`, `SaveStatusChip`, ⋯ → the existing menu Sheet with
  Duplicera / Ta bort + inline confirm — move that Sheet JSX into a shared `WorkoutMenuSheet` in
  `workouts/` so phone and studio render the same one), `WorkoutOutline`, middle `view === 'rows'
  ? <RowsPane/> : <AboutPane/>` (the phone's "Om passet" card JSX, extracted to `workouts/WorkoutAbout.tsx`
  and used by both), `LibraryPane`. The middle is wrapped in `<form onBlur={editor.flushAll}
  onSubmit={…}>` like the phone. Global `/` key → open the library and focus `#studio-search`
  (ignored while focus is in an input/textarea/contenteditable).
- [ ] `WorkoutEditorPage` `EditLoaded`: `const editor = useWorkoutEditor(workout)`;
  `useIsDesktop() ? <WorkoutStudio …/> : <phone JSX/>`.
- [ ] Integration test (desktop mock, hooks mocked like `WorkoutRowsBuilder.test.tsx`): the three
  panes render; + adds after the selected row; exactly ONE rows PUT after a + (fake timers) and
  none within 2 s of a keystroke; a warning from a mocked `coach.warnings` renders in Swedish and
  selects its row; the phone layout renders when `matchMedia` is absent.
- [ ] Docs: the DESIGN_SYSTEM section of spec §15 (inserted immediately before `## Core
  identity`), the intro sentence of "The builders on the phone", the stale `features/coach/*`
  builder rows in "Component patterns" pointed at `features/build/*`; ARCHITECTURE_PRD workout
  row ("≥ lg: the workout studio — outline · inline rows · library"); FRONTEND.md
  (`useWorkoutEditor`, `useMediaQuery`, `chrome.tsx`); coach spec §6.4 marked done; glossary.
- [ ] Manual (spec §14 items 1–6): 1024 × 768 / 1280 × 800 / 1440 × 900 with the local test
  account (`gitignored/local-test-account/` in the main folder: login + the reseed script) and the
  long exercise name; per-pane `scrollWidth === clientWidth`; phone 320/375 unchanged; MCP-written
  intervals survive; screenshots in the PR.

**Track A acceptance:** spec G1–G4, G6, G7 hold for workouts; all checks green; Erik has seen the
screenshots.

---

# Track B — duplicate a day, duplicate a week (independent of A)

Engineer B. Works on today's program editor pages (phone and desktop share them until Track C), so
the feature is useful the day it merges and Track C reuses its functions and sheet.

## B1 — Pure functions (spec §8.4)

**Files:** modify `app/src/lib/program-days.ts`, `app/src/lib/program-days.test.ts`.

```ts
/** A copy of the day (fresh key, no id, same workout ref/label/notes/is_optional/translations), right after the original. */
export function duplicateDay(drafts: DayDraft[], key: string): DayDraft[]
/** The days of `week` in array order (= slot order per cell). */
export function weekDays(drafts: DayDraft[], week: number): DayDraft[]
/**
 * Copies every day of week `from` into week `to` (same weekday, same slot order).
 * replace: week `to`'s own days are removed first. append: they stay; the copies follow them in each cell.
 * remap (optional): replaces each copy's workout ref (own copies). from === to → unchanged.
 */
export function copyWeek(drafts: DayDraft[], from: number, to: number, mode: 'replace' | 'append', remap?: (w: DayWorkoutRef) => DayWorkoutRef): DayDraft[]
/** True when `n` more days fit under PROGRAM_LIMITS.daysMax (400). */
export function canAddDays(drafts: DayDraft[], n: number): boolean
```

- [ ] Tests first: `duplicateDay` sequence (copy at index+1, new key, no `id`, same `workout.id`);
  weekly (same cell, the copy is the next slot: `groupByCell` order shows original then copy);
  unknown key → unchanged. `copyWeek` replace (target's old days gone, copies have `week_number
  = to`, no ids, fresh keys), append (old days first in each cell), into an empty/new week, from an
  empty week (unchanged), `from === to` (unchanged), `remap` applied, rest days (no workout)
  copied with their label. `canAddDays` at 399 + 1 true, 400 + 1 false. Weekday/slot order
  preserved.
- [ ] Implement. `newKey` stays the module's own.

## B2 — Duplicera dagen in both day sheets

**Files:** modify `SequenceDaysBuilder.tsx`, `WeeklyGridEditor.tsx` (its `DayEditor`), their
tests; locales `build.programs.duplicateDay`.

- [ ] In the sequence day sheet and the weekly day sheet: a `QUIET_SMALL` full-width
  **Duplicera dagen** between the move buttons and Klar → `onChange(duplicateDay(drafts, key), {
  structural: true })`, then the sheet switches to the copy (`setOpenKey(copy.key)` /
  `setSelectedKey`) so the coach edits the copy. Disabled with a reason when `!canAddDays(drafts,
  1)`.
- [ ] Tests: sequence — open day 2's sheet, Duplicera → 4 days, day 3 has the same title, the
  structural flag was set; weekly — the copy sits in the same cell after the original.

## B3 — Duplicera veckan (`DuplicateWeekSheet`)

**Files:** create `app/src/features/build/programs/DuplicateWeekSheet.tsx`; modify
`WeeklyGridEditor.tsx` (+ test); locales `build.programs.*` (the rest of the keys of spec §13).

- [ ] Entry point: each week gets a quiet 44px **Duplicera veckan** pill — on the phone in the
  week card's header row, at `md+` in the grid's week-label cell under "Vecka N" (icon-only with
  `aria-label` there if the 88px cell is too narrow; check at 768px).
- [ ] `DuplicateWeekSheet({ week, lengthWeeks, drafts, onCancel, onConfirm })` (THE `Sheet`,
  portalled to `<body>`): "Duplicera vecka N"; **Till vecka** `Pills` of every other week plus
  "Ny vecka (L+1)" when `L < 52` (default: N+1, or the new week when N is the last); when the
  target has days: `Segmented tone="inset"` Ersätt / Lägg till (default Ersätt) and the line
  "Vecka M har redan K pass."; `PRIMARY` Duplicera (disabled with the reason when
  `!canAddDays`), `QUIET` Avbryt. `onConfirm({ to, mode, ownCopies })`.
- [ ] `WeeklyGridEditor` confirm: if `to > lengthWeeks` call `onLengthWeeks(to)` FIRST, then
  `onChange(copyWeek(drafts, week, to, mode), { structural: true })` (the days engine flushes the
  meta first — existing behaviour in `ProgramEditorPage`), close the sheet. A week with no days:
  the pill is disabled ("Veckan är tom").
- [ ] Tests: duplicate week 1 → 2 (replace) results in week 2 = copies; to a chosen week with
  append; to the new week calls `onLengthWeeks(L+1)` before `onChange` (assert call order with a
  shared log array); the empty-week pill is disabled.

## B4 — … med egna kopior av passen (existing endpoints only)

**Files:** `DuplicateWeekSheet.tsx`, `WeeklyGridEditor.tsx` (+ test).

- [ ] The sheet's checkbox "Med egna kopior av passen" + hint (spec §8.4).
- [ ] On confirm with `ownCopies`: distinct live workout ids of the week (skip rest days and
  deleted workouts — a deleted workout is copied as a reference, unchanged), then
  **sequentially** `await duplicate.mutateAsync(id)` (`useDuplicateWorkout(orgId)`), showing
  "Kopierar passen … (i av n)" on the button; build `remap` from the answers
  (`{ id, name, est_duration_min, exercise_count, deleted: false }`); then the same path as B3 with
  `remap`.
- [ ] Failure: stop at the first error, do NOT call `onChange`, keep the sheet open with the
  `partialError` text ("{{done}} av {{total}} pass kopierades innan det blev fel. Kopiorna finns
  bland dina pass. Inget ändrades i programmet.") + `apiErrorText`.
- [ ] Tests: the duplicate mock is called once per distinct workout (a workout used twice in the
  week is copied once and both days point at the same copy); the new days reference the copies;
  a rejected second call leaves `onChange` uncalled and shows the partial error.

## B5 — Locales, docs, PR

- [ ] `build.programs.*` in sv/en/fi (insert between `new` and `rows` — see the JSON merge rule),
  glossary row "duplicera / duplicate / monista" appended at the end of the table.
- [ ] `app/DESIGN_SYSTEM.md`: ONE new row directly after the "Ordered rows" row of "The builders on
  the phone" table: "Duplicate | Duplicera dagen in a day's sheet (the copy opens next); Duplicera
  veckan on a week opens THE `Sheet`: target week pills (+ Ny vecka), Ersätt/Lägg till when the
  target has days, Med egna kopior av passen | `programs/DuplicateWeekSheet.tsx`".
- [ ] Manual: on 375px and on a computer, duplicate week 1 → 2 on the demo program; the follower
  plan queue still renders (days PUT re-syncs followers — open Idag as a follower test account if
  one exists, else note it); phone frame check on the new sheet at 320 × 640.
- [ ] PR `feat(programs): duplicate a day and a week` with screenshots.

**Track B acceptance:** spec G5 on today's editor; all checks green.

---

# Track C — the program studio (after A and B are merged)

Engineer C (may be A or B). Rebase on `main` with both merged. Track D may run at the same time:
C must not edit `StudioFrame`, `RowsPane`, `StudioRow`, `LibraryPane` or `SortableRows` (it only
composes them); if C needs a change there, coordinate with D first.

## C1 — `useProgramEditor` + in-flight guard

**Files:** create `programs/useProgramEditor.ts` (+ test); modify `ProgramEditorPage.tsx`,
`app/src/hooks/useWorkouts.ts` (only `mutationKey`).

- [ ] Extract `EditLoaded`'s state and engines (lines 100–233) into `useProgramEditor(program)`
  (incl. `onShare`, `onDelete`, `onDuplicate`, `onLengthWeeks`); no JSX change on the phone.
- [ ] Adoption keeps the day's `key` (`{ ...d, id: sd.id }`), same reasoning as A5 (the selected
  day must survive its save). Test like A5.
- [ ] `useReplaceWorkoutRows`: `mutationKey: ['workout-rows', orgId, workoutId]` (spec §10.4).

## C2 — `ProgramOutline`

**Files:** create `studio/ProgramOutline.tsx` (+ test); locales `build.studio.program.*`.

- [ ] Header: facts (`FACT`s: mode, weeks, day count, Publikt) and the three view buttons (Dagar ·
  Om programmet · Dela).
- [ ] Sequence: `SortableRows tone="soft"` with 56px day rows (spec §8.1), selection
  highlight, row actions Duplicera dagen (B1) and the inline ⋯ (Lägg till vilodag efter · Ta bort),
  footer + Lägg till dag (sets `insertAfter` target + switches the right tab to Pass) and + Vilodag
  (`newRestDraft` after the selection).
- [ ] Weekly: week accordion (open: the selected day's week; state kept in `ProgramStudio`, not
  here, so it survives day switches), seven weekday rows with chips and a dashed + (sets the target
  cell + Pass tab), week ⋯ → Duplicera veckan… (B3's `DuplicateWeekSheet`, B4 included), footer
  week stepper (the existing − / + rule).
- [ ] Tests: selecting a day calls `onSelect(key)`; duplicate day/week produce the B1 results via
  `onDrafts(…, { structural: true })`; + on a cell sets the target and the tab.

## C3 — The middle: `DayPanel` + the day's workout

**Files:** create `studio/DayPanel.tsx`, `studio/ProgramStudio.tsx` (+ test); move
`WeeklyGridEditor`'s `DayEditor` move controls into `programs/DayMoveFields.tsx` and use it in both
places (B owned that file before; C owns it now).

- [ ] `DayPanel`: header card per spec §8.2 (label line, workout name + "Öppna passet",
  `DayFields`, `DayMoveFields` in weekly mode, Duplicera dagen / Ta bort dagen), the shared-workout
  hint + **Gör en egen kopia för den här dagen** (`useDuplicateWorkout` → replace this day's
  `workout` ref → structural days save), rest-day card, deleted-workout card (+ Byt pass → Pass
  tab in "replace" mode).
- [ ] `DayWorkout key={workoutId}`: `useIsMutating({ mutationKey: ['workout-rows', orgId,
  workoutId] })` > 0 → "Sparar …"; else `useWorkout(orgId, workoutId)` → `useWorkoutEditor` →
  `RowsPane` (registers itself as the active editor; A's code, unchanged). The rows form has the
  same `onBlur={flushAll}`.
- [ ] `ProgramStudio`: `StudioScope` → `StudioFrame` (top bar: back to programs, inline program
  name → `onValues`, status = `combineStatus(program status, active workout status)`, ⋯ program
  menu Sheet), left `ProgramOutline`, middle by view (`days` → `DayPanel`; `about` → the phone's
  "Om programmet" card extracted to `programs/ProgramAbout.tsx`; `share` → the share card extracted
  to `programs/ProgramShare.tsx` — phone uses the same two components), right `RightTabs`.
  Selected day: `?day=<id>` search param when the day has an id (survives reload), else in state;
  default = the first day with a workout.
- [ ] Tests: selecting a day shows its workout's rows; a + in the library adds a row to THAT
  workout (rows PUT mock called with the day's workout id); switching day flushes the previous
  editor (one PUT after the switch for a pending edit); the guard shows "Sparar …" while the
  mutation is pending; a rest day disables the Övningar tab with the reason.

## C4 — The right: `RightTabs` + `WorkoutsPane`

**Files:** create `studio/RightTabs.tsx`, `studio/WorkoutsPane.tsx` (+ test).

- [ ] `RightTabs`: Övningar | Pass (40px, `Segmented tone="inset"` look), switching between
  `LibraryPane` (A) and `WorkoutsPane`; the tab can be set from outside (outline + / Byt pass).
- [ ] `WorkoutsPane`: search over `useWorkouts(orgId)`, 64px rows (cover `Thumb shape="wide"`,
  name, `N övn · M min`, +). + → `newWorkoutDraft(w, cell)` inserted after the selected day
  (sequence) or into the target cell (weekly), structural; select it; switch to Övningar. In
  "replace" mode (deleted workout) + replaces the selected day's ref. Last row **Nytt pass
  "<search>"** → `useCreateWorkout(orgId).mutateAsync({ name })` (name = search or `Dag N` /
  `Vecka W · <weekday>`) then the same insert.
- [ ] Tests: + inserts a day after the selected one; Nytt pass creates then inserts and selects;
  replace mode swaps the ref.

## C5 — The switch, docs, PR

- [ ] `ProgramEditorPage`: `useIsDesktop() ? <ProgramStudio/> : <phone JSX/>`.
- [ ] Docs: DESIGN_SYSTEM studio section gets the program rows (outline, day panel, right tabs);
  ARCHITECTURE_PRD program editor row ("≥ lg: the program studio …; Duplicera dagen/veckan on both
  layouts"); FRONTEND.md (`useProgramEditor`).
- [ ] Manual at 1024/1280/1440 with the demo program in both modes (create a weekly copy for the
  test): build a week from zero (Nytt pass → exercises → Duplicera veckan ×3); per-pane no
  sideways scroll; phone unchanged; screenshots.

**Track C acceptance:** spec §8 works end to end at lg+; G5 on the studio; all checks green.

---

# Track D — drag from the library (after A is merged; may run alongside C)

Engineer D. Nice-to-have; click-to-add (A8) is the keyboard and test path and stays.

## D1 — `SortableRows` external context

**Files:** `app/src/components/ui/SortableRows.tsx` (+ test).

- [ ] New optional prop `external?: boolean`: when true, the component renders only its
  `SortableContext` + list (no own `DndContext`; the parent provides one with the same sensors).
  Default false = today's behaviour, byte-identical output.
- [ ] Export `useSortableSensors()` (the existing Pointer 4px / Touch 150 ms / Keyboard set) so
  the parent uses THE same sensors.
- [ ] Test: existing cases unchanged; with `external` inside a test `DndContext` the rows render
  and `onReorder` fires from a simulated `onDragEnd` handler (call the exported pure handler).

## D2 — Shared `DndContext` in the studio

**Files:** `studio/StudioFrame.tsx` (or a new `studio/StudioDnd.tsx` it renders), `LibraryPane.tsx`,
`RowsPane.tsx` (+ tests); locales `build.studio.drag.*`.

- [ ] One `DndContext` around the three panes (sensors from D1, `closestCenter`); `RowsPane`'s
  `SortableRows external`. Library items are `useDraggable({ id: 'lib:' + ex.id, data: {
  exercise } })` on the whole row body (not on + / ▶), `cursor-grab`.
- [ ] Pure `resolveStudioDrop(event, keys)` → `{ kind: 'reorder', next } | { kind: 'insert',
  index, exercise } | null`: a library item over a row key → insert before/after by the pointer's
  half (`over.rect` vs `active.rect` centre); over the list end / empty card → append.
  Unit-tested (no real drag in jsdom).
- [ ] While dragging a library item: a 2px `bg-accent` insertion line in the middle list and a
  `DragOverlay` showing the item's thumb + name (paper, `shadow-dock` — the dock's shadow, the one
  floating-thing shadow we have); drop → `insertAt` (A2's `insertAfter` with the previous key) as a
  structural change, select the new row.
- [ ] Program studio: dropping onto a day in the outline is NOT in scope (spec follow-up 5).
- [ ] DESIGN_SYSTEM "Sortable rows" rule: "…; the studio's library drag shares SortableRows'
  DndContext (`external`) — still dnd-kit, never native DnD".
- [ ] Manual: drag 5 exercises into positions at 1280; reorder still works; keyboard reorder via
  the handle still works; PR with a short screen recording or screenshots.

**Track D acceptance:** a library item dropped between rows 2 and 3 lands there and is saved once.

---

## Merge order and hand-offs

1. **A1** (small fix PR) — any time, first if possible.
2. **A** and **B** in parallel → each its own PR → merged after Erik sees screenshots.
3. **C** (needs A + B) and **D** (needs A) in parallel, disjoint files (C composes A's panes; D
   edits them).
4. After each merge: `git worktree remove ../jt-studio-<x>`, delete the branch; the main folder
   gets the work with the `sync-local` skill. Production deploys only through the
   `deploy-to-production` skill (Worker only; no migration, no secret).
