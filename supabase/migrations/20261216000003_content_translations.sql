-- What a person writes, in every language (2026-12-16, the owner's list §1): a workout's, a
-- program's and a program day's name/description/label get translations like exercises already
-- have (20261216000001). The row's own text stays the Swedish original; `translations` is
-- { "<code>": { "name": "…", "description"?: "…" } } (a day's label is its `name`), validated in
-- server/lib/translations.ts. Following a program copies them (program_deep_copy) and the day
-- engine writes them (program_replace_days).
--
-- Down (run by hand): restore program_deep_copy from 20261122000020_shared_exercises.sql and
-- program_replace_days from 20260818000008_programs.sql; drop and recreate active_workouts /
-- active_programs around ALTER TABLE … DROP COLUMN translations (workouts, programs, program_days).

ALTER TABLE public.workouts
  ADD COLUMN translations jsonb NOT NULL DEFAULT '{}'::jsonb
  CONSTRAINT workouts_translations_object CHECK (jsonb_typeof(translations) = 'object');
ALTER TABLE public.programs
  ADD COLUMN translations jsonb NOT NULL DEFAULT '{}'::jsonb
  CONSTRAINT programs_translations_object CHECK (jsonb_typeof(translations) = 'object');
ALTER TABLE public.program_days
  ADD COLUMN translations jsonb NOT NULL DEFAULT '{}'::jsonb
  CONSTRAINT program_days_translations_object CHECK (jsonb_typeof(translations) = 'object');

-- the active_* views froze their column lists — recreate them
CREATE OR REPLACE VIEW public.active_programs
WITH (security_invoker = true) AS
  SELECT * FROM public.programs WHERE deleted_at IS NULL;
CREATE OR REPLACE VIEW public.active_workouts
WITH (security_invoker = true) AS
  SELECT * FROM public.workouts WHERE deleted_at IS NULL;

CREATE OR REPLACE FUNCTION public.program_replace_days(p_program_id uuid, p_org_id uuid, p_days jsonb)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  SELECT id INTO v_id
    FROM public.programs
   WHERE id = p_program_id AND org_id = p_org_id AND deleted_at IS NULL
   FOR UPDATE;
  IF v_id IS NULL THEN
    RETURN false;
  END IF;

  DELETE FROM public.program_days d
   WHERE d.program_id = p_program_id
     AND NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(COALESCE(p_days, '[]'::jsonb)) r
        WHERE (r ? 'id') AND (r->>'id')::uuid = d.id
     );

  INSERT INTO public.program_days (id, program_id, workout_id, sequence_index, week_number, weekday, slot, label, notes, is_optional, translations)
  SELECT COALESCE((r->>'id')::uuid, gen_random_uuid()),
         p_program_id,
         NULLIF(r->>'workout_id', '')::uuid,
         (r->>'sequence_index')::integer,
         (r->>'week_number')::integer,
         (r->>'weekday')::integer,
         COALESCE((r->>'slot')::integer, 1),
         NULLIF(r->>'label', ''),
         NULLIF(r->>'notes', ''),
         COALESCE((r->>'is_optional')::boolean, false),
         CASE WHEN jsonb_typeof(r->'translations') = 'object' THEN r->'translations' ELSE '{}'::jsonb END
    FROM jsonb_array_elements(COALESCE(p_days, '[]'::jsonb)) r
  ON CONFLICT (id) DO UPDATE
     SET workout_id     = EXCLUDED.workout_id,
         sequence_index = EXCLUDED.sequence_index,
         week_number    = EXCLUDED.week_number,
         weekday        = EXCLUDED.weekday,
         slot           = EXCLUDED.slot,
         label          = EXCLUDED.label,
         notes          = EXCLUDED.notes,
         is_optional    = EXCLUDED.is_optional,
         translations   = EXCLUDED.translations
   WHERE public.program_days.program_id = p_program_id;

  UPDATE public.programs SET updated_at = now() WHERE id = p_program_id;
  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.program_replace_days(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.program_replace_days(uuid, uuid, jsonb) TO service_role;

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
        (org_id, slug, name, description, translations, est_duration_min, tags, cover, created_by, source_workout_id)
      SELECT p_org_id,
             rtrim(left(m.slug, 31), '-') || '-' || left(replace(gen_random_uuid()::text, '-', ''), 8),
             m.name, m.description, m.translations, m.est_duration_min, m.tags, NULL, p_athlete_user_id, m.id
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
