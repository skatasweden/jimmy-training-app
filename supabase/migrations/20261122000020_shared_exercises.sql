-- 20261122000020_shared_exercises.sql
-- One shared exercise list (spec docs/superpowers/specs/2026-11-22-one-space-open-api-design.md
-- §4.4). Erik, 2026-11-22: "the backbone with all the exercises should be the same, so everyone
-- collects statistics on the same exercises — like a base chart of accounts that everyone uses."
--
-- Before: every space had its own exercises, and following a program copied its exercises into
-- the follower's space — so the same movement existed as many rows and no statistics lined up.
-- After: ONE global list (org_id NULL, is_global = true — the shape slice 3 prepared). Everybody
-- reads it, anybody adds to it, names are unique. Following a program no longer copies exercises.
--
-- Data rule: NOTHING logged is deleted. Duplicates are merged by repointing workout rows, set
-- logs and session snapshots to the exercise that is kept; the merged-away rows are soft-deleted
-- and keep their original org_id, so the merge can be read back from the table.

-- ── 1. merge duplicates, repoint history, make every live exercise global ────────────────────
DO $$
DECLARE
  r record;
BEGIN
  -- Deferred FK checks would queue trigger events and block the ALTER TABLE … TRIGGER below.
  SET CONSTRAINTS ALL IMMEDIATE;

  -- Which exercise is kept for each name: a row that is nobody's copy first, then the oldest.
  CREATE TEMP TABLE _ex_merge ON COMMIT DROP AS
  WITH live AS (
    SELECT id, lower(btrim(name)) AS key, created_at, (source_exercise_id IS NULL) AS is_original
      FROM public.exercises
     WHERE deleted_at IS NULL
  ), ranked AS (
    SELECT id, first_value(id) OVER (PARTITION BY key ORDER BY is_original DESC, created_at, id) AS keep_id
      FROM live
  )
  SELECT id AS from_id, keep_id AS to_id FROM ranked WHERE id <> keep_id;

  -- The kept row inherits what it lacks from its duplicates (oldest duplicate that has it).
  UPDATE public.exercises k
     SET description = COALESCE(k.description, d.description),
         video_url   = COALESCE(k.video_url, d.video_url),
         media       = CASE WHEN k.media = '{}'::jsonb THEN COALESCE(d.media, '{}'::jsonb) ELSE k.media END
    FROM (
      SELECT m.to_id,
             (array_agg(e.description ORDER BY e.created_at) FILTER (WHERE e.description IS NOT NULL))[1] AS description,
             (array_agg(e.video_url   ORDER BY e.created_at) FILTER (WHERE e.video_url   IS NOT NULL))[1] AS video_url,
             (array_agg(e.media       ORDER BY e.created_at) FILTER (WHERE e.media <> '{}'::jsonb))[1]     AS media
        FROM _ex_merge m
        JOIN public.exercises e ON e.id = m.from_id
       GROUP BY m.to_id
    ) d
   WHERE k.id = d.to_id;

  -- Workout rows: plain repoint.
  UPDATE public.workout_exercises we
     SET exercise_id = m.to_id
    FROM _ex_merge m
   WHERE we.exercise_id = m.from_id;

  -- Logged history is immutable by trigger. This is the one sanctioned rewrite: the SAME sets,
  -- reps and loads now point at the shared exercise instead of a per-space copy of it.
  ALTER TABLE public.set_logs DISABLE TRIGGER trg_set_logs_session_guard;
  ALTER TABLE public.workout_sessions DISABLE TRIGGER trg_workout_sessions_completed_guard;
  ALTER TABLE public.workout_sessions DISABLE TRIGGER trg_workout_sessions_updated_at;

  UPDATE public.set_logs sl
     SET exercise_id = m.to_id
    FROM _ex_merge m
   WHERE sl.exercise_id = m.from_id;

  -- Session snapshots carry the exercise id twice per row (exercise_id + exercise.id). A uuid is
  -- a unique token, so a text replace of the old id by the kept id is exact.
  FOR r IN SELECT from_id, to_id FROM _ex_merge LOOP
    UPDATE public.workout_sessions s
       SET prescription_snapshot = replace(s.prescription_snapshot::text, r.from_id::text, r.to_id::text)::jsonb
     WHERE s.prescription_snapshot::text LIKE '%' || r.from_id::text || '%';
  END LOOP;

  ALTER TABLE public.set_logs ENABLE TRIGGER trg_set_logs_session_guard;
  ALTER TABLE public.workout_sessions ENABLE TRIGGER trg_workout_sessions_completed_guard;
  ALTER TABLE public.workout_sessions ENABLE TRIGGER trg_workout_sessions_updated_at;

  -- The merged-away rows leave the list (soft delete — the rows stay, nothing references them).
  UPDATE public.exercises e
     SET deleted_at = now()
    FROM _ex_merge m
   WHERE e.id = m.from_id;

  -- Every live exercise becomes part of the one shared list.
  UPDATE public.exercises
     SET org_id = NULL, is_global = true
   WHERE deleted_at IS NULL;

  -- Slugs were unique per space; make them unique in the shared list (the oldest keeps its slug).
  UPDATE public.exercises e
     SET slug = rtrim(left(e.slug, 31), '-') || '-' || left(replace(e.id::text, '-', ''), 8)
   WHERE e.deleted_at IS NULL
     AND EXISTS (
       SELECT 1 FROM public.exercises o
        WHERE o.deleted_at IS NULL AND o.slug = e.slug AND (o.created_at, o.id) < (e.created_at, e.id)
     );
