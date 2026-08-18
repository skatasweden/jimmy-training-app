# Slice 5 — Programs + scheduling — design

Status: built autonomously 2026-08-19 (Erik: "bygg slice 5" — same standing instruction as slices
3 and 4: decide every open question here with its rationale so it can be revisited, never
re-derived; Erik was away, no questions could be asked). Roadmap row: `docs/ROADMAP.md` slice 5.
Hard dependency: slice 4 (workouts) ✅.

## 1. Outcome — what is true when slice 5 is on `main`

**End-to-end locally (workerd + local Supabase):**

1. Jimmy (owner/coach) opens `/o/<orgId>/coach/programs`, sees the org's programs as hairline
   rows (name · mode · N dagar/veckor · Mall), searches by name.
2. "Nytt program" → `/coach/programs/new`: name + **schedule mode** (`Segmented`: Sekvens /
   Veckor) + length in weeks (weekly only). Save → `POST /api/programs/:orgId` → 201 → lands on
   the editor at `/coach/programs/<id>`.
3. The **editor** has two parts on one page: the meta form (name, description, mode — locked once
   the program has days —, length in weeks, "Mall" flag — `PATCH`) and the **days**, edited by
   the ONE editor that matches the mode (DESIGN_SYSTEM: "never show both editors at once"):
   - **sequence** → `SequenceDaysBuilder`: an ordered hairline list ("Dag 1, Dag 2 …"), each day
     is one workout from the org's library OR a rest marker, with optional label / notes /
     "valfritt". Add via an inline workout picker, reorder with drag handle + ↑/↓, remove.
   - **weekly** → `WeeklyGridEditor`: a week × weekday grid (Mån–Sön, ISO 1–7). Each cell lists
     its days; "+" in a cell opens the same inline picker (or adds a rest marker); tapping a day
     opens an inline day editor under the grid (label, notes, valfritt, move to week/weekday,
     remove). "Lägg till vecka" / "Ta bort sista veckan" (only when empty) drive `length_weeks`.
   Both save the whole day list in ONE atomic call (`PUT …/days`). Day ids are stable across
   saves. ONE primary "Spara" PATCHes the meta and PUTs the days.
4. "Duplicera" → `POST …/duplicate` → a full copy ("Namn (kopia)") with all days → lands on it.
5. Soft delete ("Ta bort") hides the program; days stay (slice 6 assignments and slice 7
   sessions will reference them).
6. An **athlete** member can `GET` the list and any program (days + workout summaries) — the
   catalog is readable by every member (slice 2 rule); every mutation answers 403.
7. Cross-org: a member of org A gets 403 on `/api/programs/<orgB>/…`, a uniform 404 addressing
   B's program inside A, and 400 (`invalid_workout`) when planting B's workout id in A's days.

**Not in slice 5:** assignments + "next workout" (slice 6 — `program_assignments`,
`server/program-schedule/next.ts`), phases / per-week parameter tables (`program_phases`, §6),
`placement_hint`, athlete-side rendering (slice 6/7 — `/train/programs`), restore-from-trash,
program import/export.

## 2. Decisions

