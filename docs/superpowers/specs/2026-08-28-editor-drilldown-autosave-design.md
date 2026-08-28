# Editor Drill-Down Navigation + Autosave — Design Proposal

> **Status:** APPROVED (2026-08-28, Erik: "kör på dina förslag"). Decisions locked: **D1** the
> "Spara" button is removed entirely — the status chip replaces it; **D2** the name itself is the
> link (arrow cursor affordance, no pen icon); **D3** the two-tab/two-coach 409 precondition is
> parked as follow-up (§7). Build order per §5, task 1 first.
>
> Originally requested by Erik: from the program editor,
> tap a workout to edit it; from the workout editor, tap an exercise to edit it; and edits must
> save automatically so nothing is lost when you leave a page mid-edit. This document reviews the
> current behavior, proposes a design, and ends with a task-level implementation plan. The detailed
> TDD execution plan is written after the open decisions (§6) are settled.

---

## 1. Current behavior (reviewed 2026-08-28)

### Navigation

- Coach editors are full pages (never modals — a deliberate design rule in the builders):
  `/o/:orgId/coach/exercises/:exerciseId`, `…/workouts/:workoutId`, `…/programs/:programId`
  (`app/src/App.tsx`). Create and edit share the page; create POSTs a minimal record and lands on
  the edit URL.
- **No editor links to another editor.** In the program editor a day's workout name is a plain
  `<span>` (`SequenceDaysBuilder.tsx`) or an expand-toggle button (`WeeklyGridEditor.tsx`); in the
  workout editor a row's exercise name is a plain `<span>` (`WorkoutRowsBuilder.tsx`). To edit the
  workout behind a day you must leave via the sidebar and find it in the list.
- **Back navigation is hardcoded to the list page.** Every editor has a local `BackLink` →
  `href('/coach/<list>')`. There is no breadcrumb, no `navigate(-1)`, no router state passing
  (except the login redirect in `ProtectedRoute.tsx`).

### Saving

- All three editors keep a **local draft** (`useState` seeded from the query, remounted via
  `key={id}`) and one explicit **"Spara"** button. Program save = `PATCH` meta then `PUT /days`
  (full array); workout save = `PATCH` meta then `PUT /rows` (full array); exercise save = one
  `PATCH`.
- The `dirty` flag only renders a text hint. **There is no navigation guard, no `beforeunload`,
  no draft persistence, no autosave anywhere in `app/src`.** Navigating away mid-edit silently
  discards the draft — exactly the failure Erik describes.
- Server facts that shape the design:
  - `PATCH` on programs/workouts/exercises is **genuinely partial** — a single field is a valid
    body (`normalizeProgramPatch` / `normalizeWorkoutPatch` walk `if ('field' in body)`).
  - Days and rows are **atomic full-array replaces** (`program_replace_days` /
    `workout_replace_rows` RPCs — delete missing, upsert by id, insert new).
  - **Every `PUT /days` fans out**: `syncPlansForProgram` rebuilds the plan queue of every
    active/paused assignment (done/skipped items untouched). Autosave frequency on program days
    therefore matters. `PUT /rows` has no such fan-out.
  - **No optimistic concurrency** on these tables (no version/ETag; `plan_version` exists only on
    assignments). Concurrent edits are last-write-wins today.
- The only optimistic-update pattern in the app is `useReorderPlan` (`app/src/hooks/usePlan.ts`)
  — snapshot → `setQueryData` → rollback on error. That is the in-house template to copy.

---

## 2. Proposal A — drill-down navigation

Keep the "builders are pages, never modals" rule. Drill-down is plain navigation plus a smart
back link, which keeps URLs shareable and the mobile behavior obvious.

1. **Program editor → workout.** The workout name in a day (both builders) becomes a `Link` to
   `href('/coach/workouts/' + workoutId)` passing
   `state: { from: { label: program.name, to: '/coach/programs/' + programId } }`.
   The existing expand/edit toggles (day label, notes, optional, reorder) stay as they are —
   the link is only on the workout name, with a small arrow affordance.
2. **Workout editor → exercise.** The exercise name in a row becomes the same kind of `Link` to
   `href('/coach/exercises/' + exerciseId)` with `from` state pointing back to the workout.
