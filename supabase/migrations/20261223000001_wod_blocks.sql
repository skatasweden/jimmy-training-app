-- CrossFit workout formats (2026-12-23, docs/superpowers/specs/2026-12-23-wod-formats-design.md).
--
--   1. workouts.blocks — a superset letter → how that block runs:
--      { "A": { "format": "for_time" | "amrap" | "emom", … } }. Validated in
--      server/workout/blocks.ts; the DB only checks "is an object". {} = ordinary sets, as before.
--      Written together with the rows (workout_replace_rows, new parameter p_blocks — NULL keeps
--      what is there, so a Worker built before this migration still writes rows) and copied when a
--      program is followed (program_deep_copy).
--   2. set_logs.calories — what a rower / bike set came to, beside reps, time and distance.
--   3. workout_sessions.block_results — the score of each block: { "A": { "time_s": 754 } }. Frozen
--      with the record once the session is completed (guard).
--   4. session_write_block_result — a block's score and the set logs it stands for, in one
--      transaction under the session lock. WHAT is written is decided in
--      server/session/block-result.ts.
--
-- Down (run by hand):
--   DROP FUNCTION IF EXISTS public.session_write_block_result(uuid, uuid, text, integer[], jsonb, jsonb);
--   restore session_replace_row_logs from 20260819000010, session_write_set_log from 20261123000022,
--   workout_sessions_completed_guard from 20261217100001, program_deep_copy from 20261216000003;
--   DROP FUNCTION public.workout_replace_rows(uuid, uuid, jsonb, jsonb) and restore the
--   three-parameter one from 20260818000007;
--   ALTER TABLE public.workout_sessions DROP COLUMN block_results; ALTER TABLE public.set_logs DROP
--   COLUMN calories; drop and recreate active_workouts around ALTER TABLE public.workouts DROP COLUMN blocks.

ALTER TABLE public.workouts
  ADD COLUMN blocks jsonb NOT NULL DEFAULT '{}'::jsonb
  CONSTRAINT workouts_blocks_object CHECK (jsonb_typeof(blocks) = 'object');
COMMENT ON COLUMN public.workouts.blocks IS
  'How a superset block runs, keyed by its letter: { "A": { "format": "for_time" | "amrap" | "emom", … } }. Schema and rules: server/workout/blocks.ts. {} = every row is ordinary sets.';

ALTER TABLE public.set_logs
  ADD COLUMN calories integer NULL
  CONSTRAINT set_logs_calories_range CHECK (calories IS NULL OR (calories >= 0 AND calories <= 9999));

ALTER TABLE public.workout_sessions
  ADD COLUMN block_results jsonb NOT NULL DEFAULT '{}'::jsonb
  CONSTRAINT workout_sessions_block_results_object CHECK (jsonb_typeof(block_results) = 'object');
COMMENT ON COLUMN public.workout_sessions.block_results IS
  'The score of each formatted block, keyed by its letter: { "A": { "time_s": 754 } }. Written only by server/session/block-result.ts through session_write_block_result; frozen once the session is completed.';

-- the active_* view froze its column list — recreate it
CREATE OR REPLACE VIEW public.active_workouts
WITH (security_invoker = true) AS
  SELECT * FROM public.workouts WHERE deleted_at IS NULL;