| # | Decision | Rationale |
|---|---|---|
| D1 | Two tables: `programs` (org-owned, soft-delete, slug, `schedule_mode`, `length_weeks`, `is_template`) + `program_days` (hard rows, `ON DELETE CASCADE` from the program; UNIQUE `(program_id, sequence_index)` and UNIQUE `(program_id, week_number, weekday, slot)` both **DEFERRABLE INITIALLY DEFERRED**) | Domain model §3.3 verbatim; the deferred uniques let one statement renumber/relocate days in any order (a drag-reorder or a cell move is one save) — same trick as `workout_exercises.position` |
| D2 | Days are saved as a **whole list** through ONE atomic RPC `program_replace_days(p_program_id, p_org_id, p_days)` — orchestration only (lock program → delete missing → upsert by id → touch `updated_at`), same shape as `workout_replace_rows`; unknown / foreign day ids are refused in TS (400 `invalid_day_id`) AND ignored by the RPC's `ON CONFLICT … WHERE program_id = p_program_id` guard | One save per edit; day ids stay stable so slice 6 (`program_assignments.cursor` / next-workout) and slice 7 (`workout_sessions.program_day_id`) can reference them; the RPC contains no business rule |
| D3 | **The mode invariant lives in three layers.** (a) DB CHECK on every day row: exactly one shape — `sequence_index NOT NULL AND week_number IS NULL AND weekday IS NULL` OR `sequence_index IS NULL AND week_number NOT NULL AND weekday NOT NULL`. (b) Protection triggers: `program_days_mode_guard` (BEFORE INSERT/UPDATE: the row's shape must match its program's `schedule_mode`) and `programs_mode_lock` (BEFORE UPDATE OF `schedule_mode`: refused while the program has days). (c) Server: `normalizeDays(mode, lengthWeeks, body)` builds only the shape of the program's mode; `updateProgram` answers 409 `mode_locked` on a mode change when days exist. `length_weeks` CHECK: weekly → 1–52, sequence → NULL | "A program has exactly one scheduling mode — never mix" is a CLAUDE.md domain invariant; the DB refuses the mixed shape even if a future engine forgets, the server explains why (409/400), and the trigger is protection (no decision) — the same split as the immutability trigger on sessions. Slice 6 must extend the server lock to "or has assignments" |
| D4 | **Positions are server-owned.** Sequence: `sequence_index = array index + 1`. Weekly: the client sends `week_number` + `weekday` per day and `slot` = the 1-based ordinal of that day among the days sharing its cell, in array order. `week_number` must be ≤ `length_weeks` (400 `invalid_week`), `weekday` 1–7 ISO (400 `invalid_weekday`) | The client never sends positions (slice 4 rule); two workouts on one weekday ("TRX innan eller efter", §6) are two slots, ordered by the coach's list order |
| D5 | A day is a **workout OR a rest marker**: `workout_id NULL` is allowed when the day carries a `label` (e.g. "Vila", "Aktiv vila — promenad"). A day with neither → 400 `invalid_day` | Domain §3.3 "workout may be NULL for a rest day marker"; a marker with no text is meaningless — refuse early |
| D6 | Every non-null `workout_id` is bound to the org AND live in ONE query (`org_id = :orgId AND deleted_at IS NULL`, count must match) before the RPC → else 400 `invalid_workout`; a workout soft-deleted after being planned stays on the day and is rendered faded (`workout.deleted`) | G3 for body-carried ids; a coach retiring a workout must not silently rewrite programs (same integrity stance as slice 4 D6 and the session snapshot) |
| D7 | Duplicate = `duplicateProgram()` reads the source (days included) and calls the SAME `createProgram()` engine with `name = "<name> (kopia)"` (trimmed to 120) and the days minus ids; days whose workout has since been soft-deleted are **not** copied (the day engine binds live workouts only) — a rest marker is copied as-is | ONE write path per capability (slice 4 D7 mirrored) |
| D8 | List answers up to 500 rows ordered by name with `q` (name/slug ilike) and `mode` filters; each row carries `day_count` (PostgREST `program_days(count)`) — no pagination | Same shape as exercises/workouts |
| D9 | `label` (≤ 80), `notes` (≤ 1000) and `is_optional` (default false) exist on `program_days` and are writable from day one; `placement_hint` and `program_phases` are NOT added | §6 asks for optional workouts and notes at every level; label/notes/optional are what the sequence list and the weekly grid need today; phases/hints have no UI yet and are purely additive later |
| D10 | Athletes read (`requireMembership` only); every mutating verb `requireRole('owner','coach')`; every `:programId` route chains `requireBoundObject('program')`; `OBJECT_REGISTRY` gains `program` | ROADMAP slice 2 rule inherited by 3–5; the same primitives — no new access-control code |
| D11 | Coach UI: `/coach/programs` (list + search), `/coach/programs/new` (name + mode + weeks), `/coach/programs/:programId` (`ProgramMetaFields` + `SequenceDaysBuilder` OR `WeeklyGridEditor` inside ONE form with ONE primary "Spara"). Reuses `Rows`, `Segmented`, `Field`, `Textarea`, `NumberInput`, `Badge`, `EmptyState`; new `WorkoutPicker` (the `ExercisePicker` recipe over `useWorkouts`). Drag = native HTML5 DnD on the handle in the sequence builder; ↑/↓ buttons are the keyboard/touch path and what the tests drive. The weekly grid is `grid-cols-7` from `md`, stacked (week heading + weekday rows) below — never a horizontal page scroll | DESIGN_SYSTEM "weekly programs render as a week × weekday grid (hairline cells); sequence programs as ordered Rows. Never show both editors at once", "one green per screen"; no new dependency |
| D12 | Slug = `slugify(name, 'program')` per org, 4-hex suffix on clash; stable across renames | Same helper and rule as organizations/exercises/workouts |
| D13 | Caps: `name` 1–120, `description` ≤ 4000, `length_weeks` 1–52 (weekly; default 4 when omitted on create / mode switch), days ≤ 400 per program, `label` ≤ 80, `notes` ≤ 1000, `sequence_index` ≥ 1, `weekday` 1–7, `slot` ≥ 1 | Caps no real program approaches, cheap to loosen, expensive to have missing |
| D14 | `is_template boolean NOT NULL DEFAULT false` — writable, shown as a "Mall" badge in the list; no behaviour attached in slice 5 (slice 6 may filter the assign picker on it) | Domain §3.3 lists it; a flag is free now and avoids a migration later |
| D15 | Shrinking `length_weeks` below the highest planned week → 400 `invalid_length_weeks` (the UI only offers "remove last week" when that week is empty); a `length_weeks` value on a sequence program → 400 `invalid_length_weeks` | Never orphan planned days silently |
| D16 | The editor saves meta BEFORE days (PATCH then PUT) so "add a week, plan into it" works in one Spara; the UI never lets a mode switch happen once days exist (matches the 409) | Two calls, deterministic order, no client-side transaction needed |

