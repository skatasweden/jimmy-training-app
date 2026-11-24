-- 20261123000021_athlete_abilities.sql
-- Abilities (spec docs/superpowers/specs/2026-11-23-abilities-zones-mcp-design.md §4.1): what an
-- account can do — its 1RM per exercise, max heart rate, FTP, threshold pace, VO2max, body weight.
-- A workout says the relative thing ("80 % of 1RM", "zone 4"); this table holds the personal thing,
-- and the server turns one into the other in the coach script (server/coach/, server/ability/).
-- Data + protection only: the closed metric list mirrors server/ability/metrics.ts, the ranges per
-- metric, the 1RM formulas and "entered ?? estimated from the logs" all live in server/ability/*.
--   * ONE current value per (space, person, metric, exercise). No history: the logs are the history.
--   * exercise_id is set exactly when the metric is one_rm_kg (CHECK).
--   * Hard delete (a setting, not a record): no deleted_at.
--   * RLS: SELECT own row; no client writes — the server writes with the service role.

CREATE TABLE public.athlete_abilities (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  metric       text NOT NULL
               CONSTRAINT athlete_abilities_metric_check CHECK (metric IN
                 ('one_rm_kg', 'max_hr_bpm', 'ftp_w', 'threshold_pace_s_per_km', 'vo2max', 'body_weight_kg')),
  exercise_id  uuid REFERENCES public.exercises(id) ON DELETE CASCADE,
  value        numeric(8,2) NOT NULL CHECK (value > 0),
  source       text NOT NULL DEFAULT 'entered' CHECK (source IN ('entered', 'from_set')),
  basis        jsonb CHECK (basis IS NULL OR jsonb_typeof(basis) = 'object'),
  measured_on  date,
  note         text CHECK (note IS NULL OR char_length(note) <= 280),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT athlete_abilities_exercise_iff_one_rm CHECK ((metric = 'one_rm_kg') = (exercise_id IS NOT NULL))
);
COMMENT ON TABLE public.athlete_abilities IS
  'What an account can do: one current value per (org, user, metric, exercise). metric one_rm_kg is per exercise (exercise_id set); the others are per person (exercise_id NULL). Written ONLY through server/ability/write.ts; read through server/ability/read.ts, which adds the values estimated from set_logs (never stored). Hard delete — a setting, not a record.';
COMMENT ON COLUMN public.athlete_abilities.source IS
  'How the value was given: entered (the number itself) or from_set (the server computed a 1RM from a heavy set — see basis).';
COMMENT ON COLUMN public.athlete_abilities.basis IS
  'from_set only: { weight_kg, reps, formula } — the set the 1RM was computed from (server/ability/formulas.ts).';

CREATE TRIGGER trg_athlete_abilities_updated_at
  BEFORE UPDATE ON public.athlete_abilities
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- One value per (space, person, metric, exercise); a NULL exercise counts as one value, so the
-- per-person metrics are unique too. Also the "mine in this space" read index (org_id, user_id …).
CREATE UNIQUE INDEX athlete_abilities_one_value_idx
  ON public.athlete_abilities (org_id, user_id, metric, exercise_id) NULLS NOT DISTINCT;

-- FK sides (cascades from auth.users and exercises; the GDPR export reads by user_id).
CREATE INDEX athlete_abilities_user_id_idx ON public.athlete_abilities (user_id);
CREATE INDEX athlete_abilities_exercise_id_idx ON public.athlete_abilities (exercise_id);

-- ── RLS: own rows; no client writes ─────────────────────────────────────────────────────────
ALTER TABLE public.athlete_abilities ENABLE ROW LEVEL SECURITY;

CREATE POLICY athlete_abilities_select_own ON public.athlete_abilities
  FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));

-- ── table grants (supabase/MIGRATIONS.md "Explicit table grants") ──────────────────────────
GRANT SELECT                         ON public.athlete_abilities TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.athlete_abilities TO service_role;
REVOKE TRUNCATE ON public.athlete_abilities FROM anon, authenticated;
