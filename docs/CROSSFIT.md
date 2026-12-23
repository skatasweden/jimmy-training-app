# CrossFit — what we know and how it is written in the app

The knowledge bank behind the CrossFit workouts in Finsk Sisu: how a CrossFit week is built, what
the formats mean, how a workout is scaled, what an Olympic lifting coach should look out for, and
how each of it is written in the app. Read it before you build or change a CrossFit workout.

It is built from two sources, read in full in December 2026:

| Source | What it is | How we use it |
|---|---|---|
| **The gym programme** | 903 training days, August 2022 – December 2026, of a CrossFit gym's daily programme. Erik knows the people and we may use the workouts. | Workouts are recreated exactly, with our own titles and descriptions. **The files themselves are never uploaded or transcribed** — not to the app, not to this repository. |
| **crossfit.com** | The Workout of the Day, 22 November – 22 December 2026 (22 training days, 9 rest days). | Same: read, recreate, write our own text. Pounds become kilos (table below). |

## 1. The two sources side by side

In short: the gym programme is a **whole training session** for people with a coach in the room;
crossfit.com is **one workout a day** written so well that you can do it alone.

| | The gym programme | crossfit.com |
|---|---|---|
| Days | Mon, Tue, Wed, Fri. Never Thu, Sat or Sun | Mon–Wed and Fri–Sat. Rest every Thu and Sun |
| A day | Warm-up → strength or skill (15–25 min) → metcon (8–30 min) → extra work (8–15 min) | One workout, nothing around it |
| Strength + metcon the same day | 94 % of the days | Never; a heavy day is only heavy |
| Olympic lifts | A planned day a week, in waves of percentages with a max test every 4–10 weeks | Now and then, load is "heavy" |
| How hard | A percentage on about half of the metcons (70 = long and steady, 80 = 15–30 min, 90–100 = short and hard) | A paragraph: how it should feel, and targets ("every set of 20 unbroken") |
| Easier versions | "S" on about two days of three, "B" since June 2026. Often only a lighter weight | Always three versions: as written, intermediate, beginner |
| Weights | Kilos, men/women (60/42.5) | Pounds, women/men |

They are related: on 6 of the 8 days both sources cover, the gym's metcon **is** that day's
crossfit.com workout, with a strength part and a warm-up added.

**What we take from each.** From the gym: strength and metcon in one session, an effort in percent,
an expected time. From crossfit.com: a version for everybody, and saying how it should feel.

## 2. The formats, and how the app says them

A metcon is a block of movements with **one clock around it**. In the app that is rows sharing a
superset letter plus `blocks` (`server/workout/blocks.ts`; the full rules are in the API guide).

| On the whiteboard | What it means | In the app |
|---|---|---|
| **For time**, "5 rounds for time" | Do all of it as fast as you can. The time is the score | `for_time`; the sets are the rounds |
| **21-15-9** | Three rounds that get shorter | `for_time`, sets with 21, 15 and 9 reps |
| **Chipper** | One long list, once | `for_time`, one set per row |
| **AMRAP 12** | As many rounds as you can in 12 minutes | `amrap`, `duration_s: 720` |
| **5 × AMRAP 3, rest 1** | The same, in windows | `amrap` + `windows: 5, rest_s: 60` |
| **EMOM 10** | A new start every minute, the rest of the minute is your rest | `emom`, `every_s: 60`, ten sets |
| **E2MOM, E4MOM** | The same every second / fourth minute | `every_s: 120` / `240` |
| **EMOM 24, four stations, the fourth is rest** | One movement a minute | three rows of six sets, `alternate: true, rest_s: 60` |
| **6 rounds, each for time, rest 1:30** | Intervals | `for_time` + `rest_s: 90` |
| **Tabata** | 8 × 20 s work, 10 s rest | ordinary sets: `time_s: 20, max: "reps"`, `rest_s: 10` |
| **Max reps / max cal** | Open number, written down afterwards | `max: "reps"` / `"calories"` |
| **Buy-in / cash-out** | Something once, before or after the rounds | `once: "start"` / `"end"` |
| **TC 15** | Time cap: stop there | `time_cap_s: 900` |
| **target < 10 min** | What it should take, not a cap | `goal` |
| **60/42.5 kg, 30/25 cal** | Men / women | `kg` + `women: { kg }`; the person picks on the phone |

