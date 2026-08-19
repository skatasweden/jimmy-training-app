# Slice 7 — Athlete surface + logging (sessions, set logs, history) — design

Status: built autonomously 2026-08-19 (Erik: "bygg slice 7" — the same standing instruction as
slices 3–6: decide every open question here with its rationale so it can be revisited, never
re-derived; Erik was away, no questions could be asked). Roadmap row: `docs/ROADMAP.md` slice 7.
Hard dependency: slice 6 (assignments + the cursor engine) ✅. Slice 7b (favourites) is NOT in
this slice — the ad hoc start path it needs is built and tested here so 7b is UI-only.

## 1. Outcome — what is true when slice 7 is on `main`

**End-to-end locally (workerd + local Supabase):**

1. An athlete opens `/o/<orgId>/train` (Idag). A workout day (sequence `next`, weekly today's
   cell) now has the ONE primary action **"Starta passet"** → `POST /api/sessions/:orgId`
   `{assignment_id, program_day_id}` → 201 → `/train/session/<sessionId>`. Rest markers keep
   "Vila — klar" (advance). A workout day also keeps a small secondary "Markera som klar utan att
   logga" (the slice 6 advance) — the recovery/skip path.
2. If the athlete already has a session **in progress**, Idag shows a "Pågående pass" card first
   ("Fortsätt passet" primary + "Avbryt passet"), and the day cards show no start button — an
   athlete is in at most one pass at a time.
3. `/train/session/<sessionId>`: the workout **as it was when the session started** (the
   snapshot): stacked exercise rows — name, superset letter, the one-line prescription summary,
   the current verdict mark. Tapping a row expands it: the exercise's description + video/image
   (live from the catalog via the existing signed-URL endpoint) and three verdict actions —
   **Klar** (primary), **Justera** (per-set inputs prefilled from the prescription + a note →
   Spara), **Hoppade över** (optional note). A verdict can be changed until the session is
   completed. Bottom: **"Slutför passet"** (ghost until every row has a verdict, then primary) →
   optional session RPE + note → `POST …/complete` → back to Idag, where the next day is shown
   (sequence: the cursor advanced through THE slice 6 engine; weekly: nothing to advance).
4. `/train/history`: the athlete's sessions newest first (workout · date · "5/6 klara" · status
   badge for abandoned/in progress). Tapping opens `/train/history/<sessionId>`: the read-only
   record — every row with verdict and actual values vs prescribed, session RPE, note; a completed
   session offers **"Rätta"** (correction: a new in-progress session pre-filled with the old
   logs; completing it soft-deletes the old one). Bottom bar tabs: Idag · Program · Historik.
5. Coach: `/coach/athletes/<userId>` gains a **"Senaste pass"** section (the member's sessions,
   newest first) linking to `/coach/athletes/<userId>/sessions/<sessionId>` — the same read-only
   record view, coach chrome.
6. Every session, set log and verdict is written ONLY through `server/session/*` engines; every
   "next" after completion is computed by slice 6's engines. Logged sessions are immutable once
   completed — DB triggers refuse UPDATE/DELETE of a completed session's rows and logs; hard
   DELETE of sessions/logs is refused outside a cascade.
7. Cross-org: sessions of org B are invisible inside org A (uniform 404 on every id route, 403 on
   every `/api/sessions/<orgB>` verb); an athlete never sees another athlete's session (uniform
   404); a coach can READ every session in the org but never log/complete/abandon/correct one
   (403 — writes are self-only).

**Not in slice 7:** set-by-set logging with a rest timer (same table, later), `is_pr` cache and
reports (Phase 2), reference values / % resolution to kg (§6), the session-indexed "Pass 1–8"
progression, favourites UI (7b), Realtime on `workout_sessions`, coach comments on a session,
push/notifications, editing a completed session in place (never — corrections only).

## 2. Decisions

