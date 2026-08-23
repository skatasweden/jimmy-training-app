# Athlete plan queue — "the program is a suggestion, not a contract"

**Date:** 2026-08-23 (frontend contract + codebase corrections added the same day after review) ·
**Status:** design approved in conversation (Erik), not yet built ·
**Scope:** replaces the single-integer cursor on `program_assignments` with a per-athlete plan
(queue) that the athlete can reorder, skip and deviate from — on both `sequence` and `weekly`
programs — without ever touching the coach's program. Builds on slices 5 (programs), 6
(assignments), 7 (sessions), 7b (favourites).

This document is the hand-off to the agent that builds it. Everything decided in the design
conversation is recorded in §1 so nothing has to be re-derived. Read `CLAUDE.md`,
`docs/DOMAIN-MODEL.md` §3.3–3.5 and `docs/security/ACCESS-CONTROL-GATE.md` first.

---

## 0. Summary (read this if nothing else)

Real life never matches the plan. Today the athlete has exactly two buttons on "Idag": start the
next workout, or mark it done without logging. Anything else — "not today, I'll do the upper-body
one instead", "skip this one", "I did a favourite workout instead", "move Thursday's session to
Wednesday" — is either impossible or silently breaks the cursor.

After this slice:

- Following a program gives the athlete **their own queue** (`assignment_plan_items`), copied
  from the program's days. The coach's program is the **template**; the athlete's queue is
  **theirs**.
- **"Next" is always a suggestion.** The athlete can start it, skip it, move it, or do any other
  workout instead. Nothing is ever lost by deviating.
- **Skip is an explicit, visible choice** — the item leaves the queue and the history says
  "skipped", never "done".
- **Reorder = drag.** Upcoming items can be dragged on the phone; the coach can do the same for
  an individual athlete.
- **Doing something else** (a favourite, any workout in the org) logs a normal session; the queue
  does not move.
- **The program is done when the queue is empty.** Optional workouts (bonus / core) live beside
  the queue and never block completion.
- **When the coach edits the program, every follower's queue follows — for items not yet
  done/skipped.** Done is done; the athlete's own reordering is preserved.
- **No progression engine.** A workout that should differ by how many times it has been performed
  is entered by the coach as separate workouts ("Knäböj – gång 1", "… gång 2" …) placed in order.
  Deliberate MVP cut (Erik 2026-08-23): `workout_exercises.progression` stays unused.

`weekly` mode stays as an option for the coach. The queue model applies to it as well: items carry
a `scheduled_date`, "next" comes from the calendar instead of the queue position, and skip / move
/ do-something-else work identically.

---

## 1. Decisions from the design conversation (2026-08-23, Erik)

| # | Decision | Why |
|---|---|---|
| D1 | The athlete edits **their own copy** of the plan. The coach's program (`programs` + `program_days`) is the template and is never changed by athlete actions. | Many athletes follow the same program; the template must stay clean for the next follower. |
| D2 | **Sequence (queue) is the primary mode.** `weekly` stays available as a coach choice and gets the same replanning, but nothing new is built for calendars beyond that. | Jimmy's real programs are "Träning 1 → 2 → … → 6, repeat" — order, not dates. |
| D3 | **No session-indexed progression in this slice.** The coach creates separate workouts per intensity/volume step and orders them. | Too complex for MVP. The schema column `workout_exercises.progression` is kept (additive later) but unused. |
| D4 | **The program is complete when the queue is empty** (all required items done or skipped). No automatic loop. "Start again" = a new assignment with a fresh queue. | Simplest; a finished block is a natural checkpoint for the coach. |
| D5 | **Coach edits propagate to followers' queues for not-yet-done items.** Done/skipped items are frozen; athlete reordering is preserved where possible. | Least friction for Jimmy, who will tweak programs weekly in the first months. "Gjort är gjort, resten följer mallen." |
| D6 | Jimmy's "Friåkaren som vill vara mer freestyle" is currently stored in prod as `weekly` (8 × 7 with 8 copies of the squat workout). It must be **re-entered as `sequence`** once this ships (48 ordered items, bonus + core as optional). Data task, not code. | The weekly import simulates order with dates; after D4 it would "end" after 8 weeks regardless of what the athlete did. |