## 3. Database — `20260818000008_programs.sql` (dev mode until its first push; `0001`–`0007` are post-deploy since 2026-08-19)

```
programs
  id uuid PK, org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  slug text NOT NULL (slug regex CHECK), name text NOT NULL (1–120), description text NULL (≤4000),
  schedule_mode text NOT NULL CHECK (IN ('sequence','weekly')),
  length_weeks int NULL CHECK ((schedule_mode='weekly' AND length_weeks BETWEEN 1 AND 52) OR (schedule_mode='sequence' AND length_weeks IS NULL)),
  is_template boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at, updated_at (trigger set_updated_at), deleted_at timestamptz NULL,
  UNIQUE (org_id, slug)
index programs_org_live_name_idx (org_id, name) WHERE deleted_at IS NULL
trigger programs_mode_lock BEFORE UPDATE OF schedule_mode — RAISE when days exist and the mode changes

program_days
  id uuid PK, program_id uuid NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  workout_id uuid NULL REFERENCES workouts(id) DEFERRABLE INITIALLY DEFERRED   -- NO ACTION at COMMIT (slice 4 rationale)
  sequence_index int NULL CHECK (>= 1), week_number int NULL CHECK (>= 1), weekday int NULL CHECK (1..7),
  slot int NOT NULL DEFAULT 1 CHECK (>= 1),
  label text NULL (≤80), notes text NULL (≤1000), is_optional boolean NOT NULL DEFAULT false,
  created_at, updated_at (trigger),
  CHECK shape (D3a),
  UNIQUE (program_id, sequence_index) DEFERRABLE INITIALLY DEFERRED,
  UNIQUE (program_id, week_number, weekday, slot) DEFERRABLE INITIALLY DEFERRED
index program_days_workout_id_idx (workout_id)  -- "which programs use this workout"
trigger program_days_mode_guard BEFORE INSERT OR UPDATE — RAISE unless the shape matches the program's mode

RPC program_replace_days(p_program_id uuid, p_org_id uuid, p_days jsonb) RETURNS boolean
  plpgsql, SET search_path = public, pg_temp, NOT security definer; false when the program is not a
  live row of that org; otherwise lock → delete missing → upsert by id (ON CONFLICT (id) DO UPDATE …
  WHERE program_id = p_program_id) → touch updated_at → true.
  REVOKE EXECUTE FROM PUBLIC, anon, authenticated; GRANT service_role.

RLS: programs SELECT TO authenticated USING (is_org_member(org_id));
     program_days SELECT TO authenticated USING (EXISTS (SELECT 1 FROM programs p WHERE p.id = program_id AND is_org_member(p.org_id)))
grants: authenticated SELECT; service_role SELECT, INSERT, UPDATE, DELETE; REVOKE TRUNCATE from anon/authenticated
view active_programs (security_invoker) + GRANT SELECT
```

