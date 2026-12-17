-- Requirement profiles from published data (Erik 2026-12-16): "Friåkare" (freeride / freestyle),
-- "Alpint" (alpine racing), "CrossFit", and Klättring rebuilt on climbing grades (V0–V2 … V10–V17).
-- Each across the four levels (starter / recreational / competitive / elite).
--
-- Every target is still a DRAFT (status 'draft'): no target is presented as a fact before a human
-- approves it. `source` = 'research' where the number was read in a published source (the note
-- says which), 'ai' where it is an estimate derived from those sources or from population norms.
-- Mixed sex: one value that suits both (the person has no sex in the app yet); lifts are × body
-- weight, which narrows the gap.
--
-- Sources (read 2026-12-16):
--   Freeride/freestyle  McPhail et al., IJSPP 2025 (Finnish national freeski/snowboard teams);
--                       Löfquist & Björklund 2020 (landing forces); FIS testing consensus; FWT.
--   Alpine              Alpine Canada Fitness Combine 2022; Norwegian Ski Federation Ironman v7
--                       (2024); US Ski & Snowboard SkillsQuest 2020; Neumayr 2003; Frontiers 2024
--                       (Swedish national team women).
--   CrossFit            Mangine et al. 2018 (Fran/Grace percentiles, ~10 000 athletes); Games 2022
--                       averages; strengthlevel.com; Concept2 2025 rankings.
--   Climbing            Power Company Climbing "Metrics for climbers" (600+ assessments, per V
--                       grade); Lattice Training finger strength vs grade (6 000+ climbers).
--
-- Data only besides the catalog rows. Idempotent: tests, exercises and profiles are inserted only
-- when missing. Klättring's own (system) targets are replaced — they were AI drafts; copies people
-- made are their own rows and are not touched.
--
-- Down (run by hand):
--   DELETE FROM public.requirement_profiles WHERE kind = 'system' AND name IN ('Friåkare', 'Alpint', 'CrossFit');
--   UPDATE public.requirement_profiles SET level_names = '{}' WHERE kind = 'system' AND name = 'Klättring';
--   -- (Klättring's earlier targets: see 20261217000002 and 20261218000001)
--   DELETE FROM public.ability_catalog WHERE created_by IS NULL AND key IN ('drop_jump_rsi','single_leg_hop_cm',
--     'box_jump_90s_reps','hexagon_obstacle_s','side_plank_s','wall_sit_s','max_hang_20mm_pct_bw',
--     'weighted_pull_up_pct_bw','row_2000m_s','fran_s','grace_s','push_ups_reps','double_unders_reps')
--     AND NOT EXISTS (SELECT 1 FROM public.ability_test_results r WHERE r.ability_key = ability_catalog.key);
--   DELETE FROM public.exercises e WHERE e.id IN ('7a3c1e00-1218-4000-8000-000000000001','7a3c1e00-1218-4000-8000-000000000002',
--     '7a3c1e00-1218-4000-8000-000000000003','7a3c1e00-1218-4000-8000-000000000004','7a3c1e00-1218-4000-8000-000000000005')
--     AND NOT EXISTS (SELECT 1 FROM public.workout_exercises w WHERE w.exercise_id = e.id)
--     AND NOT EXISTS (SELECT 1 FROM public.set_logs s WHERE s.exercise_id = e.id)
--     AND NOT EXISTS (SELECT 1 FROM public.athlete_abilities a WHERE a.exercise_id = e.id)
--     AND NOT EXISTS (SELECT 1 FROM public.athlete_ability_history h WHERE h.exercise_id = e.id);

-- ── 1. The tests the sports really use ─────────────────────────────────────────────────────────
INSERT INTO public.ability_catalog (key, category, kind, storage, unit, better, sided, per_exercise, is_standard, min_value, max_value, decimals, retest_weeks, texts, sort)
SELECT v.key, v.category, 'guide', 'test', v.unit, v.better, v.sided, false, false, v.min_value, v.max_value, v.decimals, 10, v.texts::jsonb, v.sort
FROM (VALUES
  ('drop_jump_rsi', 'explosiveness', 'RSI', 'higher', false, 0.2, 4, 2, 400,
   '{"sv": {"name": "Reaktiv styrka (droppjump)", "instructions": "Kliv av en låda på 30 cm med händerna på höfterna. Landa och hoppa direkt så högt du kan, med så kort markkontakt som möjligt. Mät hopphöjd och kontakttid med en hopp-app i mobilen och räkna höjd (m) delat med kontakttid (s). Bästa av tre."},
     "en": {"name": "Reactive strength (drop jump)", "instructions": "Step off a 30 cm box with your hands on your hips. Land and jump straight up as high as you can, with as short a ground contact as possible. Measure jump height and contact time with a jump app on your phone and divide height (m) by contact time (s). Best of three."},
     "fi": {"name": "Reaktiivinen voima (pudotushyppy)", "instructions": "Astu alas 30 cm laatikolta kädet lanteilla. Laskeudu ja hyppää heti niin korkealle kuin pystyt, mahdollisimman lyhyellä maakontaktilla. Mittaa hypyn korkeus ja kontaktiaika puhelimen hyppysovelluksella ja jaa korkeus (m) kontaktiajalla (s). Paras kolmesta."}}'),
  ('single_leg_hop_cm', 'explosiveness', 'cm', 'higher', true, 30, 300, 0, 410,
   '{"sv": {"name": "Längdhopp på ett ben", "instructions": "Stå på ett ben med händerna på höfterna. Hoppa så långt du kan och landa stilla på samma ben i två sekunder. Mät från tå till häl. Bästa av tre per ben."},
     "en": {"name": "Single-leg hop for distance", "instructions": "Stand on one leg with your hands on your hips. Hop as far as you can and land still on the same leg for two seconds. Measure from toe to heel. Best of three per leg."},
     "fi": {"name": "Pituushyppy yhdellä jalalla", "instructions": "Seiso yhdellä jalalla kädet lanteilla. Hyppää niin pitkälle kuin pystyt ja laskeudu samalle jalalle paikallaan kahdeksi sekunniksi. Mittaa varpaista kantapäähän. Paras kolmesta per jalka."}}'),
  ('box_jump_90s_reps', 'endurance', 'st', 'higher', false, 0, 140, 0, 420,
   '{"sv": {"name": "Boxhopp 90 s", "instructions": "Ställ dig bredvid en stabil låda, 40 cm hög (30 cm om du är kort eller ny). Hoppa jämfota upp på lådan, ner på andra sidan och tillbaka, i 90 sekunder. Räkna varje gång båda fötterna landar på lådan."},
     "en": {"name": "Box jump 90 s", "instructions": "Stand beside a stable 40 cm box (30 cm if you are short or new). Jump with both feet onto the box, down the other side and back, for 90 seconds. Count every time both feet land on the box."},
     "fi": {"name": "Laatikkohypyt 90 s", "instructions": "Seiso tukevan 40 cm laatikon vieressä (30 cm, jos olet lyhyt tai aloittelija). Hyppää tasajalkaa laatikolle, alas toiselle puolelle ja takaisin 90 sekunnin ajan. Laske jokainen kerta, kun molemmat jalat osuvat laatikolle."}}'),
  ('hexagon_obstacle_s', 'coordination', 's', 'lower', false, 10, 60, 1, 430,
   '{"sv": {"name": "Hexagonhopp", "instructions": "Lägg sex låga hinder (20–35 cm) i en sexhörning. Stå i mitten och hoppa jämfota ut och in över varje sida, två varv medsols och två varv motsols. Ta tid på hela loppet."},
     "en": {"name": "Hexagon jump", "instructions": "Place six low obstacles (20–35 cm) in a hexagon. Stand in the middle and jump with both feet out and back in over each side, two laps clockwise and two laps anticlockwise. Time the whole run."},
     "fi": {"name": "Kuusikulmiohypyt", "instructions": "Aseta kuusi matalaa estettä (20–35 cm) kuusikulmioksi. Seiso keskellä ja hyppää tasajalkaa ulos ja takaisin jokaisen sivun yli, kaksi kierrosta myötäpäivään ja kaksi vastapäivään. Ota aika koko suoritukselle."}}'),
  ('side_plank_s', 'strength', 's', 'higher', true, 0, 300, 0, 440,
   '{"sv": {"name": "Sidoplanka", "instructions": "Ligg på sidan med armbågen under axeln och lyft höften så att kroppen blir en rak linje. Håll så länge du kan. Gör båda sidor."},
     "en": {"name": "Side plank", "instructions": "Lie on your side with the elbow under the shoulder and lift the hips so the body is a straight line. Hold as long as you can. Do both sides."},
     "fi": {"name": "Kylkilankku", "instructions": "Makaa kyljelläsi kyynärpää olkapään alla ja nosta lantio niin, että vartalo on suora linja. Pidä niin kauan kuin pystyt. Tee molemmat puolet."}}'),
  ('wall_sit_s', 'strength', 's', 'higher', false, 0, 600, 0, 450,
   '{"sv": {"name": "Väggsittning", "instructions": "Luta ryggen mot en vägg och glid ner tills knän och höfter är i 90 grader. Armarna i kors över bröstet. Ta tid tills du inte orkar hålla läget."},
     "en": {"name": "Wall sit", "instructions": "Lean your back against a wall and slide down until knees and hips are at 90 degrees. Arms crossed over the chest. Time it until you cannot hold the position."},
     "fi": {"name": "Seinäistunta", "instructions": "Nojaa selkä seinään ja liu''u alas, kunnes polvet ja lonkat ovat 90 asteessa. Kädet ristissä rinnan päällä. Ota aika siihen, kunnes et jaksa pitää asentoa."}}'),
  ('max_hang_20mm_pct_bw', 'strength', '%', 'higher', false, 30, 250, 0, 460,
   '{"sv": {"name": "Maxhäng 20 mm (10 s)", "instructions": "Häng 10 sekunder med båda händerna på en 20 mm list i halvcrimp. Lägg på vikt (eller avlasta med gummiband) tills du klarar precis 10 sekunder. Ange kroppsvikt plus extravikt i procent av kroppsvikten: 70 kg + 14 kg = 120 %."},
     "en": {"name": "Max hang 20 mm (10 s)", "instructions": "Hang for 10 seconds with both hands on a 20 mm edge in a half crimp. Add weight (or take some off with a band) until you just manage 10 seconds. Enter body weight plus added weight as a percentage of body weight: 70 kg + 14 kg = 120 %."},
     "fi": {"name": "Maksimiriipunta 20 mm (10 s)", "instructions": "Riipu 10 sekuntia molemmin käsin 20 mm listassa puolicrimp-otteella. Lisää painoa (tai kevennä kuminauhalla), kunnes jaksat juuri 10 sekuntia. Syötä kehonpaino plus lisäpaino prosentteina kehonpainosta: 70 kg + 14 kg = 120 %."}}'),
  ('weighted_pull_up_pct_bw', 'strength', '%', 'higher', false, 0, 150, 0, 470,
   '{"sv": {"name": "Pull-up med vikt (1RM)", "instructions": "Gör en hel pull-up från raka armar tills hakan är över stången, med så mycket extravikt som möjligt. Ange extravikten i procent av kroppsvikten: 21 kg på 70 kg = 30 %."},
     "en": {"name": "Weighted pull-up (1RM)", "instructions": "Do one full pull-up from straight arms until the chin is over the bar, with as much added weight as possible. Enter the added weight as a percentage of body weight: 21 kg at 70 kg = 30 %."},
     "fi": {"name": "Painoleuanveto (1RM)", "instructions": "Tee yksi täysi leuanveto suorista käsistä, kunnes leuka on tangon yläpuolella, mahdollisimman suurella lisäpainolla. Syötä lisäpaino prosentteina kehonpainosta: 21 kg 70 kg:n painolla = 30 %."}}'),
  ('row_2000m_s', 'endurance', 's', 'lower', false, 330, 1200, 0, 480,
   '{"sv": {"name": "2000 m rodd", "instructions": "Ro 2000 meter på en roddmaskin (Concept2) så fort du kan, med dämparen på 4–6. Skriv in tiden, till exempel 7:45."},
     "en": {"name": "2000 m row", "instructions": "Row 2000 metres on a rowing machine (Concept2) as fast as you can, damper at 4–6. Enter the time, for example 7:45."},
     "fi": {"name": "2000 m soutu", "instructions": "Souda 2000 metriä soutulaitteella (Concept2) niin nopeasti kuin pystyt, säätö 4–6. Syötä aika, esimerkiksi 7:45."}}'),
  ('fran_s', 'endurance', 's', 'lower', false, 90, 1200, 0, 490,
   '{"sv": {"name": "Fran", "instructions": "21-15-9 thrusters (43 kg män, 29 kg kvinnor) och pull-ups, på tid. Logga bara tider med de här vikterna, annars går de inte att jämföra. Skriv in tiden, till exempel 4:50."},
     "en": {"name": "Fran", "instructions": "21-15-9 thrusters (43 kg men, 29 kg women) and pull-ups, for time. Only log times done with these weights, or they cannot be compared. Enter the time, for example 4:50."},
     "fi": {"name": "Fran", "instructions": "21-15-9 thrustereita (43 kg miehet, 29 kg naiset) ja leuanvetoja aikaa vastaan. Kirjaa vain näillä painoilla tehdyt ajat, muuten niitä ei voi verrata. Syötä aika, esimerkiksi 4:50."}}'),
  ('grace_s', 'endurance', 's', 'lower', false, 50, 900, 0, 500,
   '{"sv": {"name": "Grace", "instructions": "30 stötar (vändning och stöt) på tid, 61 kg män och 43 kg kvinnor. Logga bara tider med de här vikterna. Skriv in tiden, till exempel 3:20."},
     "en": {"name": "Grace", "instructions": "30 clean and jerks for time, 61 kg men and 43 kg women. Only log times done with these weights. Enter the time, for example 3:20."},
     "fi": {"name": "Grace", "instructions": "30 rinnallevetoa ja työntöä aikaa vastaan, 61 kg miehet ja 43 kg naiset. Kirjaa vain näillä painoilla tehdyt ajat. Syötä aika, esimerkiksi 3:20."}}'),
  ('push_ups_reps', 'strength', 'st', 'higher', false, 0, 120, 0, 510,
   '{"sv": {"name": "Armhävningar", "instructions": "Bröstet ner till golvet och armarna helt raka upp, kroppen rak hela tiden. Räkna hur många du klarar i rad med bra form."},
     "en": {"name": "Push-ups", "instructions": "Chest down to the floor and arms fully straight at the top, body straight all the time. Count how many you can do in a row with good form."},
     "fi": {"name": "Punnerrukset", "instructions": "Rinta lattiaan ja kädet täysin suoriksi ylhäällä, vartalo suorana koko ajan. Laske, montako jaksat putkeen hyvällä tekniikalla."}}'),
  ('double_unders_reps', 'coordination', 'st', 'higher', false, 0, 500, 0, 520,
   '{"sv": {"name": "Double unders i följd", "instructions": "Hoppa hopprep så att repet passerar två gånger under fötterna i varje hopp. Räkna hur många du klarar utan avbrott."},
     "en": {"name": "Double unders in a row", "instructions": "Skip so the rope passes under your feet twice in every jump. Count how many you can do without a break."},
     "fi": {"name": "Tuplahypyt putkeen", "instructions": "Hyppää narua niin, että naru kulkee jalkojen alta kahdesti jokaisella hypyllä. Laske, montako teet ilman taukoa."}}')
) AS v(key, category, unit, better, sided, min_value, max_value, decimals, sort, texts)
WHERE NOT EXISTS (SELECT 1 FROM public.ability_catalog c WHERE c.key = v.key);

-- ── 2. The Olympic lifts and the strict press on the shared list ───────────────────────────────
WITH new_exercises (id, name, slug, movement_pattern, en, fi) AS (
  VALUES
    ('7a3c1e00-1218-4000-8000-000000000001'::uuid, 'Frivändning',  'frivandning',  'hinge',  'Power clean',    'Rinnalleveto'),
    ('7a3c1e00-1218-4000-8000-000000000002'::uuid, 'Ryck',         'ryck',         'other',  'Snatch',         'Tempaus'),
    ('7a3c1e00-1218-4000-8000-000000000003'::uuid, 'Stöt',         'stot',         'other',  'Clean and jerk', 'Rinnalleveto ja työntö'),
    ('7a3c1e00-1218-4000-8000-000000000004'::uuid, 'Militärpress', 'militarpress', 'push_v', 'Strict press',   'Pystypunnerrus'),
    ('7a3c1e00-1218-4000-8000-000000000005'::uuid, 'Frontböj',     'frontboj',     'squat',  'Front squat',    'Etukyykky')
)
INSERT INTO public.exercises (id, org_id, is_global, name, slug, movement_pattern, load_type, equipment, translations, created_by)
SELECT n.id, NULL, true, n.name,
       CASE WHEN EXISTS (SELECT 1 FROM public.exercises s WHERE s.slug = n.slug AND s.org_id IS NULL AND s.deleted_at IS NULL)
            THEN n.slug || '-' || substr(md5(n.id::text), 1, 6) ELSE n.slug END,
       n.movement_pattern, 'weight', ARRAY['barbell']::text[],
       jsonb_build_object('en', jsonb_build_object('name', n.en), 'fi', jsonb_build_object('name', n.fi)),
       NULL
  FROM new_exercises n
 WHERE NOT EXISTS (
         SELECT 1 FROM public.exercises e
          WHERE e.org_id IS NULL AND e.deleted_at IS NULL AND lower(btrim(e.name)) = lower(btrim(n.name)))
   AND NOT EXISTS (SELECT 1 FROM public.exercises e WHERE e.id = n.id);

-- ── 3. Three new app profiles ──────────────────────────────────────────────────────────────────
INSERT INTO public.requirement_profiles (kind, name, description, translations, status)
SELECT 'system', v.name, v.description, v.translations::jsonb, 'draft'
FROM (VALUES
  ('Friåkare',
   'Vad friåkning och freestyle kräver av kroppen: spänst och tåliga landningar, benstyrka, balans, en stark bål och rörlighet i fotled och höft.',
   '{"en": {"name": "Freeride and freestyle", "description": "What freeride and freestyle skiing ask of the body: spring and landings that hold, leg strength, balance, a strong core and mobile ankles and hips."},
     "fi": {"name": "Vapaalasku", "description": "Mitä vapaalasku ja freestyle vaativat keholta: ponnistusvoimaa ja kestäviä alastuloja, jalkavoimaa, tasapainoa, vahvaa keskivartaloa ja liikkuvia nilkkoja ja lonkkia."}}'),
  ('Alpint',
   'Vad alpin skidåkning kräver av kroppen: benstyrka, explosivitet, styrka som håller ett helt åk, snabba fötter och balans.',
   '{"en": {"name": "Alpine skiing", "description": "What alpine skiing asks of the body: leg strength, explosiveness, strength that lasts a whole run, quick feet and balance."},
     "fi": {"name": "Alppihiihto", "description": "Mitä alppihiihto vaatii keholta: jalkavoimaa, räjähtävyyttä, koko laskun kestävää voimaa, nopeita jalkoja ja tasapainoa."}}'),
  ('CrossFit',
   'Vad CrossFit kräver av kroppen: styrka i de stora lyften, de olympiska lyften, gymnastik och kondition. Fran och Grace räknas med de vikter som står i testet.',
   '{"en": {"name": "CrossFit", "description": "What CrossFit asks of the body: strength in the big lifts, the Olympic lifts, gymnastics and conditioning. Fran and Grace count with the weights given in the test."},
     "fi": {"name": "CrossFit", "description": "Mitä CrossFit vaatii keholta: voimaa perusnostoissa, olympianostot, voimistelu ja kunto. Fran ja Grace lasketaan testissä mainituilla painoilla."}}')
) AS v(name, description, translations)
WHERE NOT EXISTS (SELECT 1 FROM public.requirement_profiles p WHERE p.kind = 'system' AND p.name = v.name AND p.deleted_at IS NULL);

-- ── 4. Klättring on climbing grades ────────────────────────────────────────────────────────────
UPDATE public.requirement_profiles
   SET level_names = '{"starter": "V0–V2", "recreational": "V3–V5", "competitive": "V6–V9", "elite": "V10+"}'::jsonb,
       description = 'Vad klättring kräver av kroppen, per boulder-grad: fingerstyrka först, sedan dragstyrka och rörlighet. V0–V2 ≈ Font 4–5+, V3–V5 ≈ 6A–6C, V6–V9 ≈ 7A–7C, V10–V17 ≈ 7C+–9A.',
       translations = '{"en": {"name": "Climbing", "description": "What climbing asks of the body, per boulder grade: finger strength first, then pulling strength and mobility. V0–V2 ≈ Font 4–5+, V3–V5 ≈ 6A–6C, V6–V9 ≈ 7A–7C, V10–V17 ≈ 7C+–9A."},
                        "fi": {"name": "Kiipeily", "description": "Mitä kiipeily vaatii keholta boulder-greideittäin: ensin sormivoimaa, sitten vetovoimaa ja liikkuvuutta. V0–V2 ≈ Font 4–5+, V3–V5 ≈ 6A–6C, V6–V9 ≈ 7A–7C, V10–V17 ≈ 7C+–9A."}}'::jsonb,
       updated_at = now()
 WHERE kind = 'system' AND name = 'Klättring' AND deleted_at IS NULL;