3. **Smart back link.** A shared `BackLink` component (`app/src/components/ui/BackLink.tsx`)
   replaces the three local copies: it renders `location.state.from` when present ("← 12 veckors
   uppvärmningsprotokoll") and falls back to the list page otherwise (deep links, reloads —
   router state does not survive a reload, and that is fine: the fallback is always correct).
   Chains work naturally: program → workout → exercise → back lands on the workout with *its*
   `from` still pointing at the program? No — state is per-navigation, so the exercise's back
   goes to the workout, and the workout page re-reads its own `from` from the history entry it
   still sits on. Each hop carries exactly one parent, which is all the chain needs.
4. **No nested routes, no breadcrumb bar** (YAGNI). One parent hop covers the real flows; the
   sidebar still provides absolute navigation.

Why not a side-panel/sheet: `Sheet.tsx` is an athlete-surface pattern; editing a full workout
(rows + prescriptions) in a panel duplicates the whole editor in a second layout and breaks the
one-canonical-implementation rule.

## 3. Proposal B — autosave

Erik's requirement: "om man ändrar ska det automatiskt sparas … om man går vidare in i ett pass
från ett program då får det inte raderats." Autosave replaces the Save button; leaving a page must
never lose an edit.

### 3.1 Cadence — three change classes, three triggers

| Change class | Examples | When it saves |
|---|---|---|
| Structural (click-driven) | add/remove/reorder a day or row, pick a workout/exercise, toggle optional | **Immediately** on the action |
| Meta text fields | name, description, tags, est duration | Debounced **~1 s** after last keystroke, and flushed on blur |
| Day/row text fields | day label/notes, prescription fields | Debounced **~2 s** (each `PUT /days` rebuilds follower queues — keep it off the keystroke path), flushed on blur |

Plus an unconditional **flush on exit**: component unmount (in-app navigation, including the new
drill-down links) and `beforeunload`/`visibilitychange` (tab close, reload) fire a final save of
any pending draft. This is what makes "click into the workout from the program" safe.

### 3.2 One shared engine

`useAutosave` (`app/src/hooks/useAutosave.ts`) — one hook used by all three editors (single
source of truth; no per-editor bespoke timers):

- Input: the current draft, a `serialize` → payload function, a `save(payload)` mutation, a
  validity gate, and the debounce time per change class.
- Behavior: coalesces changes, guarantees ordering (never two in-flight saves; a change during a
  save queues exactly one follow-up), flushes on blur/unmount/`beforeunload`, and exposes
  `status: 'saved' | 'saving' | 'error' | 'offline'` + `retry()`.
- On success it adopts the server DTO into the draft the same way `save()` does today (drafts get
  their server ids, `setQueryData` primes the detail query — reusing the existing invalidation
  pattern in `usePrograms.ts` / `useWorkouts.ts` / `useExercises.ts`).

### 3.3 UI

- The "Spara"-button row is replaced by a quiet **status chip** in the editor header:
  "Sparad ✓" / "Sparar…" / "Kunde inte spara — försök igen" (a button) — Swedish via `t()`,
  English added in the same PR. Paper/ink styling per `DESIGN.md`, no toasts.
- Invalid intermediate input (e.g. a half-typed prescription that does not parse via
  `app/src/lib/prescription.ts`) is **not** saved: the chip shows "Väntar — ogiltigt fält" and the
  last valid state stays on the server. The draft is still protected by the exit flush of the
  *valid* parts plus the navigation guard below.
- **Navigation guard only for the failure case** — *adjusted at build time (2026-08-28)*: the app
  mounts `<BrowserRouter>`, and `useBlocker` requires a data router, so in-app blocking is NOT
  built. What protects the failure case instead: the unmount flush retries the failed save one
  more time on leave, and `beforeunload` shows the browser's native leave dialog while a save is
  dirty or in flight (tab close / reload). A data-router migration + `useBlocker` is parked with
  D3 (§7). During normal operation navigation is never blocked — that is the whole point of
  autosave.

### 3.4 Create flow

Unchanged: `/new` keeps its explicit "Skapa"-submit (a record must exist before PATCH/PUT can
autosave), then lands on the edit URL where autosave takes over. This also matches the invariant
that half-typed new programs should not exist server-side.

### 3.5 Safety review (why autosave is safe here)

- **Athlete history is already protected by the domain invariant**: logged sessions snapshot the
  prescription at start (`prescription_snapshot`), so frequent program/workout writes never
  rewrite what an athlete logged.
- **Plan fan-out**: the 2 s debounce + flush-on-blur keeps `PUT /days` at "a few per editing
  session", not per keystroke. The sync itself is already idempotent and done/skipped-preserving.
