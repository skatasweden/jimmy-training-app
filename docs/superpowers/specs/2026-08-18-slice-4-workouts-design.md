# Slice 4 — Workouts (pass) — design

Status: built autonomously 2026-08-18 (Erik: "bygg slice 4" — same standing instruction as slice 3:
decide every open question here with its rationale so it can be revisited, never re-derived).
Roadmap row: `docs/ROADMAP.md` slice 4. Hard dependency: slice 3 (exercises) ✅.

## 1. Outcome — what is true when slice 4 is on `main`

**End-to-end locally (workerd + local Supabase):**

1. Jimmy (owner/coach) opens `/o/<orgId>/coach/workouts`, sees the org's workouts as hairline
   rows (name · N övningar · est. duration · tags), searches by name.
2. "Nytt pass" → `/coach/workouts/new`: name (+ optional description, duration, tags). Save →
   `POST /api/workouts/:orgId` → 201 → lands on the builder at `/coach/workouts/<id>`.
3. The **builder** has two parts on one page: the meta form (name, description, est. duration,
   tags — `PATCH`) and the **rows** — an ordered `Rows` list where each row is one exercise from
   the library with a typed prescription. Jimmy adds rows through an inline exercise picker
   (search over the library), reorders them (drag handle + ↑/↓ buttons), groups rows into
   supersets (A/B/C…), edits the prescription inline (sets × target, load kind + value, RPE/RIR,
   rest, tempo, notes; optional per-set variation) and saves the whole list in ONE atomic call
   (`PUT …/rows`). Row ids are stable across saves.
4. "Duplicera" → `POST …/duplicate` → a full copy ("Namn (kopia)") with all rows → lands on it.
5. Soft delete ("Ta bort") hides the workout; rows and history references stay.
6. An **athlete** member can `GET` the list and any workout (rows + prescriptions) — the catalog
   is readable by every member (slice 2 rule) — every mutation answers 403.
7. Cross-org: a member of org A gets 403 on `/api/workouts/<orgB>/…`, a uniform 404 addressing B's
   workout inside A, and 400 (`invalid_exercise`) when planting B's exercise id in A's rows.

**Not in slice 4:** blocks (`blocks` / `source_block_id`, §6 of the domain model), session-indexed
progression (`progression` column is present, unused, exactly like `exercises.code`), athlete-side
rendering (slice 7), favourites (7b), per-set load-*kind* variation in the UI (the schema allows
it; the builder edits one kind per row with per-set values), restore-from-trash.

## 2. Decisions

