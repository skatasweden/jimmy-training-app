-- The session player never stops you (2026-12-17, the owner's list §10).
--
--   1. row_order — the order the person chose to do the exercises in, while the session runs
--      ("do this one later", a swapped order). NULL = the plan's order. The coach script
--      (server/coach/script.ts) stays the one definition of the order: it reads this list.
--   2. row_swaps — an exercise swapped for another one during the session (the machine is taken,
--      something hurts): { "<position>": { id, name, load_type, movement_pattern } }. The prescription
--      snapshot is never rewritten (it is what the plan asked for); the sets logged after the swap
--      carry the new exercise's id, so the statistics count the exercise that was done.
--   3. session_skip_open_sets — "Nästa" in the middle of an exercise: every planned set that is
--      not logged yet becomes `skipped` in ONE statement under the session lock; a set that is
--      already logged (done, or logged meanwhile) is never touched. Called only from
--      server/session/log.ts skipRest().
--   Both columns are frozen with the rest of the record once the session is completed.
--
-- Down (run by hand):
--   DROP FUNCTION IF EXISTS public.session_skip_open_sets(uuid, uuid, jsonb);
--   restore workout_sessions_completed_guard from 20261216000002_session_edit_delete.sql;
--   ALTER TABLE public.workout_sessions DROP COLUMN IF EXISTS row_swaps, DROP COLUMN IF EXISTS row_order;

ALTER TABLE public.workout_sessions
  ADD COLUMN IF NOT EXISTS row_order integer[] NULL,
  ADD COLUMN IF NOT EXISTS row_swaps jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.workout_sessions
  ADD CONSTRAINT workout_sessions_row_swaps_object CHECK (jsonb_typeof(row_swaps) = 'object'),
  ADD CONSTRAINT workout_sessions_row_order_size CHECK (row_order IS NULL OR cardinality(row_order) <= 200);

COMMENT ON COLUMN public.workout_sessions.row_order IS
  'The order (snapshot row positions) the person chose during the session; NULL = the plan''s order. Read by the coach script. Written only by server/session/adjust.ts.';
COMMENT ON COLUMN public.workout_sessions.row_swaps IS
  'Exercises swapped during the session: { "<position>": { id, name, load_type, movement_pattern } }. The snapshot stays as planned. Written only by server/session/adjust.ts.';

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
       OR NEW.row_order IS DISTINCT FROM OLD.row_order
       OR NEW.row_swaps IS DISTINCT FROM OLD.row_swaps THEN
      RAISE EXCEPTION 'session_completed_immutable' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.workout_sessions_completed_guard() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.session_skip_open_sets(p_session_id uuid, p_org_id uuid, p_logs jsonb)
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

  IF jsonb_typeof(p_logs) = 'array' THEN
    INSERT INTO public.set_logs (session_id, exercise_id, workout_exercise_id, position, set_number, outcome, prescribed)
    SELECT p_session_id,
           (l->>'exercise_id')::uuid,
           NULLIF(l->>'workout_exercise_id', '')::uuid,
           (l->>'position')::integer,
           (l->>'set_number')::integer,
           'skipped',
           CASE WHEN jsonb_typeof(l->'prescribed') = 'object' THEN l->'prescribed' ELSE NULL END
      FROM jsonb_array_elements(p_logs) AS l
    ON CONFLICT (session_id, position, set_number) DO NOTHING;
  END IF;

  UPDATE public.workout_sessions SET updated_at = now() WHERE id = p_session_id;
  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.session_skip_open_sets(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.session_skip_open_sets(uuid, uuid, jsonb) TO service_role;

COMMENT ON FUNCTION public.session_skip_open_sets(uuid, uuid, jsonb) IS
  'Marks the given planned sets of a session in progress skipped, in one statement under the session row lock; a set that already has a log is left as it is. Called only from server/session/log.ts skipRest().';
