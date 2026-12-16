-- The owner's list of 2026-12-16, sections 5-7:
--   * ability_questions   — the answer to a question after a session (logged far over / under the
--                           plan). The question itself is calculated on read; a row exists only
--                           once the person has answered, so a set is never asked about twice.
--   * user_profiles.sharing — who sees what: body weight, abilities, statistics and session
--                           details, each 'private' | 'followers' | 'public'.
--   * requirement profiles — what a sport or a goal asks of the body, and the person's gap to it.
--
-- Down (run by hand):
--   DROP TABLE public.requirement_profile_items; DROP TABLE public.requirement_profiles;
--   DELETE FROM public.ability_catalog WHERE key IN ('frog_hip_cm','high_knee_cm','straight_leg_raise_deg',
--     'overhead_reach_score','finger_hang_s','pull_ups_reps');
--   ALTER TABLE public.user_profiles DROP COLUMN sharing;
--   DROP TABLE public.ability_questions;

-- ── answers to the questions after a session ────────────────────────────────────────────────
CREATE TABLE public.ability_questions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  session_id   uuid NOT NULL REFERENCES public.workout_sessions(id) ON DELETE CASCADE,
  exercise_id  uuid NOT NULL REFERENCES public.exercises(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('over', 'under', 'first_max')),
  answer       text NOT NULL CHECK (answer IN ('update', 'keep', 'correct', 'heavy_day', 'lower', 'pain', 'lighter_start')),
  value        numeric(8,2) CHECK (value IS NULL OR value > 0),
  answered_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, exercise_id)
);
COMMENT ON TABLE public.ability_questions IS 'The answer to the one question per exercise and session (logged far over or under the plan). Never asked again once answered.';
CREATE INDEX ability_questions_user_idx ON public.ability_questions (user_id, answered_at DESC);
CREATE INDEX ability_questions_org_id_idx ON public.ability_questions (org_id);
CREATE INDEX ability_questions_exercise_id_idx ON public.ability_questions (exercise_id);
ALTER TABLE public.ability_questions ENABLE ROW LEVEL SECURITY;
CREATE POLICY ability_questions_select_own ON public.ability_questions FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));

-- ── who sees what ────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.user_profiles ADD COLUMN sharing jsonb NOT NULL
  DEFAULT '{"body_weight": "private", "abilities": "followers", "stats": "followers", "sessions": "private"}'
  CHECK (jsonb_typeof(sharing) = 'object');
COMMENT ON COLUMN public.user_profiles.sharing IS
  'Who sees each part of the profile: body_weight, abilities, stats, sessions (the sets of each session) → private | followers | public. Body weight and session details start private.';

-- ── tests a requirement profile may ask for (climbing) ───────────────────────────────────────
INSERT INTO public.ability_catalog (key, category, kind, storage, unit, better, sided, per_exercise, is_standard, min_value, max_value, decimals, retest_weeks, sort, texts) VALUES
('frog_hip_cm', 'mobility', 'guide', 'test', 'cm', 'lower', false, false, false, 0, 80, 0, 10, 250, '{
  "sv": {"name": "Höftöppning (grodställning)", "instructions": "Ligg på mage med knäna isär och fotsulorna mot varandra, som en groda. Pressa höfterna mot golvet. Mät avståndet från golvet till blygdbenet."},
  "en": {"name": "Hip opening (frog)", "instructions": "Lie face down with your knees apart and the soles of your feet together, like a frog. Press your hips to the floor. Measure the distance from the floor to the pubic bone."},
  "fi": {"name": "Lonkan avautuvuus (sammakko)", "instructions": "Makaa vatsallaan polvet erillään ja jalkapohjat vastakkain kuin sammakko. Paina lantiota lattiaa kohti. Mittaa etäisyys lattiasta häpyluuhun."}}'),
('high_knee_cm', 'mobility', 'guide', 'test', 'cm', 'higher', true, false, false, 0, 150, 0, 10, 260, '{
  "sv": {"name": "Högt knälyft", "instructions": "Stå bredvid en vägg och lyft ena foten så högt du kan längs väggen utan hjälp av händerna, med raka höfter. Mät höjden på foten från golvet. Gör båda sidor."},
  "en": {"name": "High knee lift", "instructions": "Stand next to a wall and lift one foot as high as you can along the wall without using your hands, hips square. Measure the height of the foot from the floor. Do both sides."},
  "fi": {"name": "Korkea polvennosto", "instructions": "Seiso seinän vieressä ja nosta toista jalkaa seinää pitkin niin korkealle kuin pystyt ilman käsiä, lantio suorassa. Mittaa jalan korkeus lattiasta. Tee molemmat puolet."}}'),
