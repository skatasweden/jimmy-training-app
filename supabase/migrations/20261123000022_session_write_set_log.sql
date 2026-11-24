-- 20261123000022_session_write_set_log.sql
-- Logging ONE set of a session atomically (review finding 2026-11-23: sets of the same row logged
-- at the same time overwrote each other). Until now a single set was written by reading the row's
-- logs, merging the set in TypeScript and replacing the WHOLE row through
-- session_replace_row_logs — two requests for different sets of one row both merged into the same
-- stale list and the last write won. This RPC writes exactly one (position, set_number) under the
-- session's row lock, so parallel calls queue up and every set survives.
-- Orchestration only: WHAT is written (the prescribed values, the athlete's changes, the outcome)
-- is decided in server/session/derive.ts; this function applies the guarded write.
--   * p_log: {exercise_id, workout_exercise_id?, outcome, reps?, weight_kg?, time_s?, distance_m?,
--             rpe?, rir?, adjustment_note?, prescribed?} — or NULL to remove the set's log.
--   * Returns false when the session is not in progress inside the org (nothing written).
--   * The DELETE is the same sanctioned direct delete as in session_replace_row_logs
--     (transaction-local flag app.session_log_replace, see session_no_hard_delete()).
--   * session_replace_row_logs stays for the whole-row verdict and the correction copy.

CREATE OR REPLACE FUNCTION public.session_write_set_log(
  p_session_id uuid, p_org_id uuid, p_position integer, p_set_number integer, p_log jsonb
)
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
  DELETE FROM public.set_logs
   WHERE session_id = p_session_id AND position = p_position AND set_number = p_set_number;
  PERFORM set_config('app.session_log_replace', '', true);

  IF jsonb_typeof(p_log) = 'object' THEN
    INSERT INTO public.set_logs (session_id, exercise_id, workout_exercise_id, position, set_number, outcome,
                                 reps, weight_kg, time_s, distance_m, rpe, rir, adjustment_note, prescribed)
    VALUES (p_session_id,
            (p_log->>'exercise_id')::uuid,
            NULLIF(p_log->>'workout_exercise_id', '')::uuid,
            p_position,
            p_set_number,
            p_log->>'outcome',
            (p_log->>'reps')::integer,
            (p_log->>'weight_kg')::numeric,
            (p_log->>'time_s')::integer,
            (p_log->>'distance_m')::integer,
            (p_log->>'rpe')::numeric,
            (p_log->>'rir')::integer,
            NULLIF(p_log->>'adjustment_note', ''),
            CASE WHEN jsonb_typeof(p_log->'prescribed') = 'object' THEN p_log->'prescribed' ELSE NULL END);
  END IF;

  UPDATE public.workout_sessions SET updated_at = now() WHERE id = p_session_id;
  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.session_write_set_log(uuid, uuid, integer, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.session_write_set_log(uuid, uuid, integer, integer, jsonb) TO service_role;

COMMENT ON FUNCTION public.session_write_set_log(uuid, uuid, integer, integer, jsonb) IS
  'Writes (or, with p_log NULL, removes) ONE set_log of a session in progress under the session row lock — the single-set twin of session_replace_row_logs. Called only from server/session/log.ts logSet().';
COMMENT ON TABLE public.set_logs IS
  'One row per prescribed/performed set of a session (verifikationsrad). exercise_id NOT NULL always (Phase 2 roll-ups). outcome = the athlete''s verdict (done / adjusted / skipped); actual values in the typed columns, the planned set in prescribed (NULL = an extra set beyond the plan). Written ONLY through session_replace_row_logs (a whole row) and session_write_set_log (one set) from server/session/log.ts. Immutable once the session is completed (trigger).';
