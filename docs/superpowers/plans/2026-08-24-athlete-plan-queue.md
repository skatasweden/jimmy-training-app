# Athlete Plan Queue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the single-integer cursor on `program_assignments` with a per-athlete plan queue (`assignment_plan_items`) the athlete can reorder, skip and deviate from, on both `sequence` and `weekly` programs, without ever touching the coach's program.

**Architecture:** One new DB table + five orchestration RPCs (all decisions stay in TypeScript); one new server domain `server/assignment-plan/` that owns every plan read/write; the session engine completes plan items instead of moving a cursor; the athlete surface is rebuilt around the queue with two new UI primitives (`Sheet`, `SortableRows`/dnd-kit); `/api/v1` keeps its frozen contract via derived fields.

**Tech Stack:** Postgres (Supabase), Hono on Cloudflare Workers (workerd), React 19 + TanStack Query 5, `@dnd-kit/core` + `@dnd-kit/sortable` + `@dnd-kit/utilities` (NEW dependencies), vitest (workerd pool for server, jsdom for app).

**Spec:** `docs/superpowers/specs/2026-08-23-athlete-plan-queue-design.md` — read it alongside this plan; §1 records every product decision (D1–D6), §8 is the acceptance walk-through.

## Global Constraints

- Migrations are **post-deploy / append-only** (`supabase/MIGRATIONS.md`): ONE new forward migration, never edit files `0001`–`0014`. Spec §6 mandates one migration for table + backfill + column drop (they must be atomic); this deliberately overrides the "one concern per migration" style rule — say so in the migration header.
- Every function pins `SET search_path = public, pg_temp`; every RPC gets `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated; GRANT … TO service_role;` in the same migration; RLS policies use `(select auth.uid())`, never bare `auth.uid()`; explicit table grants section at the end.
- Server code is workerd-only: no Node imports, no `process.env`. Engines take `(supabase: SupabaseClient, orgId: string, …)` and return `{ ok: true, … } | { ok: false; status; error }` — copy the existing convention exactly.
- Authorization: G1–G9 per `docs/security/ACCESS-CONTROL-GATE.md`. All plan routes chain `requireMembership(supabase)` + `requireBoundOwnedObject(supabase, 'assignment', 'assignmentId')`. Item ids are re-bound to the assignment inside the engine (uniform 404). Uniform denials: 403 `{error:'forbidden'}`, 404 `{error:'not_found'}`.
- `/api/v1` is a **frozen contract**: `Assignment.cursor_sequence_index`, `Assignment.schedule`, `Assignment.days` and `POST /sessions` with `program_day_id` must keep working. Changes are additive only; bump `V1_VERSION` `1.0.0 → 1.1.0`.
- Frontend: all UI text via `t()` with Swedish source + English in the same PR; new keys under `queue.*` in `assignments.json` (never overload the existing `plan.*`); locale JSON keys stay **alphabetically sorted** (`npm run lint:locales`). All business reads/writes via `authFetch`/`apiJson`, `orgId` in every query key, `enabled: !!orgId`.
- Athlete surface rules (DESIGN_SYSTEM.md §"athlete", non-negotiable): one primary per screen, ≥44px targets, inputs ≥16px, no horizontal scroll, no modals except the ONE bottom `Sheet`, errors are calm inline sentences, `startBlocked` hides every start when a session is in progress.
- Commits: conventional (`feat|fix|docs|test|chore(scope): message`), each ending with `Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>`.
- Work happens in a worktree (`git worktree add ../jt-plan-queue -b work/athlete-plan-queue origin/main`), dev server on port **5195** (never 5190). Server tests need local Supabase running (`npx supabase start`) and `npx supabase migration up` after Task 1.
- **Do not merge PR 1 until Erik has OK:ed the UI on his phone** (memory rule "Show visual changes locally first"; spec §8 acceptance walk-through).

## Documented deviations from the spec (decided while planning — argue here, not in code comments)

| # | Spec says | Plan does | Why |
|---|---|---|---|
| DV1 | §2.1 terminal guard: a done/skipped row "may not change `position`" | The guard freezes `status` (any change), `workout_id`, `skip_note`, `status_changed_at` — but **not** `position`. The engine is the only writer and always preserves a finished item's **rank** in the total order (tested); the numeric position may shift during 1..N renumbering. | Freezing the integer makes global renumbering impossible: removing/adding planned items must renumber later rows, and finished rows sit between them. Rank-stability is the real invariant; positions stay clean 1..N. |
| DV2 | §2.4 template sync "runs inside the same transaction as the program-days write" | Two steps in one request: `program_replace_days` RPC (unchanged), then per-assignment `plan_apply_items` RPC (atomic per assignment, plan_version-guarded, retried ≤3). A failure after the days write returns 500; the coach saves again and sync is idempotent (recomputed from template state). | New template days get their uuid from `program_replace_days`; TS cannot know those ids before the write, and putting §2.4's positioning logic in SQL would move business logic into the DB (Golden Rule). |
| DV3 | §4.5 `PlanItem.workout.duration_min` | Field is named `est_duration_min` | Every existing workout summary in the codebase (`ProgramDayDto.workout`, `WorkoutSummary`) uses `est_duration_min`; the spec's §4.5 sketch was loose. |
| DV4 | §2.2 "the client sends the version it last saw with `reorder`; a mismatch is 409" | Same, plus: `plan_version` is bumped by a row-level DB trigger on every item INSERT/UPDATE and explicitly inside `plan_apply_items` (covers DELETE). One logical write may bump the version by more than 1 — harmless, the token only needs to change. | A trigger is the fail-safe single source; per-engine manual bumps would eventually be forgotten. |
| DV5 | §3 skip/done on "self or coach" | Engines additionally require the assignment to be `active` (409 `not_active` otherwise) — same rule the old advance had. Reorder/add/remove/move also require `active`. | A paused program should be silent; resuming re-opens all actions. Matches slice-6/7 behavior. |
| DV6 | §4.4 "the nav entry … are a deliverable" | No `nav-tree.ts` entry is added for `CoachAthletePlanPage` — it is parameterized (`…/athletes/:userId/plan/:assignmentId`) and unreachable from a static tree. The "Visa plan" link on `AssignmentRow` is the nav entry. | `nav-tree.ts` holds only static leaves; `CoachSessionPage` (same shape) has no leaf either. |

## File structure (what exists after PR 1)

```
supabase/migrations/20260824000015_athlete_plan_queue.sql   NEW — table, guards, backfill, cursor drop, RPCs

server/assignment-plan/            NEW domain — THE plan engine
  shared.ts        PlanItem row/DTO types, PLAN_ITEM_SELECT, toPlanItemDto, readPlanItemRow
  validate.ts      input normalisers (skip/add/move/reorder), SKIP_NOTE_MAX
  next.ts          computePlan() — pure; the only "what is next" decider
  order.ts         mergeOrder()/insertAfter() — pure total-order helpers (DV1 rank rule lives here)
  read.ts          readPlanItems (batched), readPlan, readSkippedItems, findPlannedItemForDay
  finish.ts        skipPlanItem + completePlanItem  (spec's skip.ts/done.ts folded: one RPC, one result type)
  reorder.ts       reorderPlanItems (409 plan_changed)
  add.ts           addPlanItem
  remove.ts        removePlanItem
  move.ts          movePlanItem (weekly)
  sync.ts          planTemplateSync (pure) + syncPlansForProgram (orchestration)
  routes.ts        /api/assignments/:orgId/:assignmentId/plan/*  (mounted in mountRoutes.ts)

server/assignment/
  advance.ts       DELETED (and its route, and planCursorAdvance)
  create.ts        createAssignment → RPC assignment_create_with_plan
  read.ts          decorate() embeds plan; schedule + cursor become derived (v1 freeze)
  shared.ts        AssignmentDto: + plan, + plan_version; cursor_sequence_index now derived
  routes.ts        advance route removed; GET /:orgId/mine/skipped + GET /:orgId/skipped added

server/session/
  validate.ts      StartInput: {assignment_id, plan_item_id} | {workout_id}
  start.ts         binds the plan item; snapshot.day gains plan_item_id + position
  complete.ts      session_complete RPC finishes the item (no cursor)
  snapshot.ts      Snapshot.day + plan_item_id/position
  shared.ts/read.ts  SESSION columns/DTO + plan_item_id

server/api-v1/
  openapi.ts       cursor_sequence_index deprecated:true; Assignment + plan/plan_version; SessionImport + plan_item_id; V1_VERSION 1.1.0
  routes.ts        POST /sessions resolves program_day_id → plan item

app/src/hooks/useAssignments.ts   Schedule/cursor types out, Plan/PlanItem in; useAdvanceAssignment deleted
app/src/hooks/usePlan.ts          NEW — all plan hooks
app/src/lib/query-keys.ts         qk.plan, qk.skippedItems
app/src/lib/schedule.ts           rewritten: itemName/itemMeta/progressLabel over PlanItem (isDayDone deleted)
app/src/components/ui/Sheet.tsx        NEW — THE bottom overlay (extracted from AppShell MenuSheet)
app/src/components/ui/SortableRows.tsx NEW — THE drag-to-reorder primitive (dnd-kit)
app/src/components/shell/AppShell.tsx  MenuSheet re-uses Sheet
app/src/features/train/plan/           NEW — PlanList, PlanItemPanel, SkipPanel, DoSomethingElseSheet
app/src/features/train/today/TrainHomePage.tsx     rewritten
app/src/features/train/program/TrainProgramPage.tsx rewritten around PlanList
app/src/features/train/history/HistoryPage.tsx      merges skipped rows
app/src/features/coach/athletes/CoachAthletePlanPage.tsx  NEW (+ route + AssignmentRow link)
app/src/locales/sv|en/assignments.json  queue.* keys; sessions.json adjusted
```

PR 2 (separate branch after PR 1 merges): `SequenceDaysBuilder` + `WorkoutRowsBuilder` switch native HTML5 DnD → `SortableRows` (Task 16).

---

### Task 1: The migration — `assignment_plan_items`, guards, RPCs, backfill, cursor drop

**Files:**
- Create: `supabase/migrations/20260824000015_athlete_plan_queue.sql`
- Test: `tests/integration/plan-items-db.test.ts` (direct service-role probes of the triggers)

**Interfaces:**
- Consumes: existing tables `program_assignments`, `program_days`, `programs`, `workouts`, `workout_sessions`; existing functions `set_updated_at()`, `is_org_coach()`, `program_replace_days()`.
- Produces (later tasks rely on these exact names/signatures):
  - table `public.assignment_plan_items`
  - column `public.workout_sessions.plan_item_id uuid`
  - column `public.program_assignments.plan_version integer NOT NULL DEFAULT 1` (and `cursor_sequence_index` GONE)
  - `public.assignment_create_with_plan(p_org_id uuid, p_program_id uuid, p_athlete_user_id uuid, p_assigned_by uuid, p_start_date date, p_notes text) RETURNS uuid`
  - `public.plan_item_finish(p_item_id uuid, p_org_id uuid, p_assignment_id uuid, p_status text, p_skip_note text, p_session_id uuid) RETURNS boolean` — raises `item_not_planned`
  - `public.plan_apply_items(p_assignment_id uuid, p_org_id uuid, p_expected_version integer, p_items jsonb) RETURNS boolean` — raises `plan_changed`
  - `public.plan_autocomplete(p_assignment_id uuid, p_org_id uuid) RETURNS void`
  - `public.session_complete(uuid, uuid, text, numeric, jsonb, uuid)` REPLACED: `p_advance` is now `{item_id, assignment_id}` (tolerant — no raise when the item is not planned)

- [ ] **Step 1: Write the migration**

Create `supabase/migrations/20260824000015_athlete_plan_queue.sql` with exactly this content (read it critically while pasting — it is the heart of the slice):

```sql
-- 20260824000015_athlete_plan_queue.sql
-- Athlete plan queue (spec docs/superpowers/specs/2026-08-23-athlete-plan-queue-design.md §2, §6):
-- the coach's program stays the template; each assignment gets its own item queue. This ONE
-- migration deliberately bundles table + backfill + cursor drop — they must land atomically
-- (the backfill reads cursor_sequence_index moments before dropping it). Forward-only.

-- ── 1. the queue ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.assignment_plan_items (
  id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                     uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  assignment_id              uuid NOT NULL REFERENCES public.program_assignments(id) ON DELETE CASCADE,
  program_day_id             uuid REFERENCES public.program_days(id) ON DELETE SET NULL,
  workout_id                 uuid REFERENCES public.workouts(id) ON DELETE SET NULL,
  position                   integer NOT NULL CHECK (position >= 1),
  scheduled_date             date,
  scheduled_date_overridden  boolean NOT NULL DEFAULT false,
  is_optional                boolean NOT NULL DEFAULT false,
  label                      text CHECK (label IS NULL OR char_length(label) <= 80),
  notes                      text CHECK (notes IS NULL OR char_length(notes) <= 1000),
  status                     text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'done', 'skipped')),
  skip_note                  text CHECK (skip_note IS NULL OR char_length(skip_note) <= 280),
  session_id                 uuid REFERENCES public.workout_sessions(id) ON DELETE SET NULL,
  source                     text NOT NULL DEFAULT 'program' CHECK (source IN ('program', 'athlete', 'coach')),
  status_changed_at          timestamptz,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now(),
  -- status_changed_at exists exactly when the item left 'planned'
  CONSTRAINT assignment_plan_items_status_changed_consistent CHECK (
    (status = 'planned') = (status_changed_at IS NULL)
  ),
  -- a skip note only on a skipped item
  CONSTRAINT assignment_plan_items_skip_note_shape CHECK (skip_note IS NULL OR status = 'skipped'),
  UNIQUE (assignment_id, position) DEFERRABLE INITIALLY DEFERRED
);
COMMENT ON TABLE public.assignment_plan_items IS
  'The athlete''s own queue (spec 2026-08-23 D1): one row per planned item, copied from program_days at assign time, maintained by athlete/coach/template-sync. The coach''s program is the template and is never changed by athlete actions. position = total order 1..N (server-owned; finished items keep their RANK, the number may shift on renumber). workout_id NULL = rest marker. scheduled_date only in weekly mode (trigger).';
COMMENT ON COLUMN public.assignment_plan_items.source IS
  'who put the item in the queue: program (copied/synced from the template), athlete, coach. Only source <> ''program'' rows may be removed; template rows are skipped instead.';

CREATE TRIGGER trg_assignment_plan_items_updated_at
  BEFORE UPDATE ON public.assignment_plan_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- the plan read: "this assignment's items in status/position order"
CREATE INDEX assignment_plan_items_assignment_status_idx ON public.assignment_plan_items (assignment_id, status, position);
-- FK-side indexes (advisor hygiene + sync/backfill joins)
CREATE INDEX assignment_plan_items_program_day_id_idx ON public.assignment_plan_items (program_day_id);
CREATE INDEX assignment_plan_items_session_id_idx ON public.assignment_plan_items (session_id);
CREATE INDEX assignment_plan_items_workout_id_idx ON public.assignment_plan_items (workout_id);
CREATE INDEX assignment_plan_items_org_id_idx ON public.assignment_plan_items (org_id);

-- ── 2. protection triggers ──────────────────────────────────────────────────────────────────
-- Org bind + mode shape + workout bind, one guard (pattern: program_days_mode_guard +
-- program_assignments_program_org_guard). Two hops: item → assignment → program.
CREATE OR REPLACE FUNCTION public.assignment_plan_items_shape_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid;
  v_mode text;
  v_workout_org uuid;
BEGIN
  SELECT a.org_id, p.schedule_mode INTO v_org, v_mode
    FROM public.program_assignments a
    JOIN public.programs p ON p.id = a.program_id
   WHERE a.id = NEW.assignment_id;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'plan_item_orphan' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF v_org <> NEW.org_id THEN
    RAISE EXCEPTION 'plan_item_org_mismatch' USING ERRCODE = 'check_violation';
  END IF;
  IF v_mode = 'weekly' AND NEW.scheduled_date IS NULL THEN
    RAISE EXCEPTION 'plan_item_shape' USING ERRCODE = 'check_violation';
  END IF;
  IF v_mode = 'sequence' AND NEW.scheduled_date IS NOT NULL THEN
    RAISE EXCEPTION 'plan_item_shape' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.workout_id IS NOT NULL THEN
    SELECT org_id INTO v_workout_org FROM public.workouts WHERE id = NEW.workout_id;
    IF v_workout_org IS DISTINCT FROM NEW.org_id THEN
      RAISE EXCEPTION 'plan_item_workout_org_mismatch' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_assignment_plan_items_shape_guard
  BEFORE INSERT OR UPDATE OF assignment_id, org_id, scheduled_date, workout_id ON public.assignment_plan_items
  FOR EACH ROW EXECUTE FUNCTION public.assignment_plan_items_shape_guard();
REVOKE EXECUTE ON FUNCTION public.assignment_plan_items_shape_guard() FROM PUBLIC, anon, authenticated;

-- Terminal guard: done/skipped is history (spec D5 "gjort är gjort"). status may never change
-- again (incl. back to planned), workout_id/skip_note/status_changed_at are frozen. position is
-- NOT frozen (plan DV1): the engine preserves the finished item's RANK while renumbering 1..N.
-- session_id stays cascade-mutable (ON DELETE SET NULL), same reasoning as the sessions guard.
CREATE OR REPLACE FUNCTION public.assignment_plan_items_terminal_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.status <> 'planned' THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.workout_id IS DISTINCT FROM OLD.workout_id
       OR NEW.skip_note IS DISTINCT FROM OLD.skip_note
       OR NEW.status_changed_at IS DISTINCT FROM OLD.status_changed_at THEN
      RAISE EXCEPTION 'plan_item_terminal' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_assignment_plan_items_terminal_guard
  BEFORE UPDATE ON public.assignment_plan_items
  FOR EACH ROW EXECUTE FUNCTION public.assignment_plan_items_terminal_guard();
REVOKE EXECUTE ON FUNCTION public.assignment_plan_items_terminal_guard() FROM PUBLIC, anon, authenticated;

-- Finished items are never hard-deleted directly (history). FK cascades (org / assignment /
-- athlete delete) pass: pg_trigger_depth() >= 2 there. plan_apply_items only deletes 'planned'.
CREATE OR REPLACE FUNCTION public.assignment_plan_items_delete_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.status <> 'planned' AND pg_trigger_depth() = 1 THEN
    RAISE EXCEPTION 'plan_item_terminal' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER trg_assignment_plan_items_delete_guard
  BEFORE DELETE ON public.assignment_plan_items
  FOR EACH ROW EXECUTE FUNCTION public.assignment_plan_items_delete_guard();
REVOKE EXECUTE ON FUNCTION public.assignment_plan_items_delete_guard() FROM PUBLIC, anon, authenticated;

-- ── 3. RLS + grants (SELECT-only for clients; all writes via service_role, like every table) ─
ALTER TABLE public.assignment_plan_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY assignment_plan_items_select_own_or_coach ON public.assignment_plan_items
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.program_assignments a
     WHERE a.id = assignment_plan_items.assignment_id
       AND (a.athlete_user_id = (select auth.uid()) OR public.is_org_coach(a.org_id))
  ));

-- ── 4. workout_sessions gains the item link ─────────────────────────────────────────────────
ALTER TABLE public.workout_sessions
  ADD COLUMN plan_item_id uuid REFERENCES public.assignment_plan_items(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.workout_sessions.plan_item_id IS
  'the queue item this session was started from (NULL for ad hoc). program_day_id stays as the historical template link.';
CREATE INDEX workout_sessions_plan_item_id_idx ON public.workout_sessions (plan_item_id);
-- the active view is SELECT * frozen at creation — re-mint it so plan_item_id shows (covers precedent)
CREATE OR REPLACE VIEW public.active_sessions
WITH (security_invoker = true) AS
  SELECT * FROM public.workout_sessions WHERE deleted_at IS NULL;

-- ── 5. backfill (all assignment statuses — history must read right) ─────────────────────────
-- sequence: one item per day, position = sequence_index, done up to the old cursor.
INSERT INTO public.assignment_plan_items
  (org_id, assignment_id, program_day_id, workout_id, position, is_optional, label, notes, status, status_changed_at, source)
SELECT a.org_id, a.id, d.id, d.workout_id, d.sequence_index, d.is_optional, d.label, d.notes,
       CASE WHEN d.sequence_index <= a.cursor_sequence_index THEN 'done' ELSE 'planned' END,
       CASE WHEN d.sequence_index <= a.cursor_sequence_index THEN COALESCE(a.ended_at, a.updated_at) END,
       'program'
  FROM public.program_assignments a
  JOIN public.programs p ON p.id = a.program_id AND p.schedule_mode = 'sequence'
  JOIN public.program_days d ON d.program_id = p.id AND d.sequence_index IS NOT NULL;

-- weekly: scheduled_date = dateOfCell(start_date, week, weekday) — ISODOW matches the TS 1..7
-- convention exactly (server/program-schedule/next.ts; vectors pinned in tests/unit/schedule-next.test.ts).
INSERT INTO public.assignment_plan_items
  (org_id, assignment_id, program_day_id, workout_id, position, scheduled_date, is_optional, label, notes, status, source)
SELECT a.org_id, a.id, d.id, d.workout_id,
       row_number() OVER (PARTITION BY a.id ORDER BY d.week_number, d.weekday, d.slot),
       (a.start_date - (EXTRACT(ISODOW FROM a.start_date)::int - 1) + ((d.week_number - 1) * 7 + (d.weekday - 1)))::date,
       d.is_optional, d.label, d.notes, 'planned', 'program'
  FROM public.program_assignments a
  JOIN public.programs p ON p.id = a.program_id AND p.schedule_mode = 'weekly'
  JOIN public.program_days d ON d.program_id = p.id AND d.week_number IS NOT NULL;

-- link completed sessions → items (first completed session per (assignment, day) wins; also
-- marks weekly items done). planned → done is a legal transition, so the guards pass.
WITH first_sessions AS (
  SELECT DISTINCT ON (s.assignment_id, s.program_day_id) s.id, s.assignment_id, s.program_day_id, s.completed_at
    FROM public.workout_sessions s
   WHERE s.status = 'completed' AND s.deleted_at IS NULL
     AND s.assignment_id IS NOT NULL AND s.program_day_id IS NOT NULL
   ORDER BY s.assignment_id, s.program_day_id, s.completed_at ASC
)
UPDATE public.assignment_plan_items i
   SET session_id = f.id,
       status = 'done',
       status_changed_at = COALESCE(i.status_changed_at, f.completed_at)
  FROM first_sessions f
 WHERE i.assignment_id = f.assignment_id AND i.program_day_id = f.program_day_id
   AND (i.status = 'planned' OR (i.status = 'done' AND i.session_id IS NULL));

UPDATE public.workout_sessions s
   SET plan_item_id = i.id
  FROM public.assignment_plan_items i
 WHERE i.session_id = s.id;

-- ── 6. the cursor goes away; the version token arrives ──────────────────────────────────────
ALTER TABLE public.program_assignments DROP COLUMN cursor_sequence_index;
ALTER TABLE public.program_assignments ADD COLUMN plan_version integer NOT NULL DEFAULT 1;
COMMENT ON COLUMN public.program_assignments.plan_version IS
  'optimistic-concurrency token for the plan queue: bumped by every assignment_plan_items write (trigger + plan_apply_items). The client sends it with reorder; a mismatch is 409 plan_changed.';
COMMENT ON TABLE public.program_assignments IS
  'athlete ↔ program: start_date (anchors weekly mode to the ISO week containing it), status machine (active ⇄ paused → completed | cancelled, decided in server/assignment/status.ts), plan_version (queue concurrency token). "Next" is derived from assignment_plan_items. Never deleted — terminal statuses are the history.';

-- Every item INSERT/UPDATE bumps the token. SECURITY DEFINER: the trigger also fires inside
-- auth.users delete cascades (sessions → session_id SET NULL) where GoTrue''s role has no grant
-- on program_assignments — the JT-F010 lesson (20260820000014). DELETE paths bump inside
-- plan_apply_items instead (the parent row may be mid-cascade on DELETE).
CREATE OR REPLACE FUNCTION public.assignment_plan_items_version_bump()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.program_assignments SET plan_version = plan_version + 1 WHERE id = NEW.assignment_id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_assignment_plan_items_version_bump
  AFTER INSERT OR UPDATE ON public.assignment_plan_items
  FOR EACH ROW EXECUTE FUNCTION public.assignment_plan_items_version_bump();
REVOKE EXECUTE ON FUNCTION public.assignment_plan_items_version_bump() FROM PUBLIC, anon, authenticated;

-- ── 7. RPCs (orchestration only — every decision is made in server/assignment-plan/*.ts) ────

-- assignment + its initial queue in ONE transaction (replaces the bare insert in create.ts).
-- The one-open partial UNIQUE raises 23505 → TS answers 409 already_assigned.
CREATE OR REPLACE FUNCTION public.assignment_create_with_plan(
  p_org_id uuid, p_program_id uuid, p_athlete_user_id uuid, p_assigned_by uuid, p_start_date date, p_notes text
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_mode text;
BEGIN
  SELECT schedule_mode INTO v_mode
    FROM public.programs
   WHERE id = p_program_id AND org_id = p_org_id AND deleted_at IS NULL;
  IF v_mode IS NULL THEN
    RAISE EXCEPTION 'invalid_program' USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO public.program_assignments (org_id, program_id, athlete_user_id, assigned_by, start_date, notes)
  VALUES (p_org_id, p_program_id, p_athlete_user_id, p_assigned_by, p_start_date, p_notes)
  RETURNING id INTO v_id;

  INSERT INTO public.assignment_plan_items
    (org_id, assignment_id, program_day_id, workout_id, position, scheduled_date, is_optional, label, notes, source)
  SELECT p_org_id, v_id, d.id, d.workout_id,
         CASE WHEN v_mode = 'sequence' THEN d.sequence_index
              ELSE row_number() OVER (ORDER BY d.week_number, d.weekday, d.slot)::integer END,
         CASE WHEN v_mode = 'weekly'
              THEN (p_start_date - (EXTRACT(ISODOW FROM p_start_date)::int - 1) + ((d.week_number - 1) * 7 + (d.weekday - 1)))::date END,
         d.is_optional, d.label, d.notes, 'program'
    FROM public.program_days d
   WHERE d.program_id = p_program_id;

  RETURN v_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.assignment_create_with_plan(uuid, uuid, uuid, uuid, date, text) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.assignment_create_with_plan(uuid, uuid, uuid, uuid, date, text) TO service_role;

-- D4: an assignment completes exactly when the last required item leaves 'planned'.
CREATE OR REPLACE FUNCTION public.plan_autocomplete(p_assignment_id uuid, p_org_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.assignment_plan_items
     WHERE assignment_id = p_assignment_id AND status = 'planned' AND is_optional = false
  ) THEN
    UPDATE public.program_assignments
       SET status = 'completed', ended_at = now()
     WHERE id = p_assignment_id AND org_id = p_org_id AND status = 'active';
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.plan_autocomplete(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.plan_autocomplete(uuid, uuid) TO service_role;

-- planned → done|skipped + auto-complete, ONE transaction. Raises item_not_planned when the
-- guarded UPDATE hits 0 rows (already finished / foreign / missing).
CREATE OR REPLACE FUNCTION public.plan_item_finish(
  p_item_id uuid, p_org_id uuid, p_assignment_id uuid, p_status text, p_skip_note text, p_session_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_status NOT IN ('done', 'skipped') THEN
    RAISE EXCEPTION 'invalid_status' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.assignment_plan_items
     SET status = p_status,
         status_changed_at = now(),
         skip_note = CASE WHEN p_status = 'skipped' THEN p_skip_note END,
         session_id = CASE WHEN p_status = 'done' THEN p_session_id ELSE session_id END
   WHERE id = p_item_id AND org_id = p_org_id AND assignment_id = p_assignment_id AND status = 'planned';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'item_not_planned' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM public.plan_autocomplete(p_assignment_id, p_org_id);
  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.plan_item_finish(uuid, uuid, uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.plan_item_finish(uuid, uuid, uuid, text, text, uuid) TO service_role;

-- whole-list apply (reorder / add / remove / template-sync) — the plan-queue twin of
-- program_replace_days. p_items = the FULL target list, every existing row present:
--   finished rows: {"id": …, "position": n}                      (position update only)
--   planned rows:  {"id": …, "position": n, "program_day_id": …, "workout_id": …,
--                   "scheduled_date": …, "is_optional": …, "label": …, "notes": …, "source": …}
--   new rows:      same as planned but no "id" (fresh uuid)
-- Planned rows missing from the list are deleted. Guarded by plan_version (raise plan_changed);
-- the final row count must equal the list length (second lock against a raced insert).
CREATE OR REPLACE FUNCTION public.plan_apply_items(
  p_assignment_id uuid, p_org_id uuid, p_expected_version integer, p_items jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_version integer;
  v_count integer;
  v_wanted integer;
BEGIN
  SELECT plan_version INTO v_version
    FROM public.program_assignments
   WHERE id = p_assignment_id AND org_id = p_org_id
   FOR UPDATE;
  IF v_version IS NULL THEN
    RETURN false;
  END IF;
  IF v_version <> p_expected_version THEN
    RAISE EXCEPTION 'plan_changed' USING ERRCODE = 'check_violation';
  END IF;

  SET CONSTRAINTS ALL DEFERRED;

  DELETE FROM public.assignment_plan_items i
   WHERE i.assignment_id = p_assignment_id
     AND i.status = 'planned'
     AND NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) r
        WHERE (r ? 'id') AND (r->>'id')::uuid = i.id
     );

  -- finished rows: rank/position only (terminal guard blocks everything else anyway)
  UPDATE public.assignment_plan_items i
     SET position = (r->>'position')::integer
    FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) r
   WHERE (r ? 'id') AND (r->>'id')::uuid = i.id
     AND i.assignment_id = p_assignment_id
     AND i.status <> 'planned';

  -- planned rows: upsert by id; rows without an id are inserted fresh
  INSERT INTO public.assignment_plan_items
    (id, org_id, assignment_id, program_day_id, workout_id, position, scheduled_date, is_optional, label, notes, source)
  SELECT COALESCE((r->>'id')::uuid, gen_random_uuid()),
         p_org_id, p_assignment_id,
         NULLIF(r->>'program_day_id', '')::uuid,
         NULLIF(r->>'workout_id', '')::uuid,
         (r->>'position')::integer,
         NULLIF(r->>'scheduled_date', '')::date,
         COALESCE((r->>'is_optional')::boolean, false),
         NULLIF(r->>'label', ''),
         NULLIF(r->>'notes', ''),
         COALESCE(NULLIF(r->>'source', ''), 'program')
    FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) r
   WHERE COALESCE(NULLIF(r->>'status', ''), 'planned') = 'planned'
  ON CONFLICT (id) DO UPDATE
     SET program_day_id = EXCLUDED.program_day_id,
         workout_id     = EXCLUDED.workout_id,
         position       = EXCLUDED.position,
         scheduled_date = EXCLUDED.scheduled_date,
         is_optional    = EXCLUDED.is_optional,
         label          = EXCLUDED.label,
         notes          = EXCLUDED.notes
   WHERE public.assignment_plan_items.assignment_id = p_assignment_id
     AND public.assignment_plan_items.status = 'planned';

  SELECT count(*) INTO v_count FROM public.assignment_plan_items WHERE assignment_id = p_assignment_id;
  SELECT count(*) INTO v_wanted FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb));
  IF v_count <> v_wanted THEN
    RAISE EXCEPTION 'plan_changed' USING ERRCODE = 'check_violation';
  END IF;

  -- covers the delete-only path (the AFTER trigger only fires on INSERT/UPDATE)
  UPDATE public.program_assignments SET plan_version = plan_version + 1 WHERE id = p_assignment_id;
  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.plan_apply_items(uuid, uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.plan_apply_items(uuid, uuid, integer, jsonb) TO service_role;

-- ── 8. session_complete: the cursor UPDATE becomes an item finish ────────────────────────────
-- Same signature (no DROP needed). p_advance is now NULL or {item_id, assignment_id} — computed
-- by server/session/complete.ts. TOLERANT: if the item is no longer planned (skipped meanwhile,
-- resynced away) the session still completes — a logged workout must never be lost to a race.
CREATE OR REPLACE FUNCTION public.session_complete(
  p_session_id uuid, p_org_id uuid, p_athlete_notes text, p_rpe numeric, p_advance jsonb, p_supersedes uuid
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_athlete uuid;
  v_item uuid;
BEGIN
  UPDATE public.workout_sessions
     SET status = 'completed', completed_at = now(), athlete_notes = p_athlete_notes, rpe_session = p_rpe
   WHERE id = p_session_id AND org_id = p_org_id AND status = 'in_progress' AND deleted_at IS NULL
   RETURNING athlete_user_id INTO v_athlete;
  IF v_athlete IS NULL THEN
    RAISE EXCEPTION 'session_not_in_progress' USING ERRCODE = 'check_violation';
  END IF;

  IF p_advance IS NOT NULL AND jsonb_typeof(p_advance) = 'object' THEN
    UPDATE public.assignment_plan_items
       SET status = 'done', status_changed_at = now(), session_id = p_session_id
     WHERE id = (p_advance->>'item_id')::uuid
       AND org_id = p_org_id
       AND assignment_id = (p_advance->>'assignment_id')::uuid
       AND status = 'planned'
     RETURNING id INTO v_item;
    IF v_item IS NOT NULL THEN
      PERFORM public.plan_autocomplete((p_advance->>'assignment_id')::uuid, p_org_id);
    END IF;
  END IF;

  IF p_supersedes IS NOT NULL THEN
    UPDATE public.workout_sessions
       SET deleted_at = now()
     WHERE id = p_supersedes AND org_id = p_org_id AND athlete_user_id = v_athlete AND deleted_at IS NULL;
  END IF;

  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.session_complete(uuid, uuid, text, numeric, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.session_complete(uuid, uuid, text, numeric, jsonb, uuid) TO service_role;

-- ── table grants (supabase/MIGRATIONS.md "Explicit table grants") ───────────────────────────
GRANT SELECT                         ON public.assignment_plan_items TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.assignment_plan_items TO service_role;
REVOKE TRUNCATE ON public.assignment_plan_items FROM anon, authenticated;
```