-- ── the rows and their blocks, in one write ────────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.workout_replace_rows(uuid, uuid, jsonb);
CREATE OR REPLACE FUNCTION public.workout_replace_rows(p_workout_id uuid, p_org_id uuid, p_rows jsonb, p_blocks jsonb DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  SELECT id INTO v_id
    FROM public.workouts
   WHERE id = p_workout_id AND org_id = p_org_id AND deleted_at IS NULL
   FOR UPDATE;
  IF v_id IS NULL THEN
    RETURN false;
  END IF;

  DELETE FROM public.workout_exercises we
   WHERE we.workout_id = p_workout_id
     AND NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) r
        WHERE (r ? 'id') AND (r->>'id')::uuid = we.id
     );

  INSERT INTO public.workout_exercises (id, workout_id, exercise_id, position, superset_group, prescription)
  SELECT COALESCE((r->>'id')::uuid, gen_random_uuid()),
         p_workout_id,
         (r->>'exercise_id')::uuid,
         (r->>'position')::integer,
         NULLIF(r->>'superset_group', ''),
         COALESCE(r->'prescription', '{}'::jsonb)
    FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) r
  ON CONFLICT (id) DO UPDATE
     SET exercise_id    = EXCLUDED.exercise_id,
         position       = EXCLUDED.position,
         superset_group = EXCLUDED.superset_group,
         prescription   = EXCLUDED.prescription
   WHERE public.workout_exercises.workout_id = p_workout_id;

  UPDATE public.workouts
     SET updated_at = now(),
         blocks = CASE WHEN jsonb_typeof(p_blocks) = 'object' THEN p_blocks ELSE blocks END
   WHERE id = p_workout_id;
  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.workout_replace_rows(uuid, uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.workout_replace_rows(uuid, uuid, jsonb, jsonb) TO service_role;

-- ── following a program copies the blocks too ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.program_deep_copy(
  p_source_program_id uuid, p_org_id uuid, p_athlete_user_id uuid, p_start_date date
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_source public.programs%ROWTYPE;
  v_program_id uuid;
  v_program_copied boolean := false;
  v_assignment_id uuid;
  v_w_pairs jsonb := '[]'::jsonb;
BEGIN
  SELECT p.* INTO v_source
    FROM public.programs p
    JOIN public.organizations o ON o.id = p.org_id AND o.deleted_at IS NULL
   WHERE p.id = p_source_program_id AND p.visibility = 'public' AND p.deleted_at IS NULL;
  IF v_source.id IS NULL THEN
    RAISE EXCEPTION 'invalid_source' USING ERRCODE = 'check_violation';
  END IF;

  -- an existing live copy in the target space is reused as-is (re-follow = a fresh assignment)
  SELECT id INTO v_program_id
    FROM public.programs
   WHERE org_id = p_org_id AND source_program_id = p_source_program_id AND deleted_at IS NULL
   LIMIT 1;

  IF v_program_id IS NULL THEN
    v_program_copied := true;

    -- workouts (cross-follow dedupe on source_workout_id), covers reset — the TS engine copies
    -- the Storage objects after commit
    WITH src AS (
      SELECT DISTINCT w.*
        FROM public.program_days d
        JOIN public.workouts w ON w.id = d.workout_id AND w.deleted_at IS NULL AND w.org_id = v_source.org_id
       WHERE d.program_id = v_source.id
    ), missing AS (
      SELECT s.* FROM src s
       WHERE NOT EXISTS (
         SELECT 1 FROM public.workouts t
          WHERE t.org_id = p_org_id AND t.source_workout_id = s.id AND t.deleted_at IS NULL
       )
    ), ins AS (
      INSERT INTO public.workouts
        (org_id, slug, name, description, translations, est_duration_min, tags, blocks, cover, created_by, source_workout_id)
      SELECT p_org_id,
             rtrim(left(m.slug, 31), '-') || '-' || left(replace(gen_random_uuid()::text, '-', ''), 8),
             m.name, m.description, m.translations, m.est_duration_min, m.tags, m.blocks, NULL, p_athlete_user_id, m.id
        FROM missing m
      RETURNING id, source_workout_id
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object('source_id', source_workout_id, 'copy_id', id)), '[]'::jsonb)
      INTO v_w_pairs FROM ins;

    -- rows for the NEW workout copies only (a reused copy keeps its own rows); live shared
    -- exercises only — a row whose exercise left the list is dropped, as before
    INSERT INTO public.workout_exercises (workout_id, exercise_id, position, superset_group, prescription, progression)
    SELECT (pair->>'copy_id')::uuid, we.exercise_id, we.position, we.superset_group, we.prescription, we.progression
      FROM jsonb_array_elements(v_w_pairs) pair
      JOIN public.workout_exercises we ON we.workout_id = (pair->>'source_id')::uuid
      JOIN public.exercises e ON e.id = we.exercise_id AND e.deleted_at IS NULL AND e.org_id IS NULL;

    -- the program itself: name kept, fresh slug, always private, never a template
    INSERT INTO public.programs
      (org_id, slug, name, description, translations, category, schedule_mode, length_weeks, is_template,
       visibility, created_by, source_program_id)
    VALUES
      (p_org_id,
       rtrim(left(v_source.slug, 31), '-') || '-' || left(replace(gen_random_uuid()::text, '-', ''), 8),
       v_source.name, v_source.description, v_source.translations, v_source.category, v_source.schedule_mode, v_source.length_weeks,
       false, 'private', p_athlete_user_id, v_source.id)
    RETURNING id INTO v_program_id;

    -- days: live workouts remapped via provenance, rest markers as-is; sequence renumbered 1..N
    INSERT INTO public.program_days
      (program_id, workout_id, sequence_index, week_number, weekday, slot, label, notes, is_optional, translations)
    SELECT v_program_id,
           tw.id,
           CASE WHEN v_source.schedule_mode = 'sequence'
                THEN (row_number() OVER (ORDER BY d.sequence_index))::integer END,
           d.week_number, d.weekday, d.slot, d.label, d.notes, d.is_optional, d.translations
      FROM public.program_days d
      LEFT JOIN public.workouts sw ON sw.id = d.workout_id
      LEFT JOIN public.workouts tw ON tw.org_id = p_org_id AND tw.source_workout_id = sw.id AND tw.deleted_at IS NULL
     WHERE d.program_id = v_source.id
       AND (d.workout_id IS NULL OR (sw.deleted_at IS NULL AND sw.org_id = v_source.org_id AND tw.id IS NOT NULL));
  END IF;

  -- self-assign through the ONE engine (assignment + initial plan queue, same transaction).
  -- A 23505 here (one OPEN assignment per athlete/program) rolls everything back → TS: 409.
  v_assignment_id := public.assignment_create_with_plan(
    p_org_id, v_program_id, p_athlete_user_id, p_athlete_user_id, p_start_date, NULL);

  RETURN jsonb_build_object(
    'program_id', v_program_id,
    'assignment_id', v_assignment_id,
    'program_copied', v_program_copied,
    'copied_workouts', v_w_pairs
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.program_deep_copy(uuid, uuid, uuid, date) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.program_deep_copy(uuid, uuid, uuid, date) TO service_role;

-- ── calories on a logged set ──────────────────────────────────────────────────────────────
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
                               reps, weight_kg, time_s, distance_m, calories, rpe, rir, adjustment_note, prescribed)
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
         (r->>'calories')::integer,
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
                                 reps, weight_kg, time_s, distance_m, calories, rpe, rir, adjustment_note, prescribed)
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
            (p_log->>'calories')::integer,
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

