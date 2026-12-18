# The desktop builder studio — design

**Date:** 2026-12-18 · **Status:** decided, ready to build (decisions made by Erik in advance, relayed
in the brief; nothing in here waits on a question) · **Plan:**
[`../plans/2026-12-18-desktop-builder-studio.md`](../plans/2026-12-18-desktop-builder-studio.md)

**Inputs:** the Lenus research of 2026-12-18 (session editor, program level, screenshots
`build-*.jpg` / `prog-*.jpg` in the research scratchpad, summarised in §2), the inventory of our
own builders after PR #129 (`features/build/*`), `app/DESIGN_SYSTEM.md` (the contract, "The phone
frame", "The builders on the phone, 2026-12-17"), `DESIGN.md`, `docs/superpowers/specs/2026-08-28-editor-drilldown-autosave-design.md`
(the autosave engines), `docs/superpowers/specs/2026-11-23-digital-coach-design.md` (the coach
script — its §6.4 "show warnings and totals in the builder" is closed by this spec).

---

## 0. Summary

Jimmy builds programs on a computer. He loves the template builder of the competitor Lenus because
everything is on one screen: the plan outline on the far left, the session being built in the
middle, the exercise library on the far right. Ours, since PR #129, is a phone page stretched to a
640px column: you see one row's prescription at a time, in a sheet, and the library is a sheet you
open and close for every batch of exercises.

This spec adds a **studio** for screens ≥ `lg` (1024px): three panes that scroll on their own
under a slim top bar, the app sidebar folded away. The **workout studio** has the workout's
outline (name, "Om passet", a jump list, the coach's totals and warnings) on the left, the rows
with an **inline one-line editor** in the middle, and the exercise library on the right (search,
movement pills, pictures, video preview, "Hitta liknande", quick create, **+ inserts after the
selected row**). The **program studio** puts the program's outline on the left (ordered days, or
weeks → weekdays → days, with **Duplicera dagen** and **Duplicera veckan**), the selected day's
workout in the middle (the same middle as the workout studio) and the same library on the right.

