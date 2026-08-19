# Slice 6 — Assignments + the "next workout" engine — design

Status: built autonomously 2026-08-19 (Erik: "bygg slice 6" — same standing instruction as slices
3–5: decide every open question here with its rationale so it can be revisited, never re-derived;
Erik was away, no questions could be asked). Roadmap row: `docs/ROADMAP.md` slice 6.
Hard dependency: slice 5 (programs) ✅.

## 1. Outcome — what is true when slice 6 is on `main`

**End-to-end locally (workerd + local Supabase):**

1. Jimmy (owner/coach) opens `/o/<orgId>/coach/athletes`: every member of the org as a hairline
   row (name · role · current program + progress "Dag 3 av 12" / "Vecka 2 av 6" · or "Inget
   program"). Tapping a row opens `/coach/athletes/<userId>`.
2. The **athlete page** lists that person's assignments (program · status badge · start date ·
   progress · next day) with the actions the status allows (Pausa / Återuppta / Avsluta /
   Avbryt), and an inline **"Tilldela program"** panel: a `ProgramPicker` over the org's programs
   + a start date (default today) → `POST /api/assignments/:orgId` → 201 → the row appears.
3. An **athlete** opens `/o/<orgId>/train` ("Idag"): for each open assignment — the program name,
   where they are, and the **next day card** (workout name or rest label · exercises · minutes ·
   the coach's note · "valfritt"). Sequence programs: the primary action "Markera som klar"
   advances the cursor (`POST …/advance`); a rest marker says "Vila — klar". Weekly programs:
   today's planned days (or "Nästa: torsdag — Pass B"). No open assignment → the empty state
   with a link to `/train/programs`.
4. `/train/programs`: the org's programs, each with "Följ program" (self-assign,
   `POST /api/assignments/:orgId/self`); a program the athlete already follows shows "Följer".
5. `/train/program/<assignmentId>`: the whole plan — sequence: "Dag N" rows with done marks up to
   the cursor; weekly: week headings with stacked weekday rows and today highlighted — plus
   Pausa / Återuppta / Avsluta for the athlete's own assignment.
6. Every "next" / "today" / progress number is computed by `server/program-schedule/next.ts`
   (pure function + tests) — never by the client, never stored.
7. Cross-org: assignments of org B are invisible inside org A (uniform 404 on every id route,
   403 on every `/api/assignments/<orgB>` verb); an athlete never sees another athlete's
   assignment (uniform 404), cannot assign to someone else (403), cannot PATCH (403).
8. Programs with open assignments cannot change `schedule_mode` (409 `mode_locked`, server AND
   trigger) and cannot be soft-deleted (409 `program_in_use`).

**Not in slice 6:** sessions / logging / "Starta passet" (slice 7 — its session-complete engine
calls the SAME `advanceAssignmentCursor()` this slice ships), per-athlete overrides
(`assignment_overrides`, §6), calendar view, notifications, restore of cancelled assignments,
`/api/athlete/today` aggregate (the Today page uses `GET /api/assignments/:orgId/mine`).

## 2. Decisions

