# Domain Model — exercises, workouts, programs, logs

The canonical description of WHAT the system stores and the invariants that protect it. The
schema in `supabase/migrations/` and the engines in `server/` implement this file; when they
disagree, this file is reconciled first, then code follows.

---

## 1. The accounting ↔ training concept map (why this project is "keyholder for training")

The owner's framing: bookkeeping and coaching are the same machine — a **chart** of coded
things, **structured logging** against that chart, and **reports** computed from the log. This
table is the one-to-one map. Use it whenever you wonder "how did keyholder solve this?" — the
answer usually transfers.

| keyholder (accounting) | this project (training) | notes |
|---|---|---|
| `company_info` (tenant) | `organizations` (tenant) | Jimmy's coaching business = one org. Roles differ (below). |
| `company_memberships` owner/admin/accountant/auditor/member | `organization_memberships` owner/coach/athlete | Athlete is a *second boundary inside the tenant* (self-scope). |
| Kontoplan / BAS chart (`accounts`, `bas_chart`) | Exercise library (`exercises`) → **Phase 2 exercise chart** (`exercise_chart`) | Phase 1: flat library. Phase 2: coded hierarchy so logs roll up. |
| Konteringsmall (booking template) | `workouts` (a pass) — a reusable prescription | Rows = `workout_exercises` (ordered) |
| Räkenskapsår + period | `programs` + `program_days` (`sequence` or `weekly`) | The "calendar" logs are placed on |
| Engagement/uppdrag (customer ↔ service) | `program_assignments` (athlete ↔ program) | Start date, status, progress pointer |
| Verifikat (voucher) — immutable once posted | `workout_sessions` — snapshot at start, soft-delete only | The athlete's ledger entry |
| Verifikationsrad (voucher row) | `set_logs` — one row per performed set | Always references `exercise_id` (like `account_id`) |
| Balans/resultat-rapport | Progress / volume / PR reports (Phase 2) | Computed in `server/reports/`, never stored |
| SIE import/export | Program import/export (later) | Same "structured file → engine" rule |
| `api_keys` + `/api/v1` + prompt kit | Same, `fs_live_` keys | Coach hands a key + prompt to any AI/tool |

---

## 2. Tenancy and roles

> **Decision 2026-08-28 (Erik) — supersedes the 2026-08-17 "internal tool" decision:** the app is
> a **platform where every user creates and publishes programs**. Every account gets an
> auto-created **personal space** (an `is_personal` organization, invisible as an "organization"
> in the UI) and can build exercises/workouts/programs and train immediately after signup. Any
> creator can publish a program (`programs.visibility = 'public'`); every signed-in user can
> browse them on `/utforska` and follow one (deep copy into their own space — spec
> `docs/superpowers/specs/2026-08-28-personal-space-public-programs-design.md`). Jimmy/Finsk Sisu
> remains a first-class org exactly as before. Still unchanged: no payments, no billing, no AI.

- **Organization** (`organizations`): the tenant. Every business row carries `org_id`. Created by
  a coach; the creator becomes `owner`.
- **Membership** (`organization_memberships`): `(org_id, user_id)` UNIQUE, `role IN
  ('owner','coach','athlete')`.
  - `owner` — everything, incl. billing later, transferring ownership, deleting the org.
  - `coach` — create/edit exercises, workouts, programs; assign programs; (later) invite
    athletes; read all athletes' logs in the org.
  - `athlete` — read the org's **catalog** (exercises, workouts, programs — needed to browse and
    follow); read own assignments; self-assign a program; start sessions; log sets; edit own body
    metrics/notes. Reads NOTHING about other athletes. Mutates NOTHING in the catalog.