Two traps: **"@70 %" beside a lift is percent of 1RM; "70 %" alone on a line is effort**
(`effort_percent`). And the order men/women flips now and then in the sources: the bigger number is
always the men's.

Of the 872 readable metcons of the gym programme, 61 could be written in the app before the block
clock existed. With it, calories and counted max sets, 861 can.

### Shorthand

DU double under · SU single under · T2B toes-to-bar · C2B chest-to-bar pull-up · PU pull-up · RR
ring row · MU / RMU / BMU muscle-up (ring / bar) · HSPU handstand push-up · HS handstand · WB wall
ball · KB / DB kettlebell / dumbbell · OHS overhead squat · WL walking lunge · STOH shoulder to
overhead · SDHP sumo deadlift high pull · GHD the hip-extension bench · SB sandbag · E / Rx / S / B
elite / as written / scaled / beginner · unbroken = without putting it down · metcon = the
conditioning part · benchmark = a named workout you repeat to compare (Cindy, Helen, Annie, Nancy,
Kelly).

## 3. Scaling: keep the feeling, change the parts

A scaled workout should take about as long and feel the same. Change, in this order: the movement
if the skill is missing, the weight if the sets fall apart, the number of reps if the time runs away.
A beginner starts with the empty bar (15/20 kg) and a new size of workout, not a trimmed one.

**From hard to easy**

| Movement | Easier, step by step |
|---|---|
| Pull-up | jumping pull-up → banded → feet on the floor (Australian) → ring row |
| Chest-to-bar pull-up | jumping chest-to-bar → pull-up → ring row |
| Muscle-up (bar) | jumping muscle-up → chest-to-bar → banded pull-up or ring row |
| Muscle-up (ring) | low-ring muscle-up → pull-up + ring dip → false-grip ring row + push-up |
| Ring dip | box dip → push-up |
| Handstand push-up | feet on a box → pike push-up → dumbbell press |
| Handstand walk | shoulder taps against the wall → bear crawl → inchworm |
| Wall walk | fewer → inchworm with a push-up |
| Toes-to-bar | hanging knee raise → V-up → sit-up |
| Rope climb | lower → from lying to standing on the rope → ring rows |
| Double under | practise for 30 s → single under |
| Pistol squat | to a box → reverse lunge |
| Overhead squat | lighter → front squat |
| Box jump | lower box → step-up |
| Push-up | hands on a box |
| GHD sit-up | sit-up |

**Machines for each other:** 400 m run ≈ 500 m row or SkiErg ≈ 1000 m BikeErg. 800 m run ≈ 1000 m
row ≈ 2000 m bike.

**Usual weights, men/women (kg)**

| Movement | As written | Scaled | Beginner |
|---|---|---|---|
| Thruster | 42.5/30 | 30/25 | 20/15 |
| Power clean, clean and jerk in a metcon | 60/42.5 | 42.5/30 | 30/20 |
| Power snatch in a metcon | 50/35 | 40/30 | 30/25 or the empty bar |
| Overhead squat | 42.5/30 | lighter, or front squat | front squat |
| Deadlift in a metcon | 100/70 | 70/50 | 60/40 |
| Dumbbell (snatch, press, squat) | 22.5/15 | 15/12.5 | 12/8 |
| Kettlebell swing | 24/16 | 16/12 | lighter |
| Wall ball | 9/6, target 3/2.7 m | 6/4 | 4/3 |
| Box | 60/50 cm | step-up | 30 cm |

