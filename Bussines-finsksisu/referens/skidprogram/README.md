# Skidprogrammet — the Finsk Sisu × Skata Sweden working document

> **What this is:** the ski-training program Erik and Jimmy are developing together — the first
> real product AND the clearest evidence of how advanced Jimmy wants to be able to *program*
> (RIR/RPE per set, load as % of a rep max, top-set + back-off waves, session-number-based
> progression, A/B alternation, blocks reused across workouts). It is the working document, not a
> finished product. Read it for two reasons: (1) product context — what will be sold; (2) build
> context — what the app's prescription model and program editor must be able to express.
>
> **Source:** a Google Sheets workbook exported to HTML, copied verbatim into
> [`source/`](source/) (also still in the repo as `Tränningsprogram/Finsksisu x SkataSweden/` — Erik's live
> copy; this folder is the frozen reference). Transcribed 2026-08-17 by Claude; Swedish kept as
> written (including typos), because the wording IS the product voice.

---

## 1. The two programs

| Sheet | Program | Who it's for | Status |
|---|---|---|---|
| `Mest Användar vänligt` (+ `Kopia av …` with `(BLOCK)` markers, + `Orginal tanken av …`) | **The generic ski program — "most user-friendly"** | Anyone who skis and wants a season-prep program that is easy to follow: 4 workouts, cycled | **Fairly finished** (Erik: "rätt klart") |
| `Friåkaren som vill vara mer freestyle` | **The freerider — freestyle / off-piste niche program** | The freeride/freestyle skier: 6 workouts + bonus + core; adds body control (slackline, trampoline, ramp, tricking), heavier strength waves and a 12-week conditioning periodisation | Working draft — "the hottest niche right now" |
| `Slackline Pass` | A slackline skills session (used by the freerider program) | | Draft |
| `Blad3` | The taxonomy of training types the programs draw from | | Reference |
| `Blad8` / `Blad9` / `Blad10` | **UI sketches of the app**: "How to create workouts", "Create a workout", "Create a program" | | Design input (§4) |
| `Blad5`–`7` | empty | | |

Recurring conventions across both programs (this is the *grammar* the app must speak):

- **"Pass 1 … Pass 8"** — progression is indexed by *session number of that workout*, not by
  calendar week. Workout 1's 8th performance has its own prescription regardless of when it
  happens. Jimmy's note in cell A7: *"Byta övning efter x antal veckor. efter 8 pass typ"* —
  swap exercises after ~8 sessions.
- **A / B variants** — a workout carries two variants (e.g. plyo A vs B, interval A vs B) and a
  fixed order of which variant each session uses: `Pass 1: A, Pass 2: A, Pass 3: B, Pass 4: A,
  Pass 5: B, Pass 6: B, Pass 7: A, Pass 8: B`.
- **Warm-ups are named blocks** ("Uppvärmning A", "Uppvärmning B", "Uppvärmning C ~13 min") reused
  by reference across workouts and programs.
- **Load is expressed relative to ability**, never as absolute kg: `85-87% av 3 RM`, `~70%`,
  `RPE 8`, `RIR 2,2,1` (per round), `60-70% av max puls`, `@ 75%` of effort for intervals.
- **Free-choice modality** for conditioning: *"Intervall träning utförs på vallfritt sätt —
  Cykling/Löpning/Rodd/AirBike/Simning/Längdskidor"* — the prescription is the interval structure,
  the athlete picks the machine.
- **Optional extras**: "Bonus Pass" (30–120 min at 60–70 % max HR), TRX, core pass — offered, not
  scheduled.
- **External reference material** cited inline: *NSCA Training Load Chart.pdf* (for %-of-RM ↔
  reps), "Top 10 Plyometric Exercises For Athletes" (a video/list).

---

## 2. Program A — "Mest Användar vänligt" (the generic ski program)

Structure: **4 workouts (Träning 1–4)**, each performed ~8 times ("Pass 1–8"), plus warm-up
blocks A and B, plus an optional Bonus Pass. Column A note: *"Byta övning efter x antal veckor.
efter 8 pass typ"*.

### Warm-up blocks