- **Concurrency**: last-write-wins already exists today; autosave narrows the window but adds
  many more writes. Two coaches editing the same program simultaneously can interleave. This is
  accepted for now (single-coach reality at Finsk Sisu) and listed as follow-up hardening (§7):
  an `If-Unmodified-Since: updated_at` precondition on PATCH/PUT → 409, mirroring the
  `plan_version` pattern. Decision recorded so it is not re-litigated silently.
- **No new server surface**: everything uses the existing gate-checked routes (G1–G9 unchanged;
  no new authz to review). The only server candidate change is the optional 409 precondition,
  which would go through the access-control gate when built.

---

## 4. File structure

- Create: `app/src/hooks/useAutosave.ts` — the shared engine (§3.2)
- Create: `app/src/components/ui/BackLink.tsx` — smart back link (§2.3)
- Create: `app/src/components/ui/SaveStatusChip.tsx` — status chip (§3.3)
- Modify: `app/src/features/coach/exercises/ExerciseEditorPage.tsx` + `ExerciseForm.tsx` — autosave, chip, shared BackLink
- Modify: `app/src/features/coach/workouts/WorkoutEditorPage.tsx`, `WorkoutRowsBuilder.tsx` — autosave (meta + rows), exercise links, chip, BackLink
- Modify: `app/src/features/coach/programs/ProgramEditorPage.tsx`, `SequenceDaysBuilder.tsx`, `WeeklyGridEditor.tsx` — autosave (meta + days), workout links, chip, BackLink
- Modify: `app/src/locales/sv/{exercises,workouts,programs,common}.json` + `en/…` — new strings, removed "Spara" strings
- Modify: `app/FRONTEND.md`, `ARCHITECTURE_PRD.md` — document the autosave pattern and drill-down
- Tests: `app/src/features/coach/**/*.test.tsx` extensions + `app/src/hooks/useAutosave.test.ts`

## 5. Task-level implementation plan

Order chosen so each PR ships working software and the riskiest shared piece lands first with the
simplest consumer:

1. **`useAutosave` + `SaveStatusChip` + exercise editor converted** (exercise has one PATCH, no
   sub-resources — the cleanest proving ground). Tests: debounce, coalescing, ordering under a
   slow save, flush on unmount/blur, error → chip + retry, invalid gate.
2. **Workout editor**: meta + rows autosave, structural-immediate/text-debounced classes,
   exercise-name links, shared `BackLink` with `from` state. Tests: row edit autosaves; navigating
   to an exercise mid-edit flushes first (regression for Erik's exact scenario); back link label.
3. **Program editor**: meta + days autosave (2 s class), workout-name links in both builders,
   guard (`useBlocker` on error). Test: editing a day label then immediately clicking into the
   workout → the label is on the server when the program is reloaded; weekly grid unaffected.
4. **Docs + polish**: FRONTEND.md autosave section, ARCHITECTURE_PRD page-flow updates, glossary
   check on new strings, remove the now-dead "unsaved" hint strings.

Each task: worktree branch → PR → blocking checks green → merge (fast-lane eligible except the
locale files). Definition of Done per CLAUDE.md applies; no server changes in tasks 1–4.

## 6. Open decisions for Erik

1. **Ta bort "Spara"-knappen helt?** Förslaget: ja — chip ersätter den. Alternativ: behålla en
   manuell "Spara nu" bredvid chippen första tiden.
2. **Länk-beteendet**: räcker "klicka på namnet → navigera, smart tillbaka-länk", eller vill du
   också ha en explicit liten penn-ikon? Förslaget: bara namnet som länk, med pilmarkör.
3. **409-skyddet** (två flikar/coacher samtidigt): bygga direkt i steg 3, eller parkera som
   uppföljning? Förslaget: parkera (§7) — en coach idag.

## 7. Deferred follow-ups (recorded, not built now)

- `If-Unmodified-Since`/`updated_at` precondition on PATCH/PUT days/rows → 409 + "hämta om"-UI.
- Migrate `<BrowserRouter>` → `createBrowserRouter`/`RouterProvider` so `useBlocker` can block
  in-app navigation while a save is failing (see §3.3 adjustment).
- Offline draft persistence (sessionStorage) — only if athletes-on-mobile coaching becomes real.
- List-view cover thumbnails (separate observation from 2026-08-28: program cards render a gray
  placeholder in the list; covers only show on the detail page).