| # | Decision | Rationale |
|---|---|---|
| D1 | One table `program_assignments` (`org_id`, `program_id`, `athlete_user_id`, `assigned_by`, `status`, `start_date`, `cursor_sequence_index`, `notes`, `ended_at`, timestamps). No soft delete — an assignment is never deleted, it reaches a terminal status (`completed` / `cancelled`) | Domain §3.4; a status is the athlete's history; hard delete only via the org cascade / tests |
| D2 | **Status machine in TS**: `active` ⇄ `paused` (pause / resume); `active|paused → completed` (complete); `active|paused → cancelled` (cancel). Terminal states are final (409 `invalid_transition`). `ended_at` is set exactly when a terminal status is entered (DB CHECK keeps status/ended_at consistent) | Four states from the domain model; the transitions are the only sensible ones; the CHECK is protection, the decision (which transition is legal) is server code |
| D3 | **One OPEN assignment per (athlete, program)** — partial UNIQUE index `WHERE status IN ('active','paused')`. A second assign / self-assign on the same program answers 409 `already_assigned`. Any number of terminal rows may exist | The domain model says "one active"; a paused assignment is still THE assignment of that program (resuming it must never collide) — so "open" = active or paused. Different programs may run in parallel (main + optional program) |
| D4 | **Who may be assigned:** any current member of the org (`checkMembership` ≠ null), whatever the role — coaches train too. Not a member → 400 `invalid_athlete` (the coach picked a stale row) | G3 for a body-carried user id; the coach page lists members, so the only way to hit this is a removed member |
| D5 | **Two entry points, ONE engine.** `POST /:orgId` (owner/coach; body `program_id`, `athlete_user_id`, `start_date?`, `notes?`) and `POST /:orgId/self` (any member; body `program_id`, `start_date?`; `athlete_user_id = assigned_by = caller`) both call `createAssignment()`. The local service-role bypass (userId `null`) gets 403 on `/self` — there is no self | ROADMAP self-assign rule; "every write path flows through the same engine" |
| D6 | The program must be a **live** program of the org (`deleted_at IS NULL`, `org_id = :orgId`) → else 400 `invalid_program`. Zero days is allowed (Jimmy may assign first, plan after) | G3 for a body-carried program id; refusing an empty program would block a natural coach flow |
| D7 | `start_date` is a calendar date `YYYY-MM-DD` (2000-01-01 … 2100-12-31); when omitted it defaults to the caller's `?date=` (their local day), else the server's UTC day; the UI always sends `?date=` (also on POST, so the returned schedule matches what the client will read) | Weekly mode is anchored to calendar weeks (domain §3.4); a date, not a timestamp; the client knows the athlete's local day, the server has no timezone |
| D8 | **Weekly anchoring:** program week 1 = the ISO week (Mon–Sun) that contains `start_date`. `week(today) = floor((monday(today) − monday(start_date)) / 7) + 1`, `weekday(today)` = ISO 1–7. `phase = 'upcoming'` while `week < 1`, `'ended'` when no planned day exists at or after today's cell, else `'active'`. `today` = the days in today's cell (by slot); `next` = today's first day, else the first planned cell after today (`next_date` carries its calendar date). Days in week 1 before `start_date` are simply "past" — nothing is hidden | A program that says "Monday: legs" must mean real Mondays; anchoring to the Monday of the start week is the only rule that keeps `weekday` = calendar weekday. Purely computed — a coach edit re-flows automatically |
| D9 | **Sequence position:** `cursor_sequence_index` (int ≥ 0, default 0) = the last completed `sequence_index`. `next` = the day with the smallest `sequence_index > cursor`; none → `phase 'ended'`. `progress = { done: count(days with index ≤ cursor), total: days.length }` | Domain §3.4 "server-advanced cursor"; an index survives day-id churn (a coach re-plans the tail); slice 7 sessions record the exact `program_day_id` for history |
| D10 | **The ONE cursor engine** `advanceAssignmentCursor(supabase, {orgId, assignmentId, programDayId, actorUserId})`: sequence only (400 `not_sequence`), status must be `active` (409 `not_active`), `programDayId` must be the CURRENT next day (409 `cursor_moved` — optimistic concurrency, also enforced by the UPDATE's `.eq('cursor_sequence_index', old)`), sets the cursor to that day's index; when no later day exists the assignment becomes `completed` in the same UPDATE. Route `POST /:orgId/:assignmentId/advance {program_day_id}` — coach or self. Slice 7's session-complete calls the same function | Rest markers have no session — the athlete needs a way past them; "skip" is a legitimate long-term action; slice 7 must not invent a second cursor writer. Slice 6's Today page uses it as its primary action ("Markera som klar") until "Starta passet" arrives |
| D11 | Weekly assignments have no cursor and nothing to advance (`advance` → 400 `not_sequence`); "done" for a weekly day is knowable only through sessions (slice 7). `phase 'ended'` is reported, never auto-applied — the coach or athlete completes it (`Avsluta`) | Never mutate on read; the calendar decides what is "today", the athlete decides when the program is over |
| D12 | **Read models:** `GET /:orgId` (coach: every assignment; filters `athlete_user_id`, `program_id`, `status` (`open` = active+paused, or one status); an athlete gets ONLY their own rows — a foreign `athlete_user_id` filter answers the uniform 404); `GET /:orgId/mine?date=` (any member: own open assignments, each with `program` summary + `schedule`); `GET /:orgId/:assignmentId?date=` (coach or self: one assignment + program summary + `days` (ordered, from the program engine) + `schedule`). `?date=YYYY-MM-DD` = the client's local today (default UTC today); invalid → 400 `invalid_date`. Every list embeds the program summary and computes `schedule` in ONE batched program read (`readProgramsWithDays`, distinct program ids) | Coach list ≤ 500 rows; the schedule needs the days once per program, not per row |
| D13 | **G6 primitive extension** — `OBJECT_REGISTRY` gains `assignment: {table, orgColumn, ownerColumn: 'athlete_user_id'}` and org-access gains `requireBoundOwnedObject(supabase, kind, param)`: binds the id to the org AND passes only when the caller is owner/coach or the row's owner (`ownerColumn = userId`); otherwise the uniform 404. Every `/:assignmentId` route chains it. `PATCH` additionally `requireRole('owner','coach')` | The gate says extend the primitives, never copy-paste a bespoke check; slice 7 sessions/favourites are athlete-owned rows with the same need |
| D14 | `PATCH /:orgId/:assignmentId` — coach only; `WRITABLE_FIELDS = ['start_date','notes']`; status is NEVER a writable field (only the transition routes touch it); `cursor_sequence_index` only via `advance` | G5 positive allow-list; two verbs, two engines — no way to jump states or cursors through PATCH |
| D15 | Programs: `updateProgram` mode lock becomes "days exist OR any assignment exists" (409 `mode_locked`); the trigger `programs_mode_lock` is replaced to check both; `softDeleteProgram` answers 409 `program_in_use` while OPEN assignments exist (terminal ones do not block); `readAssignment` still embeds a soft-deleted program (`program.deleted = true`) so terminal history renders | Slice 5 D3 promised this; a program someone is following must not disappear or change shape under them; history stays readable |
| D16 | Membership removal does NOT touch assignments (rows stay, invisible on the athletes page because it is member-driven; the coach list route still returns them) | Removing a person from the org is a membership decision; their training record is theirs (GDPR export lists it later). No hidden business logic in a trigger |
| D17 | Protection trigger `program_assignments_program_org_guard` (BEFORE INSERT/UPDATE OF program_id, org_id): the program's `org_id` must equal `NEW.org_id` — RAISE `check_violation` | Same split as `program_days_mode_guard`: the server binds first, the DB refuses a cross-tenant row even for a future engine that forgets |
| D18 | RLS (defense in depth; the Worker uses the service role): SELECT for `authenticated` when `athlete_user_id = (select auth.uid())` OR `is_org_coach(org_id)` — new SECURITY DEFINER helper `is_org_coach()` beside `is_org_member()`; no client writes | An athlete must never read another athlete's rows even through a future Realtime subscription |
| D19 | Coach UI: `/coach/athletes` (members × open assignment status) and `/coach/athletes/:userId` (assignment rows + inline `ProgramPicker` + start date + Tilldela; per-row Pausa/Återuppta/Avsluta/Avbryt with inline confirm for the terminal ones). Nav "Atleter" between Program and Medlemmar. Athlete UI: `/train` Today (assignment cards + next-day card + primary advance action for sequence), `/train/programs` (Följ program), `/train/program/:assignmentId` (plan + Pausa/Återuppta/Avsluta). Bottom bar tabs Idag · Program. `/train` primary button = the ONE green per screen | DESIGN_SYSTEM coach rules (hairline rows with columns, collapse below `md`) and the athlete NON-NEGOTIABLES (≥44px, stacked, one primary, never a coach page) |
| D20 | Caps: `notes` ≤ 1000, list ≤ 500, `date` params must parse; error identifiers (G8): `invalid_body`, `invalid_program`, `invalid_athlete`, `invalid_start_date`, `invalid_notes`, `invalid_date`, `invalid_status_filter`, `invalid_program_day`, `no_valid_fields`, `already_assigned` (409), `invalid_transition` (409), `not_active` (409), `cursor_moved` (409), `not_sequence` (400), `program_in_use` (409), `mode_locked` (409), `not_found`, `create_failed`, `update_failed`, `list_failed` | Fixed identifiers, never `String(err)` |

## 3. Database — `20260819000009_program_assignments.sql`

```
program_assignments
  id uuid PK, org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  program_id uuid NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  athlete_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  assigned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'active' CHECK (IN ('active','paused','completed','cancelled')),
  start_date date NOT NULL DEFAULT current_date,
  cursor_sequence_index int NOT NULL DEFAULT 0 CHECK (>= 0),
  notes text NULL CHECK (≤ 1000),
  ended_at timestamptz NULL,
  created_at, updated_at (trigger set_updated_at),
  CHECK program_assignments_ended_consistent ((status IN ('completed','cancelled')) = (ended_at IS NOT NULL))
UNIQUE INDEX program_assignments_one_open_idx (athlete_user_id, program_id) WHERE status IN ('active','paused')
INDEX program_assignments_org_athlete_idx (org_id, athlete_user_id)
INDEX program_assignments_program_id_idx (program_id)
trigger program_assignments_program_org_guard  BEFORE INSERT OR UPDATE OF program_id, org_id — program.org_id must equal NEW.org_id
function is_org_coach(_org_id) SECURITY DEFINER STABLE — like is_org_member, role IN ('owner','coach'); GRANT authenticated, service_role
CREATE OR REPLACE programs_mode_lock() — now also refuses when program_assignments rows exist
RLS: SELECT TO authenticated USING (athlete_user_id = (select auth.uid()) OR is_org_coach(org_id))
grants: authenticated SELECT; service_role SELECT, INSERT, UPDATE, DELETE; REVOKE TRUNCATE
```

## 4. Server

### `server/program-schedule/next.ts` — pure

```ts
computeSchedule(program: ProgramDto, a: { status; start_date; cursor_sequence_index }, todayISO: string): ScheduleDto
ScheduleDto = {
  mode, phase: 'upcoming'|'active'|'ended',
  next: ProgramDayDto | null, next_date: string | null,   // next_date weekly only
  today: ProgramDayDto[],                                  // weekly: today's cell; sequence: [next] or []
  progress: { done: number; total: number },              // sequence: cursor/days; weekly: week/length_weeks (clamped 0..length)
  week: number | null, weekday: number | null,            // weekly: today's coordinates (may be <1 or >length)
  cursor: number | null,                                  // sequence
}
```
Date helpers (`isoWeekday`, `mondayOf`, `addDays`, `todayIso`, `isValidIsoDate`) work on
`YYYY-MM-DD` strings via `Date.UTC` — no timezone.

### `server/assignment/` → `/api/assignments`

| Route | Gate | Engine |
|---|---|---|
| `GET /:orgId` (`?athlete_user_id&program_id&status&date`) | G1 G2 (+G6: athlete → own rows only) | `read.ts` `listAssignments` |
| `GET /:orgId/mine` (`?date`) | G1 G2 G6 (self by construction) | `read.ts` `listMyAssignments` |
| `POST /:orgId` | G1 G2 G4 owner/coach G5 G3 (program live in org, athlete member) | `create.ts` `createAssignment` |
| `POST /:orgId/self` | G1 G2 G6 (self) G3 (program) | `create.ts` `createAssignment` |
| `GET /:orgId/:assignmentId` (`?date`) | G1 G2 G3+G6 (`requireBoundOwnedObject`) | `read.ts` `readAssignment` |
| `PATCH /:orgId/:assignmentId` | G1 G2 G3 G4 G5 | `update.ts` `updateAssignment` |
| `POST /:orgId/:assignmentId/pause` `/resume` `/complete` `/cancel` | G1 G2 G3+G6 | `status.ts` `transitionAssignment` |
| `POST /:orgId/:assignmentId/advance` `{program_day_id}` | G1 G2 G3+G6 (+G3 day ∈ program) | `advance.ts` `advanceAssignmentCursor` |

`validate.ts`: `ASSIGNMENT_STATUSES`, `WRITABLE_FIELDS`, `normalizeCreate()`, `normalizePatch()`,
`isValidIsoDate`, `parseDateParam()`, `TRANSITIONS`. `shared.ts`: `ASSIGNMENT_COLUMNS`,
`AssignmentDto` (`program: {id,name,slug,schedule_mode,length_weeks,deleted}` +
`athlete: {user_id, display_name}` + `schedule`), `toAssignmentDto()`. `program/read.ts` gains
`readProgramsWithDays(supabase, orgId, ids)` (batched, includes soft-deleted so history renders).

### Program engine changes

`server/program/update.ts`: `countAssignments()`; mode change → 409 `mode_locked` when any
assignment exists; `softDeleteProgram` → 409 `program_in_use` when open assignments exist.

## 5. Frontend

- Hooks `app/src/hooks/useAssignments.ts`: `useAssignments(orgId, filters)`, `useMyAssignments(orgId)`,
  `useAssignment(orgId, id)`, `useCreateAssignment`, `useSelfAssign`, `useUpdateAssignment`,
  `useAssignmentTransition`, `useAdvanceAssignment`; `localToday()`. Keys `qk.assignments(orgId[,filters])`,
  `qk.myAssignments(orgId)`, `qk.assignment(orgId, id)`. The coach athlete page reads the
  member's name from the existing `useMembers` list (no new member endpoint).
- `app/src/lib/schedule.ts` (frontend helpers): `progressLabel(schedule, t)`, `dayTitle`
  reuse from `program-days.ts`, `weekdayName`.
- Coach: `features/coach/athletes/AthletesPage.tsx`, `AthletePage.tsx`, `AssignmentRow.tsx`,
  `AssignForm.tsx`, `ProgramPicker.tsx`. Nav "Atleter".
- Athlete: `features/train/today/TrainHomePage.tsx` (rewritten), `features/train/programs/TrainProgramsPage.tsx`,
  `features/train/program/TrainProgramPage.tsx`, `TrainLayout` second tab.
- Locale namespace `assignments` (sv + en); `common.nav.athletes`, `common.nav.programs` reused
  for the athlete tab.

## 6. Tests

- `tests/unit/schedule-next.test.ts` — sequence (cursor 0/mid/last/ended, gaps, empty program),
  weekly (anchoring on a Wednesday start, week/weekday math across a year boundary, today cell,
  next cell scan, upcoming, ended, empty cell today), date helpers.
- `tests/unit/assignment-validate.test.ts` — allow-lists, start_date, notes, status filter,
  transitions table.
- `tests/integration/assignments.test.ts` — coach assign (201, defaults, G5), self-assign,
  duplicate open → 409, terminal + re-assign OK, invalid program/athlete/date 400, list filters
  (coach), athlete list = own only, `mine` with schedule, read one with days + schedule,
  transitions incl. 409s, PATCH allow-list + athlete 403, advance happy path/rest marker/
  cursor_moved/not_sequence/auto-complete, program mode lock 409 with assignment (server +
  direct trigger probe), program soft delete 409 in use, cross-tenant trigger probe (direct
  service-role insert), org cascade cleanup.
- `tests/security/cross-org.test.ts` — probes for every `/api/assignments/<orgB>` verb, B's
  assignment id inside A (404), B's program id in A's assign body (400).
- `tests/security/athlete-scope.test.ts` — athlete cannot read/act on another athlete's
  assignment (404), cannot assign to others (403), cannot PATCH (403), CAN self-assign, pause,
  advance own.
- App: `AthletesPage.test.tsx`, `AthletePage.test.tsx` (assign form → POST body), `TrainHomePage.test.tsx`
  (card + advance), `TrainProgramsPage.test.tsx` (Följ), `schedule.test.ts`.

## 7. Docs touched in the same PR

`ARCHITECTURE_PRD.md`, `docs/ROADMAP.md` (slice 6 ✅), `docs/DOMAIN-MODEL.md` §3.4,
`supabase/MIGRATIONS.md`, `PENDING-SECURITY-REVIEW.md` (row + gate report),
`app/FRONTEND.md`, `app/DESIGN_SYSTEM.md`, `docs/DIRECTORY_STRUCTURE.md`,
`server/middleware/org-access.ts` registry comment.