What Jimmy's program actually is (source: `Finsksisu x SkataSweden/Friåkaren som vill vara mer
freestyle.html`): six workouts in a fixed order that repeats, two optional workouts beside the
order, and inside each workout a ladder by *nth performance* (Pass 1: A, Pass 2: A, Pass 3: B …;
squat table week 1–12). Per D3 the ladder is flattened into separate workouts for now.

---

## 2. Domain model

### 2.1 New table `assignment_plan_items` — the athlete's queue

One row per planned item in one athlete's plan. Created when the assignment is created (copied
from `program_days`), maintained by the athlete (skip / reorder / add), by the coach (same, per
athlete), and by template sync (§2.4).

| Column | Type / rule |
|---|---|
| `id` | uuid PK |
| `org_id` | uuid NOT NULL → `organizations` (denormalised for G2/G3 binding, same as `workout_sessions`) |
| `assignment_id` | uuid NOT NULL → `program_assignments` ON DELETE CASCADE |
| `program_day_id` | uuid NULL → `program_days` ON DELETE SET NULL — the template day this item came from; NULL for athlete-added items |
| `workout_id` | uuid NULL → `workouts` — NULL = rest marker (copied from the day) |
| `position` | integer NOT NULL — the athlete's order, 1..N, UNIQUE `(assignment_id, position)` DEFERRABLE INITIALLY DEFERRED. Server-owned (array index + 1 on every write, same discipline as `program_days.sequence_index`). |
| `scheduled_date` | date NULL — **weekly only**: the calendar date of this item, initially `dateOfCell(start_date, week, weekday)`, changed by "move". NULL in sequence mode (CHECK by the parent program's mode, see trigger below). |
| `scheduled_date_overridden` | boolean NOT NULL DEFAULT false — weekly only: set by "move"; template sync then leaves `scheduled_date` alone |
| `is_optional` | boolean NOT NULL DEFAULT false — copied from the day; optional items never become `next` and never block completion |
| `skip_note` | text NULL (≤ 280) — the athlete's/coach's reason when `status = 'skipped'` |
| `label`, `notes` | text — copied from the day at creation; re-synced from the template while `status = 'planned'` |
| `status` | text NOT NULL CHECK IN (`planned`, `done`, `skipped`) |
| `session_id` | uuid NULL → `workout_sessions` ON DELETE SET NULL — the session that completed it (NULL for "done without logging" / rest markers) |
| `source` | text NOT NULL CHECK IN (`program`, `athlete`, `coach`) — who put it in the queue |
| `status_changed_at` | timestamptz NULL — set exactly when status leaves `planned` (CHECK) |
| `created_at`, `updated_at` | timestamptz |

Indexes: `(assignment_id, status, position)`, `(program_day_id)`, `(session_id)`.

RLS: athlete reads own rows (`assignment.athlete_user_id = (select auth.uid())`), coach/owner
reads org rows (via `is_org_member`), no client writes (service role only) — same posture as
`program_assignments`. Policies written as separate SELECT/INSERT/UPDATE/DELETE, never `FOR ALL`.

Protection triggers (`SET search_path = public, pg_temp`):
- `assignment_plan_items_shape_guard` — `scheduled_date` NOT NULL iff parent program is `weekly`.
- `assignment_plan_items_terminal_guard` — a `done`/`skipped` row may not return to `planned`
  and may not change `position`/`workout_id`; `status_changed_at` set exactly with the transition.

### 2.2 `program_assignments` — the cursor goes away

- **Drop `cursor_sequence_index`** after the backfill migration (§6). The queue is the single source
  of truth; "next" is derived. No parallel cursor — Single Source Of Truth rule.
- `status` machine unchanged (`active ⇄ paused → completed | cancelled`). `completed` is now set
  by the plan engine when the last *required* item leaves `planned` (D4).
- Coach `notes`, `start_date` (weekly anchor) unchanged.
- **Add `plan_version integer NOT NULL DEFAULT 1`** — bumped by every plan write (reorder, skip, done,
  add, remove, move, template sync). The client sends the version it last saw with `reorder`; a
  mismatch is `409 plan_changed`. This is the optimistic-concurrency token (no `updated_at`
  fingerprinting).

### 2.3 `workout_sessions`

- Add `plan_item_id uuid NULL → assignment_plan_items ON DELETE SET NULL` + index. Keep
  `program_day_id` (convenience, historical truth: which template day this was). A session started
  from the queue sets both; an ad hoc session sets neither.
- `prescription_snapshot.day` gains `plan_item_id` and `position` so history reads right even if
  the item is later resynced away.

### 2.4 Template sync — coach edits `program_days`

Runs inside the same transaction as the program-days write (`server/program/days.ts` → new
`server/assignment-plan/sync.ts`), for every **active or paused** assignment of that program:

1. For each template day: if a `planned` item with that `program_day_id` exists → update
   `workout_id`, `label`, `notes`, `is_optional`, and in weekly mode `scheduled_date` *only if the
   athlete has not moved it* (track with `scheduled_date_overridden boolean`, set by "move").
2. Template day removed → its `planned` item is deleted. `done`/`skipped` items keep their
   `program_day_id` (SET NULL if the day row is hard-deleted; days are soft-removed in practice).
3. Template day added → a new `planned` item is inserted, `source = 'program'`. **Position:** in
   sequence mode, directly after the item that corresponds to the template's previous day (or at
   the end if that item is done/missing); this preserves athlete reordering. In weekly mode, by
   `scheduled_date`.
4. Athlete-added items (`source = 'athlete'`) are never touched by sync.
5. Positions are renumbered 1..N at the end.

Sync never touches `done` / `skipped` items — "gjort är gjort" (D5).

### 2.5 Invariants

- Exactly one active assignment per athlete per program (unchanged).
- An item is `done` at most once and references at most one session; a session completes at most
  one item.
- Optional items never are `next` and never hold an assignment open.
- An assignment auto-completes in the same transaction that makes the last required item
  non-planned (done or skipped). Re-opening is not possible (terminal) — "start again" = new
  assignment.
- Template sync preserves athlete order and never resurrects done/skipped items.

---

## 3. Server — THE plan engine

New domain folder `server/assignment-plan/` (one engine; routes, `/api/v1` and any future import
go through these functions):

| File | Responsibility |
|---|---|
| `create.ts` | `createPlanItems(assignment, program)` — copy `program_days` → items. Called inside `createAssignment()` (slice 6 engine), same transaction (RPC `assignment_create_with_plan` if needed for atomicity). |
| `next.ts` | `computePlan(items, program, assignment, date)` — pure. Replaces the cursor branch of `server/program-schedule/next.ts`. Returns `{ mode, phase, next, upcoming[], optional[], done_count, total_required, today? }`. **Sequence:** `next` = first `planned` non-optional item by `position`. **Weekly:** `next` = first `planned` non-optional item with `scheduled_date ≤ today`, else the earliest future one; `phase: 'upcoming'` before the first date. `ended` when no planned required item exists. |
| `skip.ts` | `skipPlanItem(…)` — `planned → skipped`, `status_changed_at`, optional `reason` (≤ 280, stored on the item as `skip_note`). Auto-complete check. |
| `done.ts` | `completePlanItem(…)` — `planned → done` with or without a session. Called by `session_complete` (RPC) for queue-started sessions, and by "Gjort utanför appen"/rest marker directly. Auto-complete check. One decider, two writers — same pattern as today's `planCursorAdvance()`. |
| `reorder.ts` | `reorderPlanItems(assignmentId, itemIds[])` — the full ordered list of the caller's **planned** item ids; server renumbers 1..N, leaves done/skipped where they are (they keep their positions; display groups them). `409 plan_changed` if the body's `plan_version` ≠ the assignment's, or if the id set differs from the current planned set (the version is the single concurrency token — §2.2). |
| `move.ts` (weekly) | `movePlanItem(itemId, scheduled_date)` — sets date + `scheduled_date_overridden = true`. |
| `add.ts` | `addPlanItem(assignmentId, workout_id, after_item_id?)` — athlete (or coach) inserts any non-deleted org workout into the queue, `source = 'athlete' | 'coach'`. This is how "I want to do my favourite as part of the plan" works without special-casing favourites. |
| `remove.ts` | `removePlanItem(itemId)` — only `planned` + `source <> 'program'` (athlete-added). Template items are skipped, not removed. |
| `sync.ts` | §2.4. |
| `read.ts` | `readPlan(assignmentId)` → `PlanDto` (shape in §4.5). Embedded in `AssignmentDto.plan` for `GET /api/assignments/:orgId/:id`, the list and `/mine`. Also `readSkippedItems(orgId, athleteUserId, limit)` for the history rows (§4.3). |

**Session engine changes** (`server/session/`):
- `start.ts`: the **wire shape** becomes `{ assignment_id, plan_item_id } | { workout_id }`
  (today `{ assignment_id, program_day_id } | { workout_id }` — `kind` is only the internal
  discriminator in `server/session/validate.ts`, never on the wire; it becomes
  `'plan_item' | 'adhoc'`). Binds item → assignment → self (G6); item must be `planned` (409
  `item_not_planned`), workout non-deleted. Ad hoc shape unchanged. **Starting a non-next item is
  allowed** — that is the whole point; it completes *that* item. `/api/v1` import keeps accepting
  `program_day_id` (see §5 — frozen contract): the v1 handler resolves it to the first `planned`
  item with that `program_day_id` on the caller's active assignment (409 `item_not_planned` if
  none) and may additionally accept `plan_item_id`; the app never sends `program_day_id` again.
- `complete.ts` / RPC `session_complete`: if the session has `plan_item_id` → `completePlanItem`
  in the same transaction (replaces the cursor advance). Correction sessions (`corrects_session_id`)
  do not touch the plan.
- `server/assignment/advance.ts` + `POST …/advance` are **deleted** (replaced by skip/done). Update
  `server/mountRoutes.ts`. `/api/v1` never exposed `advance` (verified 2026-08-23 against
  `server/api-v1/openapi.ts`), so the route is simply deleted.

**Routes** (`server/assignment-plan/routes.ts`, mounted under `/api/assignments/:orgId/:assignmentId/plan`):

| Verb + path | Who | Engine |
|---|---|---|
| `GET  …/plan` | self or coach | `readPlan` |
| `POST …/plan/reorder` `{ item_ids }` | self or coach | `reorderPlanItems` |
| `POST …/plan/items` `{ workout_id, after_item_id? }` | self or coach | `addPlanItem` |
| `POST …/plan/items/:itemId/skip` `{ reason? }` | self or coach | `skipPlanItem` |
| `POST …/plan/items/:itemId/done` | self or coach | `completePlanItem` (no session) |
| `POST …/plan/items/:itemId/move` `{ scheduled_date }` | self or coach, weekly only | `movePlanItem` |
| `DELETE …/plan/items/:itemId` | self or coach | `removePlanItem` |

Plus two reads outside the `…/plan` prefix (history, §4.3): `GET /api/assignments/:orgId/mine/skipped?limit=`
(self) and `GET /api/assignments/:orgId/skipped?athlete_user_id=&limit=` (`requireSelfOrCoach`), both → `readSkippedItems`.

All under `requireMembership` + `requireBoundOwnedObject(supabase, 'assignment', 'assignmentId')`
(G3 + G6: the caller's own assignment, or coach/owner). Item ids are additionally bound to the
assignment (G3) in the engine — uniform 404 otherwise.

### Access-control gate (to be walked against the diff, listed here up front)

G1 ✅ JWT on all · G2 ✅ `requireMembership` · G3 ✅ item → assignment → org, `assertBelongsToOrg`
for `workout_id` in `addPlanItem` · G4 ✅ every mutating verb: self-or-coach explicit; athlete may
never write another athlete's plan · G5 ✅ `WRITABLE_FIELDS` per engine (reason, scheduled_date,
item_ids, workout_id only) · G6 ✅ `requireBoundOwnedObject` + engine re-check · G7 N/A ·
G8 ✅ no `String(err)` to the client · G9 N/A.

Definition-of-Done tests per route: happy path, authorization, cross-org denial,
athlete-cannot-touch-other-athlete's-plan, plus invariant regressions: skip never becomes done;
sync never touches done/skipped; auto-complete fires exactly on the last required item; optional
items never become `next`; reorder with a stale `plan_version` or stale id set → 409 `plan_changed`.

---

## 4. Athlete surface (mobile first — this is the product)

Design world: `DESIGN.md` (paper/ink/one green, hairlines, 3 px radius, 44 px tap targets,
`size: 'athlete'` buttons). Everything below is one thumb, two seconds.

### 4.1 "Idag" (`/o/:orgId/train`)

```
┌──────────────────────────────────────┐
│ IDAG                                  │
│                                       │
│ FRIÅKAREN · 12 AV 48 KLARA            │
│ ┌──────────────────────────────────┐  │
│ │ NÄSTA                             │  │
│ │ Träning 3 – Knäböj (gång 2)       │  │
│ │ 75 min · styrka · underkropp      │  │
│ │                                   │  │
│ │ [ Starta passet ]                 │  │  ← primary, full width
│ │  Hoppa över   ·   Gör ett annat ▸ │  │  ← two quiet text actions
│ └──────────────────────────────────┘  │
│                                       │
│ KOMMANDE                       Ändra  │  ← "Ändra" toggles drag handles
│ ≡ Träning 4 – Kroppskontroll          │
│ ≡ Träning 5 – Intervaller (Pass 2: A) │
│ ≡ Träning 6 – Överkropp               │
│ ≡ Träning 1 – Plyometri (Pass 3: B)   │
│   … visa alla (36)                    │
│                                       │
│ VALFRITT NÄR SOM HELST                │
│ Bonuspass – Kondition        Starta   │
│ Corepass – Slackline         Starta   │
│                                       │
│ Jimmys anteckning: …                  │
└──────────────────────────────────────┘
```

- **Starta passet** → `POST /api/sessions` `{ kind:'plan_item', … }` → session page (unchanged).
- **Hoppa över** → the card expands an **inline panel** (the codebase's "sheet" pattern —
  `SessionPage` completion sheet, `data-testid="complete-sheet"`; never an overlay, never a modal):
  optional one-line reason as `ChipGroup` ("Sjuk", "Ont", "Ingen tid", "Annat") + 2-col ghost
  Avbryt / primary Hoppa över → `…/skip`. The card then shows the next item. No confirm dialog
  beyond the panel.
- **Gör ett annat ▸** → the ONE overlay on this page: a bottom `<Sheet>` (new shared component
  extracted from `AppShell`'s `MenuSheet` — §4.5 C2) listing **Favoriter** first
  (`useMyFavorites`), then **Kommande i planen** (the plan's `upcoming`), then **Alla pass**
  (`useWorkouts(orgId)` — `GET /api/workouts/:orgId` is G2, any member reads the catalog). Tapping a favourite/any workout starts an **ad hoc** session (queue untouched).
  Tapping a plan item starts *that* item (it completes out of order; `next` stays where it was).
  A small secondary "Lägg in i planen" on each row calls `…/plan/items` instead of starting.
- **Kommande** — tap a row → the same row panel for that item (Starta nu · Hoppa över · Flytta
  upp till nästa · Gjort utanför appen · Ta bort (only athlete-added)). **Ändra** → drag handles
  via the new shared `SortableRows` primitive (`@dnd-kit/core` + `@dnd-kit/sortable`, touch +
  keyboard sensors — **a new dependency**; the coach builders today use native HTML5 DnD, which
  does not work on touch, see §4.5 C1), saved on drop via `…/reorder` with the current
  `plan_version`; optimistic update, revert on `409 plan_changed` with the calm inline sentence
  "Planen ändrades — laddar om" and a refetch (no toast system exists; never a modal).
- **Weekly** programs: the NÄSTA card shows the date ("Torsdag 28 aug"), items in KOMMANDE carry
  dates, and the row sheet adds **Flytta till annan dag** (native date input → `…/move`). A past,
  unplayed item is simply still `next` (no auto-skip, no nagging) with a quiet "från i måndags".
- **Rest markers** (`workout_id NULL`): the card reads "Vila", one button "Klar" → `…/done`.
- **"Gjort utanför appen"** — kept (`…/done` without a session) because athletes do train outside
  the app; it is `done`, not `skipped`, by design. It lives in the row panel (tap the NÄSTA card's
  title or any KOMMANDE row), **not** as a third text action on the card — the card keeps exactly
  one primary + two quiet actions (athlete rule 7, and three quiet links under a primary is too
  dense on a phone).
- **Program complete** → the card becomes "Du är igenom Friåkaren. Bra jobbat!" with "Börja om"
  (self-assign again → new queue) and "Hitta ett nytt program".
- `phase: 'ended'` for an active assignment can no longer happen with required items left;
  `noPlan` (zero items) still renders the existing empty state.
- **One session at a time (unchanged rule, D3/D20 of slice 7).** When a session is `in_progress`
  the resume card comes first and **every** "Starta" — NÄSTA card, "Gör ett annat ▸", KOMMANDE row
  panels, VALFRITT strip — is hidden (today's `startBlocked` in `TrainHomePage`). Skip, reorder,
  move, add/remove and "Gjort utanför appen" stay available. A stray 409 `session_in_progress`
  still navigates to the open session (existing handler).

### 4.2 Program page (`/o/:orgId/train/program/:assignmentId`)

The full queue, grouped: **Klara** (collapsed, with ✓ / "hoppade över" + reason), **Nästa**,
**Kommande** (drag-editable, same sheet), **Valfria**. Done items link to their session.

### 4.3 History

Stacked rows as today; a session shows its plan item label when it had one. Skipped items appear
as quiet "Hoppade över · Träning 5 · Sjuk" rows merged by time. They come from **one new read
route** `GET /api/assignments/:orgId/mine/skipped?limit=` (plan engine `read.ts` →
`readSkippedItems(userId)`: all of the caller's assignments regardless of status, newest
`status_changed_at` first; coach variant `GET /api/assignments/:orgId/skipped?athlete_user_id=`
under `requireSelfOrCoach`). `HistoryPage` merges `useMySessions` + `useMySkippedItems`
client-side on timestamp. (Reading them out of `/mine` does not work — `/mine` returns open
assignments only, so a finished program's skips would vanish.)

### 4.4 Coach dashboard

- Athlete detail (`/coach/athletes/:userId`) → each open `AssignmentRow` gets a "Visa plan" link
  to a **new coach route** `/o/:orgId/coach/athletes/:userId/plan/:assignmentId`
  (`CoachAthletePlanPage`) that renders the **same shared `PlanList`** component as the athlete's
  program page (§4.5 C3), editable by the coach with the same row panel (skip / reorder / add /
  done / move). Coach actions are `source = 'coach'`. Today `AthletePage` has only
  `AssignmentRow` + a sessions list — this page, its route in `App.tsx`, the nav entry and its
  tests are a deliverable, not an assumption.
- Program editor: unchanged, plus a note under the mode picker explaining propagation ("Ändringar
  når alla som följer programmet — bara pass de inte gjort än"). `is_optional` is **already**
  allowed in both modes (validation `server/program/validate.ts`, checkbox in `DayFields`, badge in
  `SequenceDaysBuilder`) — what this slice adds is the **semantics** in sequence mode: optional
  items never become `next` and are shown in a separate "Valfria pass" strip below the ordered
  list, not in the numbered order (builder + athlete surface).

All UI text via `t()` with Swedish source + English in the same PR (`assignments.json`,
`sessions.json`). New keys go under **`queue.*`** in `assignments.json` — `plan.*` already exists
there for the program page (`plan.notFound`, `plan.startDate`) and must not be overloaded.

### 4.5 Frontend contract — DTOs · hooks · components · state rules

This is the part a builder cannot re-derive from §3. Everything here mirrors the server types
one-to-one (the app never computes "next").

**DTOs (`app/src/hooks/useAssignments.ts`, mirroring `server/assignment-plan/read.ts` +
`next.ts`):**

```ts
export type PlanItemStatus = 'planned' | 'done' | 'skipped'
export type PlanItemSource = 'program' | 'athlete' | 'coach'
export interface PlanItem {
  id: string; position: number; status: PlanItemStatus; source: PlanItemSource
  program_day_id: string | null
  workout: { id: string; name: string; cover_url: string | null; exercise_count: number; duration_min: number | null } | null  // null = rest
  label: string | null; notes: string | null; is_optional: boolean
  scheduled_date: string | null; scheduled_date_overridden: boolean   // weekly only
  skip_note: string | null; session_id: string | null; status_changed_at: string | null
}
export interface Plan {
  mode: ScheduleMode; phase: 'upcoming' | 'active' | 'ended'
  plan_version: number
  next: PlanItem | null            // never optional, never done/skipped
  today: PlanItem[]                // weekly: planned items with scheduled_date === date
  upcoming: PlanItem[]             // planned, non-optional, in position/date order, minus next
  optional: PlanItem[]             // is_optional && planned
  finished: PlanItem[]             // done + skipped, by status_changed_at desc
  done_count: number; skipped_count: number; total_required: number
  next_date: string | null         // weekly
}
```

`Assignment.schedule` (old `Schedule`: `next: ProgramDay`, `cursor`, `progress`) and
`Assignment.cursor_sequence_index` are **removed** from the app type; `Assignment.plan: Plan | null`
replaces them (embedded in `/mine`, list and single reads). `app/src/lib/schedule.ts`
(`progressLabel`, `dayName`, `dayMeta`, `isDayDone`) is rewritten against `PlanItem`
(`itemName`, `itemMeta`, `progressLabel(plan)`); `isDayDone` is deleted (status is on the item).

**Hooks (`app/src/hooks/usePlan.ts`, all `authFetch`/`apiJson`, `orgId` in every key, `enabled:
!!orgId && !!assignmentId`):**

| Hook | Route | Cache |
|---|---|---|
| `usePlan(orgId, assignmentId)` | `GET …/plan` | `qk.plan(orgId, assignmentId)` — the program page + coach page; Idag reads the embedded `assignment.plan` |
| `useSkipPlanItem(orgId, assignmentId)` | `POST …/items/:id/skip` | invalidate `qk.assignmentsRoot(orgId)` + `qk.plan` + `qk.skippedItems` |
| `useCompletePlanItem(orgId, assignmentId)` | `POST …/items/:id/done` | same + `qk.sessionsRoot(orgId)` |
| `useReorderPlan(orgId, assignmentId)` | `POST …/plan/reorder { item_ids, plan_version }` | **optimistic**: `setQueryData` on plan + `/mine`; on `409 plan_changed` roll back + refetch + inline sentence |
| `useAddPlanItem` / `useRemovePlanItem` | `POST …/items` / `DELETE …/items/:id` | invalidate as skip |
| `useMovePlanItem` | `POST …/items/:id/move { scheduled_date }` | invalidate as skip |
| `useMySkippedItems(orgId)` | `GET …/mine/skipped` | `qk.skippedItems(orgId)` (history) |
| `useStartSession` | body `{ assignment_id, plan_item_id } \| { workout_id }` | unchanged key; `StartSessionInput` type updated |

`useAdvanceAssignment` is deleted. Realtime: if/when `assignment_plan_items` is added to the
publication, subscribe with `onOrgTableChange()` — not in this slice.

**Components (all under `app/src/features/train/plan/`, shared by athlete + coach):**

- `C1 SortableRows` (`app/src/components/ui/SortableRows.tsx`) — THE drag-to-reorder primitive:
  `@dnd-kit/core` + `@dnd-kit/sortable` with `PointerSensor` + `TouchSensor` + `KeyboardSensor`,
  `⋮⋮` handle, ↑/↓ buttons kept as the keyboard/test path. **New dependency** (decided here): the
  coach builders (`SequenceDaysBuilder`, `WorkoutRowsBuilder`, `WeeklyGridEditor` in-cell order)
  use native HTML5 DnD today, which is dead on touch. They switch to `SortableRows` in the **same
  slice (second PR)** so there is ONE DnD implementation; `DESIGN_SYSTEM.md` gets the rule in the
  first PR ("new pattern → new rule, same PR").
- `C2 Sheet` (`app/src/components/ui/Sheet.tsx`) — the bottom overlay extracted from
  `AppShell.tsx`'s `MenuSheet` (`fixed inset-0 bg-ink/20` scrim + `fixed inset-x-0 bottom-0
  max-h-[85dvh] rounded-t-[3px] border-t border-line bg-paper`, `role="dialog" aria-modal`,
  closes on navigation/Escape/scrim). `AppShell` re-uses it (one overlay primitive). Used on the
  athlete surface **only** for "Gör ett annat ▸" (a long three-section list). Everything else is
  an inline panel (the existing "sheet" pattern). Rule added to `DESIGN_SYSTEM.md`.
- `C3 PlanList` — the grouped plan (Klara collapsed · Nästa · Kommande (`SortableRows` when
  editing) · Valfria), props `{ plan, canEdit, actor: 'athlete' | 'coach', onStart? }`. Used by
  `TrainProgramPage` and `CoachAthletePlanPage`. `TrainHomePage`'s `AssignmentCard` renders the
  NÄSTA card + a short KOMMANDE (4 rows + "visa alla") from the same item row component.
- `C4 PlanItemPanel` — the inline row panel (Starta nu · Hoppa över → reason chips · Flytta upp
  till nästa · Gjort utanför appen · Flytta till annan dag (weekly, native `<input type="date">`
  ≥16px) · Ta bort (athlete-added)). Hides start actions when `startBlocked`.
- `C5 SkipPanel` — the reason `ChipGroup` + 2-col actions, used inside `PlanItemPanel` and on the
  NÄSTA card.
- `C6 DoSomethingElseSheet` — the `Sheet` with Favoriter · Kommande i planen · Alla pass rows, each
  with primary "Starta" and a quiet "Lägg in i planen".

**State rules (athlete surface, non-negotiable):** one primary per screen (the NÄSTA "Starta
passet" — every other start is ghost); `startBlocked` hides all starts; all mutations show an
inline calm sentence on error, never `alert()`; `min-h-[44px]` on every tappable incl. drag
handles; optimistic reorder must never leave the list in a different order than the server's
after a 409 (roll back to the server snapshot, then refetch); the date input is native and 16px;
no horizontal scroll (Klara/Valfria are stacked sections, not columns).

**Tests to rewrite (they mock `schedule` / `cursor_sequence_index` today):**
`TrainHomePage.test.tsx`, `TrainProgramsPage.test.tsx`, `SessionPage.test.tsx`,
`AssignForm.test.tsx`, `HistoryPage.test.tsx`, `AthletePage`'s tests, plus new tests for
`SortableRows` (keyboard path), `PlanList`, `PlanItemPanel`, `CoachAthletePlanPage`, and the
`useReorderPlan` 409 rollback.

---

## 5. What this replaces / removes (Single Source Of Truth)

| Today | After |
|---|---|
| `program_assignments.cursor_sequence_index` | dropped; derived from items |
| `server/assignment/advance.ts`, `POST …/advance`, `useAdvanceAssignment` | deleted; `…/plan/items/:id/skip` + `…/done` |
| `computeSchedule()` sequence branch reading the cursor | reads items; weekly branch reads item `scheduled_date` instead of template cells |
| `POST /api/sessions { assignment_id, program_day_id }` (app) | `{ assignment_id, plan_item_id }` — `/api/v1` import keeps `program_day_id`, resolved server-side (§3) |
| RPC `session_complete` cursor UPDATE | `completePlanItem` UPDATE on the item (+ assignment auto-complete) |
| "Markera som klar utan att logga" as the only deviation | explicit skip / done / reorder / add / move |
| `is_optional` allowed in both modes but meaningless in sequence | sequence gets queue semantics: optional items never `next`, separate "Valfria" strip |
| `Assignment.schedule` (`next: ProgramDay`, `cursor`, `progress`) + `app/src/lib/schedule.ts` day helpers | `Assignment.plan: Plan` + item helpers (§4.5) |
| native HTML5 DnD in the coach builders (dead on touch) | ONE `SortableRows` (dnd-kit) for coach builders and the athlete queue |

`/api/v1` — **verified 2026-08-23 against `server/api-v1/openapi.ts`:** `advance` was never
exposed (nothing to do), but two frozen fields ARE:

1. `Assignment.cursor_sequence_index` (`openapi.ts` ~L400, returned by every `/assignments*`
   route). The column is dropped, but the v1 DTO keeps the field as a **derived, deprecated**
   value (sequence: number of `done` items; weekly: `0`, as today) with `deprecated: true` +
   description "derived from the plan; sunset per the lifecycle" — the lifecycle is data on
   `V1_ROUTES` / the schema, not a deletion. The app DTO drops it outright.
2. `POST /sessions` import takes `assignment_id + program_day_id` (~L440). Kept: resolved
   server-side to the first `planned` item with that `program_day_id` (§3); `plan_item_id` is
   added additively as an alternative. Existing clients keep working.

`/api/v1` may gain read-only `plan` later, additively.

---

## 6. Migration & backfill (one migration, post-deploy safe)

1. `CREATE TABLE assignment_plan_items` + indexes + RLS + triggers (§2.1).
2. `ALTER TABLE workout_sessions ADD COLUMN plan_item_id …`.
3. **Backfill**, in the same migration, for every assignment (all statuses — history must read
   right): one item per `program_days` row of its program; sequence mode → `position =
   sequence_index`, `status = 'done'` where `sequence_index ≤ cursor_sequence_index`, else
   `planned`; weekly mode → `scheduled_date = dateOfCell(start_date, week, weekday)` (SQL
   equivalent of `server/program-schedule/next.ts#dateOfCell`), `status = 'done'` where a completed
   session exists for `(assignment_id, program_day_id)`, else `planned`. Link `session_id` /
   `plan_item_id` where a completed session matches `(assignment_id, program_day_id)` (first
   completed session wins; corrections are already soft-deleted).