- [ ] **Step 2: Apply the migration and lint it**

Run: `npx supabase migration up`
Expected: applies cleanly.
Run: `npx supabase db lint --fail-on error`
Expected: no errors (warnings at zero is the bar — fix any advisor finding now).

- [ ] **Step 3: Write the failing DB-trigger tests**

Create `tests/integration/plan-items-db.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

const P = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }
const post = (path: string, token: string | null, body?: unknown) => api('POST', path, token, body)

/**
 * DB-layer protection for the plan queue (spec §2.1): shape guard (weekly needs a date, sequence
 * must not have one), org guards, terminal immutability, no direct hard delete of history, and
 * the plan_version bump trigger. Probed with the service role — exactly what the guards defend
 * against (a buggy engine write).
 */
describe('assignment_plan_items — DB protection', () => {
  let owner: TestUser, alva: TestUser
  let orgId: string
  let passA: string
  let seqAssignment: string
  let seqItems: Array<{ id: string; position: number; status: string }>
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    ;[owner, alva] = await Promise.all([createTestUser('pidb-owner', 'Jimmy'), createTestUser('pidb-alva', 'Alva')])
    orgId = (await createOrgAs(owner, `PlanDb ${stamp}`)).id
    await addMember(orgId, alva.id, 'athlete')
    const ex = ((await (await post(`/api/exercises/${orgId}`, owner.token, { name: 'Knäböj' })).json()) as { id: string }).id
    passA = ((await (await post(`/api/workouts/${orgId}`, owner.token, { name: 'Pass A', rows: [{ exercise_id: ex, prescription: P }] })).json()) as { id: string }).id
    const prog = ((await (await post(`/api/programs/${orgId}`, owner.token, { name: 'Grund', days: [{ workout_id: passA }, { workout_id: passA }] })).json()) as { id: string }).id
    const asg = (await (await post(`/api/assignments/${orgId}`, owner.token, { program_id: prog, athlete_user_id: alva.id })).json()) as { id: string }
    seqAssignment = asg.id
    const { data } = await admin.from('assignment_plan_items').select('id, position, status').eq('assignment_id', seqAssignment).order('position')
    seqItems = data as typeof seqItems
  })
  afterAll(async () => {
    await deleteOrg(orgId)
    await Promise.all([owner, alva].map((u) => deleteTestUser(u.id)))
  })

  it('assignment create copied the days into the queue (positions 1..N, planned, source=program)', () => {
    expect(seqItems.map((i) => i.position)).toEqual([1, 2])
    expect(seqItems.every((i) => i.status === 'planned')).toBe(true)
  })

  it('shape guard: a sequence item may not carry a scheduled_date', async () => {
    const r = await admin.from('assignment_plan_items').update({ scheduled_date: '2026-08-24' }).eq('id', seqItems[0].id)
    expect(r.error?.message ?? '').toContain('plan_item_shape')
  })

  it('org guard: an item bound to a foreign org / foreign workout is refused', async () => {
    const other = await createOrgAs(owner, `PlanDb B ${stamp}`)
    const cross = await admin.from('assignment_plan_items').insert({ org_id: other.id, assignment_id: seqAssignment, position: 99 })
    expect(cross.error?.message ?? '').toContain('plan_item_org_mismatch')
    await deleteOrg(other.id)
  })

  it('plan_version bumps on every item write; terminal guard freezes a finished item; history refuses direct DELETE', async () => {
    const before = (await admin.from('program_assignments').select('plan_version').eq('id', seqAssignment).single()).data as { plan_version: number }
    const fin = await admin.rpc('plan_item_finish', {
      p_item_id: seqItems[0].id, p_org_id: orgId, p_assignment_id: seqAssignment,
      p_status: 'skipped', p_skip_note: 'Sjuk', p_session_id: null,
    })
    expect(fin.error).toBeNull()
    const after = (await admin.from('program_assignments').select('plan_version').eq('id', seqAssignment).single()).data as { plan_version: number }
    expect(after.plan_version).toBeGreaterThan(before.plan_version)

    // skipped may never become done/planned again, and its note is frozen
    const back = await admin.from('assignment_plan_items').update({ status: 'planned', status_changed_at: null }).eq('id', seqItems[0].id)
    expect(back.error?.message ?? '').toContain('plan_item_terminal')
    const flip = await admin.from('assignment_plan_items').update({ status: 'done' }).eq('id', seqItems[0].id)
    expect(flip.error?.message ?? '').toContain('plan_item_terminal')
    // …but a position move (renumbering, DV1) passes
    const move = await admin.from('assignment_plan_items').update({ position: 9 }).eq('id', seqItems[0].id)
    expect(move.error).toBeNull()
    const del = await admin.from('assignment_plan_items').delete().eq('id', seqItems[0].id)
    expect(del.error?.message ?? '').toContain('plan_item_terminal')
  })

  it('plan_item_finish refuses a non-planned item (item_not_planned) and auto-completes on the last required item', async () => {
    const again = await admin.rpc('plan_item_finish', {
      p_item_id: seqItems[0].id, p_org_id: orgId, p_assignment_id: seqAssignment,
      p_status: 'done', p_skip_note: null, p_session_id: null,
    })
    expect(again.error?.message ?? '').toContain('item_not_planned')
    const last = await admin.rpc('plan_item_finish', {
      p_item_id: seqItems[1].id, p_org_id: orgId, p_assignment_id: seqAssignment,
      p_status: 'done', p_skip_note: null, p_session_id: null,
    })
    expect(last.error).toBeNull()
    const a = (await admin.from('program_assignments').select('status, ended_at').eq('id', seqAssignment).single()).data as { status: string; ended_at: string | null }
    expect(a.status).toBe('completed')
    expect(a.ended_at).not.toBeNull()
  })

  it('plan_apply_items: stale version raises plan_changed', async () => {
    const r = await admin.rpc('plan_apply_items', { p_assignment_id: seqAssignment, p_org_id: orgId, p_expected_version: 0, p_items: [] })
    expect(r.error?.message ?? '').toContain('plan_changed')
  })
})
```

Note: this test file exercises `assignment_create_with_plan` indirectly through `POST /api/assignments` — that engine change lands in Task 3, so **two tests here will fail until Task 3** (`copied the days into the queue` finds 0 items). That is expected TDD order: run the suite now to see the exact failures, then park this file until Task 3 makes it green. The pure-trigger tests (shape/org guards probed via direct inserts) can be made independent by inserting items with `admin` first if you prefer — do that if you want green earlier: insert two rows directly with `admin.from('assignment_plan_items').insert({...position:1...})` instead of relying on the route.

Run: `npx vitest run tests/integration/plan-items-db.test.ts`
Expected: FAIL (0 items copied — engine not switched yet). Guard assertions that use direct service-role writes PASS.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20260824000015_athlete_plan_queue.sql tests/integration/plan-items-db.test.ts
git commit -m "feat(db): assignment_plan_items — the athlete plan queue, guards, RPCs, backfill, cursor drop"
```

---

### Task 2: The pure plan engine — types, `computePlan()`, order helpers

**Files:**
- Create: `server/assignment-plan/shared.ts`
- Create: `server/assignment-plan/next.ts`
- Create: `server/assignment-plan/order.ts`
- Create: `server/assignment-plan/validate.ts`
- Test: `tests/unit/plan-next.test.ts`, `tests/unit/plan-order.test.ts`

**Interfaces:**
- Consumes: `ScheduleMode` from `server/program/validate.js`; `coverUrlOf` from `server/workout/shared.js`; `MediaObject` from `server/media/engine.js`.
- Produces (used by Tasks 3–7):
  - `PlanItemStatus = 'planned' | 'done' | 'skipped'`, `PlanItemSource = 'program' | 'athlete' | 'coach'`
  - `PlanItemRowRecord` (raw row incl. workout embed), `PlanItemDto`, `PLAN_ITEM_SELECT`, `toPlanItemDto(row, urls)`
  - `PlanDto` and `computePlan(mode: ScheduleMode, planVersion: number, items: PlanItemDto[], date: string): PlanDto`
  - `mergeOrder(items: Array<{id: string; position: number; status: PlanItemStatus}>, orderedPlannedIds: string[]): string[] | null` (null = id set mismatch)
  - `insertAt(orderedIds: string[], newId: string, afterId: string | null): string[]`
  - `normalizeSkip`, `normalizeAdd`, `normalizeMove`, `normalizeReorder`, `SKIP_NOTE_MAX = 280`

- [ ] **Step 1: Write the failing unit tests**

Create `tests/unit/plan-next.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { computePlan } from '../../server/assignment-plan/next'
import type { PlanItemDto } from '../../server/assignment-plan/shared'

const item = (over: Partial<PlanItemDto>): PlanItemDto => ({
  id: crypto.randomUUID(), position: 1, status: 'planned', source: 'program',
  program_day_id: null, workout: { id: 'w1', name: 'Pass A', est_duration_min: 45, exercise_count: 3, deleted: false, cover_url: null },
  label: null, notes: null, is_optional: false,
  scheduled_date: null, scheduled_date_overridden: false,
  skip_note: null, session_id: null, status_changed_at: null, ...over,
})

describe('computePlan — sequence', () => {
  it('next = first planned required by position; optional never next; done/skipped grouped into finished (newest first)', () => {
    const items = [
      item({ id: 'a', position: 1, status: 'done', status_changed_at: '2026-08-20T10:00:00Z' }),
      item({ id: 'b', position: 2, status: 'skipped', skip_note: 'Sjuk', status_changed_at: '2026-08-21T10:00:00Z' }),
      item({ id: 'opt', position: 3, is_optional: true }),
      item({ id: 'c', position: 4 }),
      item({ id: 'd', position: 5 }),
    ]
    const p = computePlan('sequence', 7, items, '2026-08-24')
    expect(p.plan_version).toBe(7)
    expect(p.phase).toBe('active')
    expect(p.next?.id).toBe('c')
    expect(p.today.map((i) => i.id)).toEqual(['c'])
    expect(p.upcoming.map((i) => i.id)).toEqual(['d'])
    expect(p.optional.map((i) => i.id)).toEqual(['opt'])
    expect(p.finished.map((i) => i.id)).toEqual(['b', 'a'])
    expect(p.done_count).toBe(1)
    expect(p.skipped_count).toBe(1)
    expect(p.total_required).toBe(4)
    expect(p.next_date).toBeNull()
  })

  it('ended exactly when no planned required item is left; optional planned items do not hold it open', () => {
    const p = computePlan('sequence', 1, [
      item({ id: 'a', position: 1, status: 'done', status_changed_at: '2026-08-20T10:00:00Z' }),
      item({ id: 'opt', position: 2, is_optional: true }),
    ], '2026-08-24')
    expect(p.phase).toBe('ended')
    expect(p.next).toBeNull()
    expect(p.optional).toHaveLength(1)
  })

  it('zero items → ended with total_required 0 (the client renders noPlan on that)', () => {
    const p = computePlan('sequence', 1, [], '2026-08-24')
    expect(p.phase).toBe('ended')
    expect(p.total_required).toBe(0)
  })
})

describe('computePlan — weekly', () => {
  const wk = (id: string, pos: number, date: string, over: Partial<PlanItemDto> = {}) =>
    item({ id, position: pos, scheduled_date: date, ...over })

  it('next = first planned required with date ≤ today (a past unplayed item stays next — no auto-skip)', () => {
    const p = computePlan('weekly', 1, [
      wk('mon', 1, '2026-08-17'),
      wk('thu', 2, '2026-08-20'),
      wk('nextmon', 3, '2026-08-24'),
    ], '2026-08-21')
    expect(p.phase).toBe('active')
    expect(p.next?.id).toBe('mon') // överdue, still next
    expect(p.next_date).toBe('2026-08-17')
    expect(p.upcoming.map((i) => i.id)).toEqual(['thu', 'nextmon'])
  })

  it('before the first date: phase upcoming, next = the earliest future item; today lists items dated today', () => {
    const p = computePlan('weekly', 1, [wk('a', 1, '2026-09-01'), wk('b', 2, '2026-09-03')], '2026-08-24')
    expect(p.phase).toBe('upcoming')
    expect(p.next?.id).toBe('a')
    expect(p.next_date).toBe('2026-09-01')
    const t = computePlan('weekly', 1, [wk('a', 1, '2026-08-24')], '2026-08-24')
    expect(t.today.map((i) => i.id)).toEqual(['a'])
    expect(t.phase).toBe('active')
  })
})
```

Create `tests/unit/plan-order.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { insertAt, mergeOrder } from '../../server/assignment-plan/order'

const row = (id: string, position: number, status: 'planned' | 'done' | 'skipped' = 'planned') => ({ id, position, status })

describe('mergeOrder — finished items keep their RANK (plan DV1)', () => {
  it('re-slots planned items in the requested order around fixed finished ranks', () => {
    const items = [row('d1', 1, 'done'), row('p1', 2), row('s1', 3, 'skipped'), row('p2', 4), row('p3', 5)]
    // athlete drags p3 before p1
    expect(mergeOrder(items, ['p3', 'p1', 'p2'])).toEqual(['d1', 'p3', 's1', 'p1', 'p2'])
  })
  it('null on an id-set mismatch (stale client list) — missing, extra or finished ids', () => {
    const items = [row('d1', 1, 'done'), row('p1', 2), row('p2', 3)]
    expect(mergeOrder(items, ['p1'])).toBeNull()               // missing p2
    expect(mergeOrder(items, ['p1', 'p2', 'x'])).toBeNull()    // unknown id
    expect(mergeOrder(items, ['p1', 'd1', 'p2'])).toBeNull()   // finished id in the planned list
    expect(mergeOrder(items, ['p1', 'p1', 'p2'])).toBeNull()   // duplicate
  })
})

describe('insertAt', () => {
  it('inserts after the anchor, or at the end without one / with an unknown one', () => {
    expect(insertAt(['a', 'b', 'c'], 'x', 'a')).toEqual(['a', 'x', 'b', 'c'])
    expect(insertAt(['a', 'b'], 'x', null)).toEqual(['a', 'b', 'x'])
    expect(insertAt(['a', 'b'], 'x', 'nope')).toEqual(['a', 'b', 'x'])
  })
})
```

Run: `npx vitest run tests/unit/plan-next.test.ts tests/unit/plan-order.test.ts`
Expected: FAIL — modules do not exist.

- [ ] **Step 2: Write `server/assignment-plan/shared.ts`**

```ts
/**
 * Row shapes + the ONE DTO for plan items (spec §2.1, §4.5). Every engine in this folder answers
 * these; the read side signs workout covers once per request (signCovers) exactly like programs.
 */
import type { MediaObject } from '../media/engine.js'
import { coverUrlOf } from '../workout/shared.js'

export type PlanItemStatus = 'planned' | 'done' | 'skipped'
export type PlanItemSource = 'program' | 'athlete' | 'coach'

export const PLAN_ITEM_SELECT =
  'id, org_id, assignment_id, program_day_id, workout_id, position, scheduled_date, scheduled_date_overridden, is_optional, label, notes, status, skip_note, session_id, source, status_changed_at, created_at, updated_at, workout:workouts(id, name, est_duration_min, deleted_at, cover, rows:workout_exercises(count))'

export interface PlanItemWorkoutEmbed {
  id: string
  name: string
  est_duration_min: number | null
  deleted_at: string | null
  cover?: MediaObject | null
  rows?: Array<{ count: number }> | null
}

export interface PlanItemRowRecord {
  id: string
  org_id: string
  assignment_id: string
  program_day_id: string | null
  workout_id: string | null
  position: number
  scheduled_date: string | null
  scheduled_date_overridden: boolean
  is_optional: boolean
  label: string | null
  notes: string | null
  status: PlanItemStatus
  skip_note: string | null
  session_id: string | null
  source: PlanItemSource
  status_changed_at: string | null
  created_at: string
  updated_at: string
  /** PostgREST embeds a single object for a to-one FK (may come back as an array). */
  workout: PlanItemWorkoutEmbed | PlanItemWorkoutEmbed[] | null
}

export interface PlanItemDto {
  id: string
  position: number
  status: PlanItemStatus
  source: PlanItemSource
  program_day_id: string | null
  workout: { id: string; name: string; est_duration_min: number | null; exercise_count: number; deleted: boolean; cover_url: string | null } | null
  label: string | null
  notes: string | null
  is_optional: boolean
  scheduled_date: string | null
  scheduled_date_overridden: boolean
  skip_note: string | null
  session_id: string | null
  status_changed_at: string | null
}

const NO_URLS: ReadonlyMap<string, string> = new Map()

function one<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null
  return v ?? null
}

export function toPlanItemDto(row: PlanItemRowRecord, urls: ReadonlyMap<string, string> = NO_URLS): PlanItemDto {
  const w = one(row.workout)
  return {
    id: row.id,
    position: row.position,
    status: row.status,
    source: row.source,
    program_day_id: row.program_day_id ?? null,
    workout: w
      ? { id: w.id, name: w.name, est_duration_min: w.est_duration_min ?? null, exercise_count: w.rows?.[0]?.count ?? 0, deleted: !!w.deleted_at, cover_url: coverUrlOf(w.cover, urls) }
      : null,
    label: row.label ?? null,
    notes: row.notes ?? null,
    is_optional: !!row.is_optional,
    scheduled_date: row.scheduled_date ?? null,
    scheduled_date_overridden: !!row.scheduled_date_overridden,
    skip_note: row.skip_note ?? null,
    session_id: row.session_id ?? null,
    status_changed_at: row.status_changed_at ?? null,
  }
}

/** Every cover a plan read references — input for signCovers, ONE call per request. */
export function planItemCovers(rows: PlanItemRowRecord[]): Array<MediaObject | null | undefined> {
  return rows.map((r) => one(r.workout)?.cover)
}
```

- [ ] **Step 3: Write `server/assignment-plan/next.ts`**

```ts
/**
 * THE "what is next" decider over the athlete's queue (spec §3 next.ts). Pure — no DB. Replaces
 * the cursor branch of server/program-schedule/next.ts for the app; the old computeSchedule()
 * stays only as the derived, deprecated /api/v1 shape (server/assignment/read.ts).
 *
 *   sequence — next = first planned non-optional item by position.
 *   weekly   — next = first planned non-optional item with scheduled_date ≤ date, else the
 *              earliest future one; phase 'upcoming' before the first date. A past, unplayed
 *              item is simply still next (no auto-skip — the product is non-nagging).
 *   ended    — no planned required item exists (auto-complete makes this transient for active
 *              assignments; total_required === 0 is the client's "noPlan" empty state).
 */
import type { ScheduleMode } from '../program/validate.js'
import type { PlanItemDto } from './shared.js'

export type PlanPhase = 'upcoming' | 'active' | 'ended'

export interface PlanDto {
  mode: ScheduleMode
  phase: PlanPhase
  plan_version: number
  /** Never optional, never done/skipped. */
  next: PlanItemDto | null
  /** weekly: planned items dated exactly `date`. sequence: [next] or []. */
  today: PlanItemDto[]
  /** planned, non-optional, in position/date order, minus next. */
  upcoming: PlanItemDto[]
  /** is_optional && planned. */
  optional: PlanItemDto[]
  /** done + skipped, newest status_changed_at first. */
  finished: PlanItemDto[]
  done_count: number
  skipped_count: number
  total_required: number
  /** weekly: next's calendar date. */
  next_date: string | null
}

export function computePlan(mode: ScheduleMode, planVersion: number, items: PlanItemDto[], date: string): PlanDto {
  const byPos = [...items].sort((a, b) => a.position - b.position)
  const planned = byPos.filter((i) => i.status === 'planned')
  const optional = planned.filter((i) => i.is_optional)
  const finished = byPos
    .filter((i) => i.status !== 'planned')
    .sort((a, b) => (b.status_changed_at ?? '').localeCompare(a.status_changed_at ?? ''))
  const total_required = byPos.filter((i) => !i.is_optional).length
  const done_count = byPos.filter((i) => i.status === 'done' && !i.is_optional).length
  const skipped_count = byPos.filter((i) => i.status === 'skipped' && !i.is_optional).length
  const base = { mode, plan_version: planVersion, optional, finished, done_count, skipped_count, total_required }

  if (mode === 'sequence') {
    const required = planned.filter((i) => !i.is_optional)
    const next = required[0] ?? null
    return {
      ...base,
      phase: next ? 'active' : 'ended',
      next,
      today: next ? [next] : [],
      upcoming: required.slice(1),
      next_date: null,
    }
  }

  const required = planned
    .filter((i) => !i.is_optional)
    .sort((a, b) => (a.scheduled_date ?? '').localeCompare(b.scheduled_date ?? '') || a.position - b.position)
  const due = required.filter((i) => (i.scheduled_date ?? '') <= date)
  const next = due[0] ?? required[0] ?? null
  const phase: PlanPhase = !next ? 'ended' : due.length === 0 ? 'upcoming' : 'active'
  return {
    ...base,
    phase,
    next,
    today: planned.filter((i) => i.scheduled_date === date),
    upcoming: required.filter((i) => i !== next),
    next_date: next?.scheduled_date ?? null,
  }
}
```

- [ ] **Step 4: Write `server/assignment-plan/order.ts`**

```ts
/**
 * Total-order helpers (plan DV1): the queue's `position` is a total order 1..N over ALL items.
 * Finished (done/skipped) items keep their RANK forever — only planned items are re-slotted.
 * Pure — the engines turn the returned id order into positions 1..N for plan_apply_items.
 */
import type { PlanItemStatus } from './shared.js'

export interface OrderRow {
  id: string
  position: number
  status: PlanItemStatus
}

/**
 * The full new id order: finished items stay at their rank; the requested planned order fills the
 * planned slots. null when orderedPlannedIds is not EXACTLY the current planned id set (stale
 * client → 409 plan_changed).
 */
export function mergeOrder(items: OrderRow[], orderedPlannedIds: string[]): string[] | null {
  const sorted = [...items].sort((a, b) => a.position - b.position)
  const plannedIds = new Set(sorted.filter((i) => i.status === 'planned').map((i) => i.id))
  if (orderedPlannedIds.length !== plannedIds.size) return null
  const seen = new Set<string>()
  for (const id of orderedPlannedIds) {
    if (!plannedIds.has(id) || seen.has(id)) return null
    seen.add(id)
  }
  let p = 0
  return sorted.map((i) => (i.status === 'planned' ? orderedPlannedIds[p++] : i.id))
}

/** Insert newId after afterId (or at the end when afterId is null/unknown). */
export function insertAt(orderedIds: string[], newId: string, afterId: string | null): string[] {
  const at = afterId ? orderedIds.indexOf(afterId) : -1
  if (at < 0) return [...orderedIds, newId]
  return [...orderedIds.slice(0, at + 1), newId, ...orderedIds.slice(at + 1)]
}
```

- [ ] **Step 5: Write `server/assignment-plan/validate.ts`**

```ts
/**
 * Plan input validation — the ONE normaliser for skip/add/move/reorder bodies (G5: positive
 * allow-lists, server-owned fields never read from the body). Pure; DB binds live in the engines.
 */
import { isValidIsoDate } from '../program-schedule/next.js'

export const SKIP_NOTE_MAX = 280
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string }

/** POST …/skip { reason? } */
export function normalizeSkip(body: unknown): Validation<{ reason: string | null }> {
  const raw = body === null || body === undefined ? {} : body
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'invalid_body' }
  const reason = (raw as Record<string, unknown>).reason
  if (reason === undefined || reason === null) return { ok: true, value: { reason: null } }
  if (typeof reason !== 'string') return { ok: false, error: 'invalid_reason' }
  const t = reason.trim()
  if (t.length > SKIP_NOTE_MAX) return { ok: false, error: 'invalid_reason' }
  return { ok: true, value: { reason: t.length === 0 ? null : t } }
}

/** POST …/plan/items { workout_id, after_item_id? } */
export function normalizeAdd(body: unknown): Validation<{ workout_id: string; after_item_id: string | null }> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'invalid_body' }
  const b = body as Record<string, unknown>
  if (!isUuid(b.workout_id)) return { ok: false, error: 'invalid_workout' }
  if (b.after_item_id !== undefined && b.after_item_id !== null && !isUuid(b.after_item_id)) return { ok: false, error: 'invalid_item' }
  return { ok: true, value: { workout_id: b.workout_id, after_item_id: isUuid(b.after_item_id) ? b.after_item_id : null } }
}

/** POST …/items/:itemId/move { scheduled_date } — weekly only (engine checks the mode). */
export function normalizeMove(body: unknown): Validation<{ scheduled_date: string }> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'invalid_body' }
  const d = (body as Record<string, unknown>).scheduled_date
  if (!isValidIsoDate(d)) return { ok: false, error: 'invalid_date' }
  return { ok: true, value: { scheduled_date: d } }
}

/** POST …/plan/reorder { item_ids, plan_version } */
export function normalizeReorder(body: unknown): Validation<{ item_ids: string[]; plan_version: number }> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'invalid_body' }
  const b = body as Record<string, unknown>
  if (!Array.isArray(b.item_ids) || b.item_ids.length === 0 || b.item_ids.length > 500 || !b.item_ids.every(isUuid)) {
    return { ok: false, error: 'invalid_items' }
  }
  if (typeof b.plan_version !== 'number' || !Number.isInteger(b.plan_version) || b.plan_version < 1) {
    return { ok: false, error: 'invalid_version' }
  }
  return { ok: true, value: { item_ids: b.item_ids as string[], plan_version: b.plan_version } }
}
```

- [ ] **Step 6: Run the unit tests**

Run: `npx vitest run tests/unit/plan-next.test.ts tests/unit/plan-order.test.ts`
Expected: PASS.
Run: `npm run typecheck:server`
Expected: clean.

- [ ] **Step 7: Commit**

```bash
git add server/assignment-plan tests/unit/plan-next.test.ts tests/unit/plan-order.test.ts
git commit -m "feat(assignment-plan): pure plan engine — computePlan, total-order helpers, validators"
```

---

### Task 3: Plan reads + assignment integration (create via RPC, plan embedded, v1 fields derived)

**Files:**
- Create: `server/assignment-plan/read.ts`
- Modify: `server/assignment/shared.ts` (DTO/row types), `server/assignment/read.ts` (decorate), `server/assignment/create.ts` (RPC)
- Test: `tests/integration/assignments.test.ts` (update), `tests/integration/plan-items-db.test.ts` goes green

**Interfaces:**
- Consumes: Task 1 RPC `assignment_create_with_plan`; Task 2 `computePlan`, `PlanItemDto`, `PLAN_ITEM_SELECT`, `toPlanItemDto`, `planItemCovers`; `signCovers` from `server/media/cover.js`.
- Produces:
  - `readPlanItems(supabase, orgId, assignmentIds: string[]): Promise<Map<string, PlanItemDto[]> | null>` (batched, covers signed once)
  - `readPlan(supabase, orgId, row: AssignmentRowRecord, mode: ScheduleMode, date: string): Promise<PlanDto | null>`
  - `readSkippedItems(supabase, orgId, athleteUserId, limit): Promise<SkippedItemDto[] | null>` where `SkippedItemDto = PlanItemDto & { assignment_id: string; program: { id: string; name: string } | null }`
  - `findPlannedItemForDay(supabase, orgId, assignmentId, programDayId): Promise<string | null>` (v1 import resolution, Task 7)
  - `AssignmentRowRecord`: `cursor_sequence_index` → `plan_version`; `ASSIGNMENT_COLUMNS` updated
  - `AssignmentDto`: `+ plan: PlanDto | null`, `+ plan_version: number`; `cursor_sequence_index` REMAINS on the wire as a derived number (v1 freeze), `schedule` REMAINS derived

- [ ] **Step 1: Update the failing integration tests first**

In `tests/integration/assignments.test.ts` make these edits (the file's `Dto` interface and cursor assertions are now wrong):

1. In the local `interface Dto`: replace `cursor_sequence_index: number` with `cursor_sequence_index: number` **kept** (it is still on the wire, derived) and ADD `plan_version: number` and `plan: { phase: string; next: { id: string; workout: { id: string } | null } | null; upcoming: unknown[]; optional: unknown[]; done_count: number; total_required: number; plan_version: number } | null`.
2. The create test (`coach assigns: 201 …`): keep `expect(a.cursor_sequence_index).toBe(0)`; ADD:
   ```ts
   expect(a.plan_version).toBeGreaterThanOrEqual(1)
   expect(a.plan?.phase).toBe('active')
   expect(a.plan?.next?.id).toBeTruthy()
   expect(a.plan?.total_required).toBe(3) // 4 days, one optional
   expect(a.plan?.optional).toHaveLength(1)
   ```
   Also change the G5 drop-probe body field `cursor_sequence_index: 3` to `plan_version: 99` and assert `a.plan_version` is the server's own (≥1, not 99).
3. DELETE the two advance tests (`'advance: the cursor engine …'` and `'advance on a weekly assignment → 400 not_sequence'`) — their invariants move to `tests/integration/plan.test.ts` (Task 4). To keep this file self-consistent, the later tests that depended on the advance-completed assignment (`alvaSeq` reassignment inside the advance test) must be adjusted: end the deleted block by simply cancelling `alvaSeq` and self-assigning a fresh one:
   ```ts
   it('mine excludes terminal assignments; a fresh assignment on the same program is allowed once terminal', async () => {
     expect((await post(`/api/assignments/${orgId}/${alvaSeq}/cancel`, alva.token)).status).toBe(200)
     const mine = (await (await api('GET', `/api/assignments/${orgId}/mine`, alva.token)).json()) as Dto[]
     expect(mine.map((x) => x.id)).not.toContain(alvaSeq)
     const again = await post(`/api/assignments/${orgId}/self`, alva.token, { program_id: seqProgram })
     expect(again.status).toBe(201)
     alvaSeq = ((await again.json()) as Dto).id
   })
   ```
4. In the PATCH test, replace the `cursor_sequence_index: 9` probe field with `plan_version: 9` and the assertion `expect(a.cursor_sequence_index).toBe(0)` with `expect(a.plan_version).not.toBe(9)`.
5. In the athlete-boundary test, delete the `…/advance` line (route is gone in Task 6; leave it until then if you run tests in between — final state: no advance reference).
6. In the DB-protection test, the direct duplicate insert stays valid (no cursor column involved).

Run: `npx vitest run tests/integration/assignments.test.ts`
Expected: FAIL — `plan` is undefined, `plan_version` missing.

- [ ] **Step 2: Write `server/assignment-plan/read.ts`**

```ts
/**
 * Plan read side (spec §3 read.ts): batched items per assignment (ONE query + ONE signCovers per
 * request), the PlanDto builder, the skipped-history read, and the v1 day→item resolver. Every
 * query carries org_id — the tenant lock on top of the route-level binds.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { signCovers } from '../media/cover.js'
import type { ScheduleMode } from '../program/validate.js'
import type { AssignmentRowRecord } from '../assignment/shared.js'
import { computePlan, type PlanDto } from './next.js'
import { PLAN_ITEM_SELECT, planItemCovers, toPlanItemDto, type PlanItemDto, type PlanItemRowRecord } from './shared.js'

export const SKIPPED_LIMIT_DEFAULT = 50
export const SKIPPED_LIMIT_MAX = 200

export interface SkippedItemDto extends PlanItemDto {
  assignment_id: string
  program: { id: string; name: string } | null
}

/** All items of the given assignments, position order, covers signed once. null on a DB error. */
export async function readPlanItems(
  supabase: SupabaseClient,
  orgId: string,
  assignmentIds: string[],
): Promise<Map<string, PlanItemDto[]> | null> {
  const out = new Map<string, PlanItemDto[]>()
  const unique = [...new Set(assignmentIds)]
  if (unique.length === 0) return out
  const { data, error } = await supabase
    .from('assignment_plan_items')
    .select(PLAN_ITEM_SELECT)
    .in('assignment_id', unique)
    .eq('org_id', orgId)
    .order('position', { ascending: true })
  if (error) {
    console.error('[assignment-plan] items read failed', error.message)
    return null
  }
  const rows = (data ?? []) as unknown as PlanItemRowRecord[]
  const urls = await signCovers(supabase, planItemCovers(rows))
  for (const row of rows) {
    const list = out.get(row.assignment_id) ?? []
    list.push(toPlanItemDto(row, urls))
    out.set(row.assignment_id, list)
  }
  return out
}