**Uppvärmning A** (all four workouts): *Uppvärmning Rodd/Airbike/Cykel/Löpning — 10 x 45 sekunder
lätt + 15 sekunder snabbare — 10 minuter.* (The "Orginal tanken" version had *Alternativ 1* = this
and *Alternativ 2* = Speedladder.)

**Uppvärmning B** (a circuit, all four workouts):
```
45 sek Jägarvila
5 Höfftlyfts gång
5 Armhävningar
45 sek Jägarvila
5+5 Curtsy lunge
30 sek Planka
45 sek Jägarvila
5+5 Kossack knäböj
5 Grodhopp
45 sek Jägarvila
5+5 Höftlyft march
5+5 Skridsko hopp
45 sek Jägarvila
```

**Bonus Pass** (optional): *För den som önskar träna kondition lite mer kan med fördel lägga in ett
pass, mer eller mindre regelbundet på 30-120 min i 60-70% av max puls.
Cykling/Löpning/Rodd/AirBike/Simning/Längdskidor.*

### Träning 1 — plyometrics + intervals (warm-up A och B)

*Top 10 Plyometric Exercises For Athletes*
- A. 1 varv 6 hopp av varje. Enbens hopp 3+3
- B. 1 varv 8 hopp av varje. Enbens hopp 4+4
- Variant order: Pass 1: A · 2: A · 3: B · 4: A · 5: B · 6: B · 7: A · 8: B

*Intervall träning\**
- A. 4 x 2 minuter hårt, 4 minuter lätt
- B. 4 x 2 minuter hårt, 3,5 minuter lätt
- Same A/B order as above. *\*Intervall träning utförs på vallfritt sätt —
  Cykling/Löpning/Rodd/AirBike/Simning/Längdskidor.*

### Träning 2 — squat strength (generell uppvärmning A och B)

*Knäböj — Stegra vikten genom flera uppvärmningsset. Tills du uppnår träningsvikten; 85-87% av
3 RM. \*NSCA Training Load Chart.pdf. Se till att vila tillräckligt länge för att alltid klara
nästa set.*

| Session | Sets × reps |
|---|---|
| Pass 1 | 6x2 |
| Pass 2 | 6x4 |
| Pass 3 | 6x2 |
| Pass 4 | 6x5 |
| Pass 5 | 6x2 |
| Pass 6 | 6x6 |
| Pass 7 | 6x2 |
| Pass 8 | **Utför ett test på 3RM** |

Then: *3 varv landmine + B stance deadlift.*

### Träning 3 — core + intervals (uppvärmning B)

*Disco Core* (a core routine, referenced by name), then Uppvärmning A, then *Intervall träning\**:
- A. 7 x 30 sekunder hårt, 3 min lätt
- B. 7 x 30 sekunder hårt, 2,5 min lätt
- Variant order: Pass 1: A · 2: A · 3: B · 4: A · 5: B · 6: B · 7: A · 8: B

### Träning 4 — upper body / hypertrophy circuit with RIR (generell uppvärmning A och B)

*Kontrollerat tempo på övningarna.* Four supersets, **3 varv** each:
- A2. Lat pulldown to chest · A3. Alternating Arnold Press KB
- B1. Ball plank on elbows, max for 45 sec · B2. Leg curl 2-1
- C1. Ball plank on feet, max for 45 sec · C2. Leg extension 2-1
- D1. Gorilla row KB/DB · D2. Flyes press DB

Rep and **RIR-per-round** protocol by session (the "Protokoll" in the Kopia sheet):

| Session | Reps per arm/leg | RIR per varv |
|---|---|---|
| Pass 1 | 6 | 2, 2, 1 |
| Pass 2 | 8 | 2, 1, 1 |
| Pass 3 | 10 | 2, 1, 0 |
| Pass 4 | 12 | 1, 1, 0 |
| Pass 5 | 12 | 2, 2, 1 |
| Pass 6 | 10 | 2, 1, 1 |
| Pass 7 | 8 | 2, 1, 0 |
| Pass 8 | 6 | 1, 1, 0 |

(`TRX` appears as a placeholder in row 60 — a planned addition.)

---

## 3. Program B — "Friåkaren som vill vara mer freestyle" (freeride/freestyle niche)

