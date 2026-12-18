# Lenus exercises vs our shared list — what is missing, what is uncertain, and how to import

Part of [`docs/LENUS-COMPARISON.md`](../LENUS-COMPARISON.md). Researched 2026-12-18, read-only, in
Erik's logged-in Lenus coach account (`eu.lenus.io` → Toolbox → Exercises) and against the
**production** shared exercise list of finsksisu.app (read through the MCP tools
`get_exercise_names` / `search_exercises`).

**Summary.** The Finsk Sisu team has **208 exercises of its own** in Lenus. Of these, 98 already
exist in our list, **45 are missing** and **65 are uncertain**: a
similar exercise of ours exists, but the variant may differ. Every missing one has a video in Lenus.
**5 of our exercises have no video, but their Lenus twin has one.** Lenus also stores
some exercise metadata that we don't have. **Nothing has been downloaded or imported yet. That
needs Erik's go** (see "Import plan" at the end).

Raw data (sanitized: no signed media URLs, no client data):
[`data/lenus-exercises.json`](data/lenus-exercises.json) has all 208 own Lenus exercises with every
field that was read. [`data/exercise-match.json`](data/exercise-match.json) has one match result
per Lenus exercise (`status` match | uncertain | missing, `how`, our id and names, `ours_has_video`).

---

## 1. Counts