- **How a user becomes a member** — ONE engine, `addMembership()` in
  `server/organization/membership.ts`, with (over time) several entries:
  0. **Personal space** (2026-08-28) — `ensurePersonalOrg()` (`server/organization/personal.ts`)
     creates the user's own `is_personal` org + owner membership through the SAME
     `create_organization_with_owner` RPC (`p_is_personal = true`; backfilled for existing
     accounts by migration `20260828000017`). Exactly ONE live personal org per user (partial
     UNIQUE on `created_by`); it can never be `open` (CHECK), never gains a second membership
     (`addMembership()` refuses 403 `personal_org`, trigger `memberships_personal_org_guard`
     backs it), and `is_personal` is immutable after insert (trigger).
  1. **Owner on create** (slice 1) — RPC `create_organization_with_owner`.
  2. **Open organization + "Följ"** (slice 2, decided by Erik 2026-08-18 to get Jimmy live fast):
     `organizations.join_mode IN ('invite','open')`, default `'invite'`. When `open`, any
     signed-in user may `POST /api/organizations/:orgId/join` and becomes an `athlete`
     (idempotent; `membership_joined` in `user_events`). Finsk Sisu is `open`. "Public" is thus
     an **org-level** switch — per-exercise/per-workout visibility flags are deliberately NOT
     built (one org, one coach; add additively later if ever needed).
  3. **Invitations** (`invitations`, slice 2b — deferred): token-based, 7-day expiry, role fixed
     at invite time, session email must match on accept. Same flow as keyholder (public summary
     GET, authenticated accept POST, `create-account` mints an account without membership).
     Accept calls the same `addMembership()`.
- Multi-org: a user may be an athlete in one org and a coach in another. The URL owns the active
  org (`/o/:orgId/*`); nothing is inferred from "last used".

### 2.1 Public programs + follow (2026-08-28)

- **Publish:** `programs.visibility IN ('private','public')`, default `private`. Publishing is an
  owner/coach PATCH through the ONE program engine and requires ≥ 1 day (`400 empty_program`).
  Publishing makes the program's **closed content** readable by any signed-in user: the program
  row, its days, the referenced workouts (rows + prescriptions) and exercises (name, description,
  media). Unpublish hides it immediately.
- **The read path is ONE engine:** `server/explore/` (`GET /api/explore/programs[/:id]`,
  G1-only). Fail-closed closure: only rows reachable from a live public program in a live org,
  each re-bound to the program's org; dead/foreign rows are dropped, never widened. DTOs are
  allow-lists — no org internals, no storage paths, no internal ids beyond the program id and
  the creator org id. Creator = the org's name; for a personal space, the owner's display name.
- **Follow = deep copy (D1):** following a public program deep-copies its closure into the
  follower's PERSONAL space (RPC `program_deep_copy`, one transaction, provenance in
  `source_program_id` / `source_workout_id` / `source_exercise_id`, dedupe against existing live
  copies) and self-assigns through the same `assignment_create_with_plan`, which pauses the
  program that was active (one program at a time, §3.4). The copy is frozen at
  fetch time and always `private`; the creator never sees the follower or their logs. Re-follow
  with an open assignment → `409 already_assigned`; after completion the existing copy is
  assigned afresh. Update-tracking on copies is a possible later additive (via the provenance
  columns) — not built.
- **Moderation:** no admin surface yet — recorded as JT-F011 in `PENDING-SECURITY-REVIEW.md`
  (interim: service-role unpublish, MC4).

---

## 3. Phase 1 entities

All tables: `id uuid PK default gen_random_uuid()`, `org_id uuid NOT NULL REFERENCES
organizations(id)`, `created_at`, `updated_at`, `created_by uuid` (auth user), and `deleted_at`
where soft-delete applies. Natural keys are UNIQUE. FKs are bare single-column `REFERENCES` — the
TypeScript `assertBelongsToOrg()` bind is the only tenant control (see the gate).

### 3.1 `exercises` — the library

| column | type | notes |
|---|---|---|
| `slug` | text | UNIQUE per `(org_id, slug)`; generated from name |
| `name` | text | Swedish display name; `name_en` optional |
| `description` | text | coaching cues |
| `movement_pattern` | text | enum-like (`squat`, `hinge`, `push_h`, `push_v`, `pull_h`, `pull_v`, `carry`, `core`, `locomotion`, `other`) — the seed of the Phase 2 chart |
| `primary_muscles` / `secondary_muscles` | text[] | free tags Phase 1; enum in Phase 2 |
| `equipment` | text[] | closed list (DB CHECK + `server/exercise/validate.ts`): `barbell`, `dumbbell`, `kettlebell`, `bodyweight`, `machine`, `cable`, `band`, `sled`, `bike`, `rower`, `ski_erg`, `trx`, `box`, `medicine_ball`, `other` |
| `load_type` | text | `weight` / `bodyweight` / `time` / `distance` / `reps_only` — decides which fields a `set_log` uses |
| `video_url` | text NULL | external https link (YouTube/Vimeo…) — its own column (slice 3) so a PATCH never races an upload's jsonb write |
| `media` | jsonb | `{ image?: {path,mime,size_bytes}, video?: {path,mime,size_bytes} }` — **uploaded** objects in the private Storage bucket `exercise-media`, written only by `server/exercise/media.ts` (magic-byte validated) via the atomic RPC `exercise_set_media`; clients get signed URLs |
| `is_global` | boolean | `true` + `org_id IS NULL` = platform library (G9, Phase 2); `CHECK (is_global = (org_id IS NULL))`; Phase 1 = org-owned only (`org_id` nullable in the schema, always set by the server) |
| `code` | text NULL | **Phase 2** chart code; nullable in Phase 1 so adding the chart is additive |
| `deleted_at` | timestamptz | soft-delete; a deleted exercise stays referenceable by history |

