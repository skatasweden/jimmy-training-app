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
-- workout_id is depth-gated the same way: a direct write is still frozen, but the FK's own
-- ON DELETE SET NULL (workouts → assignment_plan_items.workout_id, line ~13) must still be able
-- to null it out on a finished item when the workout is deleted — same precedent as the sessions
-- immutability guard (20260819000010_workout_sessions.sql), which lets its own cascades through
-- at pg_trigger_depth() > 1.
CREATE OR REPLACE FUNCTION public.assignment_plan_items_terminal_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.status <> 'planned' THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       OR (NEW.workout_id IS DISTINCT FROM OLD.workout_id AND pg_trigger_depth() = 1)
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
--   finished rows: {"id": …, "position": n, "status": "done"|"skipped"}   (position update only —
--                   the "status" key is REQUIRED so the planned-rows INSERT below can tell a
--                   finished row apart from a planned one without touching the row itself; the
--                   engine always sends it since it read the row's real status to build the list)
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
     -- belt-and-braces: even if a caller mislabels a finished row as "planned" (or omits
     -- "status"), never attempt to insert/upsert a row whose id already belongs to a finished
     -- item — the shape/terminal guards would reject it anyway, but this keeps the proposed
     -- tuple (e.g. scheduled_date NULL on a weekly row) from ever reaching the BEFORE INSERT
     -- shape guard in the first place. A brand-new row (no "id") always passes (NULL <> anything).
     AND NOT EXISTS (
       SELECT 1 FROM public.assignment_plan_items x
        WHERE x.id = (r->>'id')::uuid AND x.status <> 'planned'
     )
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

  -- D4 holds on every apply path too: removing (or syncing away) the last planned required item
  -- must complete the assignment, exactly like finishing it would. No-op unless zero planned
  -- required items remain, and plan_autocomplete only touches 'active' assignments (paused plans
  -- stay silent, DV5).
  PERFORM public.plan_autocomplete(p_assignment_id, p_org_id);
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

  -- shape-checked before the ::uuid casts: a malformed p_advance (bad ids, wrong keys) is
  -- IGNORED, not raised — the session has already completed above, and a logged workout must
  -- never be lost to a malformed advance payload.
  IF p_advance IS NOT NULL AND jsonb_typeof(p_advance) = 'object'
     AND (p_advance->>'item_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     AND (p_advance->>'assignment_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  THEN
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
    -- fix round 1, IMPORTANT 2: re-point the plan item's session link at the correction — the item
    -- was already finished by the ORIGINAL session (p_supersedes); leaving session_id on the
    -- soft-deleted original would 404 the athlete's own queue. session_id is cascade-mutable on a
    -- finished item (the terminal guard does not freeze it), so this UPDATE is legal.
    UPDATE public.assignment_plan_items
       SET session_id = p_session_id
     WHERE session_id = p_supersedes AND org_id = p_org_id;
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