| What | Count |
|---|---|
| Lenus exercises visible to the account (own + Lenus' global library) | 1523 |
| Lenus global library (`ownedByCoach: false`) | 1315 |
| The team's own exercises (`ownedByCoach: true`) | 208 (207 with video, 205 with image, 13 with an exercise note) |
| Global Lenus exercises the team customized (`hasCoachOverride`) | 0 |
| Our exercises (production shared list, 2026-12-18) | 291 (242 with video, 49 without) |
| Own Lenus → **matched** with ours | 98 (21 by exact name, 77 by hand) |
| Own Lenus → **uncertain** | 65 |
| Own Lenus → **missing** from ours | 45 (all with video in Lenus) |

Only the team's **own** exercises were compared. Lenus' global library (1315, generic
illustrations) is Lenus' own content and is not ours to copy.

**How the matching was done.** First a case- and punctuation-insensitive comparison of the Lenus
en/fi names with our sv/en/fi names. Then a manual pass over every remaining exercise: Finnish
names were read for meaning, with equipment and muscle data as tie-breakers. "Uncertain" means a
plausible counterpart exists, but the direction, equipment, one- vs two-sided, or full vs partial
range may differ. Watch the Lenus video before deciding.

**Duplicates inside Lenus.** Several own exercises in Lenus are duplicates of each other, for
example two "One arm press upper back on a bench", "Turkish Get Up" + "Turkish Get-Up", "Clean and
jerk" + "Rinnalleveto + ylöstyöntö", "Side lunge" + "Side Lunge", and "Bent-Over Lateral Raises" +
"Vipunostot sivulle etunojassa". So several Lenus rows can map to one exercise of ours. Our list
cannot have such duplicates, because names are unique.

**No per-exercise URL in Lenus.** Clicking a row opens an "Update Exercise" dialog on the list
page (`https://eu.lenus.io/dashboard/toolbox/exercises`). To find one, search its name there. The
Lenus id is given so that a later import can address it. Media live on
`user-uploads-production.eu.lenus.io` behind signed CloudFront URLs that expire. Only the media
**file id and extension** were recorded: mostly `.mov`, a few `.mp4`, with `.jpeg` posters.

---

## 2. The 45 team exercises missing from our list

"Level" is Lenus' `experienceLevel`: 1 = beginner, 2 = intermediate, 3 = advanced. In the
category column, `p` = primary and `s` = secondary muscle. Many own exercises carry the Finnish
name in both language fields; then the Finnish column says "(same)".

| # | Lenus name (en-US field) | Finnish name (fi-FI field) | Category (stimulus; equipment; muscles) | Level | Video | Lenus exercise id |
|---|---|---|---|---|---|---|
| 1 | Ball slam | Pallon heitto lattiaan | compound; eq: medicineBall | 1 | yes (mov) | `f708e0b8-5a82-11f1-bd6c-77e9097b9b1f` |
| 2 | Banded arm raises | Käsien viennit kuminauhalla 90 asteen kulmassa | isolation; eq: bands | 1 | yes (mov) | `c3b4992e-2cdc-11f1-bd3b-2fe9702b9bdd` |
| 3 | Board jump | Pituushyppy | compound; eq: none | 1 | yes (mov) | `f44761ae-5d1d-11f1-b9a9-977e11a0c4f9` |
| 4 | Box step up | Boksille askellus | compound; eq: dumbbell | 1 | yes (mov) | `674618aa-58fd-11f1-9b68-0b87c571d8e0` |
| 5 | Donkey Kicks | (same) | compound; eq: box | 1 | yes (mp4) | `33bdaa5c-2cd9-11f1-9672-0f28792e187e` |
| 6 | Dumbbell Y-raises | Y-nostot käsipainoilla | isolation; eq: dumbbell | 1 | yes (mov) | `f522204c-2cd9-11f1-82b7-13aced17067e` |
| 7 | Etureisikallistukset | (same) | compound; eq: none; muscles: quadriceps (p) | 1 | yes (mov) | `73738c68-8916-11f1-84c5-2b8c486715c8` |
| 8 | Hidas vatsarullaus | (same) | compound; eq: dumbbell; muscles: abdominis (p) | 1 | yes (mov) | `ea48ac76-6e25-11f1-9e5b-13553fbfc536` |
| 9 | Kuppipidossa potkut | (same) | compound; eq: none; muscles: abdominis (p) | 1 | yes (mov) | `4579bdc4-6e21-11f1-983f-5fcddad9ab54` |
| 10 | Pallon heitot lattiaan | (same) | compound; eq: medicineBall | 1 | yes (mov) | `772b296c-70aa-11f1-a2c7-4b3a38f0d4b3` |
| 11 | Pallon päällä lankussa kierrot | (same) | compound; eq: exerciseBall | 2 | yes (mov) | `f4b8a9f6-6d38-11f1-bd3e-2736b1d3ed58` |
| 12 | Pallon päällä lankussa kierrot jalka ilmassa | (same) | compound; eq: exerciseBall | 1 | yes (mov) | `af001240-6e0b-11f1-a052-ab86a5899d05` |
| 13 | Pallon päällä tuulilasinpyyhkijät | (same) | compound; eq: none; muscles: obliques (s), abdominis (p), erectorSpinae (s) | 1 | yes (mov) | `5c8192fa-6d39-11f1-9eab-db4db0562c8e` |
| 14 | Pienessä saksissa kyykky | (same) | compound; eq: kettleBell; muscles: gluteus (p), erectorSpinae (p) | 1 | yes (mov) | `f168bc64-add9-11f1-bb70-83722adf702d` |
| 15 | Pistol squat | Pistoolikyykky | compound; eq: none | 1 | yes (mov) | `cff524ae-5d1c-11f1-9582-03b5f69a3ae3` |
| 16 | Power clean and jerk split | Raakarive + riipusta raakarive + ylöstyöntö | compound; eq: barbell | 3 | yes (mov) | `20030f4a-70b1-11f1-ace0-a72b442b81c9` |
| 17 | Puolikkaassa salmiakissa lantionnostot | (same) | compound; eq: none | 1 | yes (mov) | `dd327df4-6e0d-11f1-b2a3-5b0e604f8114` |
| 18 | Päkiölle nousut polvet koukussa | (same) | compound; eq: none | 1 | yes (mov) | `7fd56acc-be99-11f1-8a01-bf51fe4982be` |
| 19 | Raaka rinnalleveto + raaka ylöstyöntö | (same) | compound; eq: barbell | 3 | yes (mov) | `9cdeac0c-99a8-11f1-8394-efe941e088e8` |
| 20 | Raakarive + vapu + ylöstyöntö | (same) | compound; eq: barbell | 3 | yes (mp4) | `40f73d16-e67c-11f1-ac96-1f4a9df477e3` |
| 21 | Raakarive maasta + riipusta polven alta + riipusta rive + ylöstyöntö | (same) | compound; eq: barbell | 3 | yes (mp4) | `15c88ff2-db62-11f1-b194-b7ad0129fd38` |
| 22 | Raakatempaus maasta + riipusta polven alta | (same) | compound; eq: barbell | 3 | yes (mov) | `fd73fb5a-ae69-11f1-beca-4f155889b5f3` |
| 23 | Renkaissa olkapään kierrot | (same) | compound; eq: rings; muscles: chest (s), deltoid (p) | 1 | yes (mov) | `c1efa41a-8913-11f1-acf9-6f5d63945db5` |
| 24 | Saksiin tiputus | (same) | compound; eq: none | 1 | yes (mov) | `1816c8b8-70ab-11f1-8b27-eb7b85ffcfa6` |
| 25 | Salmiakissa lantionnostot | (same) | compound; eq: none | 1 | yes (mov) | `ede7c8d2-6e0a-11f1-af4e-93927852400c` |
| 26 | Seated Hip Flexor Lift Over | Istuen lonkankoukistaja nostot | compound; eq: none | 1 | yes (mov) | `7402346a-2cda-11f1-856f-ff04e3f95404` |
| 27 | Selinmakuulla käsien viennit kepillä | (same) | compound; eq: none | 1 | yes (mov) | `b0705312-878b-11f1-9e91-3f72886803af` |
| 28 | Side lunge strech | Sivulle lonkan avaus venytys | compound; eq: kettleBell | 1 | yes (mov) | `397d500c-5a81-11f1-b5a7-7ffd1756c13c` |
| 29 | Side plank switches | Sivulankussa puolenvaihto | compound; eq: none; muscles: obliques (p), abdominis (s) | 1 | yes (mov) | `ced0d1e0-5835-11f1-a6bb-4b093baad3eb` |
| 30 | Side Plank with Leg Swings | Kylkilankussa jalan viennit eteen-taakse | compound; eq: none | 1 | yes (mov) | `a748c612-2ce0-11f1-918e-bf3b42a56559` |
| 31 | Single-Leg Butterfly Glute Bridge | Yhden jalan lantionnosto salmiakissa | compound; eq: none | 1 | yes (mov) | `346b4fa0-2ce7-11f1-b5a6-4f115bd1cf7f` |
| 32 | Slow pull snatch | Hitaan vedon tempaus | compound; eq: barbell | 3 | yes (mov) | `8598f046-70b0-11f1-818d-0f2e00f5de9d` |
| 33 | Snatch balance | Tempauksen allemeno | compound; eq: barbell | 2 | yes (mov) | `07e8e246-ecfc-11f1-a894-37cf424a4dc4` |
| 34 | Snatch pull | Tempausveto | compound; eq: barbell | 2 | yes (mov) | `0f1bfa88-adb6-11f1-8aa4-2f23176a5267` |
| 35 | Snatch with pause above the knee | Tempaus pysäytys polven päällä | compound; eq: barbell | 3 | yes (mov) | `9f8285e8-e2b7-11f1-bfcb-bfa741ac2720` |
| 36 | Split Drop | Tiputus askelkyykkyyn | compound; eq: none | 1 | yes (mov) | `908ce69c-5a80-11f1-a56f-2f3fa273f7e7` |
| 37 | Split jerk | Ylöstyöntö telineestä/pukeilta | compound; eq: barbell | 3 | yes (mov) | `20576abc-ecfe-11f1-8e61-5f4779f9ca66` |
| 38 | Stability Ball Windshield Wipers | Jumppapallon päällä selin jalan kierrot | compound; eq: exerciseBall | 2 | yes (mov) | `fd9a67e2-2cdf-11f1-814c-53a56bca1b1e` |
| 39 | Tempaus nivusilta | (same) | compound; eq: barbell | 3 | yes (mov) | `92067bca-891d-11f1-b4da-87e1f30f0937` |
| 40 | Two-Foot Hurdle Hops | Esteen yli hypyt tasajalkaa | compound; eq: none | 2 | yes (mov) | `d7c7933e-2cdd-11f1-8ba5-7f1f8ea05bd5` |
| 41 | Työntömave + riipusta polven alta rive + ylöstyöntö | (same) | compound; eq: barbell | 3 | yes (mov) | `22f96ade-adb8-11f1-a921-3f6d99ddf3b0` |
| 42 | Työntöveto | (same) | compound; eq: barbell | 3 | yes (mov) | `94d68cce-db65-11f1-878a-bfb219aa831a` |
| 43 | Voimatempaus maasta + riipusta polven alta + valakyykky | (same) | compound; eq: barbell | 3 | yes (mov) | `bb1f4b30-db67-11f1-8fbb-47003bee2fa5` |
| 44 | Wall sit calf raises | Seinäistunnassa päkiöille nousut | isolation; eq: none | 1 | yes (mov) | `19a137fc-5a82-11f1-9470-b3c1c6588645` |
| 45 | Y-nostot kepillä | (same) | compound; eq: none | 1 | yes (mov) | `49df70c2-40a2-11f1-b5c2-0f0e0c553d1e` |

**Notable groups.**
- Olympic-lifting technique variants and complexes: snatch balance, snatch pull, slow-pull snatch,
  snatch with a pause above the knee, split jerk, hip snatch ("Tempaus nivusilta"), and several
  clean and snatch complexes.
- Stability-ball plank variants and butterfly ("salmiakki") glute bridges.
- Side-plank variants, med-ball slams, calf raises.
- Broad jump, box step-up, pistol squat, hurdle hops.

The Olympic complexes are sequences ("A + B + C"). In our model, a complex is one exercise with
one name. That is fine, because Lenus does the same, but each needs a Swedish name.

---

## 3. The 65 uncertain matches

"Why uncertain" is a reading of the names (Finnish read for meaning), not of the videos. Jimmy or
Erik should glance at the Lenus video and decide one of three things: **same** (map it), **new**
(import as its own exercise), or **variant** (import with a clearly different Swedish name).

| # | Lenus name (en-US) | Finnish name | Closest of ours (en / sv) | Ours video | Lenus video | Why uncertain |
|---|---|---|---|---|---|---|
| 1 | Aktiivinen etureiden ojennus + venytys | (same) | Half-kneeling banded hip flexor and quad stretch / Halvknästående höftböjar- och lårstretch med gummiband | yes | yes | Lenus = an active quad extension plus a stretch; ours is a banded, mostly static stretch. |
| 2 | Alaspäin katsova koira lankussa | (same) | Forearm plank to pike (dolphin plank) / Planka till pike på underarmarna | yes | yes | Plank to downward dog on the hands; ours is on the forearms (dolphin). |
| 3 | Allemeno kyykkyyn käsipainoilla | (same) | Dumbbell press to overhead squat / Press till overhead squat med hantlar | yes | yes | Lenus = dropping under into a squat (snatch-style); ours = press, then squat. |
| 4 | Arnold Press | (same) | Standing alternating Arnold press / Stående växelvis Arnold press | yes | yes | Ours is standing and alternating; Lenus probably both arms together. |
| 5 | Askelkyykky eteenpäin kahvakuula eturäkissä | (same) | Alternating reverse lunge with single kettlebell front rack / Omvänt utfallssteg med kettlebell i frontposition | yes | yes | Forward lunge in Lenus; ours steps backwards (reverse lunge). |
| 6 | Askelkyykky korokkeella | (same) | Deficit split squat (both feet on steps) with kettlebell / Utfallsböj från step-brädor (deficit) med kettlebell | yes | yes | A lunge from a step in Lenus; ours is a deficit split squat on two steps. |
| 7 | B-Stance Deadlift | Maastaveto pienessä saksessa | Single-arm dumbbell B-stance RDL / B-stance marklyft med en hantel | yes | yes | Equipment unclear (barbell or two dumbbells?); ours is one dumbbell, RDL. |
| 8 | Backward Bear Crawl | Taaksepäin konttaus polvet ilmassa | Bear crawl / Björnkrypning | yes | yes | Lenus crawls backwards; ours is the forward bear crawl. |
| 9 | Bent-Over Row | Kulmasoutu | Alternating bent-over dumbbell row / Växelvis framåtböjd hantelrodd | yes | yes | Equipment not stated in Lenus; ours is alternating dumbbells (we also have barbell rows). |
| 10 | Copenhagen 90-90 plank | Kööpenhaminalainen 90-90 lankku | Copenhagen plank / Köpenhamnsplanka | yes | yes | The bent-knee 90-90 regression; ours is the long-lever Copenhagen plank. |
| 11 | Dips with resistance band | Dipit kuminauhalla | Box-assisted parallel bar dips / Dips med fötterna på låda | yes | yes | Band-assisted in Lenus; ours is assisted with the feet on a box. |
| 12 | Hip airplane with resistance band | Kuminauhalla lentokone | Weighted hip airplane (kettlebell) / Hip airplane med kettlebell | yes | yes | Band in Lenus; ours holds a kettlebell. |
| 13 | Jumppapallon päällä lankussa kierrot jalalla | (same) | Stability ball plank with leg lift / Planka med fötterna på pilatesboll och benlyft | yes | yes | Leg circles/rotations on the ball; ours lifts the leg. |
| 14 | Kepin nostot selän takana | (same) | Bent-over shoulder extension with dowel / Framåtlutad axelextension med stav | yes | yes | Stick raises behind the back; position (standing vs bent-over) may differ from ours. |
| 15 | Kierrosta etujalka boksille | (same) | Front-foot-elevated split squat with kettlebell rotation / Utfallsböj med upphöjd framfot och rotation med kettlebell | yes | yes | Probably the same movement; the load may differ. |
| 16 | Kierrot kahvakuula suorilla käsillä | (same) | Kettlebell core / Kettlebell core | no | no | Ours is a generic "Kettlebell core" entry; Lenus is a specific straight-arm rotation. |
| 17 | Kierrot kuminauhalla toispolviseisonnassa | (same) | Half-kneeling band pull-apart with rotation / Halvknästående pull-apart med rotation | yes | yes | A band rotation; ours is a pull-apart with rotation. |
| 18 | Kiertopaiskaus | (same) | Rotational medicine ball wall throw / Rotationskast med medicinboll mot vägg | yes | yes | Target unclear (wall or floor); ours throws against a wall. |
| 19 | Korkeat saksihypyt | (same) | Scissor hops (alternating split hops) / Saxhopp | yes | yes | Lenus stresses height ("high"); ours is a plain scissor hop. |
| 20 | Kulmasoutu jalat peräkkäin | (same) | Bent-over barbell row with band pull / Skivstångsrodd med gummibandsdrag | yes | yes | Staggered-stance row in Lenus; ours adds a band pull to a barbell row. |
| 21 | Kulmasoutu penkin päällä | (same) | Bird dog dumbbell row on bench / Fågelhundsrodd med hantel på bänk | yes | yes | Supported row on a bench; ours is a bird-dog row on a bench. |
| 22 | Kuminauhalla kierto toispolviseisonnassa | (same) | Half-kneeling single-arm band press with rotation / Halvknästående enarms bandpress med rotation | yes | yes | A band rotation; ours is a single-arm press with rotation. |
| 23 | Kyljellään jalkojen nostot | (same) | Side-lying clamshell with straight bottom leg / Sidoliggande mussla med rakt underben | yes | yes | Side-lying leg raises; ours is a clamshell variant. |
| 24 | Kyykyssä käsipainopunnerrus | (same) | Dumbbell press to overhead squat / Press till overhead squat med hantlar | yes | yes | Pressing while holding the squat; ours presses, then squats. |
| 25 | Käsipainopito + kierto | (same) | Supine roll with vertical dumbbell hold / Liggande rullning med rak arm och hantel | yes | yes | Dumbbell hold with rotation; ours is a supine roll with a vertical dumbbell. |
| 26 | Landmine Lunges | Landmine askelkyykyt | Landmine reverse lunge to knee drive / Omvänt utfallssteg med landmine och knäuppdrag | yes | yes | Ours adds a knee drive. |
| 27 | Landmine press | (same) | Split-stance single-arm landmine press / Enarms landmine press i splitstående | yes | yes | Ours is split stance and single-arm; Lenus stance unknown. |
| 28 | Landminen lantionnosto yhdellä jalalla | (same) | Single-leg barbell glute bridge / Enbens höftlyft med skivstång | yes | yes | Landmine-loaded in Lenus; ours is barbell-loaded. |
| 29 | Lantionnostot jalat pallon päällä | (same) | Straight-leg stability ball bridge / Höftlyft med raka ben på pilatesboll | yes | yes | Leg position (straight vs bent) unknown; ours is straight-leg. |
| 30 | Lonkankoukistaja venytys + kierto | (same) | Lunge stretch with thoracic rotation / Utfallsstretch med bröstryggsrotation | yes | yes | Probably the same idea; the rotation may be different. |
| 31 | Mixed Grip Lat Pulldown | Ristiotteella ylätalja | Lat pulldown / Latsdrag | yes | yes | Grip differs (mixed); ours is the plain pulldown. |
| 32 | Negative pull up | Negatiivinen leuanveto | Eccentric (negative) chin-up / Negativa chins | yes | yes | Grip: pull-up (pronated) vs our chin-up (supinated). |
| 33 | Nilkkahypyt kuminauhalla | (same) | Pogo jumps / Pogohopp | yes | yes | Band-resisted/assisted ankle hops; ours are plain pogo jumps. |
| 34 | Niskan takaa vauhtipunnerrus | (same) | Behind-the-neck push jerk / Push jerk bakom nacken | yes | yes | Push press (no dip under) vs our push jerk; both behind the neck. |
| 35 | Nordic hamstring curls | (same) | Partial-range Nordic hamstring curl (to 45°) / Nordic hamstring curl, delrörelse 45° | yes | yes | Full range in Lenus; ours is partial (to 45°). |
| 36 | One arm press upper back on a bench | Yhden käden punnerrus yläselkä penkillä | Single-leg hip thrust with dumbbell press / Enbens höftlyft med hantelpress | yes | yes | Lenus is a one-arm press in a bridge; ours is single-leg hip thrust with a press. Lenus has this exercise twice. |
| 37 | One arm press upper back on a bench | Yhden käden punnerrus yläselkä penkillä | Single-leg hip thrust with dumbbell press / Enbens höftlyft med hantelpress | yes | yes | Lenus is a one-arm press in a bridge; ours is single-leg hip thrust with a press. Lenus has this exercise twice. |
| 38 | Pito + kulmasoutu | (same) | Bent-over single-arm kettlebell row / Framåtböjd enarms kettlebellrodd | yes | yes | A hold combined with the row; ours is a plain single-arm row. |
| 39 | Punnerrus ja käden sivulle vienti | (same) | Wall push-up with lateral arm reach / Armhävning mot vägg med armen ut åt sidan | yes | yes | Floor push-up probably; ours is against a wall. |
| 40 | Push press in split | Saksissa vauhtipunnerrus | Barbell push press / Push press | yes | yes | Split stance; ours is the standard push press. |
| 41 | Resistance Band Bent-Over Row | Kulmasoutu kuminauhavedolla | Bent-over barbell row with band pull / Skivstångsrodd med gummibandsdrag | yes | yes | Band only in Lenus; ours is a barbell row with an added band pull. |
| 42 | Ring Push-Ups | Punnerrus renkaissa | Suspension trainer push-up (TRX push-up) / Armhävning i TRX-band | yes | yes | Rings vs our TRX straps. |
| 43 | Romanian deadlift | Suorinjaloin maastaveto | Dumbbell Romanian deadlift / Rumänsk marklyft med hantlar | yes | yes | Barbell probably; ours is dumbbells. |
| 44 | Shoulder Internal Rotation with Resistance Band | Olkapään sisäkierto kuminauhalla | Standing band internal rotation / Stående inåtrotation med gummiband | yes | yes | Body position unknown; ours is standing. |
| 45 | Side lunde with twist | Sivuaskelkyykky paino ristikädessä | Lateral lunge with kettlebell wood chop / Sidoutfall med kettlebell-vedhuggare | yes | yes | Cross-body weight twist; ours is a kettlebell wood chop. |
| 46 | Side plank | Sivulankku | Straight-arm side plank / Sidoplanka på rak arm | yes | yes | Forearm side plank probably; ours is on a straight arm. |
| 47 | SIngle hand KB swing | Yhden käden kahvakuulaheilautus | Single-arm diagonal kettlebell swing / Diagonal enarms kettlebellsving | yes | yes | Straight swing in Lenus; ours swings diagonally. |
| 48 | Single-Leg Hurdle Jumps | Yhden jalan hypyt esteen yli | Single-leg forward hops / Enbenshopp framåt | yes | yes | Over a hurdle; ours hops forward without one. |
| 49 | Single-Leg Jump with Stick | Yhden jalan hyppy pysäytyksellä | Single-leg 180-degree hop with stick landing / Enbenshopp med halvvarv | yes | yes | Stick landing without rotation; ours adds a half turn. |
| 50 | Single-Leg Seated Lean Back | Yhden jalan kallistukset penkillä | Seated lean-back rotation with overhead reach / Sittande rotation med armsträck uppåt | yes | yes | Single-leg lean back on a bench; ours rotates with an overhead reach. |
| 51 | Sisäkierto kuminauhalla | (same) | Standing band internal rotation / Stående inåtrotation med gummiband | yes | yes | Body position unknown; ours is standing. |
| 52 | Stability Ball Back Plank with Alternating Leg Taps | Jalat jumppapallon päällä jalan viennit | Stability ball plank with leg lift / Planka med fötterna på pilatesboll och benlyft | yes | yes | Back plank with leg taps; ours is a front plank with a leg lift. |
| 53 | Stability Ball Plank with Leg Rotations | Jumppapallon päällä lankussa aukikierrot jalalla | Stability ball plank with leg lift / Planka med fötterna på pilatesboll och benlyft | yes | yes | Leg rotations; ours lifts the leg. |
| 54 | Stability Ball Plank with Toe Taps | Pallon päällä kosketukset lattiaan | Stability ball plank with leg lift / Planka med fötterna på pilatesboll och benlyft | yes | yes | Toe taps to the floor; ours lifts the leg. |
| 55 | Sumo Deadlift with Dumbbells | Sumo maastaveto käsipainoilla | Deficit dumbbell sumo deadlift / Sumomarklyft med hantlar på upphöjning | yes | yes | Ours is from a deficit. |
| 56 | Taakse askelkyykky maljapidolla | (same) | Goblet slider reverse lunge / Omvänt utfallssteg med glidplatta och gobletgrepp | yes | yes | Ours uses a slider. |
| 57 | Takareisirullaus jumppapallolla | (same) | Stability ball hamstring curl with hip lift / Bencurl på pilatesboll med höftlyft | yes | yes | Probably the same; ours adds a hip lift. |
| 58 | Toispolviseisonnassa vienti eteen | (same) | Half-kneeling Pallof press / Halvknästående Pallof press | yes | yes | Probably our Pallof press; confirm on the video. |
| 59 | Turkish Get Up | (same) | Half Turkish get-up (floor to high bridge) / Halv Turkish get-up (till höftlyft) | yes | yes | Full get-up in Lenus; ours is the half get-up. Lenus has it twice. |
| 60 | Turkish Get-Up | Turkkilainen ylösnousu | Half Turkish get-up (floor to high bridge) / Halv Turkish get-up (till höftlyft) | yes | yes | Full get-up in Lenus; ours is the half get-up. Lenus has it twice. |
| 61 | Tuulimylly saksissa | (same) | Rear-foot-elevated dumbbell windmill / Windmill med hantel och bakre foten upphöjd | yes | yes | Split-stance windmill; ours elevates the rear foot. |
| 62 | V-pidossa käsien viennit | (same) | V-sit hold / V-sittning | yes | yes | Arm movements in the V-hold; ours is the static hold. |
| 63 | Walking Lunge with Single Dumbbell | Askelkyykkykävely eteenpäin yhdellä käsipainolla | Dumbbell walking lunge / Gående utfallssteg med hantlar | yes | yes | One dumbbell vs our two. |
| 64 | Wall Hip Flexor March | Lonkankoukistaja marssi seinää vasten | Banded hip flexor march with hands on a box / Höftböjarmarsch med gummiband mot låda | yes | yes | Against a wall; ours is banded with the hands on a box. |
| 65 | Yhden jalan maastaveto käsipaino etujalan puolella | (same) | Supported single-leg dumbbell Romanian deadlift / Enbens rumänsk marklyft med hantel och stöd | yes | yes | Dumbbell on the standing-leg side, unsupported; ours is supported. |

---

## 4. Our exercises without a video where Lenus has one (5)

Verified against `data/exercise-match.json` (status `match`, `ours_has_video: false`) and
`data/lenus-exercises.json` (`hasVideo: true`). "Clean and jerk" is matched by two Lenus rows.

| Ours (en / sv) | Our exercise id | Lenus counterpart(s) (en / fi) | Lenus exercise id(s) | Lenus video |
|---|---|---|---|---|
| Bench press / Bänkpress | `7a3c1e00-1217-4000-8000-000000000007` | Bench press / Penkkipunnerrus | `09440620-e676-11f1-89cd-13af5359455c` | yes (mov) |
| Burpees / Burpees | `7a3c1e00-1217-4000-8000-000000000001` | Burpee / Burpee | `54569c5a-5d1d-11f1-a197-1fa5d4652884` | yes (mov) |
| Clean and jerk / Stöt | `7a3c1e00-1218-4000-8000-000000000003` | Clean and jerk / Rinnalleveto + ylöstyöntö; Rinnalleveto + ylöstyöntö / Rinnalleveto + ylöstyöntö | `4cb74bbc-e2b9-11f1-8e6e-3fd5c7932753`, `e4678e54-891d-11f1-ae1d-8bbaed9db1fe` | yes (mp4), yes (mov) |
| Seated Arnold press / Sittande Arnold press | `b827ec55-13bb-4ae4-a200-41bb2ea0257a` | Seated Arnold Press / Istuen Arnold Press | `210263ec-2ce0-11f1-acc4-6b551e6b3794` | yes (mov) |
| Strict press / Militärpress | `7a3c1e00-1218-4000-8000-000000000004` | Strict press / Pystypunnerrus | `1b2b083a-5d1d-11f1-a8ba-13b356b5f6b5` | yes (mov) |

One uncertain row also lacks video on both sides: "Kierrot kahvakuula suorilla käsillä" vs our
generic "Kettlebell core". Neither has a video.

**Caveat.** Only the account that added an exercise may change its media (`canEditExercise()`,
`server/exercise/update.ts`, `server/exercise/media.ts`). Our ids `7a3c1e00-…` look like
seeded rows. Find out who `created_by` is before planning to attach a video to them. If it is not
Erik's account, the upload has to come from the account that owns the row. Don't add a second path
around the rule.

---

## 5. Lenus exercise metadata we don't have

These are the fields on a Lenus exercise: the list query `exercisesByCoach` plus the "Update
Exercise" dialog (shot `ex-exercise-detail-dialog.jpg`).

| Lenus field | Values seen on the 208 own exercises | Ours today |
|---|---|---|
| `i18ns` (name per locale) | en-US + fi-FI on all 208 | sv (source) + `name_en` + `translations` (en/fi). Equivalent or better. |
| `defaultNote` ("Exercise Note", a coach cue shown to the athlete) | 13 of 208, in Finnish | `description` (≤4000) does this job. No separate short "cue" field. |
| `stimulus` | compound / isolation | **missing** (`movement_pattern` is a different axis) |
| `experienceLevel` | 1 beginner (170), 2 intermediate (20), 3 advanced (18) | **missing** |
| `locations` | gym (208), home (119), outdoor (84), multi-select | **missing** |
| `equipment` | dumbbell 43, barbell 35, bands 27, kettleBell 23, box 13, exerciseBall 13, bench 10, medicineBall 5, plate 3, pullupBar 3, rings 3, machine 2, dipBars 1 | `equipment`, a closed list of 15: barbell, dumbbell, kettlebell, bodyweight, machine, cable, band, sled, bike, rower, ski_erg, trx, box, medicine_ball, other. **No** bench, plate, exercise ball, rings, pull-up bar or dip bars; those become `other`. |
| `injuries` (contraindications) | shoulder 78, knee 62, elbow 58, lowerBack 58, wrist 51, back 50, abs 27 | **missing** |
| `muscleGroupStimuli` (per muscle: primary / secondary) | filled on only 23 own exercises | `primary_muscles` / `secondary_muscles`: free-text tag lists, so similar. Lenus' filter uses a fixed muscle vocabulary; ours is free text. |
| `alternativeExercises` | empty on all own exercises | **missing**. We do have "swap exercise" in a running session, but no stored alternatives. |
| `type` (tracking type) | "none" on all own exercises | `load_type`: weight / bodyweight / time / distance / reps_only. Richer, and it drives the builder's defaults. |
| `image` + `video` (coach media) | 207 video, 205 image | `media.image` + `media.video` (uploaded, signed 1 h) and `video_url` |
| `isFavourite`, `inUse` | per coach | no favourite exercises (favourites exist for workouts only). "In use" is enforced (an exercise in use cannot be deleted) but not shown as a flag. |

Lenus' library filter (see the main doc) uses equipment (33 values), major and minor muscle
groups, "only own" and "has video". Our gallery filter has load type, equipment, video
present/missing, movement-pattern pills, and search in every language.

---

## 6. Import plan (not started — needs Erik's go)

**State on 2026-12-18:** nothing has been downloaded from Lenus and nothing has been imported or
changed in our list. This section is the plan for when Erik says go.

### 6.1 Who gets the files
- The videos are the team's own recordings (Jimmy and the team), stored in Lenus. **Erik or Jimmy
  export or download them from Lenus themselves**, or give an explicit go for Claude to fetch them
  from the logged-in Lenus session. Lenus' media URLs are signed and expire, so they cannot be
  stored or fetched later from this document.
- Lenus' **global** library (1315 generic exercises with Lenus' illustrations) is **not** imported.
  It is Lenus' content.
