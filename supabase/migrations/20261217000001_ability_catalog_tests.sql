-- The owner's list of 2026-12-16, sections 2-4: test mode on a logged session, the ability
-- catalog (every ability described once: category, unit, better direction, sides, what it is
-- for, how to test it, when to test again) and test results (a test is its own thing, done the
-- same way every time, kept with date, side and history).
--
-- The catalog DESCRIBES every ability. Where the value lives does not move: the intensity
-- abilities (1RM per lift, max HR, FTP, threshold pace) and VO2max / body weight stay in
-- athlete_abilities (one current value + the history trigger); the tests that guide what to
-- train (jumps, mobility, balance) are rows in ability_test_results.
--
-- Down (run by hand):
--   DROP TABLE public.ability_test_results;
--   DROP TABLE public.ability_catalog;
--   ALTER TABLE public.workout_sessions DROP COLUMN is_test;

-- ── test mode ────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.workout_sessions ADD COLUMN is_test boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.workout_sessions.is_test IS
  'A session marked as a test run (trying the app): kept and shown in the history, but never counted in statistics, abilities or the feed.';

-- ── the catalog ──────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.ability_catalog (
  key           text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{1,60}$'),
  category      text NOT NULL CHECK (category IN ('strength', 'endurance', 'explosiveness', 'mobility', 'balance', 'coordination', 'body')),
  -- intensity = sets the intensity of a workout (kilos, beats, watts, pace);
  -- guide     = tells what to train (explosiveness, mobility, balance);
  -- body      = kept and shown (body weight)
  kind          text NOT NULL CHECK (kind IN ('intensity', 'guide', 'body')),
  -- ability = the value lives in athlete_abilities (metric = key); test = in ability_test_results
  storage       text NOT NULL CHECK (storage IN ('ability', 'test')),
  unit          text NOT NULL CHECK (char_length(unit) BETWEEN 1 AND 20),
  better        text NOT NULL CHECK (better IN ('higher', 'lower')),
  sided         boolean NOT NULL DEFAULT false,
  per_exercise  boolean NOT NULL DEFAULT false,
  is_standard   boolean NOT NULL DEFAULT false,
  min_value     numeric(10,2) NOT NULL,
  max_value     numeric(10,2) NOT NULL,
  decimals      smallint NOT NULL DEFAULT 0 CHECK (decimals BETWEEN 0 AND 2),
  retest_weeks  smallint CHECK (retest_weeks IS NULL OR retest_weeks BETWEEN 1 AND 104),
  video_url     text CHECK (video_url IS NULL OR char_length(video_url) <= 500),
  -- { "<language>": { "name", "instructions" } } — Swedish is the original
  texts         jsonb NOT NULL CHECK (jsonb_typeof(texts) = 'object' AND texts ? 'sv'),
  sort          smallint NOT NULL DEFAULT 100,
  -- null = a system ability; set = a test an account added (to one of its requirement profiles)
  created_by    uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  CHECK (min_value < max_value),
  CHECK (storage = 'test' OR created_by IS NULL)
);
COMMENT ON TABLE public.ability_catalog IS 'Every ability described once (category, unit, better direction, sides, test instructions, retest interval). System rows have created_by NULL.';
CREATE INDEX ability_catalog_created_by_idx ON public.ability_catalog (created_by) WHERE created_by IS NOT NULL;
ALTER TABLE public.ability_catalog ENABLE ROW LEVEL SECURITY;
CREATE POLICY ability_catalog_select ON public.ability_catalog FOR SELECT TO authenticated
  USING (created_by IS NULL OR created_by = (select auth.uid()));

INSERT INTO public.ability_catalog (key, category, kind, storage, unit, better, sided, per_exercise, is_standard, min_value, max_value, decimals, retest_weeks, sort, texts) VALUES
('one_rm_kg', 'strength', 'intensity', 'ability', 'kg', 'higher', false, true, false, 1, 1000, 2, 10, 10, '{
  "sv": {"name": "Max i lyft", "instructions": "Det tyngsta du klarar en gång i en övning. Testa med en kontrollerad uppvärmning och 3–5 försök, eller ange ett tungt set (till exempel 5 repetitioner) så räknar appen fram maxet."},
  "en": {"name": "Max per lift", "instructions": "The heaviest weight you can lift once in an exercise. Test with a controlled warm-up and 3–5 attempts, or enter a heavy set (for example 5 reps) and the app works out the max."},
  "fi": {"name": "Maksimi liikkeessä", "instructions": "Raskain paino, jonka jaksat nostaa kerran. Testaa hallitun lämmittelyn jälkeen 3–5 yrityksellä, tai syötä raskas sarja (esim. 5 toistoa), niin sovellus laskee maksimin."}}'),