Invariant: an exercise referenced by any `set_log` can be soft-deleted but never hard-deleted
(FK + trigger).

### 3.2 `workouts` — a pass (reusable prescription)

| column | notes |
|---|---|
| `name`, `description`, `slug` | UNIQUE `(org_id, slug)` |
| `est_duration_min` | int, optional |
| `tags` | text[] |
| `deleted_at` | soft |

`workout_exercises` (ordered rows, the "template rows"):

| column | notes |
|---|---|
| `workout_id`, `exercise_id` | FKs |
| `position` | int, UNIQUE `(workout_id, position)` |
| `superset_group` | text NULL (`^[A-Z0-9]{1,8}$`) — rows one after another with exactly the same letter are performed in rounds (the app shows them as A1/A2). A row's `rest_s` is the rest before the next exercise (0 = straight on), the last row's the rest after the round; any set may have its own `rest_s`. A group may carry a **format** in `workouts.blocks` (2026-12-23, `docs/superpowers/specs/2026-12-23-wod-formats-design.md`): `{ "A": { format: 'for_time' \| 'amrap' \| 'emom', time_cap_s? \| duration_s, windows? \| every_s, alternate?; rest_s?, effort_percent?, goal?, versions? } }` — one clock around the whole group; the rounds are the rows' sets |
| `prescription` | jsonb — **typed schema validated in `server/workout/prescription.ts`** (slice 4): `{ sets: [{reps|reps_range{min,max}|time_s|distance_m (exactly one), load: {kind:'kg'|'percent_rm'|'percent_top_set'|'rpe'|'rir'|'bodyweight'|'percent_max_hr'|'free', value?, rm_reps? (percent_rm), text? (free)}, rpe?, rir?, rest_s?}], rest_s?, tempo?, notes? }` — the §6 load kinds from day one . Since 2026-12-23 a set may also ask for `calories` or be open (`max: 'reps' \| 'calories' \| 'distance_m'`), and carry the second number of a pair (`women: { reps?, time_s?, distance_m?, calories?, kg? }` — both are shown, the person picks, the app never guesses); a row may be done `once` (`start` = buy-in, `end` = finisher) |
| `progression` | jsonb NULL — the session-indexed "Pass 1–8" table (§6); present since slice 4, unused until the progression slice |

Rows are written ONLY through the RPC `workout_replace_rows` (whole-list upsert: ids of surviving
rows are stable, so later `assignment_overrides(workout_exercise_id)` and session snapshots can
reference them; a soft-deleted exercise already in a workout stays and is flagged, never silently
removed). Rule: prescriptions are structured, never a free-text blob. Free text lives in `notes`.

### 3.3 `programs` + `program_days` — the schedule

`programs`: `name`, `description`, `slug` UNIQUE `(org_id, slug)`, **`schedule_mode text NOT NULL
CHECK (schedule_mode IN ('sequence','weekly'))`**, `length_weeks int NULL` (weekly only),
`is_template boolean` (reusable vs one-off), `deleted_at`.

`program_days` — one row per planned workout slot:

| column | notes |
|---|---|
| `program_id`, `workout_id` | FKs (workout NULL = a rest-day marker, which then needs a `label`; FK → workouts is NO ACTION DEFERRABLE, slice 4 rationale) |
| `sequence_index` | int — `sequence` mode: 1..N ordering (server-owned = array index + 1). UNIQUE `(program_id, sequence_index)` DEFERRABLE INITIALLY DEFERRED |
| `week_number`, `weekday` | int — `weekly` mode: week 1..length_weeks × **ISO weekday 1 = Monday … 7 = Sunday**. UNIQUE `(program_id, week_number, weekday, slot)` DEFERRABLE INITIALLY DEFERRED |
| `slot` | int default 1 — allows two workouts on one day; server-owned = the day's ordinal within its (week, weekday) cell in the coach's list order |
| `label` | text ≤ 80 — "Day 3 — Lower A"; shown instead of the workout name when set |
| `notes` | text ≤ 1000 — rendered inline on the athlete surface |
| `is_optional` | boolean — "Bonus pass" (§6), present since slice 5 |

