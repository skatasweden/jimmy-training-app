-- 20261126000023_athlete_ability_history.sql
-- Ability history (Erik, 2026-11-26): every value an ability has had, so progress can be shown over
-- time. athlete_abilities keeps ONE current value per (space, person, metric, exercise) and a write
-- overwrites it; from now on every change is also appended here. It reverses the "no history"
-- non-goal of docs/superpowers/specs/2026-11-23-abilities-zones-mcp-design.md for the ENTERED
-- values — what the logs teach (the estimated 1RM) is still calculated on read, never stored.
--   * Written ONLY by the trigger below, in the same statement as the change → atomic with it, and
--     every write path (the abilities page, /api/v1, MCP — all through server/ability/write.ts) is
--     covered without a second write in server code.
--   * One row per change: a set (value) or a removal (value NULL). A re-save of the same value,
--     source, basis, date and note is not a change and adds nothing.
--   * A row disappearing in a CASCADE (account, space or exercise deleted) is not a removal the
--     person made: by the time the trigger fires the parent row is already gone, so the trigger
--     records a removal only while the account, the space and the exercise still exist. Recording
--     it would insert a row pointing at a parent that is being deleted (FK violation) — and the
--     account delete runs as GoTrue's role, which has no grant here: the JT-F010 trap
--     (20260820000014). Hence SECURITY DEFINER (owner postgres), EXECUTE revoked from everybody.
--   * Append-only: nobody but the trigger writes; every role keeps SELECT only (the local stack's
--     default privileges grant every verb, so they are revoked explicitly). The FKs cascade (the
--     RI actions run as the table owner), so the history goes with the account (GDPR erasure) and
--     is in the GDPR export.
--   * RLS: SELECT own rows; no client writes.

CREATE TABLE public.athlete_ability_history (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  metric       text NOT NULL
               CONSTRAINT athlete_ability_history_metric_check CHECK (metric IN
                 ('one_rm_kg', 'max_hr_bpm', 'ftp_w', 'threshold_pace_s_per_km', 'vo2max', 'body_weight_kg')),
  exercise_id  uuid REFERENCES public.exercises(id) ON DELETE CASCADE,
  value        numeric(8,2) CHECK (value IS NULL OR value > 0),
  source       text CHECK (source IS NULL OR source IN ('entered', 'from_set')),
  basis        jsonb CHECK (basis IS NULL OR jsonb_typeof(basis) = 'object'),
  measured_on  date,
  note         text CHECK (note IS NULL OR char_length(note) <= 280),
  recorded_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT athlete_ability_history_exercise_iff_one_rm CHECK ((metric = 'one_rm_kg') = (exercise_id IS NOT NULL)),
  CONSTRAINT athlete_ability_history_removal_is_empty CHECK (value IS NOT NULL OR (source IS NULL AND basis IS NULL))
);
COMMENT ON TABLE public.athlete_ability_history IS
  'Every value an ability has had: one row per change of athlete_abilities (value NULL = removed). Appended ONLY by the trigger athlete_abilities_record_history; read through server/ability/history.ts. Append-only.';
COMMENT ON COLUMN public.athlete_ability_history.recorded_at IS
  'When the change was made. measured_on is the date the person says the value was measured, when given.';

-- The read: one person's history in their space, per metric/exercise, newest first.
CREATE INDEX athlete_ability_history_read_idx
  ON public.athlete_ability_history (org_id, user_id, metric, exercise_id, recorded_at DESC);
-- FK sides (cascades from auth.users and exercises; the GDPR export reads by user_id).
CREATE INDEX athlete_ability_history_user_id_idx ON public.athlete_ability_history (user_id);
CREATE INDEX athlete_ability_history_exercise_id_idx ON public.athlete_ability_history (exercise_id);

-- ── the trigger: every change of athlete_abilities, in the same statement ───────────────────
CREATE FUNCTION public.athlete_abilities_record_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- a cascade (account / space / exercise deleted) is not a removal the person made: the parent
    -- row is already gone when this fires — record nothing
    IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.user_id)
       OR NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = OLD.org_id)
       OR (OLD.exercise_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.exercises e WHERE e.id = OLD.exercise_id)) THEN
      RETURN OLD;
    END IF;
    INSERT INTO public.athlete_ability_history (org_id, user_id, metric, exercise_id, value)
    VALUES (OLD.org_id, OLD.user_id, OLD.metric, OLD.exercise_id, NULL);
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.value IS NOT DISTINCT FROM OLD.value
     AND NEW.source IS NOT DISTINCT FROM OLD.source
     AND NEW.basis IS NOT DISTINCT FROM OLD.basis
     AND NEW.measured_on IS NOT DISTINCT FROM OLD.measured_on
     AND NEW.note IS NOT DISTINCT FROM OLD.note THEN
    RETURN NEW; -- saved again unchanged: not a change
  END IF;

  INSERT INTO public.athlete_ability_history (org_id, user_id, metric, exercise_id, value, source, basis, measured_on, note)
  VALUES (NEW.org_id, NEW.user_id, NEW.metric, NEW.exercise_id, NEW.value, NEW.source, NEW.basis, NEW.measured_on, NEW.note);
  RETURN NEW;
END;
$$;
COMMENT ON FUNCTION public.athlete_abilities_record_history() IS
  'Appends one athlete_ability_history row per change of athlete_abilities (set / removed); skips unchanged re-saves and cascade deletes.';

-- Fires as a trigger only — nobody calls it (EXECUTE is not checked for trigger functions).
REVOKE EXECUTE ON FUNCTION public.athlete_abilities_record_history() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_athlete_abilities_record_history
  AFTER INSERT OR UPDATE OR DELETE ON public.athlete_abilities
  FOR EACH ROW EXECUTE FUNCTION public.athlete_abilities_record_history();

-- ── backfill: today's values are where every history starts ─────────────────────────────────
INSERT INTO public.athlete_ability_history (org_id, user_id, metric, exercise_id, value, source, basis, measured_on, note, recorded_at)
SELECT org_id, user_id, metric, exercise_id, value, source, basis, measured_on, note, updated_at
FROM public.athlete_abilities;

-- ── RLS: own rows; no client writes ─────────────────────────────────────────────────────────
ALTER TABLE public.athlete_ability_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY athlete_ability_history_select_own ON public.athlete_ability_history
  FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));

-- ── table grants (supabase/MIGRATIONS.md "Explicit table grants") ──────────────────────────
-- Append-only: the trigger inserts as the table owner; every API role reads, nobody writes.
REVOKE ALL    ON public.athlete_ability_history FROM anon, authenticated, service_role;
GRANT  SELECT ON public.athlete_ability_history TO authenticated, service_role;