DELETE FROM public.requirement_profile_items i
 USING public.requirement_profiles p
 WHERE i.profile_id = p.id AND p.kind = 'system' AND p.name = 'Klättring' AND p.deleted_at IS NULL;

-- ── 5. The targets ─────────────────────────────────────────────────────────────────────────────
-- (profile, ability, lift or NULL, × body weight, starter, recreational, competitive, elite,
--  weight, source, note). A NULL target = no target at that level (the item is left out there).
WITH t (profile, ability_key, lift, per_bw, l1, l2, l3, l4, weight, source, note, n) AS (
  VALUES
  -- Friåkare
  ('Friåkare', 'vertical_jump_cm',      NULL, false, 24::numeric, 30::numeric, 35::numeric, 39::numeric, 5, 'research', 'Elit: finska landslaget i freeski, CMJ M 43 / K 32 cm (McPhail m.fl. 2025). Övriga nivåer uppskattade.', 1),
  ('Friåkare', 'drop_jump_rsi',         NULL, false, 0.8, 1.2, 1.7, 2.0, 5, 'research', 'Elit: RSI M 2,4 / K 1,6 (McPhail m.fl. 2025). Övriga nivåer uppskattade.', 2),
  ('Friåkare', 'one_rm_kg',             'knäböj', true, 0.75, 1.0, 1.5, 1.9, 5, 'ai', 'Uppskattat: landningar ger ungefär 2 × kroppsvikt (Löfquist & Björklund 2020); styrkecoacher i US freestyle siktar mot cirka 2 × kroppsvikt.', 3),
  ('Friåkare', 'standing_long_jump_cm', NULL, false, 150, 185, 215, 235, 4, 'ai', 'Uppskattat från hopptesterna ovan och vuxennormer.', 4),
  ('Friåkare', 'single_leg_hop_cm',     NULL, false, 110, 140, 165, 185, 4, 'ai', 'Uppskattat. Skillnaden mellan benen bör vara under 10 % (standardtest efter knäskada).', 5),
  ('Friåkare', 'single_leg_stance_s',   NULL, false, 10, 20, 35, 50, 4, 'ai', 'Balans är en kärnförmåga för FIS och Freeride World Tour; värdena utgår från allmänna normer.', 6),
  ('Friåkare', 'side_plank_s',          NULL, false, 30, 60, 90, 120, 3, 'ai', 'Bålstabilitet betonas av FIS och FWT; uppskattade värden.', 7),
  ('Friåkare', 'one_rm_kg',             'marklyft', true, 0.9, 1.2, 1.7, 2.0, 3, 'ai', 'Uppskattat.', 8),
  ('Friåkare', 'knee_to_wall_cm',       NULL, false, 8, 10, 11, 12, 3, 'ai', 'FIS: rörlighet i fotleden behövs för skidpositionen. Runt 10 cm räknas som normalt.', 9),
  ('Friåkare', 'deep_squat_score',      NULL, false, 2, 2, 3, 3, 3, 'ai', 'FIS: rörelsekvalitet och symmetri.', 10),
  ('Friåkare', 'vo2max',                NULL, false, 32, 40, 45, 48, 3, 'research', 'Elit: freeski M 51,5 / K 44,3 (McPhail m.fl. 2025). Övriga nivåer från allmänna normer.', 11),
  ('Friåkare', 'straight_leg_raise_deg',NULL, false, 70, 75, 80, 85, 2, 'ai', 'Uppskattat från allmänna normer.', 12),
  ('Friåkare', 'pull_ups_reps',         NULL, false, 1, 4, 8, 12, 2, 'ai', 'Uppskattat.', 13),
  -- Alpint
  ('Alpint', 'one_rm_kg',             'knäböj', true, 0.6, 1.0, 1.4, 1.9, 5, 'research', 'Tävling och elit: Norges skidförbunds Ironman-tabeller (2024). Lägre nivåer uppskattade.', 1),
  ('Alpint', 'box_jump_90s_reps',     NULL, false, 40, 65, 85, 100, 5, 'research', 'Tävling och elit: Alpine Canada Fitness Combine (2022) och Ironman (2024). Svenska landslagsdamer 79 ± 8.', 2),
  ('Alpint', 'hexagon_obstacle_s',    NULL, false, 27, 23, 20.5, 17.8, 4, 'research', 'Tävling och elit: Alpine Canada (2022) och Ironman (2024), med riktiga hinder. Lägre nivåer uppskattade.', 3),
  ('Alpint', 'vertical_jump_cm',      NULL, false, 20, 30, 38, 45, 4, 'research', 'Elit: herrar 50–53 cm (Gross 2009), svenska landslagsdamer 35 cm (2024).', 4),
  ('Alpint', 'vo2max',                NULL, false, 33, 42, 50, 57, 3, 'research', 'Elit: österrikiska världscuplaget cirka 55 (K) / 60 (M) (Neumayr 2003).', 5),
  ('Alpint', 'standing_long_jump_cm', NULL, false, 150, 190, 235, 275, 3, 'research', 'Tävling: Alpine Canada, nivån "Good" för 17–18 år. Elit satt under förbundets toppmål.', 6),
  ('Alpint', 'wall_sit_s',            NULL, false, 45, 90, 150, 240, 3, 'ai', 'Klassiskt barmarkstest för skidåkare utan publicerade normer; uppskattat.', 7),
  ('Alpint', 'single_leg_stance_s',   NULL, false, 8, 15, 25, 35, 3, 'ai', 'Uppskattat från allmänna normer.', 8),
  ('Alpint', 'knee_to_wall_cm',       NULL, false, 8, 10, 11, 12, 3, 'ai', 'Viktigt för pjäxans framåtlut; uppskattat.', 9),
  ('Alpint', 'deep_squat_score',      NULL, false, 2, 2, 3, 3, 3, 'ai', 'Förbunden bedömer knäböjstekniken före maxtest.', 10),
  ('Alpint', 'one_rm_kg',             'marklyft', true, 0.7, 1.1, 1.6, 2.1, 3, 'ai', 'Uppskattat.', 11),
  ('Alpint', 'pull_ups_reps',         NULL, false, 1, 4, 9, 15, 2, 'research', 'Elit: Alpine Canada seniormål K 16 / M 18. Lägre nivåer uppskattade.', 12),
  ('Alpint', 'sprint_20m_s',          NULL, false, 4.2, 3.7, 3.35, 3.1, 2, 'ai', 'Uppskattat; maxpoäng i US SkillsQuest är 2,8 s.', 13),
  -- CrossFit
  ('CrossFit', 'one_rm_kg',          'knäböj', true, 0.9, 1.4, 1.8, 2.2, 5, 'research', 'Elit: snittet på CrossFit Games 2022 per kroppsvikt. Lägre nivåer från strengthlevel.com.', 1),
  ('CrossFit', 'one_rm_kg',          'ryck', true, 0.5, 0.8, 1.05, 1.35, 5, 'research', 'Elit: Games 2022 (130 / 87 kg). Lägre nivåer från strengthlevel.com.', 2),
  ('CrossFit', 'one_rm_kg',          'stöt', true, 0.6, 1.0, 1.3, 1.7, 5, 'research', 'Elit: Games 2022 (160 / 108 kg). Lägre nivåer från strengthlevel.com.', 3),
  ('CrossFit', 'one_rm_kg',          'marklyft', true, 1.05, 1.65, 2.1, 2.5, 4, 'research', 'Elit: Games 2022 (241 / 163 kg). Lägre nivåer från strengthlevel.com.', 4),
  ('CrossFit', 'one_rm_kg',          'frivändning', true, 0.6, 0.95, 1.2, 1.5, 4, 'ai', 'Från strengthlevel.com; elit uppskattad till 0,9 × stöten.', 5),
  ('CrossFit', 'pull_ups_reps',      NULL, false, 1, 7, 14, 22, 4, 'ai', 'Strikta pull-ups; ingen publicerad nivådata, uppskattat.', 6),
  ('CrossFit', 'fran_s',             NULL, false, NULL, 290, 180, 120, 4, 'research', 'Percentiler från cirka 10 000 utövare (Mangine m.fl. 2018): median, 80:e och 90:e percentilen.', 7),
  ('CrossFit', 'row_2000m_s',        NULL, false, 555, 485, 445, 415, 4, 'research', 'Concept2-rankingen 2025, 30–39 år; nivågränserna uppskattade.', 8),
  ('CrossFit', 'grace_s',            NULL, false, NULL, 200, 125, 85, 3, 'research', 'Percentiler (Mangine m.fl. 2018): median, 80:e och 90:e percentilen.', 9),
  ('CrossFit', 'one_rm_kg',          'frontböj', true, 0.75, 1.1, 1.5, 1.85, 3, 'ai', 'Från strengthlevel.com; elit uppskattad till 0,85 × knäböjen.', 10),
  ('CrossFit', 'one_rm_kg',          'militärpress', true, 0.4, 0.6, 0.75, 0.9, 3, 'ai', 'Från strengthlevel.com.', 11),
  ('CrossFit', 'double_unders_reps', NULL, false, NULL, 20, 75, 150, 2, 'ai', 'Uppskattat.', 12),
  ('CrossFit', 'push_ups_reps',      NULL, false, 10, 25, 40, 55, 2, 'ai', 'Uppskattat.', 13),
  ('CrossFit', 'vo2max',             NULL, false, 35, 42, 50, 56, 2, 'ai', 'Uppskattat.', 14),
  -- Klättring (levels = grade bands)
  ('Klättring', 'max_hang_20mm_pct_bw',    NULL, false, 105, 125, 140, 165, 5, 'research', 'Power Company Climbing (600+ bedömningar, per V-grad) och Lattice Training (6 000+ klättrare). V0–V2 uppskattat.', 1),
  ('Klättring', 'finger_hang_s',           NULL, false, 15, 30, 46, 58, 4, 'research', 'Power Company Climbing: häng på 20 mm med kroppsvikt, per V-grad. V0–V2 uppskattat.', 2),
  ('Klättring', 'weighted_pull_up_pct_bw', NULL, false, 10, 35, 45, 60, 4, 'research', 'Power Company Climbing: pull-up med vikt, 1RM per V-grad. V0–V2 uppskattat.', 3),
  ('Klättring', 'pull_ups_reps',           NULL, false, 5, 11, 13, 17, 2, 'research', 'Power Company Climbing, per V-grad; stor skillnad mellan män och kvinnor.', 4),
  ('Klättring', 'high_knee_cm',            NULL, false, 65, 80, 90, 100, 2, 'ai', 'Ingen gradkopplad data hittad; rörlighet förklarar lite av klättergraden.', 5),
  ('Klättring', 'frog_hip_cm',             NULL, false, 35, 25, 18, 12, 1, 'ai', 'Ingen gradkopplad data hittad.', 6),
  ('Klättring', 'straight_leg_raise_deg',  NULL, false, 70, 80, 88, 95, 1, 'ai', 'Ingen gradkopplad data hittad.', 7),
  ('Klättring', 'overhead_reach_score',    NULL, false, 1, 2, 3, 3, 1, 'ai', 'Ingen gradkopplad data hittad.', 8),
  ('Klättring', 'knee_to_wall_cm',         NULL, false, 6, 8, 9, 10, 1, 'ai', 'Ingen gradkopplad data hittad.', 9)
),
levels (level, idx) AS (VALUES ('starter', 1), ('recreational', 2), ('competitive', 3), ('elite', 4)),
rows AS (
  SELECT t.*, l.level, l.idx,
         CASE l.idx WHEN 1 THEN t.l1 WHEN 2 THEN t.l2 WHEN 3 THEN t.l3 ELSE t.l4 END AS target
    FROM t CROSS JOIN levels l
)
INSERT INTO public.requirement_profile_items (profile_id, ability_key, exercise_id, per_body_weight, level, target_value, weight, source, source_note, status, sort)
SELECT p.id, r.ability_key, e.id, r.per_bw, r.level, r.target, r.weight, r.source, r.note, 'draft', r.n * 10 + r.idx
  FROM rows r
  JOIN public.requirement_profiles p ON p.kind = 'system' AND p.name = r.profile AND p.deleted_at IS NULL
  JOIN public.ability_catalog c ON c.key = r.ability_key
  LEFT JOIN LATERAL (
    SELECT x.id FROM public.exercises x
     WHERE r.lift IS NOT NULL AND x.org_id IS NULL AND x.deleted_at IS NULL AND lower(btrim(x.name)) = r.lift
     ORDER BY x.created_at LIMIT 1
  ) e ON true
 WHERE r.target IS NOT NULL
   AND (r.lift IS NULL OR e.id IS NOT NULL)
   AND NOT EXISTS (SELECT 1 FROM public.requirement_profile_items i WHERE i.profile_id = p.id AND i.level = r.level
                     AND i.ability_key = r.ability_key AND i.exercise_id IS NOT DISTINCT FROM e.id);