/** One assignment's PlanDto. null on a DB error. */
export async function readPlan(
  supabase: SupabaseClient,
  orgId: string,
  row: Pick<AssignmentRowRecord, 'id' | 'plan_version'>,
  mode: ScheduleMode,
  date: string,
): Promise<PlanDto | null> {
  const items = await readPlanItems(supabase, orgId, [row.id])
  if (!items) return null
  return computePlan(mode, row.plan_version, items.get(row.id) ?? [], date)
}

/** The caller's skipped items across ALL their assignments (any status), newest first (history). */
export async function readSkippedItems(
  supabase: SupabaseClient,
  orgId: string,
  athleteUserId: string,
  limit: number,
): Promise<SkippedItemDto[] | null> {
  const { data, error } = await supabase
    .from('assignment_plan_items')
    .select(`${PLAN_ITEM_SELECT}, assignment:program_assignments!inner(id, athlete_user_id, program:programs(id, name))`)
    .eq('org_id', orgId)
    .eq('status', 'skipped')
    .eq('assignment.athlete_user_id', athleteUserId)
    .order('status_changed_at', { ascending: false })
    .limit(limit)
  if (error) {
    console.error('[assignment-plan] skipped read failed', error.message)
    return null
  }
  type Row = PlanItemRowRecord & { assignment: { id: string; program: { id: string; name: string } | { id: string; name: string }[] | null } | { id: string; program: unknown }[] }
  const rows = (data ?? []) as unknown as Row[]
  const urls = await signCovers(supabase, planItemCovers(rows))
  const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null))
  return rows.map((r) => {
    const a = one(r.assignment) as { id: string; program: { id: string; name: string } | { id: string; name: string }[] | null } | null
    const p = one(a?.program ?? null)
    return { ...toPlanItemDto(r, urls), assignment_id: r.assignment_id, program: p ? { id: p.id, name: p.name } : null }
  })
}