('straight_leg_raise_deg', 'mobility', 'guide', 'test', '°', 'higher', true, false, false, 0, 150, 0, 10, 270, '{
  "sv": {"name": "Baksida lår", "instructions": "Ligg på rygg med raka ben. Lyft ena benet rakt upp utan att böja knät och utan att det andra benet lyfter. Mät vinkeln mot golvet (en mobilapp eller en vinkelmätare). Gör båda sidor."},
  "en": {"name": "Back of the thigh", "instructions": "Lie on your back with straight legs. Raise one leg straight up without bending the knee and without the other leg lifting. Measure the angle to the floor (a phone app or a protractor). Do both sides."},
  "fi": {"name": "Takareisi", "instructions": "Makaa selällään jalat suorina. Nosta toista jalkaa suoraan ylös polvea koukistamatta ja toisen jalan nousematta. Mittaa kulma lattiaan (puhelinsovellus tai kulmamittari). Tee molemmat puolet."}}'),
('overhead_reach_score', 'mobility', 'guide', 'test', 'poäng', 'higher', false, false, false, 0, 3, 0, 10, 280, '{
  "sv": {"name": "Armarna över huvudet", "instructions": "Stå med ryggen mot en vägg, hälar, rumpa och baksida huvud mot väggen. Lyft raka armar över huvudet. 3 = tummarna når väggen utan att ländryggen släpper. 2 = nästan. 1 = långt ifrån. 0 = det gör ont."},
  "en": {"name": "Arms overhead", "instructions": "Stand with your back to a wall, heels, bottom and the back of your head against it. Raise straight arms overhead. 3 = the thumbs reach the wall without the lower back arching. 2 = almost. 1 = far from it. 0 = it hurts."},
  "fi": {"name": "Kädet pään yli", "instructions": "Seiso selkä seinää vasten, kantapäät, takapuoli ja takaraivo seinässä. Nosta suorat kädet pään yli. 3 = peukalot koskettavat seinää alaselän irtoamatta. 2 = melkein. 1 = kaukana. 0 = sattuu."}}'),
('finger_hang_s', 'strength', 'guide', 'test', 's', 'higher', false, false, false, 0, 120, 0, 10, 290, '{
  "sv": {"name": "Fingerstyrka (häng på list)", "instructions": "Häng i raka armar på en 20 mm list med öppet grepp. Ta tid tills du släpper. Värm upp fingrarna först."},
  "en": {"name": "Finger strength (edge hang)", "instructions": "Hang with straight arms from a 20 mm edge in an open grip. Time it until you let go. Warm up your fingers first."},
  "fi": {"name": "Sormivoima (roikunta listalla)", "instructions": "Roiku suorin käsin 20 mm listalla avoimella otteella. Ota aika siihen, kun irrotat. Lämmittele sormet ensin."}}'),
('pull_ups_reps', 'strength', 'guide', 'test', 'st', 'higher', false, false, false, 0, 60, 0, 10, 300, '{
  "sv": {"name": "Dragstyrka (pull-ups)", "instructions": "Häng i raka armar med handflatorna framåt. Dra dig upp tills hakan är över stången och sänk dig hela vägen ner. Räkna hur många du klarar i rad."},
  "en": {"name": "Pulling strength (pull-ups)", "instructions": "Hang with straight arms, palms facing forward. Pull up until your chin is over the bar and lower all the way down. Count how many you can do in a row."},
  "fi": {"name": "Vetovoima (leuanveto)", "instructions": "Roiku suorin käsin kämmenet eteenpäin. Vedä itsesi ylös, kunnes leuka on tangon yläpuolella, ja laske kokonaan alas. Laske, montako teet putkeen."}}');

-- ── requirement profiles ─────────────────────────────────────────────────────────────────────
CREATE TABLE public.requirement_profiles (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- system = reviewed and approved by a person (status); user = anybody's own
  kind           text NOT NULL CHECK (kind IN ('system', 'user')),
  org_id         uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  owner_user_id  uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  name           text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  description    text CHECK (description IS NULL OR char_length(description) <= 2000),
  translations   jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(translations) = 'object'),
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved')),
  visibility     text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'followers', 'public')),
  copied_from    uuid REFERENCES public.requirement_profiles(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  CHECK ((kind = 'system') = (owner_user_id IS NULL)),
  CHECK ((kind = 'system') = (org_id IS NULL))
);
COMMENT ON TABLE public.requirement_profiles IS 'What a sport or a goal asks of the body. System profiles are reviewed by a person; user profiles are private from the start and show who made them.';
CREATE INDEX requirement_profiles_owner_idx ON public.requirement_profiles (owner_user_id) WHERE deleted_at IS NULL;
CREATE INDEX requirement_profiles_org_id_idx ON public.requirement_profiles (org_id);
CREATE INDEX requirement_profiles_copied_from_idx ON public.requirement_profiles (copied_from);
CREATE TRIGGER trg_requirement_profiles_updated_at BEFORE UPDATE ON public.requirement_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
ALTER TABLE public.requirement_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY requirement_profiles_select ON public.requirement_profiles FOR SELECT TO authenticated
  USING (kind = 'system' OR owner_user_id = (select auth.uid()));