## 4. Server — `server/program/` → `/api/programs`

| Route | Gate | Engine |
|---|---|---|
| `GET /:orgId` (`?q&mode`) | G1 G2 | `read.ts` `listPrograms` |
| `POST /:orgId` (`{name, description?, schedule_mode?, length_weeks?, is_template?, days?}`) | G1 G2 G4 owner/coach G5 G3(days→workouts) | `create.ts` `createProgram` |
| `GET /:orgId/:programId` | G1 G2 G3 (`requireBoundObject('program')`) | `read.ts` `readProgram` (days embedded, ordered) |
| `PATCH /:orgId/:programId` | G1 G2 G3 G4 G5 (`WRITABLE_FIELDS`) + mode lock (409) | `update.ts` `updateProgram` |
| `PUT /:orgId/:programId/days` (`{days:[…]}`) | G1 G2 G3 G4 G5 (day allow-list) G3(days→workouts, ids→this program) | `days.ts` `replaceProgramDays` |
| `DELETE /:orgId/:programId` | G1 G2 G3 G4 | `update.ts` `softDeleteProgram` |
| `POST /:orgId/:programId/duplicate` | G1 G2 G3 G4 | `duplicate.ts` → `createProgram` |

- `validate.ts`: `WRITABLE_FIELDS = ['name','description','schedule_mode','length_weeks','is_template']`,
  `normalizeProgramInput()` (mode default `sequence`; weekly without `length_weeks` → 4; sequence
  with `length_weeks` → 400) / `normalizeProgramPatch()` (pure — the mode/length cross-checks that
  need the current row live in `update.ts`); `DAY_WRITABLE_FIELDS = ['id','workout_id','week_number',
  'weekday','label','notes','is_optional']` + `normalizeDays(mode, lengthWeeks, body)` (positions
  per D4; ≤ 400 days; uuid shape checks; D5).
- `shared.ts`: `PROGRAM_COLUMNS`, `DAY_SELECT` (days with an embedded workout summary
  `{id,name,est_duration_min,deleted_at,rows:workout_exercises(count)}`), `toProgramDto()`
  (days sorted by mode), `toProgramSummaryDto()`.
- Errors are fixed identifiers (G8): `invalid_body`, `invalid_name`, `invalid_description`,
  `invalid_schedule_mode`, `invalid_length_weeks`, `invalid_is_template`, `invalid_days`,
  `invalid_day_id`, `invalid_workout`, `invalid_day_shape`, `invalid_week`, `invalid_weekday`,
  `invalid_label`, `invalid_notes`, `invalid_is_optional`, `invalid_day`, `mode_locked` (409),
  `no_valid_fields`, `not_found`, `create_failed`, `update_failed`, `days_failed`, `list_failed`,
  `slug_conflict`.
