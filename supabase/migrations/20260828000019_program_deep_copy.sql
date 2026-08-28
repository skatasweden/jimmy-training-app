-- 20260828000019_program_deep_copy.sql
-- Follow a public program (spec docs/superpowers/specs/2026-08-28-personal-space-public-programs-design.md §2.4).
-- ONE orchestration RPC (invoker-rights, service_role-only — the TS engine server/explore/follow.ts
-- validates and decides): re-checks the source is live+public inside the transaction, deep-copies
-- the LIVE closure (exercises → workouts + rows → program + days) into the target org with
-- source_*_id provenance, dedupes against existing live copies (the UNIQUE source indexes from
-- 0018 make the dedupe race-safe), then self-assigns via the SAME assignment_create_with_plan.
-- Any failure rolls the whole copy back. Media objects are NOT copied here (columns reset) —
-- the TS engine copies Storage objects best-effort after commit (rows are the record).

-- ── 1. program_deep_copy ────────────────────────────────────────────────────────────────────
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
  v_ex_pairs jsonb := '[]'::jsonb;
  v_w_pairs jsonb := '[]'::jsonb;
BEGIN
  -- the source must be a LIVE, PUBLIC program in a LIVE org (re-checked inside the transaction)
  SELECT p.* INTO v_source
    FROM public.programs p
    JOIN public.organizations o ON o.id = p.org_id AND o.deleted_at IS NULL
   WHERE p.id = p_source_program_id AND p.visibility = 'public' AND p.deleted_at IS NULL;
  IF v_source.id IS NULL THEN
    RAISE EXCEPTION 'invalid_source' USING ERRCODE = 'check_violation';
  END IF;

  -- dedupe: an existing live copy in the target org is reused as-is (spec: re-follow assigns
  -- the existing copy afresh; content is NOT re-synced)
  SELECT id INTO v_program_id
    FROM public.programs
   WHERE org_id = p_org_id AND source_program_id = p_source_program_id AND deleted_at IS NULL
   LIMIT 1;

  IF v_program_id IS NULL THEN
    v_program_copied := true;

    -- exercises: the live closure (live days → live workouts → rows → live exercises), minus
    -- those the target already holds a live copy of (cross-follow dedupe)
    WITH src AS (
      SELECT DISTINCT e.*
        FROM public.program_days d
        JOIN public.workouts w  ON w.id = d.workout_id AND w.deleted_at IS NULL AND w.org_id = v_source.org_id
        JOIN public.workout_exercises we ON we.workout_id = w.id
        JOIN public.exercises e ON e.id = we.exercise_id AND e.deleted_at IS NULL AND e.org_id = v_source.org_id
       WHERE d.program_id = v_source.id
    ), missing AS (
      SELECT s.* FROM src s
       WHERE NOT EXISTS (
         SELECT 1 FROM public.exercises t
          WHERE t.org_id = p_org_id AND t.source_exercise_id = s.id AND t.deleted_at IS NULL
       )
    ), ins AS (
      INSERT INTO public.exercises
        (org_id, slug, name, name_en, description, movement_pattern, primary_muscles, secondary_muscles,
         equipment, load_type, video_url, media, is_global, code, created_by, source_exercise_id)
      SELECT p_org_id,
             left(m.slug, 31) || '-' || left(replace(gen_random_uuid()::text, '-', ''), 8),
             m.name, m.name_en, m.description, m.movement_pattern, m.primary_muscles, m.secondary_muscles,
             m.equipment, m.load_type, m.video_url, '{}'::jsonb, false, m.code, p_athlete_user_id, m.id
        FROM missing m
      RETURNING id, source_exercise_id
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object('source_id', source_exercise_id, 'copy_id', id)), '[]'::jsonb)
      INTO v_ex_pairs FROM ins;

    -- workouts (same dedupe), covers reset — the TS engine copies objects after commit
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
        (org_id, slug, name, description, est_duration_min, tags, cover, created_by, source_workout_id)
      SELECT p_org_id,
             left(m.slug, 31) || '-' || left(replace(gen_random_uuid()::text, '-', ''), 8),
             m.name, m.description, m.est_duration_min, m.tags, NULL, p_athlete_user_id, m.id
        FROM missing m
      RETURNING id, source_workout_id
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object('source_id', source_workout_id, 'copy_id', id)), '[]'::jsonb)
      INTO v_w_pairs FROM ins;

    -- rows for the NEW workout copies only (a reused copy keeps its own rows); the exercise is
    -- remapped through provenance — every live source exercise now has exactly one live copy
    INSERT INTO public.workout_exercises (workout_id, exercise_id, position, superset_group, prescription, progression)
    SELECT (pair->>'copy_id')::uuid, tex.id, we.position, we.superset_group, we.prescription, we.progression
      FROM jsonb_array_elements(v_w_pairs) pair
      JOIN public.workout_exercises we ON we.workout_id = (pair->>'source_id')::uuid
      JOIN public.exercises se  ON se.id = we.exercise_id AND se.deleted_at IS NULL AND se.org_id = v_source.org_id
      JOIN public.exercises tex ON tex.org_id = p_org_id AND tex.source_exercise_id = se.id AND tex.deleted_at IS NULL;

    -- the program itself: name kept, fresh slug, always private, never a template
    INSERT INTO public.programs
      (org_id, slug, name, description, category, schedule_mode, length_weeks, is_template,
       visibility, created_by, source_program_id)
    VALUES
      (p_org_id,
       left(v_source.slug, 31) || '-' || left(replace(gen_random_uuid()::text, '-', ''), 8),
       v_source.name, v_source.description, v_source.category, v_source.schedule_mode, v_source.length_weeks,
       false, 'private', p_athlete_user_id, v_source.id)
    RETURNING id INTO v_program_id;

    -- days: live workouts remapped via provenance, rest markers as-is; sequence renumbered 1..N
    INSERT INTO public.program_days
      (program_id, workout_id, sequence_index, week_number, weekday, slot, label, notes, is_optional)
    SELECT v_program_id,
           tw.id,
           CASE WHEN v_source.schedule_mode = 'sequence'
                THEN (row_number() OVER (ORDER BY d.sequence_index))::integer END,
           d.week_number, d.weekday, d.slot, d.label, d.notes, d.is_optional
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
    'copied_exercises', v_ex_pairs,
    'copied_workouts', v_w_pairs
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.program_deep_copy(uuid, uuid, uuid, date) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.program_deep_copy(uuid, uuid, uuid, date) TO service_role;