4. `ALTER TABLE program_assignments DROP COLUMN cursor_sequence_index`, `ADD COLUMN plan_version`
   (§2.2) + replace the column comment. Update `docs/DOMAIN-MODEL.md` §3.4/3.5,
   **`ARCHITECTURE_PRD.md`** (new table `assignment_plan_items`, new domain folder
   `server/assignment-plan/`, new routes, new pages `CoachAthletePlanPage` + the rewritten
   Idag/Program/History, new hooks — it is the living map and lists none of this today),
   `supabase/MIGRATIONS.md`, `app/FRONTEND.md`, `app/DESIGN_SYSTEM.md` (SortableRows + Sheet
   rules), `docs/EXTERNAL-API.md` (the deprecated `cursor_sequence_index`).
5. Lint: `(select auth.uid())` in policies, `SET search_path`, no duplicate indexes.

Prod today: one real program (Friåkaren, weekly) with zero real athlete assignments worth
preserving beyond Erik's tests — verify with a count before deploy; the backfill is still written
to be correct for any data.

---

## 7. Out of scope (explicitly, so the builder does not drift)

- Session-indexed progression (`workout_exercises.progression`) — D3.
- Calendar views, notifications, streaks, "you missed 3 sessions" — the product is deliberately
  non-nagging.