- No `user_events` for program CRUD (business data); `created_by` records the author.

## 5. Frontend

- Hooks `app/src/hooks/usePrograms.ts`: `usePrograms(orgId, {q, mode})`, `useProgram(orgId, id)`,
  `useCreateProgram`, `useUpdateProgram`, `useReplaceProgramDays`, `useDeleteProgram`,
  `useDuplicateProgram`; `SCHEDULE_MODES`, `PROGRAM_LIMITS`, the DTO types. Keys
  `qk.programs(orgId[, filters])`, `qk.program(orgId, id)`.
- `app/src/lib/program-days.ts` (frontend-only helpers): `DayDraft` ⇄ API (`draftFromDay`,
  `dayFromDraft`, `newWorkoutDraft`, `newRestDraft`), `dayTitle()`, `WEEKDAYS` (ISO 1–7),
  `groupByCell()` for the grid, `maxPlannedWeek()`.
- Pages `features/coach/programs/`: `ProgramsPage.tsx` (list + search), `ProgramEditorPage.tsx`
  (new + edit), `ProgramForm.tsx` (`ProgramMetaFields`, `valuesFromProgram`, `toProgramInput`,
  `validateProgramValues`), `SequenceDaysBuilder.tsx`, `WeeklyGridEditor.tsx`, `DayFields.tsx`
  (label / notes / valfritt shared by both editors), `WorkoutPicker.tsx`. Nav link "Program" in
  `CoachLayout` after Pass. Locale namespace `programs` (sv source + en); `common.nav.programs`.

## 6. Tests

- `tests/unit/program-validate.test.ts` — allow-lists, mode/length defaults + refusals,
  sequence days (index from order, shape refusal, rest marker rule, caps), weekly days (week ≤
  length, weekday range, slot ordinal per cell), `copyName`.
- `tests/integration/programs.test.ts` — create (201, slug, defaults, G5 drop), create weekly with
  days, validation 400s, list + search + mode + count, read with ordered days + workout summary,
  PATCH allow-list + slug stable, mode switch allowed on an empty program / 409 with days,
  length_weeks shrink refused, PUT days: replace/reorder keeps ids, new days get ids, cell slots,
  foreign day id 400, foreign/soft-deleted workout 400, rest marker round-trip, retired workout
  flagged + skipped by duplicate, duplicate copies days with new ids + "(kopia)", athlete reads
  but 403 on every mutation, 401s, soft delete hides + 404 after on every verb, DB trigger refuses
  a mixed-shape row and a mode change with days (direct service-role probe), org cascade cleanup.
- `tests/security/cross-org.test.ts` — probes for every `/api/programs/<orgB>` verb (403), B's
  program id inside A (404), B's workout id inside A's days (400 `invalid_workout`), B's day id
  inside A's program (400 `invalid_day_id`).
- `tests/security/athlete-scope.test.ts` — athlete 403 on create/patch/days/delete/duplicate.
- App: `ProgramsPage.test.tsx` (rows, empty state, search), `SequenceDaysBuilder.test.tsx`
  (add from picker, rest day, move ↑/↓, remove, payload shape), `WeeklyGridEditor.test.tsx`
  (grid renders weeks × 7, add into a cell, select + move day, add/remove week rules),
  `program-days.test.ts` (draft round-trip, cell grouping, titles).

## 7. Docs touched in the same PR

`ARCHITECTURE_PRD.md` (domain, tables, pages, hooks, keys), `docs/ROADMAP.md` (slice 5 ✅),
`docs/DOMAIN-MODEL.md` §3.3 (weekday ISO, slot rule, triggers), `supabase/MIGRATIONS.md`
(baseline list), `PENDING-SECURITY-REVIEW.md` (row + gate report), `app/FRONTEND.md` (hooks
table), `app/DESIGN_SYSTEM.md` (weekly grid + sequence builder references),
`docs/DIRECTORY_STRUCTURE.md`, `server/middleware/org-access.ts` registry comment.