Days are written ONLY through the RPC `program_replace_days` (whole-list upsert: ids of surviving
days are stable, so `program_assignments` cursors and `workout_sessions.program_day_id` can
reference them; a soft-deleted workout already planned stays on its day and is flagged, never
silently removed — duplicate skips it).

**Invariant (DB CHECK + protection triggers + server validation, slice 5):** in a `sequence`
program every day has `sequence_index` and NULL week/weekday; in a `weekly` program the reverse
(CHECK `program_days_one_shape`; trigger `program_days_mode_guard` binds the shape to the parent's
mode). A program never mixes modes. Changing `schedule_mode` on a program that has days is rejected
in `server/` (409 `mode_locked`) AND by the trigger `programs_mode_lock` — both also refuse while the
program has assignments (slice 6). A program with OPEN assignments cannot be soft-deleted (409
`program_in_use`). `length_weeks` is weekly-only (CHECK by mode) and can never shrink
below the highest planned week (400 `invalid_length_weeks`).

### 3.4 `program_assignments` — athlete ↔ program

| column | notes |
|---|---|
| `org_id`, `program_id`, `athlete_user_id` | FKs; `athlete_user_id` must be a CURRENT member of the org, any role — coaches train too (checked in TS, G3; the trigger `program_assignments_program_org_guard` refuses a program of another org) |
| `start_date` | date — anchors weekly mode: **program week 1 = the ISO week (Mon–Sun) containing `start_date`**, so `weekday` stays a real calendar weekday; defaults to the caller's local day, or the coming Monday when week 1 has a required workout on a weekday that has passed (2026-12-23). Changing it moves the planned items of a weekly plan by whole weeks |
| `paused_at` | timestamptz NULL (2026-12-23) — when the current pause began, kept by a trigger. Resuming a weekly program moves what is left by the whole weeks the pause lasted; what was late before stays as late |
| `status` | `active` ⇄ `paused` (pause/resume) → `completed` \| `cancelled` (terminal, final) — the machine lives in `server/assignment/status.ts`; `ended_at` is set exactly with a terminal status (CHECK). `completed` is now set by the plan engine (`plan_autocomplete`) the moment the last *required* item leaves `planned` |
| `plan_version` | int NOT NULL DEFAULT 1 — the athlete plan queue's optimistic-concurrency token (2026-08-24, replaces `cursor_sequence_index`). Bumped by every write to `assignment_plan_items` (trigger `assignment_plan_items_version_bump`, plus `plan_apply_items` on DELETE). The client sends the version it last saw with `reorder`; a mismatch is `409 plan_changed` |
| `notes` | text ≤ 1000 — the coach's note to the athlete, shown on Idag |
| `assigned_by` | uuid — the coach, or the athlete themselves (**self-assign**, 2026-08-18: any member may follow any non-deleted program in an org they belong to; `POST /api/assignments/:orgId/self`, G6 self-scope, same `createAssignment()` engine as coach assignment) |

Never deleted — a terminal status IS the history (rows go only with the org cascade).

**The athlete plan queue (spec `docs/superpowers/specs/2026-08-23-athlete-plan-queue-design.md`,
2026-08-24) replaced the single-integer cursor.** "The program is a suggestion, not a contract":
following a program copies its `program_days` into `assignment_plan_items` — the athlete's OWN
queue (D1). The coach's program stays the template; nothing the athlete does to their queue ever
writes back to it.

- **Copied at assign time.** `assignment_create_with_plan` creates the assignment and its initial
  queue in one transaction: one `assignment_plan_items` row per template day, `source = 'program'`,
  `position` = the day's order (sequence) or by `scheduled_date` (weekly, `dateOfCell(start_date,
  week, weekday)`).
- **"Next" is the first `planned`, non-optional item** — by `position` in sequence mode, by
  `scheduled_date ≤ today` (else the earliest future one) in weekly mode — computed purely by
  `server/assignment-plan/next.ts#computePlan(items, …)`, never by the client, never a stored
  cursor. Optional items (`is_optional`) never become `next` and never block completion. The
  athlete may start ANY planned item, not just `next` — starting completes THAT item; `next` stays
  put until it is itself skipped/started/done.
