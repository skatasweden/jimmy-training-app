-- A requirement level under "recreational" (Erik 2026-12-16): 'starter' — "Start" in the app. For people
-- with a little training who want to get going and have fun: older people, or simply happy people
-- starting out. Targets are drafts like the rest (source 'ai', status 'draft').
--
-- Down (reversible):
--   DELETE FROM public.requirement_profile_items WHERE level = 'starter';
--   ALTER TABLE public.requirement_profile_items DROP CONSTRAINT requirement_profile_items_level_check;
--   ALTER TABLE public.requirement_profile_items ADD CONSTRAINT requirement_profile_items_level_check
--     CHECK (level IN ('recreational', 'competitive', 'elite'));

ALTER TABLE public.requirement_profile_items DROP CONSTRAINT requirement_profile_items_level_check;
ALTER TABLE public.requirement_profile_items ADD CONSTRAINT requirement_profile_items_level_check
  CHECK (level IN ('starter', 'recreational', 'competitive', 'elite'));

-- Puckelpist
INSERT INTO public.requirement_profile_items (profile_id, ability_key, level, target_value, weight, source, source_note, sort)
SELECT p.id, i.ability_key, 'starter', i.target_value, i.weight, 'ai', 'Utkast – inte granskat', i.sort
FROM public.requirement_profiles p, (VALUES
  ('vertical_jump_cm',      30::numeric, 5, 9),
  ('standing_long_jump_cm', 170,         4, 19),
  ('knee_to_wall_cm',       8,           4, 29),
  ('deep_squat_score',      1,           3, 39),
  ('single_leg_stance_s',   20,          4, 49),
  ('sit_and_reach_cm',      -5,          2, 59),
  ('vo2max',                35,          3, 69)
) AS i(ability_key, target_value, weight, sort)
WHERE p.kind = 'system' AND p.name = 'Puckelpist' AND p.deleted_at IS NULL;

INSERT INTO public.requirement_profile_items (profile_id, ability_key, exercise_id, per_body_weight, level, target_value, weight, source, source_note, sort)
SELECT p.id, 'one_rm_kg', e.id, true, 'starter', 0.75, 5, 'ai', 'Utkast – inte granskat', 4
FROM public.requirement_profiles p
JOIN LATERAL (SELECT id FROM public.exercises WHERE lower(name) = 'knäböj' AND deleted_at IS NULL LIMIT 1) e ON true
WHERE p.kind = 'system' AND p.name = 'Puckelpist' AND p.deleted_at IS NULL;

-- Klättring
INSERT INTO public.requirement_profile_items (profile_id, ability_key, level, target_value, weight, source, source_note, sort)
SELECT p.id, i.ability_key, 'starter', i.target_value, i.weight, 'ai', 'Utkast – inte granskat', i.sort
FROM public.requirement_profiles p, (VALUES
  ('finger_hang_s',          5::numeric, 5, 9),
  ('pull_ups_reps',          2,          5, 19),
  ('frog_hip_cm',            35,         3, 29),
  ('high_knee_cm',           65,         3, 39),
  ('straight_leg_raise_deg', 70,         2, 49),
  ('overhead_reach_score',   1,          3, 59),
  ('knee_to_wall_cm',        6,          2, 69)
) AS i(ability_key, target_value, weight, sort)
WHERE p.kind = 'system' AND p.name = 'Klättring' AND p.deleted_at IS NULL;
