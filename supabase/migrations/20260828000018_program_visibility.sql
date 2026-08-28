-- 20260828000018_program_visibility.sql
-- Public programs (spec docs/superpowers/specs/2026-08-28-personal-space-public-programs-design.md §2).
-- Data + protection only:
--   * programs.visibility — 'private' (default) | 'public'; publish/unpublish decided in
--     server/program/update.ts (owner|coach, >= 1 day), read without membership ONLY through
--     the ONE explore engine server/explore/ (fail-closed closure; no RLS change — service role)
--   * source_program_id / source_workout_id / source_exercise_id — provenance set ONLY by the
--     PR 3 deep-copy RPC (attribution + dedupe); never client-writable

-- ── 1. programs.visibility ──────────────────────────────────────────────────────────────────
ALTER TABLE public.programs
  ADD COLUMN visibility text NOT NULL DEFAULT 'private'
  CONSTRAINT programs_visibility_check CHECK (visibility IN ('private', 'public'));
COMMENT ON COLUMN public.programs.visibility IS
  'private = members only (default); public = readable by ANY signed-in user through /api/explore (program + days + workouts + exercises closure). Publish requires >= 1 day (server).';

-- the explore list: public, live, newest first
CREATE INDEX programs_public_live_idx ON public.programs (updated_at DESC)
  WHERE visibility = 'public' AND deleted_at IS NULL;

-- ── 2. provenance columns (deep copy — PR 3 sets them; schema ships now so PR 2 is additive) ─
ALTER TABLE public.programs
  ADD COLUMN source_program_id uuid REFERENCES public.programs(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.programs.source_program_id IS
  'the public program this row was deep-copied from (follow, PR 3) — attribution + cross-follow dedupe; server-owned, never client-writable.';
ALTER TABLE public.workouts
  ADD COLUMN source_workout_id uuid REFERENCES public.workouts(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.workouts.source_workout_id IS
  'the workout this row was deep-copied from (follow, PR 3); server-owned.';
ALTER TABLE public.exercises
  ADD COLUMN source_exercise_id uuid REFERENCES public.exercises(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.exercises.source_exercise_id IS
  'the exercise this row was deep-copied from (follow, PR 3); server-owned.';

-- dedupe lookups ("is there already a live copy of X in this org") + FK-side coverage.
-- UNIQUE on the LIVE rows: at most one live copy per source per org, which makes the PR 3
-- deep-copy dedupe race-safe (a concurrent second copy fails 23505 and retries into reuse).
CREATE UNIQUE INDEX programs_source_program_idx  ON public.programs  (org_id, source_program_id)  WHERE source_program_id  IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX workouts_source_workout_idx  ON public.workouts  (org_id, source_workout_id)  WHERE source_workout_id  IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX exercises_source_exercise_idx ON public.exercises (org_id, source_exercise_id) WHERE source_exercise_id IS NOT NULL AND deleted_at IS NULL;

-- ── 3. active_* views froze their column lists — recreate (also picks up 0016's category miss) ─
CREATE OR REPLACE VIEW public.active_programs
WITH (security_invoker = true) AS
  SELECT * FROM public.programs WHERE deleted_at IS NULL;
CREATE OR REPLACE VIEW public.active_workouts
WITH (security_invoker = true) AS
  SELECT * FROM public.workouts WHERE deleted_at IS NULL;
CREATE OR REPLACE VIEW public.active_exercises
WITH (security_invoker = true) AS
  SELECT * FROM public.exercises WHERE deleted_at IS NULL;