('max_hr_bpm', 'endurance', 'intensity', 'ability', 'slag/min', 'higher', false, false, false, 80, 240, 0, 26, 20, '{
  "sv": {"name": "Maxpuls", "instructions": "Den högsta puls du når. Värm upp väl, spring eller cykla sedan 3 minuter hårt, vila 2 minuter och gör 2 minuter så hårt du kan. Den högsta pulsen på klockan är din maxpuls."},
  "en": {"name": "Max heart rate", "instructions": "The highest heart rate you reach. Warm up well, then run or ride 3 minutes hard, rest 2 minutes and go 2 minutes as hard as you can. The highest number on your watch is your max."},
  "fi": {"name": "Maksimisyke", "instructions": "Korkein syke, jonka saavutat. Lämmittele hyvin, juokse tai pyöräile 3 minuuttia kovaa, lepää 2 minuuttia ja tee 2 minuuttia niin kovaa kuin pystyt. Kellon korkein lukema on maksimisykkeesi."}}'),
('ftp_w', 'endurance', 'intensity', 'ability', 'W', 'higher', false, false, false, 30, 700, 0, 10, 30, '{
  "sv": {"name": "FTP (cykel)", "instructions": "Den effekt du orkar hålla i ungefär en timme. Värm upp och cykla sedan 20 minuter så jämnt och hårt du kan. FTP är 95 % av snittwatten."},
  "en": {"name": "FTP (cycling)", "instructions": "The power you can hold for about an hour. Warm up, then ride 20 minutes as hard and as evenly as you can. FTP is 95 % of the average watts."},
  "fi": {"name": "FTP (pyöräily)", "instructions": "Teho, jonka jaksat pitää noin tunnin. Lämmittele ja aja sitten 20 minuuttia niin tasaisesti ja kovaa kuin pystyt. FTP on 95 % keskitehosta."}}'),
('threshold_pace_s_per_km', 'endurance', 'intensity', 'ability', 's/km', 'lower', false, false, false, 120, 900, 0, 10, 40, '{
  "sv": {"name": "Tröskeltempo (löpning)", "instructions": "Det tempo du orkar hålla i ungefär en timme. Värm upp och spring sedan 30 minuter så hårt och jämnt du kan. Snittempot de sista 20 minuterna är ditt tröskeltempo."},
  "en": {"name": "Threshold pace (running)", "instructions": "The pace you can hold for about an hour. Warm up, then run 30 minutes as hard and as evenly as you can. The average pace of the last 20 minutes is your threshold pace."},
  "fi": {"name": "Kynnysvauhti (juoksu)", "instructions": "Vauhti, jota jaksat pitää noin tunnin. Lämmittele ja juokse sitten 30 minuuttia niin kovaa ja tasaisesti kuin pystyt. Viimeisten 20 minuutin keskivauhti on kynnysvauhtisi."}}'),
('vo2max', 'endurance', 'guide', 'ability', 'ml/kg/min', 'higher', false, false, false, 10, 100, 1, 26, 50, '{
  "sv": {"name": "VO2max", "instructions": "Hur mycket syre kroppen kan ta upp. Ange värdet från ett labbtest eller från din klocka."},
  "en": {"name": "VO2max", "instructions": "How much oxygen your body can take up. Enter the value from a lab test or from your watch."},
  "fi": {"name": "VO2max", "instructions": "Kuinka paljon happea kehosi pystyy ottamaan käyttöön. Syötä arvo laboratoriotestistä tai kellostasi."}}'),
('body_weight_kg', 'body', 'body', 'ability', 'kg', 'higher', false, false, false, 20, 300, 1, NULL, 60, '{
  "sv": {"name": "Kroppsvikt", "instructions": "Väg dig på morgonen, före frukost."},
  "en": {"name": "Body weight", "instructions": "Weigh yourself in the morning, before breakfast."},
  "fi": {"name": "Paino", "instructions": "Punnitse itsesi aamulla ennen aamiaista."}}'),