- **D4 — completion.** The program is done when the queue is empty: every *required* item is
  `done` or `skipped`. No automatic loop; "start again" is a fresh assignment with a fresh queue.
- **D5 — template sync.** When the coach edits `program_days`, every active/paused follower's
  queue is updated in the same transaction (`server/assignment-plan/sync.ts` → RPC
  `plan_apply_items`) for items still `planned`: a synced day updates `workout_id`/`label`/`notes`/
  `is_optional` (and, in weekly mode, `scheduled_date` only if the athlete has not moved it — see
  `scheduled_date_overridden`); a removed day deletes its `planned` item; a new day inserts a new
  `planned` item positioned after its template neighbour (sequence) or by date (weekly).
  Athlete-added items (`source = 'athlete'`) are never touched. Sync NEVER touches `done`/`skipped`
  rows — "gjort är gjort".
- **Terminal immutability.** A `done`/`skipped` item may never change `status`/`workout_id`/
  `skip_note`/`status_changed_at` again (`assignment_plan_items_terminal_guard`) — a finished item
  IS the athlete's history, not a pointer that can drift. Its numeric `position` is deliberately
  NOT frozen: `plan_apply_items` renumbers every row 1..N on each write, but the engine always
  preserves a finished item's RANK relative to the others (spec DV1) — the number may shift, the
  order never does. Skip is explicit and visible: it leaves the queue as `skipped`, distinct from
  `done`, with an optional `skip_note` (≤ 280, e.g. "Sjuk").
- **Spec-note (§2.4.2):** `program_replace_days` hard-deletes removed template days in practice
  (soft-remove was the original assumption); a finished item's `program_day_id` then goes to NULL
  via the FK's `ON DELETE SET NULL`. This is harmless — history reads through the item's own
  `label`/`workout`, never through `program_day_id`.

**Invariant — one program at a time (2026-12-23):** at most ONE `active` assignment per person in a
space (partial UNIQUE `(org_id, athlete_user_id) WHERE status = 'active'`). Following or resuming a
program pauses the active one in the same transaction, its place in the plan kept, and the answer
names it (`paused_assignments`). A program you only want to remember is a favourite
(`program_favorites`).

**Invariant:** at most one **open** (`active` or `paused`) assignment per `(athlete_user_id,
program_id)` — partial UNIQUE index — regardless of who created it (a paused assignment is still THE
assignment of that program; resuming must never collide). `/api/v1` keeps a DERIVED, deprecated
`schedule`/`cursor_sequence_index` pair (recomputed from the plan by `server/program-schedule/next.ts
#computeSchedule`, sequence = count of done required items, weekly = 0) so existing external
clients keep working; the app itself never reads either field — `Assignment.plan: Plan` is the
truth (§4.5 of the spec).

### 3.5 `workout_sessions` — the athlete's ledger entry (verifikatet)

Built in slice 7 (2026-08-19, spec `docs/superpowers/specs/2026-08-19-slice-7-sessions-design.md`).

| column | notes |
|---|---|
| `org_id`, `athlete_user_id` | tenant + owner of the row (self-scope boundary); sessions are always started by the athlete for themselves — a coach reads every session in the org, writes none |
| `assignment_id`, `program_day_id`, `workout_id`, `plan_item_id` | nullable FKs (`ON DELETE SET NULL`) — a session started from the queue sets `assignment_id` + `plan_item_id` (2026-08-24; `program_day_id` is kept too, a convenience/historical pointer); an ad hoc session sets none of the four. The snapshot is the record, the refs are conveniences |
| `prescription_snapshot` | jsonb NOT NULL — `{ workout, rows: [{position, workout_exercise_id, exercise_id, exercise{name,load_type,…}, superset_group, prescription}], day, program }` as they were at start, built by `server/session/snapshot.ts` from the SAME `readWorkout()` DTO the coach builder uses. Exercise description/media are NOT snapshotted (catalog truth, read live) . `blocks` is frozen with the rows (2026-12-23) |
| `block_results` | jsonb `{}` (2026-12-23) — the score of each block with a format, keyed by its letter: `{ time_s?, rounds?, reps?, windows?, capped?, level?, variant?, splits_s?, weights?, amounts?, note? }`. Written ONLY by `server/session/block-result.ts`, in the same transaction as the `set_logs` it stands for |
| `started_at`, `completed_at` | timestamptz; `completed_at` is set exactly with `status = 'completed'` (CHECK) |
| `status` | `in_progress` → `completed` (complete) \| `abandoned` (abandon, discard, restart). `completed` is final; an `abandoned` session can be restored to `in_progress` (2026-12-23). **At most ONE session in progress per athlete per org** (partial UNIQUE) — starting another answers 409 `session_in_progress` + the open session's id |
| `athlete_notes`, `rpe_session` | optional; set at completion (≤ 1000 / 1–10 in 0.5 steps) |
| `corrects_session_id` | set on a correction: this session replaces that one; completing the correction soft-deletes the source in the same transaction |
| `deleted_at` | soft — a delete, a discard, a restart ("Starta om passet": this session goes, a new one starts) or a correction that superseded it; reads filter it out, `restore` clears it (never for a superseded one) |

