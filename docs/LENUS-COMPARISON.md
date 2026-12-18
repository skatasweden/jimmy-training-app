# Lenus vs Finsk Sisu — the builder comparison

> **Summary (2026-12-18).**
> 1. Jimmy built his programs in **Lenus** (`eu.lenus.io`), a coaching-business platform, before
>    finsksisu.app existed, and he **loves its training builder**. This document says why, and
>    what we take from it.
> 2. Lenus' builder is **one full-screen page with three fixed panes**: the plan outline on the
>    left (weeks → sessions), the session being edited in the middle, and the exercise library on
>    the right. You drag exercises from the right into the middle.
> 3. In Lenus, an exercise is **one line**: thumbnail, name, `[5 sets] [6-8 reps]`. Load, rest and
>    note appear only when you add them with a hover icon. There are no dialogs per exercise.
> 4. Lenus also has **formats** (superset, dropset, timed/performance circuit = AMRAP/EMOM),
>    **saved blocks** (warm-up, finisher …) and **Duplicate week**. Every week is a hand-edited
>    copy, and nothing is saved until you press "Save template".
> 5. Our builder is a **phone page stretched to desktop**: one 640 px column, the library in a
>    bottom sheet, and each row edited in its own sheet. We have no side-by-side view and no drag
>    from the library.
> 6. Our **model is richer**: per-set prescriptions, %RM / zones resolved to the person's own
>    numbers, RIR, tempo, the digital coach, autosave, the open API + MCP, follow = an editable
>    copy, and the social feed.
> 7. **Recommendation, in order:** (1) the desktop three-pane **builder studio**
>    ([spec](superpowers/specs/2026-12-18-desktop-builder-studio-design.md)); (2) **import** the 45
>    missing team exercises and the 5 missing videos (needs Erik's go); (3) follow-ups: drag from
>    the library, reusable blocks, progression, formats/circuits.
> 8. Exercise libraries: the team owns **208** exercises in Lenus. **98** match ours, **65** are
>    uncertain and **45** are missing. See [`lenus-comparison/missing-exercises.md`](lenus-comparison/missing-exercises.md).
> 9. The research was **read-only**, done in Erik's logged-in Chrome. One accidental local click
>    was discarded and **nothing was saved in Lenus** (§13).
> 10. The screenshots are **not in the repo** (it is public): they are in
>     `/Users/erikwennberg/Desktop/Project-jimmy-training-app/gitignored/lenus-comparison/shots/` (§14).

> **Status (2026-12-18, end of day).** Recommendation (1) is **built** on branch
> `work/lenus-builder` (not yet merged, waiting for Erik to see the screenshots): the workout
> studio and the program studio from `lg` (outline · rows with a one-line editor · library), drag
> from the library, Duplicera dagen / Duplicera veckan (also "med egna kopior av passen"), coach
> totals + warnings in the outline, and the per-set-rest data-loss fix (§9 of the spec). The phone
> is unchanged apart from the duplicate actions. Screenshots of our studio:
> `gitignored/lenus-comparison/studio-shots/` (`qa-*` are the showcase). Still open: (2) the
> exercise import, and the (3) follow-ups — formats/circuits, reusable blocks, progression, an
> atomic server endpoint for "duplicate week with own copies", Ångra on "Ta bort dagen".

---

## Contents

1. [Why this exists](#1-why-this-exists)
2. [Lenus at a glance](#2-lenus-at-a-glance)
3. [Lenus — the plan level](#3-lenus--the-plan-level)
4. [Lenus — the session builder](#4-lenus--the-session-builder)
5. [Capability matrix](#5-capability-matrix)
6. [What Lenus has that we lack (ranked for Jimmy)](#6-what-lenus-has-that-we-lack-ranked-for-jimmy)
7. [What we have that Lenus lacks](#7-what-we-have-that-lenus-lacks)
8. [Why Jimmy likes Lenus — the UX analysis](#8-why-jimmy-likes-lenus--the-ux-analysis)
9. [Recommendation](#9-recommendation)
10. [Exercise library comparison](#10-exercise-library-comparison)
11. [Open questions for Erik / Jimmy](#11-open-questions-for-erik--jimmy)
12. [Our builder today (for reference)](#12-our-builder-today-for-reference)
13. [How this research was done](#13-how-this-research-was-done)
14. [Screenshot index](#14-screenshot-index)

---

## 1. Why this exists

**In short:** Jimmy likes Lenus' builder much more than ours. This document records what Lenus
does and how it compares with ours, so that future sessions can build on it without repeating
the research.

- **Date:** 2026-12-18. Erik was away and asked for the research and this document to be done
  without him.
- **Trigger:** Jimmy (Finsk Sisu, the coach the app is built for, see
  [`Bussines-finsksisu/README.md`](../Bussines-finsksisu/README.md)) built his programs in Lenus
  before finsksisu.app and "loves" its builder. His observation was: "the program on the left,
  the session in the middle, the exercises on the right". The question was what exactly makes it
  good, and what we should build.
- **How:** read-only research in **Erik's logged-in Chrome** (Lenus coach account, coach market
  FI), the public Lenus help articles, the production exercise list of finsksisu.app read through
  our MCP, and our code at `origin/main` `61e3964`. Details are in §13.
- **Status of the account:** the team still uses Lenus. The 42-week template "ATHLETIC-ohjelmointi"
  was last published on 2026-12-16 and is attached to a live product. The account holds 51
  training templates and 208 of the team's own exercises.

---

## 2. Lenus at a glance

**In short:** Lenus is a full business platform for coaches. The training builder is one tool
among many. We only compare the training part.

- **What it is:** a coach dashboard at `https://eu.lenus.io`, plus a client phone app. The
  left-hand app nav leads to clients, calls and chat, and to a **Toolbox** holding Automations,
  Benefits, Content Collections, Exercise blocks, Exercises, Flows, Forms, Habits, Ingredients,
  Meal plan templates, Media library, Products, Recipe books, Recipes, Tags, Training templates and
  Social media connections.
- **Selling:** **Products** come in two kinds: "1-to-1" coaching, and "Lite membership" with
  pricing, duration, minimum commitment and test days. A product's step 2, "Product offering",
  attaches **training templates**, a recipe book and goals.
- **Training content:**
  - **Training templates**: plans with weeks and sessions, built in the training builder (§3–§4).
  - **Exercises**: Lenus' global library (1315) plus the coach's own exercises (208 for this
    team, almost all with the team's own video).
  - **Exercise blocks**: reusable groups of exercises (10 in this account).
  - **Media library**: 4 photos, for example an RPE table.
- **Transport:** one GraphQL endpoint (`POST /graphql?operationName=…`). No public API was seen.
  We did not research whether Lenus offers one.
- **Out of scope here:** nutrition, payments, chat, habits, forms, automations, and the client
  app. The client app was seen only through the phone previews inside the coach dashboard.

---

## 3. Lenus — the plan level

**In short:** a template is a flat list of **items** (sessions or articles) grouped into
**modules** (weeks or custom modules). It is edited in a full-screen modal and saved with one
button. Progression across weeks is done by duplicating weeks and changing numbers by hand.

### 3.1 The template list (`/dashboard/toolbox/training-templates`)
- Header "Training templates" with a **Create Template** button and one "Search by name" field.
  There are no folders, tags or sort options.
- Columns: Name · Structure (`SIMPLE LIST` / `WEEKLY RELEASE`) · Number of items (`8 ITEMS`, which
  counts sessions, not weeks) · Attached to products · a delete icon. 50 rows per page; the
  account has 51 templates.
- Clicking a row opens the editor as a **modal on the same URL**, so a template has no deep link.
- Coaches encode structure in the **name**, because there is nothing else to organize with:
  "EVOLVE 3x vko 5-8", "EVOLVE 4x vko 5-8 + OLY", "(women)" variants. A long program becomes
  several 4-week templates, one per frequency.

### 3.2 Structures (Plan settings → "Plan structure")

| Structure | Data (`structure` / `moduleDripCondition`) | Meaning |
|---|---|---|
| **Simple list** | `none` / `none` | One flat ordered list of items, no weeks. |
| **Weekly release → Available at once** | `weekly` / immediate | All weeks are open from day one; the client is shown which week they are in. |
| **Weekly release → Time-based** | `weekly` / `schedule` | "A new week unlocks each week." The start is the date the plan is assigned. The client sees past weeks, the current one and the next; later weeks are locked ("Unlocks 4 Jun" with a padlock). |
| **Custom modules** | modules, no drip | Themes or phases ("Mindset", "Phase 1", "Level 2"), all available at once. |

- There are **no days, no weekdays, no calendar, no rest days**. A week is an unordered bag of
  sessions ("Week 1 · 3 items"), and the client chooses when to do them.
- The settings dialog shows a **phone mock-up** of the client's "Plan overview" next to the
  structure radio buttons (shot `prog-11`).

### 3.3 The outline (left pane)
- `Add week +` (weekly) or `Add item +` (simple list), above a caption with the structure.
- **Week card:** an accordion with a drag handle, the title ("Viikko 1"), "3 items" and a chevron.
  Its ⋮ menu has Add Fitness Workout · Add Article · **Duplicate** · Delete. Double-click the title
  to rename.
- **Inside a week:**
  - A **week description** ("Module description", visible to clients), edited in a small dialog.
  - **Session cards**: icon, name, the computed **"11 sets (7 exercises)"**, and a chevron. The ⋮
    menu has Add … below · Duplicate · Delete.
- The chevron expands a session into a **mini-outline of its exercise groups**. Click an entry to
  scroll the middle pane to it, or drag to reorder. Exercises can also be dragged **between
  sessions** here (help article).
- Weeks, sessions and groups all have drag handles.
- **Article items** are rich-text pages (cover image, title, "/" commands) that sit in the plan
  next to sessions.

### 3.4 Copying and progression
- **Duplicate week** copies the week description and all its sessions. **Duplicate session**
  copies one session. There is no "copy to week N", no "repeat for N weeks", and no bulk edit.
- **Progression is not modelled.** Week 2's "Treeni 1" is a different session object from Week 1's.
  The workflow is to build week 1, duplicate it three times, and edit the numbers. Changing an
  exercise in all 12 weeks means 12 edits.

### 3.5 Settings
- **Plan settings (`⚙ Settings`):**
  - Based on template (read-only provenance)
  - Template name (visible to clients)
  - **Intro text** (rich text; used, for example, to explain RIR)
  - Plan structure
  - **Planned volume**: the default sets / reps / rest for every exercise dragged in
  - **Exercise language** (fi-FI / en-US, the locale of the exercise names)
  - Cover photo
- **Session settings:**
  - Name (≤100)
  - Category (Workout, Yoga, Running, HIIT, Pilates, Rehab … 13 values)
  - Session image
  - Two computed, read-only facts: **Workload** ("28 sets (7 exercises)") and **Required
    equipment** ("Barbell, Machine, …")
  - No description and no duration field

### 3.6 Saving
- **No autosave.** All edits live in the browser until **Save template**, which publishes a new
  **plan version** (`workoutPlanVersionId`, `latestPublishedAt`). Sessions keep a stable
  `uniqueSessionId` across versions, probably so that client logs survive a republish.
- Exit with changes asks: "Are you sure you want to exit? … the changes to this training plan will
  not be saved" (*Stay in builder* / *Exit*). There is no undo.
- A yellow warning icon marks a session that fails validation on save, for example a video format
  without a video (help article).

### 3.7 Release to clients
- **Products → Lite membership → step 2 "Product offering" → Training templates** (multi-select).
  The dialog warns: "Updating the training plan templates will change the available training
  sessions for all clients on this product." The template name is visible in the client app.
- 1-to-1 clients get plans assigned from their client profile (not inspected). According to the
  help article, the coach's client overview shows which week the client is in.

### 3.8 Data model (read from the loaded page state; no requests sent)
```
WorkoutPlan (template)  id, name, latestVersion, sharedInProducts[], itemsCount
  WorkoutPlanVersion    structure: none|weekly|modules, moduleDripCondition: none|schedule
                        exerciseDefaults {sets, reps{type}}   ← "Planned volume"
                        exerciseNameLocale fi-FI|en-US, image, introContent
    modules[]           { id, title, description }            ← weeks / custom modules
    items[] WorkoutPlanSession  { id, uniqueSessionId, name, workoutPlanVersionModuleId,
                        trackingActivityType: fitnessWorkout|article…, image,
                        data{focusMuscleGroups, majorFocusMuscleGroups, restTime} }
      workoutSessionSets[] WorkoutSessionSet  ← one card in the middle pane
                        { type: straight|superset|dropset|timed/performance circuit|video,
                          rounds (= "sets" for a straight set), restTime (after the group, ms),
                          durationMs, note, name }
        exercises[] WorkoutSessionSetExercise
                        { reps   {type: repetition|max|minute|meter|km|second|kcal|breath,
                                  range{lower, upper?}},
                          weight {type: null|mass|rpe|percent-1RM, range{lower, upper?}},
                          restTime (between sets, ms), note, exercise → Exercise }
ExerciseBlock           { title, tags[], blockType: fullSession|warmUp|coolDown|finisher,
                          exerciseSets[] (same shape as above, flatter/older) }
```
**Key modelling choices.**
- Sessions are **owned by the plan** (copied, never referenced).
- A week is just a grouping key on the session.
- "Sets" is `rounds` on the group, so a straight set is a one-exercise group.
- Every value is a **range** `{lower, upper?}`.

**What the inspected templates use.**
- "Evolve 3x viikossa vko 1-4" has 4 weeks × 3 sessions and 71 groups (31 supersets, 40 straight
  sets). Loads: 46 × RPE, 5 × kg, 51 × none. Reps: 97 × repetitions, 5 × minutes, 8 ranges.
- "ATHLETIC-ohjelmointi" has 42 weeks × 2 sessions = 84 sessions and 672 straight sets.
- **No circuits or dropsets were seen in the real templates.** Jimmy uses straight sets and
  supersets, with RPE as the load.

---

## 4. Lenus — the session builder

**In short:** three fixed panes on one screen. The exercise row is the editor. You drag from the
library on the right into the session in the middle.

### 4.1 Layout (measured in CSS px at a 1728 × 869 viewport)
```
┌──────────────────────────────────────────────────────────────────────────────────────┐
│ ← Exit │ Template name (inline text field)                [⚙ Settings] [Save template]│ 81 px
├────────────┬───────────────────────────────────────┬──────────────────────────┬──────┤
│ LEFT 280   │ MIDDLE ≈886 (content ≈790), scrolls   │ RIGHT 510                │ 52   │
│ outline    │ [img] Session  [Save as block][Session│ Exercises|Formats|Blocks │ rail │
│ weeks →    │                              settings]│ [search…………………][filter] │ (+)  │
│ sessions → │ ┌ Straight set ─────────────── ⋮ ┐    │ [thumb] Back squat (Own) │      │
│ groups     │ │⋮⋮[thumb] Bench Press        🔍 │ ✕  │ [thumb] Bike             │      │
│            │ │  [5 ⌃⌄ sets][6-8 ⌃⌄ reps▾] ⚖⏱📝│    │ …                        │      │
│            │ └────────────────────────────────┘    │ Create and add exercise… │      │
└────────────┴───────────────────────────────────────┴──────────────────────────┴──────┘
```
- **Top bar (81 px):** `← Exit`, the template name as a borderless input, then `⚙ Settings` and
  the filled dark-green `Save template`. The app's own navigation is hidden: the builder is a
  full-screen dialog.
- **Left, 280 px:** the outline (§3.3). Session cards are 255 × 56 px and light grey when
  selected. Only the list scrolls.
- **Middle, ≈886 px:**
  - The session header holds a 38 px image placeholder, the name, `Save as block` and
    `Session settings`. It scrolls with the content.
  - Below it is a stack of **set-group cards** (~12 px radius, 1 px border, ~8 px gap). Each card
    has a header with its format label ("Straight set", "Superset") and a ⋮ menu.
  - The card's **drag handle** sits outside the card on the left, and its **✕ remove** outside on
    the right. Both show on hover.
- **Right, 510 px:** tabs **Exercises | Formats | Blocks**.
- **Far-right rail, 52 px:** one `+` ("Exercises") that collapses or expands the library, so the
  middle pane can go full width (shot `prog-17`). In a *client's* plan, the rail also holds client
  notes, preferences and chat (help article).

### 4.2 The one-line exercise row
```
⋮⋮ [thumb 84×50]  Exercise name                                         🔍
                  [ 5 ⌃⌄ sets ] [ 6-8 ⌃⌄ reps ▾ ] (⚖) (⏱) (📝)
                  [📝 note, one line, truncated …                        ✕ ]
```
- **Pill inputs:** grey rounded fields with the value, ⌃⌄ steppers and a unit label. The metric
  accepts a number **or a range** ("6-8").
- **Metric unit dropdown:** reps, m, km, sec, minutes, kcal, breaths, **max** (AMRAP; the value
  is then empty). There is one metric per exercise.
- **Hover icons**, shown only on hover and only while the field is missing:
  - ⚖ **Add weight** → `[value kg ▾ ✕]`, with load types **kg, % 1RM, RPE**; ranges are allowed
    ("6-7 RPE")
  - ⏱ **Add rest between sets** → `[120 sec ✕]`
  - 📝 **Add note** → a full-width grey line under the row

  Once a field is added, its icon disappears. The row offers only what is still missing.
- 🔍 **Find similar exercises** (top right of the row): the library switches to "Add similar
  exercises to Squat", pre-filtered on the exercise's primary muscle (Glutes for Squat). It is
  used to add alternatives or to swap.
- **Thumbnail:** hovering shows a 🎥 glyph, and clicking it shows a **floating ≈150 × 85 px video
  preview** anchored to the row.
- **Every set of an exercise is identical.** There are no per-set rows, so a top set + back-offs
  needs two cards or a note.

### 4.3 Formats (the "Formats" tab and the group ⋮ menu)
- **Straight set:** one exercise per card; `rounds` = sets.
- **Superset:** a card-level `[4 rounds]` pill, the exercise rows (no per-row sets), a dashed
  **"+ Drag exercise to add"** drop zone, and an optional footer "Rest time after superset
  [120 sec]". The builder shows no A1/A2 letters; pairing is shown by the shared card. The block
  preview dialog *does* show A / B badges with a link icon (shot `build-29`).
- **Dropset**, **Video** (a train-along video the client marks as done), **Timed circuit**
  (each exercise for a set time, for N rounds), and **Performance circuit** (a time cap that
  tracks rounds, or a number of rounds that tracks time: **AMRAP, EMOM, rounds for time**).
- **Convert in place:** a straight set's ⋮ menu offers Convert to video / dropset / superset /
  timed circuit / performance circuit, and Add rest after. A superset's ⋮ offers convert to
  circuits, Add set note and Add rest after. The exercises are kept.
- **Limits:** no format inside a format, and no block inside a format. A block may contain
  formats.

### 4.4 Blocks
- **Save as block** (session header) saves the session or part of it as an **exercise block**.
  Blocks are only born in the builder; Toolbox → Exercise blocks has no Create button.
- A block has a name (not visible to clients), a **Type**: Cool down | Finisher | Full session |
  Warm up, and custom tags (LIIK, TEST, PK). Its dialog previews the content but cannot edit the
  volume.
- The **Blocks tab** shows each block as a 2 × 2 thumbnail mosaic with the title and tag pills.
  You drop a block into a session.
- The 10 blocks in this account are all "Full session": warm-ups + tests, mobility sessions, and
  two Athletic sessions.

### 4.5 The library (Exercises tab)
- A search box ("Search by exercise name"; multi-word, live, own exercises first) and a filter
  button with a count badge.
- **Filter popover:**
  - **Equipment** (33 values)
  - **Muscle groups**: *Major* = Back, Abs & core, Legs, Arms, Push, Pull, Upper body, Lower body,
    Full body; *Minor* = 21 muscles
  - **Only own/customized**
  - **Have video**
- **Row (478 × 52 px):** thumbnail, name and a lilac **Own** pill. The whole row is the drag
  source; there is no `+` button. 20 rows load per page from the server.
- A sticky footer, **"Create and add exercise to your library"**, creates an exercise without
  leaving the builder.

### 4.6 Computed feedback
- Each session card in the outline says "25 sets (6 exercises)".
- Session settings shows **Workload** and **Required equipment**.
- New exercises get the plan's **planned volume** defaults.

### 4.7 Weak points seen
- Every set has the same prescription.
- No progression model.
- Intensity drifts into notes: the real templates say "All working sets @ 80% of your 1 rm" and
  "Päivän maksimi" in note lines, even though % 1RM exists as a load type (shot `build-27`).
- No tempo, no RIR, no duration, no session description.
- No autosave and no undo.
- **Escape does not close menus.** A stray click after Escape lands on a menu item, which is how
  the incident in §13 happened.
- No deep link to a template, no preview-as-client, no print or export.

---

## 5. Capability matrix

**In short:** Lenus wins on **how it feels to build on a computer** (layout, inline rows, drag,
formats, blocks, duplicate week). We win on **what a prescription can say and what happens with
it** (per-set, relative loads resolved per person, the digital coach, the API).

"Ours" = finsksisu.app at `origin/main` `61e3964` (2026-12-18).

| Capability | Lenus | Finsk Sisu (ours) | Notes |
|---|---|---|---|
| **Builder layout (desktop)** | Full-screen, 3 panes: outline 280 · session ≈886 · library 510 · rail 52 | One centred column (`max-w-[640px]` workout, 960 weekly program); library in a bottom sheet; each row in a sheet | The core of what Jimmy likes. See §9 / the studio spec. |
| **Builder layout (phone)** | Not designed for the phone (coach desktop tool) | The same pages are phone-first (soft cards, sheets, 44–48 px targets) | We must keep the phone pages working. |
| Program structure | Template = items grouped in modules: Simple list / Weekly release / Custom modules | Program = days in `sequence` (own pace) or `weekly` (week N × weekday, 1–52 weeks) | Different shapes: Lenus has no weekdays, we have no "modules". |
| Days, weekdays, rest days | None (a week is a bag of sessions) | Weekday per day (weekly); rest days (`workout_id NULL`); optional days | Ours is more precise. |
| Sessions in a plan | **Copied per plan and per week** (owned by the plan) | **Referenced**: a program day points at a reusable workout | Ours: edit once, every week changes. Lenus: every week is its own copy. |
| Outline / navigation | Left outline: weeks → sessions → groups; click to jump; drag across sessions | Separate pages: program → day sheet → "Öppna passet" → workout page → row sheet | No overview while editing a workout. |
| Duplicate | Duplicate week, duplicate session | Duplicera workout, Duplicera program | No duplicate or copy week in the weekly grid. |
| Release / scheduling | Weekly release: time-based unlock from the assignment date, or all at once | Plan queue per assignment; the server computes "next"; weekly days get dates; skip / move / reorder | Comparable; ours is computed by the server and editable by the athlete. |
| **Progression across weeks** | None (hand-edited copies) | None built (`workout_exercises.progression` exists, unused) | Neither has it. DOMAIN-MODEL §6 plans session-indexed progression + per-week parameter tables. |
| Sets | `rounds` on the group, all identical | `sets[1..50]`, each its own object | — |
| **Per-set variation** | No | **Yes** ("vary per set" in the editor) | Top set + back-off, ramps and waves are possible with us. |
| Reps target | Number or range; **"max" (AMRAP)** | `reps` (1–999) or `reps_range{min,max}` | We have **no AMRAP / "max reps"** target. |
| Time / distance | sec, minutes, m, km (+ kcal, breaths) | `time_s`, `distance_m` | No kcal or breaths with us. |
| Load: kg | Yes (range allowed) | Yes (`kg` ≤1000) | — |
| **%RM** | "% 1RM" load type, but templates write it in notes | `percent_rm` + `rm_reps` (1RM/3RM …) → **resolved to plate-rounded kilos per person** | Ours resolves it; Lenus just shows the percentage. |
| % of top set | No | `percent_top_set` (from the set just logged) | — |
| RPE | Load type (ranges, "6-7 RPE") | `rpe` per set (1–10 in halves) **and** an `rpe` load kind | — |
| RIR | No (explained in intro text) | `rir` per set and an `rir` load kind | — |
| Tempo | No | Per row (`^[0-9xX-]{1,12}$`) | — |
| Rest | Between sets (per exercise) + after a group | Per row in the editor; per set in the schema (the editor does not show it, see §12) | — |
| **Zones / conditioning intensity** | No | `zone` 1–5 (very_easy…max), `watts`, `percent_ftp`, `percent_max_hr` → the person's own HR / watts / pace | Ours is far richer for ski/endurance. |
| Free-text load | Notes only | `free` (+ text ≤80) and row notes | — |
| Notes | Per exercise (note line), per group, per week (client-visible), plan intro (rich text) | Program description, day notes, row notes; no per-set or per-week notes | Lenus has week descriptions and rich intro text. |
| **Supersets** | Superset card with rounds, drag into a drop zone, convert in place | Rows sharing a `superset_group` letter (typed in the row sheet); played in rounds | Ours has no "group these" action. |
| **Circuits / AMRAP / EMOM / dropsets** | Timed circuit, Performance circuit, Dropset, Video | None (intervals = alternating sets) | Not seen in Jimmy's real templates (§3.8). |
| **Reusable blocks** | Exercise blocks (warm-up / cool-down / finisher / full session, tags), Save as block, Blocks tab | None (planned in DOMAIN-MODEL §6); a whole workout is reusable | — |
| Computed workload | "N sets (M exercises)", required equipment, in the builder | `coach.totals` (work, rest, estimated length) computed but **not shown in the builder**; days show "N övningar · N min" | — |
| Writer warnings | Yellow icon on save (validation) | `coach.warnings` (rest_missing, timing_in_notes …) — returned by the API, **not shown in the builder** | — |
| **Exercise library size** | 1315 global + 208 own (team) | 291, one list shared by every account (242 with video) | §10 |
| Library search / filter | Live server search; equipment (33), muscle groups (major/minor), own, has video | Client-side search in every language; load type, equipment (15), video yes/no, movement-pattern pills | We lack a muscle-group filter. |
| Find similar / alternatives | "Find similar" (same primary muscle) | No (but swap exercise during a session) | — |
| Create exercise inline | Sticky footer in the library | Quick-create tile in the picker ("Skapa '…'") | Both have it. |
| Exercise metadata | Stimulus, level, location, injuries, muscle stimuli, equipment, en/fi names, default note | Movement pattern, load type, equipment, primary/secondary muscles, sv/en/fi names + description | See missing-exercises.md §5. |
| Media: exercises | Video + image per exercise (coach's own), floating preview in the builder | Uploaded image + video (≤50 MB, sniffed) or `video_url`; preview sheet with video | — |
| Media: plan / session | Plan cover, session image, Media library | Program + workout covers; post images/videos | — |
| **Saving** | Explicit "Save template" → new published version; exit guard; no undo | **Autosave** (meta 1 s, rows 2 s, status chip); no versions; last write wins; no undo | Erik chose autosave in 2026-08 (spec `2026-08-28-editor-drilldown-autosave-design.md`). |
| Deep links | None (modal on the list URL) | Every program, workout and exercise has a URL | — |
| Publishing | Attach the template to a product; "updating changes it for all clients on the product" | `visibility public` → Explore (categories, best rated, friends), ratings + reviews | — |
| Following / delivery | Clients on a product get the live template; 1-to-1 assignment | Follow = **your own editable copy** (`program_deep_copy`); the creator never sees the follower | Different business models. |
| **Open API / MCP** | None seen (internal GraphQL) | `/api/v1` (everything the app can do) + MCP endpoint; Claude can build whole programs | Our unique strength. |
| Session player (athlete) | Client app (not researched; the preview shows a full-screen video, "Set 1 of 3", assigned reps/kg, a check box) | The digital coach: the coach script with work/rest clocks, superset rounds, set-by-set logging, frozen snapshot | — |
| Abilities / personal numbers | None seen | Abilities (max HR, FTP, threshold pace, maxes), learned 1RM suggestions, history | — |
| Tests | Blocks tagged TEST (content only) | Tests + requirement profiles | — |
| Social | Coach ↔ client chat (help article); no athlete feed seen | Feed, follow requests, posts with media, likes, comments, the flame | — |
| Business | Products, pricing, nutrition, habits, forms, automations | None (hobby project) | Out of scope. |
| Translations | Exercise names en/fi; plan "Exercise language" switch | UI sv (source) + en (+ fi for build); exercise, workout, program and day content translatable | Ours is broader. |
| Session categories | Category (Workout, Yoga, Running … 13) | Workout tags; program category | — |

---

## 6. What Lenus has that we lack (ranked for Jimmy)

**In short:** the first three are about the building experience on a computer, which is what
Jimmy actually notices. The rest are content and structure features.

1. **The three-pane desktop builder.** Plan, session and library are on one screen, and you drag
   from the library into the session. You never leave the page and never open a dialog per
   exercise. *Ours:* separate pages, a library in a bottom sheet, one row at a time in a sheet.
2. **The inline one-line row.** Sets and reps are typed directly into pills; load, rest and note
   are added with one click each; ranges are written as "6-8". *Ours:* each row opens a sheet with
   `PrescriptionEditor`.
3. **An outline of the whole plan while editing**, with computed volume per session ("23 sets (9
   exercises)"), click-to-jump and drag across sessions. *Ours:* no overview while inside a
   workout.
4. **Duplicate week** (build week 1, copy it 3 times, tweak). *Ours:* weekly programs reference
   the same workout every week, so a copy is not needed for the *same* week. But a week with
   different numbers needs a separate workout, and the grid cannot copy a week.
5. **Insert where you drop.** Exercises land at the drop position, and groups can be reordered
   from the outline. *Ours:* new rows are always appended at the end.
6. **Superset as a card** that you drag exercises into, plus "convert in place". *Ours:* you type
   a letter in each row's sheet.
7. **Jimmy's own exercises and videos:** 45 missing exercises and 5 missing videos (§10).
8. **Reusable blocks:** warm-up, cool-down, finisher and full session, with tags.
9. **Library filter by muscle group + "Find similar".**
10. **Circuit formats** (AMRAP, EMOM, rounds for time, timed circuits, dropsets) and the **"max"
    reps target**. *Note:* not used in the templates inspected, so lower for Jimmy today.
11. **Week descriptions and rich intro text** visible to the athlete. A phone preview of the plan
    structure.
12. **Exercise metadata:** experience level, location (home/gym/outdoor), contraindications,
    compound/isolation.
13. **Visible feedback in the builder:** workload and required equipment. (We compute
    `coach.totals` and `coach.warnings` but don't show them.)

Explicit save + versioned publish is **not** on this list. Erik chose autosave deliberately, and
Lenus' model loses work on a crash or a misclick. A good undo would give the safety that "Save"
gives, without its cost.

---

## 7. What we have that Lenus lacks

**In short:** our prescription model, what we do with it (resolve and coach), and openness.

- **Per-set prescriptions.** Top set + back-off (`percent_top_set`), ramps, waves inside one row.
- **Relative loads resolved per person:** %RM → plate-rounded kilos; zones → the person's own heart
  rate, watts and pace; % FTP, % max HR. Lenus shows "% 1RM" as a number and the templates fall
  back to notes.
- **RIR, tempo**, and rest per set in the schema.
- **Abilities**: maxes, FTP, threshold pace, max HR; the 1RM is learned from the logs as a
  suggestion; full history.
- **The digital coach**: work and rest clocks, superset rounds, an estimated length, set-by-set
  logging, an immutable session snapshot; `coach.warnings` teaches the writer.
- **Days, weekdays, rest days, optional days.** The server computes the plan queue, and the
  athlete can skip, move or reorder.
- **Workouts are reusable objects.** Edit a workout once and every program day that uses it
  changes. Lenus copies sessions into every week.
- **Autosave** with a status chip, and **deep links** to everything.
- **The open API + MCP.** Everything the app can do, Claude can do, including building whole
  programs from Jimmy's descriptions.
- **Public programs, Explore, follow = your own editable copy, ratings and reviews.**
- **The social layer**: feed, posts, likes, comments.
- **One shared exercise list** across all accounts, which makes statistics comparable, with
  sv/en/fi names. Workout and program content are translatable.
- It is free, open, and ours.

---

## 8. Why Jimmy likes Lenus — the UX analysis

**In short:** Lenus is built for the computer, for a coach who writes many sessions in a row.
Every common action is one gesture on the same screen. Ours is built for the phone, and every
action is a navigation or a sheet.

1. **Spatial stability.** The plan, the session and the library never move, and the eye knows
   where everything is. Building is a loop: search on the right → drag to the middle → type two
   numbers → glance left at the volume. Our flow (open sheet → pick → close → tap row → sheet →
   edit → Klar) breaks that loop at every exercise.
2. **Direct manipulation.** The thing you see is the thing you edit. The row *is* the form, and
   the card *is* the superset. Nothing hides behind a "tap to open".
3. **Progressive disclosure inside the row.** A plain row shows only sets × reps. Load, rest and
   note are one hover-click away, and the icons vanish once a field is set, so rows stay calm.
   (Our `PrescriptionEditor` shows every option at once, because it lives in a sheet.)
4. **The coach's language.** "6-8", "max", "6-7 RPE", "120 sec" are typed as they are thought.
   Defaults come from the plan's planned volume.
5. **Reuse at every level:** duplicate week, duplicate session, save as block, find similar,
   inline create.
6. **Visual library.** Big thumbnails of the team's own videos, an "Own" badge, a floating video
   preview. Jimmy recognizes his exercises by their pictures.
7. **Immediate feedback:** set and exercise counts per session in the outline, workload and
   equipment.
8. **Room.** On a 1440–1728 px screen, all three panes fit with no scrolling sideways. Our builder
   uses 640 px of a 1440 px screen.

What Jimmy probably does *not* need from Lenus: its business tooling, explicit save, the
week-copy model as the *only* way to progress, and circuit formats he does not use today.

---

## 9. Recommendation

**In short:** build the desktop studio first, then bring Jimmy's exercises over, then grow the
structure (drag → blocks → progression → formats). Keep our model; borrow Lenus'
surface.

### 9.1 First: the desktop three-pane builder studio
**Spec:** [`docs/superpowers/specs/2026-12-18-desktop-builder-studio-design.md`](superpowers/specs/2026-12-18-desktop-builder-studio-design.md)
(written in parallel with this document on 2026-12-18; it is the source of truth for the design.
This section only records why it comes first).
What the spec decides, in its own words: a studio for screens ≥ `lg` (1024 px), with the app
sidebar folded away and three panes that scroll on their own.
- **Workout studio.** Left = the workout's outline (name, "Om passet", a jump list, `coach.totals`
  and `coach.warnings`). Middle = the rows with an **inline one-line editor** (sets × target @
  load · vila, and **Mer** expands the full per-set editor inline, never a dialog). Right = the
  exercise library: search, movement pills, pictures, video preview, **Hitta liknande**, quick
  create, and a **+ that inserts after the selected row**. Superset gets "Gruppera som superset" /
  "Dela upp".
- **Program studio.** Left = the program outline (ordered days, or weeks → weekdays → days) with
  **Duplicera dagen** and **Duplicera veckan**. Middle = the selected day's workout. Right = the
  same library.
- **Unchanged:** the phone and everything below `lg`, the data model, the server (no route, no
  migration, no `/api/v1` or MCP change), autosave, and the design language.
- **Drag** from the library comes later (the spec's Track D). Click-to-add comes first.
- The spec also fixes the **per-set `rest_s` drop** (§12).
- **Constraints any implementation must keep:**
  - A three-pane layout is a **new pattern**: the rule goes into `app/DESIGN_SYSTEM.md` in the
    same PR (CLAUDE.md "Redesigning a page").
  - Independently scrolling panes must satisfy `app/src/styles.test.ts` (every `overflow-y-auto`
    also sets `overflow-x-*`).
  - "The phone frame" at 320/375 px still applies.
  - Drag means dnd-kit, because native HTML5 drag is forbidden by `app/DESIGN_SYSTEM.md`.

An implementation plan exists next to it:
[`docs/superpowers/plans/2026-12-18-desktop-builder-studio.md`](superpowers/plans/2026-12-18-desktop-builder-studio.md).

### 9.2 Second: import Jimmy's exercises (needs Erik's go)
- 45 missing exercises + 5 videos for exercises we already have, plus whichever of the 65
  uncertain rows Jimmy calls "new". The plan, the dedupe rule and the engine path are in
  [`lenus-comparison/missing-exercises.md`](lenus-comparison/missing-exercises.md) §6: `add_exercise` /
  `POST /api/v1/exercises` → `createExercise()`, and media via `PUT /api/v1/exercises/:id/media/:kind`
  → `setExerciseMedia()`. **Never a second path.**
- Erik or Jimmy downloads the videos from Lenus (or gives the go). Nothing has been downloaded yet.

### 9.3 Then: follow-ups, in this order
(Duplicate week/day and "find similar" are already part of the studio spec.)
1. **Drag from the library** into the middle pane and between days in the outline (the spec's
   Track D and non-goals).
2. **Reusable blocks** (DOMAIN-MODEL §6: `blocks` + `block_exercises`, copy-on-insert with
   `source_block_id`). Warm-up, cool-down, finisher and test types. Gets a Blocks tab in the
   studio's library.
3. **Progression across weeks.** Here we can **beat** Lenus: one workout plus a per-week
   parameter table, or session-indexed progression (DOMAIN-MODEL §6), instead of N hand-edited
   copies.
4. **Library: a muscle-group filter** (and maybe stored alternatives).
5. **Formats:** an AMRAP "max reps" target first, then circuits / EMOM / rounds for time as a
   structured group kind that the coach script can play. Do this only when Jimmy's programs need
   it; none of the inspected templates did.
6. **Week notes / program intro** visible to the athlete. Exercise metadata (level, location,
   contraindications) if the product needs it.

Every server-side change ships its `/api/v1` route and MCP tool in the same PR (CLAUDE.md
"Definition Of Done").

---

## 10. Exercise library comparison

**In short:** the team's own 208 exercises in Lenus: 98 already ours, 65 uncertain, 45 missing.
Every missing one has a video.

| | Count |
|---|---|
| Lenus exercises visible to the account | 1523 (1315 Lenus global + 208 own) |
| Own exercises with video / image / exercise note | 207 / 205 / 13 |
| Ours (production, 2026-12-18) | 291 (242 with video, 49 without) |
| Own Lenus → matched | 98 (21 exact name, 77 manual) |
| Own Lenus → uncertain | 65 |
| Own Lenus → missing | 45 |
| Ours without video where Lenus has one | 5: Bench press, Burpees, Clean and jerk, Seated Arnold press, Strict press |

Full lists, the reasons and the **import plan** are in
[`lenus-comparison/missing-exercises.md`](lenus-comparison/missing-exercises.md). Raw data
(sanitized) is in [`lenus-comparison/data/`](lenus-comparison/data/). Only own exercises were
compared, because Lenus' global library is Lenus' content.

---

## 11. Open questions for Erik / Jimmy

1. **Confirm with Jimmy what he loves most.** Is it the three panes, dragging, the one-line rows,
   the outline, or duplicate week? Show him shots `build-02`, `build-21`, `prog-03` and the studio
   spec.
2. **Import go:** may we import the 45 exercises and the 5 videos? Who downloads the videos from
   Lenus? Can Jimmy decide the 65 uncertain rows (same / new / variant)?
3. **Who owns the seeded exercises** without video (`7a3c1e00-…`)? Only the owner account may
   attach media (`canEditExercise()`).
4. **Autosave vs explicit save:** keep autosave (recommended) and add undo? Or does Jimmy want
   Lenus' "Save template" safety?
5. **Progression model:** do Jimmy's programs need per-week numbers on the same workout (waves),
   or is "copy the week and edit" enough?
6. **Formats:** does Jimmy write circuits, AMRAP or EMOM anywhere? They were not in the inspected
   templates.
7. **Leaving Lenus:** will the team move clients from Lenus to finsksisu.app, and would that
   include programs (51 templates) and not only exercises? Program import was not researched.
8. **Exercise metadata:** do we want level, location and contraindications on the shared list?
9. **Lenus terms:** before importing anything beyond the team's own recordings, check what Lenus'
   terms say about exporting coach content.

---

## 12. Our builder today (for reference)

**In short:** since PR #129 (2026-12-17) the builders are phone pages under `/o/:orgId/train/build/*`,
and the same pages are used on desktop.

- **Routes:** `train/build` (hub: Program, Pass, Övningar), `…/exercises` (gallery),
  `…/workouts/:id` (`WorkoutEditorPage`), `…/programs/:id` (`ProgramEditorPage`). Desktop sidebar
  "Bygg"; the phone reaches them via Konto → Skapa.
- **Workout editor:**
  - `BuildTop` (back, name, `SaveStatusChip`, ⋯), then the rows (`WorkoutRowsBuilder`,
    `SortableRows tone="soft"`; 80 px rows: handle, thumb with the superset badge, name, a
    one-line summary like "3 × 8 @ 80 kg · vila 90 s"), then "Om passet".
  - **Tap a row** → a sheet with `PrescriptionEditor`, the superset letter field, ↑/↓, Klar and
    Ta bort.
  - **Add** → `PickSheet` (bottom sheet) with `ExerciseGallery mode="pick"` (multi-select tiles,
    preview, quick-create). Rows are **appended** with starter values (3 × 10, 3 × 30 s, 3 × 400 m;
    rest 60 s).
- **Program editor:** sequence mode is a sortable list of days, each opening a sheet. Weekly mode
  is a grid (88 px + 7 columns from `md`), with weeks stepped +/−, a dashed + per cell, and a chip
  sheet. The mode locks once days exist.
- **Autosave:** `hooks/useAutosave.ts` (PATCH meta after 1 s, PUT rows/days after 2 s, structure
  changes flush at once, a fingerprint skips identical payloads, and it flushes on unmount, unload
  and hide).
- **Known gaps:**
  - `coach.warnings` and `coach.totals` are not shown.
  - **Likely bug:** per-set `rest_s` written by the API is dropped by the editor on the next save
    (`lib/prescription.ts` `setDraftOf` ignores it, and `isExpressible` doesn't protect it).
    Untested.
  - Exercises are capped at 500 in the list fetch.
  - The legacy `ExercisePicker` is still used by abilities, profiles and session swap.
  - `app/DESIGN_SYSTEM.md` and CLAUDE.md still mention `/coach/*` builders in places.

---

## 13. How this research was done

**In short:** a read-only study on 2026-12-18 by several parallel Claude agents, in Erik's
logged-in Chrome. Nothing in Lenus or in our production data was changed. One accidental local
click was discarded without saving.

- **Tools:** Claude in Chrome (Erik's real, logged-in browser; Lenus coach account, market FI).
  Sources were what the screen showed, the DOM (geometry, dnd-kit attributes), and the page's
  already-loaded state (Apollo GraphQL cache, React props), read in place **with no new
  requests**. Also the public help articles ("Training builder", help.lenus.io article 8906838,
  and the one on progressive plan structures).
- **Templates opened:** "3 Split - Push / Pull / Legs" (simple list), "Russian Squat Routine
  Program" (simple list), "Evolve 3x viikossa vko 1-4" (weekly, 4 × 3), "ATHLETIC-ohjelmointi"
  (weekly, 42 × 2). Also Toolbox → Exercises, Exercise blocks, Media library, and one product's
  wizard (read only, closed with Cancel).
- **Rules followed:**
  - Never press Save or Update.
  - Close every editor with Exit and every dialog with Cancel / Discard.
  - Open menus only to read them.
  - Type only into the exercise-library search box.
  - Download nothing.

  Afterwards the item counts of the opened templates were checked and were unchanged (3 / 3 / 12).
- **The one incident (nothing persisted):**
  - Escape does not close Lenus menus, so the next click landed on **"Add Article below"** in a
    session's ⋮ menu. An "Article 1" item appeared in the editor's *local* state.
  - The network showed only an analytics event (`TrainingBuilder_ItemAdded`) and JS chunk loads,
    and **no GraphQL request**.
  - The page was **reloaded without saving**. Reopening the template showed "Viikko 1 · 3 items",
    unchanged. The builder never autosaves, which is why this was harmless. Shot
    `prog-08-article-item-editor-UNSAVED-discarded.jpg` shows the discarded local state.
- **Our side:**
  - The production exercise list was read through our MCP connector (`get_exercise_names`,
    `search_exercises`; read-only).
  - The code was read in the worktree `/Users/erikwennberg/Desktop/jt-lenus` at `origin/main`
    `61e3964` (includes PR #129).
- **Matching:** automatic name comparison, then a manual pass (§10 and missing-exercises.md §1).
- **Data hygiene:** Lenus media URLs are signed and expire, so they were never recorded (only
  file ids and extensions). The JSON in `lenus-comparison/data/` was checked for signed URLs and
  e-mail addresses before it was copied (none found). It contains exercise names, ids, metadata and
  the team's 13 Finnish exercise cues, and no client or customer data. The screenshots stay out of
  the public repo.
- **Not verified:**
  - The Lenus client app itself (seen only through previews).
  - Whether Lenus has a public API or an export.
  - Arrow-key behaviour in the pill inputs (testing it would have edited).
  - Whether a follower's copy is ever touched by the creator's later edits. The code reads as
    no: `program_deep_copy` copies, and `syncPlansForProgram` syncs the assignments of that
    program.

---

## 14. Screenshot index

**Location (gitignored, on Erik's machine only):**
`/Users/erikwennberg/Desktop/Project-jimmy-training-app/gitignored/lenus-comparison/shots/` —
61 files. They are not in the repo, because they show Lenus' UI and could show client data.
`prog-*` = plan level, `build-*` = session builder, `ex-*` = exercises / blocks / media library.
Screenshots are 1559 px wide (CSS px × 0.90).

| File | What it shows |
|---|---|
| prog-01-template-list.jpg | Template list: search, Name / Structure / Number of items / Attached to products, delete icons |
| prog-02-template-list-pagination.jpg | Pagination "1-50 of 51" |
| prog-03-weekly-editor-overview.jpg | **Weekly-release editor, all three panes + rail** |
| prog-04-week-menu.jpg | Week ⋮: Add Fitness Workout, Add Article, Duplicate, Delete |
| prog-05-session-rename-tooltip.jpg | "Double-click on the title to rename it" |
| prog-06-left-pane-session-hover.png | Outline hover: drag handle + ⋮ |
| prog-07-session-menu.jpg | Session ⋮: Add … below, Duplicate, Delete |
| prog-08-article-item-editor-UNSAVED-discarded.jpg | Article editor — the accidental local item, discarded, never saved |
| prog-09-week-module-description.jpg | Week "Module description" dialog |
| prog-10-plan-settings-top.jpg | Plan settings: based on, name, intro text |
| prog-11-plan-settings-structure.jpg | Plan structure options + phone preview with locked weeks |
| prog-12-plan-settings-volume-language-cover.jpg | Planned volume, exercise language, cover |
| prog-13-session-options.jpg | Session options: name, category, image, workload, equipment |
| prog-14-session-category-list.jpg | Session categories |
| prog-15-right-pane-formats.jpg | Formats tab |
| prog-16-right-pane-blocks.jpg | Blocks tab |
| prog-17-library-collapsed.jpg | Library collapsed via the rail; middle full width |
| prog-18-session-outline-expanded-week2.jpg | Session expanded into a mini-outline of groups |
| prog-19-outline-jump-to-block.jpg | Click in the outline scrolls the middle to the group |
| prog-20-exit-confirm-no-autosave.png | Exit guard (no autosave) |
| prog-21-simple-list-editor.jpg | Simple-list template |
| prog-22-exercise-row-hover-actions.png | Row hover: find similar, add weight / rest / note |
| prog-23-athletic-42-weeks-editor.jpg | 42-week plan in the outline |
| prog-24-athletic-plan-settings-intro.jpg | Intro text explaining RIR |
| prog-25-product-lite-membership-info.jpg | Lite membership product wizard, step 1 |
| prog-26-product-offering-training-templates.jpg | Product offering: training templates multi-select |
| build-01-templates-list.jpg | Training templates list |
| build-02-editor-three-pane-push.jpg | **The builder, three panes** (Push session) |
| build-03-exercise-row-zoom.png | Straight-set card with pills and hover icons |
| build-04-row-tooltip-add-weight.png | Tooltip "Add weight" |
| build-05-rep-unit-dropdown.jpg | Metric units: reps, m, km, sec, minutes, kcal, breaths, max |
| build-06-set-group-menu-convert.jpg | Straight-set ⋮: convert to … / add rest after |
| build-07-formats-tab.jpg | Formats tab |
| build-08-blocks-tab.jpg | Blocks tab: mosaics + tag pills |
| build-09-library-row-hover.png | Library row hover (whole row = drag source) |
| build-10-library-filter-popover.jpg | Filter: equipment, muscle groups, own, has video |
| build-11-library-search-squat.jpg | Live search "squat" |
| build-12-pull-session-max-reps-rename-tooltip.jpg | "max" reps (AMRAP) row |
| build-13-superset-group.jpg | Superset card |
| build-14-superset-zoom-drop-target.png | Rounds pill + "Drag exercise to add" zone |
| build-15-superset-menu.jpg | Superset ⋮ menu |
| build-16-session-options-dialog.jpg | Session options dialog |
| build-17-left-outline-expanded.jpg | Outline expanded to exercises |
| build-18-video-hover-preview.jpg | Floating video preview |
| build-19-find-similar-mode.jpg | "Add similar exercises to Squat" |
| build-20-similar-mode-preset-filter.png | Similar mode pre-filters the muscle group |
| build-21-weekly-evolve-session-weight-rpe-notes.jpg | **Weekly plan: superset with kg, RPE and note lines** |
| build-22-zoom-kg-rpe-note-chips.png | kg / RPE pills, notes, icons that disappear |
| build-23-load-unit-dropdown-kg-1rm-rpe.jpg | Load types: kg, % 1RM, RPE |
| build-24-rest-after-superset-minutes.jpg | "Rest time after superset"; minutes metric |
| build-25-zoom-rest-between-sets-chip.png | sets / 6-8 reps / RPE / 120 sec on one line |
| build-26-exit-unsaved-confirm.jpg | Exit confirmation |
| build-27-russian-squat-kg-and-set-note.jpg | Empty kg; the %1RM intent written as a note |
| build-28-exercise-blocks-list.jpg | Toolbox → Exercise blocks list |
| build-29-edit-block-dialog-superset-AB.jpg | Block dialog: A/B superset badges, assigned volume |
| build-30-block-type-options.jpg | Block types: Cool down, Finisher, Full session, Warm up |
| build-31-block-dialog-notes.jpg | Block preview with notes |
| ex-exercise-list.jpg | Toolbox → Exercises list |
| ex-exercise-detail-dialog.jpg | "Update Exercise": en/fi names, note, stimulus, level, location, equipment, client-app preview |
| ex-exercise-blocks.jpg | Exercise blocks |
| ex-media-library.jpg | Media library |