CREATE TABLE public.requirement_profile_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id       uuid NOT NULL REFERENCES public.requirement_profiles(id) ON DELETE CASCADE,
  ability_key      text NOT NULL REFERENCES public.ability_catalog(key) ON DELETE CASCADE,
  -- one_rm_kg only: which lift
  exercise_id      uuid REFERENCES public.exercises(id) ON DELETE CASCADE,
  -- the target is a multiple of the person's body weight (e.g. 1.5 × body weight in the squat)
  per_body_weight  boolean NOT NULL DEFAULT false,
  level            text NOT NULL DEFAULT 'recreational' CHECK (level IN ('recreational', 'competitive', 'elite')),
  target_value     numeric(10,2),
  weight           smallint NOT NULL DEFAULT 3 CHECK (weight BETWEEN 1 AND 5),
  source           text NOT NULL DEFAULT 'ai' CHECK (source IN ('research', 'coach', 'ai')),
  source_note      text CHECK (source_note IS NULL OR char_length(source_note) <= 500),
  sex              text NOT NULL DEFAULT 'any' CHECK (sex IN ('any', 'female', 'male')),
  age_min          smallint CHECK (age_min IS NULL OR age_min BETWEEN 5 AND 100),
  age_max          smallint CHECK (age_max IS NULL OR age_max BETWEEN 5 AND 100),
  -- a target is a draft until it has a source and somebody approved it
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved')),
  sort             smallint NOT NULL DEFAULT 100,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((ability_key = 'one_rm_kg') = (exercise_id IS NOT NULL)),
  CHECK (NOT per_body_weight OR ability_key = 'one_rm_kg')
);
COMMENT ON TABLE public.requirement_profile_items IS 'One requirement: ability, target per level, weight and source. Draft until a source and an approval exist.';
CREATE INDEX requirement_profile_items_profile_idx ON public.requirement_profile_items (profile_id, sort);
CREATE INDEX requirement_profile_items_ability_key_idx ON public.requirement_profile_items (ability_key);
CREATE INDEX requirement_profile_items_exercise_id_idx ON public.requirement_profile_items (exercise_id);
ALTER TABLE public.requirement_profile_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY requirement_profile_items_select ON public.requirement_profile_items FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.requirement_profiles p WHERE p.id = profile_id AND (p.kind = 'system' OR p.owner_user_id = (select auth.uid()))));

-- Two system profiles. Every target is a DRAFT (source 'ai', status 'draft'): the owner asked that
-- no target is presented as a fact before a source and a human approval exist.
WITH moguls AS (
  INSERT INTO public.requirement_profiles (kind, name, description, translations, status)
  VALUES ('system', 'Puckelpist',
    'Vad puckelpist kräver av kroppen: benstyrka, spänst, rörlighet i fotled och höft, balans och en grund i kondition.',
    '{"en": {"name": "Moguls", "description": "What mogul skiing asks of the body: leg strength, spring, ankle and hip mobility, balance and a base of endurance."},
      "fi": {"name": "Kumparelasku", "description": "Mitä kumparelasku vaatii keholta: jalkavoimaa, ponnistusvoimaa, nilkan ja lonkan liikkuvuutta, tasapainoa ja peruskuntoa."}}',
    'draft')
  RETURNING id
)
INSERT INTO public.requirement_profile_items (profile_id, ability_key, exercise_id, per_body_weight, level, target_value, weight, source, source_note, sort)
SELECT moguls.id, i.ability_key, i.exercise_id, i.per_body_weight, i.level, i.target_value, i.weight, 'ai', 'Utkast – inte granskat', i.sort
FROM moguls, (VALUES
  ('vertical_jump_cm',      NULL::uuid, false, 'recreational', 40::numeric, 5, 10),
  ('vertical_jump_cm',      NULL::uuid, false, 'competitive',  55,          5, 11),
  ('standing_long_jump_cm', NULL::uuid, false, 'recreational', 210,         4, 20),
  ('standing_long_jump_cm', NULL::uuid, false, 'competitive',  250,         4, 21),
  ('knee_to_wall_cm',       NULL::uuid, false, 'recreational', 10,          4, 30),
  ('knee_to_wall_cm',       NULL::uuid, false, 'competitive',  12,          4, 31),
  ('deep_squat_score',      NULL::uuid, false, 'recreational', 2,           3, 40),
  ('deep_squat_score',      NULL::uuid, false, 'competitive',  3,           3, 41),
  ('single_leg_stance_s',   NULL::uuid, false, 'recreational', 30,          4, 50),
  ('single_leg_stance_s',   NULL::uuid, false, 'competitive',  45,          4, 51),
  ('sit_and_reach_cm',      NULL::uuid, false, 'recreational', 0,           2, 60),
  ('sit_and_reach_cm',      NULL::uuid, false, 'competitive',  8,           2, 61),
  ('vo2max',                NULL::uuid, false, 'recreational', 45,          3, 70),
  ('vo2max',                NULL::uuid, false, 'competitive',  55,          3, 71)
) AS i(ability_key, exercise_id, per_body_weight, level, target_value, weight, sort);