`set_logs` — one row per prescribed/performed set:

| column | notes |
|---|---|
| `session_id`, `exercise_id` | FKs — `exercise_id` NOT NULL always (→ exercises NO ACTION DEFERRABLE: a logged exercise is never hard-deleted) |
| `workout_exercise_id` | the template row id as it was when the session started (stable across saves; not a foreign key since `20261224000005`, so the row may be gone and the workout can always be changed) — the §6 session-indexed progression counts performances of it later |
| `position`, `set_number` | ordering; UNIQUE `(session_id, position, set_number)`; `position` = the snapshot row |
| `reps`, `weight_kg`, `time_s`, `distance_m`, `rpe`, `rir` | typed actuals (range CHECKs); which are used follows the prescription / `exercises.load_type` |
| `outcome` | text NOT NULL CHECK IN (`done`, `adjusted`, `skipped`) — **the athlete's verdict per exercise** (Erik 2026-08-17: "markera att den har gjort, justera om annat utförande, eller inte gjorde den"). All sets of a row share the outcome. `adjusted` = performed but not as prescribed — the actual values live in the typed columns, the plan in `prescribed`; `adjustment_note` (≤ 280) carries "what I did instead" / the skip reason |
| `prescribed` | jsonb NULL — the planned `SetTarget` (copied from the snapshot) so "planned vs done" survives program edits; NULL = an extra set beyond the plan |
| `logged_at` | timestamptz |

(`is_completed` from the original sketch is dropped — it equals `outcome <> 'skipped'`; `is_pr` is NOT
created yet — a Phase 2 cache column, additive.)

**The MVP verdict (2-day cut, see `ROADMAP.md`), as built:** the athlete marks the *exercise* done /
adjusted / skipped in one tap (`PUT /api/sessions/:orgId/:id/rows/:position`); the server writes the
row's logs as a WHOLE through the RPC `session_replace_row_logs` (atomic, idempotent): `done` → one
`set_log` per prescribed set with the prescribed values copied into the actual columns (`reps` ←
`reps` or `reps_range.min`; `weight_kg` only for a `kg` load; `rpe`/`rir` from the set or an rpe/rir
load; % loads have no kg until §6 reference values exist); `adjusted` → the athlete's sets as given
(prefilled from the prescription in the UI) with `prescribed = plan[i]`; `skipped` → one row per
prescribed set with NULL actuals. Set-by-set logging with a rest timer is the same table, later.