Structure: **6 workouts (Träning 1–6)** + Bonus Pass + Core pass; warm-up blocks A, B, C; a
training-type taxonomy; a 12-week strength wave table and a 12-week conditioning periodisation.

### Warm-up blocks

- **Uppvärmning A**: Rodd/Airbike/Cykel/Löpning — 10 x 45 s lätt + 15 s snabbt; *TRX — innan
  eller efter Plyometriken*.
- **Uppvärmning B**: Speedladder + the same circuit as Program A's Uppvärmning B (jägarvila,
  höftlyftsgång, armhävningar, curtsy lunge, planka, kossack knäböj, grodhopp, höftlyft march,
  skridskohopp).
- **Uppvärmning C — ca 13 min**: (content TBD in the sheet).

### The six workouts

| # | Warm-up | Content |
|---|---|---|
| **Träning 1** | A | *Plyometri pass 1*: A. 1 varv 6 hopp av varje, enbenshopp 3+3 · B. 1 varv 8 hopp, enbenshopp 4+4 · order Pass 1: A, 2: A, 3: B, 4: A, 5: B, 6: B, 7: A, 8: B. Then *Intervall träning\**: A. 4 x 2 min hårt / 4 min lätt · B. 4 x 2 min hårt / 3,5 min lätt · same order. |
| **Träning 2** | B | **Body-control day**: *"Ta denna dag till att öva på kroppskontroll. Om du har tillgång till Airtrack, Trampolin eller Ramp så passar denna dag perfekt till att öva på dina grenspecifika färdigheter. Vi rekommenderar om ej annat att öva på kroppskontroll med enklare gymnastikövningar. Nedan finns även förslag på slackline träning som vi starkt rekommenderar samt lite kroppskontrollsövningar på golvet eller marken."* → Slackline · Rulla. |
| **Träning 3** | C | **Squat**: *Stegra vikten genom flera uppvärmningsset.* **Top set 1x6 @ 2 RIR, back-off 3x8 @ ~70%.** Then *3 varv landmine + (B stance deadlift 3x6+6)*. Note in the sheet: *"Det Hilma ska köra FRONT SQUATS"* (an individual athlete override), and a per-session table: Pass 1 6x2 · Pass 2 6x3 · Pass 4 6x2 · Pass 5 6x4 · Pass 6 6x2 · Pass 7 6x5 · Pass 8 6x2 · Pass 9 6x6. |
| **Träning 4** | B | Body-control day (same text as Träning 2) → Slackline. |
| **Träning 5** | A | *KB Core innan eller efter intervallerna.* *Intervall träning\**: A. 7 x 30 s hårt / 3 min lätt · B. 7 x 30 s hårt / 2,5 min lätt · order Pass 1: A … 8: B. |
| **Träning 6** | C | **Upper body**, *TRX innan eller efter*: **Weighted Chin-ups**: warm-up + 1 top set (3-5 reps @ RPE 8-9) + 2 back-off sets (6-8 reps @ ~75-80%) · **Seated Arnold Press**: 4 sets x 8 reps @ 75-80% 1RM · **Gorilla Row**: 4 sets x 6-8 reps @ 80-85% 1RM, controlled tempo (3 sec eccentric) · **DB Bench Press**: warm-up + 1 top set (3-5 reps @ RPE 8-9) + 2 back-off sets (6-8 reps). |
| **Bonus Pass** | — | 30–120 min @ 60–70 % max HR, free modality. |
| **Core pass** | — | Slackline Medium Core · Slackline Advanced Core. |

### The training-type taxonomy (Blad3 / bottom of the sheet)

| Styrka | Kroppskontroll | Kondition | Aktiv vila – Fri aktivitet |
|---|---|---|---|
| Överkropp | Slackline | Löp | Klättring |
| Underkropp | Speedladder | Cykel | Truls bonus pass |
| Core | Uppvärmning (Alt 1 allmän 5–10 min · Alt 2 Speedladder) | Rodd | |
| Plyo | Gymnastik · Trampolin · Ramp · Vatten hopp · Tricking | | |

→ This is the seed of the app's exercise categorisation (`movement_pattern` / category), and of the
Phase 2 "chart of exercises". Note it groups by *training quality*, not by muscle.

### The 12-week strength wave (top set + back-off) — the "advanced" evidence

