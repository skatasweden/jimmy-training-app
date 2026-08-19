# ARCHITECTURE PRD — the living map of the system

> **This file is the map.** Every domain folder, every database table, every frontend page, and how
> pages → hooks → endpoints → tables connect. Open it before adding a table, endpoint, page or
> hook. **Update it in the same PR** whenever domain structure changes. Status columns:
> ⬜ planned · 🟨 building · ✅ on main · 🚀 prod. Slice 0 (bootstrap: one Worker, one route
> list, workerd locally, CI + ruleset) is ✅ on `main` since 2026-08-17; every domain/table/page row
> is ⬜ until its Phase 1 slice lands (`docs/ROADMAP.md`).

Companion docs: `CLAUDE.md` (rules) · `docs/DOMAIN-MODEL.md` (entities + invariants) ·
`docs/ARCHITECTURE.md` (where logic lives) · `docs/DIRECTORY_STRUCTURE.md` (tree).

---

## 1. Components

| Component | Local | Production (target) | Notes |
|---|---|---|---|
| Postgres + Auth + Storage + Realtime | Supabase local, ports 54621–54629 | Supabase project `vttihgjpwlotrjwrxrfo` (EU, Frankfurt `eu-central-1`); staging = Supabase preview branch | Migrations in `supabase/migrations/` — same in every env |
| API **and** frontend | **one process**: `npx vite --port 5190` = SPA (HMR) + Worker in **workerd** (`@cloudflare/vite-plugin`), same origin | **one Cloudflare Worker** `finsksisu-app` (`worker/src/index.ts` + Workers Static Assets for the SPA) at `finsksisu.app`; `[env.staging]` on `workers.dev` | ONE entry (`worker/src/index.ts`), ONE route list (`server/mountRoutes.ts`), ONE config (`wrangler.toml`). No Node server, no Pages, no CORS. See `docs/RUNTIME-PARITY.md` |
| Email | Mailpit :54624 (auth) + Resend (app mail) | Resend | Password reset; invitations (slice 2b, deferred) |
| Scheduled / background work | none in Phase 1 (cron would be `scheduled()` triggered via `/__scheduled`; queues emulated by Miniflare) | `[triggers] crons` / Cloudflare Queues in `wrangler.toml` | Never a `setInterval` twin |
| Config | `.dev.vars` (server-side, gitignored) + `app/.env` (`VITE_*`) | `wrangler secret put` (+ `--env staging`) | `worker-configuration.d.ts` generated from `wrangler.toml` |

---

## 2. Server domains (`server/<domain>/`)