-- ── a finished session keeps its scores ───────────────────────────────────────────────────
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
       OR NEW.row_swaps IS DISTINCT FROM OLD.row_swaps
       OR NEW.block_results IS DISTINCT FROM OLD.block_results THEN
      RAISE EXCEPTION 'session_completed_immutable' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.workout_sessions_completed_guard() FROM PUBLIC, anon, authenticated;

-- ── a block's score + the set logs it stands for, atomically ─────────────────────────────
CREATE OR REPLACE FUNCTION public.session_write_block_result(
  p_session_id uuid, p_org_id uuid, p_group text, p_positions integer[], p_result jsonb, p_logs jsonb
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
  DELETE FROM public.set_logs WHERE session_id = p_session_id AND position = ANY (p_positions);
  PERFORM set_config('app.session_log_replace', '', true);

  INSERT INTO public.set_logs (session_id, exercise_id, workout_exercise_id, position, set_number, outcome,
                               reps, weight_kg, time_s, distance_m, calories, rpe, rir, adjustment_note, prescribed)
  SELECT p_session_id,
         (r->>'exercise_id')::uuid,
         NULLIF(r->>'workout_exercise_id', '')::uuid,
         (r->>'position')::integer,
         (r->>'set_number')::integer,
         r->>'outcome',
         (r->>'reps')::integer,
         (r->>'weight_kg')::numeric,
         (r->>'time_s')::integer,
         (r->>'distance_m')::integer,
         (r->>'calories')::integer,
         (r->>'rpe')::numeric,
         (r->>'rir')::integer,
         NULLIF(r->>'adjustment_note', ''),
         CASE WHEN jsonb_typeof(r->'prescribed') = 'object' THEN r->'prescribed' ELSE NULL END
    FROM jsonb_array_elements(COALESCE(p_logs, '[]'::jsonb)) r
   WHERE (r->>'position')::integer = ANY (p_positions);

  UPDATE public.workout_sessions
     SET block_results = CASE WHEN jsonb_typeof(p_result) = 'object'
                              THEN jsonb_set(block_results, ARRAY[p_group], p_result, true)
                              ELSE block_results - p_group END,
         updated_at = now()
   WHERE id = p_session_id;
  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.session_write_block_result(uuid, uuid, text, integer[], jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.session_write_block_result(uuid, uuid, text, integer[], jsonb, jsonb) TO service_role;
COMMENT ON FUNCTION public.session_write_block_result(uuid, uuid, text, integer[], jsonb, jsonb) IS
  'Writes the score of ONE formatted block of a session in progress and replaces the set logs of its rows, under the session row lock (p_result NULL removes the score and the logs). Called only from server/session/block-result.ts.';