/** v1 import: the first PLANNED item for a template day on an assignment. null = none. */
export async function findPlannedItemForDay(
  supabase: SupabaseClient,
  orgId: string,
  assignmentId: string,
  programDayId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from('assignment_plan_items')
    .select('id')
    .eq('org_id', orgId)
    .eq('assignment_id', assignmentId)
    .eq('program_day_id', programDayId)
    .eq('status', 'planned')
    .order('position', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (error) {
    console.error('[assignment-plan] day resolve failed', error.message)
    return null
  }
  return (data as { id: string } | null)?.id ?? null
}
```

- [ ] **Step 3: Update `server/assignment/shared.ts`**

- In `ASSIGNMENT_COLUMNS` replace `cursor_sequence_index` with `plan_version`.
- In `AssignmentRowRecord` replace `cursor_sequence_index: number` with `plan_version: number`.
- In `AssignmentDto` keep `cursor_sequence_index: number` but re-document it, and add the new fields; extend `toAssignmentDto`:

```ts
import type { PlanDto } from '../assignment-plan/next.js'
// … in AssignmentDto:
  /** DERIVED (deprecated, /api/v1 freeze): sequence = done required items; weekly = 0. The column is gone. */
  cursor_sequence_index: number
  plan_version: number
  /** Computed for the caller's `date`; null when the program row is gone. */
  plan: PlanDto | null
  /** DERIVED (deprecated, /api/v1 freeze): the old schedule shape recomputed from the plan. */
  schedule: ScheduleDto | null
// … toAssignmentDto extras gains `plan: PlanDto | null` and `derivedCursor: number`:
export function toAssignmentDto(
  row: AssignmentRowRecord,
  extras: { program: AssignmentProgramSummary | null; displayName: string; schedule: ScheduleDto | null; plan: PlanDto | null; derivedCursor: number; days?: ProgramDayDto[] },
): AssignmentDto {
  const dto: AssignmentDto = {
    // … unchanged fields …
    cursor_sequence_index: extras.derivedCursor,
    plan_version: row.plan_version,
    plan: extras.plan,
    schedule: extras.schedule,
    // …
  }
  if (extras.days) dto.days = extras.days
  return dto
}
```

- [ ] **Step 4: Update `server/assignment/read.ts` decorate()**

Replace the `decorate` function body with:

```ts
/** Decorate rows: program summary + plan + derived schedule/cursor + display name, all batched. */
async function decorate(supabase: SupabaseClient, orgId: string, rows: AssignmentRowRecord[], date: string, withDays: boolean): Promise<AssignmentDto[] | null> {
  const programs: ProgramMap | null = await readProgramsWithDays(supabase, orgId, rows.map((r) => r.program_id))
  if (!programs) return null
  const names = await displayNames(supabase, rows.map((r) => r.athlete_user_id))
  const itemsByAssignment = await readPlanItems(supabase, orgId, rows.map((r) => r.id))
  if (!itemsByAssignment) return null
  return rows.map((row) => {
    const p = programs.get(row.program_id)
    const plan = p ? computePlan(p.schedule_mode, row.plan_version, itemsByAssignment.get(row.id) ?? [], date) : null
    // /api/v1 freeze: cursor + schedule are DERIVED from the plan (docs/EXTERNAL-API.md).
    const derivedCursor = plan && p?.schedule_mode === 'sequence' ? plan.done_count : 0
    const schedule = p ? computeSchedule(p, { start_date: row.start_date, cursor_sequence_index: derivedCursor }, date) : null
    return toAssignmentDto(row, { program: summaryOf(p), displayName: names.get(row.athlete_user_id) ?? '', schedule, plan, derivedCursor, days: withDays ? (p?.days ?? []) : undefined })
  })
}
```

with imports `import { computePlan } from '../assignment-plan/next.js'` and `import { readPlanItems } from '../assignment-plan/read.js'`. `computeSchedule`'s `ScheduleAssignmentInput` still takes `cursor_sequence_index` — it now receives the derived number; do not change `server/program-schedule/next.ts`.

- [ ] **Step 5: Update `server/assignment/create.ts`**

Replace the bare `.insert(…)` block (lines 58–75) with the RPC call:

```ts
  const { data, error } = await supabase.rpc('assignment_create_with_plan', {
    p_org_id: orgId,
    p_program_id: v.value.program_id,
    p_athlete_user_id: athleteUserId,
    p_assigned_by: actorUserId,
    // default start = the caller's local day (?date=), else the UTC day (D7)
    p_start_date: v.value.start_date ?? opts.date ?? todayIso(),
    p_notes: v.value.notes,
  })
  if (error || !data) {
    if (error?.code === UNIQUE_VIOLATION || (error?.message ?? '').includes('duplicate key')) return { ok: false, status: 409, error: 'already_assigned' }
    if ((error?.message ?? '').includes('invalid_program')) return { ok: false, status: 400, error: 'invalid_program' }
    console.error('[assignment] create failed', error?.message)
    return { ok: false, status: 500, error: 'create_failed' }
  }
  const dto = await readAssignment(supabase, orgId, data as string, opts.date ?? null)
```

(An RPC surfaces the unique violation in `error.message`, not always `error.code` — match both.) The pre-flight program-live check above it may stay (fast 400) — the RPC re-checks.

- [ ] **Step 6: Run the tests**

Run: `npx vitest run tests/integration/assignments.test.ts tests/integration/plan-items-db.test.ts`
Expected: PASS (plan embedded, items copied on create, cursor derived).
Run: `npm run typecheck:server` — `server/session/complete.ts` and `server/assignment/advance.ts` now FAIL to compile (they reference `cursor_sequence_index` on the row type). That is expected mid-refactor: fix `advance.ts` minimally by typing the derived cursor locally OR proceed straight to Task 6 in the same session. If you must land this task green on its own, add a temporary `plan_version`-based stub: change `planCursorAdvance` signature's `row` pick to `Pick<AssignmentRowRecord, 'id' | 'status' | 'start_date'> & { cursor_sequence_index: number }` and have `advanceAssignmentCursor` + `completeSession` pass the derived count — but the cleaner path is to do Tasks 3–6 as one continuous sequence and only require full `typecheck` green at Task 6's end. Either way `npx vitest run tests/unit tests/integration/assignments.test.ts` must be green before committing.

- [ ] **Step 7: Commit**

```bash
git add server/assignment-plan/read.ts server/assignment tests/integration/assignments.test.ts
git commit -m "feat(assignment): queue-backed reads — plan embedded in every DTO, create copies the plan, cursor/schedule derived for v1"
```

---

### Task 4: Plan mutation engines + routes (`skip · done · reorder · add · remove · move · skipped-reads`)

**Files:**
- Create: `server/assignment-plan/finish.ts`, `server/assignment-plan/reorder.ts`, `server/assignment-plan/add.ts`, `server/assignment-plan/remove.ts`, `server/assignment-plan/move.ts`, `server/assignment-plan/routes.ts`
- Modify: `server/mountRoutes.ts` (mount), `server/assignment/routes.ts` (skipped reads)
- Test: `tests/integration/plan.test.ts` (new — the DoD suite), `tests/security/athlete-scope.test.ts` + `tests/security/cross-org.test.ts` (add plan-route denials)

**Interfaces:**
- Consumes: Task 1 RPCs, Task 2 helpers, Task 3 reads, `readAssignmentRow` from `server/assignment/read.js`, `assertBelongsToOrg`/`pickAllowed` from middleware, `readAssignment` for response DTOs.
- Produces (route + engine surface — Tasks 6–13 rely on these):
  - Every mutation responds with the fresh **`AssignmentDto`** (plan embedded) — the same convention as transitions.
  - `PlanMutationResult = { ok: true; assignment: AssignmentDto } | { ok: false; status: 400 | 404 | 409 | 500; error: string }`
  - `skipPlanItem(supabase, orgId, assignmentId, itemId, reason: string | null, date)` — 409 `item_not_planned` / `not_active`
  - `completePlanItem(supabase, orgId, assignmentId, itemId, date)` — same
  - `reorderPlanItems(supabase, orgId, assignmentId, itemIds: string[], planVersion: number, date)` — 409 `plan_changed`
  - `addPlanItem(supabase, orgId, assignmentId, workoutId, afterItemId, source: 'athlete' | 'coach', date)` — 400 `invalid_workout`
  - `removePlanItem(supabase, orgId, assignmentId, itemId, date)` — 409 `item_not_removable`
  - `movePlanItem(supabase, orgId, assignmentId, itemId, scheduledDate, date)` — 400 `not_weekly`, 409 `item_not_planned`
  - Routes under `/api/assignments`: `GET /:orgId/:assignmentId/plan`, `POST /:orgId/:assignmentId/plan/reorder`, `POST /:orgId/:assignmentId/plan/items`, `POST /:orgId/:assignmentId/plan/items/:itemId/skip`, `POST /:orgId/:assignmentId/plan/items/:itemId/done`, `POST /:orgId/:assignmentId/plan/items/:itemId/move`, `DELETE /:orgId/:assignmentId/plan/items/:itemId`; plus in assignment routes: `GET /:orgId/mine/skipped?limit=`, `GET /:orgId/skipped?athlete_user_id=&limit=`

- [ ] **Step 1: Write the failing DoD test suite**

Create `tests/integration/plan.test.ts`. This is the slice's Definition-of-Done file — happy paths, authorization, cross-org denial, athlete-cannot-touch-other-athlete, and the invariant regressions from spec §3:

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

interface ItemDto { id: string; position: number; status: string; source: string; is_optional: boolean; skip_note: string | null; workout: { id: string; name: string } | null; scheduled_date: string | null; session_id: string | null }
interface PlanDto { mode: string; phase: string; plan_version: number; next: ItemDto | null; today: ItemDto[]; upcoming: ItemDto[]; optional: ItemDto[]; finished: ItemDto[]; done_count: number; skipped_count: number; total_required: number; next_date: string | null }
interface Dto { id: string; status: string; plan_version: number; plan: PlanDto | null }

const P = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }
const post = (path: string, token: string | null, body?: unknown) => api('POST', path, token, body)
const NIL = '00000000-0000-0000-0000-000000000000'

describe('assignment plan queue — routes + engines', () => {
  let owner: TestUser, coach: TestUser, alva: TestUser, bo: TestUser, outsider: TestUser
  let orgId: string
  let passA: string, passB: string, passC: string
  let seqProgram: string
  let a: Dto // Alva's assignment under test
  const stamp = crypto.randomUUID().slice(0, 6)

  const plan = async (assignmentId: string, token: string) =>
    (await (await api('GET', `/api/assignments/${orgId}/${assignmentId}/plan`, token)).json()) as PlanDto
  const readA = async (assignmentId: string, token: string) =>
    (await (await api('GET', `/api/assignments/${orgId}/${assignmentId}`, token)).json()) as Dto

  beforeAll(async () => {
    ;[owner, coach, alva, bo, outsider] = await Promise.all([
      createTestUser('pl-owner', 'Jimmy'), createTestUser('pl-coach', 'Coach'), createTestUser('pl-alva', 'Alva'), createTestUser('pl-bo', 'Bo'), createTestUser('pl-out', 'Utanför'),
    ])
    orgId = (await createOrgAs(owner, `Plan ${stamp}`)).id
    await addMember(orgId, coach.id, 'coach')
    await addMember(orgId, alva.id, 'athlete')
    await addMember(orgId, bo.id, 'athlete')
    const ex = ((await (await post(`/api/exercises/${orgId}`, owner.token, { name: 'Knäböj' })).json()) as { id: string }).id
    const mk = async (name: string) => ((await (await post(`/api/workouts/${orgId}`, owner.token, { name, rows: [{ exercise_id: ex, prescription: P }] })).json()) as { id: string }).id
    passA = await mk('Pass A'); passB = await mk('Pass B'); passC = await mk('Pass C')
    seqProgram = ((await (await post(`/api/programs/${orgId}`, owner.token, {
      name: 'Grund', days: [{ workout_id: passA }, { workout_id: passB }, { workout_id: null, label: 'Vila' }, { workout_id: passC, is_optional: true }],
    })).json()) as { id: string }).id
    a = (await (await post(`/api/assignments/${orgId}`, coach.token, { program_id: seqProgram, athlete_user_id: alva.id })).json()) as Dto
  })
  afterAll(async () => {
    await deleteOrg(orgId)
    await Promise.all([owner, coach, alva, bo, outsider].map((u) => deleteTestUser(u.id)))
  })

  it('GET plan: athlete reads own, coach reads it too; next/upcoming/optional shaped by the queue', async () => {
    const p = await plan(a.id, alva.token)
    expect(p.next?.workout?.name).toBe('Pass A')
    expect(p.upcoming.map((i) => i.workout?.name ?? null)).toEqual(['Pass B', null])
    expect(p.optional).toHaveLength(1)
    expect(p.total_required).toBe(3)
    const pc = await plan(a.id, coach.token)
    expect(pc.next?.id).toBe(p.next?.id)
  })

  it('skip: planned → skipped with reason; history says skipped, never done; next moves on; skip never becomes done (regression)', async () => {
    const p0 = await plan(a.id, alva.token)
    const target = p0.next as ItemDto
    const res = await post(`/api/assignments/${orgId}/${a.id}/plan/items/${target.id}/skip`, alva.token, { reason: 'Sjuk' })
    expect(res.status).toBe(200)
    const dto = (await res.json()) as Dto
    expect(dto.plan?.next?.workout?.name).toBe('Pass B')
    const skipped = dto.plan?.finished.find((i) => i.id === target.id)
    expect(skipped?.status).toBe('skipped')
    expect(skipped?.skip_note).toBe('Sjuk')
    // replay → 409 item_not_planned; and done on a skipped item → 409 too (skip never becomes done)
    expect((await post(`/api/assignments/${orgId}/${a.id}/plan/items/${target.id}/skip`, alva.token)).status).toBe(409)
    const done = await post(`/api/assignments/${orgId}/${a.id}/plan/items/${target.id}/done`, alva.token)
    expect(done.status).toBe(409)
    expect(((await done.json()) as { error: string }).error).toBe('item_not_planned')
  })

  it('done without a session ("Gjort utanför appen" / rest marker): planned → done, no session link', async () => {
    const p0 = await plan(a.id, alva.token)
    const rest = p0.upcoming.find((i) => i.workout === null) as ItemDto
    const res = await post(`/api/assignments/${orgId}/${a.id}/plan/items/${rest.id}/done`, alva.token)
    expect(res.status).toBe(200)
    const dto = (await res.json()) as Dto
    const doneItem = dto.plan?.finished.find((i) => i.id === rest.id)
    expect(doneItem?.status).toBe('done')
    expect(doneItem?.session_id).toBeNull()
  })

  it('reorder: server order wins on reload; stale plan_version or stale id set → 409 plan_changed', async () => {
    // add two athlete items so there is something to reorder (next is Pass B + two added)
    const add1 = (await (await post(`/api/assignments/${orgId}/${a.id}/plan/items`, alva.token, { workout_id: passA })).json()) as Dto
    const add2 = (await (await post(`/api/assignments/${orgId}/${a.id}/plan/items`, alva.token, { workout_id: passC })).json()) as Dto
    expect(add2.plan?.upcoming.length).toBeGreaterThanOrEqual(2)
    const p0 = add2.plan as PlanDto
    const plannedIds = [p0.next as ItemDto, ...p0.upcoming, ...p0.optional].map((i) => i.id)
    const reversed = [...plannedIds].reverse()
    const ok = await post(`/api/assignments/${orgId}/${a.id}/plan/reorder`, alva.token, { item_ids: reversed, plan_version: p0.plan_version })
    expect(ok.status).toBe(200)
    const after = (await ok.json()) as Dto
    const newOrder = [after.plan?.next as ItemDto, ...(after.plan?.upcoming ?? []), ...(after.plan?.optional ?? [])].map((i) => i.id).filter(Boolean)
    // required order reversed (optional items never become next but keep their requested slot in the list)
    expect(after.plan?.next?.id).toBe(reversed.find((id) => !(p0.optional.some((o) => o.id === id))))
    // reload → server truth persists
    const persisted = await plan(a.id, alva.token)
    expect(persisted.next?.id).toBe(after.plan?.next?.id)
    // stale version → 409 plan_changed
    const stale = await post(`/api/assignments/${orgId}/${a.id}/plan/reorder`, alva.token, { item_ids: reversed, plan_version: p0.plan_version })
    expect(stale.status).toBe(409)
    expect(((await stale.json()) as { error: string }).error).toBe('plan_changed')
    // stale id set (drop one) → 409 plan_changed even with the right version
    const fresh = await plan(a.id, alva.token)
    const dropOne = [fresh.next as ItemDto, ...fresh.upcoming, ...fresh.optional].map((i) => i.id).slice(1)
    const bad = await post(`/api/assignments/${orgId}/${a.id}/plan/reorder`, alva.token, { item_ids: dropOne, plan_version: fresh.plan_version })
    expect(bad.status).toBe(409)
    void add1
    void newOrder
  })

  it('add: after_item_id inserts right after the anchor; a foreign/deleted workout is 400 invalid_workout', async () => {
    const p0 = await plan(a.id, alva.token)
    const anchor = p0.next as ItemDto
    const res = await post(`/api/assignments/${orgId}/${a.id}/plan/items`, alva.token, { workout_id: passB, after_item_id: anchor.id })
    expect(res.status).toBe(200)
    const dto = (await res.json()) as Dto
    expect(dto.plan?.upcoming[0]?.workout?.id).toBe(passB)
    expect(dto.plan?.upcoming[0]?.source).toBe('athlete')
    // foreign workout → 400
    const other = await createOrgAs(owner, `Plan B ${stamp}`)
    const exB = ((await (await post(`/api/exercises/${other.id}`, owner.token, { name: 'Böj' })).json()) as { id: string }).id
    const foreignW = ((await (await post(`/api/workouts/${other.id}`, owner.token, { name: 'Främmande', rows: [{ exercise_id: exB, prescription: P }] })).json()) as { id: string }).id
    const bad = await post(`/api/assignments/${orgId}/${a.id}/plan/items`, alva.token, { workout_id: foreignW })
    expect(bad.status).toBe(400)
    expect(((await bad.json()) as { error: string }).error).toBe('invalid_workout')
    await deleteOrg(other.id)
  })

  it('remove: athlete-added planned only; template items answer 409 item_not_removable', async () => {
    const p0 = await plan(a.id, alva.token)
    const own = [...p0.upcoming, ...p0.optional].find((i) => i.source === 'athlete') as ItemDto
    const tmpl = [...p0.upcoming, ...p0.optional].find((i) => i.source === 'program') as ItemDto
    const no = await api('DELETE', `/api/assignments/${orgId}/${a.id}/plan/items/${tmpl.id}`, alva.token)
    expect(no.status).toBe(409)
    expect(((await no.json()) as { error: string }).error).toBe('item_not_removable')
    const yes = await api('DELETE', `/api/assignments/${orgId}/${a.id}/plan/items/${own.id}`, alva.token)
    expect(yes.status).toBe(200)
    const after = (await yes.json()) as Dto
    expect([...(after.plan?.upcoming ?? []), ...(after.plan?.optional ?? [])].some((i) => i.id === own.id)).toBe(false)
  })

  it('coach acts on the athlete plan (source=coach); optional items never become next; auto-complete on the last required item', async () => {
    const added = (await (await post(`/api/assignments/${orgId}/${a.id}/plan/items`, coach.token, { workout_id: passA })).json()) as Dto
    const coachItem = [...(added.plan?.upcoming ?? [])].find((i) => i.source === 'coach')
    expect(coachItem).toBeTruthy()
    // finish everything required; optional stays planned and never blocks completion
    let current = await plan(a.id, alva.token)
    while (current.next) {
      const r = await post(`/api/assignments/${orgId}/${a.id}/plan/items/${current.next.id}/done`, alva.token)
      expect(r.status).toBe(200)
      current = ((await r.json()) as Dto).plan as PlanDto
    }
    expect(current.phase).toBe('ended')
    expect(current.optional.length).toBeGreaterThanOrEqual(1) // still there, still startable
    const finalA = await readA(a.id, coach.token)
    expect(finalA.status).toBe('completed')
    // a completed assignment refuses further plan writes uniformly (not_active)
    const opt = current.optional[0]
    const late = await post(`/api/assignments/${orgId}/${a.id}/plan/items/${opt.id}/skip`, alva.token)
    expect(late.status).toBe(409)
    expect(((await late.json()) as { error: string }).error).toBe('not_active')
  })

  it('weekly: move sets the date + overridden; sequence answers 400 not_weekly; item stays next when overdue', async () => {
    const weekly = ((await (await post(`/api/programs/${orgId}`, owner.token, {
      name: 'Veckor', schedule_mode: 'weekly', length_weeks: 2,
      days: [{ workout_id: passA, week_number: 1, weekday: 1 }, { workout_id: passB, week_number: 1, weekday: 4 }],
    })).json()) as { id: string }).id
    const wa = (await (await post(`/api/assignments/${orgId}/self?date=2026-08-24`, bo.token, { program_id: weekly, start_date: '2026-08-24' })).json()) as Dto
    expect(wa.plan?.next_date).toBe('2026-08-24')
    const item = wa.plan?.upcoming[0] as ItemDto // Thursday 2026-08-27
    const moved = await post(`/api/assignments/${orgId}/${wa.id}/plan/items/${item.id}/move`, bo.token, { scheduled_date: '2026-08-26' })
    expect(moved.status).toBe(200)
    expect(((await moved.json()) as Dto).plan?.upcoming[0]?.scheduled_date).toBe('2026-08-26')
    // sequence assignment refuses move
    const seqA = (await (await post(`/api/assignments/${orgId}/self`, bo.token, { program_id: seqProgram })).json()) as Dto
    const seqNext = seqA.plan?.next as ItemDto
    const notWeekly = await post(`/api/assignments/${orgId}/${seqA.id}/plan/items/${seqNext.id}/move`, bo.token, { scheduled_date: '2026-08-26' })
    expect(notWeekly.status).toBe(400)
    expect(((await notWeekly.json()) as { error: string }).error).toBe('not_weekly')
  })

  it('skipped history reads: /mine/skipped (self, all assignment statuses) and coach ?athlete_user_id=', async () => {
    const mine = (await (await api('GET', `/api/assignments/${orgId}/mine/skipped?limit=10`, alva.token)).json()) as Array<{ id: string; skip_note: string | null; program: { name: string } | null }>
    expect(mine.length).toBeGreaterThanOrEqual(1) // the completed assignment's skip is still here
    expect(mine[0].program?.name).toBe('Grund')
    const byCoach = (await (await api('GET', `/api/assignments/${orgId}/skipped?athlete_user_id=${alva.id}`, coach.token)).json()) as unknown[]
    expect(byCoach.length).toBe(mine.length)
    // an athlete asking for another athlete's skips → 404 (requireSelfOrCoach)
    expect((await api('GET', `/api/assignments/${orgId}/skipped?athlete_user_id=${alva.id}`, bo.token)).status).toBe(404)
  })

  it('authorization wall: cross-org 404/403, other-athlete 404, foreign item ids 404, unauth 401', async () => {
    const otherOrg = await createOrgAs(owner, `Plan C ${stamp}`)
    // Bo has his own assignment (created above); Alva must not touch it
    const bos = (await (await api('GET', `/api/assignments/${orgId}?athlete_user_id=${bo.id}&status=open`, coach.token)).json()) as Dto[]
    const boA = bos[0]
    const boNext = (await plan(boA.id, bo.token)).next as ItemDto
    expect((await api('GET', `/api/assignments/${orgId}/${boA.id}/plan`, alva.token)).status).toBe(404)
    expect((await post(`/api/assignments/${orgId}/${boA.id}/plan/items/${boNext.id}/skip`, alva.token)).status).toBe(404)
    expect((await post(`/api/assignments/${orgId}/${boA.id}/plan/reorder`, alva.token, { item_ids: [boNext.id], plan_version: 1 })).status).toBe(404)
    // an item id from ANOTHER assignment on my own assignment → uniform 404 (G3 in the engine)
    const myOpen = (await (await api('GET', `/api/assignments/${orgId}/mine`, bo.token)).json()) as Dto[]
    const seqA = myOpen.find((x) => x.plan?.mode !== 'weekly') ?? myOpen[0]
    expect((await post(`/api/assignments/${orgId}/${seqA.id}/plan/items/${boNext.id === seqA.plan?.next?.id ? NIL : boNext.id}/skip`, bo.token)).status).toBe(404)
    // wrong org id in the path → 403/404 wall
    expect((await api('GET', `/api/assignments/${otherOrg.id}/${boA.id}/plan`, bo.token)).status).toBe(403) // Bo is no member there
    expect((await api('GET', `/api/assignments/${orgId}/${boA.id}/plan`, outsider.token)).status).toBe(403)
    expect((await api('GET', `/api/assignments/${orgId}/${boA.id}/plan`, null)).status).toBe(401)
    await deleteOrg(otherOrg.id)
  })
})
```

Run: `npx vitest run tests/integration/plan.test.ts`
Expected: FAIL — routes 404 (not mounted).

- [ ] **Step 2: Write `server/assignment-plan/finish.ts`**

```ts
/**
 * planned → skipped | done (no session) — spec §3 skip.ts/done.ts, one engine file: both are the
 * SAME RPC plan_item_finish (guarded UPDATE + auto-complete in one transaction). "Gjort utanför
 * appen" is done-without-session BY DESIGN (athletes train outside the app); session-backed done
 * goes through session_complete (server/session/complete.ts), never through here.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAssignment, readAssignmentRow } from '../assignment/read.js'
import type { AssignmentDto } from '../assignment/shared.js'

export type PlanMutationResult =
  | { ok: true; assignment: AssignmentDto }
  | { ok: false; status: 400 | 404 | 409 | 500; error: string }

/** Shared pre-flight: the assignment must exist in the org and be active (plan DV5). */
export async function requireActiveAssignment(
  supabase: SupabaseClient,
  orgId: string,
  assignmentId: string,
): Promise<{ ok: true } | { ok: false; status: 404 | 409; error: string }> {
  const row = await readAssignmentRow(supabase, orgId, assignmentId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'active') return { ok: false, status: 409, error: 'not_active' }
  return { ok: true }
}

async function finish(
  supabase: SupabaseClient,
  orgId: string,
  assignmentId: string,
  itemId: string,
  status: 'done' | 'skipped',
  skipNote: string | null,
  date: string | null,
): Promise<PlanMutationResult> {
  const active = await requireActiveAssignment(supabase, orgId, assignmentId)
  if (!active.ok) return active
  const { error } = await supabase.rpc('plan_item_finish', {
    p_item_id: itemId,
    p_org_id: orgId,
    p_assignment_id: assignmentId,
    p_status: status,
    p_skip_note: skipNote,
    p_session_id: null,
  })
  if (error) {
    if (error.message.includes('item_not_planned')) return { ok: false, status: 409, error: 'item_not_planned' }
    console.error('[assignment-plan] finish failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  const dto = await readAssignment(supabase, orgId, assignmentId, date)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, assignment: dto }
}

export function skipPlanItem(supabase: SupabaseClient, orgId: string, assignmentId: string, itemId: string, reason: string | null, date: string | null): Promise<PlanMutationResult> {
  return finish(supabase, orgId, assignmentId, itemId, 'skipped', reason, date)
}

export function completePlanItem(supabase: SupabaseClient, orgId: string, assignmentId: string, itemId: string, date: string | null): Promise<PlanMutationResult> {
  return finish(supabase, orgId, assignmentId, itemId, 'done', null, date)
}
```

- [ ] **Step 3: Write `server/assignment-plan/reorder.ts`**

```ts
/**
 * Reorder (spec §3): the client sends the full ordered list of PLANNED item ids + the plan_version
 * it last saw. mergeOrder() keeps finished items at their rank (DV1); plan_apply_items applies the
 * whole list atomically under the version guard. Any staleness — version, id set, raced write —
 * is ONE answer: 409 plan_changed (the client rolls back, refetches, shows the calm sentence).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAssignment, readAssignmentRow } from '../assignment/read.js'
import { mergeOrder } from './order.js'
import type { PlanMutationResult } from './finish.js'

interface OrderRowRecord { id: string; position: number; status: 'planned' | 'done' | 'skipped' }

export async function reorderPlanItems(
  supabase: SupabaseClient,
  orgId: string,
  assignmentId: string,
  itemIds: string[],
  planVersion: number,
  date: string | null,
): Promise<PlanMutationResult> {
  const row = await readAssignmentRow(supabase, orgId, assignmentId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'active') return { ok: false, status: 409, error: 'not_active' }
  if (row.plan_version !== planVersion) return { ok: false, status: 409, error: 'plan_changed' }

  const { data, error } = await supabase
    .from('assignment_plan_items')
    .select('id, position, status')
    .eq('assignment_id', assignmentId)
    .eq('org_id', orgId)
    .order('position', { ascending: true })
  if (error) {
    console.error('[assignment-plan] reorder read failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  const items = (data ?? []) as unknown as OrderRowRecord[]
  const order = mergeOrder(items, itemIds)
  if (!order) return { ok: false, status: 409, error: 'plan_changed' }

  const payload = order.map((id, i) => ({ id, position: i + 1 }))
  const applied = await supabase.rpc('plan_apply_items', {
    p_assignment_id: assignmentId,
    p_org_id: orgId,
    p_expected_version: planVersion,
    p_items: payload,
  })
  if (applied.error) {
    if (applied.error.message.includes('plan_changed')) return { ok: false, status: 409, error: 'plan_changed' }
    console.error('[assignment-plan] reorder apply failed', applied.error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  const dto = await readAssignment(supabase, orgId, assignmentId, date)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, assignment: dto }
}
```

**Wait — `plan_apply_items` upserts planned rows from the payload, and a `{id, position}`-only entry would NULL the planned row's fields via the upsert.** Fix the engine, not the RPC: for PLANNED rows the payload must carry the full field set. Build the payload from the read rows:

Replace the `select('id, position, status')` with the full column list and build:

```ts
  const { data, error } = await supabase
    .from('assignment_plan_items')
    .select('id, position, status, program_day_id, workout_id, scheduled_date, is_optional, label, notes, source')
    .eq('assignment_id', assignmentId)
    .eq('org_id', orgId)
    .order('position', { ascending: true })
  // …
  const byId = new Map(items.map((i) => [i.id, i]))
  const payload = order.map((id, i) => {
    const it = byId.get(id) as (OrderRowRecord & { program_day_id: string | null; workout_id: string | null; scheduled_date: string | null; is_optional: boolean; label: string | null; notes: string | null; source: string })
    return it.status === 'planned'
      ? { id, position: i + 1, status: 'planned', program_day_id: it.program_day_id, workout_id: it.workout_id, scheduled_date: it.scheduled_date, is_optional: it.is_optional, label: it.label, notes: it.notes, source: it.source }
      : { id, position: i + 1, status: it.status }
  })
```

and widen `OrderRowRecord` accordingly. (The RPC treats entries with `status` ≠ 'planned' as position-only updates — that is exactly the `WHERE COALESCE(NULLIF(r->>'status',''), 'planned') = 'planned'` filter in the migration's INSERT…SELECT.)

- [ ] **Step 4: Write `server/assignment-plan/add.ts`, `remove.ts`, `move.ts`**

`add.ts`:

```ts
/**
 * Add any live org workout to the queue (spec §3 add.ts) — how "do my favourite as part of the
 * plan" works without special-casing favourites. source records who added it (athlete | coach).
 * Insert position: directly after after_item_id, else at the end. Applied through plan_apply_items
 * (full-list upsert) with one automatic retry on a raced plan_changed.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAssignment, readAssignmentRow } from '../assignment/read.js'
import { insertAt, mergeOrder } from './order.js'
import type { PlanMutationResult } from './finish.js'

interface FullRow { id: string; position: number; status: 'planned' | 'done' | 'skipped'; program_day_id: string | null; workout_id: string | null; scheduled_date: string | null; is_optional: boolean; label: string | null; notes: string | null; source: string }

const NEW_ID = 'new' // sentinel inside the ordered id list; the payload row for it has no "id"

export async function addPlanItem(
  supabase: SupabaseClient,
  orgId: string,
  assignmentId: string,
  workoutId: string,
  afterItemId: string | null,
  source: 'athlete' | 'coach',
  date: string | null,
): Promise<PlanMutationResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = await readAssignmentRow(supabase, orgId, assignmentId)
    if (!row) return { ok: false, status: 404, error: 'not_found' }
    if (row.status !== 'active') return { ok: false, status: 409, error: 'not_active' }

    // G3: a live workout of THIS org (same bind the day engine uses).
    const w = await supabase.from('workouts').select('id').eq('id', workoutId).eq('org_id', orgId).is('deleted_at', null).maybeSingle()
    if (w.error) return { ok: false, status: 500, error: 'update_failed' }
    if (!w.data) return { ok: false, status: 400, error: 'invalid_workout' }

    const read = await supabase
      .from('assignment_plan_items')
      .select('id, position, status, program_day_id, workout_id, scheduled_date, is_optional, label, notes, source')
      .eq('assignment_id', assignmentId).eq('org_id', orgId)
      .order('position', { ascending: true })
    if (read.error) return { ok: false, status: 500, error: 'update_failed' }
    const items = (read.data ?? []) as unknown as FullRow[]
    if (afterItemId && !items.some((i) => i.id === afterItemId)) return { ok: false, status: 404, error: 'not_found' }

    // weekly items need a date (shape guard): inherit the anchor's date, else today/next date, else the request day.
    const isWeekly = items.some((i) => i.scheduled_date !== null)
    const anchor = afterItemId ? items.find((i) => i.id === afterItemId) : null
    const newDate = isWeekly ? (anchor?.scheduled_date ?? date ?? new Date().toISOString().slice(0, 10)) : null

    const currentOrder = mergeOrder(items, items.filter((i) => i.status === 'planned').map((i) => i.id)) as string[]
    const order = insertAt(currentOrder, NEW_ID, afterItemId)
    const byId = new Map(items.map((i) => [i.id, i]))
    const payload = order.map((id, i) => {
      if (id === NEW_ID) {
        return { position: i + 1, status: 'planned', program_day_id: null, workout_id: workoutId, scheduled_date: newDate, is_optional: false, label: null, notes: null, source }
      }
      const it = byId.get(id) as FullRow
      return it.status === 'planned'
        ? { id, position: i + 1, status: 'planned', program_day_id: it.program_day_id, workout_id: it.workout_id, scheduled_date: it.scheduled_date, is_optional: it.is_optional, label: it.label, notes: it.notes, source: it.source }
        : { id, position: i + 1, status: it.status }
    })
    const applied = await supabase.rpc('plan_apply_items', { p_assignment_id: assignmentId, p_org_id: orgId, p_expected_version: row.plan_version, p_items: payload })
    if (applied.error) {
      if (applied.error.message.includes('plan_changed') && attempt === 0) continue // raced — reread once
      if (applied.error.message.includes('plan_changed')) return { ok: false, status: 409, error: 'plan_changed' }
      console.error('[assignment-plan] add failed', applied.error.message)
      return { ok: false, status: 500, error: 'update_failed' }
    }
    const dto = await readAssignment(supabase, orgId, assignmentId, date)
    if (!dto) return { ok: false, status: 404, error: 'not_found' }
    return { ok: true, assignment: dto }
  }
  return { ok: false, status: 409, error: 'plan_changed' }
}
```

`remove.ts`:

```ts
/**
 * Remove an item the athlete/coach ADDED (spec §3 remove.ts): only planned + source <> 'program'.
 * Template items are skipped, never removed — the queue always tells the truth about the template.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAssignment, readAssignmentRow } from '../assignment/read.js'
import { mergeOrder } from './order.js'
import type { PlanMutationResult } from './finish.js'

interface FullRow { id: string; position: number; status: 'planned' | 'done' | 'skipped'; program_day_id: string | null; workout_id: string | null; scheduled_date: string | null; is_optional: boolean; label: string | null; notes: string | null; source: string }

export async function removePlanItem(
  supabase: SupabaseClient,
  orgId: string,
  assignmentId: string,
  itemId: string,
  date: string | null,
): Promise<PlanMutationResult> {
  const row = await readAssignmentRow(supabase, orgId, assignmentId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'active') return { ok: false, status: 409, error: 'not_active' }

  const read = await supabase
    .from('assignment_plan_items')
    .select('id, position, status, program_day_id, workout_id, scheduled_date, is_optional, label, notes, source')
    .eq('assignment_id', assignmentId).eq('org_id', orgId)
    .order('position', { ascending: true })
  if (read.error) return { ok: false, status: 500, error: 'update_failed' }
  const items = (read.data ?? []) as unknown as FullRow[]
  const target = items.find((i) => i.id === itemId)
  if (!target) return { ok: false, status: 404, error: 'not_found' }
  if (target.status !== 'planned' || target.source === 'program') return { ok: false, status: 409, error: 'item_not_removable' }

  const rest = items.filter((i) => i.id !== itemId)
  const order = mergeOrder(rest, rest.filter((i) => i.status === 'planned').map((i) => i.id)) as string[]
  const byId = new Map(rest.map((i) => [i.id, i]))
  const payload = order.map((id, i) => {
    const it = byId.get(id) as FullRow
    return it.status === 'planned'
      ? { id, position: i + 1, status: 'planned', program_day_id: it.program_day_id, workout_id: it.workout_id, scheduled_date: it.scheduled_date, is_optional: it.is_optional, label: it.label, notes: it.notes, source: it.source }
      : { id, position: i + 1, status: it.status }
  })
  const applied = await supabase.rpc('plan_apply_items', { p_assignment_id: assignmentId, p_org_id: orgId, p_expected_version: row.plan_version, p_items: payload })
  if (applied.error) {
    if (applied.error.message.includes('plan_changed')) return { ok: false, status: 409, error: 'plan_changed' }
    console.error('[assignment-plan] remove failed', applied.error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  const dto = await readAssignment(supabase, orgId, assignmentId, date)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, assignment: dto }
}
```

`move.ts`:

```ts
/**
 * Weekly only (spec §3 move.ts): set the item's calendar date + scheduled_date_overridden so
 * template sync leaves the athlete's move alone. One guarded single-row UPDATE (the version
 * trigger bumps plan_version); sequence assignments answer 400 not_weekly.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAssignment, readAssignmentRow } from '../assignment/read.js'
import { readProgramsWithDays } from '../program/read.js'
import type { PlanMutationResult } from './finish.js'

export async function movePlanItem(
  supabase: SupabaseClient,
  orgId: string,
  assignmentId: string,
  itemId: string,
  scheduledDate: string,
  date: string | null,
): Promise<PlanMutationResult> {
  const row = await readAssignmentRow(supabase, orgId, assignmentId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'active') return { ok: false, status: 409, error: 'not_active' }
  const programs = await readProgramsWithDays(supabase, orgId, [row.program_id])
  const program = programs?.get(row.program_id)
  if (!programs) return { ok: false, status: 500, error: 'update_failed' }
  if (!program) return { ok: false, status: 404, error: 'not_found' }
  if (program.schedule_mode !== 'weekly') return { ok: false, status: 400, error: 'not_weekly' }

  const { data, error } = await supabase
    .from('assignment_plan_items')
    .update({ scheduled_date: scheduledDate, scheduled_date_overridden: true })
    .eq('id', itemId)
    .eq('assignment_id', assignmentId)
    .eq('org_id', orgId)
    .eq('status', 'planned')
    .select('id')
    .maybeSingle()
  if (error) {
    console.error('[assignment-plan] move failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (!data) return { ok: false, status: 409, error: 'item_not_planned' }
  const dto = await readAssignment(supabase, orgId, assignmentId, date)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, assignment: dto }
}
```

(A missing/foreign item and an already-finished item both end in the guarded-update-0-rows path → `item_not_planned`; the route-level bind already 404:ed foreign assignments, so this cannot leak existence across athletes.)

- [ ] **Step 5: Write `server/assignment-plan/routes.ts` and mount**

```ts
/**
 * /api/assignments/:orgId/:assignmentId/plan — the athlete's queue. Gate per route
 * (docs/security/ACCESS-CONTROL-GATE.md):
 *   ALL routes                 G1 (auth wall) + G2 (requireMembership) + G3+G6 (requireBoundOwnedObject
 *                              assignment — the caller's own, or coach/owner; uniform 404 otherwise)
 *   item ids in the path/body  re-bound to the assignment inside the engine (uniform 404) — G3
 *   POST bodies                G5 positive allow-lists (validate.ts)
 * Every mutation answers the fresh AssignmentDto (plan embedded). ?date= = the caller's local day.
 * The athlete-vs-coach distinction only decides `source` on add — both may act on the plan.
 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { requireBoundOwnedObject, requireMembership } from '../middleware/org-access.js'
import { parseDateParam } from '../assignment/validate.js'
import { skipPlanItem, completePlanItem } from './finish.js'
import { reorderPlanItems } from './reorder.js'
import { addPlanItem } from './add.js'
import { removePlanItem } from './remove.js'
import { movePlanItem } from './move.js'
import { readPlan } from './read.js'
import { readAssignmentRow } from '../assignment/read.js'
import { readProgramsWithDays } from '../program/read.js'
import { isUuid, normalizeAdd, normalizeMove, normalizeReorder, normalizeSkip } from './validate.js'

export function createAssignmentPlanRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  const m = requireMembership(supabase)
  const bound = requireBoundOwnedObject(supabase, 'assignment', 'assignmentId')

  app.get('/:orgId/:assignmentId/plan', m, bound, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const orgId = c.get('orgId')
    const assignmentId = c.req.param('assignmentId')
    const row = await readAssignmentRow(supabase, orgId, assignmentId)
    if (!row) return c.json({ error: 'not_found' }, 404)
    const programs = await readProgramsWithDays(supabase, orgId, [row.program_id])
    const program = programs?.get(row.program_id)
    if (!programs) return c.json({ error: 'list_failed' }, 500)
    if (!program) return c.json({ error: 'not_found' }, 404)
    const plan = await readPlan(supabase, orgId, row, program.schedule_mode, date.value ?? new Date().toISOString().slice(0, 10))
    if (!plan) return c.json({ error: 'list_failed' }, 500)
    return c.json(plan)
  })

  app.post('/:orgId/:assignmentId/plan/reorder', m, bound, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const v = normalizeReorder(await c.req.json().catch(() => null))
    if (!v.ok) return c.json({ error: v.error }, 400)
    const r = await reorderPlanItems(supabase, c.get('orgId'), c.req.param('assignmentId'), v.value.item_ids, v.value.plan_version, date.value)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.assignment)
  })

  app.post('/:orgId/:assignmentId/plan/items', m, bound, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const v = normalizeAdd(await c.req.json().catch(() => null))
    if (!v.ok) return c.json({ error: v.error }, 400)
    const role = c.get('memberRole')
    const source = role === 'owner' || role === 'coach' ? 'coach' as const : 'athlete' as const
    const r = await addPlanItem(supabase, c.get('orgId'), c.req.param('assignmentId'), v.value.workout_id, v.value.after_item_id, source, date.value)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.assignment)
  })

  app.post('/:orgId/:assignmentId/plan/items/:itemId/skip', m, bound, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const itemId = c.req.param('itemId')
    if (!isUuid(itemId)) return c.json({ error: 'not_found' }, 404)
    const v = normalizeSkip(await c.req.json().catch(() => null))
    if (!v.ok) return c.json({ error: v.error }, 400)
    const r = await skipPlanItem(supabase, c.get('orgId'), c.req.param('assignmentId'), itemId, v.value.reason, date.value)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.assignment)
  })

  app.post('/:orgId/:assignmentId/plan/items/:itemId/done', m, bound, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const itemId = c.req.param('itemId')
    if (!isUuid(itemId)) return c.json({ error: 'not_found' }, 404)
    const r = await completePlanItem(supabase, c.get('orgId'), c.req.param('assignmentId'), itemId, date.value)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.assignment)
  })

  app.post('/:orgId/:assignmentId/plan/items/:itemId/move', m, bound, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const itemId = c.req.param('itemId')
    if (!isUuid(itemId)) return c.json({ error: 'not_found' }, 404)
    const v = normalizeMove(await c.req.json().catch(() => null))
    if (!v.ok) return c.json({ error: v.error }, 400)
    const r = await movePlanItem(supabase, c.get('orgId'), c.req.param('assignmentId'), itemId, v.value.scheduled_date, date.value)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.assignment)
  })

  app.delete('/:orgId/:assignmentId/plan/items/:itemId', m, bound, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const itemId = c.req.param('itemId')
    if (!isUuid(itemId)) return c.json({ error: 'not_found' }, 404)
    const r = await removePlanItem(supabase, c.get('orgId'), c.req.param('assignmentId'), itemId, date.value)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.assignment)
  })

  return app
}
```

In `server/mountRoutes.ts` add after the assignment router line:

```ts
import { createAssignmentPlanRoutes } from './assignment-plan/routes.js'
// …
  app.route('/api/assignments', createAssignmentRoutes(deps))
  app.route('/api/assignments', createAssignmentPlanRoutes(deps)) // the plan queue (deeper paths — no clash)
```

In `server/assignment/routes.ts` add the two skipped reads **before** `app.get('/:orgId/:assignmentId', …)` (registration order decides — `/:orgId/skipped` would otherwise be captured by the bound single read):

```ts
import { readSkippedItems, SKIPPED_LIMIT_DEFAULT, SKIPPED_LIMIT_MAX } from '../assignment-plan/read.js'
import { requireSelfOrCoach } from '../middleware/org-access.js'
// …
  function parseSkippedLimit(raw: string | undefined): number | null {
    if (raw === undefined || raw === '') return SKIPPED_LIMIT_DEFAULT
    if (!/^\d{1,3}$/.test(raw)) return null
    const n = Number(raw)
    return n >= 1 && n <= SKIPPED_LIMIT_MAX ? n : null
  }

  app.get('/:orgId/mine/skipped', m, async (c) => {
    const limit = parseSkippedLimit(c.req.query('limit'))
    if (limit === null) return c.json({ error: 'invalid_limit' }, 400)
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const list = await readSkippedItems(supabase, c.get('orgId'), userId, limit)
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.get('/:orgId/skipped', m, async (c) => {
    const limit = parseSkippedLimit(c.req.query('limit'))
    if (limit === null) return c.json({ error: 'invalid_limit' }, 400)
    const athlete = c.req.query('athlete_user_id')
    if (!isUuid(athlete)) return c.json({ error: 'invalid_athlete' }, 400)
    // G6: self or coach — same rule as requireSelfOrCoach, applied to the query param
    const role = c.get('memberRole')
    const userId = c.get('userId')
    const isCoach = role === 'owner' || role === 'coach' || userId === null
    if (!isCoach && (!userId || athlete.toLowerCase() !== userId.toLowerCase())) return objectDenied(c)
    const list = await readSkippedItems(supabase, c.get('orgId'), athlete, limit)
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })
```

(`requireSelfOrCoach` reads a **path** param; here the athlete id is a query param, so the same rule is applied inline — do not bend the middleware.)

- [ ] **Step 6: Add the security-suite denials**

In `tests/security/cross-org.test.ts` and `tests/security/athlete-scope.test.ts`, extend the existing route matrices with the plan routes (follow the file's own pattern — each file has a list of `(method, path)` probes): add `GET  /api/assignments/:orgId/:assignmentId/plan`, `POST …/plan/reorder`, `POST …/plan/items`, `POST …/plan/items/:itemId/skip`, `POST …/plan/items/:itemId/done`, `POST …/plan/items/:itemId/move`, `DELETE …/plan/items/:itemId`, `GET /api/assignments/:orgId/skipped?athlete_user_id=` and assert the same uniform denials the files assert for `…/advance` today (which you delete from those lists in Task 6). Also remove `cursor_sequence_index` from any DTO assertions in these files.

- [ ] **Step 7: Run everything**

Run: `npx vitest run tests/integration/plan.test.ts tests/integration/plan-items-db.test.ts tests/integration/assignments.test.ts && npm run test:security`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add server/assignment-plan server/assignment/routes.ts server/mountRoutes.ts tests/integration/plan.test.ts tests/security
git commit -m "feat(assignment-plan): skip/done/reorder/add/remove/move engines + routes, skipped-history reads"
```

---

### Task 5: Template sync — coach edits propagate to every follower's queue

**Files:**
- Create: `server/assignment-plan/sync.ts`
- Modify: `server/program/days.ts` (call sync after the days write)
- Test: `tests/integration/plan-sync.test.ts`

**Interfaces:**
- Consumes: `replaceProgramDays` flow in `server/program/days.ts`; Task 1 `plan_apply_items`; Task 2 `mergeOrder`; `dateOfCell` from `server/program-schedule/next.js`; `ProgramDto` from `server/program/shared.js`.
- Produces:
  - `computeSyncTarget(program: Pick<ProgramDto, 'schedule_mode' | 'days'>, startDate: string, items: SyncItemRow[]): SyncEntry[]` — pure decider (spec §2.4 rules 1–5)
  - `syncPlansForProgram(supabase, orgId, programId): Promise<boolean>` — orchestration over every active/paused assignment, ≤3 retries per assignment on `plan_changed`
- Plan deviation DV2 applies: sync runs right after the days RPC in the same request, not the same transaction (rationale in the header table).

- [ ] **Step 1: Write the failing sync tests**

Create `tests/integration/plan-sync.test.ts` — this encodes acceptance walk-through #7 and spec §2.4:

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

interface ItemDto { id: string; position: number; status: string; source: string; program_day_id: string | null; workout: { id: string; name: string } | null; label: string | null; scheduled_date: string | null; skip_note: string | null }
interface PlanDto { plan_version: number; next: ItemDto | null; upcoming: ItemDto[]; optional: ItemDto[]; finished: ItemDto[] }
interface DayDto { id: string; workout_id: string | null; label: string | null }

const P = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }
const post = (path: string, token: string | null, body?: unknown) => api('POST', path, token, body)

describe('template sync — coach edits reach every follower (D5)', () => {
  let owner: TestUser, alva: TestUser
  let orgId: string
  let passA: string, passB: string, passC: string
  let program: string
  let days: DayDto[]
  let assignment: string
  const stamp = crypto.randomUUID().slice(0, 6)

  const plan = async () => (await (await api('GET', `/api/assignments/${orgId}/${assignment}/plan`, alva.token)).json()) as PlanDto
  const allPlanned = (p: PlanDto) => [p.next, ...p.upcoming, ...p.optional].filter(Boolean) as ItemDto[]

  beforeAll(async () => {
    ;[owner, alva] = await Promise.all([createTestUser('sy-owner', 'Jimmy'), createTestUser('sy-alva', 'Alva')])
    orgId = (await createOrgAs(owner, `Sync ${stamp}`)).id
    await addMember(orgId, alva.id, 'athlete')
    const ex = ((await (await post(`/api/exercises/${orgId}`, owner.token, { name: 'Knäböj' })).json()) as { id: string }).id
    const mk = async (name: string) => ((await (await post(`/api/workouts/${orgId}`, owner.token, { name, rows: [{ exercise_id: ex, prescription: P }] })).json()) as { id: string }).id
    passA = await mk('Pass A'); passB = await mk('Pass B'); passC = await mk('Pass C')
    const created = (await (await post(`/api/programs/${orgId}`, owner.token, {
      name: 'Grund', days: [{ workout_id: passA, label: 'Ett' }, { workout_id: passB, label: 'Två' }, { workout_id: passA, label: 'Tre' }],
    })).json()) as { id: string; days: DayDto[] }
    program = created.id
    days = created.days
    assignment = ((await (await post(`/api/assignments/${orgId}`, owner.token, { program_id: program, athlete_user_id: alva.id })).json()) as { id: string }).id
  })
  afterAll(async () => {
    await deleteOrg(orgId)
    await Promise.all([owner, alva].map((u) => deleteTestUser(u.id)))
  })

  it('field updates reach planned items; done/skipped are frozen; removed days delete their planned item; new days insert after their template predecessor; athlete items untouched', async () => {
    // Alva: does day 1, skips day 2, adds her own item, reorders nothing else
    let p = await plan()
    const [i1, i2, i3] = allPlanned(p)
    expect((await post(`/api/assignments/${orgId}/${assignment}/plan/items/${i1.id}/done`, alva.token)).status).toBe(200)
    expect((await post(`/api/assignments/${orgId}/${assignment}/plan/items/${i2.id}/skip`, alva.token, { reason: 'Sjuk' })).status).toBe(200)
    const added = await post(`/api/assignments/${orgId}/${assignment}/plan/items`, alva.token, { workout_id: passC, after_item_id: i3.id })
    expect(added.status).toBe(200)

    // Jimmy: renames day 3's workout binding (A→C), removes nothing yet, appends a new day after day 3
    const put = await api('PUT', `/api/programs/${orgId}/${program}/days`, owner.token, {
      days: [
        { id: days[0].id, workout_id: passA, label: 'Ett' },
        { id: days[1].id, workout_id: passB, label: 'Två' },
        { id: days[2].id, workout_id: passC, label: 'Tre v2' },
        { workout_id: passB, label: 'Fyra (ny)' },
      ],
    })
    expect(put.status).toBe(200)

    p = await plan()
    // day-3 item updated in place (workout + label), still planned, athlete's own item still present
    const day3Item = allPlanned(p).find((i) => i.program_day_id === days[2].id) as ItemDto
    expect(day3Item.workout?.id).toBe(passC)
    expect(day3Item.label).toBe('Tre v2')
    const athleteItem = allPlanned(p).find((i) => i.source === 'athlete')
    expect(athleteItem?.workout?.id).toBe(passC)
    // the NEW day landed directly after day 3's item (before the athlete's own — she anchored hers after i3? she anchored after i3 too;
    // template insertion goes directly after its predecessor's item, athlete item keeps its slot after that)
    const orderedIds = allPlanned(p).map((i) => i.label ?? i.workout?.name)
    expect(orderedIds).toContain('Fyra (ny)')
    expect(orderedIds.indexOf('Fyra (ny)')).toBe(orderedIds.indexOf('Tre v2') + 1)
    // frozen history: the done and skipped items are untouched
    expect(p.finished.find((i) => i.id === i1.id)?.status).toBe('done')
    expect(p.finished.find((i) => i.id === i2.id)?.skip_note).toBe('Sjuk')

    // Jimmy removes day 1 (whose item is done) and day 3 (planned)
    const put2 = await api('PUT', `/api/programs/${orgId}/${program}/days`, owner.token, {
      days: [
        { id: days[1].id, workout_id: passB, label: 'Två' },
      ],
    })
    expect(put2.status).toBe(200)
    p = await plan()
    // done item survives (program_day_id may go NULL via FK, the row stays); planned day-3 item is gone
    expect(p.finished.find((i) => i.id === i1.id)?.status).toBe('done')
    expect(allPlanned(p).some((i) => i.id === day3Item.id)).toBe(false)
    // athlete item still there
    expect(allPlanned(p).some((i) => i.source === 'athlete')).toBe(true)
  })

  it('weekly: sync recomputes dates from the template EXCEPT where the athlete moved the item', async () => {
    const weekly = (await (await post(`/api/programs/${orgId}`, owner.token, {
      name: 'Veckor', schedule_mode: 'weekly', length_weeks: 2,
      days: [{ workout_id: passA, week_number: 1, weekday: 1 }, { workout_id: passB, week_number: 1, weekday: 4 }],
    })).json()) as { id: string; days: DayDto[] }
    const wa = (await (await post(`/api/assignments/${orgId}/self?date=2026-08-24`, alva.token, { program_id: weekly.id, start_date: '2026-08-24' })).json()) as { id: string; plan: PlanDto }
    const items = [wa.plan.next, ...wa.plan.upcoming].filter(Boolean) as ItemDto[]
    // Alva moves Thursday's item to Wednesday
    expect((await post(`/api/assignments/${orgId}/${wa.id}/plan/items/${items[1].id}/move`, alva.token, { scheduled_date: '2026-08-26' })).status).toBe(200)
    // Jimmy moves BOTH template days one weekday forward
    const put = await api('PUT', `/api/programs/${orgId}/${weekly.id}/days`, owner.token, {
      days: [
        { id: weekly.days[0].id, workout_id: passA, week_number: 1, weekday: 2 },
        { id: weekly.days[1].id, workout_id: passB, week_number: 1, weekday: 5 },
      ],
    })
    expect(put.status).toBe(200)
    const p = (await (await api('GET', `/api/assignments/${orgId}/${wa.id}/plan?date=2026-08-24`, alva.token)).json()) as PlanDto
    const all = [p.next, ...p.upcoming].filter(Boolean) as ItemDto[]
    const monItem = all.find((i) => i.workout?.id === passA) as ItemDto
    const thuItem = all.find((i) => i.workout?.id === passB) as ItemDto
    expect(monItem.scheduled_date).toBe('2026-08-25') // followed the template (Mon→Tue)
    expect(thuItem.scheduled_date).toBe('2026-08-26') // the athlete's move survives (overridden)
  })
})
```

Run: `npx vitest run tests/integration/plan-sync.test.ts`
Expected: FAIL — sync does not exist (queues keep the old copy).

- [ ] **Step 2: Write `server/assignment-plan/sync.ts`**

```ts
/**
 * Template sync (spec §2.4, plan DV2): when the coach writes program_days, every ACTIVE or PAUSED
 * assignment's queue follows — for items not yet done/skipped. Decisions are pure TS
 * (computeSyncTarget); plan_apply_items applies each assignment atomically under its
 * plan_version. "Gjort är gjort": finished items are NEVER touched; athlete/coach-added items are
 * never touched; athlete reordering and weekly date-moves survive.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { dateOfCell } from '../program-schedule/next.js'
import type { ProgramDto } from '../program/shared.js'
import type { PlanItemSource, PlanItemStatus } from './shared.js'

export interface SyncItemRow {
  id: string
  position: number
  status: PlanItemStatus
  source: PlanItemSource
  program_day_id: string | null
  workout_id: string | null
  scheduled_date: string | null
  scheduled_date_overridden: boolean
  is_optional: boolean
  label: string | null
  notes: string | null
}

/** One entry of the full target list handed to plan_apply_items. */
export type SyncEntry =
  | { id: string; position: number; status: 'done' | 'skipped' }
  | { id?: string; position: number; status: 'planned'; program_day_id: string | null; workout_id: string | null; scheduled_date: string | null; is_optional: boolean; label: string | null; notes: string | null; source: PlanItemSource }

/**
 * Pure §2.4: returns the FULL target list (finished rows position-only, planned rows full).
 *  1. template day with a planned item → update fields (weekly date only when not overridden)
 *  2. template day removed → its planned item disappears from the list (deleted)
 *  3. template day with NO item at all → new planned entry directly after the item of the
 *     template's previous day if that item is planned, else at the END (sequence);
 *     weekly: slotted into date order among planned
 *  4. source ≠ 'program' items pass through untouched
 *  5. positions renumbered 1..N over the final order (finished keep their rank — DV1)
 */
export function computeSyncTarget(
  program: Pick<ProgramDto, 'schedule_mode' | 'days'>,
  startDate: string,
  items: SyncItemRow[],
): SyncEntry[] {
  const weekly = program.schedule_mode === 'weekly'
  const templateDays = program.days
  const dayById = new Map(templateDays.map((d) => [d.id, d]))
  const itemByDayId = new Map(items.filter((i) => i.program_day_id).map((i) => [i.program_day_id as string, i]))
  const sorted = [...items].sort((a, b) => a.position - b.position)

  // rule 1 + 2 + 4: walk current order, keep finished + non-program + still-existing program items
  type Slot = { kind: 'existing'; item: SyncItemRow } | { kind: 'new'; dayId: string }
  const slots: Slot[] = []
  for (const item of sorted) {
    if (item.status !== 'planned' || item.source !== 'program') {
      slots.push({ kind: 'existing', item })
      continue
    }
    if (item.program_day_id && dayById.has(item.program_day_id)) slots.push({ kind: 'existing', item })
    // else: dropped (rule 2)
  }

  // rule 3: insert brand-new template days
  const isNew = (dayId: string) => !itemByDayId.has(dayId)
  for (let d = 0; d < templateDays.length; d++) {
    const day = templateDays[d]
    if (!isNew(day.id)) continue
    let insertAt = slots.length // default: the end
    if (weekly) {
      const dayDate = day.week_number !== null && day.weekday !== null ? dateOfCell(startDate, day.week_number, day.weekday) : null
      if (dayDate) {
        const idx = slots.findIndex((s) => {
          if (s.kind !== 'existing' || s.item.status !== 'planned') return false
          return (s.item.scheduled_date ?? '') > dayDate
        })
        if (idx >= 0) insertAt = idx
      }
    } else {
      const prevDay = templateDays[d - 1]
      if (prevDay) {
        const prevItem = itemByDayId.get(prevDay.id)
        if (prevItem && prevItem.status === 'planned') {
          const idx = slots.findIndex((s) => s.kind === 'existing' && s.item.id === prevItem.id)
          if (idx >= 0) insertAt = idx + 1
        }
      } else {
        // first template day: before the first planned program item, else the end
        const idx = slots.findIndex((s) => s.kind === 'existing' && s.item.status === 'planned' && s.item.source === 'program')
        if (idx >= 0) insertAt = idx
      }
    }
    slots.splice(insertAt, 0, { kind: 'new', dayId: day.id })
    itemByDayId.set(day.id, { id: `new-${day.id}`, position: 0, status: 'planned', source: 'program', program_day_id: day.id, workout_id: day.workout_id, scheduled_date: null, scheduled_date_overridden: false, is_optional: day.is_optional, label: day.label, notes: day.notes })
  }

  // rules 1 + 5: emit with updated fields and positions 1..N
  return slots.map((s, i): SyncEntry => {
    const position = i + 1
    if (s.kind === 'new') {
      const day = dayById.get(s.dayId)!
      return {
        position, status: 'planned', program_day_id: day.id, workout_id: day.workout_id,
        scheduled_date: weekly && day.week_number !== null && day.weekday !== null ? dateOfCell(startDate, day.week_number, day.weekday) : null,
        is_optional: day.is_optional, label: day.label, notes: day.notes, source: 'program',
      }
    }
    const item = s.item
    if (item.status !== 'planned') return { id: item.id, position, status: item.status }
    if (item.source !== 'program' || !item.program_day_id || !dayById.has(item.program_day_id)) {
      return { id: item.id, position, status: 'planned', program_day_id: item.program_day_id, workout_id: item.workout_id, scheduled_date: item.scheduled_date, is_optional: item.is_optional, label: item.label, notes: item.notes, source: item.source }
    }
    const day = dayById.get(item.program_day_id)!
    const templateDate = weekly && day.week_number !== null && day.weekday !== null ? dateOfCell(startDate, day.week_number, day.weekday) : null
    return {
      id: item.id, position, status: 'planned', program_day_id: day.id, workout_id: day.workout_id,
      scheduled_date: item.scheduled_date_overridden ? item.scheduled_date : (templateDate ?? item.scheduled_date),
      is_optional: day.is_optional, label: day.label, notes: day.notes, source: 'program',
    }
  })
}

const SYNC_COLUMNS = 'id, position, status, source, program_day_id, workout_id, scheduled_date, scheduled_date_overridden, is_optional, label, notes'

/** Orchestration: every open assignment of the program, ≤3 attempts each on plan_changed. */
export async function syncPlansForProgram(supabase: SupabaseClient, orgId: string, programId: string, program: Pick<ProgramDto, 'schedule_mode' | 'days'>): Promise<boolean> {
  const { data, error } = await supabase
    .from('program_assignments')
    .select('id, start_date, plan_version')
    .eq('org_id', orgId)
    .eq('program_id', programId)
    .in('status', ['active', 'paused'])
  if (error) {
    console.error('[assignment-plan] sync assignments read failed', error.message)
    return false
  }
  for (const a of (data ?? []) as Array<{ id: string; start_date: string; plan_version: number }>) {
    let done = false
    for (let attempt = 0; attempt < 3 && !done; attempt++) {
      const read = await supabase
        .from('assignment_plan_items')
        .select(SYNC_COLUMNS)
        .eq('assignment_id', a.id)
        .eq('org_id', orgId)
        .order('position', { ascending: true })
      if (read.error) return false
      const version = await supabase.from('program_assignments').select('plan_version').eq('id', a.id).single()
      if (version.error) return false
      const target = computeSyncTarget(program, a.start_date, (read.data ?? []) as unknown as SyncItemRow[])
      const applied = await supabase.rpc('plan_apply_items', {
        p_assignment_id: a.id, p_org_id: orgId,
        p_expected_version: (version.data as { plan_version: number }).plan_version,
        p_items: target,
      })
      if (!applied.error) { done = true; continue }
      if (!applied.error.message.includes('plan_changed')) {
        console.error('[assignment-plan] sync apply failed', applied.error.message)
        return false
      }
    }
    if (!done) return false
  }
  return true
}
```

- [ ] **Step 3: Wire sync into `server/program/days.ts`**

In `replaceProgramDays`, after the `readProgram` call succeeds (the fresh program IS the new template), add:

```ts
  const program = await readProgram(supabase, orgId, programId)
  if (!program) return { ok: false, status: 404, error: 'not_found' }
  // Template sync (spec §2.4, plan DV2): every open follower's queue follows the new days.
  if (!(await syncPlansForProgram(supabase, orgId, programId, program))) {
    return { ok: false, status: 500, error: 'days_failed' }
  }
  return { ok: true, program }
```

with `import { syncPlansForProgram } from '../assignment-plan/sync.js'`. (`create` and `duplicate` also flow through `replaceProgramDays` — a brand-new program has zero assignments, so sync is a no-op there.)

- [ ] **Step 4: Run the tests**

Run: `npx vitest run tests/integration/plan-sync.test.ts tests/integration/plan.test.ts tests/integration/programs.test.ts`
Expected: PASS (also re-run the existing program suite — days writes now trigger sync).

- [ ] **Step 5: Commit**

```bash
git add server/assignment-plan/sync.ts server/program/days.ts tests/integration/plan-sync.test.ts
git commit -m "feat(assignment-plan): template sync — coach day edits propagate to open queues, athlete state preserved"
```

---

### Task 6: Session engine — start from a plan item, complete finishes it, `advance` dies

**Files:**
- Modify: `server/session/validate.ts`, `server/session/start.ts`, `server/session/snapshot.ts`, `server/session/complete.ts`, `server/session/shared.ts` + `server/session/read.ts` (add `plan_item_id` to columns/DTO), `server/session/correct.ts` (copy `plan_item_id`)
- Delete: `server/assignment/advance.ts`; the `POST /:orgId/:assignmentId/advance` route in `server/assignment/routes.ts`
- Test: `tests/integration/sessions.test.ts` (update), `tests/unit/session-derive.test.ts` (update), delete `tests/unit/assignment-validate.test.ts`'s advance cases if any, `tests/unit/schedule-next.test.ts` (keep — computeSchedule still exists for v1)

**Interfaces:**
- Consumes: Task 1's replaced `session_complete` RPC (`p_advance = {item_id, assignment_id} | null`, tolerant); Task 3's `AssignmentRowRecord.plan_version`.
- Produces:
  - Wire shape `POST /api/sessions/:orgId`: `{ assignment_id, plan_item_id } | { workout_id }` — `kind: 'plan_item' | 'adhoc'` internal only
  - `StartInput = { kind: 'plan_item'; assignment_id: string; plan_item_id: string } | { kind: 'adhoc'; workout_id: string }`
  - `START_FIELDS = ['assignment_id', 'plan_item_id', 'workout_id']`
  - `Snapshot['day']` gains `plan_item_id: string | null` and `plan_position: number | null`
  - `SessionRowRecord`/`SessionDto`/`SessionListItemDto` gain `plan_item_id: string | null`
  - Errors: 409 `item_not_planned` (item exists but is done/skipped), 400 `rest_day` (rest marker), rest unchanged. `cursor_moved` no longer exists anywhere.

- [ ] **Step 1: Update the failing tests**

In `tests/integration/sessions.test.ts` (it seeds assignments and starts sessions with `program_day_id`):
1. Everywhere a session is started from a plan: fetch the plan first and use its item id —
   ```ts
   const plan = (await (await api('GET', `/api/assignments/${orgId}/${assignmentId}/plan`, athlete.token)).json()) as { next: { id: string } | null; upcoming: Array<{ id: string }> }
   const res = await post(`/api/sessions/${orgId}`, athlete.token, { assignment_id: assignmentId, plan_item_id: plan.next!.id })
   ```
2. Replace cursor assertions after complete (`cursor_sequence_index` advanced) with plan assertions:
   ```ts
   const a = (await (await api('GET', `/api/assignments/${orgId}/${assignmentId}`, athlete.token)).json()) as Dto
   expect(a.plan?.finished.some((i) => i.session_id === session.id && i.status === 'done')).toBe(true)
   expect(a.plan?.next?.id).not.toBe(startedItemId)
   ```
3. ADD three new cases:
   - **Out-of-order start is allowed and completes THAT item** (the whole point):
     ```ts
     it('starting a non-next item is allowed; completing it finishes that item and next stays', async () => {
       const p0 = await plan(assignmentId)
       const later = p0.upcoming[1]
       const s = (await (await post(`/api/sessions/${orgId}`, athlete.token, { assignment_id: assignmentId, plan_item_id: later.id })).json()) as { id: string }
       expect((await post(`/api/sessions/${orgId}/${s.id}/complete`, athlete.token, {})).status).toBe(200)
       const p1 = await plan(assignmentId)
       expect(p1.next?.id).toBe(p0.next?.id)                          // next did not move
       expect(p1.finished.find((i) => i.id === later.id)?.status).toBe('done')
       expect(p1.finished.find((i) => i.id === later.id)?.session_id).toBe(s.id)
     })
     ```
   - **A non-planned item refuses to start** (409 `item_not_planned`): skip an item first, then `POST /api/sessions` with it → 409.
   - **Race tolerance:** start a session from item X, then skip X via the plan route, then complete the session → 200, session completed, item stays `skipped` (the RPC's tolerant branch; assert the item's status is still `skipped` and `session_id` null).
4. The old `kind: 'day'` 400-cases (`invalid_program_day`) become `invalid_plan_item`; `rest_day` now means "the ITEM is a rest marker".
5. Correction-session tests: assert the correction copies `plan_item_id` but completing it does NOT touch the plan (item already done by the original).

In `tests/unit/session-derive.test.ts`: replace any `cursor_sequence_index` fixtures with `plan_version: 1` on assignment fixtures. Whatever asserts `planCursorAdvance` gets deleted with it.

Run: `npx vitest run tests/integration/sessions.test.ts`
Expected: FAIL — server still expects `program_day_id`.

- [ ] **Step 2: `server/session/validate.ts` — the wire shape**

Replace `START_FIELDS` and the start section:

```ts
/** Client-writable on POST /:orgId (G5). athlete_user_id / status / snapshot are server-owned. */
export const START_FIELDS = ['assignment_id', 'plan_item_id', 'workout_id'] as const
// …
export type StartInput =
  | { kind: 'plan_item'; assignment_id: string; plan_item_id: string }
  | { kind: 'adhoc'; workout_id: string }

/** Body already copied through START_FIELDS. Exactly one shape: {assignment_id, plan_item_id} or {workout_id}. */
export function normalizeStart(body: Record<string, unknown>): Validation<StartInput> {
  const hasItem = body.assignment_id !== undefined || body.plan_item_id !== undefined
  const hasWorkout = body.workout_id !== undefined
  if (hasItem && hasWorkout) return { ok: false, error: 'invalid_body' }
  if (hasItem) {
    if (!isUuid(body.assignment_id)) return { ok: false, error: 'invalid_assignment' }
    if (!isUuid(body.plan_item_id)) return { ok: false, error: 'invalid_plan_item' }
    return { ok: true, value: { kind: 'plan_item', assignment_id: body.assignment_id, plan_item_id: body.plan_item_id } }
  }
  if (hasWorkout) {
    if (!isUuid(body.workout_id)) return { ok: false, error: 'invalid_workout' }
    return { ok: true, value: { kind: 'adhoc', workout_id: body.workout_id } }
  }
  return { ok: false, error: 'invalid_body' }
}
```

- [ ] **Step 3: `server/session/snapshot.ts` — the day block carries the item**

Extend the `Snapshot['day']` type and `buildSnapshot` signature:

```ts
  day: {
    id: string
    label: string | null
    notes: string | null
    sequence_index: number | null
    week_number: number | null
    weekday: number | null
    is_optional: boolean
    /** slice "plan queue": the queue item this prescription was started from (history truth). */
    plan_item_id: string | null
    plan_position: number | null
  } | null
// buildSnapshot gains an optional planItem argument:
export function buildSnapshot(
  workout: WorkoutDto,
  day: ProgramDayDto | null,
  program: { id: string; name: string; schedule_mode: ScheduleMode } | null,
  planItem: { id: string; position: number; label: string | null; notes: string | null; is_optional: boolean } | null = null,
): Snapshot {
  // … rows unchanged …
    day: day
      ? { id: day.id, label: planItem?.label ?? day.label, notes: planItem?.notes ?? day.notes, sequence_index: day.sequence_index, week_number: day.week_number, weekday: day.weekday, is_optional: planItem?.is_optional ?? day.is_optional, plan_item_id: planItem?.id ?? null, plan_position: planItem?.position ?? null }
      : planItem
        ? { id: planItem.id, label: planItem.label, notes: planItem.notes, sequence_index: null, week_number: null, weekday: null, is_optional: planItem.is_optional, plan_item_id: planItem.id, plan_position: planItem.position }
        : null,
```

`readSnapshot`'s defensive reader needs no change (extra fields pass through), but keep the `day` fallback `null` as-is.

- [ ] **Step 4: `server/session/start.ts` — bind the item**

Replace the `input.kind === 'day'` branch with:

```ts
  let planItem: { id: string; position: number; label: string | null; notes: string | null; is_optional: boolean } | null = null
  const input = v.value
  if (input.kind === 'plan_item') {
    const a = await readAssignmentRow(supabase, orgId, input.assignment_id)
    // G3 + G6: inside the org AND the caller's own — anything else is the uniform object denial.
    if (!a || a.athlete_user_id.toLowerCase() !== actorUserId.toLowerCase()) return { ok: false, status: 404, error: 'not_found' }
    if (a.status !== 'active') return { ok: false, status: 409, error: 'not_active' }
    const { data: item, error: itemErr } = await supabase
      .from('assignment_plan_items')
      .select('id, assignment_id, program_day_id, workout_id, position, label, notes, is_optional, status')
      .eq('id', input.plan_item_id)
      .eq('assignment_id', a.id)
      .eq('org_id', orgId)
      .maybeSingle()
    if (itemErr) return { ok: false, status: 500, error: 'create_failed' }
    if (!item) return { ok: false, status: 404, error: 'not_found' } // G3: foreign/missing item — uniform
    const it = item as { id: string; assignment_id: string; program_day_id: string | null; workout_id: string | null; position: number; label: string | null; notes: string | null; is_optional: boolean; status: string }
    if (it.status !== 'planned') return { ok: false, status: 409, error: 'item_not_planned' }
    if (!it.workout_id) return { ok: false, status: 400, error: 'rest_day' }
    const programs = await readProgramsWithDays(supabase, orgId, [a.program_id])
    if (!programs) return { ok: false, status: 500, error: 'create_failed' }
    const p = programs.get(a.program_id)
    if (!p || p.deleted) return { ok: false, status: 404, error: 'not_found' }
    const d = it.program_day_id ? (p.days.find((x) => x.id === it.program_day_id) ?? null) : null
    if (d?.workout?.deleted) return { ok: false, status: 409, error: 'workout_unavailable' }
    workoutId = it.workout_id
    assignmentId = a.id
    programDayId = it.program_day_id
    day = d
    planItem = { id: it.id, position: it.position, label: it.label, notes: it.notes, is_optional: it.is_optional }
    program = { id: p.id, name: p.name, schedule_mode: p.schedule_mode }
  } else {
    workoutId = input.workout_id
  }
```

then `const snapshot = buildSnapshot(workout, day, program, planItem)` and add `plan_item_id: planItem?.id ?? null` to the `.insert({ … })` object. Starting a **non-next** item is allowed by construction — nothing here compares against "next".

- [ ] **Step 5: `server/session/complete.ts` — finish the item, not the cursor**

Replace the whole "D9" block and the import of `planCursorAdvance`/`readProgramsWithDays`:

```ts
  // Queue rule: a session started from a plan item completes THAT item — in the same transaction,
  // tolerant to races (the RPC skips silently when the item is no longer planned). Corrections
  // never touch the plan (the original session already finished the item).
  let advance: { item_id: string; assignment_id: string } | null = null
  if (row.assignment_id && row.plan_item_id && !row.corrects_session_id) {
    advance = { item_id: row.plan_item_id, assignment_id: row.assignment_id }
  }

  const { error } = await supabase.rpc('session_complete', {
    p_session_id: sessionId,
    p_org_id: orgId,
    p_athlete_notes: v.value.athlete_notes,
    p_rpe: v.value.rpe_session,
    p_advance: advance,
    p_supersedes: row.corrects_session_id,
  })
  if (error) {
    if (error.message.includes('session_not_in_progress')) return { ok: false, status: 409, error: 'not_in_progress' }
    console.error('[session] complete failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
```

The `date` parameter of `completeSession` is now unused for plan maths — keep the signature (the route still parses `?date=`; it stays for future use and the v1 contract), just delete the dead imports.

- [ ] **Step 6: `plan_item_id` through the session read path + corrections**

- `server/session/shared.ts`: add `plan_item_id: string | null` to the session row record, the DTO(s) and the shared column list (find the `SESSION_…COLUMNS` constant — add `plan_item_id` next to `program_day_id`).
- `server/session/read.ts`: no query change beyond the column list.
- `server/session/correct.ts`: where the correction row is inserted copying `assignment_id`/`program_day_id`/`workout_id`, also copy `plan_item_id`.

- [ ] **Step 7: Delete the advance path**

```bash
git rm server/assignment/advance.ts
```
- In `server/assignment/routes.ts`: delete the `app.post('/:orgId/:assignmentId/advance', …)` block and the `advanceAssignmentCursor` import; update the file-header gate comment (advance row out, plan router referenced).
- Search-and-destroy: `grep -rn "advance\|cursor_moved\|planCursorAdvance" server/ tests/ app/src` — every remaining reference is either deleted with its test or replaced per Tasks 4–8. `tests/security/*` matrices drop the advance probes (added plan probes in Task 4).

- [ ] **Step 8: Run everything server-side**

Run: `npx vitest run && npm run test:security && npm run typecheck:server`
Expected: ALL PASS — this is the task where the whole server suite must be green again (Tasks 3–6 form the refactor window).

- [ ] **Step 9: Commit**

```bash
git add -A server tests
git commit -m "feat(session): start/complete against plan items; delete the cursor advance path"
```

---

### Task 7: `/api/v1` — frozen contract kept, additive plan fields

**Files:**
- Modify: `server/api-v1/openapi.ts`, `server/api-v1/routes.ts`
- Test: `tests/unit/api-v1-openapi.test.ts` (parity holds), `tests/integration/api-v1.test.ts` (update import cases)

**Interfaces:**
- Consumes: Task 3 `findPlannedItemForDay`; the derived `cursor_sequence_index`/`schedule` already on `AssignmentDto`.
- Produces: `V1_VERSION = '1.1.0'`; Assignment schema: `cursor_sequence_index` marked `deprecated: true`, new `plan_version` + `plan` fields; SessionImport accepts `plan_item_id` as an alternative to `program_day_id`.

- [ ] **Step 1: Update the failing v1 integration tests**

In `tests/integration/api-v1.test.ts`:
- The existing `POST /sessions` import with `assignment_id + program_day_id` MUST STILL PASS unchanged (that is the point). Verify those cases still assert 201.
- ADD: import with `assignment_id + plan_item_id` → 201; import with a `program_day_id` whose only item is already done → 409 envelope with `details.reason === 'item_not_planned'`.
- ADD: `GET /assignments/:id` still returns `cursor_sequence_index` (a number) and `schedule` (an object) — the freeze regression test:
  ```ts
  it('frozen v1 fields survive the cursor drop: cursor_sequence_index + schedule are derived, plan is additive', async () => {
    const a = (await (await v1('GET', `/assignments/${assignmentId}`, key)).json()) as { data: { cursor_sequence_index: number; schedule: { mode: string } | null; plan: { next: unknown } | null; plan_version: number } }
    expect(typeof a.data.cursor_sequence_index).toBe('number')
    expect(a.data.schedule?.mode).toBeTruthy()
    expect(a.data.plan).toBeTruthy()
    expect(a.data.plan_version).toBeGreaterThanOrEqual(1)
  })
  ```
  (Use the file's own `v1()` helper/key fixtures.)

Run: `npx vitest run tests/integration/api-v1.test.ts tests/unit/api-v1-openapi.test.ts`
Expected: the new cases FAIL (import path still forwards program_day_id to startSession which now rejects it).

- [ ] **Step 2: `server/api-v1/routes.ts` — resolve `program_day_id` server-side**

In the `app.post('/sessions', …)` handler, before the `startSession` call, replace

```ts
    const started = await startSession(supabase, orgId, userId, { assignment_id: body.assignment_id, program_day_id: body.program_day_id, workout_id: body.workout_id })
```

with

```ts
    // Frozen import contract (docs/EXTERNAL-API.md): program_day_id is still accepted and resolved
    // to the caller's first PLANNED item for that day; plan_item_id is the additive alternative.
    let planItemId = body.plan_item_id
    if (planItemId === undefined && body.program_day_id !== undefined) {
      if (!isUuid(body.assignment_id) || !isUuid(body.program_day_id)) {
        return apiError(c, 'validation_error', 'assignment_id and program_day_id must be uuids', { reason: 'invalid_plan_item' })
      }
      const resolved = await findPlannedItemForDay(supabase, orgId, body.assignment_id, body.program_day_id)
      if (!resolved) return engineError(c, { status: 409, error: 'item_not_planned' })
      planItemId = resolved
    }
    const started = await startSession(supabase, orgId, userId, { assignment_id: body.assignment_id, plan_item_id: planItemId, workout_id: body.workout_id })
```

with `import { findPlannedItemForDay } from '../assignment-plan/read.js'` (and `isUuid` from wherever the handler already imports it). Note the day-resolution runs under the route's own auth (key owner) and `startSession` re-binds ownership — a foreign assignment still dies with the uniform 404.

- [ ] **Step 3: `server/api-v1/openapi.ts` — schema + version**

1. `export const V1_VERSION = '1.1.0'` (additive → minor).
2. In the `assignment` schema object (≈L397): change the `cursor_sequence_index` property to
   ```ts
   cursor_sequence_index: { type: 'integer', deprecated: true, description: 'DERIVED since 1.1.0 (the plan queue replaced the cursor): sequence = number of done required plan items; weekly = 0. Sunset per the version lifecycle; read plan instead.' },
   ```
   and add
   ```ts
   plan_version: { type: 'integer', description: 'Optimistic-concurrency token of the athlete plan queue (1.1.0).' },
   plan: nullable({ type: 'object', additionalProperties: true, description: 'The athlete plan queue, server-computed (next/upcoming/optional/finished) — additive since 1.1.0.' }),
   ```
3. In `sessionImport` (≈L439): update the two descriptions and add the field:
   ```ts
   workout_id: { ...uuid, description: 'Ad hoc session on a workout (exactly one of workout_id OR assignment_id + (plan_item_id | program_day_id)).' },
   assignment_id: { ...uuid, description: 'Together with plan_item_id (or the legacy program_day_id): an item of the key owner\'s own active assignment plan.' },
   program_day_id: { ...uuid, description: 'Legacy: resolved server-side to the first planned plan item for this day (409 item_not_planned when none).' },
   plan_item_id: { ...uuid, description: 'A planned item of the assignment\'s queue (1.1.0).' },
   ```
4. The `schedule` schema description gains one sentence: `'Deprecated shape derived from the plan since 1.1.0.'` — do NOT set `deprecated` on routes (no lifecycle change; purely additive gate does not fire).

- [ ] **Step 4: Run**

Run: `npx vitest run tests/unit/api-v1-openapi.test.ts tests/integration/api-v1.test.ts`
Expected: PASS (parity test regenerates from V1_ROUTES — unchanged inventory, changed component schemas).

- [ ] **Step 5: Commit**

```bash
git add server/api-v1 tests
git commit -m "feat(api-v1): keep the frozen assignment/session contract over the plan queue (derived cursor, additive plan fields) — 1.1.0"
```

---

### Task 8: Frontend data layer — Plan types, `usePlan` hooks, helper rewrite, locale keys

**Files:**
- Modify: `app/src/hooks/useAssignments.ts`, `app/src/hooks/useSessions.ts`, `app/src/lib/query-keys.ts`, `app/src/lib/schedule.ts`
- Create: `app/src/hooks/usePlan.ts`
- Modify: `app/src/locales/sv/assignments.json`, `app/src/locales/en/assignments.json`, `app/src/locales/sv/sessions.json`, `app/src/locales/en/sessions.json`
- Test: `app/src/hooks/usePlan.test.tsx` (the 409-rollback test)

**Interfaces:**
- Consumes: the Task 4 route surface (mutations answer `Assignment` with `plan` embedded; `GET …/plan` answers `Plan`).
- Produces (Tasks 10–13 import these — exact names):
  - Types in `useAssignments.ts`: `PlanItemStatus`, `PlanItemSource`, `PlanItem`, `Plan`, `SkippedItem`; `Assignment` drops `cursor_sequence_index`/`schedule`/`days`, gains `plan_version: number` + `plan: Plan | null`; `Schedule` type and `useAdvanceAssignment` are DELETED.
  - `usePlan(orgId, assignmentId)`, `useSkipPlanItem(orgId, assignmentId)`, `useCompletePlanItem(orgId, assignmentId)`, `useReorderPlan(orgId, assignmentId)`, `useAddPlanItem(orgId, assignmentId)`, `useRemovePlanItem(orgId, assignmentId)`, `useMovePlanItem(orgId, assignmentId)`, `useMySkippedItems(orgId)`, `plannedIds(plan)` helper
  - `qk.plan(orgId, assignmentId)`, `qk.skippedItems(orgId)`
  - `schedule.ts`: `itemName(item, t)`, `itemMeta(item, t)`, `progressLabel(plan, t)`, keep `weekdayKey`/`formatShortDate`/`isOpen`; `dayName`/`dayMeta`/`isDayDone` DELETED
  - `useSessions.ts`: `StartSessionInput = { assignment_id: string; plan_item_id: string } | { workout_id: string }`; `SessionListItem`/`Session` + `plan_item_id: string | null`; `Snapshot['day']` + `plan_item_id: string | null` + `plan_position: number | null`
  - All `queue.*` locale keys (the single authoritative list is in Step 5 — later tasks only CONSUME keys, never invent new ones)

- [ ] **Step 1: Write the failing rollback test**

Create `app/src/hooks/usePlan.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { ApiError } from '@/lib/api-client'
import type { Plan, PlanItem } from '@/hooks/useAssignments'

const apiJson = vi.fn()
vi.mock('@/lib/api-client', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/api-client')>()
  return { ...mod, apiJson: (...args: unknown[]) => apiJson(...args) }
})

import { usePlan, useReorderPlan, plannedIds } from './usePlan'
import { qk } from '@/lib/query-keys'

const item = (id: string, position: number, over: Partial<PlanItem> = {}): PlanItem => ({
  id, position, status: 'planned', source: 'program', program_day_id: null,
  workout: { id: 'w1', name: `Pass ${id}`, est_duration_min: null, exercise_count: 1, deleted: false, cover_url: null },
  label: null, notes: null, is_optional: false, scheduled_date: null, scheduled_date_overridden: false,
  skip_note: null, session_id: null, status_changed_at: null, ...over,
})
const plan = (): Plan => ({
  mode: 'sequence', phase: 'active', plan_version: 3,
  next: item('a', 1), today: [item('a', 1)], upcoming: [item('b', 2), item('c', 3)], optional: [], finished: [],
  done_count: 0, skipped_count: 0, total_required: 3, next_date: null,
})

describe('useReorderPlan — optimistic with 409 rollback (state rule: never a different order than the server after a 409)', () => {
  let qc: QueryClient
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>

  beforeEach(() => {
    qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    apiJson.mockReset()
  })

  it('applies the new order immediately, rolls back to the snapshot on 409 plan_changed, then refetches', async () => {
    qc.setQueryData(qk.plan('o1', 'a1'), plan())
    apiJson.mockRejectedValueOnce(new ApiError(409, 'plan_changed', { error: 'plan_changed' }))
    apiJson.mockResolvedValueOnce(plan()) // the refetch after invalidation

    const { result } = renderHook(() => useReorderPlan('o1', 'a1'), { wrapper })
    const ids = plannedIds(plan())
    expect(ids).toEqual(['a', 'b', 'c'])
    await act(async () => {
      await result.current.mutateAsync({ item_ids: ['c', 'a', 'b'], plan_version: 3 }).catch(() => undefined)
    })
    // rolled back to the server snapshot
    const after = qc.getQueryData<Plan>(qk.plan('o1', 'a1'))
    expect(after?.next?.id).toBe('a')
    expect(after?.upcoming.map((i) => i.id)).toEqual(['b', 'c'])
    await waitFor(() => expect(result.current.isError).toBe(true))
  })

  it('usePlan hits GET …/plan with the local date and the right key', async () => {
    apiJson.mockResolvedValueOnce(plan())
    const { result } = renderHook(() => usePlan('o1', 'a1'), { wrapper })
    await waitFor(() => expect(result.current.data).toBeTruthy())
    expect(String(apiJson.mock.calls[0][0])).toMatch(/^\/api\/assignments\/o1\/a1\/plan\?date=\d{4}-\d{2}-\d{2}$/)
  })
})
```

Run: `npm run test:app -- src/hooks/usePlan.test.tsx`
Expected: FAIL — `usePlan.ts` does not exist.

- [ ] **Step 2: Types + key factory**

`app/src/lib/query-keys.ts` — add after `assignment`:

```ts
  /** One assignment's plan queue (program page + coach plan page; Idag reads the embedded assignment.plan). */
  plan: (orgId: string, assignmentId: string) => ['org', orgId, 'assignments', 'plan', assignmentId] as const,
  /** The caller's skipped items (history). Under assignmentsRoot so plan mutations invalidate it. */
  skippedItems: (orgId: string) => ['org', orgId, 'assignments', 'skipped', 'mine'] as const,
```

`app/src/hooks/useAssignments.ts`:
- DELETE the `Schedule` interface and `useAdvanceAssignment`; delete the `ProgramDay` import if now unused.
- ADD (mirrors `server/assignment-plan/next.ts` + `shared.ts` one-to-one):

```ts
/** Mirrors server/assignment-plan/shared.ts + next.ts — computed by the server, never here. */
export type PlanItemStatus = 'planned' | 'done' | 'skipped'
export type PlanItemSource = 'program' | 'athlete' | 'coach'
export interface PlanItem {
  id: string
  position: number
  status: PlanItemStatus
  source: PlanItemSource
  program_day_id: string | null
  workout: { id: string; name: string; est_duration_min: number | null; exercise_count: number; deleted: boolean; cover_url: string | null } | null
  label: string | null
  notes: string | null
  is_optional: boolean
  scheduled_date: string | null
  scheduled_date_overridden: boolean
  skip_note: string | null
  session_id: string | null
  status_changed_at: string | null
}
export interface Plan {
  mode: ScheduleMode
  phase: 'upcoming' | 'active' | 'ended'
  plan_version: number
  next: PlanItem | null
  today: PlanItem[]
  upcoming: PlanItem[]
  optional: PlanItem[]
  finished: PlanItem[]
  done_count: number
  skipped_count: number
  total_required: number
  next_date: string | null
}
/** Mirrors server/assignment-plan/read.ts SkippedItemDto (history rows). */
export interface SkippedItem extends PlanItem {
  assignment_id: string
  program: { id: string; name: string } | null
}
```

- In `Assignment`: remove `cursor_sequence_index: number`, `schedule: Schedule | null`, `days?: ProgramDay[]`; add `plan_version: number` and `plan: Plan | null`.

`app/src/hooks/useSessions.ts`:
- `export type StartSessionInput = { assignment_id: string; plan_item_id: string } | { workout_id: string }`
- Add `plan_item_id: string | null` to `SessionListItem` (after `program_day_id`).
- In `Snapshot['day']` add `plan_item_id: string | null; plan_position: number | null`.
- Update `useStartSession`'s doc comment: "a plan item of my assignment, or an ad hoc workout".

- [ ] **Step 3: Write `app/src/hooks/usePlan.ts`**

```ts
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import { localToday, type Assignment, type Plan, type PlanItem, type SkippedItem } from './useAssignments'

/**
 * The plan-queue hooks (spec §4.5). Every mutation answers the fresh Assignment (plan embedded);
 * caches are primed from it and the assignment root is invalidated (Idag reads the embedded
 * plan from /mine, the plan pages read qk.plan). Reorder is optimistic with a hard rule: after a
 * 409 the list must equal the server's order (snapshot rollback + refetch, calm inline sentence).
 */

/** The full planned id list in display order — EXACTLY what POST …/reorder expects. */
export function plannedIds(plan: Plan): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const i of [plan.next, ...plan.upcoming, ...plan.optional]) {
    if (i && !seen.has(i.id)) { seen.add(i.id); out.push(i.id) }
  }
  return out
}

function primeAndInvalidate(qc: QueryClient, orgId: string, assignmentId: string, a: Assignment) {
  qc.setQueryData(qk.assignment(orgId, assignmentId), a)
  if (a.plan) qc.setQueryData(qk.plan(orgId, assignmentId), a.plan)
  void qc.invalidateQueries({ queryKey: qk.assignmentsRoot(orgId) })
}

export function usePlan(orgId: string | undefined, assignmentId: string | undefined) {
  return useQuery({
    queryKey: qk.plan(orgId ?? '', assignmentId ?? ''),
    queryFn: () => apiJson<Plan>(`/api/assignments/${orgId}/${assignmentId}/plan?date=${localToday()}`),
    enabled: !!orgId && !!assignmentId,
  })
}

export function useSkipPlanItem(orgId: string, assignmentId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { itemId: string; reason?: string | null }) =>
      apiJson<Assignment>(`/api/assignments/${orgId}/${assignmentId}/plan/items/${p.itemId}/skip?date=${localToday()}`, { method: 'POST', body: JSON.stringify({ reason: p.reason ?? null }) }),
    onSuccess: (a) => primeAndInvalidate(qc, orgId, assignmentId, a),
  })
}

/** "Gjort utanför appen" / rest marker "Klar" — done WITHOUT a session, by design. */
export function useCompletePlanItem(orgId: string, assignmentId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { itemId: string }) =>
      apiJson<Assignment>(`/api/assignments/${orgId}/${assignmentId}/plan/items/${p.itemId}/done?date=${localToday()}`, { method: 'POST' }),
    onSuccess: (a) => {
      primeAndInvalidate(qc, orgId, assignmentId, a)
      void qc.invalidateQueries({ queryKey: qk.sessionsRoot(orgId) })
    },
  })
}

export function useAddPlanItem(orgId: string, assignmentId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { workout_id: string; after_item_id?: string | null }) =>
      apiJson<Assignment>(`/api/assignments/${orgId}/${assignmentId}/plan/items?date=${localToday()}`, { method: 'POST', body: JSON.stringify(p) }),
    onSuccess: (a) => primeAndInvalidate(qc, orgId, assignmentId, a),
  })
}

export function useRemovePlanItem(orgId: string, assignmentId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { itemId: string }) =>
      apiJson<Assignment>(`/api/assignments/${orgId}/${assignmentId}/plan/items/${p.itemId}?date=${localToday()}`, { method: 'DELETE' }),
    onSuccess: (a) => primeAndInvalidate(qc, orgId, assignmentId, a),
  })
}

export function useMovePlanItem(orgId: string, assignmentId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { itemId: string; scheduled_date: string }) =>
      apiJson<Assignment>(`/api/assignments/${orgId}/${assignmentId}/plan/items/${p.itemId}/move?date=${localToday()}`, { method: 'POST', body: JSON.stringify({ scheduled_date: p.scheduled_date }) }),
    onSuccess: (a) => primeAndInvalidate(qc, orgId, assignmentId, a),
  })
}

/** Optimistic apply of an id order onto a cached Plan (display groups recomputed like the server). */
function applyOrder(plan: Plan, itemIds: string[]): Plan {
  const byId = new Map([plan.next, ...plan.upcoming, ...plan.optional].filter((i): i is PlanItem => !!i).map((i) => [i.id, i]))
  const ordered = itemIds.map((id) => byId.get(id)).filter((i): i is PlanItem => !!i)
  const required = ordered.filter((i) => !i.is_optional)
  return { ...plan, next: required[0] ?? null, today: required[0] ? [required[0]] : [], upcoming: required.slice(1), optional: ordered.filter((i) => i.is_optional) }
}

export function useReorderPlan(orgId: string, assignmentId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { item_ids: string[]; plan_version: number }) =>
      apiJson<Assignment>(`/api/assignments/${orgId}/${assignmentId}/plan/reorder?date=${localToday()}`, { method: 'POST', body: JSON.stringify(p) }),
    onMutate: async (p) => {
      await qc.cancelQueries({ queryKey: qk.plan(orgId, assignmentId) })
      const prevPlan = qc.getQueryData<Plan>(qk.plan(orgId, assignmentId))
      if (prevPlan) qc.setQueryData<Plan>(qk.plan(orgId, assignmentId), applyOrder(prevPlan, p.item_ids))
      const prevMine = qc.getQueriesData<Assignment[]>({ queryKey: qk.myAssignments(orgId) })
      for (const [key, list] of prevMine) {
        if (!list) continue
        qc.setQueryData(key, list.map((a) => (a.id === assignmentId && a.plan ? { ...a, plan: applyOrder(a.plan, p.item_ids) } : a)))
      }
      return { prevPlan, prevMine }
    },
    onError: (_err, _p, ctx) => {
      if (ctx?.prevPlan) qc.setQueryData(qk.plan(orgId, assignmentId), ctx.prevPlan)
      for (const [key, list] of ctx?.prevMine ?? []) qc.setQueryData(key, list)
    },
    onSuccess: (a) => primeAndInvalidate(qc, orgId, assignmentId, a),
    onSettled: (_a, err) => {
      if (err) void qc.invalidateQueries({ queryKey: qk.assignmentsRoot(orgId) }) // refetch server truth after rollback
    },
  })
}

export function useMySkippedItems(orgId: string | undefined) {
  return useQuery({
    queryKey: qk.skippedItems(orgId ?? ''),
    queryFn: () => apiJson<SkippedItem[]>(`/api/assignments/${orgId}/mine/skipped?limit=100`),
    enabled: !!orgId,
  })
}
```

- [ ] **Step 4: Rewrite `app/src/lib/schedule.ts`**

Full new content (keep the filename — every import site is updated in Tasks 11–13):

```ts
import type { TFunction } from 'i18next'
import type { Assignment, Plan, PlanItem } from '@/hooks/useAssignments'

/**
 * Presentation helpers for the server-computed plan (server/assignment-plan/next.ts). Nothing
 * here decides what is "next" — the server did; these only turn the DTO into Swedish sentences.
 */

/** ISO weekday 1–7 → locale key (assignments:weekday.N). */
export function weekdayKey(weekday: number): string {
  return `weekday.${weekday}`
}

/** The item's display name: label if set, else the workout name, else the rest fallback. */
export function itemName(item: PlanItem, t: TFunction): string {
  if (item.label) return item.label
  if (item.workout) return item.workout.name
  return t('assignments:day.rest')
}

/** Meta line under an item: "3 övningar · 45 min" — empty for rest markers. */
export function itemMeta(item: PlanItem, t: TFunction): string {
  if (!item.workout) return ''
  const parts = [t('assignments:day.exercises', { count: item.workout.exercise_count })]
  if (item.workout.est_duration_min) parts.push(t('assignments:day.minutes', { n: item.workout.est_duration_min }))
  return parts.join(' · ')
}

/** "12 av 48 klara" / "Börjar {{date}}" / "Klart" — the one-line position label. */
export function progressLabel(plan: Plan | null, t: TFunction): string {
  if (!plan || plan.total_required === 0) return ''
  if (plan.phase === 'ended') return t('assignments:progress.ended')
  if (plan.phase === 'upcoming') return t('assignments:progress.upcoming', { date: plan.next_date ?? '' })
  return t('assignments:queue.progress', { done: plan.done_count, total: plan.total_required })
}

/** Local `YYYY-MM-DD` → "tors 20 aug" (sv) via Intl — display only. */
export function formatShortDate(iso: string, locale: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(date)
}

/** True while the assignment is being followed. */
export function isOpen(a: Pick<Assignment, 'status'>): boolean {
  return a.status === 'active' || a.status === 'paused'
}
```

- [ ] **Step 5: Locale keys — THE authoritative `queue.*` list**

In `app/src/locales/sv/assignments.json` add (keys alphabetical; `queue` sorts between `progress` and `status`; also add `"viewPlan": "Visa plan"` inside the existing `athlete` object):

```json
"queue": {
  "addToPlan": "Lägg in i planen",
  "allWorkouts": "Alla pass",
  "changed": "Planen ändrades — laddar om.",
  "doneOutside": "Gjort utanför appen",
  "doneTitle": "Klara",
  "edit": "Ändra",
  "editDone": "Klart",
  "errors": {
    "generic": "Något gick fel. Försök igen.",
    "item_not_planned": "Passet är redan avklarat — laddar om.",
    "item_not_removable": "Bara egna tillagda pass kan tas bort.",
    "not_active": "Programmet är pausat eller avslutat.",
    "plan_changed": "Planen ändrades — laddar om."
  },
  "favorites": "Favoriter",
  "findNew": "Hitta ett nytt program",
  "finishedTitle": "Du är igenom {{name}}. Bra jobbat!",
  "fromDate": "från {{date}}",
  "moveDate": "Flytta till annan dag",
  "moveDateSave": "Flytta",
  "moveToNext": "Flytta upp till nästa",
  "next": "Nästa",
  "optionalTitle": "Valfritt när som helst",
  "planTitle": "Plan",
  "progress": "{{done}} av {{total}} klara",
  "removeItem": "Ta bort",
  "restDone": "Klar",
  "restart": "Börja om",
  "showAll": "Visa alla ({{count}})",
  "skip": "Hoppa över",
  "skipReasonLabel": "Anledning (valfritt)",
  "skipReasons": {
    "annat": "Annat",
    "ingentid": "Ingen tid",
    "ont": "Ont",
    "sjuk": "Sjuk"
  },
  "skippedRow": "Hoppade över",
  "somethingElse": "Gör ett annat",
  "startNow": "Starta nu",
  "upcoming": "Kommande",
  "upcomingInPlan": "Kommande i planen"
}
```

English (`en/assignments.json`, same structure): `"addToPlan": "Add to plan"`, `"allWorkouts": "All workouts"`, `"changed": "The plan changed — reloading."`, `"doneOutside": "Done outside the app"`, `"doneTitle": "Done"`, `"edit": "Edit"`, `"editDone": "Done"`, errors `{ "generic": "Something went wrong. Try again.", "item_not_planned": "This workout is already settled — reloading.", "item_not_removable": "Only workouts you added yourself can be removed.", "not_active": "The program is paused or finished.", "plan_changed": "The plan changed — reloading." }`, `"favorites": "Favourites"`, `"findNew": "Find a new program"`, `"finishedTitle": "You made it through {{name}}. Well done!"`, `"fromDate": "since {{date}}"`, `"moveDate": "Move to another day"`, `"moveDateSave": "Move"`, `"moveToNext": "Move up to next"`, `"next": "Next"`, `"optionalTitle": "Optional anytime"`, `"planTitle": "Plan"`, `"progress": "{{done}} of {{total}} done"`, `"removeItem": "Remove"`, `"restDone": "Done"`, `"restart": "Start over"`, `"showAll": "Show all ({{count}})"`, `"skip": "Skip"`, `"skipReasonLabel": "Reason (optional)"`, `"skipReasons": { "annat": "Other", "ingentid": "No time", "ont": "Pain", "sjuk": "Sick" }`, `"skippedRow": "Skipped"`, `"somethingElse": "Do another"`, `"startNow": "Start now"`, `"upcoming": "Up next"`, `"upcomingInPlan": "Up next in the plan"`; `athlete.viewPlan: "View plan"`.

In `sv/sessions.json` + `en/sessions.json`: DELETE `actions.advanceWithout` and `errors.cursor_moved` (their consumers die in Task 11).

- [ ] **Step 6: Run**

Run: `npm run test:app -- src/hooks/usePlan.test.tsx && npm run lint:locales`
Expected: PASS. (`npm run typecheck:app` will FAIL until Tasks 11–13 update the pages that imported `Schedule`/`dayName`/`useAdvanceAssignment` — acceptable inside the frontend window Tasks 8–13; full green is Task 14's gate.)

- [ ] **Step 7: Commit**

```bash
git add app/src/hooks app/src/lib/query-keys.ts app/src/lib/schedule.ts app/src/locales
git commit -m "feat(app): plan data layer — Plan/PlanItem types, usePlan hooks with optimistic reorder, queue locale keys"
```

---

### Task 9: UI primitives — `Sheet` (extracted) + `SortableRows` (dnd-kit) + the design rules

**Files:**
- Create: `app/src/components/ui/Sheet.tsx`, `app/src/components/ui/SortableRows.tsx`
- Modify: `app/src/components/shell/AppShell.tsx` (MenuSheet re-uses Sheet), `package.json` (dnd-kit), `app/DESIGN_SYSTEM.md`
- Test: `app/src/components/ui/SortableRows.test.tsx`

**Interfaces:**
- Consumes: nothing new server-side.
- Produces:
  - `Sheet({ label, closeLabel, onClose, children, id?, mobileOnly? })` — THE bottom overlay: scrim + `fixed inset-x-0 bottom-0 max-h-[85dvh] rounded-t-[3px] border-t border-line bg-paper`, `role="dialog" aria-modal`, closes on Escape/scrim, locks body scroll.
  - `SortableRows({ ids, onReorder, renderItem, labels: { drag, moveUp, moveDown }, testId? })` — THE drag-to-reorder list: dnd-kit Pointer+Touch+Keyboard sensors, `⋮⋮` handle, ↑/↓ buttons as the keyboard/test path.

- [ ] **Step 1: Install the dependency**

Run: `npm install @dnd-kit/core @dnd-kit/sortable @dnd-kit/utilities`
Expected: three packages added to `dependencies` in `package.json`.

- [ ] **Step 2: Write the failing SortableRows test**

Create `app/src/components/ui/SortableRows.test.tsx`:

```tsx
import { describe, it, expect } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { SortableRows } from './SortableRows'

const labels = { drag: 'Dra för att flytta', moveUp: 'Flytta upp', moveDown: 'Flytta ner' }
const latest: { ids: string[] } = { ids: [] }

function Harness({ initial }: { initial: string[] }) {
  const [ids, setIds] = useState(initial)
  latest.ids = ids
  return <SortableRows ids={ids} onReorder={setIds} labels={labels} testId="rows" renderItem={(id) => <span>{`Rad ${id}`}</span>} />
}

describe('SortableRows (the ONE reorder primitive)', () => {
  it('renders rows in order with a drag handle and ↑/↓ buttons ≥44px; ↑/↓ reorder (the keyboard/test path)', () => {
    render(<Harness initial={['a', 'b', 'c']} />)
    const rows = within(screen.getByTestId('rows')).getAllByRole('listitem')
    expect(rows.map((r) => r.textContent)).toEqual(['⋮⋮Rad a↑↓', '⋮⋮Rad b↑↓', '⋮⋮Rad c↑↓'])
    expect(within(rows[0]).getByRole('button', { name: labels.drag })).toBeTruthy()
    expect((within(rows[0]).getByRole('button', { name: labels.moveUp }) as HTMLButtonElement).disabled).toBe(true)
    expect((within(rows[2]).getByRole('button', { name: labels.moveDown }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(rows[0]).getByRole('button', { name: labels.moveDown }))
    expect(latest.ids).toEqual(['b', 'a', 'c'])
    const rows2 = within(screen.getByTestId('rows')).getAllByRole('listitem')
    fireEvent.click(within(rows2[2]).getByRole('button', { name: labels.moveUp }))
    expect(latest.ids).toEqual(['b', 'c', 'a'])
  })
})
```

Run: `npm run test:app -- src/components/ui/SortableRows.test.tsx`
Expected: FAIL — component missing.

- [ ] **Step 3: Write `app/src/components/ui/SortableRows.tsx`**

```tsx
import type { ReactNode } from 'react'
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

/**
 * THE drag-to-reorder primitive (DESIGN_SYSTEM.md): hairline rows with a ⋮⋮ handle that works
 * with a thumb (TouchSensor), a mouse (PointerSensor) and the keyboard (KeyboardSensor via the
 * handle); the ↑/↓ buttons stay as the explicit keyboard/test path. The parent owns the order —
 * onReorder(next) fires on drop and on ↑/↓. Never a second DnD implementation anywhere.
 */
export interface SortableRowsLabels {
  drag: string
  moveUp: string
  moveDown: string
}

export function SortableRows({
  ids,
  onReorder,
  renderItem,
  labels,
  testId,
}: {
  ids: string[]
  onReorder: (next: string[]) => void
  renderItem: (id: string, index: number) => ReactNode
  labels: SortableRowsLabels
  testId?: string
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  function onDragEnd(e: DragEndEvent) {
    const { active, over } = e
    if (!over || active.id === over.id) return
    const from = ids.indexOf(String(active.id))
    const to = ids.indexOf(String(over.id))
    if (from < 0 || to < 0) return
    onReorder(arrayMove(ids, from, to))
  }
  function move(index: number, dir: -1 | 1) {
    const to = index + dir
    if (to < 0 || to >= ids.length) return
    onReorder(arrayMove(ids, index, to))
  }
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ol className="border-t border-line list-none p-0 m-0" data-testid={testId}>
          {ids.map((id, i) => (
            <SortableRow key={id} id={id} index={i} count={ids.length} labels={labels} onMove={(dir) => move(i, dir)}>
              {renderItem(id, i)}
            </SortableRow>
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  )
}

function SortableRow({ id, index, count, labels, onMove, children }: { id: string; index: number; count: number; labels: SortableRowsLabels; onMove: (dir: -1 | 1) => void; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={`border-b border-line py-3 flex items-center gap-3 ${isDragging ? 'opacity-60' : ''}`}>
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={labels.drag}
        className="min-h-[44px] min-w-[36px] shrink-0 cursor-grab active:cursor-grabbing select-none font-mono text-[1rem] leading-none text-faint hover:text-ink [touch-action:none]"
      >
        ⋮⋮
      </button>
      <div className="min-w-0 flex-1">{children}</div>
      <div className="flex shrink-0 items-center gap-2">
        <button type="button" onClick={() => onMove(-1)} disabled={index === 0} aria-label={labels.moveUp} className="min-h-[44px] min-w-[44px] rounded border border-line text-ink hover:border-ink disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer [touch-action:manipulation]">↑</button>
        <button type="button" onClick={() => onMove(1)} disabled={index === count - 1} aria-label={labels.moveDown} className="min-h-[44px] min-w-[44px] rounded border border-line text-ink hover:border-ink disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer [touch-action:manipulation]">↓</button>
      </div>
    </li>
  )
}
```

(`[touch-action:none]` on the handle is REQUIRED for the TouchSensor to receive moves; keep `manipulation` on the buttons.)

- [ ] **Step 4: Write `app/src/components/ui/Sheet.tsx` and re-use it in AppShell**

```tsx
import { useEffect, type ReactNode } from 'react'

/**
 * THE bottom overlay (DESIGN_SYSTEM.md) — extracted from AppShell's MenuSheet: ink/20 scrim,
 * paper sheet on a top hairline, dvh-capped, safe-area padded, dialog semantics, closes on
 * Escape/scrim, locks body scroll. This is the ONLY overlay primitive; everything else on the
 * athlete surface is an inline panel. `mobileOnly` keeps the AppShell menu < lg.
 */
export function Sheet({
  label,
  closeLabel,
  onClose,
  children,
  id,
  mobileOnly = false,
}: {
  label: string
  closeLabel: string
  onClose: () => void
  children: ReactNode
  id?: string
  mobileOnly?: boolean
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [onClose])

  return (
    <div className={mobileOnly ? 'lg:hidden' : ''}>
      <button type="button" aria-label={closeLabel} onClick={onClose} className="fixed inset-0 z-40 bg-ink/20" />
      <div
        id={id}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] overflow-y-auto rounded-t-[3px] border-t border-line bg-paper px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-3"
      >
        <div className="mx-auto w-full max-w-[560px]">
          <div className="flex items-center justify-between border-b border-line-soft pb-3">
            <span className="eyebrow eyebrow--faint">{label}</span>
            <button type="button" onClick={onClose} autoFocus className="min-h-[44px] text-[0.9rem] text-muted hover:text-ink">
              {closeLabel}
            </button>
          </div>
          {children}
        </div>
      </div>
    </div>
  )
}
```

In `app/src/components/shell/AppShell.tsx` rewrite `MenuSheet` to wrap it (identical rendered DOM — the existing AppShell tests must stay green):

```tsx
import { Sheet } from '@/components/ui/Sheet'
// …
function MenuSheet({ groups, org, onClose }: { groups: NavGroup[]; org: { id: string; name: string } | null; onClose: () => void }) {
  const { t } = useTranslation('common')
  return (
    <Sheet id="app-menu-sheet" label={t('nav.menu')} closeLabel={t('nav.closeMenu')} onClose={onClose} mobileOnly>
      {org ? (
        <div className="border-b border-line-soft py-2">
          <OrgSwitcher current={org} inline onNavigate={onClose} />
        </div>
      ) : null}
      <div className="space-y-6 py-5">
        <NavGroups groups={groups} onNavigate={onClose} />
      </div>
      <div className="border-t border-line-soft pt-4">
        <AccountLinks onNavigate={onClose} />
      </div>
    </Sheet>
  )
}
```

- [ ] **Step 5: Add the rules to `app/DESIGN_SYSTEM.md`** (rule 1 of the living-document contract: new pattern → new rule, same PR). In the components table add two rows, and under the athlete rules add one line:

```
| Bottom sheet (`components/ui/Sheet.tsx`) | THE overlay primitive: ink/20 scrim + `fixed inset-x-0 bottom-0 max-h-[85dvh] rounded-t-[3px] border-t border-line bg-paper`, dialog semantics, Escape/scrim close, body-scroll lock, content in `max-w-[560px]`. AppShell's Meny and the athlete "Gör ett annat ▸" use it. Never a centered modal, never a second overlay implementation. |
| Sortable rows (`components/ui/SortableRows.tsx`) | THE drag-to-reorder list: dnd-kit Pointer+Touch+Keyboard sensors, ⋮⋮ handle (`[touch-action:none]`, ≥44px), ↑/↓ hairline buttons as the keyboard/test path, hairline rows. Used by the athlete queue and (PR 2) the coach builders — native HTML5 DnD is forbidden (dead on touch). |
```
and under the athlete-surface rules: `9. One overlay per surface: the bottom `Sheet` — everything else is an inline panel (the complete-sheet pattern). Drag reorder always via `SortableRows`.`

- [ ] **Step 6: Run**

Run: `npm run test:app -- src/components/ui/SortableRows.test.tsx src/components/shell`
Expected: PASS (SortableRows new tests + existing AppShell tests still green).

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json app/src/components/ui/Sheet.tsx app/src/components/ui/SortableRows.tsx app/src/components/shell/AppShell.tsx app/src/components/ui/SortableRows.test.tsx app/DESIGN_SYSTEM.md
git commit -m "feat(ui): Sheet + SortableRows primitives (dnd-kit) — one overlay, one reorder implementation"
```

---

### Task 10: Plan components — `PlanItemRow · SkipPanel · PlanItemPanel · PlanList · DoSomethingElseSheet`

**Files:**
- Create: `app/src/features/train/plan/PlanItemRow.tsx`, `app/src/features/train/plan/SkipPanel.tsx`, `app/src/features/train/plan/PlanItemPanel.tsx`, `app/src/features/train/plan/PlanList.tsx`, `app/src/features/train/plan/DoSomethingElseSheet.tsx`
- Test: `app/src/features/train/plan/PlanList.test.tsx`

**Interfaces:**
- Consumes: Task 8 hooks/types/helpers, Task 9 `Sheet`/`SortableRows`, existing `Badge`/`Button`/`ChipGroup`/`CoverImage`/`EmptyState`, `useMyFavorites`, `useWorkouts`.
- Produces (Tasks 11–13 import exactly these):
  - `PlanItemRow({ item })` — presentational row content (name · badges · date · meta)
  - `SkipPanel({ pending, onCancel, onSkip })` — `onSkip(reason: string | null)`; `data-testid="skip-panel"`
  - `PlanItemPanel({ orgId, assignmentId, plan, item, startBlocked, onStart, onClose })` — the inline row panel; `onStart(item: PlanItem)` starts a session (owner decides navigation); `data-testid="plan-item-panel"`
  - `PlanList({ orgId, assignmentId, plan, canEdit, startBlocked, onStart, sessionHref })` — the grouped plan; `sessionHref(sessionId: string): string`
  - `DoSomethingElseSheet({ orgId, assignmentId, plan, startBlocked, onStartWorkout, onStartItem, onClose })` — `onStartWorkout(workoutId)` = ad hoc, `onStartItem(item)` = that item

- [ ] **Step 1: Write the failing PlanList test**

Create `app/src/features/train/plan/PlanList.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { Plan, PlanItem } from '@/hooks/useAssignments'

const reordered: unknown[] = []
const skipped: unknown[] = []
const finished: unknown[] = []
vi.mock('@/hooks/usePlan', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/usePlan')>()
  return {
    ...mod,
    useReorderPlan: () => ({ isPending: false, mutateAsync: async (p: unknown) => { reordered.push(p); return {} } }),
    useSkipPlanItem: () => ({ isPending: false, mutateAsync: async (p: unknown) => { skipped.push(p); return {} } }),
    useCompletePlanItem: () => ({ isPending: false, mutateAsync: async (p: unknown) => { finished.push(p); return {} } }),
    useRemovePlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
    useMovePlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
    useAddPlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
  }
})

import { PlanList } from './PlanList'

const item = (id: string, position: number, over: Partial<PlanItem> = {}): PlanItem => ({
  id, position, status: 'planned', source: 'program', program_day_id: null,
  workout: { id: `w-${id}`, name: `Pass ${id.toUpperCase()}`, est_duration_min: 45, exercise_count: 3, deleted: false, cover_url: null },
  label: null, notes: null, is_optional: false, scheduled_date: null, scheduled_date_overridden: false,
  skip_note: null, session_id: null, status_changed_at: null, ...over,
})
const plan = (over: Partial<Plan> = {}): Plan => ({
  mode: 'sequence', phase: 'active', plan_version: 5,
  next: item('a', 3),
  today: [item('a', 3)],
  upcoming: [item('b', 4), item('c', 5)],
  optional: [item('opt', 6, { is_optional: true })],
  finished: [
    item('sk', 2, { status: 'skipped', skip_note: 'Sjuk', status_changed_at: '2026-08-21T10:00:00Z' }),
    item('dn', 1, { status: 'done', session_id: 's9', status_changed_at: '2026-08-20T10:00:00Z' }),
  ],
  done_count: 1, skipped_count: 1, total_required: 5, next_date: null, ...over,
})

function renderList(p: Plan, canEdit = true) {
  return render(
    <MemoryRouter>
      <PlanList orgId="o1" assignmentId="a1" plan={p} canEdit={canEdit} startBlocked={false} onStart={() => undefined} sessionHref={(id) => `/o/o1/train/history/${id}`} />
    </MemoryRouter>,
  )
}

describe('PlanList (shared athlete/coach plan view)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    reordered.length = 0; skipped.length = 0; finished.length = 0
  })

  it('groups: Klara collapsed (✓ / hoppade över + reason, done links to its session), Nästa, Kommande, Valfria', () => {
    renderList(plan())
    // collapsed by default — expand
    fireEvent.click(screen.getByRole('button', { name: /Klara \(2\)/ }))
    const done = screen.getByTestId('finished-dn')
    expect(within(done).getByRole('link').getAttribute('href')).toBe('/o/o1/train/history/s9')
    const sk = screen.getByTestId('finished-sk')
    expect(within(sk).getByText(/Hoppade över/)).toBeTruthy()
    expect(within(sk).getByText(/Sjuk/)).toBeTruthy()
    expect(screen.getByText('Nästa')).toBeTruthy()
    expect(screen.getByText('Pass A')).toBeTruthy()
    expect(screen.getByText('Kommande')).toBeTruthy()
    expect(screen.getByText('Valfritt när som helst')).toBeTruthy()
    expect(screen.getByText('Pass OPT')).toBeTruthy()
  })

  it('Ändra toggles the sortable list over ALL planned items; ↑/↓ fires the reorder with the full planned id list + plan_version', async () => {
    renderList(plan())
    fireEvent.click(screen.getByRole('button', { name: 'Ändra' }))
    const rows = screen.getByTestId('plan-sortable')
    const first = within(rows).getAllByRole('listitem')[0]
    fireEvent.click(within(first).getByRole('button', { name: 'Flytta ner' }))
    expect(reordered).toEqual([{ item_ids: ['b', 'a', 'c', 'opt'], plan_version: 5 }])
  })

  it('a row tap opens the inline panel; Hoppa över goes through the reason panel; Gjort utanför appen calls done', async () => {
    renderList(plan())
    fireEvent.click(screen.getByRole('button', { name: /Pass B/ }))
    const panel = screen.getByTestId('plan-item-panel')
    fireEvent.click(within(panel).getByRole('button', { name: 'Gjort utanför appen' }))
    await screen.findByText('Kommande') // panel action resolved
    expect(finished).toEqual([{ itemId: 'b' }])
    fireEvent.click(screen.getByRole('button', { name: /Pass C/ }))
    fireEvent.click(within(screen.getByTestId('plan-item-panel')).getByRole('button', { name: 'Hoppa över' }))
    const skipPanel = screen.getByTestId('skip-panel')
    fireEvent.click(within(skipPanel).getByRole('button', { name: 'Sjuk' }))
    fireEvent.click(within(skipPanel).getByRole('button', { name: 'Hoppa över' }))
    await screen.findByText('Kommande')
    expect(skipped).toEqual([{ itemId: 'c', reason: 'Sjuk' }])
  })
})
```

Run: `npm run test:app -- src/features/train/plan/PlanList.test.tsx`
Expected: FAIL — components missing.

- [ ] **Step 2: `PlanItemRow.tsx`**

```tsx
import { useTranslation } from 'react-i18next'
import type { PlanItem } from '@/hooks/useAssignments'
import { formatShortDate, itemMeta, itemName } from '@/lib/schedule'
import { Badge } from '@/components/ui/Badge'
import { CoverImage } from '@/components/media/CoverImage'

/** One queue item's row content (shared by the list rows, the sortable rows and the NÄSTA card meta). */
export function PlanItemRow({ item }: { item: PlanItem }) {
  const { t, i18n } = useTranslation('assignments')
  const meta = itemMeta(item, t)
  return (
    <div className="flex items-start gap-3 text-left">
      {item.workout ? <CoverImage variant="thumb" url={item.workout.cover_url} name={item.workout.name} /> : null}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[1.05rem] leading-[1.3] text-ink">{itemName(item, t)}</span>
          {!item.workout ? <Badge variant="faint">{t('day.rest')}</Badge> : null}
          {item.is_optional ? <Badge variant="faint">{t('day.optional')}</Badge> : null}
        </div>
        {item.scheduled_date ? (
          <p className="mt-1 font-mono text-[0.78rem] uppercase tracking-[0.04em] text-faint">{formatShortDate(item.scheduled_date, i18n.language)}</p>
        ) : null}
        {meta ? <p className="mt-1 font-mono text-[0.8rem] tracking-[0.02em] text-faint">{meta}</p> : null}
        {item.notes ? <p className="mt-2 text-[0.9rem] leading-[1.55] text-muted whitespace-pre-line">{item.notes}</p> : null}
      </div>
    </div>
  )
}
```

- [ ] **Step 3: `SkipPanel.tsx`**

```tsx
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { ChipGroup } from '@/components/ui/ChipGroup'

const REASONS = ['sjuk', 'ont', 'ingentid', 'annat'] as const
type Reason = (typeof REASONS)[number]

/**
 * The inline skip confirm (spec §4.1): optional one-line reason as chips + 2-col Avbryt / Hoppa
 * över. An inline panel — never an overlay. The stored note is the rendered Swedish text.
 */
export function SkipPanel({ pending, onCancel, onSkip }: { pending: boolean; onCancel: () => void; onSkip: (reason: string | null) => void }) {
  const { t } = useTranslation(['assignments', 'common'])
  const [reason, setReason] = useState<Reason | null>(null)
  return (
    <div className="rounded border border-line p-4 space-y-4 animate-fade-up" data-testid="skip-panel">
      <p className="eyebrow eyebrow--faint">{t('assignments:queue.skipReasonLabel')}</p>
      <ChipGroup options={REASONS} value={reason} onChange={setReason} label={t('assignments:queue.skipReasonLabel')} render={(r) => t(`assignments:queue.skipReasons.${r}`)} />
      <div className="grid grid-cols-2 gap-3">
        <Button type="button" variant="ghost" size="athlete" onClick={onCancel}>{t('common:actions.cancel')}</Button>
        <Button type="button" size="athlete" onClick={() => onSkip(reason ? t(`assignments:queue.skipReasons.${reason}`) : null)} loading={pending}>{t('assignments:queue.skip')}</Button>
      </div>
    </div>
  )
}
```

(Check `common:actions.cancel` exists — it does, the builders use it.)

- [ ] **Step 4: `PlanItemPanel.tsx`**

```tsx
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '@/lib/api-client'
import type { Plan, PlanItem } from '@/hooks/useAssignments'
import { plannedIds, useCompletePlanItem, useMovePlanItem, useRemovePlanItem, useReorderPlan, useSkipPlanItem } from '@/hooks/usePlan'
import { Button } from '@/components/ui/Button'
import { SkipPanel } from './SkipPanel'

/**
 * The inline row panel (spec §4.1 KOMMANDE): Starta nu · Hoppa över (reason chips) · Flytta upp
 * till nästa · Gjort utanför appen · Flytta till annan dag (weekly, native ≥16px date input) ·
 * Ta bort (athlete/coach-added only). Start actions hide under startBlocked; every error is a
 * calm inline sentence. Never a modal.
 */
export function PlanItemPanel({
  orgId, assignmentId, plan, item, startBlocked, onStart, onClose,
}: {
  orgId: string
  assignmentId: string
  plan: Plan
  item: PlanItem
  startBlocked: boolean
  onStart: (item: PlanItem) => void
  onClose: () => void
}) {
  const { t } = useTranslation(['assignments', 'common'])
  const skip = useSkipPlanItem(orgId, assignmentId)
  const done = useCompletePlanItem(orgId, assignmentId)
  const remove = useRemovePlanItem(orgId, assignmentId)
  const move = useMovePlanItem(orgId, assignmentId)
  const reorder = useReorderPlan(orgId, assignmentId)
  const [mode, setMode] = useState<'menu' | 'skip' | 'move'>('menu')
  const [moveDate, setMoveDate] = useState(item.scheduled_date ?? '')
  const [error, setError] = useState<string | null>(null)
  const isNext = plan.next?.id === item.id
  const pending = skip.isPending || done.isPending || remove.isPending || move.isPending || reorder.isPending

  function fail(err: unknown) {
    const code = err instanceof ApiError ? err.code : 'generic'
    const known = ['item_not_planned', 'plan_changed', 'item_not_removable', 'not_active']
    setError(t(`assignments:queue.errors.${known.includes(code) ? code : 'generic'}`))
  }
  async function run(fn: () => Promise<unknown>) {
    setError(null)
    try { await fn(); onClose() } catch (err) { fail(err) }
  }

  return (
    <div className="rounded border border-line p-4 space-y-3 animate-fade-up" data-testid="plan-item-panel">
      {mode === 'skip' ? (
        <SkipPanel pending={skip.isPending} onCancel={() => setMode('menu')} onSkip={(reason) => void run(() => skip.mutateAsync({ itemId: item.id, reason }))} />
      ) : mode === 'move' ? (
        <div className="space-y-3">
          <label className="block">
            <span className="eyebrow eyebrow--faint mb-2 block">{t('assignments:queue.moveDate')}</span>
            <input type="date" value={moveDate} onChange={(e) => setMoveDate(e.target.value)} className="w-full min-h-[44px] rounded border border-line bg-paper px-3 text-[16px] text-ink" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <Button type="button" variant="ghost" size="athlete" onClick={() => setMode('menu')}>{t('common:actions.cancel')}</Button>
            <Button type="button" size="athlete" disabled={!moveDate} loading={move.isPending} onClick={() => void run(() => move.mutateAsync({ itemId: item.id, scheduled_date: moveDate }))}>{t('assignments:queue.moveDateSave')}</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {item.workout && !startBlocked ? (
            <Button type="button" variant="ghost" size="athlete" onClick={() => onStart(item)}>{t('assignments:queue.startNow')}</Button>
          ) : null}
          <Button type="button" variant="ghost" size="athlete" onClick={() => setMode('skip')}>{t('assignments:queue.skip')}</Button>
          {!isNext ? (
            <Button type="button" variant="ghost" size="athlete" loading={reorder.isPending} onClick={() => void run(() => reorder.mutateAsync({ item_ids: [item.id, ...plannedIds(plan).filter((id) => id !== item.id)], plan_version: plan.plan_version }))}>
              {t('assignments:queue.moveToNext')}
            </Button>
          ) : null}
          <Button type="button" variant="ghost" size="athlete" loading={done.isPending} onClick={() => void run(() => done.mutateAsync({ itemId: item.id }))}>{t('assignments:queue.doneOutside')}</Button>
          {plan.mode === 'weekly' ? (
            <Button type="button" variant="ghost" size="athlete" onClick={() => setMode('move')}>{t('assignments:queue.moveDate')}</Button>
          ) : null}
          {item.source !== 'program' ? (
            <Button type="button" variant="danger" size="athlete" loading={remove.isPending} onClick={() => void run(() => remove.mutateAsync({ itemId: item.id }))}>{t('assignments:queue.removeItem')}</Button>
          ) : null}
          <button type="button" onClick={onClose} className="block min-h-[44px] w-full text-center text-[0.9rem] text-muted hover:text-ink [touch-action:manipulation]">{t('common:actions.cancel')}</button>
        </div>
      )}
      {pending && mode === 'menu' ? null : null}
      {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
    </div>
  )
}
```

- [ ] **Step 5: `PlanList.tsx`**

```tsx
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ApiError } from '@/lib/api-client'
import type { Plan, PlanItem } from '@/hooks/useAssignments'
import { plannedIds, useReorderPlan } from '@/hooks/usePlan'
import { itemName } from '@/lib/schedule'
import { Badge } from '@/components/ui/Badge'
import { SortableRows } from '@/components/ui/SortableRows'
import { PlanItemRow } from './PlanItemRow'
import { PlanItemPanel } from './PlanItemPanel'

/**
 * The grouped plan (spec §4.2, C3): Klara (collapsed) · Nästa · Kommande · Valfria. "Ändra" flips
 * the planned part into ONE SortableRows list (drag/↑↓ → POST reorder with the current
 * plan_version; a 409 rolls back and shows the calm sentence). Shared by TrainProgramPage and
 * CoachAthletePlanPage — canEdit gates the panel + reorder, onStart is the owner's session start.
 */
export function PlanList({
  orgId, assignmentId, plan, canEdit, startBlocked, onStart, sessionHref,
}: {
  orgId: string
  assignmentId: string
  plan: Plan
  canEdit: boolean
  startBlocked: boolean
  onStart: (item: PlanItem) => void
  sessionHref: (sessionId: string) => string
}) {
  const { t } = useTranslation(['assignments', 'common'])
  const reorder = useReorderPlan(orgId, assignmentId)
  const [editing, setEditing] = useState(false)
  const [showDone, setShowDone] = useState(false)
  const [openItem, setOpenItem] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const planned = [plan.next, ...plan.upcoming, ...plan.optional].filter((i): i is PlanItem => !!i)
  const byId = new Map(planned.map((i) => [i.id, i]))

  async function onReorder(nextIds: string[]) {
    setError(null)
    try {
      await reorder.mutateAsync({ item_ids: nextIds, plan_version: plan.plan_version })
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'plan_changed' ? t('assignments:queue.changed') : t('assignments:queue.errors.generic'))
    }
  }

  function row(item: PlanItem) {
    return (
      <li key={item.id} className="border-b border-line">
        <button type="button" onClick={() => setOpenItem(openItem === item.id ? null : item.id)} className="w-full py-4 text-left [touch-action:manipulation]" aria-expanded={openItem === item.id}>
          <PlanItemRow item={item} />
        </button>
        {openItem === item.id && canEdit ? (
          <div className="pb-4">
            <PlanItemPanel orgId={orgId} assignmentId={assignmentId} plan={plan} item={item} startBlocked={startBlocked} onStart={onStart} onClose={() => setOpenItem(null)} />
          </div>
        ) : null}
      </li>
    )
  }

  return (
    <div className="space-y-8">
      {plan.finished.length > 0 ? (
        <section>
          <button type="button" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone} className="eyebrow eyebrow--faint min-h-[44px] [touch-action:manipulation]">
            {t('assignments:queue.doneTitle')} ({plan.finished.length}) {showDone ? '▴' : '▾'}
          </button>
          {showDone ? (
            <ul className="border-t border-line list-none p-0 m-0">
              {plan.finished.map((item) => (
                <li key={item.id} className="border-b border-line py-3 opacity-70" data-testid={`finished-${item.id}`}>
                  {item.status === 'done' && item.session_id ? (
                    <Link to={sessionHref(item.session_id)} className="flex items-center gap-2 min-h-[44px]">
                      <span className="text-accent font-mono text-[0.8rem]">✓</span>
                      <span className="text-[0.95rem] text-ink">{itemName(item, t)}</span>
                    </Link>
                  ) : (
                    <p className="flex flex-wrap items-center gap-2 text-[0.9rem] text-muted">
                      {item.status === 'done' ? <span className="text-accent font-mono text-[0.8rem]">✓</span> : <span>{t('assignments:queue.skippedRow')} ·</span>}
                      <span>{itemName(item, t)}</span>
                      {item.skip_note ? <span>· {item.skip_note}</span> : null}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {editing ? (
        <section>
          <div className="flex items-baseline justify-between">
            <p className="eyebrow">{t('assignments:queue.upcoming')}</p>
            <button type="button" onClick={() => setEditing(false)} className="min-h-[44px] text-[0.9rem] text-muted hover:text-ink [touch-action:manipulation]">{t('assignments:queue.editDone')}</button>
          </div>
          <SortableRows
            ids={plannedIds(plan)}
            onReorder={(ids) => void onReorder(ids)}
            labels={{ drag: t('assignments:queue.edit'), moveUp: t('common:actions.moveUp', { defaultValue: 'Flytta upp' }), moveDown: t('common:actions.moveDown', { defaultValue: 'Flytta ner' }) }}
            testId="plan-sortable"
            renderItem={(id) => {
              const item = byId.get(id)
              return item ? <PlanItemRow item={item} /> : null
            }}
          />
        </section>
      ) : (
        <>
          {plan.next ? (
            <section>
              <p className="eyebrow mb-2">{t('assignments:queue.next')}</p>
              <ul className="border-t border-line list-none p-0 m-0">{row(plan.next)}</ul>
            </section>
          ) : null}
          {plan.upcoming.length > 0 ? (
            <section>
              <div className="flex items-baseline justify-between">
                <p className="eyebrow mb-2">{t('assignments:queue.upcoming')}</p>
                {canEdit ? <button type="button" onClick={() => setEditing(true)} className="min-h-[44px] text-[0.9rem] text-muted hover:text-ink [touch-action:manipulation]">{t('assignments:queue.edit')}</button> : null}
              </div>
              <ul className="border-t border-line list-none p-0 m-0">{plan.upcoming.map(row)}</ul>
            </section>
          ) : null}
          {plan.optional.length > 0 ? (
            <section>
              <p className="eyebrow mb-2">{t('assignments:queue.optionalTitle')}</p>
              <ul className="border-t border-line list-none p-0 m-0">{plan.optional.map(row)}</ul>
            </section>
          ) : null}
        </>
      )}
      {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
    </div>
  )
}
```

**Fix the labels line before committing:** `common:actions.moveUp` does not exist — add `"moveDown": "Flytta ner", "moveUp": "Flytta upp"` (sv) / `"Move down"`, `"Move up"` (en) to `common.json` `actions` (alphabetical), and use them plainly: `labels={{ drag: t('common:actions.drag', …) }}` — likewise add `"drag": "Dra för att flytta"` / `"Drag to move"`. Never `defaultValue` in this codebase.

- [ ] **Step 6: `DoSomethingElseSheet.tsx`**

```tsx
import { useTranslation } from 'react-i18next'
import type { Plan, PlanItem } from '@/hooks/useAssignments'
import { useAddPlanItem } from '@/hooks/usePlan'
import { useMyFavorites } from '@/hooks/useFavorites'
import { useWorkouts } from '@/hooks/useWorkouts'
import { itemName } from '@/lib/schedule'
import { Sheet } from '@/components/ui/Sheet'
import { Button } from '@/components/ui/Button'

/**
 * "Gör ett annat ▸" (spec §4.1) — the ONE overlay on Idag: Favoriter first, then Kommande i
 * planen, then Alla pass. Primary per row = Starta (ad hoc for workouts — the queue does not
 * move; the actual item for plan rows — completes out of order). Quiet secondary = Lägg in i
 * planen (adds to the queue instead of starting).
 */
export function DoSomethingElseSheet({
  orgId, assignmentId, plan, startBlocked, onStartWorkout, onStartItem, onClose,
}: {
  orgId: string
  assignmentId: string
  plan: Plan
  startBlocked: boolean
  onStartWorkout: (workoutId: string) => void
  onStartItem: (item: PlanItem) => void
  onClose: () => void
}) {
  const { t } = useTranslation(['assignments', 'sessions', 'common'])
  const favorites = useMyFavorites(orgId)
  const workouts = useWorkouts(orgId)
  const add = useAddPlanItem(orgId, assignmentId)

  function workoutRow(w: { id: string; name: string }, key: string) {
    return (
      <li key={key} className="flex min-h-[56px] items-center justify-between gap-3 border-b border-line py-2">
        <span className="min-w-0 truncate text-[0.95rem] text-ink">{w.name}</span>
        <span className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={() => void add.mutateAsync({ workout_id: w.id }).then(onClose).catch(() => undefined)} className="min-h-[44px] px-2 text-[0.85rem] text-muted hover:text-ink [touch-action:manipulation]">
            {t('assignments:queue.addToPlan')}
          </button>
          {!startBlocked ? <Button type="button" variant="ghost" onClick={() => onStartWorkout(w.id)}>{t('sessions:actions.start')}</Button> : null}
        </span>
      </li>
    )
  }

  return (
    <Sheet label={t('assignments:queue.somethingElse')} closeLabel={t('sessions:actions.close')} onClose={onClose}>
      <div className="space-y-6 py-4">
        <section>
          <p className="eyebrow eyebrow--faint mb-1">{t('assignments:queue.favorites')}</p>
          <ul className="list-none p-0 m-0">{(favorites.data ?? []).map((f) => workoutRow(f.workout, `fav-${f.workout_id}`))}</ul>
        </section>
        <section>
          <p className="eyebrow eyebrow--faint mb-1">{t('assignments:queue.upcomingInPlan')}</p>
          <ul className="list-none p-0 m-0">
            {plan.upcoming.filter((i) => i.workout).map((i) => (
              <li key={i.id} className="flex min-h-[56px] items-center justify-between gap-3 border-b border-line py-2">
                <span className="min-w-0 truncate text-[0.95rem] text-ink">{itemName(i, t)}</span>
                {!startBlocked ? <Button type="button" variant="ghost" onClick={() => onStartItem(i)}>{t('sessions:actions.start')}</Button> : null}
              </li>
            ))}
          </ul>
        </section>
        <section>
          <p className="eyebrow eyebrow--faint mb-1">{t('assignments:queue.allWorkouts')}</p>
          <ul className="list-none p-0 m-0">{(workouts.data ?? []).map((w) => workoutRow(w, `all-${w.id}`))}</ul>
        </section>
      </div>
    </Sheet>
  )
}
```

- [ ] **Step 7: Run**

Run: `npm run test:app -- src/features/train/plan`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add app/src/features/train/plan app/src/locales/sv/common.json app/src/locales/en/common.json
git commit -m "feat(train): plan components — PlanList, item panel, skip panel, do-something-else sheet"
```

---

### Task 11: TrainHomePage — the queue-driven "Idag"

**Files:**
- Modify: `app/src/features/train/today/TrainHomePage.tsx` (rewrite), `app/src/features/train/session/SessionPage.tsx` (drop `cursor_moved` from the error map)
- Test: `app/src/features/train/today/TrainHomePage.test.tsx` (rewrite)

**Interfaces:**
- Consumes: `useMyAssignments` (plan embedded), `useStartSession` (`{assignment_id, plan_item_id}`), Task 10 components, `useSelfAssign`.
- Produces: the page itself. Layout per spec §4.1: NÄSTA card (ONE primary + two quiet actions), KOMMANDE (4 rows + "visa alla" + Ändra), VALFRITT strip, Jimmys anteckning, resume-card rule unchanged, celebration card on completion.

- [ ] **Step 1: Rewrite the test file**

Replace `app/src/features/train/today/TrainHomePage.test.tsx` with:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../../../locales'
import { ApiError } from '@/lib/api-client'
import type { Assignment, Plan, PlanItem } from '@/hooks/useAssignments'
import type { SessionListItem } from '@/hooks/useSessions'

const mine: Assignment[] = []
const started: unknown[] = []
const finished: unknown[] = []
const skippedCalls: unknown[] = []
const openSessions: SessionListItem[] = []
let startImpl: (p: unknown) => Promise<{ id: string }> = async (p) => { started.push(p); return { id: 's-new' } }
let doneImpl: (p: unknown) => Promise<Assignment> = async (p) => { finished.push(p); return mine[0] }

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'athlete' }) }))
vi.mock('@/hooks/useAssignments', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useAssignments')>()
  return {
    ...mod,
    useMyAssignments: () => ({ data: mine, isLoading: false, isError: false }),
    useSelfAssign: () => ({ isPending: false, mutateAsync: async () => mine[0] }),
  }
})
vi.mock('@/hooks/usePlan', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/usePlan')>()
  return {
    ...mod,
    useSkipPlanItem: () => ({ isPending: false, mutateAsync: async (p: unknown) => { skippedCalls.push(p); return mine[0] } }),
    useCompletePlanItem: () => ({ isPending: false, mutateAsync: (p: unknown) => doneImpl(p) }),
    useReorderPlan: () => ({ isPending: false, mutateAsync: async () => mine[0] }),
    useRemovePlanItem: () => ({ isPending: false, mutateAsync: async () => mine[0] }),
    useMovePlanItem: () => ({ isPending: false, mutateAsync: async () => mine[0] }),
    useAddPlanItem: () => ({ isPending: false, mutateAsync: async () => mine[0] }),
  }
})
vi.mock('@/hooks/useSessions', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useSessions')>()
  return {
    ...mod,
    useMySessions: () => ({ data: openSessions, isLoading: false, isError: false }),
    useStartSession: () => ({ isPending: false, mutateAsync: (p: unknown) => startImpl(p) }),
    useAbandonSession: () => ({ isPending: false, mutateAsync: async () => undefined }),
  }
})
vi.mock('@/hooks/useFavorites', () => ({ useMyFavorites: () => ({ data: [{ workout_id: 'wf', created_at: '', workout: { id: 'wf', name: 'TRX-favorit' } }] }) }))
vi.mock('@/hooks/useWorkouts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useWorkouts')>()
  return { ...mod, useWorkouts: () => ({ data: [{ id: 'w9', name: 'Extra pass' }], isLoading: false, isError: false }) }
})

