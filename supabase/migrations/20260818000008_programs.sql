-- 20260818000008_programs.sql
-- Slice 5 (programs + scheduling, docs/ROADMAP.md row 5): a program is an ordered plan of the
-- org's workouts in exactly ONE scheduling mode — `sequence` (Dag 1..N, the athlete progresses at
-- their own pace) or `weekly` (week N × ISO weekday 1..7, anchored to a start date by the
-- assignment in slice 6). docs/DOMAIN-MODEL.md §3.3, §6. Data + protection only: shape CHECKs and
-- protection triggers here; every decision (validation, caps, workout binding, slug, positions)
-- lives in server/program/*.
--
-- Design points (spec docs/superpowers/specs/2026-08-19-slice-5-programs-design.md):
--   * programs are org-owned + soft-deleted (deleted_at); days (program_days) are hard rows that
--     cascade with their program. Day ids are STABLE across saves (upsert by id in the RPC) so
--     slice 6 (assignment cursor / next workout) and slice 7 (workout_sessions.program_day_id)
--     can reference them.
--   * The mode invariant ("a program never mixes modes") is enforced in three layers: a CHECK on
--     the row shape, two protection triggers (row shape must match the program's mode; the mode
--     cannot change while days exist) and the server (which explains WHY with 400/409).
--   * Both UNIQUEs on program_days are DEFERRABLE INITIALLY DEFERRED so ONE statement can
--     renumber a sequence or move days between cells in any order (a drag-reorder is one save).
--   * workout_id → workouts is NO ACTION, DEFERRABLE INITIALLY DEFERRED (slice 4 rationale): a
--     planned workout is never hard-deleted on its own (soft delete only), but the check runs at
--     COMMIT so an org cascade (organizations → workouts AND → programs → program_days) succeeds
--     whatever order the cascades fire in. workout_id NULL = a rest-day marker (label carries it).

CREATE TABLE public.programs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  slug           text NOT NULL CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  name           text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  description    text CHECK (description IS NULL OR char_length(description) <= 4000),
  schedule_mode  text NOT NULL CHECK (schedule_mode IN ('sequence', 'weekly')),
  length_weeks   integer,
  is_template    boolean NOT NULL DEFAULT false,
  created_by     uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  UNIQUE (org_id, slug),
  -- weekly programs have a length in weeks (1–52); sequence programs never do
  CONSTRAINT programs_length_weeks_by_mode CHECK (
    (schedule_mode = 'weekly'   AND length_weeks BETWEEN 1 AND 52) OR
    (schedule_mode = 'sequence' AND length_weeks IS NULL)
  )
);
COMMENT ON TABLE public.programs IS
  'A training program: an ordered plan of the org''s workouts in ONE schedule_mode (sequence | weekly). Soft-deleted via deleted_at — always filter deleted_at IS NULL or use active_programs.';
COMMENT ON COLUMN public.programs.schedule_mode IS
  'sequence = ordered days the athlete progresses through at their own pace; weekly = week_number × ISO weekday (1 = Monday … 7 = Sunday). Locked (trigger) while the program has days.';
COMMENT ON COLUMN public.programs.length_weeks IS
  'weekly only: number of planned weeks (1–52). NULL in sequence mode (CHECK).';

CREATE TRIGGER trg_programs_updated_at
  BEFORE UPDATE ON public.programs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX programs_org_live_name_idx ON public.programs (org_id, name) WHERE deleted_at IS NULL;

CREATE TABLE public.program_days (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id      uuid NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  workout_id      uuid REFERENCES public.workouts(id) DEFERRABLE INITIALLY DEFERRED,
  sequence_index  integer CHECK (sequence_index IS NULL OR sequence_index >= 1),
  week_number     integer CHECK (week_number IS NULL OR week_number >= 1),
  weekday         integer CHECK (weekday IS NULL OR weekday BETWEEN 1 AND 7),
  slot            integer NOT NULL DEFAULT 1 CHECK (slot >= 1),
  label           text CHECK (label IS NULL OR char_length(label) <= 80),
  notes           text CHECK (notes IS NULL OR char_length(notes) <= 1000),
  is_optional     boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  -- exactly one shape per row: sequence (index, no week/weekday) XOR weekly (week + weekday, no index)
  CONSTRAINT program_days_one_shape CHECK (
    (sequence_index IS NOT NULL AND week_number IS NULL     AND weekday IS NULL) OR
    (sequence_index IS NULL     AND week_number IS NOT NULL AND weekday IS NOT NULL)
  ),
  UNIQUE (program_id, sequence_index) DEFERRABLE INITIALLY DEFERRED,
  UNIQUE (program_id, week_number, weekday, slot) DEFERRABLE INITIALLY DEFERRED
);
COMMENT ON TABLE public.program_days IS
  'One planned slot of a program: a workout (workout_id) or a rest-day marker (workout_id NULL + label). Written ONLY through the RPC program_replace_days (whole-list upsert, ids stable). Shape must match programs.schedule_mode (trigger program_days_mode_guard).';
COMMENT ON COLUMN public.program_days.slot IS
  'weekly: 1-based ordinal among the days sharing (week_number, weekday) — two workouts on one day are two slots. Server-owned (array order).';
COMMENT ON COLUMN public.program_days.weekday IS
  'ISO weekday: 1 = Monday … 7 = Sunday.';

CREATE TRIGGER trg_program_days_updated_at
  BEFORE UPDATE ON public.program_days
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- FK-side index: "which programs use this workout" (workout retirement, reports later).
CREATE INDEX program_days_workout_id_idx ON public.program_days (workout_id);

-- ── protection trigger 1: a day's shape must match its program's mode ──────────────────────
--    Pure protection (no decision): the server builds only the right shape; this trigger makes
--    the invariant hold even for a future engine that forgets. Raises check_violation so the
--    service-role caller sees a plain DB error (route → 500 days_failed; never reached by tests
--    that go through the engine).
CREATE OR REPLACE FUNCTION public.program_days_mode_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_mode text;
BEGIN
  SELECT schedule_mode INTO v_mode FROM public.programs WHERE id = NEW.program_id;
  IF v_mode IS NULL THEN
    RAISE EXCEPTION 'program_day_orphan' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF v_mode = 'sequence' AND NEW.sequence_index IS NULL THEN
    RAISE EXCEPTION 'program_day_mode_mismatch' USING ERRCODE = 'check_violation';
  END IF;
  IF v_mode = 'weekly' AND (NEW.week_number IS NULL OR NEW.weekday IS NULL) THEN
    RAISE EXCEPTION 'program_day_mode_mismatch' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_program_days_mode_guard
  BEFORE INSERT OR UPDATE OF program_id, sequence_index, week_number, weekday ON public.program_days
  FOR EACH ROW EXECUTE FUNCTION public.program_days_mode_guard();

-- ── protection trigger 2: schedule_mode is locked while the program has days ──────────────
--    (the server answers 409 mode_locked before this ever fires; slice 6 extends the server rule
--    to "or has assignments").
CREATE OR REPLACE FUNCTION public.programs_mode_lock()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.schedule_mode IS DISTINCT FROM OLD.schedule_mode
     AND EXISTS (SELECT 1 FROM public.program_days d WHERE d.program_id = OLD.id) THEN
    RAISE EXCEPTION 'program_mode_locked' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_programs_mode_lock
  BEFORE UPDATE OF schedule_mode ON public.programs
  FOR EACH ROW EXECUTE FUNCTION public.programs_mode_lock();

-- ── atomic whole-list day replace (orchestration only — validation, caps, workout binding, id
--    ownership and position rules live in server/program/days.ts). One transaction: days missing
--    from p_days are deleted, days with a known id are updated in place (id stable), days without
--    an id are inserted with a fresh uuid. The ON CONFLICT … WHERE guard means an id belonging to
--    ANOTHER program is never touched (second lock; the TS engine already answers 400).
--    Returns false when the program is not a live row of that org (route → 404).
--    Not SECURITY DEFINER: it runs as the caller (service_role, which holds the grants below).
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

  INSERT INTO public.program_days (id, program_id, workout_id, sequence_index, week_number, weekday, slot, label, notes, is_optional)
  SELECT COALESCE((r->>'id')::uuid, gen_random_uuid()),
         p_program_id,
         NULLIF(r->>'workout_id', '')::uuid,
         (r->>'sequence_index')::integer,
         (r->>'week_number')::integer,
         (r->>'weekday')::integer,
         COALESCE((r->>'slot')::integer, 1),
         NULLIF(r->>'label', ''),
         NULLIF(r->>'notes', ''),
         COALESCE((r->>'is_optional')::boolean, false)
    FROM jsonb_array_elements(COALESCE(p_days, '[]'::jsonb)) r
  ON CONFLICT (id) DO UPDATE
     SET workout_id     = EXCLUDED.workout_id,
         sequence_index = EXCLUDED.sequence_index,
         week_number    = EXCLUDED.week_number,
         weekday        = EXCLUDED.weekday,
         slot           = EXCLUDED.slot,
         label          = EXCLUDED.label,
         notes          = EXCLUDED.notes,
         is_optional    = EXCLUDED.is_optional
   WHERE public.program_days.program_id = p_program_id;

  UPDATE public.programs SET updated_at = now() WHERE id = p_program_id;
  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.program_replace_days(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.program_replace_days(uuid, uuid, jsonb) TO service_role;
-- the trigger functions are never called directly
REVOKE EXECUTE ON FUNCTION public.program_days_mode_guard() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.programs_mode_lock() FROM PUBLIC, anon, authenticated;

-- ── RLS: members read (defense in depth — the Worker uses the service role); no client writes ─
ALTER TABLE public.programs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.program_days ENABLE ROW LEVEL SECURITY;

CREATE POLICY programs_select_member ON public.programs
  FOR SELECT TO authenticated
  USING (public.is_org_member(org_id));

CREATE POLICY program_days_select_member ON public.program_days
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.programs p
     WHERE p.id = program_days.program_id AND public.is_org_member(p.org_id)
  ));

-- ── table grants (supabase/MIGRATIONS.md "Explicit table grants") ──────────────────────────
GRANT SELECT                         ON public.programs, public.program_days TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.programs, public.program_days TO service_role;
REVOKE TRUNCATE ON public.programs, public.program_days FROM anon, authenticated;

-- ── active view (security_invoker so the caller's RLS applies) ─────────────────────────────
CREATE VIEW public.active_programs
WITH (security_invoker = true) AS
  SELECT * FROM public.programs WHERE deleted_at IS NULL;
GRANT SELECT ON public.active_programs TO authenticated, service_role;