('vertical_jump_cm', 'explosiveness', 'guide', 'test', 'cm', 'higher', false, false, true, 5, 120, 0, 10, 110, '{
  "sv": {"name": "Hopp rakt upp", "instructions": "Stå bredvid en vägg och sträck upp handen. Markera hur högt du når. Hoppa sedan rakt upp från stillastående, utan ansats, och nudda väggen så högt du kan. Mät skillnaden. Bästa av tre försök."},
  "en": {"name": "Vertical jump", "instructions": "Stand next to a wall and reach up. Mark how high you reach. Then jump straight up from standing, without a run-up, and touch the wall as high as you can. Measure the difference. Best of three."},
  "fi": {"name": "Hyppy suoraan ylös", "instructions": "Seiso seinän vieressä ja kurota kädellä ylös. Merkitse kurotuskorkeus. Hyppää sitten paikaltaan suoraan ylös ilman vauhtia ja kosketa seinää niin korkealta kuin pystyt. Mittaa erotus. Paras kolmesta."}}'),
('standing_long_jump_cm', 'explosiveness', 'guide', 'test', 'cm', 'higher', false, false, true, 30, 400, 0, 10, 120, '{
  "sv": {"name": "Stående längdhopp", "instructions": "Stå med tårna bakom en linje. Hoppa framåt med båda fötterna samtidigt och landa stadigt. Mät från linjen till hälen som är närmast. Bästa av tre försök."},
  "en": {"name": "Standing long jump", "instructions": "Stand with your toes behind a line. Jump forward with both feet together and land steadily. Measure from the line to the nearest heel. Best of three."},
  "fi": {"name": "Vauhditon pituushyppy", "instructions": "Seiso varpaat viivan takana. Hyppää eteenpäin molemmilla jaloilla yhtä aikaa ja laskeudu tukevasti. Mittaa viivasta lähimpään kantapäähän. Paras kolmesta."}}'),
('sprint_20m_s', 'explosiveness', 'guide', 'test', 's', 'lower', false, false, true, 2, 10, 2, 10, 130, '{
  "sv": {"name": "Sprint 20 m (valfritt)", "instructions": "Mät upp 20 meter på plant underlag. Starta stillastående och spring så fort du kan förbi mållinjen. Ta tid med en kompis eller en app. Bästa av två försök."},
  "en": {"name": "Sprint 20 m (optional)", "instructions": "Measure 20 metres on flat ground. Start from standing and run as fast as you can past the finish line. Time it with a friend or an app. Best of two."},
  "fi": {"name": "Pikajuoksu 20 m (vapaaehtoinen)", "instructions": "Mittaa 20 metriä tasaiselle alustalle. Lähde paikaltaan ja juokse niin nopeasti kuin pystyt maaliviivan ohi. Ottakaa aika kaverin tai sovelluksen avulla. Paras kahdesta."}}'),
('knee_to_wall_cm', 'mobility', 'guide', 'test', 'cm', 'higher', true, false, true, 0, 25, 1, 10, 210, '{
  "sv": {"name": "Knä mot vägg", "instructions": "Stå med ena foten framför dig, vänd mot en vägg. Böj knät mot väggen utan att hälen lyfter. Flytta foten bakåt tills knät nätt och jämnt når väggen. Mät avståndet från stortån till väggen. Gör båda sidor."},
  "en": {"name": "Knee to wall", "instructions": "Stand facing a wall with one foot in front. Bend the knee to the wall without lifting the heel. Move the foot back until the knee just reaches the wall. Measure from the big toe to the wall. Do both sides."},
  "fi": {"name": "Polvi seinään", "instructions": "Seiso kasvot seinään päin, toinen jalka edessä. Koukista polvea seinää kohti kantapää maassa. Siirrä jalkaa taaksepäin, kunnes polvi juuri ja juuri koskettaa seinää. Mittaa isovarpaan etäisyys seinästä. Tee molemmat puolet."}}'),
('sit_and_reach_cm', 'mobility', 'guide', 'test', 'cm', 'higher', false, false, true, -40, 50, 1, 10, 220, '{
  "sv": {"name": "Sittande framåtböjning", "instructions": "Sitt på golvet med raka ben och fotsulorna mot en låda eller vägg. Sträck dig långsamt framåt med händerna ovanpå varandra. Mät hur långt förbi tårna du når (plus) eller hur långt det är kvar (minus)."},
  "en": {"name": "Sit and reach", "instructions": "Sit on the floor with straight legs and the soles of your feet against a box or wall. Reach slowly forward with one hand on top of the other. Measure how far past your toes you reach (plus) or how far you are from them (minus)."},
  "fi": {"name": "Istuen eteentaivutus", "instructions": "Istu lattialla jalat suorina ja jalkapohjat laatikkoa tai seinää vasten. Kurota hitaasti eteenpäin kädet päällekkäin. Mittaa, kuinka paljon varpaiden yli ylität (plus) tai paljonko jää puuttumaan (miinus)."}}'),
