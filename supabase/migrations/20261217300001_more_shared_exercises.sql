-- More exercises on the ONE shared list (owner's requirements 2026-12-16, §8): the CrossFit
-- staples, a barbell bench press and running / rowing / cycling as exercises of their own (until
-- now only "Valfri kondition (…)" covered conditioning).
--
-- Data only, idempotent: a row is inserted only when no live shared exercise already has that name
-- (case-insensitive, trimmed — the same expression as exercises_shared_name_idx), so running it on
-- a database that already has e.g. "Burpees" or "Bänkpress" changes nothing for that name. A slug
-- that is taken by another exercise gets a short suffix, as createExercise() does.
--
-- Swedish is the original (`name`); English and Finnish are in `translations`. created_by is NULL:
-- nobody's own exercise, so no account can rename or delete it (canEditExercise()).
--
-- Every row has a FIXED id, so the Down block can remove exactly the rows this migration created.
--
-- Down (run by hand): removes only this migration's rows, and only those nothing refers to.
--   DELETE FROM public.exercises e
--    WHERE e.id IN ('7a3c1e00-1217-4000-8000-000000000001', '7a3c1e00-1217-4000-8000-000000000002',
--                   '7a3c1e00-1217-4000-8000-000000000003', '7a3c1e00-1217-4000-8000-000000000004',
--                   '7a3c1e00-1217-4000-8000-000000000005', '7a3c1e00-1217-4000-8000-000000000006',
--                   '7a3c1e00-1217-4000-8000-000000000007', '7a3c1e00-1217-4000-8000-000000000008',
--                   '7a3c1e00-1217-4000-8000-000000000009', '7a3c1e00-1217-4000-8000-000000000010')
--      AND NOT EXISTS (SELECT 1 FROM public.workout_exercises w WHERE w.exercise_id = e.id)
--      AND NOT EXISTS (SELECT 1 FROM public.set_logs s WHERE s.exercise_id = e.id)
--      AND NOT EXISTS (SELECT 1 FROM public.athlete_abilities a WHERE a.exercise_id = e.id)
--      AND NOT EXISTS (SELECT 1 FROM public.athlete_ability_history h WHERE h.exercise_id = e.id)
--      AND NOT EXISTS (SELECT 1 FROM public.post_media p WHERE p.exercise_id = e.id)
--      AND NOT EXISTS (SELECT 1 FROM public.exercises x WHERE x.source_exercise_id = e.id);

WITH new_exercises (id, name, slug, movement_pattern, load_type, equipment, en, fi) AS (
  VALUES
    ('7a3c1e00-1217-4000-8000-000000000001'::uuid, 'Burpees',      'burpees',      'other',      'reps_only',  ARRAY['bodyweight']::text[],    'Burpees',        'Burpeet'),
    ('7a3c1e00-1217-4000-8000-000000000002'::uuid, 'Thrusters',    'thrusters',    'squat',      'weight',     ARRAY['barbell']::text[],       'Thrusters',      'Thrusterit'),
    ('7a3c1e00-1217-4000-8000-000000000003'::uuid, 'Wall balls',   'wall-balls',   'squat',      'weight',     ARRAY['medicine_ball']::text[], 'Wall balls',     'Wall ball -heitot'),
    ('7a3c1e00-1217-4000-8000-000000000004'::uuid, 'Double unders','double-unders','locomotion', 'reps_only',  ARRAY['other']::text[],         'Double unders',  'Tuplahypyt narulla'),
    ('7a3c1e00-1217-4000-8000-000000000005'::uuid, 'Toes-to-bar',  'toes-to-bar',  'core',       'reps_only',  ARRAY['bodyweight']::text[],    'Toes-to-bar',    'Varpaat tankoon'),
    ('7a3c1e00-1217-4000-8000-000000000006'::uuid, 'Pull-ups',     'pull-ups',     'pull_v',     'bodyweight', ARRAY['bodyweight']::text[],    'Pull-ups',       'Leuanveto myötäotteella'),
    ('7a3c1e00-1217-4000-8000-000000000007'::uuid, 'Bänkpress',    'bankpress',    'push_h',     'weight',     ARRAY['barbell']::text[],       'Bench press',    'Penkkipunnerrus'),
    ('7a3c1e00-1217-4000-8000-000000000008'::uuid, 'Löpning',      'lopning',      'locomotion', 'time',       ARRAY[]::text[],                'Running',        'Juoksu'),
    ('7a3c1e00-1217-4000-8000-000000000009'::uuid, 'Roddmaskin',   'roddmaskin',   'locomotion', 'time',       ARRAY['rower']::text[],         'Rowing machine', 'Soutulaite'),
    ('7a3c1e00-1217-4000-8000-000000000010'::uuid, 'Cykel',        'cykel',        'locomotion', 'time',       ARRAY['bike']::text[],          'Cycling',        'Pyöräily')
)
INSERT INTO public.exercises (id, org_id, is_global, name, slug, movement_pattern, load_type, equipment, translations, created_by)
SELECT n.id, NULL, true, n.name,
       CASE WHEN EXISTS (SELECT 1 FROM public.exercises s WHERE s.slug = n.slug AND s.org_id IS NULL AND s.deleted_at IS NULL)
            THEN n.slug || '-' || substr(md5(n.id::text), 1, 6) ELSE n.slug END,
       n.movement_pattern, n.load_type, n.equipment,
       jsonb_build_object('en', jsonb_build_object('name', n.en), 'fi', jsonb_build_object('name', n.fi)),
       NULL
  FROM new_exercises n
 WHERE NOT EXISTS (
         SELECT 1 FROM public.exercises e
          WHERE e.org_id IS NULL AND e.deleted_at IS NULL AND lower(btrim(e.name)) = lower(btrim(n.name)))
   AND NOT EXISTS (SELECT 1 FROM public.exercises e WHERE e.id = n.id);