| # | Decision | Rationale |
|---|---|---|
| D1 | Two tables: `workout_sessions` (the verifikat: athlete, org, optional assignment/day/workout refs, `status`, `prescription_snapshot`, timestamps, `athlete_notes`, `rpe_session`, `corrects_session_id`, `deleted_at`) and `set_logs` (one row per performed/prescribed set: `session_id`, `exercise_id NOT NULL`, `workout_exercise_id`, `position`, `set_number`, `outcome`, typed actuals, `adjustment_note`, `prescribed`, `logged_at`). Tenant column `org_id` on sessions; logs are tenant-bound *through* the session (`session_id` NOT NULL, CASCADE) | DOMAIN-MODEL §3.5 as written; `org_id` on the session makes it a first-class registry kind (G3/G6); logs never travel without their session, so a second tenant column would be a denormalisation to keep in sync |
| D2 | **Session status machine in TS**: `in_progress → completed` (complete) · `in_progress → abandoned` (abandon). Terminal states are final (409 `invalid_transition`). `completed_at` is set exactly with `completed` (CHECK). Abandoned sessions and their logs are KEPT (visible in history as "Avbrutet") | Three states from the domain model; abandoning is a real training event (injury, time), and the athlete's partial log is theirs |
| D3 | **At most ONE session in progress per athlete per org** — partial UNIQUE `(org_id, athlete_user_id) WHERE status = 'in_progress' AND deleted_at IS NULL`. Starting another → 409 `session_in_progress` + `session_id` of the open one in the body; the UI resumes it. Corrections obey the same rule | An athlete performs one pass at a time; two open sessions is always a mistake (a double tap, a forgotten tab) and would split logs. The 409 carries the id so the client never dead-ends |
| D4 | **Start (`POST /:orgId`) is self-only.** `athlete_user_id = caller` — never from the body; the local service bypass (userId `null`) gets 403. Two body shapes through ONE engine `startSession()`: (a) program day — `{assignment_id, program_day_id}`: the assignment must be inside the org AND owned by the caller (uniform 404 otherwise — the same rule as `requireBoundOwnedObject`), `active` (409 `not_active` when paused/terminal), the day must belong to the assignment's program (400 `invalid_program_day`), have a workout (rest marker → 400 `rest_day`) whose workout is live (soft-deleted → 409 `workout_unavailable`); (b) ad hoc — `{workout_id}`: a live workout of the org (400 `invalid_workout`) — the entry point slice 7b's favourites use; no assignment, no cursor. Any planned workout day of the assignment may be started (not only `next`) — the athlete may redo a pass | Sessions are the athlete's own record: a coach never starts one on someone's behalf; G3 binds every body id before use; redoing a pass is a legitimate log entry — the cursor rule (D9) decides whether it counts as progress |
| D5 | **The snapshot** `prescription_snapshot = { workout: {id, name, slug, description, est_duration_min}, rows: [{ position, workout_exercise_id, exercise_id, exercise: {id, name, load_type, movement_pattern}, superset_group, prescription }], day: {id, label, notes, sequence_index, week_number, weekday, is_optional} \| null, program: {id, name, schedule_mode} \| null }` — built by `server/session/snapshot.ts` from the SAME `readWorkout()` DTO the coach builder uses. Exercise description/media are NOT snapshotted: the athlete's detail view reads the live exercise (`GET /api/exercises/:orgId/:id` + `…/media-urls`, both any-member reads) | The verifikat freezes what was PRESCRIBED (that is what "planned vs done" needs); how to perform an exercise is catalog truth and improves over time. `workout_exercise_id` is kept so the §6 session-indexed progression can count performances of a template row later |
| D6 | **The MVP verdict** (DOMAIN §3.5 shortcut, Erik 2026-08-17): `PUT /:orgId/:sessionId/rows/:position` `{outcome: done\|adjusted\|skipped, sets?, adjustment_note?}` writes the row's logs as a WHOLE (delete + insert inside the RPC `session_replace_row_logs`, atomic, idempotent — re-tapping replaces). `done` → one log per prescribed set with the prescribed values copied into the actual columns (`reps` ← `reps` or `reps_range.min`; `weight_kg` ← load value only when `load.kind = 'kg'`; `time_s`/`distance_m` copied; `rpe` ← set `rpe` or an `rpe` load; `rir` ← set `rir` or an `rir` load; everything else NULL — % loads have no kg until §6 reference values exist). `adjusted` → `sets` REQUIRED (1..50 entries; each `{reps?, weight_kg?, time_s?, distance_m?, rpe?, rir?}` — finite numbers within the prescription limits, missing → NULL); log *i* gets `prescribed = sets[i]` of the snapshot row, extra sets get `prescribed = null`; `adjustment_note` ≤ 280. `skipped` → one log per prescribed set, actuals NULL, optional note. `position` must be a row of the snapshot (404 `not_found`); the session must be `in_progress` (409 `not_in_progress`) and the caller its athlete (403 `forbidden` for a coach) | One tap per exercise is the 2-day-cut promise; writing per-set rows anyway means set-by-set logging later is the same table and reports never special-case "MVP rows". A range "done" logs the lower bound — the athlete who wants exact reps uses Justera (documented; conservative for volume roll-ups) |
| D7 | `prescribed` is `jsonb NULL` (NULL = an extra set the athlete added beyond the plan); `is_completed` from the domain sketch is dropped (it equals `outcome <> 'skipped'`); `is_pr` is NOT created (a Phase 2 cache column, additive) | Every column must carry information the others don't; the domain doc is reconciled in this PR |
| D8 | **Complete** `POST /:orgId/:sessionId/complete` `{athlete_notes?, rpe_session?}` — self-only, `in_progress` only. Unanswered rows stay unlogged (no verdict is not "skipped"). ONE atomic RPC `session_complete(p_session_id, p_org_id, p_athlete_notes, p_rpe, p_advance jsonb\|null, p_supersedes uuid\|null)`: (1) `UPDATE workout_sessions … WHERE id AND org_id AND status='in_progress'` — 0 rows → RAISE `session_not_in_progress`; (2) if `p_advance` → `UPDATE program_assignments SET cursor = new [, status='completed', ended_at=now()] WHERE id AND org_id AND status='active' AND cursor = expected` — 0 rows → RAISE `cursor_moved` (rolls back 1); (3) if `p_supersedes` → `UPDATE workout_sessions SET deleted_at = now() WHERE id = p_supersedes AND athlete_user_id = same AND deleted_at IS NULL`. The DECISION of what to advance is TS (D9): the RPC only applies guarded writes | CLAUDE.md "any multi-table mutation must be atomic; RPC only for orchestration". A completed session whose cursor did not move (or vice versa) would be the exact "works locally, mysteriously off in prod" bug class |
| D9 | **Cursor rule on complete** — `server/assignment/advance.ts` is split into the pure `planCursorAdvance(program, row, programDayId, date)` (→ `{expected, next, isLast}` or the slice 6 error codes) and the route engine `advanceAssignmentCursor()` (plan + guarded UPDATE, unchanged behaviour). `completeSession()` calls `planCursorAdvance` when the session has an assignment + day, the program is `sequence`, the assignment is `active` AND the day IS the current `next`; the plan is passed to the RPC. Otherwise (weekly, ad hoc, a redone/skipped-ahead day, paused assignment) the session completes WITHOUT touching the cursor — that is not an error. A raced `cursor_moved` from the RPC → 409 to the client; the client re-POSTs and the server re-plans (the day is no longer next → completes without advance) — converges in one retry | ONE place decides the cursor (slice 6 D10 promise: "session-complete calls the same function"); a redo must not move the cursor twice; the athlete's record must never be blocked by a pointer |
| D10 | **Abandon** `POST …/abandon` — self-only, `in_progress → abandoned`, logs kept. No body | D2; the "Avbryt passet" on Idag's resume card |
| D11 | **Correction** `POST …/correct` — self-only; the source must be `completed`, `deleted_at IS NULL`, and not already superseded (409 `invalid_transition`); creates a NEW `in_progress` session with the same snapshot, `assignment_id`/`program_day_id`/`workout_id`, `corrects_session_id = source`, and COPIES the source's logs (fresh ids, `logged_at = now()`) so the athlete changes only what was wrong; D3 applies (409 `session_in_progress`). Completing the correction passes `p_supersedes = source` (D8) → the source is soft-deleted in the same transaction. Abandoning a correction leaves the source untouched. History reads only `deleted_at IS NULL` | DOMAIN §3.5 "corrections create a new session row with `corrects_session_id` and soft-delete the old" (BFL 5:5 spirit); the source survives until the correction is final so an abandoned correction loses nothing |
| D12 | **Immutability triggers**: `set_logs` BEFORE INSERT/UPDATE/DELETE → RAISE `session_completed_immutable` (`check_violation`) when the parent session has `completed_at IS NOT NULL`; `workout_sessions` BEFORE UPDATE → when `OLD.status = 'completed'` only `deleted_at` (and `updated_at`) may change, else RAISE. `set_logs` also refuses INSERT into an `abandoned` session (`session_not_in_progress`) | The verifikat rule; the trigger is the last line, the server's `status = 'in_progress'` guards are the first |
| D13 | **Hard-delete guard**: BEFORE DELETE on `workout_sessions` and `set_logs` → RAISE `hard_delete_blocked` when `pg_trigger_depth() = 1` (a direct DELETE); depth ≥ 2 = an FK cascade (org / user / session delete) → allowed. Verified on the local stack 2026-08-19 (direct DELETE depth 1 → blocked; cascade depth 2 → passes) | DOMAIN §3.5 "hard DELETE blocked by trigger"; the org cascade (tests, GDPR) must keep working without a session GUC or a special RPC |
| D14 | **Read models**: `GET /:orgId` (coach: every session; filters `athlete_user_id`, `status`, `assignment_id`, `limit ≤ 100`; an athlete gets ONLY own rows — a foreign `athlete_user_id` answers the uniform 404); `GET /:orgId/mine?status=` (own; the history page + the in-progress probe); `GET /:orgId/:sessionId` (coach or self: the full record — snapshot + logs). List DTOs carry `workout {id, name}`, `day {label, sequence_index, week_number, weekday}` (from the snapshot), `program {id, name}`, `summary {rows_total, rows_logged, done, adjusted, skipped}` computed from the logs (`position` groups); no snapshot rows, no logs. All reads filter `deleted_at IS NULL` | Athlete boundary as in slice 6; the summary is computed, never stored (DOMAIN §4) |
| D15 | **G6 primitive reuse** — `OBJECT_REGISTRY` gains `session: {table: 'workout_sessions', orgColumn: 'org_id', ownerColumn: 'athlete_user_id'}`; every `/:sessionId` route chains `requireBoundOwnedObject(supabase, 'session', 'sessionId')` (G3+G6, uniform 404). WRITE verbs (rows, complete, abandon, correct) additionally require `objectOwnerId === userId` in the handler → 403 `forbidden` for a coach (the coach knows the row exists — no oracle). `set_logs` are never addressed by id from the client in slice 7 (rows are addressed by `position` inside a bound session) | Slice 6 D13 built the primitive for exactly this; a coach reading everything but writing nothing is the DOMAIN §2 role table |
| D16 | **RLS (defense in depth)**: `workout_sessions` SELECT for `authenticated` when `athlete_user_id = (select auth.uid())` OR `is_org_coach(org_id)`; `set_logs` SELECT when EXISTS the parent session with the same predicate; no client writes; grants like slice 6; `active_sessions` view (`deleted_at IS NULL`) | Same shape as `program_assignments`; a future Realtime subscription must not leak another athlete's logs |
| D17 | **FKs**: `assignment_id`/`program_day_id`/`workout_id` `ON DELETE SET NULL` (the snapshot is the record; the refs are conveniences), `athlete_user_id` CASCADE (GDPR user delete), `org_id` CASCADE, `set_logs.exercise_id` → `exercises` **NO ACTION DEFERRABLE** (never hard-delete a logged exercise; the org cascade still works — slice 4 rationale), `set_logs.workout_exercise_id` SET NULL, `corrects_session_id` SET NULL. Indexes: `(org_id, athlete_user_id, started_at desc)`, `(assignment_id)`, `(session_id, position, set_number)` UNIQUE, `(exercise_id)` FK-side | The rest of the schema keeps its rules; the FK-side indexes are the lint requirement |
| D18 | Caps + identifiers (G8): `athlete_notes` ≤ 1000, `adjustment_note` ≤ 280, `rpe_session` 1–10 (0.5 steps allowed — numeric(3,1)), `sets` ≤ 50, list `limit` ≤ 100 (default 50); errors: `invalid_body`, `invalid_assignment` (400: neither shape), `invalid_program_day`, `rest_day`, `workout_unavailable` (409), `invalid_workout`, `not_active` (409), `session_in_progress` (409 + `session_id`), `invalid_outcome`, `invalid_sets`, `invalid_note`, `invalid_rpe`, `invalid_notes`, `invalid_status_filter`, `invalid_limit`, `not_in_progress` (409), `invalid_transition` (409), `cursor_moved` (409), `not_found`, `forbidden`, `create_failed`, `update_failed`, `list_failed` | Fixed identifiers, never `String(err)` |
| D19 | **Athlete UI**: Idag — `DayCard` gets the primary "Starta passet" for workout days (`useStartSession` → navigate), the resume card when `useMySessions({status:'in_progress'})` returns one; `/train/session/:sessionId` (`SessionPage`: header, `SessionRow` accordion list, `VerdictPanel` with `ExerciseDetail` (description + media) + Klar/Justera/Hoppade över, `AdjustForm` per-set inputs 16px `inputMode` numeric/decimal, sticky bottom "Slutför passet" → `CompleteSheet` (RPE stepper 1–10 + note)); `/train/history` (`HistoryPage` stacked rows) + `/train/history/:sessionId` (`SessionRecordPage` read-only + Rätta); bottom bar tab "Historik". Coach: `AthletePage` "Senaste pass" list + `/coach/athletes/:userId/sessions/:sessionId` (`CoachSessionPage` = the same `SessionRecord` component in coach chrome). Locale namespace `sessions` (sv + en) | DESIGN_SYSTEM athlete NON-NEGOTIABLES (≥44px, 16px inputs, one primary, stacked, never a coach page); the record component is shared so athlete and coach see the same truth |
| D20 | **Idag primary rule with sessions**: a workout day = "Starta passet" (primary) + "Markera som klar utan att logga" (small ghost — the slice 6 advance, kept as the skip/recovery path); a rest marker = "Vila — klar" (advance); an in-progress session hides every start button (the resume card is the screen's primary). Weekly today's days get "Starta passet" only (nothing to advance) | One primary per screen; the advance path must survive for rest markers and for the "cursor did not move" recovery |

## 3. Database — `20260819000010_workout_sessions.sql`

```
workout_sessions
  id uuid PK, org_id uuid NOT NULL → organizations CASCADE,
  athlete_user_id uuid NOT NULL → auth.users CASCADE,
  assignment_id uuid NULL → program_assignments SET NULL,
  program_day_id uuid NULL → program_days SET NULL,
  workout_id uuid NULL → workouts SET NULL,
  status text NOT NULL DEFAULT 'in_progress' CHECK IN ('in_progress','completed','abandoned'),
  prescription_snapshot jsonb NOT NULL CHECK (jsonb_typeof = 'object'),
  started_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz NULL,
  athlete_notes text NULL (≤ 1000), rpe_session numeric(3,1) NULL CHECK 1..10,
  corrects_session_id uuid NULL → workout_sessions SET NULL,
  deleted_at timestamptz NULL, created_at, updated_at (trigger),
  CHECK workout_sessions_completed_consistent ((status = 'completed') = (completed_at IS NOT NULL))
UNIQUE INDEX workout_sessions_one_open_idx (org_id, athlete_user_id) WHERE status = 'in_progress' AND deleted_at IS NULL
INDEX (org_id, athlete_user_id, started_at DESC); INDEX (assignment_id); INDEX (corrects_session_id)

set_logs
  id uuid PK, session_id uuid NOT NULL → workout_sessions CASCADE,
  exercise_id uuid NOT NULL → exercises NO ACTION DEFERRABLE INITIALLY IMMEDIATE,
  workout_exercise_id uuid NULL → workout_exercises SET NULL,
  position int NOT NULL CHECK ≥ 0, set_number int NOT NULL CHECK ≥ 1,
  outcome text NOT NULL CHECK IN ('done','adjusted','skipped'),
  reps int NULL CHECK 0..999, weight_kg numeric(6,2) NULL CHECK 0..1000, time_s int NULL CHECK 0..36000,
  distance_m int NULL CHECK 0..1000000, rpe numeric(3,1) NULL CHECK 1..10, rir int NULL CHECK 0..10,
  adjustment_note text NULL (≤ 280), prescribed jsonb NULL CHECK (NULL or object),
  logged_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, position, set_number)
INDEX (exercise_id); INDEX (workout_exercise_id)

triggers  set_updated_at on sessions
          workout_sessions_completed_guard   BEFORE UPDATE — completed rows: only deleted_at may change
          set_logs_session_guard             BEFORE INSERT/UPDATE/DELETE — parent completed → refuse; INSERT into abandoned → refuse
          workout_sessions_no_hard_delete + set_logs_no_hard_delete  BEFORE DELETE — pg_trigger_depth() = 1 → refuse
RPCs      session_replace_row_logs(p_session_id, p_position, p_logs jsonb) — service_role; DELETE + INSERT for one position (atomic)
          session_complete(p_session_id, p_org_id, p_athlete_notes, p_rpe, p_advance jsonb, p_supersedes uuid) — service_role;
            guarded UPDATE session → completed; optional guarded assignment cursor UPDATE; optional soft-delete of the superseded session
RLS       sessions: SELECT own OR is_org_coach(org_id); set_logs: SELECT via EXISTS parent with the same predicate; no client writes
view      active_sessions
grants    authenticated SELECT; service_role SELECT/INSERT/UPDATE/DELETE; REVOKE TRUNCATE
```

## 4. Server — `server/session/` → `/api/sessions`

| Route | Gate | Engine |
|---|---|---|
| `GET /:orgId` (`?athlete_user_id&status&assignment_id&limit`) | G1 G2 (+G6: athlete → own rows) | `read.ts` `listSessions` |
| `GET /:orgId/mine` (`?status&limit`) | G1 G2 G6 (self by construction) | `read.ts` `listMySessions` |
| `POST /:orgId` `{assignment_id, program_day_id}` \| `{workout_id}` | G1 G2 G6 (self) G5 G3 (assignment own+in org, day ∈ program, workout live) | `start.ts` `startSession` |
| `GET /:orgId/:sessionId` | G1 G2 G3+G6 (`requireBoundOwnedObject`) | `read.ts` `readSession` |
| `PUT /:orgId/:sessionId/rows/:position` | G1 G2 G3+G6 + self-only write + G5 | `log.ts` `recordRowVerdict` |
| `POST /:orgId/:sessionId/complete` | G1 G2 G3+G6 + self-only + G5 | `complete.ts` `completeSession` (RPC) |
| `POST /:orgId/:sessionId/abandon` | G1 G2 G3+G6 + self-only | `status.ts` `abandonSession` |
| `POST /:orgId/:sessionId/correct` | G1 G2 G3+G6 + self-only | `correct.ts` `correctSession` |

Files: `validate.ts` (`SESSION_STATUSES`, `OUTCOMES`, `COMPLETE_FIELDS`, `normalizeStart`,
`normalizeVerdict`, `normalizeComplete`, `parseStatusFilter`, `parseLimit`, `ACTUAL_LIMITS`),
`snapshot.ts` (`buildSnapshot(workout, day, program)`, `Snapshot` types), `derive.ts` (pure:
`logsForVerdict(snapshotRow, verdict)` → the set_log rows to write — the D6 copy rules),
`shared.ts` (`SESSION_COLUMNS`, `SessionDto`, `SessionSummaryDto`, `SetLogDto`, `toSessionDto`,
`summarize(logs)`), `read.ts`, `start.ts`, `log.ts`, `complete.ts`, `status.ts`, `correct.ts`,
`routes.ts`. `server/assignment/advance.ts` exports `planCursorAdvance` (pure) used by both.

## 5. Frontend

- Hooks `app/src/hooks/useSessions.ts`: `useSessions(orgId, filters)`, `useMySessions(orgId, filters)`,
  `useSession(orgId, id)`, `useStartSession`, `useRecordVerdict`, `useCompleteSession`,
  `useAbandonSession`, `useCorrectSession`; keys `qk.sessionsRoot(orgId)`, `qk.sessions(orgId, filters)`,
  `qk.mySessions(orgId, filters)`, `qk.session(orgId, id)`. Mutations invalidate `sessionsRoot` AND
  `assignmentsRoot` (complete moves the cursor).
- `app/src/lib/session.ts`: `verdictLabel`, `summaryLabel("5/6 klara")`, `actualsLabel(log)`,
  `prefillFromPrescribed(setTarget)`.
- Athlete: `features/train/session/SessionPage.tsx` (+ `SessionRow`, `VerdictPanel`, `AdjustForm`,
  `ExerciseDetail`, `CompleteSheet`), `features/train/history/HistoryPage.tsx`,
  `features/train/history/SessionRecordPage.tsx`, shared `features/sessions/SessionRecord.tsx`;
  `TrainHomePage` (start + resume card); `TrainLayout` third tab.
- Coach: `features/coach/athletes/AthletePage.tsx` (Senaste pass), `features/coach/athletes/CoachSessionPage.tsx`.
- Locales `sessions.json` (sv + en); `common.nav.history`.

## 6. Tests

- `tests/unit/session-validate.test.ts` — start shapes, verdict bodies (outcome list, sets caps and
  ranges, note caps), complete body, filters/limit.
- `tests/unit/session-derive.test.ts` — `logsForVerdict`: done copies (reps, range→min, kg only for
  kind kg, rpe/rir from set or load, time/distance), adjusted (values, extra sets → prescribed null,
  fewer sets), skipped (nulls, note); `buildSnapshot` shape.
- `tests/unit/assignment-validate.test.ts` — unchanged; `tests/unit/schedule-next.test.ts` unchanged;
  new `planCursorAdvance` cases in `tests/unit/advance-plan.test.ts`.
- `tests/integration/sessions.test.ts` — start from a day (201, snapshot shape, refs), rest day 400,
  day of another program 400, paused assignment 409, deleted workout 409, ad hoc start, second start
  409 with session_id, verdict done/adjusted/skipped + replace + coach 403 + bad position 404,
  complete with cursor advance (sequence next) → assignment cursor moved, complete on a redone day →
  cursor unchanged, complete on the last day → assignment completed, complete weekly → no cursor,
  complete twice 409, abandon, correction (copies logs, complete supersedes the source, history hides
  it), immutability probes (service-role UPDATE/INSERT/DELETE on a completed session's logs → error;
  UPDATE athlete_notes on completed → error; soft delete allowed), hard-delete probe (direct DELETE →
  error; org cascade cleans up), list filters (coach), athlete list = own only, `mine`.
- `tests/security/cross-org.test.ts` — probes for every `/api/sessions/<orgB>` verb, B's session id
  inside A (404), B's assignment/workout ids in A's start body (404/400).
- `tests/security/athlete-scope.test.ts` — X cannot read/log/complete/abandon/correct Y's session
  (404); coach CAN read Y's session, CANNOT log/complete/abandon/correct it (403); X's list is own only.
- App: `SessionPage.test.tsx` (verdict PUT bodies, complete), `HistoryPage.test.tsx`,
  `TrainHomePage.test.tsx` (+ start → navigate, resume card), `session.test.ts`.

## 7. Docs touched in the same PR

`ARCHITECTURE_PRD.md`, `docs/ROADMAP.md` (slice 7 ✅), `docs/DOMAIN-MODEL.md` §3.5 (reconciled),
`supabase/MIGRATIONS.md`, `PENDING-SECURITY-REVIEW.md` (row + gate report),
`docs/security/ACCESS-CONTROL-GATE.md` (pointer to `server/session/routes.ts` as the G6 reference),
`app/FRONTEND.md`, `app/DESIGN_SYSTEM.md`, `docs/DIRECTORY_STRUCTURE.md`, `CLAUDE.md` (helper list unchanged).