- Put the downloaded files outside the repo, e.g.
  `/Users/erikwennberg/Desktop/Project-jimmy-training-app/gitignored/lenus-comparison/media/`, one
  file per Lenus id (`<lenus_id>.mov`). The repo is public.

### 6.2 Decide the list
1. The **45 missing** exercises → import all, unless Jimmy drops some.
2. The **65 uncertain** → Jimmy or Erik decides same / new / variant per row (§3).
   "Same" rows import nothing (maybe a better video, see 4). "New" and "variant" rows are imported
   like the missing ones.
3. The Lenus-internal duplicates (§1) → import once.
4. The **5 of ours without video** (§4) → attach the Lenus video to our existing row.
   Mind the `canEditExercise()` caveat.

### 6.3 Add them through the ONE engine — never a second path
For every exercise to import:
1. **Dedupe first.** Names are unique case-insensitively on the Swedish `name` only
   (`findExerciseByName`, `server/exercise/create.ts`). So call `search_exercises` (MCP) or
   `GET /api/v1/exercises?q=` with the Swedish, English **and** Finnish names. Search covers every
   language. If anything matches, stop and map to it.
2. **Create** with MCP `add_exercise` = `POST /api/v1/exercises` → `createExercise()`. It is
   get-or-create, so a second run is harmless. The fields are:
   - `name`: a **Swedish** name. It must be written, because Lenus has only en/fi, and many of
     these are Finnish in both fields. Check it against `app/src/locales/GLOSSARY.md`.
   - `name_en` and `translations.fi.name`: from Lenus `names`.
   - `description`: from Lenus `exerciseNote` when present (13 have one, in Finnish → translate,
     keep the Finnish in `translations.fi.description`).
   - `equipment`: mapped as barbell→barbell, dumbbell→dumbbell, kettleBell→kettlebell, bands→band,
     box→box, medicineBall→medicine_ball, machine→machine, none→bodyweight, and
     exerciseBall/bench/plate/rings/pullupBar/dipBars→other.
   - `movement_pattern` and `load_type`: chosen per exercise. Lenus has nothing equivalent; its
     `type` is "none" everywhere.
   - `primary_muscles` / `secondary_muscles`: from `muscleGroupStimuli` where filled.
