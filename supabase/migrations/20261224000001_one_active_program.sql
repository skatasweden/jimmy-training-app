-- 20261224000001_one_active_program.sql
-- One program at a time (docs/superpowers/specs/2026-12-23-supersets-one-program-design.md §E):
-- a person has at most ONE active assignment in their space (the same scope as the one-open-session
-- rule, workout_sessions_one_open_idx). Following or resuming a program pauses the one that
-- was active, so its place in the plan is kept.
--   0. paused_at: when the pause began (a trigger keeps it with the status). A paused weekly program
--      stands still: resuming moves what is left by the length of the pause.
--   1. Existing data: of several active assignments the one trained last stays active (else the
--      one followed last); the others are paused.
--   2. Partial UNIQUE (org_id, athlete_user_id) WHERE status = 'active'.
--   3. assignment_create_with_plan pauses the active one first, in the same transaction (also used
--      by program_deep_copy). Following the program that is already active still raises 23505 on
--      program_assignments_one_open_idx → 409 already_assigned.
--   4. assignment_resume: pause the active one + resume this one, atomically; p_shift_days (worked
--      out in server/assignment/status.ts, whole weeks) moves start_date and every planned date.
--      assignment_move_start: a new start date moves the planned dates with it.
--   5. plan_autocomplete also completes a PAUSED assignment (its last session may be finished after
--      another program was followed), and untapped rest days no longer hold a program open.
-- Orchestration only: who may follow or resume is decided in server/assignment/*.
-- Down (by hand): drop the index, assignment_resume, assignment_move_start, the paused_at trigger and
-- column; restore the two functions from
-- 20260824000015_athlete_plan_queue.sql.

-- ── 0. when the pause began ─────────────────────────────────────────────────────────────────
ALTER TABLE public.program_assignments ADD COLUMN paused_at timestamptz;
COMMENT ON COLUMN public.program_assignments.paused_at IS
  'when the current pause began; NULL unless status = paused. Set by trg_program_assignments_paused_at.';
UPDATE public.program_assignments SET paused_at = updated_at WHERE status = 'paused';

CREATE OR REPLACE FUNCTION public.program_assignments_paused_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status <> 'paused' THEN
    NEW.paused_at := NULL;
  ELSIF TG_OP = 'INSERT' OR OLD.status <> 'paused' THEN
    NEW.paused_at := now();
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_program_assignments_paused_at
  BEFORE INSERT OR UPDATE OF status ON public.program_assignments
  FOR EACH ROW EXECUTE FUNCTION public.program_assignments_paused_at();
REVOKE EXECUTE ON FUNCTION public.program_assignments_paused_at() FROM PUBLIC, anon, authenticated;

-- ── 1. existing data ────────────────────────────────────────────────────────────────────────
WITH last_used AS (
  SELECT a.id, a.org_id, a.athlete_user_id, a.created_at,
         COALESCE((SELECT max(s.started_at) FROM public.workout_sessions s
                    WHERE s.assignment_id = a.id AND s.status <> 'abandoned' AND s.deleted_at IS NULL), a.created_at) AS used_at
    FROM public.program_assignments a
   WHERE a.status = 'active'
), ranked AS (
  SELECT id, row_number() OVER (PARTITION BY org_id, athlete_user_id ORDER BY used_at DESC, created_at DESC, id) AS place
    FROM last_used
)
UPDATE public.program_assignments a
   SET status = 'paused'
  FROM ranked r
 WHERE r.id = a.id AND r.place > 1;

-- ── 2. the rule ─────────────────────────────────────────────────────────────────────────────
CREATE UNIQUE INDEX program_assignments_one_active_idx
  ON public.program_assignments (org_id, athlete_user_id)
  WHERE status = 'active';

-- ── 3. follow ───────────────────────────────────────────────────────────────────────────────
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

  -- two follows at the same time take turns; the later one wins
  PERFORM pg_advisory_xact_lock(hashtextextended('assignment:' || p_athlete_user_id::text, 0));
  UPDATE public.program_assignments
     SET status = 'paused'
   WHERE org_id = p_org_id AND athlete_user_id = p_athlete_user_id AND status = 'active' AND program_id <> p_program_id;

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

-- ── 4. resume ───────────────────────────────────────────────────────────────────────────────
-- false = the assignment is not paused any more (TS answers 409 invalid_transition).
CREATE OR REPLACE FUNCTION public.assignment_resume(p_assignment_id uuid, p_org_id uuid, p_shift_days integer DEFAULT 0)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_athlete uuid;
BEGIN
  SELECT athlete_user_id INTO v_athlete
    FROM public.program_assignments
   WHERE id = p_assignment_id AND org_id = p_org_id;
  IF v_athlete IS NULL THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('assignment:' || v_athlete::text, 0));
  PERFORM 1 FROM public.program_assignments WHERE id = p_assignment_id AND status = 'paused' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE public.program_assignments
     SET status = 'paused'
   WHERE org_id = p_org_id AND athlete_user_id = v_athlete AND status = 'active';
  UPDATE public.program_assignments
     SET status = 'active', start_date = start_date + p_shift_days
   WHERE id = p_assignment_id;
  IF p_shift_days <> 0 THEN
    UPDATE public.assignment_plan_items
       SET scheduled_date = scheduled_date + p_shift_days
     WHERE assignment_id = p_assignment_id AND status = 'planned' AND scheduled_date IS NOT NULL;
  END IF;
  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.assignment_resume(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.assignment_resume(uuid, uuid, integer) TO service_role;

-- false = no such assignment.
CREATE OR REPLACE FUNCTION public.assignment_move_start(p_assignment_id uuid, p_org_id uuid, p_start_date date, p_shift_days integer)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.program_assignments SET start_date = p_start_date
   WHERE id = p_assignment_id AND org_id = p_org_id;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF p_shift_days <> 0 THEN
    UPDATE public.assignment_plan_items
       SET scheduled_date = scheduled_date + p_shift_days
     WHERE assignment_id = p_assignment_id AND status = 'planned' AND scheduled_date IS NOT NULL;
  END IF;
  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.assignment_move_start(uuid, uuid, date, integer) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.assignment_move_start(uuid, uuid, date, integer) TO service_role;

-- ── 5. a paused program can be finished too ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.plan_autocomplete(p_assignment_id uuid, p_org_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.assignment_plan_items
     WHERE assignment_id = p_assignment_id AND status = 'planned' AND is_optional = false AND workout_id IS NOT NULL
  ) THEN
    UPDATE public.program_assignments
       SET status = 'completed', ended_at = now()
     WHERE id = p_assignment_id AND org_id = p_org_id AND status IN ('active', 'paused');
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.plan_autocomplete(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.plan_autocomplete(uuid, uuid) TO service_role;