- Coach-side "reset athlete's plan to template" — can be done by cancel + re-assign.
- Program versioning / snapshots of the template — D5 chose live propagation.
- `/api/v1` write access to plans — additive later.
- Invitations (slice 2b) — unrelated.

---

## 8. Acceptance walk-through (the builder demos these, Erik OKs on the phone)

1. Jimmy creates "Friåkaren" as **Sekvens**, 48 ordered workouts + 2 optional. Erik follows it →
   48 planned items, 2 optional, "Nästa: Träning 1".
2. Erik starts and completes Träning 1 → item 1 done, "Nästa: Träning 2", progress 1/48.
3. Erik is ill: **Hoppa över** Träning 2 with "Sjuk" → item 2 skipped (history shows it),
   "Nästa: Träning 3".
4. Erik is at the gym but wants upper body: **Gör ett annat ▸** → picks Träning 6 from KOMMANDE,
   completes it → item 6 done *out of order*, "Nästa" still Träning 3.
5. Erik does a favourite TRX workout via **Gör ett annat ▸ Favoriter** → ad hoc session in history,
   queue unchanged.
6. Erik drags Träning 5 above Träning 3 → "Nästa: Träning 5"; reload → still Träning 5 (server
   truth).
7. Jimmy replaces workout on template day 20 and appends 3 days → Erik's planned item 20 shows the
   new workout, 3 new items at the end, his reorder intact, items 1/2/6 untouched.
8. Erik completes/skips everything required → assignment `completed`, "Du är igenom Friåkaren",
   optional items still startable from the list.
9. Coach opens Erik's athlete page → sees the same plan, skips an item for him → `source='coach'`.
10. Weekly program: Erik moves Thursday's item to Wednesday → date changes; sync from the coach
    does not overwrite it.
11. Cross-org / other-athlete attempts on every plan route → 404/403 uniformly.
12. Two phones (or two tabs) on the same plan: A reorders, B reorders with the old view → B gets
    the calm "Planen ändrades — laddar om" and sees A's order; nothing is lost.
13. Drag works with a thumb on the phone (touch sensor), and with the keyboard/↑↓ on the coach's
    laptop; the coach builders reorder the same way (one primitive).