import { TrainHomePage } from './TrainHomePage'

const item = (id: string, position: number, over: Partial<PlanItem> = {}): PlanItem => ({
  id, position, status: 'planned', source: 'program', program_day_id: null,
  workout: { id: `w-${id}`, name: `Pass ${id.toUpperCase()}`, est_duration_min: 45, exercise_count: 3, deleted: false, cover_url: null },
  label: null, notes: 'Lätt idag.', is_optional: false, scheduled_date: null, scheduled_date_overridden: false,
  skip_note: null, session_id: null, status_changed_at: null, ...over,
})
const seqPlan = (over: Partial<Plan> = {}): Plan => ({
  mode: 'sequence', phase: 'active', plan_version: 2,
  next: item('a', 2), today: [item('a', 2)],
  upcoming: [item('b', 3), item('c', 4), item('d', 5), item('e', 6), item('f', 7)],
  optional: [item('opt', 8, { is_optional: true, notes: null })],
  finished: [item('z', 1, { status: 'done', status_changed_at: '2026-08-20T10:00:00Z' })],
  done_count: 1, skipped_count: 0, total_required: 7, next_date: null, ...over,
})
const asg = (over: Partial<Assignment> = {}): Assignment => ({
  id: 'a1', org_id: 'o1', program_id: 'p1', athlete_user_id: 'u1', assigned_by: 'c', status: 'active',
  start_date: '2026-08-19', plan_version: 2, notes: 'Kör lugnt.', ended_at: null, created_at: '', updated_at: '',
  program: { id: 'p1', name: 'Friåkaren', slug: 'friakaren', schedule_mode: 'sequence', length_weeks: null, deleted: false, cover_url: null },
  athlete: { user_id: 'u1', display_name: 'Alva' }, plan: seqPlan(), ...over,
})
const openSession = (): SessionListItem => ({
  id: 's-open', org_id: 'o1', athlete_user_id: 'u1', assignment_id: 'a1', program_day_id: null, plan_item_id: 'a', workout_id: 'w-a',
  status: 'in_progress', started_at: '2026-08-19T10:00:00Z', completed_at: null, athlete_notes: null, rpe_session: null, corrects_session_id: null,
  workout: { id: 'w-a', name: 'Pass A', slug: 'pass-a', description: null, est_duration_min: 45 }, day: null,
  program: { id: 'p1', name: 'Friåkaren', schedule_mode: 'sequence' }, summary: { rows_total: 3, rows_logged: 1, done: 1, adjusted: 0, skipped: 0 },
  athlete: { user_id: 'u1', display_name: 'Alva' }, created_at: '', updated_at: '',
})

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/o/o1/train']}>
      <Routes>
        <Route path="/o/o1/train" element={<TrainHomePage />} />
        <Route path="/o/o1/train/session/:id" element={<p>session page</p>} />
        <Route path="/o/o1/train/program/:assignmentId" element={<p>program page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('TrainHomePage (plan queue)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    mine.length = 0; started.length = 0; finished.length = 0; skippedCalls.length = 0; openSessions.length = 0
    startImpl = async (p) => { started.push(p); return { id: 's-new' } }
    doneImpl = async (p) => { finished.push(p); return mine[0] }
  })

  it('no open assignment: calm sentence + link (never a coach page)', () => {
    renderPage()
    expect(screen.getByText('Jimmy har inte tilldelat ett program än.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Hitta program' }).getAttribute('href')).toBe('/o/o1/train/programs')
  })

  it('NÄSTA card: name, "1 av 7 klara", ONE primary Starta passet → POST {assignment_id, plan_item_id} → session page; two quiet actions', async () => {
    mine.push(asg())
    renderPage()
    expect(screen.getByRole('link', { name: 'Friåkaren' })).toBeTruthy()
    expect(screen.getByText('1 av 7 klara')).toBeTruthy()
    expect(screen.getByText('Pass A')).toBeTruthy()
    expect(screen.getByText('Kör lugnt.')).toBeTruthy()
    const start = screen.getAllByRole('button', { name: 'Starta passet' })
    expect(start).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Hoppa över' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Gör ett annat/ })).toBeTruthy()
    fireEvent.click(start[0])
    await waitFor(() => expect(started).toEqual([{ assignment_id: 'a1', plan_item_id: 'a' }]))
    await waitFor(() => expect(screen.getByText('session page')).toBeTruthy())
  })

  it('Hoppa över expands the inline reason panel (no overlay) and skips with the chip text', async () => {
    mine.push(asg())
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Hoppa över' }))
    const panel = screen.getByTestId('skip-panel')
    fireEvent.click(within(panel).getByRole('button', { name: 'Sjuk' }))
    fireEvent.click(within(panel).getByRole('button', { name: 'Hoppa över' }))
    await waitFor(() => expect(skippedCalls).toEqual([{ itemId: 'a', reason: 'Sjuk' }]))
  })

  it('Gör ett annat ▸ opens the ONE sheet: Favoriter → ad hoc start; a plan row starts THAT item', async () => {
    mine.push(asg())
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /Gör ett annat/ }))
    const sheet = screen.getByRole('dialog')
    fireEvent.click(within(sheet).getAllByRole('button', { name: 'Starta passet' })[0]) // TRX favourite
    await waitFor(() => expect(started).toEqual([{ workout_id: 'wf' }]))
  })

  it('KOMMANDE shows 4 rows + "Visa alla (5)" to the program page; a row opens the item panel with Gjort utanför appen', async () => {
    mine.push(asg())
    renderPage()
    expect(screen.getAllByTestId('upcoming-row')).toHaveLength(4)
    expect(screen.getByRole('link', { name: 'Visa alla (5)' }).getAttribute('href')).toBe('/o/o1/train/program/a1')
    fireEvent.click(screen.getByRole('button', { name: /Pass B/ }))
    fireEvent.click(within(screen.getByTestId('plan-item-panel')).getByRole('button', { name: 'Gjort utanför appen' }))
    await waitFor(() => expect(finished).toEqual([{ itemId: 'b' }]))
  })

  it('rest marker next: card says Vila with ONE button Klar → done; VALFRITT strip starts optional items', async () => {
    mine.push(asg({ plan: seqPlan({ next: item('r', 2, { workout: null, label: 'Vila', notes: null }), today: [], upcoming: [] }) }))
    renderPage()
    const rest = screen.getByRole('button', { name: 'Klar' })
    expect(screen.queryByRole('button', { name: 'Starta passet' })).toBeNull()
    fireEvent.click(rest)
    await waitFor(() => expect(finished).toEqual([{ itemId: 'r' }]))
    expect(screen.getByText('Valfritt när som helst')).toBeTruthy()
    expect(screen.getByText('Pass OPT')).toBeTruthy()
  })

  it('in-progress session: resume card first, EVERY start hidden (card, sheet rows, panels) — skip stays available', () => {
    mine.push(asg())
    openSessions.push(openSession())
    renderPage()
    expect(screen.getByText('Pågående pass')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Starta passet' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Hoppa över' })).toBeTruthy()
  })

  it('a 409 session_in_progress on start navigates to the open session', async () => {
    mine.push(asg())
    startImpl = async () => { throw new ApiError(409, 'session_in_progress', { error: 'session_in_progress', session_id: 's-open' }) }
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Starta passet' }))
    await waitFor(() => expect(screen.getByText('session page')).toBeTruthy())
  })

  it('completion celebration: when a mutation returns status completed, the card becomes "Du är igenom …" with Börja om + Hitta ett nytt program', async () => {
    mine.push(asg())
    doneImpl = async () => asg({ status: 'completed', ended_at: '2026-08-24T10:00:00Z', plan: seqPlan({ phase: 'ended', next: null, today: [], upcoming: [], done_count: 7 }) })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /Pass B/ }))
    fireEvent.click(within(screen.getByTestId('plan-item-panel')).getByRole('button', { name: 'Gjort utanför appen' }))
    await waitFor(() => expect(screen.getByText('Du är igenom Friåkaren. Bra jobbat!')).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Börja om' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Hitta ett nytt program' })).toBeTruthy()
  })

  it('weekly: the card shows the date; an overdue next shows the quiet from-sentence; paused shows the paused sentence', () => {
    const wk = item('m', 1, { scheduled_date: '2026-08-17', notes: null })
    mine.push(asg({ program: { id: 'p2', name: 'Veckor', slug: 'v', schedule_mode: 'weekly', length_weeks: 2, deleted: false, cover_url: null }, plan: seqPlan({ mode: 'weekly', next: wk, today: [], upcoming: [item('t', 2, { scheduled_date: '2026-08-27', notes: null })], next_date: '2026-08-17' }) }))
    mine.push(asg({ id: 'a2', status: 'paused' }))
    renderPage()
    expect(screen.getByText(/från/)).toBeTruthy()
    expect(screen.getByText('Pausat — återuppta när du är redo.')).toBeTruthy()
  })
})
```

Run: `npm run test:app -- src/features/train/today`
Expected: FAIL — old page.

- [ ] **Step 2: Rewrite `TrainHomePage.tsx`**

Keep `TrainHomePage` + `ResumeCard` as they are (ResumeCard unchanged). Replace `AssignmentCard` + `DayCard` with the queue version:

```tsx
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { formatShortDate, itemMeta, itemName, progressLabel } from '@/lib/schedule'
import { formatTime, sessionTitle } from '@/lib/session'
import { apiErrorText } from '@/lib/api-errors'
import { useMyAssignments, useSelfAssign, type Assignment, type PlanItem } from '@/hooks/useAssignments'
import { useCompletePlanItem, useSkipPlanItem } from '@/hooks/usePlan'
import { useAbandonSession, useMySessions, useStartSession, type SessionListItem } from '@/hooks/useSessions'
import { Badge } from '@/components/ui/Badge'
import { Button, buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { CoverImage } from '@/components/media/CoverImage'
import { PlanItemRow } from '../plan/PlanItemRow'
import { PlanItemPanel } from '../plan/PlanItemPanel'
import { SkipPanel } from '../plan/SkipPanel'
import { DoSomethingElseSheet } from '../plan/DoSomethingElseSheet'
```

`AssignmentCard` (full replacement — the header/paused/notes/link scaffolding stays recognisable from the old card):

```tsx
function AssignmentCard({ orgId, assignment: a, startBlocked }: { orgId: string; assignment: Assignment; startBlocked: boolean }) {
  const { t, i18n } = useTranslation(['assignments', 'sessions', 'common'])
  const href = useOrgHref()
  const navigate = useNavigate()
  const start = useStartSession(orgId)
  const skip = useSkipPlanItem(orgId, a.id)
  const done = useCompletePlanItem(orgId, a.id)
  const selfAssign = useSelfAssign(orgId)
  const [error, setError] = useState<string | null>(null)
  const [skipOpen, setSkipOpen] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [openRow, setOpenRow] = useState<string | null>(null)
  const [completed, setCompleted] = useState(false)
  const plan = a.plan

  function fail(err: unknown) {
    const code = err instanceof ApiError ? err.code : 'generic'
    if (code === 'session_in_progress') {
      const open = (err instanceof ApiError ? (err.body as { session_id?: string } | undefined) : undefined)?.session_id
      if (open) { navigate(href(`/train/session/${open}`)); return }
    }
    const sessionCodes = ['not_active', 'rest_day', 'workout_unavailable', 'item_not_planned']
    setError(sessionCodes.includes(code) ? t(`assignments:queue.errors.${code === 'item_not_planned' ? 'item_not_planned' : 'generic'}`) : t('assignments:queue.errors.generic'))
  }
  function afterMutation(next: Assignment) {
    if (next.status === 'completed') setCompleted(true)
  }
  async function onStart(item: PlanItem) {
    setError(null)
    setSheetOpen(false)
    setOpenRow(null)
    try {
      const session = await start.mutateAsync({ assignment_id: a.id, plan_item_id: item.id })
      navigate(href(`/train/session/${session.id}`))
    } catch (err) { fail(err) }
  }
  async function onStartWorkout(workoutId: string) {
    setError(null)
    setSheetOpen(false)
    try {
      const session = await start.mutateAsync({ workout_id: workoutId })
      navigate(href(`/train/session/${session.id}`))
    } catch (err) { fail(err) }
  }
  async function onSkipNext(reason: string | null) {
    if (!plan?.next) return
    setError(null)
    try { afterMutation(await skip.mutateAsync({ itemId: plan.next.id, reason })); setSkipOpen(false) } catch (err) { fail(err) }
  }
  async function onRestDone(item: PlanItem) {
    setError(null)
    try { afterMutation(await done.mutateAsync({ itemId: item.id })) } catch (err) { fail(err) }
  }

  const upcomingPreview = plan?.upcoming.slice(0, 4) ?? []

  return (
    <section className="animate-fade-up" data-testid="assignment-card">
      <div className="flex items-baseline justify-between gap-4 border-b border-line pb-3">
        <Link to={href(`/train/program/${a.id}`)} className="font-display text-[1.35rem] leading-[1.15] text-ink hover:text-accent transition-colors duration-[250ms]">{a.program?.name ?? '—'}</Link>
        <span className="font-mono text-[0.78rem] tracking-[0.04em] uppercase text-faint shrink-0">{a.status === 'paused' ? t('assignments:status.paused') : progressLabel(plan, t)}</span>
      </div>

      {a.status === 'paused' ? <p className="mt-4 text-[0.95rem] text-muted">{t('assignments:today.paused')}</p> : null}

      {completed ? (
        <div className="mt-4 space-y-4 rounded border border-accent/40 p-5">
          <p className="font-display text-[1.4rem] leading-[1.15] text-ink">{t('assignments:queue.finishedTitle', { name: a.program?.name ?? '' })}</p>
          <Button type="button" size="athlete" loading={selfAssign.isPending} onClick={() => void selfAssign.mutateAsync({ program_id: a.program_id }).then(() => setCompleted(false)).catch(fail)}>{t('assignments:queue.restart')}</Button>
          <Link to={href('/train/programs')} className={buttonClass({ variant: 'ghost', size: 'athlete' })}>{t('assignments:queue.findNew')}</Link>
        </div>
      ) : null}

      {a.status === 'active' && plan && !completed ? (
        <div className="mt-4 space-y-6">
          {plan.total_required === 0 ? <p className="text-[0.95rem] text-muted">{t('assignments:today.noPlan')}</p> : null}
          {plan.phase === 'upcoming' && plan.next_date ? <p className="text-[0.95rem] text-muted">{t('assignments:today.upcoming', { date: formatShortDate(plan.next_date, i18n.language) })}</p> : null}

          {plan.next ? (
            <div className="rounded border border-line p-5" data-testid="next-card">
              <p className="eyebrow eyebrow--faint mb-2">{t('assignments:queue.next')}</p>
              {plan.mode === 'weekly' && plan.next.scheduled_date ? (
                <p className="mb-1 font-mono text-[0.8rem] uppercase tracking-[0.04em] text-faint">
                  {formatShortDate(plan.next.scheduled_date, i18n.language)}
                  {plan.next.scheduled_date < localTodayIso() ? ` · ${t('assignments:queue.fromDate', { date: formatShortDate(plan.next.scheduled_date, i18n.language) })}` : ''}
                </p>
              ) : null}
              <button type="button" onClick={() => setOpenRow(openRow === plan.next!.id ? null : plan.next!.id)} className="w-full text-left [touch-action:manipulation]" aria-expanded={openRow === plan.next.id}>
                <div className="flex items-start gap-4">
                  {plan.next.workout ? <CoverImage variant="thumb" url={plan.next.workout.cover_url} name={plan.next.workout.name} /> : null}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-display text-[1.6rem] leading-[1.1] text-ink">{itemName(plan.next, t)}</p>
                      {!plan.next.workout ? <Badge variant="faint">{t('assignments:day.rest')}</Badge> : null}
                    </div>
                    {itemMeta(plan.next, t) ? <p className="mt-2 font-mono text-[0.85rem] tracking-[0.02em] text-faint">{itemMeta(plan.next, t)}</p> : null}
                    {plan.next.notes ? <p className="mt-3 text-[0.95rem] leading-[1.6] text-muted whitespace-pre-line">{plan.next.notes}</p> : null}
                  </div>
                </div>
              </button>
              {openRow === plan.next.id ? (
                <div className="mt-4"><PlanItemPanel orgId={orgId} assignmentId={a.id} plan={plan} item={plan.next} startBlocked={startBlocked} onStart={(i) => void onStart(i)} onClose={() => setOpenRow(null)} /></div>
              ) : skipOpen ? (
                <div className="mt-4"><SkipPanel pending={skip.isPending} onCancel={() => setSkipOpen(false)} onSkip={(r) => void onSkipNext(r)} /></div>
              ) : (
                <div className="mt-5 space-y-2">
                  {plan.next.workout && !startBlocked ? (
                    <Button type="button" size="athlete" onClick={() => void onStart(plan.next!)} loading={start.isPending}>{t('sessions:actions.start')}</Button>
                  ) : null}
                  {!plan.next.workout ? (
                    <Button type="button" size="athlete" onClick={() => void onRestDone(plan.next!)} loading={done.isPending}>{t('assignments:queue.restDone')}</Button>
                  ) : null}
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => setSkipOpen(true)} className="min-h-[44px] text-center text-[0.9rem] text-muted hover:text-ink [touch-action:manipulation]">{t('assignments:queue.skip')}</button>
                    <button type="button" onClick={() => setSheetOpen(true)} className="min-h-[44px] text-center text-[0.9rem] text-muted hover:text-ink [touch-action:manipulation]">{t('assignments:queue.somethingElse')} ▸</button>
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {upcomingPreview.length > 0 ? (
            <div>
              <p className="eyebrow eyebrow--faint mb-2">{t('assignments:queue.upcoming')}</p>
              <ul className="border-t border-line list-none p-0 m-0">
                {upcomingPreview.map((i) => (
                  <li key={i.id} className="border-b border-line" data-testid="upcoming-row">
                    <button type="button" onClick={() => setOpenRow(openRow === i.id ? null : i.id)} className="w-full py-3 text-left [touch-action:manipulation]" aria-expanded={openRow === i.id}>
                      <PlanItemRow item={i} />
                    </button>
                    {openRow === i.id ? (
                      <div className="pb-3"><PlanItemPanel orgId={orgId} assignmentId={a.id} plan={plan} item={i} startBlocked={startBlocked} onStart={(x) => void onStart(x)} onClose={() => setOpenRow(null)} /></div>
                    ) : null}
                  </li>
                ))}
              </ul>
              {plan.upcoming.length > upcomingPreview.length ? (
                <Link to={href(`/train/program/${a.id}`)} className="link-arrow mt-2 inline-flex min-h-[44px] items-center">{t('assignments:queue.showAll', { count: plan.upcoming.length })}</Link>
              ) : null}
            </div>
          ) : null}

          {plan.optional.length > 0 ? (
            <div>
              <p className="eyebrow eyebrow--faint mb-2">{t('assignments:queue.optionalTitle')}</p>
              <ul className="border-t border-line list-none p-0 m-0">
                {plan.optional.map((i) => (
                  <li key={i.id} className="flex min-h-[56px] items-center justify-between gap-3 border-b border-line py-2">
                    <span className="min-w-0"><PlanItemRow item={i} /></span>
                    {i.workout && !startBlocked ? <Button type="button" variant="ghost" onClick={() => void onStart(i)}>{t('sessions:actions.start')}</Button> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {a.notes ? (
            <div className="border-l-2 border-line pl-4">
              <p className="eyebrow eyebrow--faint mb-1">{t('assignments:today.coachNote')}</p>
              <p className="text-[0.95rem] leading-[1.6] text-ink whitespace-pre-line">{a.notes}</p>
            </div>
          ) : null}
          {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
        </div>
      ) : null}

      <div className="mt-4">
        <Link to={href(`/train/program/${a.id}`)} className="link-arrow inline-flex min-h-[44px] items-center">{t('assignments:actions.viewPlan')}</Link>
      </div>

      {sheetOpen && plan ? (
        <DoSomethingElseSheet orgId={orgId} assignmentId={a.id} plan={plan} startBlocked={startBlocked} onStartWorkout={(w) => void onStartWorkout(w)} onStartItem={(i) => void onStart(i)} onClose={() => setSheetOpen(false)} />
      ) : null}
    </section>
  )
}

/** The client's LOCAL day — for the quiet overdue sentence only. */
function localTodayIso(): string {
  const n = new Date()
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`
}
```

(Import `localToday` from `useAssignments` instead of the local helper if you prefer — either way ONE implementation; `localToday` already exists, use it and delete `localTodayIso`.) Also update the page-level doc comment to describe the queue. In `SessionPage.tsx` remove `'cursor_moved'` from the `fail()` include-list (line ~68).

- [ ] **Step 3: Run**

Run: `npm run test:app -- src/features/train/today src/features/train/plan src/features/train/session`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add app/src/features/train/today app/src/features/train/session/SessionPage.tsx
git commit -m "feat(train): queue-driven Idag — next card with skip/do-something-else, upcoming preview, optional strip, completion card"
```

---

### Task 12: TrainProgramPage + HistoryPage over the queue

**Files:**
- Modify: `app/src/features/train/program/TrainProgramPage.tsx`, `app/src/features/train/history/HistoryPage.tsx`, `app/src/features/train/programs/TrainProgramsPage.tsx` (fixture-level: it renders assignment progress — update to `plan`)
- Test: rewrite `TrainProgramsPage.test.tsx` fixtures; extend `HistoryPage` tests; adjust any `SessionPage.test.tsx` fixtures that carry `program_day_id` starts

**Interfaces:**
- Consumes: `usePlan`, `PlanList`, `useMySkippedItems`, `useStartSession`, `useMySessions`.
- Produces: the two rewritten pages.

- [ ] **Step 1: Rewrite `TrainProgramPage.tsx`'s plan section**

Keep the header (`title`, start date + `progressLabel(a.plan, t)`, `CoverImage`, `Actions` component untouched). Delete `DayLine`, `SequencePlan`, `WeeklyPlan` and the `a.days` usage; render instead:

```tsx
import { usePlan } from '@/hooks/usePlan'
import { useMySessions, useStartSession } from '@/hooks/useSessions'
import { PlanList } from '../plan/PlanList'
// inside the component, after `const a = q.data`:
  const planQ = usePlan(orgId, assignmentId)
  const open = useMySessions(orgId, { status: 'in_progress', limit: '1' })
  const start = useStartSession(orgId)
  const navigate = useNavigate()
  const startBlocked = (open.data?.length ?? 0) > 0
  async function onStart(item: PlanItem) {
    try {
      const session = await start.mutateAsync({ assignment_id: assignmentId!, plan_item_id: item.id })
      navigate(href(`/train/session/${session.id}`))
    } catch (err) {
      if (err instanceof ApiError && err.code === 'session_in_progress') {
        const openId = (err.body as { session_id?: string } | undefined)?.session_id
        if (openId) { navigate(href(`/train/session/${openId}`)); return }
      }
    }
  }
// and in the JSX where SequencePlan/WeeklyPlan rendered:
  <div className="mt-8">
    {planQ.data ? (
      planQ.data.total_required === 0 && planQ.data.optional.length === 0 && planQ.data.finished.length === 0
        ? <EmptyState text={t('assignments:plan.empty')} />
        : <PlanList orgId={orgId} assignmentId={a.id} plan={planQ.data} canEdit={a.status === 'active'} startBlocked={startBlocked} onStart={(i) => void onStart(i)} sessionHref={(id) => href(`/train/history/${id}`)} />
    ) : planQ.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
  </div>
```

Update the file's doc comment (grouped queue instead of cursor marks).

- [ ] **Step 2: HistoryPage merges skipped rows**

Rewrite `HistoryPage`'s body:

```tsx
import { useMySkippedItems } from '@/hooks/usePlan'
import { itemName } from '@/lib/schedule'
import type { SkippedItem } from '@/hooks/useAssignments'
// …
export function HistoryPage() {
  const { t } = useTranslation(['sessions', 'assignments', 'common'])
  const { orgId } = useActiveOrg()
  const list = useMySessions(orgId, { limit: '100' })
  const skipped = useMySkippedItems(orgId)
  const rows: Array<{ at: string; el: JSX.Element }> = [
    ...(list.data ?? []).map((s) => ({ at: s.started_at, el: <HistoryRow key={`s-${s.id}`} orgId={orgId} session={s} /> })),
    ...(skipped.data ?? []).map((i) => ({ at: i.status_changed_at ?? '', el: <SkippedRow key={`k-${i.id}`} item={i} /> })),
  ].sort((a, b) => b.at.localeCompare(a.at))
  // … same loading/error/empty scaffolding; render <ul>{rows.map((r) => r.el)}</ul>
}

/** Quiet "Hoppade över · Träning 5 · Sjuk" row merged into the timeline. */
function SkippedRow({ item }: { item: SkippedItem }) {
  const { t, i18n } = useTranslation(['assignments', 'sessions'])
  return (
    <li className="border-b border-line" data-testid="skipped-row">
      <div className="flex min-h-[56px] items-center justify-between gap-4 py-4 opacity-70">
        <span className="min-w-0">
          <span className="text-[0.95rem] text-muted">
            {t('assignments:queue.skippedRow')} · {itemName(item, t)}{item.skip_note ? ` · ${item.skip_note}` : ''}
          </span>
          <span className="mt-1 block font-mono text-[0.78rem] tracking-[0.04em] uppercase text-faint">
            {item.status_changed_at ? formatDate(item.status_changed_at, i18n.language) : ''}{item.program ? ` · ${item.program.name}` : ''}
          </span>
        </span>
      </div>
    </li>
  )
}
```

The empty-state condition becomes "no sessions AND no skipped rows".

- [ ] **Step 3: Sweep the remaining train fixtures**

- `TrainProgramsPage.tsx` + its test: if it renders `progressLabel(a.schedule…)` or "Följer" state from `Assignment`, swap fixtures to `plan`/`plan_version` (mechanical — the page's own logic is program-list-driven).
- `SessionPage.test.tsx`: fixtures that build `Session` objects gain `plan_item_id: null` and `snapshot.day` gains `plan_item_id`/`plan_position` where a day object exists; delete any `cursor_moved` error-path test (that error is gone) — replace with a `not_in_progress` case if coverage drops.
- `HistoryPage` test: add a case — a skipped item (mock `useMySkippedItems`) appears merged between sessions by timestamp with the quiet text `Hoppade över · <name> · Sjuk`.

- [ ] **Step 4: Run + commit**

Run: `npm run test:app`
Expected: everything green EXCEPT coach files not yet touched (AthletePage/AssignmentRow compile errors surface in Task 13 — if `npm run typecheck:app` fails only on `features/coach/athletes/*`, proceed).

```bash
git add app/src/features/train
git commit -m "feat(train): program page renders the grouped queue; history merges skipped rows"
```

---

### Task 13: Coach — `CoachAthletePlanPage`, route, AssignmentRow link, AthletePage cleanup

**Files:**
- Create: `app/src/features/coach/athletes/CoachAthletePlanPage.tsx`
- Modify: `app/src/App.tsx` (route), `app/src/features/coach/athletes/AssignmentRow.tsx` ("Visa plan" + drop `dayName`), `app/src/features/coach/athletes/AthletesPage.test.tsx` fixtures, `AssignForm.test.tsx` fixtures
- Test: `app/src/features/coach/athletes/CoachAthletePlanPage.test.tsx` (new — also the first AthletePage-adjacent coverage)

**Interfaces:**
- Consumes: `PlanList` (`canEdit` always true for coach, `actor` distinction happens server-side via role → `source: 'coach'`), `useAssignment`, `useMembers`.
- Produces: route `/o/:orgId/coach/athletes/:userId/plan/:assignmentId`.

- [ ] **Step 1: Write the failing test**

Create `app/src/features/coach/athletes/CoachAthletePlanPage.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../../../locales'
import type { Assignment, Plan, PlanItem } from '@/hooks/useAssignments'

const skipped: unknown[] = []
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'coach' }) }))
vi.mock('@/hooks/useMembers', () => ({ useMembers: () => ({ data: [{ user_id: 'u1', display_name: 'Alva', email: 'a@x.se', role: 'athlete' }], isLoading: false }) }))
vi.mock('@/hooks/usePlan', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/usePlan')>()
  return {
    ...mod,
    usePlan: () => ({ data: plan(), isLoading: false, isError: false }),
    useSkipPlanItem: () => ({ isPending: false, mutateAsync: async (p: unknown) => { skipped.push(p); return {} } }),
    useCompletePlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
    useReorderPlan: () => ({ isPending: false, mutateAsync: async () => ({}) }),
    useRemovePlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
    useMovePlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
    useAddPlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
  }
})
vi.mock('@/hooks/useAssignments', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useAssignments')>()
  return { ...mod, useAssignment: () => ({ data: asg(), isLoading: false, isError: false }) }
})

import { CoachAthletePlanPage } from './CoachAthletePlanPage'

const item = (id: string, position: number, over: Partial<PlanItem> = {}): PlanItem => ({
  id, position, status: 'planned', source: 'program', program_day_id: null,
  workout: { id: `w-${id}`, name: `Pass ${id.toUpperCase()}`, est_duration_min: null, exercise_count: 2, deleted: false, cover_url: null },
  label: null, notes: null, is_optional: false, scheduled_date: null, scheduled_date_overridden: false,
  skip_note: null, session_id: null, status_changed_at: null, ...over,
})
const plan = (): Plan => ({
  mode: 'sequence', phase: 'active', plan_version: 1, next: item('a', 1), today: [item('a', 1)],
  upcoming: [item('b', 2)], optional: [], finished: [item('z', 0, { status: 'done', session_id: 's1', status_changed_at: '2026-08-20T10:00:00Z' })],
  done_count: 1, skipped_count: 0, total_required: 3, next_date: null,
})
const asg = (): Assignment => ({
  id: 'a1', org_id: 'o1', program_id: 'p1', athlete_user_id: 'u1', assigned_by: 'c', status: 'active',
  start_date: '2026-08-19', plan_version: 1, notes: null, ended_at: null, created_at: '', updated_at: '',
  program: { id: 'p1', name: 'Friåkaren', slug: 'f', schedule_mode: 'sequence', length_weeks: null, deleted: false, cover_url: null },
  athlete: { user_id: 'u1', display_name: 'Alva' }, plan: plan(),
})

describe('CoachAthletePlanPage', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); skipped.length = 0 })

  it('renders the athlete + program header, the shared PlanList, done links to the COACH session page, and the coach can skip', async () => {
    render(
      <MemoryRouter initialEntries={['/o/o1/coach/athletes/u1/plan/a1']}>
        <Routes><Route path="/o/o1/coach/athletes/:userId/plan/:assignmentId" element={<CoachAthletePlanPage />} /></Routes>
      </MemoryRouter>,
    )
    expect(screen.getByText('Alva')).toBeTruthy()
    expect(screen.getByText('Friåkaren')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Klara \(1\)/ }))
    expect(screen.getByTestId('finished-z').querySelector('a')?.getAttribute('href')).toBe('/o/o1/coach/athletes/u1/sessions/s1')
    fireEvent.click(screen.getByRole('button', { name: /Pass B/ }))
    const panel = screen.getByTestId('plan-item-panel')
    fireEvent.click(within(panel).getByRole('button', { name: 'Hoppa över' }))
    const sp = screen.getByTestId('skip-panel')
    fireEvent.click(within(sp).getByRole('button', { name: 'Hoppa över' }))
    await screen.findByText('Kommande')
    expect(skipped).toEqual([{ itemId: 'b', reason: null }])
  })
})
```

Run: `npm run test:app -- src/features/coach/athletes/CoachAthletePlanPage.test.tsx`
Expected: FAIL — page missing.

- [ ] **Step 2: Write the page + route + link**

`CoachAthletePlanPage.tsx`:

```tsx
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { progressLabel } from '@/lib/schedule'
import { useAssignment } from '@/hooks/useAssignments'
import { usePlan } from '@/hooks/usePlan'
import { useMembers } from '@/hooks/useMembers'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'
import { PlanList } from '@/features/train/plan/PlanList'

/**
 * `/coach/athletes/:userId/plan/:assignmentId` — the coach edits ONE athlete's queue with the
 * SAME PlanList the athlete sees (spec §4.4): skip / reorder / add / done / move; the server
 * stamps source='coach'. Starts never happen here (a coach cannot train as the athlete) — the
 * panel hides start via startBlocked. Done items link to the coach session page.
 */
export function CoachAthletePlanPage() {
  const { userId = '', assignmentId = '' } = useParams<{ userId: string; assignmentId: string }>()
  const { t } = useTranslation(['assignments', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const members = useMembers(orgId)
  const member = members.data?.find((m) => m.user_id === userId) ?? null
  const q = useAssignment(orgId, assignmentId)
  const planQ = usePlan(orgId, assignmentId)
  const a = q.data
  return (
    <div>
      <Link to={href(`/coach/athletes/${userId}`)} className="link-arrow">{t('common:actions.back')}</Link>
      <div className="mt-6">
        <PageHeader title={member?.display_name || '…'} eyebrow={a ? `${a.program?.name ?? '—'} · ${progressLabel(a.plan, t)}` : undefined} />
      </div>
      {q.isError || (a && a.athlete_user_id !== userId) ? <EmptyState text={t('assignments:plan.notFound')} /> : null}
      {a?.program?.name ? <p className="eyebrow eyebrow--faint mb-4">{a.program.name}</p> : null}
      {a && planQ.data ? (
        <PlanList
          orgId={orgId}
          assignmentId={assignmentId}
          plan={planQ.data}
          canEdit={a.status === 'active'}
          startBlocked
          onStart={() => undefined}
          sessionHref={(id) => href(`/coach/athletes/${userId}/sessions/${id}`)}
        />
      ) : null}
      {planQ.isLoading || q.isLoading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
    </div>
  )
}
```

(The duplicated program-name line: keep only ONE — put the program name in the `PageHeader` eyebrow and delete the extra `<p>`; the test asserts both texts exist, which the header satisfies.)

`App.tsx`: import the page and add inside the coach route block, directly after the `athletes/:userId` line:

```tsx
<Route path="athletes/:userId/plan/:assignmentId" element={<CoachAthletePlanPage />} />
```

`AssignmentRow.tsx`: replace the `dayName`/`schedule` meta line and add the link — change the meta block to:

```tsx
import { formatShortDate, isOpen, progressLabel } from '@/lib/schedule'
import { Link } from 'react-router-dom'
import { useOrgHref } from '@/lib/org-href'
// …
  const href = useOrgHref()
  const meta = [t('assignments:athlete.start', { date: formatShortDate(a.start_date, i18n.language) })]
  if (open && a.plan) meta.push(progressLabel(a.plan, t))
// … and inside the actions cluster (non-confirming branch), first entry:
  {open ? <Link to={href(`/coach/athletes/${a.athlete_user_id}/plan/${a.id}`)} className={/* same ghost button class the row's Buttons use */ ''}>{t('assignments:athlete.viewPlan')}</Link> : null}
```

Render the link with `buttonClass({ variant: 'ghost' })` from `@/components/ui/Button` so it matches the row's buttons.

- [ ] **Step 3: Fixture sweep**

`AthletesPage.test.tsx` + `AssignForm.test.tsx`: replace `cursor_sequence_index`/`schedule` fields in `Assignment` fixtures with `plan_version: 0` + `plan: null` (or a minimal plan where a progress label is asserted). Run `npm run typecheck:app` — it must be fully green now (the whole app compiles again).

- [ ] **Step 4: Run + commit**

Run: `npm run test:app && npm run typecheck`
Expected: ALL PASS, both configs.

```bash
git add app/src
git commit -m "feat(coach): athlete plan page — the shared queue view, editable by the coach"
```

---

### Task 14: Docs, gate walk, full verification, PR (— STOP for Erik's phone-OK before merge)

**Files:**
- Modify: `ARCHITECTURE_PRD.md`, `docs/DOMAIN-MODEL.md`, `supabase/MIGRATIONS.md`, `app/FRONTEND.md`, `docs/EXTERNAL-API.md`, `docs/DIRECTORY_STRUCTURE.md`, `PENDING-SECURITY-REVIEW.md`

- [ ] **Step 1: Documentation updates** (each is a small, concrete edit)

1. `ARCHITECTURE_PRD.md`:
   - §2 Server domains: new row `assignment-plan/` — "THE plan-queue engine (spec 2026-08-23): shared/validate/next (computePlan)/order (rank rule)/read/finish/reorder/add/remove/move/sync; routes at `/api/assignments/:orgId/:assignmentId/plan` + skipped reads in assignment/routes.ts" · status ✅.
   - §2 `assignment/` row: cursor/advance wording out, "create via RPC assignment_create_with_plan; schedule + cursor_sequence_index derived for /api/v1".
   - §3 Tables: new row `assignment_plan_items` (tenant `org_id`, no soft-delete — terminal rows ARE history + delete guard, protection: shape/terminal/delete guards + version-bump trigger, used by assignment-plan/*, session/*) · row `program_assignments`: cursor column out, `plan_version` in · row `workout_sessions`: `plan_item_id` added.
   - §3 RPC list: add `assignment_create_with_plan`, `plan_item_finish`, `plan_apply_items`, `plan_autocomplete`; note `session_complete` semantics change.
   - §4.2: `AthletePage` row gains the "Visa plan" link + new row for `/coach/athletes/:userId/plan/:assignmentId`.
   - §4.3: rewrite the Idag/Program/Historik rows (queue, PlanList, merged skips) and add `features/train/plan/` components + `usePlan` hooks to the hooks column.
2. `docs/DOMAIN-MODEL.md` §3.4/§3.5: replace the cursor description with the queue (one paragraph each: items copied at assign, next = first planned required, D4 completion, D5 sync, terminal immutability) — reference the spec.
3. `supabase/MIGRATIONS.md`: append `20260824000015` to the per-file catalogue (one bullet: what it creates/drops, the deliberate multi-concern bundling, the JT-F010-style SECURITY DEFINER note).
4. `app/FRONTEND.md`: hooks table + `usePlan.ts`; components + `ui/Sheet`, `ui/SortableRows`, `features/train/plan/*`; note `schedule.ts` is now plan helpers.
5. `docs/EXTERNAL-API.md`: a "1.1.0" subsection — `cursor_sequence_index`/`schedule` deprecated-derived, `plan`/`plan_version` additive, `POST /sessions` accepts `plan_item_id`, `program_day_id` resolved server-side.
6. `docs/DIRECTORY_STRUCTURE.md`: add `server/assignment-plan/` + the new app files.
7. `PENDING-SECURITY-REVIEW.md`: add the review-queue row for this PR (auth/tenant/migration/athlete-data categories) per the file's own format, status Waiting.

- [ ] **Step 2: The access-control gate walk (report in the PR body)**

Walk G1–G9 against the full diff and write the checklist into the PR description:
G1 ✅ all plan routes behind the `/api/*` auth wall · G2 ✅ `requireMembership` on every route · G3 ✅ `requireBoundOwnedObject('assignment')` + engine re-binds item ids (`.eq('assignment_id')/.eq('org_id')`), workout bind in add, DB org-guards as the second lock · G4 ✅ mutating verbs: self-or-coach via the bound middleware; athlete cannot reach another athlete's plan (tests) · G5 ✅ `normalizeSkip/Add/Move/Reorder` allow-lists; server-owned fields never read from bodies · G6 ✅ self-scope via `requireBoundOwnedObject` + `requireSelfOrCoach`-rule on the skipped query param · G7 N/A · G8 ✅ no `String(err)` to clients (fixed identifiers only) · G9 N/A.

- [ ] **Step 3: Full verification battery**

```bash
npm run typecheck && npx vitest run && npm run test:security && npm run test:app && npx vite build && npm run lint:locales && npx supabase db lint --fail-on error
```
Expected: everything green. Fix anything red before proceeding — no skipped tests.

- [ ] **Step 4: Dev server + phone demo (BLOCKING)**

```bash
lsof -ti :5195 | xargs kill -9 2>/dev/null
nohup npx vite --port 5195 > /tmp/jimmy-dev-5195.log 2>&1 &
curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:5195/            # expect 200
curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:5195/api/health  # expect 200
```
Then walk spec §8 (acceptance) manually against local data and hand Erik the URL. **Do not merge before Erik OKs the athlete surface on his phone** (memory rule). The PR may be OPENED now.

- [ ] **Step 5: PR**

```bash
git push -u origin work/athlete-plan-queue
gh pr create --base main --title "feat: athlete plan queue — the program is a suggestion, not a contract" --body "<summary + gate checklist + spec/plan links + 'awaiting Erik phone-OK before merge'>"
gh pr checks --watch
```
Merge (`gh pr merge --merge --delete-branch`) only after green checks AND Erik's OK. Then clean up the worktree per WORKFLOW.md and remind Erik: `/sync-local` for :5190, and spec D6 (re-enter Friåkaren as `sequence`) is a DATA task to schedule after deploy — not code.

---

## PR 2 — one DnD implementation (branch `work/builders-sortable-rows`, after PR 1 merges)

### Task 15: Coach builders switch to `SortableRows`

**Files:**
- Modify: `app/src/features/coach/programs/SequenceDaysBuilder.tsx`, `app/src/features/coach/workouts/WorkoutRowsBuilder.tsx`
- Test: `SequenceDaysBuilder.test.tsx`, `WorkoutRowsBuilder.test.tsx` (must keep passing — they drive ↑/↓ by aria-label)

**Interfaces:**
- Consumes: `SortableRows` from PR 1 (labels `{ drag, moveUp, moveDown }`; the builders pass their existing i18n strings `programs:days.drag/moveUp/moveDown` resp. `workouts:rows.*`).
- Produces: zero native HTML5 DnD left in the repo (`grep -rn "onDragStart\|dataTransfer" app/src` → empty).

- [x] **Step 1: Run the existing builder tests as the safety net**

Run: `npm run test:app -- src/features/coach/programs/SequenceDaysBuilder.test.tsx src/features/coach/workouts/WorkoutRowsBuilder.test.tsx`
Expected: PASS before touching anything (baseline).

- [x] **Step 2: Rewrite `SequenceDaysBuilder`'s list rendering**

Delete the four DnD handlers (`onDragStart`/`onDragOver`/`onDrop`/`onDragEnd`), the `dragKey`/`overKey` state and the `draggable` handle span. Replace the `<ol data-testid="program-days">…</ol>` block with `SortableRows` — the row body keeps its exact current markup minus handle and ↑/↓/× cluster; × moves inside `renderItem` (SortableRows owns handle + ↑/↓ only):

```tsx
<SortableRows
  ids={drafts.map((d) => d.key)}
  onReorder={(keys) => onChange(keys.map((k) => drafts.find((d) => d.key === k)!))}
  labels={{ drag: t('programs:days.drag'), moveUp: t('programs:days.moveUp'), moveDown: t('programs:days.moveDown') }}
  testId="program-days"
  renderItem={(key, i) => {
    const d = drafts.find((x) => x.key === key)!
    // …the existing row inner markup (index label, title, badges, meta, DayFields when expanded,
    // the Redigera/Klar toggle and the × remove button), with data-testid={`program-day-${i}`}
    // and data-testid={`day-title-${i}`} preserved verbatim…
  }}
/>
```

**Test-compat constraints (do not break):** `data-testid="program-days"` on the list, `program-day-${i}` on each row's content wrapper (move it onto the `renderItem` root div — `within(getByTestId('program-day-0'))` must still find that row's `Flytta upp`), `day-title-${i}` on the title span, aria-labels unchanged (`Flytta upp`/`Flytta ner`/`Ta bort dagen`). BUT the ↑/↓ buttons now live OUTSIDE `program-day-${i}` (they belong to SortableRows' `<li>`): either (a) extend `SortableRows` with an optional `rowTestId?: (index: number) => string` that stamps the `<li>` so `program-day-${i}` targets the whole row, or (b) update the two tests to scope by `getAllByRole('listitem')[i]`. Choose (a) — primitives adapt, tests stay: add `rowTestId` to `SortableRows` (also update its own test to cover the prop) and pass `rowTestId={(i) => `program-day-${i}`}`.

- [x] **Step 3: Same surgery on `WorkoutRowsBuilder`** (`workout-rows`, `workout-row-${i}`, `row-summary-${i}`, `Ta bort raden`, `workouts:rows.drag/moveUp/moveDown`).

- [x] **Step 4: Verify + update the design doc reference**

Run: `npm run test:app && npm run typecheck:app && grep -rn "DragEvent\|dataTransfer" app/src`
Expected: tests green, grep empty. In `app/DESIGN_SYSTEM.md` update the builder-row recipe line: `⋮⋮ drag handle (native HTML5 DnD)` → `⋮⋮ drag handle (SortableRows / dnd-kit)`.

- [x] **Step 5: Commit + PR**

```bash
git add app/src app/DESIGN_SYSTEM.md
git commit -m "refactor(coach): builders reorder via SortableRows — one DnD implementation, touch works"
git push -u origin work/builders-sortable-rows && gh pr create --base main --fill && gh pr checks --watch
```
Fast-lane rules apply (frontend-only, no locale changes) — merge on green, remove the worktree.

---

## Self-review record (run before handing the plan over)

- **Spec coverage:** §2.1 table → Task 1 · §2.2 cursor/plan_version → Tasks 1/3 · §2.3 sessions → Tasks 1/6 · §2.4 sync → Task 5 · §2.5 invariants → tests in Tasks 1/4/5/6 · §3 engine table + routes + gate → Tasks 2–4 · session engine changes + advance deletion → Task 6 · §4.1 Idag → Task 11 · §4.2 program page → Task 12 · §4.3 history → Tasks 4 (routes) + 12 (UI) · §4.4 coach → Task 13 (nav-entry deviation DV6) + program-editor propagation note → fold into Task 14's docs pass if desired in UI copy (spec says "a note under the mode picker" — ADD to Task 13 scope: one `<p className="text-[0.85rem] text-muted">{t('programs:editor.syncNote')}</p>` under the mode picker in `ProgramMetaFields` + locale keys `programs.editor.syncNote` sv "Ändringar når alla som följer programmet — bara pass de inte gjort än." / en "Changes reach everyone following the program — only workouts they haven't done yet.") · §4.5 contract → Tasks 8–10 · §5 replacement table → Tasks 3/6/7/8/15 · §6 migration/backfill/docs → Tasks 1/14 · §7 out-of-scope respected (no realtime, no progression, no plan writes on /api/v1) · §8 acceptance → Task 14 Step 4.
- **Type consistency:** `PlanItemDto`/`PlanItem` field lists match server↔app (incl. `est_duration_min` per DV3); every mutation returns `AssignmentDto`; `plannedIds` order (next → upcoming → optional) matches `mergeOrder`'s expectation (the full planned set, order = display order).
- **Known judgement calls** are all in the deviations table (DV1–DV6) — nothing is silently different from the spec.
