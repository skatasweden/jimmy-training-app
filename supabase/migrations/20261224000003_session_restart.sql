-- 20261224000003_session_restart.sql
-- "Starta om passet" (spec 2026-12-23-supersets-one-program-design.md §D): the open session is
-- thrown away the way a discard does it (abandoned + soft-deleted, restorable) and a new one of the
-- same workout starts, in ONE transaction — so the person never stands without a session. The new
-- one keeps the plan item, the assignment and is_test; order, swaps, results and sets start empty.
-- The snapshot is built in server/session/restart.ts. A correction is never restarted.
-- Raises: session_not_in_progress, session_is_correction.
-- Down (by hand): DROP FUNCTION public.session_restart(uuid, uuid, jsonb);

CREATE OR REPLACE FUNCTION public.session_restart(p_session_id uuid, p_org_id uuid, p_snapshot jsonb)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.workout_sessions%ROWTYPE;
  v_id uuid;
BEGIN
  SELECT * INTO v_old
    FROM public.workout_sessions
   WHERE id = p_session_id AND org_id = p_org_id AND status = 'in_progress' AND deleted_at IS NULL
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'session_not_in_progress' USING ERRCODE = 'check_violation';
  END IF;
  IF v_old.corrects_session_id IS NOT NULL THEN
    RAISE EXCEPTION 'session_is_correction' USING ERRCODE = 'check_violation';
  END IF;

  UPDATE public.workout_sessions
     SET status = 'abandoned', deleted_at = now()
   WHERE id = p_session_id;

  INSERT INTO public.workout_sessions
    (org_id, athlete_user_id, assignment_id, program_day_id, workout_id, plan_item_id, is_test, prescription_snapshot)
  VALUES
    (v_old.org_id, v_old.athlete_user_id, v_old.assignment_id, v_old.program_day_id, v_old.workout_id,
     v_old.plan_item_id, v_old.is_test, COALESCE(p_snapshot, v_old.prescription_snapshot))
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.session_restart(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.session_restart(uuid, uuid, jsonb) TO service_role;