| Week | Top set | Back-off volume (of top set) | Notes |
|---|---|---|---|
| 1 | 1x6 @ RPE 8 | 3x8 @ ~70% | Volume base |
| 2 | 1x5 @ RPE 8 | 3x7 @ ~72% | Focus on bar speed |
| 3 | 1x4 @ RPE 9 | 3x6 @ ~75% | Peak for this wave |
| 4 | 1x6 @ RPE 8 | 3x6–7 @ ~70% | Slight deload on intensity |
| 5 | 1x5 @ RPE 8 | 3x6 @ ~74% | Moderate push |
| 6 | 1x4 @ RPE 9 | 4x5 @ ~78% | Test readiness |
| 7 | 1x5 @ RPE 8 | 3x5 @ ~72% | Slight intensity drop |
| 8 | 1x4 @ RPE 8.5 | 3x4 @ ~78% | Load building |
| 9 | 1x3 @ RPE 9 | 3x4 @ ~80% | Heavy bar feel |
| 10 | 1x5 @ RPE 7.5 | 2x6 @ ~70% | Deload week |
| 11 | 1x3 @ RPE 8.5 | 2x3–4 @ ~82% | Near peak |
| 12 | Test 3RM | Optional 2x5 @ 70% | Peak day – go for it |

### The 12-week conditioning periodisation

**Phase 1: General Prep (Weeks 1–6)** — *Focus on building capacity with submaximal efforts and
moderate volume.*

| Week | Session example |
|---|---|
| 1 | 6 x 20 sec @ 75%, 2 min rest |
| 2 | 5 x 30 sec @ 75%, 3 min rest |
| 3 | 4 x 40 sec @ 80%, 4 min rest |
| 4 | 6 x 25 sec @ 80%, 3 min rest |
| 5 | 5 x 30 sec @ 85%, 4 min rest |
| 6 | 4 x 40 sec @ 85%, 4 min rest |

**Phase 2: Specific Prep (Weeks 7–12)** — *Push intensity and slightly reduce work durations to
enhance lactate tolerance.*

| Week | Session example |
|---|---|
| 7 | 5 x 25 sec @ 85%, 4 min rest |
| 8 | 4 x 30 sec @ 90%, 4–5 min rest |
| 9 | 6 x 15 sec @ 90%, 3 min rest |
| 10 | 5 x 20 sec @ 90%, 4 min rest |
| 11 | 3 sets of (2 x 25 sec @ 90%) w/ 90 sec between reps, 5 min between sets |
| 12 | 4 x 30 sec @ 90%, 5 min rest |

### Slackline pass 1 (`Slackline Pass`)

Gå fram · Gå baklänges · Sitta ben byte · Ställa sig upp ett eller två ben · Vända sig om · Gå
djupt · Gå med ej armar · Knäböj · Stå stilla rakt på sidan kolla till vänster · … kolla till höger.

---

## 4. The app sketches inside the workbook (Blad8–10)

Erik and Jimmy sketched the creation flow directly in the sheet — this is their mental model of the
product and it maps almost 1:1 onto `docs/DOMAIN-MODEL.md`, with one addition (**blocks**):

- **Blad8 — "HOW TO CREATE WORKOUTS":** three columns *Exercises → "Magic Sauce" → Workouts*. A
  search bar over exercises ("Seaarch bar / add to workout"); "Magic Sauce" holds reusable
  **blocks** (Warm up 1, Training Jump); workouts are compositions (LEG DAY EASY / ADVANCED / HARD,
  Workout upper body). The `Kopia` sheet marks the same idea by tagging groups `(BLOCK)`.
- **Blad9 — "CREATE A WORKOUT":** a list of blocks with *Block name · Category (Legs) Jumping ·
  Add to Workout*, building e.g. "WORKOUT — EASY JUMPING DAY" = Warm up 1 → Running → Stretching;
  "LEGS DAY" = Squat → other leg exercises.
- **Blad10 — "CREATE A PROGRAM":** *Workouts · Name · Order* — add workouts to a program in a
  numbered order (1, 2, 3, 4, 6, 7, 8, 9). i.e. **sequence mode** is the primary mental model.

---

