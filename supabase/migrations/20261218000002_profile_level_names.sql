-- A profile may name its own levels (Erik 2026-12-16): climbing speaks in grades, not in
-- "Motion / Tävling / Elit". { "<level>": "<name>" } — e.g. { "starter": "V0–V2" }. Empty = the
-- app's own words for the levels. A grade is the same in every language, so one string per level.
--
-- Down (reversible):
--   ALTER TABLE public.requirement_profiles DROP COLUMN level_names;

ALTER TABLE public.requirement_profiles
  ADD COLUMN level_names jsonb NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(level_names) = 'object');
COMMENT ON COLUMN public.requirement_profiles.level_names IS 'Optional names of the levels, { "<level>": "<name>" } (a climbing grade band). Empty = the app''s own level words.';