**Pounds to kilos in a gym with 2.5 kg jumps:** 35/45 → 15/20 · 55/65 → 25/30 · 75/95 → 35/42.5 ·
115/135 → 52.5/60 · 155/165 → 70/75 · 225 → 100 · dumbbells 35/50 → 15/22.5 · balls 14/20 → 6/9 ·
box 20/24/30 in → 50/60/75 cm · 50 ft → 15 m.

## 4. For an Olympic lifting coach

The strength parts will look familiar: singles to triples at 65–85 %, complexes at 60–75 %, waves
from many reps to heavy ones, a light week before a test, "no fails" on heavy days. The metcons are the new
thing: the same lifts, tired, touch-and-go, in numbers no lifting programme would use. About one
metcon in three or four holds a snatch, clean, jerk or overhead squat.

What we do about it when we choose and write workouts:

1. **A fixed weight is a different workout for everybody.** 60 kg is 55 % for one lifter and 86 %
   for another. Under a clock a lift should be one the person can do 15 or more of in a row, roughly
   50–60 % of 1RM. Always write a lighter version.
2. **80 % or more belongs outside the clock.** Strength first, with its own rest.
3. **"Snatch" and "clean" in a metcon** usually mean the power version. Write which one.
4. **Sit-ups on the GHD bench and very many pull-ups** (100 and up) can hurt untrained people
   badly. For the public bank: ordinary sit-ups, and an easier pull in the versions.
5. **Kipping, handstand push-ups, muscle-ups, rope climbs** need strict strength first. Offer the
   easier step every time.
6. **Shoulders add up:** kipping, dips, presses and handstands in the same session. Look at the
   whole day, not one block.

Worth reusing in our own programmes: pairing the power lift with the full lift; EMOM 20 with
3 @ 60 %, 2 @ 70 %, 1 @ 80 %, rest; warm-ups that rehearse the day's movements in an easier form.

## 5. Exercises

The gym programme uses 743 different exercises, but a few carry most of it. The shared list covered
35 % of all mentions; with the 25 added on 23 December 2026 it covers 47 %. Add the next ones in
this order (mentions in brackets) — the first fifty bring it to about 70 %:

Kipping swing (130) · Handstand walk (119) · Scapular pull-up (118) · Strict pull-up (116) · Power
snatch (115) · Rope climb (112) · Single under (99) · Handstand push-up (99) · Pike push-up (90) ·
Inchworm (90) · Squat clean (85) · Banded pull-up (75) · Rope climb from lying to standing (70) ·
L-sit (67) · Hollow hold (66) · Ring muscle-up (63) · Dumbbell shoulder press (60) · Strict
handstand push-up (59) · GHD hip extension (58) · Jumping pull-up (55) · Wall-facing squat (52) ·
Side plank (50) · Ring support hold (49) · Hang power clean (47) · Low-ring muscle-up (46) ·
Australian pull-up (45) · Hanging leg raise (42) · Dip (41) · Box handstand push-up (41) ·
Single-leg Romanian deadlift (39) · Mountain climber (39) · Shuttle run (36) · Strict toes-to-bar
(32) · Ring dip (32) · Hang power snatch (32) · Turkish get-up (28) · Bar-facing burpee (28) ·
Sandbag carry (26) · Bear crawl.

Use the exact exercise or add it: a similar one in its place breaks the statistics everybody shares.
In the sources "KB swing" is the American swing (overhead); the Russian one is `Kettlebellsving`.

## 6. Writing a CrossFit workout

1. Copy the movements, the numbers and the clock exactly. Write the title and the description
   ourselves: a short name that fits a phone (about 20 characters), and one or two plain sentences
   on how it should feel.
2. Say how hard (`effort_percent`) or how long it should take (`goal`) when the source does. Never
   make a cap out of a target.
3. Men's and women's numbers as a pair; an easier version in `versions`, in words.
4. A choice of machine, a box height, "every other arm": a note on the row. Times and weights never
   go in a note.
5. `coach.warnings` must be empty.
6. Every text in Swedish, English and Finnish: `translations` for the name and the description,
   `goal_translations`, `text_translations` (versions, a load in words) and `notes_translations` for
   the rest.