What does not change: the phone and everything below `lg` (same pages, same sheets, pixel for
pixel); the data model; the server (no route, no migration, no `/api/v1` or MCP change); the
autosave engines (meta PATCH, rows PUT, days PUT); the design language (paper, ink, one green,
Bricolage + Inter, the builders' soft recipes). One bug is fixed on the way: per-set rest written
through the API is silently dropped by the builder today (§9).

---

## 1. Goals and non-goals

### 1.1 Goals

| # | Goal | Measured by |
|---|---|---|
| G1 | Build a workout without leaving one screen: find, add, set numbers, reorder, group — no sheet on desktop | A 6-exercise strength workout is built from empty with the keyboard and mouse only, without a sheet opening (manual check in the PR, timed against today's page) |
| G2 | A plain row takes two numbers and no extra click | Sets × reps and the load value are inputs on the row's single line |
| G3 | Additions land where you are | "+" on a library item inserts after the selected row; the new row becomes the selection, so repeated "+" builds in order |
| G4 | The coach's view is visible while building | Estimated time, total sets, equipment and `coach.warnings` (in plain Swedish) are in the left pane, updated after every save |
| G5 | A 4-week program is a two-minute job | Build week 1, **Duplicera veckan** three times; or a sequence day duplicated in one click |
| G6 | Nothing we have that Lenus lacks is hidden | Per-set variation, %RM with the builder's own kilos, zones, tempo, RIR, coach warnings, autosave and the open API all stay reachable in the studio |
| G7 | The phone is untouched | Every existing phone test green without edits; the phone frame check at 320/375 passes unchanged |

### 1.2 Non-goals (follow-ups, §16)

Lenus "Formats" (dropset, circuit, EMOM, AMRAP as first-class structures); reusable blocks
(warm-up/finisher saved and dropped in); a week-to-week progression engine; a client preview; drag
in the outline (rows between days); an atomic server "copy week with own workouts" endpoint.

---

## 2. What we take from Lenus, and why

| Lenus does | We take it? | Why / how ours differs |
|---|---|---|
| Full-screen builder, the app nav disappears | **Yes** — the studio folds the 248px sidebar away (§4.1) | At 1280px the sidebar would eat a fifth of the screen and squeeze the middle to ~470px, too narrow for the one-line row |
| Three fixed columns, each scrolling on its own; headers stay put | **Yes** | Same shape; our widths are in §4.2 |
| A 52px rail that collapses the library | **Yes, on both sides** | Lenus only collapses the right; we also collapse the outline, because between 1024 and 1279px only two wide panes fit |
| The exercise row is the editor: `[5 sets] [6-8 reps ▾]`, optional fields added on demand | **Yes**, adapted | One line: sets × target @ load · vila. Our model is richer (per-set variation, 11 load kinds, zones, tempo, RPE and RIR), so the line edits the numbers and **Mer** expands the full editor inline — never a dialog |
| Ranges ("6-8") as first-class | Already have it (`reps_range`) | Shown as `[8]–[12]` on the line |
| Library row = thumbnail + name; video preview anchored to the row | **Yes** | Our pictures are 4:5 (Sara's), so the thumb is 48×60; the preview expands inline in the pane (THE `Sheet` stays the only overlay) |
| Drag from library into the session | **Later** (Track D) | Click-to-add first ("+" and Enter in the search). Drag is a separate task once click works |
| "Find similar exercises" pre-filters by muscle group | **Yes** — **Hitta liknande** | Same movement pattern, ranked by shared primary/secondary muscles (§7.4) |
| "Create and add exercise" without leaving | Already have it (`QuickCreate`) | Moves into the pane |
| Superset as a card with rounds; no A1/A2 in the builder | **Partly** | Our superset is a letter on rows (`superset_group`) that the coach script runs in rounds. We add **Gruppera som superset** (next free letter) and **Dela upp** on selected rows, keep A1/A2 badges (Lenus' weak point) |
| Computed "25 sets (6 exercises)", required equipment | **Yes, better** | Our numbers come from THE coach script (`coach.totals`) — estimated minutes, sets — plus equipment, plus `coach.warnings` |
| Outline: weeks → sessions, expand a session into its groups, click to jump | **Yes** | Workout outline = jump list of rows; program outline = days / weeks → weekdays → days |
| Week ⋮ → Duplicate | **Yes** — **Duplicera veckan**, to the next week or a chosen one, replace or append | Through the existing days PUT. Ours references the same workouts by default; "with own copies of the workouts" is an option (§8.4) |
| Explicit Save + exit guard, no autosave | **No** | We keep autosave; it is one of our advantages (G6) |
| Same prescription on every set, intensity in notes, no tempo/RIR, no progression | **No** | Those are Lenus' weaknesses — we keep our model |

---

## 3. The surfaces

| Route | Below `lg` (unchanged) | `lg` and up (new) |
|---|---|---|
| `/o/:orgId/train/build/workouts/:workoutId` | today's page (`WorkoutRowsBuilder` + sheets) | **workout studio** |
| `/o/:orgId/train/build/programs/:programId` | today's page (`SequenceDaysBuilder` / `WeeklyGridEditor` + sheets) | **program studio** (Track C; until it ships, today's page plus the duplicate actions of Track B) |
| `…/workouts/new`, `…/programs/new`, the lists, the hub, the exercise pages | unchanged | unchanged (they keep the `build` column) |

The switch is a media query (`(min-width: 1024px)`) read by the editor page, not a route: the
draft state and the autosave engines live in one hook above both layouts (§10), so a window
resized across 1024px swaps the layout without losing or re-saving anything.

---

## 4. Layout

### 4.1 The frame

```
┌────────────────────────────────────────────────────────────────────────────────────────────┐
│ ← Pass │ Knäböjsdag A ✎                         Sparat ✓                         ⋯   │ top bar 56px
├───────────┬──────────────────────────────────────────────────────────┬─────────────────┬───┤
│ OUTLINE   │ MIDDLE (scrolls)                                         │ LIBRARY         │   │
│ (scrolls) │ ┌ selection toolbar (sticky, when something is selected)┐│ (scrolls)       │ r │
│ Om passet │ │ 2 markerade · Gruppera som superset · Dela upp · …    ││ [Sök övning   ] │ a │
│ Övningar  │ └───────────────────────────────────────────────────────┘│ Alla Knäböj Höft│ i │
│  1 Knäböj │ ┌ white card ─────────────────────────────────────────────┐│ Filter (1)      │ l │
│  2 RDL  ! │ │⋮⋮ [img] Knäböj                          ⇄ ≈ ⋯ ✕  ││ ┌img┐ Frontböj  ▶ + │   │
│  3 …      │ │        [4] set × [6] reps @ [80] % av [1]RM · vila [180] s Mer▾││ └───┘ knäböj·skivst │
│ Så går    │ │ A ┃ [img] Rodd  …                                          ││ …               │   │
│ passet    │ │ A ┃ [img] Armhävning …                                     ││                 │   │
│ ca 52 min │ └─────────────────────────────────────────────────────────┘│ Skapa "…"       │   │
│ 24 set    │                                                            │                 │   │
│ Att se över│                                                           │                 │   │
└───────────┴──────────────────────────────────────────────────────────┴─────────────────┴───┘
```

- The studio is `flex h-[100dvh] flex-col`; the document itself never scrolls (each pane does).
- **The app sidebar is folded away while a studio is on screen.** `AppShell` reads a small chrome
  context (`components/shell/chrome.tsx`); the studio sets `studio: true` in a layout effect while
  mounted at `lg+`, and `Sidebar` gets `lg:hidden`. `BuildLayout` reads the same flag and renders
  `PageColumn column="studio"` (below `lg` identical to `build`; at `lg` `lg:max-w-none lg:p-0`,
  no bottom padding). The top bar's back link is the way out (BackLink → the list, or
  `state.from` when you drilled in), so the sidebar is never needed while building. Leaving the
  studio (navigate, resize below `lg`, unmount) clears the flag.
- **Top bar** (`h-14 shrink-0 border-b border-line-soft bg-paper px-4 flex items-center gap-3`):
  `BackLink` · the name as a borderless inline input (`font-display text-[1.25rem]`, `min-w-0
  flex-1 truncate`, writes through the meta engine like the "Om passet" field) · `SaveStatusChip` ·
  the ⋯ `QUIET_ICON` (opens the existing menu `Sheet`: Duplicera · Ta bort with the inline
  confirm). No green in the bar.

### 4.2 Widths and breakpoints

| Viewport | Outline (left) | Middle | Library (right) | Rule |
|---|---|---|---|---|
| < 1024 (`< lg`) | — | — | — | No studio. Today's page. |
| 1024–1279 (`lg`) | 240px open / 52px rail | `min-w-0 flex-1` (≥ 612px) | 340px open / 52px rail | **At most one side pane open.** Opening one folds the other to its rail. Default: library open, outline on its rail (building needs the library). |
| 1280–1439 (`xl`) | 256px | `min-w-0 flex-1` (≥ 664px with both open) | 360px | Both may be open. Default: both open. |
| ≥ 1440 (`min-[1440px]:`) | 280px | `min-w-0 flex-1` | 400px | Both open by default. |

- Panes are flex children: `shrink-0` with the widths above (`w-[240px] xl:w-[256px]
  min-[1440px]:w-[280px]`, `w-[340px] xl:w-[360px] min-[1440px]:w-[400px]`), the middle `min-w-0
  flex-1`. Dividers are hairlines (`border-r` / `border-l border-line-soft`), never shadows.
- The middle's content column is `mx-auto w-full max-w-[860px] px-6 pt-6 pb-24`.
- **Rails** (`w-[52px] shrink-0 flex flex-col items-center gap-2 py-3`): 44px round quiet icon
  buttons with `aria-label` + `title` and `aria-expanded`/`aria-controls`. Left rail: the outline
  icon, and under it a small count badge of `coach.warnings` (the green badge recipe of the bell)
  so a folded outline still says "something to check". Right rail: the dumbbell icon ("Visa
  övningsbiblioteket").
- The user's open/closed choice per side is remembered per device (`localStorage`
  `studio.panes` = `{ left: boolean, right: boolean }`), still subject to the lg rule. An empty
  workout always opens the library.
- Below 1024 nothing of this renders; the phone frame rules stay exactly as they are.

### 4.3 Scrolling

| Element | Classes |
|---|---|
| Each pane body | `min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain` (the `styles.test.ts` rule: every own scroller states its x-axis) |
| Pane headers (outline header, library search block) | outside the scroller, `shrink-0` — they never scroll away |
| Middle selection toolbar | `sticky top-0 z-10 bg-paper border-b border-line-soft` inside the middle scroller |
| Selecting a row from the outline or after an insert | `el.scrollIntoView({ block: 'nearest' })` on the row inside the middle pane |

### 4.4 Visual language

Inspiration from Lenus' **structure**, not its look:

- Paper ground everywhere; panes divided by `border-line-soft` hairlines; no pane shadows.
- Content inside panes uses the builders' soft recipes (`app/DESIGN_SYSTEM.md` "The builders on the
  phone"): the rows sit in ONE white card (`SortableRows tone="soft"`), library results in one
  `LIST_CARD`, facts as `FACT` chips, quiet pills (`QUIET_SMALL`, `QUIET_ICON`), `START_SMALL`
  for the one "add" accent. Headings `font-display`; numbers `tabular-nums`.
- **No full green button in the studio** except the empty-state call to action (the studio has no
  "Save"; the yes is everywhere small). The library's "+" is a 36px `bg-accent-tint text-accent`
  circle.
- Pointer-first sizes (≥ `lg` means mouse/trackpad): compact inputs `h-10` (40px), icon buttons
  36px inside a 40px target. Text in inputs stays 16px. Nothing is reachable only by hover: row
  actions are visible on hover **and** when the row is selected or has focus within.

---

## 5. Component tree

```
WorkoutEditorPage
└─ EditWorkout → EditLoaded
   ├─ useWorkoutEditor(workout)            ← state + the two autosave engines (extracted, §10)
   ├─ < lg: today's page (BuildTop · WorkoutRowsBuilder · Om passet) — unchanged
   └─ ≥ lg: WorkoutStudio
      └─ StudioScope (context: active editor, library mode)                 studio/StudioContext.tsx
         └─ StudioFrame  top={StudioTopBar} left right middle                studio/StudioFrame.tsx
            ├─ left:   WorkoutOutline                                        studio/WorkoutOutline.tsx
            │          ├─ OutlineHeader (Om passet · Övningar)
            │          ├─ JumpList (index · name · summarizeTargets · warning/invalid dot)
            │          ├─ CoachTotals (ca N min · N set · N övningar · utrustning)
            │          └─ CoachWarnings (plain Swedish, click → select the row)
            ├─ middle: view === 'rows'  → RowsPane                           studio/RowsPane.tsx
            │                              ├─ SelectionToolbar
            │                              └─ SortableRows tone="soft" → StudioRow  studio/StudioRow.tsx
            │                                   ├─ CompactLine (numbers inline)
            │                                   └─ expanded: PrescriptionEditor + superset + guide chips
            │          view === 'about' → AboutPane (WorkoutMetaFields + cover MediaSlot)
            └─ right:  LibraryPane                                           studio/LibraryPane.tsx
                       ├─ search · movement pills · inline filters · mode header
                       ├─ LibraryItem × n (thumb · name · meta · ▶ · +/Byt) + inline preview
                       └─ QuickCreate (moved to exercises/QuickCreate.tsx)

ProgramEditorPage → EditLoaded
├─ useProgramEditor(program)               ← extracted, Track C
├─ < lg: today's page (+ Track B's duplicate actions)
└─ ≥ lg: ProgramStudio                                                       studio/ProgramStudio.tsx
   └─ StudioScope → StudioFrame
      ├─ left:   ProgramOutline (sequence days | weeks → weekdays → days)    studio/ProgramOutline.tsx
      ├─ middle: DayHeader + (DayWorkout key=workoutId → useWorkoutEditor → RowsPane)
      │          | RestDayPanel | ProgramAbout | ProgramShare
      └─ right:  RightTabs [Övningar → LibraryPane | Pass → WorkoutsPane]
```

**Pure helpers** (each with a test file): `lib/prescription.ts` (rest fix), `lib/workout-rows.ts`
(new: starter row, insert after, move a block, group/ungroup, next free letter, swap),
`exercises/gallery-filter.ts` (+ `similarTo`), `studio/coach-view.ts` (warnings → rows, totals,
equipment), `lib/program-days.ts` (+ `duplicateDay`, `copyWeek`, `weekDays`, `canAddDays`).

---

## 6. The workout studio

### 6.1 Left — the outline

Top to bottom (`WorkoutOutline`):

1. **Header** (outside the scroller): two 40px quiet tabs-as-buttons, **Övningar** and **Om
   passet**, switching the middle's view (`view: 'rows' | 'about'`). Lenus hides session meta in a
   dialog; ours is the middle pane itself — no overlay.
2. **Jump list**: one 40px row per draft — index (`tabular-nums text-faint`), the name
   (`truncate`, `breakAfterSlash` not needed on one line), the superset badge ("A1"), the targets
   (`summarizeTargets`, muted). A danger dot for a row with a validation error, an amber/ink dot
   (`bg-rest-ink`) for a row the coach warns about. Click = select that row in the middle and
   scroll it into view (and switch the view to Övningar). The selected row is `bg-paper-2`.
3. **Så går passet** (`CoachTotals`): from `workout.coach.totals` of the LAST SAVED workout —
   `ca 52 min` (`estimated_s`, rounded to whole minutes, `formatDuration`), `24 set`
   (`totals.steps`), `6 övningar` (drafts), `varav 12 min arbete` when `work_s > 0`. Then
   **Utrustning**: one `FACT` chip per distinct `equipment` of the rows' exercises (from the
   already-loaded `useExercises` list; display only — a union, no decision). If the workout's own
   `est_duration_min` is set and differs from the estimate by more than 20 %, a muted line "Du
   har angett 45 min". While the save status is not `saved`, the block is `opacity-60` with a
   muted "Uppdateras när passet sparats".
4. **Att se över** (`CoachWarnings`): one line per `coach.warnings[]` entry, in plain Swedish by
   code (§13), prefixed with the exercise name: "Knäböj — ingen vila efter övningen, så klockan
   räknar uppåt." Click = select the row and expand it with focus on the field the warning is
   about (rest → the rest field; time → the target kind pills). Empty list: "Inget att se över —
   coachen kan köra hela passet." Mapping: a warning's `position` → the server row at that
   position (`workout.rows`) → its `id` → the draft with that `id` (`coach-view.ts`
   `warningsByKey`). Shown only when the status is `saved` (otherwise stale positions could point
   at the wrong row; the block shows the stale note instead).

The outline header and the totals are the "Lenus Session options → Workload / Required
equipment" facts, always visible instead of behind a dialog.

### 6.2 Middle — the rows

`RowsPane` = the selection toolbar + ONE `SortableRows tone="soft"` (THE drag-to-reorder
primitive, unchanged) whose `renderItem` is a `StudioRow`.

**The compact line** (`StudioRow`, min 72px; the handle is SortableRows' own):

```
⋮⋮ [thumb 48×60] Knäböj                                              ⇄  ≈  ⋯  ✕
   [A1]          [4] set × [6] reps @ [80] % av [1]RM · vila [180] s       Mer ▾
```

| Draft | What the line shows |
|---|---|
| uniform, `reps` | `[n] set × [v] reps` |
| uniform, `reps_range` | `[n] set × [min]–[max] reps` |
| uniform, `time_s` / `distance_m` | `[n] set × [v] s` / `[v] m` |
| load `kg` / `percent_top_set` / `rpe` / `rir` / `percent_max_hr` / `watts` / `percent_ftp` | `@ [v] <unit word>` (`load.*` words as today) |
| load `percent_rm` | `@ [v] % av [r]RM` (two inputs) |
| load `zone` | `@` `ZoneBars` + level word as a button (opens Mer with focus on the level pills) |
| load `bodyweight` | `@ Kroppsvikt` (text) |
| load `free` | `@ [text]` (one `w-[160px]` input) |
| rest | `· vila [s] s` (the row's `rest_s`; empty shows placeholder "–") |
| **varied** (`uniform === false`) | the read-only summary (`summarizePrescription`, e.g. `8/8/6 @ 80/80/85 kg · vila 90 s`) + a `FACT` "Varierar per set"; click = Mer |
| **raw** (`draft.raw`, written by the API in a shape the builder cannot express) | the stored summary + `FACT` "Skriven via API"; Mer shows `StoredPrescription` as today |

- Inputs are `NumberInput` (`inputMode` numeric/decimal, `tabular-nums text-right`, `h-10`), widths
  `w-[56px]` sets, `w-[64px]` target, `w-[72px]` load, `w-[64px]` rest. The unit words are text
  buttons: a click opens **Mer** with focus on the matching kind pills — kinds are changed only in
  the expanded editor, so the line needs no dropdown (no native `<select>`, no new overlay).
- The line wraps (`flex flex-wrap items-center gap-x-2 gap-y-1`) at narrow middles; it never
  scrolls sideways.
- A validation error (`validateDraft`) puts `invalid` on the offending input and one
  `text-[0.85rem] text-danger` line under the compact line.
- **Row actions** (36px quiet icon buttons, visible on hover, on selection, on `:focus-within`;
  always in the tab order): **⇄ Byt övning** (library → swap mode for this row), **≈ Hitta
  liknande** (library → similar mode), **⋯** (a small inline menu row under the line: Öppna
  övningen · Duplicera raden · Flytta upp · Flytta ner — inline, not a popover), **✕ Ta bort**.
- **Mer ▾ / Mindre ▴** expands the row inline (one expanded row at a time, `expandedKey`):
  `PrescriptionEditor` as it is today (target kind pills, load kind pills, Samma alla set /
  Variera per set, per-set lines with RPE/RIR and — new — per-set rest, rest/tempo/notes), the
  superset letter `Input` (`w-[120px] font-mono uppercase`), a link "Öppna övningen", and — when
  the last saved coach script has them — the **builder's own numbers** for the row's first set
  (`guideChips` from `lib/coach.ts`: "80 % av 1RM = 95 kg för dig"; a zone's targets "152–171
  slag/min"), labelled "Med dina värden". That is our %RM-to-kilos and zones advantage, visible
  while building (G6).
- **Supersets**: consecutive rows with the same `superset_group` draw a 3px `bg-accent` rail on
  their left edge (inside the card, under the handle column) and the first row of the run carries
  a caption above its name: "Superset A · 4 varv" (`text-[0.8rem] font-semibold text-accent`;
  rounds = the largest set count in the group). The A1/A2 badge stays on the thumb.

**Selection toolbar** (sticky, visible when ≥ 1 row is selected): "2 markerade" · **Gruppera som
superset** (enabled when ≥ 2 rows are selected and they stand next to each other) · **Dela upp**
(enabled when a selected row is in a group) · **Ta bort** · **Avmarkera**. Disabled buttons carry
the reason as `title` ("Markera övningar som står i följd"). After **Ta bort**, the toolbar shows
"Borttagen · Ångra" for 6 s (`role="status"`); Ångra puts the rows back at their indices (a
structural change, saved at once).

**The "about" view**: `WorkoutMetaFields` + the cover `MediaSlot` in a `SoftCard`, exactly the
phone's "Om passet" card, in the middle column.

**Empty workout**: the middle shows a `SoftCard` centred in the column: "Passet är tomt. Välj
övningar i biblioteket till höger — klicka + eller skriv ett namn och tryck Enter." The library
is forced open. No green (the library's "+" is the action).

### 6.3 Right — the library

`LibraryPane` reuses the gallery's data and filter code (`useExercises`, `useExerciseImages`,
`filterExercises`, `hasExactName`, `QuickCreate`) but not its tile grid — 4:5 tiles in two
columns would show ~6 exercises per screen; a list shows ~10.

- **Header** (outside the scroller): the search (`SEARCH` recipe, placeholder "Sök övning — Enter
  lägger till"), the movement pills (wrapping, `PillButton` look at 36px), a **Filter (n)** button
  that expands an inline block (load type, equipment, video — the same pills as the phone's
  filter sheet; no sheet on desktop), and the mode header when a mode is on (§6.3.2).
- **Insertion hint** (one muted line under the header): "Läggs in efter Knäböj" / "Läggs in sist"
  — so the coach always knows where "+" lands.
- **Items** (`LIST_CARD`, 72px rows, `flex items-center gap-3 px-4 py-2`): thumb `h-[60px]
  w-[48px] rounded-control object-cover` (letter fallback on `paper-2`), name (`font-display
  text-[1rem]`, `breakAfterSlash`, `[overflow-wrap:anywhere]`), meta "movement · equipment"
  (`text-[0.8rem] text-muted truncate`), "I passet" (`text-faint`) when the exercise is already
  in the workout; right: ▶ (36px, only with video) and **+** (36px accent-tint circle, `aria-label`
  "Lägg till Knäböj"). In swap mode the + is replaced by a `QUIET_SMALL` **Byt**.
- **Preview**: ▶ (or a click on the row body) expands the item inline: `DemoVideo` `max-w-[220px]`
  (the picker width rule), the description (3 lines, `line-clamp-3`), primary muscles. One open at
  a time; the media URL is fetched only when opened (`useExerciseMediaUrls(…, enabled)`).
- **Create**: when the search has no exact name, the list ends with the dashed row "Skapa "…""; it
  opens `QuickCreate` inline in the pane; "Skapa och lägg till" creates (get-or-create by name,
  as today) and inserts (or swaps, in swap mode).
- Below 1280 with the library open, the outline is on its rail; nothing else changes.

#### 6.3.1 Adding

| Action | Result |
|---|---|
| **+** on an item | `insertAfter(drafts, anchorKey, [starterDraft(ex)])` — anchor = the last selected row in list order, or none → end. The new row becomes the (only) selection, is scrolled into view; focus stays on the + so the next + adds after it. Structural → saved at once. |
| **Enter** in the search | adds the FIRST shown result the same way, keeps focus in the search and selects its text (type → Enter → type → Enter builds a workout). With no result and text in the field, Enter opens QuickCreate with that name. |
| Starter values | today's (`WorkoutRowsBuilder` `newDraft`, moved to `lib/workout-rows.ts` `starterDraft`): 3 × 10 reps / 3 × 30 s / 3 × 400 m by load type, rest 60 s. The phone uses the same function. |

#### 6.3.2 Modes

| Mode | Opened by | Header | Items | Leave |
|---|---|---|---|---|
| browse | default | — | + adds | — |
| **similar** to row R | ≈ on R | "Liknar Knäböj" + ✕ | filtered by `similarTo(R.exercise)`; + adds **after R** | ✕, Esc in the pane, or selecting another row |
| **swap** row R | ⇄ on R | "Byt Knäböj mot …" + ✕ | starts filtered by `similarTo`, a "Visa alla" link clears the filter but keeps the mode; **Byt** replaces R's exercise | ✕, Esc, or after a swap |

`similarTo(target, all)` (pure, `gallery-filter.ts`): every other exercise with the same
`movement_pattern`, ranked by shared muscles (2 points per shared primary, 1 per shared
secondary), then by name; when the target has no muscles, the movement pattern alone. Lenus
pre-filters by one muscle group; ours ranks.

**Swap** (`swapExercise(draft, ex)`): the row keeps its id, its superset letter and its whole
prescription; only `exercise_id` and `exercise` change (the RPC updates `exercise_id` in place).
If the new exercise is timed and the row has no time, the coach warning says so — the swap itself
never guesses numbers.

### 6.4 Selection and keyboard

**State** (in `RowsPane`, per mounted editor):

```ts
interface RowSelection {
  keys: string[]          // selected draft keys, in list order
  anchor: string | null   // for Shift-ranges
  expanded: string | null // the one row showing Mer
}
```

| Input | Effect |
|---|---|
| Click on a row's body (not an input/button) | select only it |
| Shift + click | select the contiguous range anchor…row |
| ⌘/Ctrl + click | toggle it (selection may be non-contiguous; grouping then disabled) |
| Click on an outline row / a warning | select it (+ expand, for a warning) |
| `↑` / `↓` on a focused row (the row's name button holds the focus) | move focus and selection to the neighbour; with Shift, extend |
| `Alt+↑` / `Alt+↓` | move the selected contiguous block one step (`moveBlock`), structural |
| `Enter` on a focused row | toggle Mer |
| `Delete` / `Backspace` on a focused row (never inside an input) | Ta bort (with Ångra) |
| `Esc` | collapse Mer → else clear the library mode (focus in the library) → else clear the selection |
| `/` (focus not in a text field) | open the library if folded and focus its search |
| `Enter` in the library search | add the first result (§6.3.1) |
| Tab | runs line by line: handle → name → sets → target → load → rest → Mer → actions; then the next row |

The drag handle keeps SortableRows' keyboard sensor (Space to lift, arrows, Space to drop).
Selection keys survive saves because a saved new row keeps its local key (§10.2).

---

## 7. Grouping and helpers (pure, `lib/workout-rows.ts`)

| Function | Contract |
|---|---|
| `starterDraft(ex)` | the phone's current starter row (moved, unchanged) |
| `insertAfter(drafts, anchorKey \| null, add)` | `add` placed right after the anchor; anchor unknown or null → appended |
| `isContiguous(drafts, keys)` | the keys' indices form one unbroken run |
| `moveBlock(drafts, keys, dir)` | a contiguous block moved one step up/down; no-op at the edges or when not contiguous |
| `nextFreeGroup(drafts)` | the first of `A…Z` not used by any row (case-insensitive); after Z: `A2`, `B2` … (the column allows `[A-Z0-9]{1,8}`) |
| `groupAsSuperset(drafts, keys)` | requires ≥ 2 contiguous keys; gives them `nextFreeGroup`; a group that is left with ONE row elsewhere loses its letter (a group of one means nothing to the coach script) |
| `ungroup(drafts, keys)` | every group touched by `keys` is cleared on ALL its rows ("Dela upp" splits the whole superset) |
| `swapExercise(draft, ex)` | §6.3.2 |
| `removeKeys(drafts, keys)` → `{ next, undo }` | `undo()` returns the list with the rows back at their old indices |

---

## 8. The program studio

### 8.1 Left — the program outline

**Header** (outside the scroller): the program's facts as `FACT` chips (Veckovis · 8 veckor · 24
pass, or Ordningsföljd · 12 dagar; Publikt when public), and three 40px quiet buttons switching
the middle's view: **Dagar** (the day editor), **Om programmet** (`ProgramMetaFields` + cover),
**Dela** (the existing share card with its own confirm — never through autosave, so the `400
empty_program` answer is shown). The name sits in the top bar (inline input, meta engine).

**Sequence mode**: `SortableRows tone="soft"` of compact 56px day rows: "Dag 3" (`tabular-nums
text-faint`), the title (`dayTitle`), meta (`6 övn · 45 min`), Valfritt chip, a sand "Vila" square
for rest days. The selected day is `bg-paper-2`. Row actions on hover/selection/focus: **Duplicera
dagen** (Track B's `duplicateDay`: a copy right after it, same workout reference), **⋯** inline
(Lägg till vilodag efter · Ta bort). Footer: **+ Lägg till dag** (switches the right pane to
**Pass**; picking inserts after the selected day) and **+ Vilodag**.

**Weekly mode**: one accordion card per week ("Vecka 3 · 4 pass", chevron); the selected day's
week is open; several may be open. Inside: seven 36px weekday rows (`Mån` … `Sön`, muted), each
with its day chips (selectable, the weekly chip recipe) and a 32px dashed **+** that makes that
cell the insertion target and switches the right pane to **Pass** ("Lägg till i vecka 3,
onsdag"). The week header's ⋯ (inline) holds **Duplicera veckan…** (opens Track B's
`DuplicateWeekSheet` — THE `Sheet`; on desktop it is the bottom sheet, the one overlay we allow).
Footer: the existing `− 8 veckor +` stepper (remove only when the last week is empty).

### 8.2 Middle — the selected day

- **DayHeader** (top of the middle column, a `SoftCard`): "Dag 3" or "Vecka 3 · onsdag" as an
  eyebrow-sized muted line, the workout's name as `H2` with a link "Öppna passet" (the workout
  studio), `DayFields` (label, notes, valfritt), for weekly the move controls (week
  `NumberInput` + weekday `Pills`, as today's `DayEditor`), and **Duplicera dagen** / **Ta bort
  dagen**. Day fields write through the days engine (debounced — every days PUT rebuilds follower
  queues, so text stays off the keystroke path, as today).
- Under it, the **workout's rows**: `DayWorkout key={workoutId}` loads `useWorkout(orgId,
  workoutId)`, runs its own `useWorkoutEditor` and renders the same `RowsPane` as the workout
  studio, registered as the scope's active editor so the library adds into it. Switching day
  unmounts it, and the unmount flush saves anything pending (the drill-down guarantee of the
  autosave spec). Two days with the same workout share one mounted editor (keyed by workout id).
- **Shared workout hint**: when the same workout is on more than one day of this program, a muted
  line under the header: "Passet används på 3 dagar i programmet — ändringar gäller alla."
  with **Gör en egen kopia för den här dagen** (`POST …/workouts/:id/duplicate`, then the days
  PUT pointing this day at the copy — two existing endpoints, §8.4).
- **Rest day**: a `SoftCard` with the sand "Vila" mark, `DayFields`, Duplicera/Ta bort.
- **Deleted workout** on a day: "Passet är borttaget" + **Byt pass** (the Pass tab, replacing the
  day's workout reference).
- **No day selected / no days**: "Lägg till den första dagen — välj ett pass till höger, eller
  skapa ett nytt." The right pane opens on **Pass**.

### 8.3 Right — two tabs

A tab row (`RightTabs`, 40px, `Segmented tone="inset"` look): **Övningar** (the `LibraryPane`,
adding into the selected day's workout; disabled on a rest day with the reason) and **Pass**
(`WorkoutsPane`: search, your workouts as 64px rows — cover thumb · name · `N övn · M min` · +).
**+** adds a day referencing that workout after the selected day (sequence) or into the target
cell (weekly), selects it and switches to Övningar. **Nytt pass** (the last row, "Nytt pass
"<search>"") creates an empty workout (`POST /api/workouts/:orgId`, name = the search text or
"Dag N") and adds it as a day the same way — so a program can be built from zero without leaving
the screen.

### 8.4 Duplicating (Track B; usable on the phone page too)

| Action | Pure function | Endpoint |
|---|---|---|
| **Duplicera dagen** | `duplicateDay(drafts, key)`: a copy (fresh key, no id, same workout ref, label, notes, valfritt, translations) right after the original — in weekly mode the next slot of the same cell | days PUT |
| **Duplicera veckan** → week N+1 (default) or a chosen week | `copyWeek(drafts, from, to, mode)`: every day of week `from` copied to week `to`, same weekdays, same slot order; `replace` removes week `to`'s own days first, `append` keeps them and puts the copies after them in each cell | days PUT (meta PATCH first when `to` is a new week — the days engine already flushes meta first) |
| … **med egna kopior av passen** (opt-in checkbox) | the same `copyWeek` with a `remap(workoutId) → DayWorkoutRef` | one `POST /workouts/:id/duplicate` per distinct workout of the week (sequential), then ONE days PUT |
| guard | `canAddDays(drafts, n)` against `PROGRAM_LIMITS.daysMax` (400) | — |

The sheet: "Duplicera vecka 2" · **Till vecka** pills (every other week + "Ny vecka (9)" when
below 52) · when the target has days, **Ersätt** / **Lägg till** (`Segmented tone="inset"`,
default Ersätt) with the line "Vecka 3 har redan 2 pass." · the checkbox "Med egna kopior av
passen" + hint "Varje pass kopieras, så du kan ändra vecka 3 utan att vecka 2 ändras." · `PRIMARY`
**Duplicera** · `QUIET` Avbryt. With own copies, the button reads "Kopierar passen … (2 av 3)"
while running.

**Own copies — failure semantics** (the one place that issues several calls): copies are made one
by one; if one fails, the flow stops, the days are NOT changed, and the error says "2 av 3 pass
kopierades innan det blev fel. Kopiorna finns bland dina pass (”… (kopia)”). Inget ändrades i
programmet." Nothing is deleted automatically — orphan copies are ordinary workouts the coach can
delete. This uses only existing endpoints (both exist in `/api/v1` too, so the open API can do
the same); an atomic server endpoint is a follow-up (§16). Copies keep the server's `" (kopia)"`
suffix; renaming them per week is a follow-up.

---

## 9. The per-set rest bug (verified) and its fix

**Verified in code** (`app/src/lib/prescription.ts`, origin/main `61e3964`):

- The schema allows `rest_s` on a set (`server/workout/prescription.ts` lines 67/72 and
  `normalizeSet` line 235; `app/src/hooks/useWorkouts.ts` `SetTarget.rest_s`), and the coach
  script uses it: rest after a set = `set.rest_s ?? prescription.rest_s` (`server/coach/script.ts`
  line 99).
- `SetDraft` has no rest field; `setDraftOf` (line ~113) reads value/max/load/rpe/rir only;
  `sameSet` ignores rest; `isExpressible` (line ~125) does not look at rest, so such a row is NOT
  protected as `raw`; `prescriptionFromDraft` (line ~218) never writes `set.rest_s`.
- Consequence: an API/MCP writer (the guide teaches `rest_s` on a set for intervals) stores
  `sets: [{time_s: 240, rest_s: 180}, …]`; the first builder save of that workout — any edit to
  ANY row, because rows PUT sends the whole list — strips every per-set rest. The coach then
  counts up instead of down and `rest_missing` appears.

**Fix** (Track A, task A1):

1. `SetDraft` gets `rest: string`; `emptySet()` has `rest: ''`.
2. `setDraftOf` reads `str(s.rest_s)`; `sameSet` compares `rest` (different per-set rests make the
   row "varied", which is exactly what it is).
3. `prescriptionFromDraft` writes `set.rest_s = int(s.rest)` when the set's rest is non-empty.
   The row-level `rest_s` is untouched and still written as today.
4. `isExpressible` needs no change (rest is now carried per set, so nothing is lost).
5. `validateDraft`: a per-set rest that is not an integer 0–1800 → `restInvalid` (new
   `workouts:errors.restInvalid`). The row rest gets the same check (today it is only refused by
   the server).
6. `PrescriptionEditor`: in "Variera per set" every set line gets a **Vila efter** field
   (`w-[80px]`, placeholder = the row rest, so an empty field visibly means "the row's rest"); in
   "Samma alla set" the template line shows it only when it holds a value (an API-written uniform
   per-set rest), so nothing is hidden and nothing new clutters the normal case. Switching
   uniform → varied copies the template's rest into every set like the other fields.

Round-trip is lossless: a stored prescription → `draftFromRow` → `rowFromDraft` gives the same JSON
for uniform per-set rest, varied per-set rest, and row rest + per-set overrides (tests in §14).

---

## 10. State and autosave

### 10.1 One hook per editor, above both layouts

`useWorkoutEditor(workout)` (new file `features/build/workouts/useWorkoutEditor.ts`) is today's
`EditLoaded` logic moved out unchanged: `values`, `drafts`, `error`, `rowErrors`, the meta engine
(PATCH, 1 s), the rows engine (PUT, 2 s; structural changes flush), `onValues`, `onDrafts(next,
{structural})`, `flushAll`, `status`, `onDuplicate`, `onDelete`. Both layouts call the same
functions, so the studio introduces no second write path (CLAUDE.md "Single source of truth").
`useProgramEditor(program)` is the same move for the program (Track C).

| Studio action | Engine call |
|---|---|
| typing in a compact input, Mer fields, superset letter | `onDrafts(next)` → schedule (2 s) |
| + / Enter add, ✕ / Delete remove, Ångra, reorder (drag, Alt+arrows, ⋯ move), group, ungroup, swap, duplicate row | `onDrafts(next, { structural: true })` → flush |
| name in the top bar, Om passet fields | `onValues` → meta schedule (1 s) |
| blur anywhere in the middle / about form | `flushAll()` (the existing `<form onBlur>` pattern) |
| leaving (back link, drill-down, switching program day, unmount) | the engines' unmount flush |

### 10.2 Keys survive saves

Today a save adopts the server id as the draft's **key** (`{ ...d, key: sr.id, id: sr.id }`). The
studio keeps selection, expansion and the library's anchor by key, so a key that changes under
them would drop the selection two seconds after every insert. Change (Track A, A5): adoption sets
`id` only and keeps the local `key`. Everything that matches server rows already uses `id`
(`rowFromDraft`), the dedupe fingerprint is built from `rowFromDraft` (no keys in it), and
`SortableRows` ids stay stable during a save. Track C makes the same change for program days.

### 10.3 The coach view is the server's

Totals, warnings and guide chips come from `workout.coach` of the last saved workout (the rows PUT
returns the workout and `useReplaceWorkoutRows` writes it into the query cache, so `EditLoaded`
re-renders with fresh `coach`). The client never computes an order, a rest or a target (CLAUDE.md
"The coach script is the ONE definition"). While the status is not `saved`, these blocks show
the last answer dimmed with "Uppdateras när passet sparats"; warnings are hidden until saved so a
stale `position` never points at the wrong row.

### 10.4 Risk: re-opening a workout while its save is in flight (program studio)

Switching day A (workout W) → day B → back to A within two seconds: W's editor unmounts and its
flush is in flight; the new W editor would mount from the cache **before** the answer lands and a
later edit could send a list without the in-flight change. Mitigation (Track C, C1):
`useReplaceWorkoutRows` gets `mutationKey: ['workout-rows', orgId, workoutId]`; `DayWorkout`
shows "Sparar …" and mounts the editor only when `useIsMutating({ mutationKey })` is 0, then
reads the cache (fresh by then). Days that share a workout share one mounted editor (keyed by
workout id), so the common case never remounts.

---

## 11. Empty, loading and error states

| Where | State | Shows |
|---|---|---|
| Workout middle | no rows | the empty card (§6.2), library forced open |
| Workout outline | no rows | jump list "Inga övningar än"; totals and warnings hidden |
| Library | loading / error | "Laddar…" / one calm sentence (`apiErrorText`) + Försök igen |
| Library | no match | "Ingen övning heter "x"." + the Skapa row |
| Library | swap/similar with nothing similar | "Inget liknande hittades." + "Visa alla" |
| Library | over the 500-exercise list cap | (unchanged behaviour; the cap is a known follow-up) |
| Program middle | no days | "Lägg till den första dagen …", right pane on Pass |
| Program middle | rest day / deleted workout | §8.2 |
| Program middle | the day's workout loading / saving | "Laddar passet…" / "Sparar …" in the middle column |
| Any | save error / offline | the `SaveStatusChip` in the top bar (retry), as today |

---

## 12. What we keep that Lenus lacks (G6 checklist)

| Ours | Where it lives in the studio |
|---|---|
| Per-set variation (top set + back-offs, waves) | Mer → Variera per set; the compact line shows the varied summary |
| %RM resolved to the builder's own kilos | Mer → "Med dina värden" guide chips |
| Zones (and the person's own watts/pulse/pace) | compact line: ZoneBars + level word; Mer: level pills + guide chips |
| Tempo, RPE, RIR, per-set rest | Mer (PrescriptionEditor) |
| Coach warnings, estimated time | left pane (always visible) + rail badge when folded |
| Autosave, lossless drill-down | unchanged engines, status chip in the top bar |
| API-written rows the builder cannot express | kept `raw`, "Skriven via API", read-only, never rewritten silently |
| The open API | every studio action is a call the API already has (rows PUT, days PUT, duplicate, create) |

---

## 13. i18n — keys outline

All text through `t()`, Swedish source, English and Finnish in the same PR (all three
`build.json` / `workouts.json` exist). Terms from `app/src/locales/GLOSSARY.md` (pass = workout =
treeni, superset = supersarja, vila = rest = lepo). New glossary rows: **studio** — keep the word
out of the UI (the UI never says "studio"); **duplicera** = duplicate = monista; **varv** = round
= kierros.

Ownership is by top-level key so parallel tracks never edit the same JSON lines (the plan's ownership table):

| Key | Owner | Examples (sv) |
|---|---|---|
| `build.studio.panes.*` | A | `outline` "Översikt", `showOutline` "Visa översikten", `hideOutline`, `showLibrary` "Visa övningsbiblioteket", `hideLibrary` |
| `build.studio.outline.*` | A | `rows` "Övningar", `about` "Om passet", `empty` "Inga övningar än" |
| `build.studio.totals.*` | A | `title` "Så går passet", `estimated` "ca {{n}} min", `sets_one/_other` "{{count}} set", `exercises_*`, `work` "varav {{n}} min arbete", `equipment` "Utrustning", `noEquipment`, `given` "Du har angett {{n}} min", `stale` "Uppdateras när passet sparats" |
| `build.studio.warnings.*` | A | `title` "Att se över", `none` "Inget att se över — coachen kan köra hela passet.", `rest_missing` "ingen vila efter övningen, så klockan räknar uppåt.", `timed_exercise_without_time` "övningen mäts i tid men seten saknar tid.", `timing_in_notes` "anteckningen nämner en tid som klockan inte kan köra — skriv den i fälten.", `intensity_missing` "inget säger hur hårt — välj en zon eller RPE.", `unknown` "något att se över." |
| `build.studio.row.*` | A | `more` "Mer", `less` "Mindre", `swap` "Byt övning", `similar` "Hitta liknande", `menu` "Fler val för {{name}}", `remove` "Ta bort", `duplicate` "Duplicera raden", `varied` "Varierar per set", `api` "Skriven via API", `guide` "Med dina värden", `superset` "Superset {{group}} · {{count}} varv", `bodyweight` "Kroppsvikt" |
| `build.studio.selection.*` | A | `count_*` "{{count}} markerade", `group` "Gruppera som superset", `ungroup` "Dela upp", `remove`, `clear` "Avmarkera", `needsRun` "Markera övningar som står i följd", `removed` "Borttagen", `undo` "Ångra" |
| `build.studio.library.*` | A | `search` "Sök övning — Enter lägger till", `filter` "Filter", `filterCount` "Filter ({{count}})", `after` "Läggs in efter {{name}}", `end` "Läggs in sist", `add` "Lägg till {{name}}", `swap` "Byt", `inWorkout` "I passet", `preview` "Visa {{name}}", `similarTitle` "Liknar {{name}}", `swapTitle` "Byt {{name}} mot …", `showAll` "Visa alla", `leave` "Tillbaka till alla övningar", `noneSimilar` "Inget liknande hittades.", `createAndAdd` "Skapa och lägg till" |
| `build.studio.empty.*` | A | `workout` "Passet är tomt. Välj övningar i biblioteket till höger — klicka + eller skriv ett namn och tryck Enter." |
| `workouts.rows.restAfter`, `workouts.rows.restAfterHint`, `workouts.errors.restInvalid` | A | "Vila efter", "Tomt = radens vila", "Vilan är 0–1800 sekunder." |
| `build.programs.*` | B | `duplicateDay` "Duplicera dagen", `duplicateWeek` "Duplicera veckan", `duplicateWeekTitle` "Duplicera vecka {{n}}", `to` "Till vecka", `newWeek` "Ny vecka ({{n}})", `targetHasDays_*` "Vecka {{week}} har redan {{count}} pass.", `replace` "Ersätt", `append` "Lägg till", `ownCopies` "Med egna kopior av passen", `ownCopiesHint`, `confirm` "Duplicera", `copying` "Kopierar passen … ({{done}} av {{total}})", `partialError`, `tooMany` "Ett program får ha högst {{max}} dagar." |
| `build.studio.program.*` | C | `days` "Dagar", `about` "Om programmet", `share` "Dela", `addDay`, `addRest`, `addToCell`, `tabs.exercises` "Övningar", `tabs.workouts` "Pass", `newWorkout` "Nytt pass \"{{name}}\"", `shared_*` "Passet används på {{count}} dagar i programmet — ändringar gäller alla.", `ownCopy` "Gör en egen kopia för den här dagen", `restDay` "Vilodag", `deleted` "Passet är borttaget", `swapWorkout` "Byt pass", `emptyProgram`, `saving` "Sparar …", `restNoExercises` "En vilodag har inga övningar." |
| `build.studio.drag.*` | D | `dropHere` "Släpp här", `dragHint` "Dra in i passet" |

---

## 14. Testing

**Unit (pure, vitest jsdom — `npm run test:app`):**

- `lib/prescription.test.ts`: per-set rest round-trips (uniform per-set; varied per-set; row rest
  + one override; zone intervals `5 min easy / 30 s hard` with `rest_s: 0` on each set); editing
  one set's reps keeps every rest; `validateDraft` refuses 1801 and "x"; summaries unchanged.
- `lib/workout-rows.test.ts`: every function in §7, including: insert after a key that vanished
  → append; group of 2 contiguous gets the first free letter when A and C are taken (→ B); a group
  left with one row loses its letter; `ungroup` clears the whole group; `moveBlock` at the edges;
  `removeKeys` undo restores order; swap keeps id/group/prescription.
- `exercises/gallery-filter.test.ts`: `similarTo` — same pattern only, ranked by primary > secondary
  overlap, excludes itself, falls back to pattern when muscles are empty.
- `studio/coach-view.test.ts`: warnings map position → server row id → draft key; a warning whose
  row is gone is dropped; totals format; equipment union is distinct and ordered by `EQUIPMENT`.
- `lib/program-days.test.ts` (Track B): `duplicateDay` (sequence: right after; weekly: same cell,
  next slot, fresh key, no id); `copyWeek` replace / append / to a new week / from an empty week
  (no-op) / with `remap`; `canAddDays` at 400.

**Component (Testing Library, `matchMedia` mocked; the default without a mock is "phone"):**

- `AppShell.test.tsx`: with the studio chrome flag on at desktop width, the sidebar is hidden;
  off again after unmount.
- `studio/WorkoutStudio.test.tsx` (desktop): three panes render; + inserts after the selected
  row and selects the new one; Enter in the search adds the first hit; swap changes the
  exercise and keeps the numbers; group/ungroup; remove + Ångra; a warning line is Swedish and
  selects its row; compact inputs call the engine with `structural` only for structural changes
  (spy on the rows PUT mock: one PUT after a + click, none after a keystroke until the debounce).
- `studio/StudioFrame.test.tsx`: at 1100px opening the outline folds the library and vice versa;
  at 1300px both stay open; the remembered choice is read back.
- `WorkoutRowsBuilder.test.tsx`, `SequenceDaysBuilder.test.tsx`, `WeeklyGridEditor.test.tsx`
  (phone, unchanged expectations — must stay green without edits, except Track B's new cases).
- Track B: `WeeklyGridEditor.test.tsx` duplicate week (next week, chosen week replace/append, new
  week bumps `onLengthWeeks` before `onChange`), own copies (duplicate mock called once per
  distinct workout, days point at the copies; a failing duplicate leaves the days untouched);
  `SequenceDaysBuilder.test.tsx` duplicate day.
- Track C: `studio/ProgramStudio.test.tsx` — select a day → its workout's rows in the middle; add
  a day from the Pass tab; duplicate week from the outline; switching days flushes the rows save;
  the in-flight guard of §10.4.
- `src/styles.test.ts` stays green (every new pane scroller has `overflow-x-hidden`).

**Manual, before the PR is called done (CLAUDE.md "After making changes" + "Redesigning a page"):**

1. `npm run typecheck`, `npx vitest run`, `npm run test:app`, `npm run lint:locales`, `npx vite build`.
2. Dev server on the track's slot port; both halves answer (`/` and `/api/health`).
3. Desktop at **1024 × 768, 1280 × 800, 1440 × 900** with the local test account's demo program
   ("Höstkraft – 3 veckor") and the longest real exercise name ("Valfri kondition
   (cykel/löpning/rodd/airbike/simning/längdskidor)"): no pane scrolls sideways
   (`el.scrollWidth === el.clientWidth` for each pane), the document does not scroll, the compact
   line wraps instead of overflowing at 1024 with the library open.
4. Phone frame check unchanged at **320 × 640** and **375 × 812** on both editors and their sheets.
5. A workout written through MCP with per-set rests (intervals) is opened, one unrelated row is
   edited, and `get_workout` still shows every `sets[].rest_s`.
6. Screenshots of the three widths in the PR; per Erik's standing rule (show visual changes
   locally first) the PR is not merged before he has seen them.

---

## 15. DESIGN_SYSTEM.md additions (same PR as the studio, Track A)

A new section **"The desktop studio, 2026-12-18 — the builders at `lg` and up"** right before
"## Core identity", and a one-line change to the intro of "The builders on the phone"
("one page, wider at `lg`" → "the same pages below `lg`; at `lg` the editors open as the studio
below"). The section's table:

| Pattern | Rule | Reference |
|---|---|---|
| Studio frame | Only ≥ `lg`. `flex h-[100dvh] flex-col`: top bar `h-14 border-b border-line-soft` (BackLink · inline name · `SaveStatusChip` · ⋯), then three flex panes; the AppShell sidebar folds away (`useStudioChrome`); the document never scrolls | `studio/StudioFrame.tsx` |
| Pane widths | outline 240/256/280, library 340/360/400 at lg/xl/1440; middle `min-w-0 flex-1`, content `max-w-[860px] px-6`; below 1280 one side pane at a time; rails 52px with 44px icon buttons | `StudioFrame.tsx` |
| Pane scrollers | `min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain`; headers outside the scroller | `StudioFrame.tsx` |
| Compact row | one wrapping line of `h-10` NumberInputs and unit words; kinds change only in **Mer** (inline `PrescriptionEditor`); varied/raw rows show their summary; actions visible on hover, selection and focus-within | `studio/StudioRow.tsx` |
| Selection | click / Shift / ⌘; a sticky toolbar with the bulk actions; Ta bort has a 6 s Ångra | `studio/RowsPane.tsx` |
| Library list | 72px rows in a `LIST_CARD`: 48×60 4:5 thumb, name, meta, ▶, + (36px accent-tint); preview and create inline, never a sheet; "Läggs in efter …" always visible | `studio/LibraryPane.tsx` |
| Coach facts | totals as `FACT` chips and warnings as plain Swedish lines, both from the server's coach script, dimmed while saving | `studio/WorkoutOutline.tsx` |
| Desktop sizes | pointer-first: 40px controls and 36px icon buttons are allowed inside the studio only; inputs keep 16px text | — |

Track B adds to the builders table: "Duplicate" — "Duplicera dagen in a day's sheet; Duplicera
veckan in a week's header opens THE `Sheet` (target week pills, Ersätt/Lägg till, own copies)".
Track D replaces the "SortableRows is the only drag-and-drop" wording with "…; the studio's library
drag shares SortableRows' DndContext (`external` mode) — still dnd-kit, never native DnD".

Also updated in the same PRs: `ARCHITECTURE_PRD.md` §4.2b (the workout and program editor rows:
"≥ lg: the studio …"), `app/FRONTEND.md` (the two editor hooks), the digital-coach spec §6.4
(warnings and totals are now shown in the builder — closed), and the stale `features/coach/*`
builder rows in `app/DESIGN_SYSTEM.md` "Component patterns" are pointed at `features/build/*`
(Track A, docs only).

---

## 16. Follow-ups (out of scope)

1. **Formats** as first-class structures (dropset, circuit, EMOM, AMRAP, rounds-for-time) — needs a
   prescription/coach-script extension, `/api/v1` and MCP.
2. **Reusable blocks** (warm-up, finisher, cool-down; "Spara som block", a Blocks tab).
3. **Week-to-week progression** (session-indexed "Pass 1–8", per-week parameter tables) —
   `docs/DOMAIN-MODEL.md` §6; today "Duplicera veckan med egna kopior" + edit is the manual path.
4. **Client preview** (see the day as the athlete's phone shows it).
5. **Drag in the outline**: rows between days, days between weeks, reorder rows from the jump list.
6. **Atomic "copy week with own workouts"** server endpoint (RPC + `/api/v1` + MCP) replacing the
   N+1 client calls of §8.4, with per-week copy names ("… v3").
7. **409 / If-Unmodified-Since** for two editors on one workout (the autosave spec §7) — more likely
   now that a workout is editable in the workout studio and inside a program.
8. The 500-exercise list cap and the 5000-image map cap (`server/exercise/read.ts`).
9. Undo/redo history beyond the 6 s Ångra.
10. Remove the legacy `ExercisePicker` once its four other users move to the library list.