-- The squat as 1.5 / 2 × body weight, when the shared list has it.
INSERT INTO public.requirement_profile_items (profile_id, ability_key, exercise_id, per_body_weight, level, target_value, weight, source, source_note, sort)
SELECT p.id, 'one_rm_kg', e.id, true, l.level, l.target, 5, 'ai', 'Utkast – inte granskat', l.sort
FROM public.requirement_profiles p
JOIN LATERAL (SELECT id FROM public.exercises WHERE lower(name) = 'knäböj' AND deleted_at IS NULL LIMIT 1) e ON true
CROSS JOIN (VALUES ('recreational', 1.25::numeric, 5), ('competitive', 1.75, 6)) AS l(level, target, sort)
WHERE p.kind = 'system' AND p.name = 'Puckelpist';

WITH climbing AS (
  INSERT INTO public.requirement_profiles (kind, name, description, translations, status)
  VALUES ('system', 'Klättring',
    'Vad klättring kräver av kroppen: fingerstyrka, dragstyrka och rörlighet i höft, baksida lår, axlar och fotled.',
    '{"en": {"name": "Climbing", "description": "What climbing asks of the body: finger strength, pulling strength and mobility in the hips, hamstrings, shoulders and ankles."},
      "fi": {"name": "Kiipeily", "description": "Mitä kiipeily vaatii keholta: sormivoimaa, vetovoimaa sekä lonkan, takareisien, hartioiden ja nilkkojen liikkuvuutta."}}',
    'draft')
  RETURNING id
)
INSERT INTO public.requirement_profile_items (profile_id, ability_key, level, target_value, weight, source, source_note, sort)
SELECT climbing.id, i.ability_key, i.level, i.target_value, i.weight, 'ai', 'Utkast – inte granskat', i.sort
FROM climbing, (VALUES
  ('finger_hang_s',          'recreational', 10::numeric, 5, 10),
  ('finger_hang_s',          'competitive',  25,          5, 11),
  ('pull_ups_reps',          'recreational', 6,           5, 20),
  ('pull_ups_reps',          'competitive',  15,          5, 21),
  ('frog_hip_cm',            'recreational', 25,          3, 30),
  ('frog_hip_cm',            'competitive',  12,          3, 31),
  ('high_knee_cm',           'recreational', 80,          3, 40),
  ('high_knee_cm',           'competitive',  100,         3, 41),
  ('straight_leg_raise_deg', 'recreational', 80,          2, 50),
  ('straight_leg_raise_deg', 'competitive',  95,          2, 51),
  ('overhead_reach_score',   'recreational', 2,           3, 60),
  ('overhead_reach_score',   'competitive',  3,           3, 61),
  ('knee_to_wall_cm',        'recreational', 8,           2, 70),
  ('knee_to_wall_cm',        'competitive',  10,          2, 71)
) AS i(ability_key, level, target_value, weight, sort);

-- ── table grants (supabase/MIGRATIONS.md "Explicit table grants") ──────────────────────────
-- The server (service_role) reads and writes all three; signed-in users read through their policies.
REVOKE ALL ON public.ability_questions, public.requirement_profiles, public.requirement_profile_items FROM anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ability_questions, public.requirement_profiles, public.requirement_profile_items TO service_role;
GRANT SELECT ON public.ability_questions, public.requirement_profiles, public.requirement_profile_items TO authenticated;