| Folder | Responsibility | Routes mounted at | Status |
|---|---|---|---|
| `middleware/` | `auth.ts` (JWT via GoTrue, local-only service bypass), `org-access.ts` (`requireMembership`/`requireRole`/`requireSelfOrCoach`/`checkMembership`/`assertBelongsToOrg`/**`requireBoundObject`** (G3 as middleware, slice 3)/`OBJECT_REGISTRY`{organization,membership,exercise,workout,program,assignment}/`pickAllowed`/`isSelfCredentialChange`), `platform-admin.ts` (fail-closed stub); **`requireBoundOwnedObject`** (G3+G6 in ONE middleware for athlete-owned kinds — registry `ownerColumn`, slice 6), registry `assignment` | — | 🚀 slice 1 (+ slice 3/4/5/6 additions ✅) |
| `lib/` | `slug.ts` — the ONE slugify (+ `slugSuffix`) shared by organizations, exercises, workouts and programs | — | ✅ (moved from `organization/slug.ts` in slice 3) |
| `organization/` | `create.ts` (slug + RPC `create_organization_with_owner` + `org_created`), `update.ts` (`WRITABLE_FIELDS=['name']` — G5 reference), `members.ts` (list owner/coach · role change owner · remove/leave · last-owner guard in TS · `revoke_user_sessions` on removal), `routes.ts` | `/api/organizations` | 🚀 slice 1 |
| `organization/` (slice 2) | `membership.ts` (`addMembership()` — the ONE membership engine: join now, invitation accept later), `join.ts` (`join_mode` check fail-closed, idempotent, `membership_joined` event), `GET /organizations/open`, `POST /organizations/:orgId/join`; `update.ts` `WRITABLE_FIELDS += 'join_mode'` (owner) | `/api/organizations` | 🚀 slice 2 (deployed 2026-08-18, tag `6e7ebf1`) |
| `invitations/` | create/list/revoke invitations, public by-token, accept (→ `addMembership()`), create-account | `/api/invitations`, `/public/invitations` | ⏸ slice 2b deferred |
| `user/` | `events.ts` (`logUserEvent`) + `routes.ts` (profile GET/PATCH, login/logout/password-changed events, events, gdpr-export) — delete account ⬜ (later slice) | `/api/user` | 🚀 slice 1 |
| `exercise/` | `validate.ts` (closed lists + the ONE normaliser, `WRITABLE_FIELDS`), `create.ts` (slug via `server/lib/slug.ts`), `read.ts` (list + filters, org-filtered read), `update.ts` (PATCH allow-list, soft delete), `media.ts` (G8 reference: magic-byte sniff, caps 8/50 MB, private bucket `exercise-media`, atomic merge via RPC `exercise_set_media`, signed URLs 1 h), `routes.ts` (`GET/POST /:orgId`, `GET/PATCH/DELETE /:orgId/:exerciseId`, `PUT/DELETE …/media/:kind`, `GET …/media-urls`); athletes read, owner/coach mutate; `requireBoundObject('exercise')` on every id route | `/api/exercises` | 🚀 slice 3 (deployed 2026-08-19, tag `0bbe386`) |
| `workout/` | `prescription.ts` (THE typed prescription schema + `normalizePrescription()`: sets 1–50 with exactly one target `reps`/`reps_range`/`time_s`/`distance_m`, `load {kind ∈ 8 kinds, value?, rm_reps?, text?}`, `rpe`/`rir`/`rest_s` per set; `rest_s`/`tempo`/`notes` per row), `validate.ts` (`WRITABLE_FIELDS`, `ROW_WRITABLE_FIELDS`, `normalizeRows()` — position = index, ≤60 rows), `shared.ts` (DTOs, `ROW_SELECT` with embedded exercise summary), `create.ts` (slug + optional rows via the row engine), `read.ts` (list with `exercise_count`, one with ordered rows), `update.ts` (PATCH allow-list, soft delete), `rows.ts` (THE row engine: binds every `exercise_id` to a live org exercise + every row id to this workout, then RPC `workout_replace_rows` — atomic whole-list upsert, ids stable), `duplicate.ts` (→ `createWorkout`, "(kopia)", live rows only), `routes.ts` (`GET/POST /:orgId`, `GET/PATCH/DELETE /:orgId/:workoutId`, `PUT …/rows`, `POST …/duplicate`); athletes read, owner/coach mutate; `requireBoundObject('workout')` on every id route | `/api/workouts` | 🚀 slice 4 (deployed 2026-08-19, tag `0bbe386`) |
| `program/` | `validate.ts` (`SCHEDULE_MODES`, `WRITABLE_FIELDS` = name/description/schedule_mode/length_weeks/is_template, `DAY_WRITABLE_FIELDS`, `normalizeProgramInput()` (weekly → 4 weeks default; sequence refuses a length), `normalizeProgramPatch()`, `normalizeDays(mode, lengthWeeks, body)` — sequence: `sequence_index` = index+1, week/weekday refused; weekly: `week_number` ≤ length, `weekday` 1–7 ISO, `slot` = ordinal within the cell; a day is a workout OR a rest marker with a label; ≤400 days), `shared.ts` (DTOs, `DAY_SELECT` with embedded workout summary + `exercise_count`, `sortDays`), `create.ts` (slug + optional days via the day engine), `read.ts` (list with `day_count` + `q`/`mode` filters, one with ordered days), `update.ts` (PATCH allow-list; mode change only with zero days → else 409 `mode_locked`; `length_weeks` never below the highest planned week; soft delete), `days.ts` (THE day engine: reads mode from the DB, binds every `workout_id` to a live org workout + every day id to this program, then RPC `program_replace_days` — atomic whole-list upsert, ids stable), `duplicate.ts` (→ `createProgram`, "(kopia)", live days + rest markers), `routes.ts` (`GET/POST /:orgId`, `GET/PATCH/DELETE /:orgId/:programId`, `PUT …/days`, `POST …/duplicate`); athletes read, owner/coach mutate; `requireBoundObject('program')` on every id route | `/api/programs` | ✅ slice 5 (2026-08-19) |
| `program-schedule/` | `next.ts` — THE next-workout engine, pure: `computeSchedule(program, {start_date, cursor}, date)` → `{mode, phase upcoming/active/ended, next, next_date, today[], progress, week, weekday, cursor}`; sequence = cursor (last completed index) → next = smallest index > cursor; weekly = week 1 anchored on the Monday of the ISO week containing `start_date`, today's cell by ISO weekday, next = today's first day else the next planned cell; date helpers (`isValidIsoDate`, `isoWeekday`, `mondayOf`, `cellOfDate`, `dateOfCell`, `todayIso`) on `YYYY-MM-DD` strings via `Date.UTC` | (called by assignment/read.ts + advance.ts) | ✅ slice 6 (2026-08-19) |
| `assignment/` | `validate.ts` (`ASSIGNMENT_STATUSES`, `OPEN_STATUSES` = active+paused, `WRITABLE_FIELDS` = start_date/notes, `CREATE_FIELDS`/`SELF_CREATE_FIELDS`, `TRANSITION_TABLE` pause/resume/complete/cancel, `normalizeCreate/normalizePatch/parseDateParam/parseStatusFilter`), `shared.ts` (`AssignmentDto` = row + `program` summary + `athlete` name + computed `schedule` (+ `days` on the single read)), `read.ts` (coach list with athlete/program/status filters — an athlete gets ONLY own rows; `mine` = own open; one with days; ONE batched `readProgramsWithDays` + one profile read per request), `create.ts` (THE engine for coach assign AND self-assign: program live in org, athlete a current member, partial-UNIQUE → 409 `already_assigned`), `status.ts` (the status machine, guarded UPDATE, `ended_at` with terminal states), `advance.ts` (THE cursor engine: sequence only, active only, `program_day_id` must be the current next → 409 `cursor_moved`, optimistic UPDATE, auto-`completed` on the last day — slice 7's session-complete calls it), `update.ts` (PATCH start_date/notes, coach only), `routes.ts` (`GET/POST /:orgId`, `GET /:orgId/mine`, `POST /:orgId/self`, `GET/PATCH /:orgId/:assignmentId`, `POST …/pause|resume|complete|cancel`, `POST …/advance`; `requireBoundOwnedObject('assignment')` on every id route; `?date=` = the caller's local day) | `/api/assignments` | ✅ slice 6 (2026-08-19) |
| `session/` | `validate.ts` (`SESSION_STATUSES`, `OUTCOMES`, `START_FIELDS`/`VERDICT_FIELDS`/`COMPLETE_FIELDS`, `normalizeStart/normalizeVerdict/normalizeComplete`, `parseStatusFilter/parseLimit/parsePosition`, `SESSION_LIMITS`), `snapshot.ts` (`buildSnapshot(workout, day, program)` from the SAME `readWorkout()` DTO — workout + rows with template ids + day + program; `readSnapshot`), `derive.ts` (pure D6 copy rules: `logsForVerdict` — done copies prescribed (range→min, kg only for kind kg, rpe/rir from set or load), adjusted = the athlete's sets with `prescribed` = plan[i] / null for extras, skipped = nulls), `shared.ts` (`SessionDto`/`SessionSummaryDto`/`SetLogDto`, `summarize(logs)` = per-position verdict counts, never stored), `read.ts` (coach list with athlete/assignment/status/limit filters — an athlete gets ONLY own rows; `mine`; one with snapshot + logs; `findOpenSessionId`), `start.ts` (THE engine for both shapes: own active assignment + planned workout day, or ad hoc live workout; athlete = caller; one-in-progress partial UNIQUE → 409 `session_in_progress` + id), `log.ts` (the verdict engine → RPC `session_replace_row_logs`, whole-row replace, idempotent), `complete.ts` (RPC `session_complete`: session → completed + optional cursor move planned by `planCursorAdvance` when the day IS the current next of an active sequence assignment + optional supersede of a corrected session — ONE transaction), `status.ts` (abandon, logs kept), `correct.ts` (new in-progress session with copied logs + `corrects_session_id`), `routes.ts` (`GET/POST /:orgId`, `GET /:orgId/mine`, `GET /:orgId/:sessionId`, `PUT …/rows/:position`, `POST …/complete|abandon|correct`; `requireBoundOwnedObject('session')` on every id route; writes self-only → coach 403) | `/api/sessions` | ✅ slice 7 (2026-08-19) |
| `athlete/` | athlete-facing read models: today, upcoming, history summary | `/api/athlete` | ⬜ (not needed so far — `assignments/mine` + `sessions/mine` carry Today and history) |
| `favorites/` | athlete's favourite workouts: toggle, list mine (self-scope), start-ad-hoc delegates to `session/` | `/api/favorites` | ⬜ |
| `api-v1/` | external facade over the engines, `openapi.ts` + `V1_ROUTES`, `scopes.ts`, idempotency, error envelope | `/api/v1` | ⬜ |
| `api-keys/` | mint/list/revoke `tr_live_` keys, prompt kit | `/api/api-keys` | ⬜ |
| `reports/` | Phase 2 | `/api/reports` | ⬜ |

Mount order note: every mount lives in `server/mountRoutes.ts` — the ONE list, called by the ONE
entry `worker/src/index.ts` (✅ slice 0: `mountRoutes(app, { supabase, config })`, `onError` → uniform
500, `notFound` → 404, `GET /api/health` before the wall, `authMiddleware` on `/api/*`). `/public/*` and `/api/health` are mounted before the `/api/*` auth
middleware; `/api/v1` is mounted explicitly. There is no second entry file and no route-sync
check (`docs/RUNTIME-PARITY.md`).

---

## 3. Database tables

| Table | Tenant col | Soft-delete | Protection | Used by | Status |
|---|---|---|---|---|---|
| `organizations` | (self) | `deleted_at` | events from TS (`org_created`/`org_updated` in `create.ts`/`update.ts`); `join_mode` CHECK (`invite`\|`open`, migration 0004) | organization/* | 🚀 (`join_mode` live 2026-08-18, tag `6e7ebf1`) |
| `organization_memberships` | `org_id` | hard (membership removal revokes sessions) | UNIQUE (org,user), role CHECK, last-owner guard in TS, RLS: SELECT own row only (D6) | all | 🚀 |
| `user_profiles` | — (user) | — | trigger → `user_events` (`profile_updated` diff) | user/* | 🚀 |
| `user_events` | — | — | append-only (BEFORE UPDATE/DELETE trigger) | user/* | 🚀 |
| `invitations` | `org_id` | — | token UNIQUE, expiry | invitations/* | ⏸ slice 2b deferred |
| `exercises` | `org_id` (NULLABLE, `CHECK (is_global = (org_id IS NULL))` — NULL = global, Phase 2/G9; Phase 1 always org-owned) | `deleted_at` | closed-list CHECKs (`movement_pattern`, `load_type`, `equipment <@ list`), `video_url` https CHECK, `media` jsonb object CHECK, UNIQUE `(org_id, slug)`, `updated_at` trigger, RLS member SELECT, `active_exercises` view; RPC `exercise_set_media` (atomic media-key merge, service_role only); hard-delete guard arrives with `set_logs` (slice 7 FK) | exercise/*, workout/*, session/* | 🚀 slice 3 (migration `20260818000005`, live 2026-08-19) |
| Storage bucket `exercise-media` | path `orgs/<orgId>/exercises/<exerciseId>/<kind>-<uuid>.<ext>` | objects removed on replace/remove; kept on soft delete | private, 50 MiB, six whitelisted mime types (migration `20260818000006`); NO client policies — Worker-only I/O, clients get 1 h signed URLs | exercise/media.ts | 🚀 slice 3 (live 2026-08-19) |
| `workouts` | `org_id` | `deleted_at` | name/description/`est_duration_min` (1–600) CHECKs, UNIQUE `(org_id, slug)`, `updated_at` trigger, partial live-name index, RLS member SELECT, `active_workouts` view | workout/*, program/* | 🚀 slice 4 (migration `20260818000007`, live 2026-08-19) |
| `workout_exercises` | via workout (`ON DELETE CASCADE`) | hard (template rows; ids STABLE across saves) | UNIQUE `(workout_id, position)` DEFERRABLE INITIALLY DEFERRED, `position >= 0`, `superset_group ~ ^[A-Z0-9]{1,8}$`, `prescription` jsonb object CHECK (schema enforced in TS), `progression` jsonb NULL (present, unused — DOMAIN-MODEL §6), FK → `exercises` NO ACTION DEFERRABLE (never hard-delete a referenced exercise; org cascade still works), FK-side index, RLS via workout membership; written ONLY through RPC `workout_replace_rows` (service_role) | workout/*, session/* | 🚀 slice 4 (live 2026-08-19) |
| `programs` | `org_id` | `deleted_at` | name/description CHECKs, `schedule_mode IN ('sequence','weekly')`, `length_weeks` CHECK by mode (weekly 1–52 / sequence NULL), `is_template`, UNIQUE `(org_id, slug)`, `updated_at` trigger, partial live-name index, protection trigger `programs_mode_lock` (mode cannot change while days exist), RLS member SELECT, `active_programs` view | program/*, assignment/*, program-schedule/* | ✅ slice 5 (migration `20260818000008`) |
| `program_days` | via program (`ON DELETE CASCADE`) | hard (ids STABLE across saves) | one-shape CHECK (`sequence_index` XOR `week_number`+`weekday`), `weekday` 1–7 (ISO, 1 = Monday), `slot ≥ 1`, `label ≤ 80`, `notes ≤ 1000`, `is_optional`, UNIQUE `(program_id, sequence_index)` + UNIQUE `(program_id, week_number, weekday, slot)` both DEFERRABLE INITIALLY DEFERRED, FK → `workouts` NO ACTION DEFERRABLE (NULL = rest marker), FK-side index, protection trigger `program_days_mode_guard` (row shape must match the program's mode), RLS via program membership; written ONLY through RPC `program_replace_days` (service_role) | program/*, program-schedule/*, session/* | ✅ slice 5 |
| `program_assignments` | `org_id` | — (never deleted: terminal `status` completed/cancelled is the history) | `status IN (active,paused,completed,cancelled)`, `start_date date`, `cursor_sequence_index ≥ 0` (sequence mode, written ONLY by `advanceAssignmentCursor()`), `notes ≤ 1000`, `ended_at` ⇔ terminal (CHECK), FK program CASCADE / athlete CASCADE / assigned_by SET NULL, **partial UNIQUE `(athlete_user_id, program_id) WHERE status IN ('active','paused')`** (one OPEN assignment), indexes `(org_id, athlete_user_id)` + `(program_id)`, protection trigger `program_assignments_program_org_guard` (program.org_id = row org_id), `programs_mode_lock` replaced (also locked while assignments exist), RLS SELECT own row OR `is_org_coach(org_id)` (new SECURITY DEFINER helper), grants | assignment/*, program-schedule/*, program/update.ts (mode lock + `program_in_use` delete guard), session/* (slice 7) | ✅ slice 6 (migration `20260819000009`) |
| `workout_sessions` | `org_id` + `athlete_user_id` | `deleted_at` (only the correction flow sets it — the superseded session) | `status IN (in_progress,completed,abandoned)`, `completed_at` ⇔ completed (CHECK), `prescription_snapshot` jsonb object NOT NULL, `rpe_session` 1–10, `athlete_notes` ≤ 1000, `corrects_session_id` self-FK SET NULL, refs assignment/day/workout SET NULL, athlete/org CASCADE, **partial UNIQUE `(org_id, athlete_user_id) WHERE status = 'in_progress' AND deleted_at IS NULL`** (one pass at a time), protection triggers `workout_sessions_completed_guard` (completed rows: only `deleted_at` may change) + `session_no_hard_delete` (direct DELETE refused via `pg_trigger_depth() = 1`; cascades pass), RPCs `session_replace_row_logs` + `session_complete` (service_role, orchestration only), RLS SELECT own OR `is_org_coach`, `active_sessions` view | session/* | ✅ slice 7 (migration `20260819000010`) |
| `set_logs` | via session (`session_id` NOT NULL CASCADE) | — | `exercise_id` NOT NULL → exercises NO ACTION DEFERRABLE (a logged exercise is never hard-deleted), `workout_exercise_id` SET NULL, `outcome` CHECK done/adjusted/skipped, typed actuals with range CHECKs (reps ≤ 999, kg ≤ 1000, time ≤ 36000, distance ≤ 1e6, rpe 1–10, rir ≤ 10), `adjustment_note` ≤ 280, `prescribed` jsonb NULL (= extra set), UNIQUE `(session_id, position, set_number)`, protection triggers `set_logs_session_guard` (no INSERT/UPDATE/DELETE once the session is completed; no INSERT into abandoned) + `session_no_hard_delete`, RLS SELECT via parent predicate; written ONLY through `session_replace_row_logs` | session/* | ✅ slice 7 |
| `workout_favorites` | `org_id` + `athlete_user_id` | hard (toggle) | UNIQUE (org, workout, athlete); self-scope | favorites/*, athlete/* | ⬜ |
| `api_keys` | `org_id` + `created_by` | `revoked_at` | hash-only storage, scopes CHECK | api-keys/*, middleware/auth | ⬜ |
| `api_key_audit` | `org_id` | — | append-only | api-v1/* | ⬜ |
| `exercise_chart` (Phase 2) | global | — | seed-protected like keyholder's global templates | reports/* | ⬜ |

Views: `active_exercises`, `active_workouts`, `active_programs`, `active_sessions` (filter
`deleted_at IS NULL`).

RPCs: `insert_user_event`, `revoke_user_sessions`, `create_organization_with_owner`,
`exercise_set_media` (service_role only), `workout_replace_rows` (service_role only, atomic
whole-list row upsert), `program_replace_days` (service_role only, atomic whole-list day upsert),
`is_org_member`, `is_org_coach` (authenticated), `session_replace_row_logs` + `session_complete` (service_role only, atomic orchestration — slice 7). Trigger functions (never called directly): `program_days_mode_guard`,
`programs_mode_lock`, `program_assignments_program_org_guard`, `workout_sessions_completed_guard`, `set_logs_session_guard`, `session_no_hard_delete`. Views: `active_organizations`, `active_exercises`, `active_workouts`,
`active_programs`, `active_sessions`.

---

## 4. Frontend pages

Two surfaces under `/o/:orgId/*`. Coach dashboard is desktop-first (dense, builder UIs); athlete
surface is mobile-first (few words, big targets). Both must be usable on both.

### 4.1 Public / user-scoped

| Route | Page | Hooks → endpoints | Status |
|---|---|---|---|
| `/login`, `/signup`, `/forgot-password`, `/reset-password` | auth pages | Supabase auth | 🚀 (`features/auth/*`, `AuthShell`) |
| `/accept-invite?token=` | public accept | `GET /public/invitations/by-token/:t`, `POST /api/invitations/accept` | ⏸ slice 2b deferred |
| `/konto` | profile, password, GDPR export | `useProfile/useUpdateProfile/useUserEvents/downloadGdprExport` → `/api/user/*`; password via `lib/password-change.ts` | 🚀 |
| `/konto` — delete account | ⬜ later slice | — | ⬜ |
| `/` (signed out) | **public start page** — marketing landing (`features/start/StartPage.tsx` + `start.css`, a 1:1 port of the TUR reference design; own scoped stylesheet, not the app design system). Sections: hero → intro → three steps → photo band → coach/app cards (on mobile ≤ 820px the photo band sits directly under the intro, before the three steps) → Instagram grid (curated tiles in `instagram-posts.ts`, click → official embed in a `<dialog>` player; embed.js loads on first click only, JT-F001) | none (static; all CTAs → `/login`) | ✅ |
| `/` (signed in) | org picker / redirect to last org **only via explicit choice**; below your own orgs: **open orgs you are not in, each with "Följ"** → `join` → `/o/:orgId/train` (slice 2) | `OrgPickerPage`, `useOrganizations` → `GET /api/organizations`, no auto-jump; `useOpenOrganizations` → `GET /api/organizations/open`, `useJoinOrganization` → `POST /api/organizations/:orgId/join` (slice 2) | 🚀 (Följ live 2026-08-18, tag `6e7ebf1`) |

### 4.2 Coach dashboard `/o/:orgId/coach/*` (roles owner/coach)

| Route | Page | Hooks → endpoints | Status |
|---|---|---|---|
| `/coach` | overview: athletes, active programs, recent sessions | `/api/athlete/overview` | 🟨 slice 1 shell (`CoachHomePage` greeting + "coming next"); nav has Hem · Övningar · Pass · Program · Medlemmar · Inställningar |
| `/coach/exercises` | library list: search + chip filters (movement / load / equipment), hairline rows with media marks, "Ny övning" | `useExercises(orgId, filters)` → `GET /api/exercises/:orgId?q&movement_pattern&load_type&equipment` | 🚀 slice 3 |
| `/coach/exercises/new`, `/coach/exercises/:exerciseId` | ONE editor (`ExerciseEditorPage` → `ExerciseForm` + two `MediaSlot`s): create → lands on the edit URL; edit → PATCH; image (client-compressed) / video upload, remove, soft delete with inline confirm | `useExercise`, `useCreateExercise`, `useUpdateExercise`, `useDeleteExercise`, `useUploadExerciseMedia` (`PUT …/media/:kind`, raw body), `useRemoveExerciseMedia`, `useExerciseMediaUrls` (`GET …/media-urls`, signed 1 h) | 🚀 slice 3 |
| `/coach/workouts` | workout list: search, hairline rows (name · N övningar · min · tags), "Nytt pass" | `useWorkouts(orgId, {q})` → `GET /api/workouts/:orgId?q&tag` | 🚀 slice 4 |
| `/coach/workouts/new`, `/coach/workouts/:workoutId` | `WorkoutEditorPage`: create = name → POST → lands on the builder; builder = `WorkoutMetaFields` + `WorkoutRowsBuilder` (rows: drag handle / ↑↓, superset letters → A1/A2 badges, one-line summary, inline `PrescriptionEditor`; `ExercisePicker` inline over the library) with ONE "Spara" (PATCH meta + PUT rows), Duplicera → new copy, soft delete with inline confirm | `useWorkout`, `useCreateWorkout`, `useUpdateWorkout`, `useReplaceWorkoutRows` (`PUT …/rows`), `useDeleteWorkout`, `useDuplicateWorkout` (`POST …/duplicate`); `lib/prescription.ts` (`RowDraft` ⇄ API, `summarizePrescription`, `supersetLabels`) | 🚀 slice 4 |
| `/coach/programs` | program list: search, hairline rows (name · Sekvens/Veckor · N veckor · N dagar · Mall badge), "Nytt program" | `usePrograms(orgId, {q, mode})` → `GET /api/programs/:orgId?q&mode` | ✅ slice 5 |
| `/coach/programs/new`, `/coach/programs/:programId` | `ProgramEditorPage`: create = name + mode (`Segmented`) + weeks → POST → lands on the editor; editor = `ProgramMetaFields` (mode locked once days exist, weeks, Mall) + the ONE day editor for the mode — `SequenceDaysBuilder` ("Dag N" rows: drag/↑↓, `WorkoutPicker` inline + rest marker, inline `DayFields` label/notes/valfritt) or `WeeklyGridEditor` (week × ISO-weekday hairline grid, "+" per cell → picker, tap a day → inline day editor under that week: move to week/weekday, order in cell, remove; add/remove week) — ONE "Spara" (PATCH meta, then PUT days), Duplicera → new copy, soft delete with inline confirm | `useProgram`, `useCreateProgram`, `useUpdateProgram`, `useReplaceProgramDays` (`PUT …/days`), `useDeleteProgram`, `useDuplicateProgram` (`POST …/duplicate`); `lib/program-days.ts` (`DayDraft` ⇄ API, `groupByCell`, `dayTitle`, `WEEKDAYS`) | ✅ slice 5 |
| `/coach/athletes` | every member as a hairline row (name · role · current program + "Dag 3 av 12" / "Vecka 2 av 6" or "Inget program", paused badge) → athlete page | `useMembers` + `useAssignments(orgId, {status:'open'})` | ✅ slice 6 |
| `/coach/athletes/:userId` | `AthletePage`: the member's assignments (open, then finished) as `AssignmentRow`s (program · status badge · start · position · next day · note; Pausa/Återuppta · Avsluta/Avbryt with inline confirm) + the inline `AssignForm` (`ProgramPicker` over the org's programs with "Följer" disabled, start date default today, note) → `POST /api/assignments/:orgId`; **"Senaste pass"** (slice 7): the member's sessions newest first (title · date · "5 av 6 klara" · RPE · status badge) → the coach session page | `useAssignments(orgId, {athlete_user_id})`, `useCreateAssignment`, `useAssignmentTransition`, `useSessions(orgId, {athlete_user_id, limit})` | ✅ slice 6 + 7 |
| `/coach/athletes/:userId/sessions/:sessionId` | `CoachSessionPage`: the athlete's session record in coach chrome — the SAME `features/sessions/SessionRecord` the athlete sees (read-only; a coach never writes a log) | `useSession(orgId, id)` → `GET /api/sessions/:orgId/:id` | ✅ slice 7 |
| `/coach/members` | members (invitations ⏸ slice 2b) | `useMembers/useChangeMemberRole/useRemoveMember` | 🚀 |
| `/coach/api` | API keys + prompt kit | `/api/api-keys` | ⬜ |
| `/coach/settings` | org settings; **"Öppen för alla med konto"** toggle (`join_mode`, owner only, slice 2) | `useUpdateOrganization` (`{ name? , join_mode? }`) | 🚀 (toggle live 2026-08-18, tag `6e7ebf1`) |

### 4.3 Athlete surface `/o/:orgId/train/*` (any member; athlete sees only self)

| Route | Page | Hooks → endpoints | Status |
|---|---|---|---|
| `/train` | Today: one card per open assignment — program name + position, the server-computed next day (`DayCard`: workout/rest label · exercises · minutes · day note), Jimmy's note. A workout day's ONE primary is **"Starta passet"** (→ `POST /api/sessions/:orgId` → the session page; a 409 `session_in_progress` navigates to the open session); a rest marker keeps "Vila — klar" (advance); a sequence workout day also offers the small secondary "Markera som klar utan att logga" (advance). A session in progress renders a **resume card** first ("Fortsätt passet" + "Avbryt passet") and hides every start button. Weekly shows today's cell or "Vilodag idag. Nästa: …"; empty state links to `/train/programs` | `useMyAssignments(orgId)` → `GET /api/assignments/:orgId/mine?date=`, `useAdvanceAssignment` → `POST …/advance`, `useMySessions(orgId, {status:'in_progress'})`, `useStartSession`, `useAbandonSession` | ✅ slice 6 + 7 |
| `/train/session/:sessionId` | `SessionPage`: the snapshot as tappable `SessionRow`s (name · superset letter · one-line prescription · verdict mark); tapping expands → `ExerciseDetail` (live description + signed-URL video/image + external video link) + **Klar** (primary) / **Justera** (`AdjustForm`: per-set 16px inputs prefilled from the prescription, add/remove sets, note) / **Hoppade över** (note) → `PUT …/rows/:position`; bottom "Slutför passet" (ghost until every row is answered, then primary) → completion sheet (RPE 1–10 cells + note) → `POST …/complete?date=` → Idag; small "Avbryt passet" (inline confirm). A session no longer in progress renders as its read-only `SessionRecord` (one URL, both states) | `useSession`, `useRecordVerdict`, `useCompleteSession`, `useAbandonSession`, `useExercise` + `useExerciseMediaUrls` | ✅ slice 7 |
| `/train/program/:assignmentId` | `TrainProgramPage`: the whole plan — sequence: "Dag N" rows with ✓ Klar up to the cursor and the next one highlighted; weekly: week headings with stacked weekday rows and an "Idag" badge; Pausa/Återuppta + Avsluta (inline confirm) | `useAssignment(orgId, id)` → `GET /api/assignments/:orgId/:id?date=`, `useAssignmentTransition` | ✅ slice 6 |
| `/train/programs` | the org's programs (stacked rows) with "Följ program" (self-assign, start = today → lands on Idag); already followed → "Följer" | `usePrograms` → `/api/programs`, `useMyAssignments`, `useSelfAssign` → `POST /api/assignments/:orgId/self` | ✅ slice 6 |
| `/train/history` | `HistoryPage`: my sessions newest first as stacked rows (title · date · program · "5 av 6 klara" · Avbrutet/Pågående badge); in-progress rows resume, others open the record | `useMySessions(orgId, {limit:'100'})` → `GET /api/sessions/:orgId/mine` | ✅ slice 7 |
| `/train/history/:sessionId` | `SessionRecordPage`: the read-only `SessionRecord` (every row with verdict, adjusted sets vs plan, skip reasons, session RPE + note) + **"Rätta passet"** for a completed session (`POST …/correct` → the new in-progress session; a 409 navigates to the open one) | `useSession`, `useCorrectSession` | ✅ slice 7 |
| `/train/favorites` | my favourite workouts, start ad hoc | `useFavorites` → `/api/favorites` | ⬜ |

---

## 5. Cross-cutting

- Query keys: `qk.orgs()` / `qk.org(orgId)` / `qk.myRole(orgId)` / `qk.members(orgId)` /
  `qk.exercises(orgId[, filters])` / `qk.exercise(orgId, id)` / `qk.exerciseMedia(orgId, id)` /
  `qk.workouts(orgId[, filters])` / `qk.workout(orgId, id)` / `qk.programs(orgId[, filters])` /
  `qk.program(orgId, id)` / `qk.assignmentsRoot(orgId)` (prefix, invalidated after any assignment mutation) /
  `qk.assignments(orgId[, filters])` / `qk.myAssignments(orgId, date)` / `qk.assignment(orgId, id)` /
  `qk.sessionsRoot(orgId)` (prefix) / `qk.sessions(orgId[, filters])` / `qk.mySessions(orgId[, filters])` / `qk.session(orgId, id)` /
  `qk.profile()` / `qk.events()`
  (`app/src/lib/query-keys.ts`).
- Exercise media: the ONLY thing the browser loads from Supabase Storage directly is a signed URL
  minted by `GET /api/exercises/:orgId/:id/media-urls` after `requireMembership` (1 h, refreshed at
  50 min by the hook). No Storage credentials, no bucket listing, no client policies.
- Realtime: `onOrgTableChange()` on `workout_sessions` so a coach watching an athlete sees live
  progress (nice-to-have; not Phase 1 critical).
- i18n: `app/src/locales/sv/*.json` source, `en/*.json` parity-tested.
- Security state: `PENDING-SECURITY-REVIEW.md`; gate: `docs/security/ACCESS-CONTROL-GATE.md`.
