-- 20260818000007_workouts.sql
-- Slice 4 (workouts / "pass", docs/ROADMAP.md row 4): a reusable prescription — an ordered list
-- of exercises from the org's library, each with a typed prescription (docs/DOMAIN-MODEL.md §3.2,
-- §6). Data + protection only: shape CHECKs here, every decision (validation of the prescription
-- schema, caps, exercise binding, slug) lives in server/workout/*.
--
-- Design points (spec docs/superpowers/specs/2026-08-18-slice-4-workouts-design.md):
--   * workouts are org-owned + soft-deleted (deleted_at); rows (workout_exercises) are hard rows
--     that cascade with their workout. Row ids are STABLE across saves (upsert by id in the RPC)
--     so later slices (assignment overrides, session snapshots) can reference them.
--   * UNIQUE (workout_id, position) is DEFERRABLE INITIALLY DEFERRED so ONE statement can
--     renumber positions in any order (a drag-reorder is one save).
--   * exercise_id → exercises is NO ACTION, DEFERRABLE INITIALLY DEFERRED: an exercise used by a
--     workout is never hard-deleted (soft delete only, slice 3), but the check runs at COMMIT so an
--     org cascade (organizations → exercises AND → workouts → workout_exercises) succeeds whatever
--     order the cascades fire in.
--   * prescription jsonb: typed schema validated in server/workout/prescription.ts — the DB only
--     refuses non-objects. progression jsonb (session-indexed "Pass 1–8" tables, §6) is present
--     and UNUSED in slice 4, exactly like exercises.code.

CREATE TABLE public.workouts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id            uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  slug              text NOT NULL CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  name              text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  description       text CHECK (description IS NULL OR char_length(description) <= 4000),
  est_duration_min  integer CHECK (est_duration_min IS NULL OR est_duration_min BETWEEN 1 AND 600),
  tags              text[] NOT NULL DEFAULT '{}',
  created_by        uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz,
  UNIQUE (org_id, slug)
);
COMMENT ON TABLE public.workouts IS
  'A workout ("pass"): a reusable, ordered prescription over the org''s exercises. Soft-deleted via deleted_at — always filter deleted_at IS NULL or use active_workouts.';

CREATE TRIGGER trg_workouts_updated_at
  BEFORE UPDATE ON public.workouts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX workouts_org_live_name_idx ON public.workouts (org_id, name) WHERE deleted_at IS NULL;

CREATE TABLE public.workout_exercises (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workout_id     uuid NOT NULL REFERENCES public.workouts(id) ON DELETE CASCADE,
  exercise_id    uuid NOT NULL REFERENCES public.exercises(id) DEFERRABLE INITIALLY DEFERRED,
  position       integer NOT NULL CHECK (position >= 0),
  superset_group text CHECK (superset_group IS NULL OR superset_group ~ '^[A-Z0-9]{1,8}$'),
  prescription   jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(prescription) = 'object'),
  progression    jsonb CHECK (progression IS NULL OR jsonb_typeof(progression) = 'array'),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workout_id, position) DEFERRABLE INITIALLY DEFERRED
);
COMMENT ON TABLE public.workout_exercises IS
  'Ordered template rows of a workout. Written ONLY through the RPC workout_replace_rows (whole-list upsert, ids stable). Rows sharing superset_group alternate (A1/A2).';
COMMENT ON COLUMN public.workout_exercises.prescription IS
  'Typed jsonb validated in server/workout/prescription.ts: { sets: [{reps|reps_range|time_s|distance_m, load:{kind,value?,rm_reps?,text?}, rpe?, rir?, rest_s?}], rest_s?, tempo?, notes? }.';
COMMENT ON COLUMN public.workout_exercises.progression IS
  'Session-indexed progression table (docs/DOMAIN-MODEL.md §6, "Pass 1–8"). NULL and unused in slice 4 — present so the feature is additive.';

CREATE TRIGGER trg_workout_exercises_updated_at
  BEFORE UPDATE ON public.workout_exercises
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- FK-side index: "which workouts use this exercise" (reports, exercise retirement later).
CREATE INDEX workout_exercises_exercise_id_idx ON public.workout_exercises (exercise_id);

-- ── atomic whole-list row replace (orchestration only — validation, caps, exercise binding and
--    id ownership checks live in server/workout/rows.ts). One transaction: rows missing from
--    p_rows are deleted, rows with a known id are updated in place (id stable), rows without an id
--    are inserted with a fresh uuid. The ON CONFLICT … WHERE guard means an id belonging to
--    ANOTHER workout is never touched (second lock; the TS engine already answers 400).
--    Returns false when the workout is not a live row of that org (route → 404).
--    Not SECURITY DEFINER: it runs as the caller (service_role, which holds the grants below).
CREATE OR REPLACE FUNCTION public.workout_replace_rows(p_workout_id uuid, p_org_id uuid, p_rows jsonb)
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

  UPDATE public.workouts SET updated_at = now() WHERE id = p_workout_id;
  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.workout_replace_rows(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.workout_replace_rows(uuid, uuid, jsonb) TO service_role;

-- ── RLS: members read (defense in depth — the Worker uses the service role); no client writes ─
ALTER TABLE public.workouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workout_exercises ENABLE ROW LEVEL SECURITY;

CREATE POLICY workouts_select_member ON public.workouts
  FOR SELECT TO authenticated
  USING (public.is_org_member(org_id));

CREATE POLICY workout_exercises_select_member ON public.workout_exercises
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.workouts w
     WHERE w.id = workout_exercises.workout_id AND public.is_org_member(w.org_id)
  ));

-- ── table grants (supabase/MIGRATIONS.md "Explicit table grants") ──────────────────────────
GRANT SELECT                         ON public.workouts, public.workout_exercises TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workouts, public.workout_exercises TO service_role;
REVOKE TRUNCATE ON public.workouts, public.workout_exercises FROM anon, authenticated;

-- ── active view (security_invoker so the caller's RLS applies) ─────────────────────────────
CREATE VIEW public.active_workouts
WITH (security_invoker = true) AS
  SELECT * FROM public.workouts WHERE deleted_at IS NULL;
GRANT SELECT ON public.active_workouts TO authenticated, service_role;
