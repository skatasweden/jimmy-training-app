-- 20260819000010_workout_sessions.sql
-- Slice 7 (athlete surface + logging, docs/ROADMAP.md row 7): the athlete's ledger — a
-- workout_session is the verifikat (a snapshot of the prescription at start), set_logs are its
-- rows (one per prescribed/performed set, always referencing an exercise). docs/DOMAIN-MODEL.md
-- §3.5. Data + protection only: which day may be started, what a verdict writes, when the
-- assignment cursor moves, the correction flow — all live in server/session/*.
--
-- Design points (spec docs/superpowers/specs/2026-08-19-slice-7-sessions-design.md):
--   * ONE session in progress per athlete per org (partial UNIQUE) — an athlete is in one pass.
--   * completed_at is set exactly with status 'completed' (CHECK).
--   * Immutability: a completed session's logs cannot be inserted/updated/deleted; a completed
--     session row may only change deleted_at (the correction flow soft-deletes the superseded one).
--   * Hard DELETE is refused when issued directly (pg_trigger_depth() = 1); FK cascades from the
--     org / user / session (depth ≥ 2) still work — verified on the local stack 2026-08-19.
--   * set_logs.exercise_id → exercises is NO ACTION DEFERRABLE (never hard-delete a logged
--     exercise; the org cascade still works — slice 4 rationale).
--   * Two orchestration RPCs (service_role only): session_replace_row_logs (one row's logs as a
--     whole, atomic) and session_complete (session → completed + optional guarded assignment
--     cursor move + optional supersede of a corrected session, ONE transaction). The DECISIONS
--     (what to write, whether the cursor moves) are TypeScript; the RPCs apply guarded writes.
--   * RLS: an athlete reads only their own sessions/logs; owner/coach read the org's.

-- ── workout_sessions ─────────────────────────────────────────────────────────────────────────
CREATE TABLE public.workout_sessions (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                 uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  athlete_user_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  assignment_id          uuid REFERENCES public.program_assignments(id) ON DELETE SET NULL,
  program_day_id         uuid REFERENCES public.program_days(id) ON DELETE SET NULL,
  workout_id             uuid REFERENCES public.workouts(id) ON DELETE SET NULL,
  status                 text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'abandoned')),
  prescription_snapshot  jsonb NOT NULL CHECK (jsonb_typeof(prescription_snapshot) = 'object'),
  started_at             timestamptz NOT NULL DEFAULT now(),
  completed_at           timestamptz,
  athlete_notes          text CHECK (athlete_notes IS NULL OR char_length(athlete_notes) <= 1000),
  rpe_session            numeric(3,1) CHECK (rpe_session IS NULL OR (rpe_session >= 1 AND rpe_session <= 10)),
  corrects_session_id    uuid REFERENCES public.workout_sessions(id) ON DELETE SET NULL,
  deleted_at             timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workout_sessions_completed_consistent CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);
COMMENT ON TABLE public.workout_sessions IS
  'The athlete''s ledger entry (verifikat): prescription_snapshot = the workout + rows as they were at start. status in_progress → completed | abandoned (decided in server/session/*). Completed rows are immutable (trigger) except deleted_at (correction flow: the corrected session soft-deletes the old one). Never hard-deleted directly.';
COMMENT ON COLUMN public.workout_sessions.corrects_session_id IS
  'set on a correction: this session replaces that one; completing the correction soft-deletes the source in the same transaction (session_complete).';

CREATE TRIGGER trg_workout_sessions_updated_at
  BEFORE UPDATE ON public.workout_sessions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ONE session in progress per athlete per org.
CREATE UNIQUE INDEX workout_sessions_one_open_idx
  ON public.workout_sessions (org_id, athlete_user_id)
  WHERE status = 'in_progress' AND deleted_at IS NULL;
-- history: "this athlete's sessions in this org, newest first"
CREATE INDEX workout_sessions_org_athlete_started_idx ON public.workout_sessions (org_id, athlete_user_id, started_at DESC);
-- FK-side indexes
CREATE INDEX workout_sessions_assignment_id_idx ON public.workout_sessions (assignment_id);
CREATE INDEX workout_sessions_program_day_id_idx ON public.workout_sessions (program_day_id);
CREATE INDEX workout_sessions_workout_id_idx ON public.workout_sessions (workout_id);
CREATE INDEX workout_sessions_corrects_session_id_idx ON public.workout_sessions (corrects_session_id);

-- ── set_logs ─────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.set_logs (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id           uuid NOT NULL REFERENCES public.workout_sessions(id) ON DELETE CASCADE,
  exercise_id          uuid NOT NULL REFERENCES public.exercises(id) DEFERRABLE INITIALLY DEFERRED,
  workout_exercise_id  uuid REFERENCES public.workout_exercises(id) ON DELETE SET NULL,
  position             integer NOT NULL CHECK (position >= 0),
  set_number           integer NOT NULL CHECK (set_number >= 1),
  outcome              text NOT NULL CHECK (outcome IN ('done', 'adjusted', 'skipped')),
  reps                 integer CHECK (reps IS NULL OR (reps >= 0 AND reps <= 999)),
  weight_kg            numeric(6,2) CHECK (weight_kg IS NULL OR (weight_kg >= 0 AND weight_kg <= 1000)),
  time_s               integer CHECK (time_s IS NULL OR (time_s >= 0 AND time_s <= 36000)),
  distance_m           integer CHECK (distance_m IS NULL OR (distance_m >= 0 AND distance_m <= 1000000)),
  rpe                  numeric(3,1) CHECK (rpe IS NULL OR (rpe >= 1 AND rpe <= 10)),
  rir                  integer CHECK (rir IS NULL OR (rir >= 0 AND rir <= 10)),
  adjustment_note      text CHECK (adjustment_note IS NULL OR char_length(adjustment_note) <= 280),
  prescribed           jsonb CHECK (prescribed IS NULL OR jsonb_typeof(prescribed) = 'object'),
  logged_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, position, set_number)
);
COMMENT ON TABLE public.set_logs IS
  'One row per prescribed/performed set of a session (verifikationsrad). exercise_id NOT NULL always (Phase 2 roll-ups). outcome = the athlete''s verdict (done / adjusted / skipped); actual values in the typed columns, the planned set in prescribed (NULL = an extra set beyond the plan). Written ONLY through session_replace_row_logs from server/session/log.ts. Immutable once the session is completed (trigger).';
CREATE INDEX set_logs_exercise_id_idx ON public.set_logs (exercise_id);
CREATE INDEX set_logs_workout_exercise_id_idx ON public.set_logs (workout_exercise_id);

-- ── protection: completed sessions are immutable (except deleted_at) ─────────────────────────
-- Guarded: the record itself (status, tenant, athlete, snapshot, times, notes, RPE). NOT guarded:
-- assignment_id / program_day_id / workout_id / corrects_session_id — those are conveniences that
-- FK cascades legitimately SET NULL when a coach re-plans days or a source session is removed;
-- the snapshot is the record. deleted_at is the correction flow's soft delete.
CREATE OR REPLACE FUNCTION public.workout_sessions_completed_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.status = 'completed' THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.org_id IS DISTINCT FROM OLD.org_id
       OR NEW.athlete_user_id IS DISTINCT FROM OLD.athlete_user_id
       OR NEW.prescription_snapshot IS DISTINCT FROM OLD.prescription_snapshot
       OR NEW.started_at IS DISTINCT FROM OLD.started_at
       OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
       OR NEW.athlete_notes IS DISTINCT FROM OLD.athlete_notes
       OR NEW.rpe_session IS DISTINCT FROM OLD.rpe_session THEN
      RAISE EXCEPTION 'session_completed_immutable' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_workout_sessions_completed_guard
  BEFORE UPDATE ON public.workout_sessions
  FOR EACH ROW EXECUTE FUNCTION public.workout_sessions_completed_guard();
REVOKE EXECUTE ON FUNCTION public.workout_sessions_completed_guard() FROM PUBLIC, anon, authenticated;

-- set_logs: no writes once the parent is completed; no inserts into an abandoned session.
CREATE OR REPLACE FUNCTION public.set_logs_session_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status text;
  v_session uuid;
BEGIN
  v_session := CASE WHEN TG_OP = 'DELETE' THEN OLD.session_id ELSE NEW.session_id END;
  SELECT status INTO v_status FROM public.workout_sessions WHERE id = v_session;
  IF v_status = 'completed' THEN
    RAISE EXCEPTION 'session_completed_immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND v_status IS DISTINCT FROM 'in_progress' THEN
    RAISE EXCEPTION 'session_not_in_progress' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_set_logs_session_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.set_logs
  FOR EACH ROW EXECUTE FUNCTION public.set_logs_session_guard();
REVOKE EXECUTE ON FUNCTION public.set_logs_session_guard() FROM PUBLIC, anon, authenticated;

-- ── protection: no direct hard delete (cascades from org / user / session pass) ──────────────
-- pg_trigger_depth() = 1 means the DELETE was issued directly (a statement, or a statement inside
-- a plpgsql function — functions are not triggers); depth ≥ 2 means the row is being removed by
-- an FK cascade (the RI trigger on the parent). The ONE sanctioned direct delete is the row-replace
-- inside session_replace_row_logs, which sets the transaction-local flag app.session_log_replace.
CREATE OR REPLACE FUNCTION public.session_no_hard_delete()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF pg_trigger_depth() = 1 AND COALESCE(current_setting('app.session_log_replace', true), '') <> 'on' THEN
    RAISE EXCEPTION 'hard_delete_blocked' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER trg_workout_sessions_no_hard_delete
  BEFORE DELETE ON public.workout_sessions
  FOR EACH ROW EXECUTE FUNCTION public.session_no_hard_delete();
CREATE TRIGGER trg_set_logs_no_hard_delete
  BEFORE DELETE ON public.set_logs
  FOR EACH ROW EXECUTE FUNCTION public.session_no_hard_delete();
REVOKE EXECUTE ON FUNCTION public.session_no_hard_delete() FROM PUBLIC, anon, authenticated;

-- ── RPC: replace ONE snapshot row's logs (delete + insert, atomic) — service_role only ────────
-- p_logs: [{exercise_id, workout_exercise_id?, set_number, outcome, reps?, weight_kg?, time_s?,
--           distance_m?, rpe?, rir?, adjustment_note?, prescribed?}] — validated in TS.
-- Returns false when the session is not in progress inside the org (nothing written).
-- The DELETE below is the one sanctioned direct delete of set_logs: it sets the transaction-local
-- flag app.session_log_replace that session_no_hard_delete() honours (see above).
CREATE OR REPLACE FUNCTION public.session_replace_row_logs(p_session_id uuid, p_org_id uuid, p_position integer, p_logs jsonb)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  SELECT id INTO v_id
    FROM public.workout_sessions
   WHERE id = p_session_id AND org_id = p_org_id AND status = 'in_progress' AND deleted_at IS NULL
   FOR UPDATE;
  IF v_id IS NULL THEN
    RETURN false;
  END IF;

  PERFORM set_config('app.session_log_replace', 'on', true);
  DELETE FROM public.set_logs WHERE session_id = p_session_id AND position = p_position;
  PERFORM set_config('app.session_log_replace', '', true);

  INSERT INTO public.set_logs (session_id, exercise_id, workout_exercise_id, position, set_number, outcome,
                               reps, weight_kg, time_s, distance_m, rpe, rir, adjustment_note, prescribed)
  SELECT p_session_id,
         (r->>'exercise_id')::uuid,
         NULLIF(r->>'workout_exercise_id', '')::uuid,
         p_position,
         (r->>'set_number')::integer,
         r->>'outcome',
         (r->>'reps')::integer,
         (r->>'weight_kg')::numeric,
         (r->>'time_s')::integer,
         (r->>'distance_m')::integer,
         (r->>'rpe')::numeric,
         (r->>'rir')::integer,
         NULLIF(r->>'adjustment_note', ''),
         CASE WHEN jsonb_typeof(r->'prescribed') = 'object' THEN r->'prescribed' ELSE NULL END
    FROM jsonb_array_elements(COALESCE(p_logs, '[]'::jsonb)) r;

  UPDATE public.workout_sessions SET updated_at = now() WHERE id = p_session_id;
  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.session_replace_row_logs(uuid, uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.session_replace_row_logs(uuid, uuid, integer, jsonb) TO service_role;

-- ── RPC: complete a session (+ optional cursor move + optional supersede) — ONE transaction ──
-- p_advance: NULL or {assignment_id, expected_cursor, new_cursor, complete: bool} — computed by
-- server/assignment/advance.ts planCursorAdvance(); the guarded UPDATE here is the same
-- optimistic-concurrency rule advanceAssignmentCursor() applies (cursor = expected, status active).
-- Raises: session_not_in_progress (nothing to complete), cursor_moved (the assignment changed
-- underneath — the whole call rolls back; the caller re-plans and retries).
CREATE OR REPLACE FUNCTION public.session_complete(
  p_session_id uuid, p_org_id uuid, p_athlete_notes text, p_rpe numeric, p_advance jsonb, p_supersedes uuid
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_athlete uuid;
  v_rows integer;
BEGIN
  UPDATE public.workout_sessions
     SET status = 'completed', completed_at = now(), athlete_notes = p_athlete_notes, rpe_session = p_rpe
   WHERE id = p_session_id AND org_id = p_org_id AND status = 'in_progress' AND deleted_at IS NULL
   RETURNING athlete_user_id INTO v_athlete;
  IF v_athlete IS NULL THEN
    RAISE EXCEPTION 'session_not_in_progress' USING ERRCODE = 'check_violation';
  END IF;

  IF p_advance IS NOT NULL AND jsonb_typeof(p_advance) = 'object' THEN
    UPDATE public.program_assignments
       SET cursor_sequence_index = (p_advance->>'new_cursor')::integer,
           status   = CASE WHEN COALESCE((p_advance->>'complete')::boolean, false) THEN 'completed' ELSE status END,
           ended_at = CASE WHEN COALESCE((p_advance->>'complete')::boolean, false) THEN now() ELSE ended_at END
     WHERE id = (p_advance->>'assignment_id')::uuid
       AND org_id = p_org_id
       AND athlete_user_id = v_athlete
       AND status = 'active'
       AND cursor_sequence_index = (p_advance->>'expected_cursor')::integer;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows <> 1 THEN
      RAISE EXCEPTION 'cursor_moved' USING ERRCODE = 'check_violation';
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

-- ── RLS: own rows for the athlete, all org rows for owner/coach; no client writes ───────────
ALTER TABLE public.workout_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.set_logs         ENABLE ROW LEVEL SECURITY;

CREATE POLICY workout_sessions_select_own_or_coach ON public.workout_sessions
  FOR SELECT TO authenticated
  USING (athlete_user_id = (select auth.uid()) OR public.is_org_coach(org_id));

CREATE POLICY set_logs_select_own_or_coach ON public.set_logs
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.workout_sessions s
    WHERE s.id = set_logs.session_id
      AND (s.athlete_user_id = (select auth.uid()) OR public.is_org_coach(s.org_id))
  ));

-- ── table grants (supabase/MIGRATIONS.md "Explicit table grants") ──────────────────────────
GRANT SELECT                         ON public.workout_sessions, public.set_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workout_sessions, public.set_logs TO service_role;
REVOKE TRUNCATE ON public.workout_sessions, public.set_logs FROM anon, authenticated;

-- ── active view (deleted_at IS NULL) ─────────────────────────────────────────────────────────
CREATE VIEW public.active_sessions
WITH (security_invoker = true) AS
  SELECT * FROM public.workout_sessions WHERE deleted_at IS NULL;
GRANT SELECT ON public.active_sessions TO authenticated, service_role;