3. **Upload the media** with `PUT /api/v1/exercises/:id/media/video` and `…/media/image` (raw
   bytes). The MCP `api_request` tool can call these. They go through `setExerciseMedia()`
   (`server/exercise/media.ts`), the same engine as the app's
   `PUT /api/exercises/:orgId/:exerciseId/media/:kind`. The engine identifies files by their bytes:
   MP4/MOV/WebM ≤ 50 MB for video, and JPEG/PNG/WebP ≤ 8 MB for images. Lenus' `.mov` files pass
   (QuickTime `ftyp qt  `). An H.264 MP4 plays everywhere, though, so it is worth checking that a
   `.mov` plays in Chrome or Android before uploading, and converting **on the computer** (never in
   the Worker) if not.
4. **Check after the run.** `GET /api/v1/exercises?has_video=false` should no longer list the
   imported ones. Spot-check five in the app gallery.

Rules this plan must keep (CLAUDE.md): exercises are ONE shared list (`org_id NULL`); every write
goes through the engine functions (no SQL inserts, no Storage uploads around the route); media is
validated by `server/media/engine.ts`; the importing account becomes `created_by` and is the only
one that may later edit the row.

### 6.4 Open decisions for Erik / Jimmy
- Go or no-go, and who downloads the videos.
- Which uncertain rows are same / new / variant.
- Swedish names for the Finnish-only exercises: Claude can propose them, and Jimmy checks them.
- Whether to add the metadata we lack (level, location, contraindications, stimulus) as new
  exercise fields. That is a separate product decision with its own migration, `/api/v1` route and
  MCP tool. It is not part of the import.