('back_scratch_cm', 'mobility', 'guide', 'test', 'cm', 'higher', true, false, true, -50, 30, 1, 10, 230, '{
  "sv": {"name": "Händerna bakom ryggen", "instructions": "För ena handen över axeln och den andra underifrån bakom ryggen. Försök få fingrarna att mötas. Mät avståndet: plus om de går omlott, minus om det är ett mellanrum. Sidan är den hand som är överst."},
  "en": {"name": "Hands behind the back", "instructions": "Reach one hand over the shoulder and the other from below behind your back. Try to make the fingers meet. Measure: plus if they overlap, minus if there is a gap. The side is the hand on top."},
  "fi": {"name": "Kädet selän takana", "instructions": "Vie toinen käsi olan yli ja toinen alakautta selän taakse. Yritä saada sormet koskettamaan. Mittaa: plus jos ne menevät päällekkäin, miinus jos väliin jää rako. Puoli on ylempi käsi."}}'),
('deep_squat_score', 'mobility', 'guide', 'test', 'poäng', 'higher', false, false, true, 0, 3, 0, 10, 240, '{
  "sv": {"name": "Djup knäböj", "instructions": "Håll en pinne över huvudet med raka armar och sätt dig så djupt du kan med hälarna i golvet. 3 = lårbenen under knähöjd, överkroppen upprätt och pinnen över fötterna. 2 = samma men med hälarna på en liten upphöjning. 1 = går inte ens med upphöjning. 0 = det gör ont."},
  "en": {"name": "Deep squat", "instructions": "Hold a stick overhead with straight arms and sit as deep as you can with your heels down. 3 = thighs below the knees, upper body upright and the stick above your feet. 2 = the same with the heels on a small raise. 1 = not even with the raise. 0 = it hurts."},
  "fi": {"name": "Syväkyykky", "instructions": "Pidä keppiä pään päällä suorin käsin ja kyykisty niin syvälle kuin pystyt kantapäät maassa. 3 = reidet polvien alapuolella, ylävartalo pystyssä ja keppi jalkojen yllä. 2 = sama kantapäät pienen korokkeen päällä. 1 = ei onnistu korokkeenkaan kanssa. 0 = sattuu."}}'),
('single_leg_stance_s', 'balance', 'guide', 'test', 's', 'higher', true, false, true, 0, 300, 0, 10, 310, '{
  "sv": {"name": "Stå på ett ben", "instructions": "Stå på ett ben med händerna på höfterna och blunda. Ta tid tills du måste sätta ner foten, öppna ögonen eller flytta händerna. Högst 60 sekunder räcker. Gör båda sidor."},
  "en": {"name": "Stand on one leg", "instructions": "Stand on one leg with your hands on your hips and close your eyes. Time it until you have to put the foot down, open your eyes or move your hands. 60 seconds is enough. Do both sides."},
  "fi": {"name": "Seiso yhdellä jalalla", "instructions": "Seiso yhdellä jalalla kädet lanteilla ja sulje silmät. Ota aika siihen asti, kunnes joudut laskemaan jalan, avaamaan silmät tai liikuttamaan käsiä. 60 sekuntia riittää. Tee molemmat puolet."}}');

-- ── test results ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.ability_test_results (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  ability_key  text NOT NULL REFERENCES public.ability_catalog(key) ON DELETE CASCADE,
  side         text CHECK (side IS NULL OR side IN ('left', 'right')),
  value        numeric(10,2) NOT NULL,
  tested_on    date NOT NULL DEFAULT current_date,
  note         text CHECK (note IS NULL OR char_length(note) <= 280),
  created_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz
);
COMMENT ON TABLE public.ability_test_results IS 'One test result (catalog storage = test): the person, the ability, the side, the value and the day. Soft-deleted; history = every row.';
CREATE INDEX ability_test_results_user_key_idx ON public.ability_test_results (user_id, ability_key, tested_on DESC) WHERE deleted_at IS NULL;
CREATE INDEX ability_test_results_org_id_idx ON public.ability_test_results (org_id);
CREATE INDEX ability_test_results_ability_key_idx ON public.ability_test_results (ability_key);
ALTER TABLE public.ability_test_results ENABLE ROW LEVEL SECURITY;
CREATE POLICY ability_test_results_select_own ON public.ability_test_results FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));

-- ── table grants (supabase/MIGRATIONS.md "Explicit table grants") ──────────────────────────
-- The server (service_role) reads and writes both; signed-in users read through their policies.
REVOKE ALL ON public.ability_catalog, public.ability_test_results FROM anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ability_catalog, public.ability_test_results TO service_role;
GRANT SELECT ON public.ability_catalog, public.ability_test_results TO authenticated;