## 5. What the programs prove the app must express (→ `docs/DOMAIN-MODEL.md`)

Every item below is *observed in the sheets*, not invented. Each is a requirement on the
prescription schema, the program editor, or the athlete surface.

| Observed | Requirement |
|---|---|
| Warm-up A/B/C, "Disco Core", "Slackline pass" reused across workouts and programs | **Blocks** — a reusable, named, ordered group of exercises between *exercise* and *workout*. `workout_exercises` should be able to come from a block reference (copy-on-insert or live link — decide). |
| "Pass 1 … Pass 8" progression per workout; A/B variant per session | **Session-indexed prescription**: a workout row can carry a *table keyed by nth performance* (sets×reps, RIR, variant). "Next" for the athlete = the row for `n = completed_count + 1`. This is neither `sequence` nor `weekly` — it is *per-workout progression* and must exist in addition to program-level scheduling. |
| "85-87% av 3 RM", "@ ~70%", "% 1RM", "60-70% av max puls" | Load kinds: `percent_rm` with `rm_reps` (1RM/3RM), `percent_max_hr`, absolute kg, bodyweight, free. Athlete-level reference values (3RM per exercise, max HR) so % resolves to a number on the phone. |
| "1x6 @ RPE 8", "3-5 reps @ RPE 8-9", "RIR 2,2,1" per varv | `rpe` and `rir` as first-class per-set targets, incl. **per-round RIR sequences** and **rep ranges** (6-8, 3–4). |
| "Top set + back-off sets @ ~75-80% of top set" | Back-off load relative to *the top set just performed* (a same-session dependency), not a stored max. |
| Intervals "7 x 30 s hårt / 3 min lätt", "3 sets of (2 x 25 s @ 90%) w/ 90 s between reps, 5 min between sets" | Time-based sets with `work_s`, `rest_s`, `intensity`, and **nested sets** (sets of reps of intervals). |
| "Utförs på valfritt sätt — cykling/löpning/rodd/…" | An exercise (or row) may be a *category* with athlete's choice of modality — log which was chosen. |
| "3 varv" supersets A2/A3, B1/B2…; "controlled tempo (3 sec eccentric)"; "2-1" | Rounds/circuits, superset groups, tempo notation. |
| "Byta övning efter 8 pass"; "Pass 8: Utför ett test på 3RM"; week 12 "Test 3RM" | Test sessions that *write a new reference value* (3RM) which later % prescriptions read. Exercise rotation as a coach action, not automatic. |
| "Det Hilma ska köra FRONT SQUATS" | **Per-athlete override** of an exercise inside an assigned program without forking the whole program. |
| 12-week wave table; two 6-week conditioning phases | Weekly mode with **blocks/phases** and a per-week parameter table applied to a workout — the wave is a *template over weeks*, the workout is constant. |
| Bonus pass, TRX "innan eller efter", core pass | Optional/unscheduled workouts attached to a program; "before or after" ordering hints. |
| Free text everywhere ("Se till att vila tillräckligt…") | Coach notes at program, workout, row and set level — shown to the athlete inline. |
| Two audiences (generic vs freerider) sharing most content | Programs must be **duplicable and derivable** (the freerider is the generic program + additions). |

The generic program is deliberately the simplest expression of all this; the freerider program is
where the advanced grammar lives. **Design the schema for the freerider, ship the generic first.**

---

## 6. Open questions for Jimmy about the programs

> **Status 2026-08-17:** all five deferred by Erik ("detta tar vi senare"). Erik confirmed the
> general shape — a program of workouts whose progression the coach defines over time — so
> question 1 leans *yes, general*, but the schema details wait for Jimmy. Question 5: no launch,
> no price — the app is internal for now.

1. Is "Pass n" progression per workout the way he thinks about *all* programs, or specific to
   these? (Decides whether session-indexed prescription is core.)
2. When a program is weekly (the 12-week wave), does he still want per-session variants (A/B)?
3. Where does the athlete's 3RM live — tested in-app (Pass 8) or entered by the coach?
4. Uppvärmning C content; the missing "Disco Core" definition; the exercise list behind "Top 10
   Plyometric Exercises".
5. Which of the two programs launches first, at what price, to whom (Erik's ski network?).
