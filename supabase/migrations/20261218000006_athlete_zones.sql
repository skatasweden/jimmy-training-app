-- Own zones (Erik 2026-12-17: "Mina zoner" should be editable by hand). The zone table is worked
-- out from max heart rate, FTP and threshold pace (server/ability/zones.ts); a person may replace
-- any range of it with their own — e.g. zone 2 = 135–148 bpm from a lab test. One row per
-- (space, person, zone, measure); a missing row = the worked-out range. The coach script uses the
-- own range wherever it would use the worked-out one, and a session freezes it with the abilities.
CREATE TABLE public.athlete_zones (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  zone        smallint NOT NULL CHECK (zone BETWEEN 1 AND 5),
  measure     text NOT NULL CHECK (measure IN ('bpm', 'watts', 'pace_s_per_km')),
  min_value   numeric NOT NULL CHECK (min_value > 0),
  max_value   numeric NOT NULL CHECK (max_value > 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT athlete_zones_range_order CHECK (min_value <= max_value)
);

COMMENT ON TABLE public.athlete_zones IS
  'Own zone ranges: one row per (org, user, zone 1–5, measure bpm|watts|pace_s_per_km) that replaces the range worked out from the abilities. Written ONLY through server/ability/zones-own.ts; read through server/ability/read.ts. pace_s_per_km: min = the fast end (the smaller number). Hard delete — a setting, not a record.';

CREATE TRIGGER trg_athlete_zones_updated_at
  BEFORE UPDATE ON public.athlete_zones
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- one range per zone and measure; also the "mine in this space" read index
CREATE UNIQUE INDEX athlete_zones_one_range_idx ON public.athlete_zones (org_id, user_id, zone, measure);
-- FK side (cascade from auth.users; the GDPR export reads by user_id)
CREATE INDEX athlete_zones_user_id_idx ON public.athlete_zones (user_id);

ALTER TABLE public.athlete_zones ENABLE ROW LEVEL SECURITY;

CREATE POLICY athlete_zones_select_own ON public.athlete_zones
  FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));

GRANT SELECT                         ON public.athlete_zones TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.athlete_zones TO service_role;
REVOKE TRUNCATE ON public.athlete_zones FROM anon, authenticated;