**Complete** (`POST …/complete`) is ONE transaction (RPC `session_complete`, semantics changed
2026-08-24 — no cursor any more): the session becomes `completed`; IF it was started from a plan
item (`plan_item_id` set) AND is not a correction, that item finishes `done` in the SAME
transaction (`server/assignment-plan/finish.ts#completePlanItem`'s RPC `plan_item_finish`) —
starting a non-`next` item is allowed by design, and completing it never touches any other item.
The RPC is deliberately TOLERANT: if the item was skipped or resynced away in the meantime, the
finish is silently skipped, never rolled back — a logged workout must never be lost. This fires
even if the coach paused the assignment mid-session (deliberate — the athlete already did the
work; there is no `status = 'active'` gate here, unlike the old cursor rule). IF the session
corrects an older one, that one is soft-deleted AND the plan item's `session_id` is re-pointed from
the superseded session to the correction in the same transaction (the athlete's queue must never
keep linking to a soft-deleted session — "corrections do not touch the plan" is about
status/completion, not about leaving a dangling link). Weekly / sequence / ad hoc / a redone
session all go through the identical rule. Unanswered rows stay unlogged.

**Invariants (trigger-protected):**
- A `completed` session's `set_logs` are immutable: no INSERT/UPDATE/DELETE after `completed_at` is
  set (`set_logs_session_guard`); a completed session row may change only `deleted_at`
  (`workout_sessions_completed_guard`). Corrections create a new session row with
  `corrects_session_id` (the source's logs copied as the starting point) and soft-delete the old one
  when the correction is completed (BFL 5:5 spirit — the athlete's history is a record).
- Hard DELETE on `workout_sessions` / `set_logs` is refused when issued directly
  (`session_no_hard_delete`: `pg_trigger_depth() = 1`); FK cascades from the org / user / session
  (depth ≥ 2) pass, so the org cascade and a GDPR user delete still work.
- No `set_log` can be inserted into an `abandoned` session.
- Editing a workout/program NEVER touches existing sessions (the snapshot guarantees it).

### 3.6 Supporting tables

- `user_profiles` (display name, avatar, locale, units `kg`/`lb`, body weight history in
  `athlete_metrics` later)
- `user_events` (audit: login/logout, membership incl. `membership_joined`, GDPR)
- `invitations` (slice 2b — deferred; see §2)
- `api_keys` (Phase 1, slice 8 — see `docs/EXTERNAL-API.md`)
- `workout_favorites` — `(org_id, athlete_user_id, workout_id)` UNIQUE, `created_at`; hard delete (a
  toggle, not a record). A member's own list of favourite workouts (Erik 2026-08-17; built slice 7b
  2026-08-19): `/train/favorites` shows the favourites first, then the org's other live workouts
  (the athlete's catalog — star from there, from the active session header or from the record
  page), and any of them starts as an ad hoc session (`workout_sessions` with `assignment_id IS
  NULL`, no cursor). Athlete-owned rows → self-only by construction (keyed on the workout id, never
  a favourite id — idempotent `PUT`/`DELETE /api/favorites/:orgId/:workoutId`); RLS lets a coach
  read the org's rows, but no coach route exists yet. A soft-deleted workout keeps its rows and
  leaves the list.
- `program_favorites` — PK `(user_id, program_id)`, `created_at` (2026-12-23); hard delete. A star on
  a program of your own or on a public one, without following it. One that is no longer public, or
  was deleted, leaves the list.

---

## 4. Stored vs calculated

- **Stored:** exercises, workouts, programs, days, assignments, sessions, set logs, snapshots.
- **Calculated (server, never stored as truth):** next workout for an athlete; program progress %;
  estimated 1RM (Epley/Brzycki) per exercise; weekly volume; PRs (a `is_pr` flag on `set_logs`
  is a *cache* set by the server at log time and re-derivable); adherence.
- If a stored number can be recomputed from logs, it is a cache and must be marked as such in
  `ARCHITECTURE_PRD.md`.

---

## 5. Phase 2 — the chart of exercises (designed now, built later)

The BAS chart of accounts idea applied to exercises: a **coded, hierarchical taxonomy** where every
exercise has a code and codes roll up, so `set_logs` can be aggregated into report pages the same
way `voucher_rows` roll into balans/resultat.

Sketch (numbers illustrative — the real chart is authored with Jimmy):

```
1xxx  Lower body — squat pattern        11xx back squat family, 12xx front squat, 13xx unilateral…
2xxx  Lower body — hinge pattern        21xx deadlift family, 22xx RDL/hip hinge, 23xx Olympic pulls…
3xxx  Upper push (horizontal/vertical)
4xxx  Upper pull (horizontal/vertical)
5xxx  Core / anti-movement
6xxx  Locomotion / conditioning
7xxx  Carries / grip
8xxx  Mobility / prehab
9xxx  Sport-specific / other
```

Design decisions already taken so Phase 1 stays additive:

- `exercises.code text NULL` exists from day one; Phase 2 adds `exercise_chart(code PK, parent_code,
  name, level)` as global reference data (G9-gated writes) and a NOT NULL constraint on org
  exercises via a backfill migration.
- Every `set_log` carries `exercise_id`, so mapping is a JOIN, never a rewrite.
- `movement_pattern` on `exercises` is the Phase 1 stand-in for the top level of the chart; the
  Phase 2 migration derives initial codes from it.
- Reports (`server/reports/`) will read `set_logs` × `exercise_chart` exactly like
  `voucher_rows` × `accounts`: IB-style "starting level" is a computed baseline (first logged
  block), movements are logs, "UB" is current estimated max/volume. Nothing is stored.
- Org-custom exercises map onto the global chart via `code` the way keyholder maps custom accounts
  onto BAS — a coach can add "Jimmy's split squat variant" under `13xx`.

Not decided (leave open until Phase 1 is live): global vs org-owned chart editing rights, whether
codes are numeric or dotted (`1.1.3`), and unit handling for mixed load types in roll-ups.

---

## 6. Evidence from the real programs — what the schema must absorb before slices 3–5

Jimmy and Erik's ski-program workbook (transcribed in
[`Bussines-finsksisu/referens/skidprogram/README.md`](../Bussines-finsksisu/referens/skidprogram/README.md),
esp. its §5) is the ground truth for *how advanced* prescriptions get. §3 above is the Phase 1
skeleton; these deltas are **required** and must be designed into slices 3–5, not bolted on:

| Delta | Where it lands |
|---|---|
| **Blocks** — reusable named ordered groups of exercises ("Uppvärmning A/B/C", "Disco Core", "Slackline pass") referenced by many workouts | New table `blocks` + `block_exercises`; a `workout_exercises` row may originate from a block (copy-on-insert with `source_block_id`, so later block edits don't silently rewrite workouts — same integrity stance as the session snapshot). Erik+Jimmy's own sketch calls this layer "Magic Sauce" (Blad8). |
| **Session-indexed progression** — "Pass 1: 6x2, Pass 2: 6x4 … Pass 8: test 3RM"; A/B variant per nth performance | `workout_exercises.progression jsonb` — an ordered list keyed by nth performance of *that workout by that athlete*; the server resolves `n = completed_sessions_of_workout + 1`. Orthogonal to `programs.schedule_mode` (which orders workouts); both coexist. |
| **Load kinds** beyond kg | `load.kind ∈ {'kg','percent_rm','percent_top_set','rpe','rir','bodyweight','percent_max_hr','free'}` with `rm_reps` (1RM/3RM) for `percent_rm`; athlete reference values table `athlete_reference_values (athlete_user_id, exercise_id, kind, reps, value, measured_at)` so % resolves to a number on the phone. |
| **RIR/RPE per set and per round** ("RIR för varje varv 2,2,1"; "1x6 @ RPE 8") and **rep ranges** (6-8) | Per-set target object: `{reps|reps_range|time_s|distance_m, rpe?, rir?, load}`; rounds/circuits with per-round overrides. |
| **Top set + back-off relative to the top set** | `percent_top_set` load kind — resolved from the set just logged in the same session. |
| **Nested interval sets** ("3 sets of (2 x 25 s @ 90 %) w/ 90 s between reps, 5 min between sets") | Time-based sets with `work_s`, `rest_s`, `intensity` and an optional nesting level. |
| **Athlete's choice of modality** ("valfritt sätt — cykling/löpning/rodd/…") | Category exercises with `load_type='time'` and a `modality_choice` list; the log records the chosen modality. |
| **Test sessions that write reference values** ("Pass 8: utför ett test på 3RM") | A set flagged `is_test` → on completion the server upserts `athlete_reference_values`. |
| **Per-athlete override inside an assignment** ("Det Hilma ska köra FRONT SQUATS") | `assignment_overrides (assignment_id, workout_exercise_id, exercise_id)` — no forking of the program. |
| **Weekly wave tables** (12-week top-set/back-off; two 6-week conditioning phases) | Weekly mode gets `program_phases` (name, week range, notes) and a per-week parameter table on a `program_day` — the workout is constant, the parameters vary by week. |
| **Optional workouts** ("Bonus pass", core pass, "TRX innan eller efter") | `program_days.is_optional` + `placement_hint`. |
| **Notes at every level** | `notes` on program, day, workout, row and set — rendered inline on the athlete surface. |

Rule of thumb from the workbook: **design the schema for the freerider program, ship the generic
program first.** The taxonomy in Blad3 (Styrka / Kroppskontroll / Kondition / Aktiv vila) is the
seed of the Phase 2 chart's top level alongside `movement_pattern`.