| # | Decision | Rationale |
|---|---|---|
| D1 | Two tables: `workouts` (org-owned, soft-delete, slug) + `workout_exercises` (hard rows, `ON DELETE CASCADE` from the workout, `position` UNIQUE per workout **DEFERRABLE INITIALLY DEFERRED**) | Domain model §3.2 verbatim; the deferred unique lets one statement renumber positions in any order |
| D2 | Rows are saved as a **whole ordered list** through ONE atomic RPC `workout_replace_rows(p_workout_id, p_org_id, p_rows)` — orchestration only (delete missing → upsert by id → touch `updated_at`). Existing ids are **kept** (upsert), rows without an id get a fresh uuid, ids that do not belong to this workout are refused in TS (400 `invalid_row_id`) AND ignored by the RPC's `ON CONFLICT … WHERE workout_id = p_workout_id` guard | A drag-reorder is one save, not N requests; row ids stay stable so slice 6's `assignment_overrides(workout_exercise_id)` and slice 7 snapshots can reference them; the RPC contains no business rule (validation, caps, exercise binding all live in `server/workout/`) |
| D3 | `prescription` jsonb — typed schema in `server/workout/prescription.ts` designed for the freerider (DOMAIN-MODEL §6): `{ sets: SetTarget[1..50], rest_s?, tempo?, notes? }`, `SetTarget = { reps \| reps_range{min,max} \| time_s \| distance_m (exactly one), load: { kind ∈ kg\|percent_rm\|percent_top_set\|rpe\|rir\|bodyweight\|percent_max_hr\|free, value?, rm_reps? (percent_rm only, default 1), text? (free only) }, rpe?, rir?, rest_s? }` — validated + normalised in TS, DB CHECK only `jsonb_typeof = 'object'` | "Prescriptions are structured, not prose" (CLAUDE.md invariant); the eight load kinds and per-set RPE/RIR/rep-range are what the real programs need (§6); the DB refuses only shape, the server decides |
| D4 | The builder edits **one kind per row** (target kind derived from the exercise's `load_type` by default; load kind chosen with chips) with N uniform sets, plus a "Variera per set" toggle that exposes per-set *values* (target value, load value, RPE, RIR). Anything the UI cannot express (mixed kinds per set) still round-trips untouched through the API | Ships "6×2 @ 85 % 3RM", "3 varv RIR 2,2,1", "4 × 2 min @ RPE 8", "7 × 30 s" today; keeps the schema at the freerider bar; top-set/back-off UI is explicitly "after day 2" (ROADMAP) |
| D5 | `superset_group text NULL` — 1–8 chars `[A-Za-z0-9]`, upper-cased on save. Rows sharing a group alternate (A1/A2 …); the UI labels them `<group><ordinal within group>` | Domain §3.2; the coach types "A" on two rows — no modal, no wizard |
| D6 | Every row's `exercise_id` is bound to the org AND live in ONE query (`org_id = :orgId AND deleted_at IS NULL`, count must match) before the RPC; a soft-deleted exercise already in a workout stays and is rendered faded (`exercise.deleted_at`) | G3 for body-carried ids; a coach retiring an exercise must not silently mutate existing workouts (same integrity stance as the session snapshot) |
| D7 | Duplicate = `duplicateWorkout()` reads the source (rows included) and calls the SAME `createWorkout()` engine with `name = "<name> (kopia)"` (trimmed to 120) and the rows minus ids; rows whose exercise has since been soft-deleted are **not** copied (the row engine binds live exercises only) | ONE write path per capability; a copy is a create, not history |
| D8 | List answers up to 500 rows ordered by name with `q` (name/slug ilike) and `tag` filters; each row carries `exercise_count` (PostgREST `workout_exercises(count)`) — no pagination | Same shape as the exercise list; a coach has dozens of workouts |
| D9 | `progression jsonb NULL` on `workout_exercises` exists from day one, unwritable in slice 4 (not in the row allow-list; the RPC never sets it) | DOMAIN-MODEL §6 asks slices 3–5 to design session-indexed progression in; adding the column now is free and mirrors `exercises.code` |
| D10 | Athletes read (`requireMembership` only); every mutating verb `requireRole('owner','coach')`; every `:workoutId` route chains `requireBoundObject('workout')` | ROADMAP slice 2 rule inherited by 3–5; the same primitives as slice 3 — no new access-control code |
| D11 | Coach UI: `/coach/workouts` (list + search), `/coach/workouts/new` (name form), `/coach/workouts/:workoutId` (`WorkoutMetaFields` + `WorkoutRowsBuilder` inside ONE form with ONE primary "Spara" that PATCHes the meta and PUTs the rows — never two green buttons on a screen). New ui: `NumberInput` (Input recipe with `inputMode`, ≥16 px, `widthClass` for short numbers) — everything else reuses `Rows`, `ChipGroup`, `Segmented`, `Field`, `Textarea`, `Badge`. Drag = native HTML5 drag-and-drop on the row handle; ↑/↓ buttons are the keyboard/touch path and what the tests drive | DESIGN_SYSTEM "Builders are drag-to-reorder `Rows` with inline prescription editors — no modals-in-modals", "one green per screen"; no new dependency for DnD |
| D12 | Slug = `slugify(name, 'workout')` per org, 4-hex suffix on clash; stable across renames | Same helper and rule as organizations/exercises |
| D13 | Reserved words: `est_duration_min` 1–600, `tags` ≤ 20 × ≤ 40 chars, `description` ≤ 4000, rows ≤ 60 per workout, sets ≤ 50 per row, `notes` ≤ 1000, `tempo` ≤ 12 chars `[0-9xX-]`, `rest_s` 0–1800, `time_s` 1–36000, `distance_m` 1–1000000, `reps` 1–999, `rpe` 1–10 (halves), `rir` 0–10, `load.value` ≥ 0 (kg ≤ 1000, percent kinds ≤ 200) | Caps that no real program approaches, cheap to loosen, expensive to have missing |

## 3. Database — `20260818000007_workouts.sql` (dev mode — nothing pushed yet)

```
workouts
  id uuid PK, org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  slug text NOT NULL (slug regex CHECK), name text NOT NULL (1–120), description text NULL (≤4000),
  est_duration_min int NULL CHECK (1..600), tags text[] NOT NULL DEFAULT '{}',
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at, updated_at (trigger set_updated_at), deleted_at timestamptz NULL,
  UNIQUE (org_id, slug)
index workouts_org_live_name_idx (org_id, name) WHERE deleted_at IS NULL

workout_exercises
  id uuid PK, workout_id uuid NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  exercise_id uuid NOT NULL REFERENCES exercises(id) DEFERRABLE INITIALLY DEFERRED
     -- NO ACTION, checked at COMMIT: an exercise in a workout is never hard-deleted on its own, but an
     -- org cascade (exercises AND workouts → rows) commits whatever order the cascades fire in
     -- (a plain NO ACTION failed the org-delete cleanup in tests: the exercises cascade fired first)
  position int NOT NULL CHECK (position >= 0),
  superset_group text NULL CHECK (~ '^[A-Z0-9]{1,8}$'),
  prescription jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof = 'object'),
  progression jsonb NULL CHECK (progression IS NULL OR jsonb_typeof(progression) = 'array'),   -- present, unused (D9)
  created_at, updated_at (trigger),
  UNIQUE (workout_id, position) DEFERRABLE INITIALLY DEFERRED
index workout_exercises_exercise_id_idx (exercise_id)   -- "which workouts use this exercise" (FK side)

RPC workout_replace_rows(p_workout_id uuid, p_org_id uuid, p_rows jsonb) RETURNS boolean
  plpgsql, SET search_path = public, pg_temp, NOT security definer (runs as service_role);
  false when the workout is not a live row of that org; otherwise: lock the workout row,
  DELETE rows whose id is not in p_rows, INSERT … ON CONFLICT (id) DO UPDATE … WHERE
  workout_exercises.workout_id = p_workout_id, touch workouts.updated_at, true.
  REVOKE EXECUTE FROM PUBLIC, anon, authenticated; GRANT service_role.

RLS: workouts SELECT TO authenticated USING (is_org_member(org_id));
     workout_exercises SELECT TO authenticated USING (EXISTS (SELECT 1 FROM workouts w WHERE w.id = workout_id AND is_org_member(w.org_id)))
grants: authenticated SELECT; service_role SELECT, INSERT, UPDATE, DELETE; REVOKE TRUNCATE from anon/authenticated (both tables)
view active_workouts (security_invoker) + GRANT SELECT
```

## 4. Server — `server/workout/` → `/api/workouts`

| Route | Gate | Engine |
|---|---|---|
| `GET /:orgId` (`?q&tag`) | G1 G2 | `read.ts` `listWorkouts` |
| `POST /:orgId` (`{name, description?, est_duration_min?, tags?, rows?}`) | G1 G2 G4 owner/coach G5 G3(rows→exercises) | `create.ts` `createWorkout` |
| `GET /:orgId/:workoutId` | G1 G2 G3 (`requireBoundObject('workout')`) | `read.ts` `readWorkout` (rows embedded, ordered) |
| `PATCH /:orgId/:workoutId` | G1 G2 G3 G4 G5 (`WRITABLE_FIELDS`) | `update.ts` `updateWorkout` |
| `PUT /:orgId/:workoutId/rows` (`{rows:[…]}`) | G1 G2 G3 G4 G5 (row allow-list) G3(rows→exercises, ids→this workout) | `rows.ts` `replaceWorkoutRows` |
| `DELETE /:orgId/:workoutId` | G1 G2 G3 G4 | `update.ts` `softDeleteWorkout` |
| `POST /:orgId/:workoutId/duplicate` | G1 G2 G3 G4 | `duplicate.ts` → `createWorkout` |

- `OBJECT_REGISTRY` gains `workout: { table: 'workouts', orgColumn: 'org_id' }`.
- `validate.ts`: `WRITABLE_FIELDS = ['name','description','est_duration_min','tags']`,
  `normalizeWorkoutInput()` / `normalizeWorkoutPatch()`; `ROW_WRITABLE_FIELDS = ['id','exercise_id',
  'superset_group','prescription']` + `normalizeRows()` (position = array index; ≤ 60 rows; uuid
  shape checks; superset upper-cased).
- `prescription.ts`: `LOAD_KINDS`, `normalizePrescription()` → `{ ok, value } | { ok:false, error }`
  with fixed error identifiers (`invalid_sets`, `invalid_set_target`, `invalid_load`, `invalid_rpe`,
  `invalid_rir`, `invalid_rest`, `invalid_tempo`, `invalid_notes`); an empty/missing prescription
  is refused (`invalid_sets`) — a row without at least one set is meaningless.
- `shared.ts`: `WORKOUT_COLUMNS`, `ROW_SELECT` (rows with an embedded exercise summary
  `{id,name,load_type,movement_pattern,deleted_at}`), `toWorkoutDto()`, `toWorkoutSummaryDto()`.
- Errors are fixed identifiers (G8): `invalid_body`, `invalid_name`, `invalid_description`,
  `invalid_est_duration_min`, `invalid_tags`, `invalid_rows`, `invalid_row_id`, `invalid_exercise`,
  `invalid_superset_group`, the prescription set above, `not_found`, `create_failed`,
  `update_failed`, `rows_failed`, `list_failed`, `slug_conflict`.
- No `user_events` for workout CRUD (business data); `created_by` records the author.

## 5. Frontend

- Hooks `app/src/hooks/useWorkouts.ts`: `useWorkouts(orgId, {q})`, `useWorkout(orgId, id)`,
  `useCreateWorkout`, `useUpdateWorkout`, `useReplaceWorkoutRows`, `useDeleteWorkout`,
  `useDuplicateWorkout`; mirrors of `LOAD_KINDS`, caps and the prescription types. Keys
  `qk.workouts(orgId[, filters])`, `qk.workout(orgId, id)`.
- `app/src/lib/prescription.ts` (frontend-only helpers): `summarizePrescription()` (the one-line
  "3 × 8 @ 80 kg · vila 90 s" text used by list rows and collapsed builder rows),
  `RowDraft` ⇄ API conversion (`draftFromRow`, `rowFromDraft`) so the builder can hold a
  uniform-sets model and expand it on save.
- Pages `features/coach/workouts/`: `WorkoutsPage.tsx` (list + search), `WorkoutEditorPage.tsx`
  (new + edit; edit = `WorkoutMetaFields` + `WorkoutRowsBuilder` in one form), `WorkoutForm.tsx`
  (`WorkoutMetaFields`, `valuesFromWorkout`, `toWorkoutInput`, `validateWorkoutValues`),
  `WorkoutRowsBuilder.tsx` (rows, drag/↑/↓, add via `ExercisePicker`, per-row
  `PrescriptionEditor`), `ExercisePicker.tsx`, `PrescriptionEditor.tsx`. Nav link "Pass" in
  `CoachLayout` between Övningar and Medlemmar.
- New ui `NumberInput`. Locale namespace `workouts` (sv source + en).

## 6. Tests

- `tests/unit/prescription.test.ts` — every target kind, exactly-one rule, load kinds incl.
  `rm_reps` default and `free.text`, RPE halves, caps, tempo regex, unknown keys dropped.
- `tests/unit/workout-validate.test.ts` — allow-lists, tags, duration, rows (position from index,
  cap, superset upper-case, uuid shape).
- `tests/integration/workouts.test.ts` — create (201, slug, defaults, G5 drop), create with rows,
  validation 400s, list + search + tag + count, read with ordered rows + exercise summary, PATCH
  allow-list + slug stable, PUT rows: replace/reorder keeps ids, new rows get ids, foreign row id
  400, foreign/soft-deleted exercise 400, superset + prescription round-trip, duplicate copies rows
  with new ids + "(kopia)", athlete reads but 403 on every mutation, soft delete hides + 404 after
  on every verb, org cascade cleanup.
- `tests/security/cross-org.test.ts` — probes for every `/api/workouts/<orgB>` verb (403), B's
  workout id inside A (404), B's exercise id inside A's rows (400 `invalid_exercise`).
- `tests/security/athlete-scope.test.ts` — athlete 403 on create/patch/rows/delete/duplicate.
- App: `WorkoutsPage.test.tsx` (rows, empty state, search), `WorkoutRowsBuilder.test.tsx` (add
  row from picker, move ↑/↓, superset label, save payload shape), `prescription.test.ts`
  (summary + draft round-trip).

## 7. Docs touched in the same PR

`ARCHITECTURE_PRD.md` (domain, tables, pages, hooks, keys), `docs/ROADMAP.md` (slice 4 ✅),
`docs/DOMAIN-MODEL.md` §3.2 (the load kinds now match §6; `progression` column), `supabase/MIGRATIONS.md`
(baseline list), `PENDING-SECURITY-REVIEW.md` (row + gate report), `app/FRONTEND.md` (hooks table),
`app/DESIGN_SYSTEM.md` (NumberInput, builder pattern reference), `docs/DIRECTORY_STRUCTURE.md`,
`server/middleware/org-access.ts` registry comment.