END;
$$;

-- ── 2. the shared list is the only kind of live exercise ─────────────────────────────────────
ALTER TABLE public.exercises
  ADD CONSTRAINT exercises_live_is_shared CHECK (deleted_at IS NOT NULL OR org_id IS NULL);
COMMENT ON CONSTRAINT exercises_live_is_shared ON public.exercises IS
  'a live exercise always belongs to the shared list (org_id NULL). Rows with an org_id are pre-2026-11-22 duplicates that were merged away (soft-deleted).';

CREATE UNIQUE INDEX exercises_shared_slug_idx ON public.exercises (slug) WHERE org_id IS NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX exercises_shared_name_idx ON public.exercises (lower(btrim(name))) WHERE org_id IS NULL AND deleted_at IS NULL;

COMMENT ON TABLE public.exercises IS
  'The ONE shared exercise list (2026-11-22): every live row has org_id NULL + is_global = true; everybody reads it, anybody adds to it, names are unique (case-insensitive). Soft-deleted via deleted_at — always filter deleted_at IS NULL or use active_exercises. Rows with an org_id are merged-away duplicates from the per-space era.';

-- ── 3. RLS: every signed-in user reads the shared list (the Worker uses the service role) ────
DROP POLICY exercises_select_member ON public.exercises;
CREATE POLICY exercises_select_shared ON public.exercises
  FOR SELECT TO authenticated
  USING (org_id IS NULL OR public.is_org_member(org_id));

-- ── 4. exercise_set_media: the exercise is addressed by id alone ─────────────────────────────
DROP FUNCTION public.exercise_set_media(uuid, uuid, text, jsonb);
CREATE FUNCTION public.exercise_set_media(p_exercise_id uuid, p_kind text, p_object jsonb)
RETURNS jsonb
LANGUAGE sql
SET search_path = public, pg_temp
AS $$
  UPDATE public.exercises
     SET media = CASE WHEN p_object IS NULL THEN media - p_kind
                      ELSE media || jsonb_build_object(p_kind, p_object) END
   WHERE id = p_exercise_id AND org_id IS NULL AND deleted_at IS NULL
  RETURNING media;
$$;
REVOKE EXECUTE ON FUNCTION public.exercise_set_media(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.exercise_set_media(uuid, text, jsonb) TO service_role;

-- ── 5. program_deep_copy: follow copies the program + its workouts, never the exercises ──────
-- Same contract as 20260828000019 (source re-checked live+public in the transaction, dedupe on
-- source_*_id, self-assign through assignment_create_with_plan, all-or-nothing). The only change:
-- the copied workout rows point at the SAME shared exercises as the source rows.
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
        (org_id, slug, name, description, est_duration_min, tags, cover, created_by, source_workout_id)
      SELECT p_org_id,
             rtrim(left(m.slug, 31), '-') || '-' || left(replace(gen_random_uuid()::text, '-', ''), 8),
             m.name, m.description, m.est_duration_min, m.tags, NULL, p_athlete_user_id, m.id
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
      (org_id, slug, name, description, category, schedule_mode, length_weeks, is_template,
       visibility, created_by, source_program_id)
    VALUES
      (p_org_id,
       rtrim(left(v_source.slug, 31), '-') || '-' || left(replace(gen_random_uuid()::text, '-', ''), 8),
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
    'copied_workouts', v_w_pairs
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.program_deep_copy(uuid, uuid, uuid, date) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.program_deep_copy(uuid, uuid, uuid, date) TO service_role;
