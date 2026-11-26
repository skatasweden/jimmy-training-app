# External API — "one key + one prompt" for the coach

> **Status:** BUILT 2026-08-19 (Phase 1 slice 8, spec
> `docs/superpowers/specs/2026-08-19-slice-8-external-api-design.md` — 22 decisions with rationale;
> deploy follows through the deploy skill). This is keyholder's external-integration kit
> (`api_keys` + `kh_live_` auth + `/api/v1` facade + OpenAPI + prompt blob, live in prod there
> since 2026-06-11) transplanted to the training domain. Where a design decision is repeated here
> it is because keyholder learned it the hard way — do not re-litigate without a reason.
>
> **Built-vs-designed deltas (all recorded in the spec):** the prefix is **`fs_live_`** (product-named,
> D1 — the "change before the first key" note below was exercised); the error envelope is
> `{ error, code, message, details?, request_id }` with engine codes in `details.reason` (D8);
> assignment transitions are `POST /assignments/:id/pause|resume|complete|cancel` (D10); `GET /members`
> is owner/coach only (D11); `POST /sessions` imports a completed session for the KEY OWNER (D12);
> `sessions:write` is the one write scope an athlete may mint (D5); `PUT /workouts/:id/rows` exists
> for symmetry; rate limiting is not built (D20, tracked in `PENDING-SECURITY-REVIEW.md`). The
> retirement procedure lives in `server/api-v1/VERSION-LIFECYCLE.md`.
>
> **Current version: 1.7.0** (2026-11-26): the history of abilities (§3.3h). 1.6.0: `optional_now`
> on the plan (§3.3g). 1.5.0: correcting a finished session (§3.3f). 1.4.0: abilities, onboarding,
> the live session (§3.3e) and the MCP endpoint `/api/v1/mcp` (§3.6). Version history: §3.3b–§3.3h.

---

## 1. The vision

Jimmy (or any coach, or any tool the coach trusts — his own Claude/GPT, a spreadsheet script, an
automation platform) should be able to **create exercises, workouts and programs, assign them, and
read logged data** without using the dashboard, and without us writing bespoke integrations. The
product emits two artifacts on one page (`/o/:orgId/coach/api`):

1. **A key** — `Authorization: Bearer fs_live_…`, scoped, **per-org-per-person**. Locked to one
   organization AND to the person who minted it; the person is the actor of record in every audit
   row ("Jimmy created program X — via *Sheets importer*").
2. **A prompt** — a copy-paste blob that bakes in the base URL, auth header, active `org_id`, the
   domain invariants (schedule modes, prescription schema, `exercise_id` always required,
   idempotency convention, error codes) and a link to the OpenAPI doc.

**Product boundary — tool-neutral.** We ship the key, the prompt, the OpenAPI doc and plain
HTTP/JSON examples. Connectors are the integrator's.

**Golden constraint:** every write path flows through the same engines the app uses
(`server/<domain>/create.ts` etc.). The facade never writes to tables itself.

---

## 2. Why REST + OpenAPI (not MCP first)

Same reasoning as keyholder: MCP serves MCP clients only; REST + OpenAPI 3.1 + a prompt is the
lowest common denominator every LLM, iPaaS node and script can consume. MCP can be layered later
on the same engines.

**Layered on 2026-11-23:** `/api/v1/mcp` is an MCP server whose tools are the `/api/v1` requests
themselves (§3.6). REST stays the contract; MCP is a second door to the same rooms.

---

## 3. Design (to build)

### 3.1 Keys — `api_keys`

- Columns: `id, org_id (FK), user_id (FK), label, token_hash (UNIQUE, sha256), token_prefix,
  scopes text[], expires_at, last_used_at, revoked_at, created_at`. Only the hash is stored; the
  raw key is shown once at mint. RLS owner-only; the server reads it with service role.
- Prefix **`fs_live_`** (decided at build time, 2026-08-19 — the product is finsksisu.app, so the
  product prefix, like keyholder's `kh_live_`; ONE constant `API_KEY_PREFIX` in
  `server/api-keys/generate.ts`. Confirmed final by Erik 2026-08-19 — never changes once a production key exists).
- **Confinement:** an `fs_live_` key may ONLY call `/api/v1/*`. Org identity always comes from the
  KEY; a path/body org id is never trusted (mismatch → 403 `org_mismatch`).
- **Membership re-checked per request** (owner lost membership → 403 `membership_revoked`), plus a
  DB trigger that revokes keys on membership DELETE and revokes write-capable keys on role
  downgrade to `athlete`.
- Unknown / revoked / expired / throttled keys all answer the SAME 401 `invalid_api_key` (no
  existence oracle).
- **Mint rules:** write keys — owner/coach only; an athlete may mint a **read-only self-scoped**
  key (`sessions:read` on their own rows) so they can export their own history — G6 applies to
  keys exactly as to JWT sessions.

### 3.2 Scopes (`server/api-v1/scopes.ts`)

Wildcards `read` / `write` (valid forever) + granular `<resource>:<read|write>` over the frozen
list `SCOPE_RESOURCES = ['exercises','workouts','programs','assignments','sessions','members']`
(+ `reports` in Phase 2). Enforcement is ONE central function `checkV1Scope()` called from the
auth branch before any handler; no handler re-implements scope logic. Reference reads
(`GET /me`, `GET /openapi.json`, `GET /prompt`) are open to any valid key, and so is speaking to
the MCP endpoint (`/mcp`, §3.6) — each tool call is scope-checked as the request it becomes.

### 3.3 The `/api/v1` facade (`server/api-v1/routes.ts`, mounted in BOTH entry points)

Phase 1 surface (frozen shapes, one error envelope `{error, code, message, details?}`):

| Route | Engine | Scope |
|---|---|---|
| `GET /me` | introspection: org, scopes, label, role | any |
| `GET /openapi.json`, `GET /prompt` | generated from the same constants the engine enforces | any |
| `GET/POST /exercises`, `GET/PATCH/DELETE /exercises/:id` | `server/exercise/*` | `exercises:*` |
| `GET/POST /workouts`, `GET/PATCH/DELETE /workouts/:id` (rows inline) | `server/workout/*` — prescription validated by the SAME schema | `workouts:*` |
| `GET/POST /programs`, `GET/PATCH/DELETE /programs/:id`, `PUT /programs/:id/days` | `server/program/*` — mode rules enforced | `programs:*` |
| `GET/POST /assignments`, `PATCH /assignments/:id` (pause/resume/complete) | `server/assignment/*` | `assignments:*` |
| `GET /sessions?athlete_user_id=&from=&to=`, `GET /sessions/:id` (with `set_logs`) | `server/session/*` — coach: whole org; athlete key: self only | `sessions:read` |
| `POST /sessions` (import a completed session with logs) | `server/session/*` — same snapshot + immutability path | `sessions:write` |
| `GET /members` | members list without emails unless owner/coach | `members:read` |

- **Cover images (additive 2026-08-20, slice 3b):** `Workout`/`WorkoutSummary`/`Program`/`ProgramSummary`
  carry `cover` (`{mime, size_bytes}` | null) and `cover_url` (signed, valid 1 h, minted at read
  time); a program day's embedded `workout` carries `cover_url`; `Session` carries
  `workout_cover_url`. Read-only in v1 — covers are uploaded in the app (`PUT …/cover`); a v1
  upload route would be an additive change later. Purely additive → no lifecycle event.
- **Idempotency:** `Idempotency-Key` header (≤200 chars) on POSTs; claim-row INSERT into
  `api_idempotency_keys` UNIQUE `(org_id, idempotency_key)`; same fingerprint → stored response
  replayed, different fingerprint → 409.
- **Pagination:** `limit` (max 200) + `offset`, stable sort, `has_more`.
- **404 is identical** for missing vs other-org.
- **Rate limit** at the worker edge per key (spec before first external partner).
- **Audit:** every v1 write logs `api_key_audit` (key id, route, resource id, status) and the
  actor-of-record is the key's human owner with `via='api'` + label.

### 3.3b Version 1.1.0 — the athlete plan queue (2026-08-24, additive)

The plan-queue slice (`docs/superpowers/specs/2026-08-23-athlete-plan-queue-design.md`) replaced
`program_assignments.cursor_sequence_index` with a per-athlete queue (`assignment_plan_items`).
`/api/v1` is a frozen contract, so nothing existing is removed — two fields are DEPRECATED-DERIVED,
two are ADDITIVE, and one legacy import path gets server-side resolution:

- **`Assignment.cursor_sequence_index`** — `deprecated: true`. No longer a stored column: derived
  on every read (`server/program-schedule/next.ts#computeSchedule`, fed a `derivedCursor`) as the
  count of `done` required plan items in sequence mode, `0` in weekly mode (unchanged shape from
  before). Description points integrators at `plan` instead. Existing clients keep working
  unmodified.
- **`Assignment.schedule`** — `deprecated: true`. Same recomputation: the old "today / next" shape,
  now derived from the plan rather than the cursor. Kept for the same reason.
- **`Assignment.plan`** (additive) — the athlete's queue, server-computed: `{mode, phase,
  plan_version, next, today, upcoming, optional, finished, done_count, skipped_count,
  total_required, next_date}` (shape mirrors the app's `Plan` DTO, §4.5 of the spec).
  `plan_version` is the optimistic-concurrency token for the queue. Read-only in v1 — write access
  to the plan (skip/reorder/add/…) is not exposed yet, additive later.
- **`POST /sessions` import** — `plan_item_id` (additive) starts/imports against a specific queue
  item. The legacy `assignment_id + program_day_id` shape is KEPT and still works: the server
  resolves `program_day_id` to the first `planned` item with that `program_day_id` on the caller's
  active assignment (`server/assignment-plan/read.ts#findPlannedItemForDay`), 409
  `item_not_planned` if none exists. That 409 also fires when the day's item is already
  done/skipped — a deliberate tightening vs pre-queue behavior (which accepted duplicate imports
  of a finished day): it protects importers against accidental double-import; retries of the SAME
  request should use an `Idempotency-Key` instead. **Precedence: `plan_item_id` wins when both are sent** —
  `program_day_id` is ignored when `plan_item_id` is present (documented on the field, not a new
  `validation_error` — the frozen shape accepts both, silently).
- **`V1_VERSION = '1.1.0'`** (`server/api-v1/openapi.ts`) — purely additive change, so this does
  NOT fire the deprecation/sunset/retirement gate (§3.4); the two derived fields carry
  `deprecated: true` on the OpenAPI schema but no `deprecated_at`/sunset date — there is nothing to
  migrate away from yet, only a better field (`plan`) to prefer.

### 3.3c Version 1.2.0 — the open API (2026-11-22, additive)

Erik, 2026-11-22: "a fully open API that can change everything, so programs can be built with
Claude" (spec `docs/superpowers/specs/2026-11-22-one-space-open-api-design.md` §4.3). One account
= one space, so a key belongs to one person and acts in their own space; keys made in the app
always carry `read` + `write`. The rule from now on: **everything the app can do, `/api/v1` can
do** — a new app feature ships with its v1 route, through the same engine function.

Added in 1.2.0 (nothing removed or reshaped):

| Route | Engine | What it is in the app |
|---|---|---|
| `GET /explore/programs`, `GET /explore/programs/:id` | `server/explore/read.ts` | "Hitta program" — everybody's public programs |
| `POST /explore/programs/:id/follow` | `server/explore/follow.ts` | "Följ programmet" — your own copy + an assignment |
| `GET /assignments/:id/plan` | `server/assignment-plan/read.ts` | the plan queue behind Idag |
| `POST /assignments/:id/plan/reorder`, `POST …/plan/items`, `POST …/plan/items/:itemId/skip\|done\|move`, `DELETE …/plan/items/:itemId` | `server/assignment-plan/*` | change the plan |
| `GET /favorites`, `PUT/DELETE /favorites/:id` (id = workout id) | `server/favorites/*` | favourite workouts |
| `POST /workouts/:id/duplicate`, `POST /programs/:id/duplicate` | `server/{workout,program}/duplicate.ts` | "Duplicera" |

Also documented now (the fields already worked): `Program.visibility` / `ProgramMetaInput.visibility`
(publish with `PATCH /programs/:id { "visibility": "public" }`), `Program.category`, and the new
read-only `Program.source_program_id` (which public program a copy came from).

Scopes: `explore` counts as `programs`, `favorites` as `workouts` (`RESOURCE_BY_SEGMENT`) — the
scope list itself is unchanged, so no migration. Stop following is the existing
`POST /assignments/:id/cancel`; following a program you built yourself is the existing
`POST /assignments` with your own `user_id`.

The prompt (`server/api-v1/prompt.ts`) is rewritten around this model, and the API page has one
button that copies the prompt and the new key together — one paste into Claude.

Not in v1 yet: uploading images/videos (covers, exercise media — set `video_url` instead).
Logging a session set by set and a remote MCP endpoint, both named here as the next step, came in
1.4.0 (§3.3e, §3.6).


### 3.3d Version 1.3.0 — the coach script (2026-11-23, additive)

Erik, 2026-11-23: "an AI is going to build the workouts and the intervals, and the system has to be
built so well that the clocks and timers are always used — so everybody always gets a really good
digital coach" (spec `docs/superpowers/specs/2026-11-23-digital-coach-design.md`). The training
page no longer interprets a prescription itself: the server turns the rows into a **coach script**
(`server/coach/script.ts`) and the page plays it. The same script is in the API, so the writer
sees exactly what the person training will get.

Added in 1.3.0 (nothing removed or reshaped):

| Field | Where | What it is |
|---|---|---|
| `coach.steps[]` | `Workout` (every full read and every write answer), `Session` | every set in the order it is performed: `position`, `set_number`, `set_count`, superset `group` + `round`, `exercise`, the prescribed `set`, `work_s` (timed work = the set's `time_s`, else null) and `rest_after_s` (`set.rest_s ?? prescription.rest_s`; 0 = go straight on; null = nothing prescribed) |
| `coach.totals` | same | `steps`, `timed_steps`, `work_s`, `rest_s`, `estimated_s` |
| `coach.warnings[]` | same | what the app cannot time, per row: `rest_missing`, `timing_in_notes`, `timed_exercise_without_time` — each with a `message` saying how to fix it. `[]` = the app has every clock it needs |
| `progress[]` | `Session` | per row: `sets_planned`, `sets_logged`, `outcome` |

How the script is built: rows in order; rows sharing a `superset_group` run in rounds (set 1 of
every row, then set 2 …); inside a round a missing rest means "go straight on" and the round's
rest is the LAST row's; the last set of the workout has no rest. The prompt (`GET /prompt`) has a
new rule 3 — "the app is a digital coach, every clock comes from the numbers you write" — with the
interval patterns (4 × 4, Tabata, circuits) and the instruction to read `coach.warnings` after each
`POST /workouts` / `PUT /workouts/:id/rows` and write again until it is empty.

Warnings never refuse a write: a workout without rest is still a valid workout (the app then counts
the rest up instead of down). They are how the API teaches the writer, not a gate.

Logging a session set by set was app-only in 1.3.0; it is in v1 since 1.4.0 (§3.3e).

### 3.3e Version 1.4.0 — abilities, onboarding, the live session (2026-11-23, additive)

Erik, 2026-11-23: time-based training ("5 min easy, 30 seconds hard"), hard / easy / moderate that
turn into your own watts and heart rate, "a place on your own account to enter your abilities —
and the AI must be able to enter them through the open API", "an onboarding GET with questions to
the user", and logging from the phone through Claude (spec
`docs/superpowers/specs/2026-11-23-abilities-zones-mcp-design.md`). A workout says the relative
thing; the account holds the personal thing; the server resolves one into the other.

Added in 1.4.0 (nothing removed or reshaped):

| Route | Engine | What it does |
|---|---|---|
| `GET /abilities` | `server/ability/read.ts` | the key owner's abilities: `metrics` (`max_hr_bpm`, `ftp_w`, `threshold_pace_s_per_km`, `vo2max`, `body_weight_kg` — null when not set), `exercises[]` (per lift: `entered`, `estimated` from the logs of the last 90 days, `effective_one_rm_kg`, `suggestion`), `zones` (their own five-zone table in beats/min, watts and pace) |
| `PUT /abilities/metrics/:metric` · `DELETE …` | `server/ability/write.ts` | `{ value, measured_on?, note? }` — one current value per metric; every write answers the fresh abilities. Unknown metric → `validation_error` (`invalid_metric`); out of range → `invalid_value`. Delete is idempotent |
| `PUT /abilities/exercises/:id` · `DELETE …` | same | the max in one exercise (`:id` = exercise id): `{ one_rm_kg }` or `{ from_set: { weight_kg, reps (1–12), formula? } }` — the server does the formula (Epley unless told otherwise) and keeps the set as `basis`. Exactly one of the two (`invalid_body`); unknown exercise → `not_found` |
| `GET /onboarding` | `server/ability/onboarding.ts` | the conversation to have with a new person: `{ complete, intro, questions[{ id, ask{sv,en}, why, applies_if, answered, current, save{method,path,body_example}, tips[] }], then[] }`. Generated from the engines' constants and from what the person has already set; every `save` is a real request the API accepts |
| `POST /sessions/start` | `server/session/start.ts` | `{ workout_id }` or `{ assignment_id, plan_item_id }` → 201 with the session in progress. One at a time: `resource_conflict` with `details.reason: session_in_progress` and `details.session_id` (the import `POST /sessions` now carries `details.session_id` too) |
| `GET /sessions/current` | `server/session/read.ts` | the key owner's session in progress, or `{ "data": null }` |
| `PUT /sessions/:id/rows/:position/sets/:setNumber` · `DELETE …` | `server/session/log.ts` `logSet` | log ONE set: no body / `{}` = done as prescribed (a `percent_rm` / `percent_top_set` set logs the person's resolved kilos), or only what differed, or `{ "skipped": true }`; `DELETE` un-logs it. `not_in_progress` (409) on a finished session. Written through the RPC `session_write_set_log` — exactly that one set under the session's row lock, so sets of one row sent at the same time all survive. A set number above the plan is an extra set and must carry a value (`invalid_sets` otherwise). A body that is not valid JSON is `validation_error` (`invalid_body`), never "no body" |
| `POST /sessions/:id/complete` · `POST /sessions/:id/abandon` | `server/session/complete.ts`, `status.ts` | finish (`{ rpe_session?, athlete_notes? }`) or stop the session in progress. A body that does not parse is refused (`invalid_body`) — a completed session cannot be changed afterwards |

**`?view=compact`** (on the set `PUT` / `DELETE`, `complete` and `abandon`; `server/session/compact.ts`,
pure, built from the same engine answer): `data` is `SessionCompact` instead of the whole session —
`id`, `status`, `started_at`, `completed_at`, `rpe_session`, `athlete_notes`, `set` (the set this
call wrote, as stored; null otherwise), `rest_after_s` (the script's rest after that set),
`summary`, `progress[]`, `sets_left` and `next` (the next coach step not logged yet, with its
`guide`; null when everything is logged or the session is over). The whole session is 20–30 000
characters per answer; logging an ordinary workout of 24 sets one call at a time came to about
600 000 characters, more than a conversation holds. Default `view=full` is unchanged; another value
is `validation_error` (`invalid_view`).

New in the payloads (additive):

| Field | Where | What it is |
|---|---|---|
| `load.kind` `zone` / `watts` / `percent_ftp` | every prescription | `zone` takes `value` 1–5 or, on write, `level` (`very_easy`, `easy`, `moderate`, `hard`, `max`); read back as `value` |
| `coach.steps[].guide` | `Workout`, `Session` | the set in the key owner's own numbers: `zone`, `level`, `kg` (rounded to 2.5), `watts`, `bpm`, `pace_s_per_km`, `rpe`, `from` (which ability was used). null when the load is absolute or the person has not got the ability |
| `coach.warnings[]` code `intensity_missing` | same | a timed set of a `locomotion` exercise that does not say how hard (no zone / percentage / watts / RPE load and no set-level `rpe` or `rir`) |
| `snapshot.abilities`, `previous` | `Session` | the abilities frozen when the session started; per exercise what the person did last time (a session in progress) |
| `GET /prompt?via=mcp` | prompt | the same text worded for a reader that uses the MCP tools |

Scopes: `abilities` and `onboarding` count as `sessions` (`RESOURCE_BY_SEGMENT`) — a person's
abilities belong with their own training record, and `sessions:write` is the one write an athlete
key may hold. The scope list is unchanged, so no migration. All new writes are self-only: they act
on the key owner, there is no user id in a path or a body.

The prompt (`server/api-v1/prompt.ts`) has three new rules — **4** "write for everybody, resolve
per person" (relative loads, the zone table straight from `server/ability/zones.ts`, continuous
work as one row with `rest_s: 0`, read `coach.steps[].guide`), **5** abilities (onboarding first
for a new person, never test a real one-rep max, tell the person about a `suggestion`) and **13**
logging training set by set — and ends with every endpoint on one line each (method, path,
summary, the fields of the body), generated from `V1_ROUTES`: an AI that cannot read the whole
OpenAPI document (191 000 characters) still knows what exists.

Not in v1 (app only): the whole-row verdict `PUT /api/sessions/:orgId/:sessionId/rows/:position`
(logging set by set does the same) and `POST …/correct` (a correction of a completed session).

### 3.3f Version 1.5.0 — correcting a finished session (2026-11-26, additive)

Erik, 2026-11-26, after training with Claude: he asked it to change the comment on a finished
session and it could not. The app has had "Rätta" (D11, `server/session/correct.ts`) since slice 7;
v1 and MCP did not — a gap against "everything the app can do, `/api/v1` can do".

| Route | Engine | What it does |
|---|---|---|
| `POST /sessions/:id/correct` | `server/session/correct.ts` `correctSession` | 201 with a NEW session in progress that replaces the completed `:id` (`corrects_session_id`): the same snapshot and plan refs, the logs, `athlete_notes` and `rpe_session` copied. Change what was wrong with the set `PUT` / `DELETE`, then `complete` — the original is soft-deleted in the same transaction and the plan item points at the correction. Abandoning it leaves the original untouched. Self-only; a session that is not completed → `resource_conflict` (`invalid_transition`); one at a time → `resource_conflict` with `details.reason: session_in_progress` and `details.session_id`. MCP tool: `correct_session` |

Changed meaning (additive, no shape change): `POST /sessions/:id/complete` — a field the body
leaves out keeps what the session holds; `null` clears it. A fresh session holds nothing, so
nothing changes for it; a correction keeps the original's note and rating unless told otherwise.
The app's finish sheet opens a correction with them filled in.

Records are still immutable: a correction is a new session that replaces the old one, never an
edit of a completed row.

### 3.3g Version 1.6.0 — this week's bonus items (2026-11-26, additive)

Erik, 2026-11-26: a three-week weekly program with two bonus sessions a week listed all six bonus
sessions on Idag at once, with no week or date. The plan now says which of them to offer now.

Added (nothing removed or reshaped): `optional_now` on every plan (`GET /assignments/:id/plan`,
and the `plan` embedded in an assignment) — computed by `computePlan()`
(`server/assignment-plan/next.ts`). Weekly: the planned optional items dated inside the ISO week
(Monday–Sunday) of `?date`, plus undated ones. Sequence: the same list as `optional`. `optional`
still holds every planned bonus item (the program page lists the whole plan); Idag shows
`optional_now`.

### 3.3h Version 1.7.0 — the history of abilities (2026-11-26, additive)

Erik, 2026-11-26: an ability had one current value and a change overwrote it, so progress over
time could not be shown. From migration `20261126000023` every change is kept.

| Route | Engine | What it does |
|---|---|---|
| `GET /abilities/history` | `server/ability/history.ts` `readAbilityHistory` | Every value the key owner's abilities have had, newest first, in the page envelope: `{ metric, exercise_id, exercise_name, value, source, basis, measured_on, note, recorded_at }` — `value: null` = removed. `?metric=` (one of the six), `?exercise_id=` (the max in one lift); a bad filter is `validation_error` (`invalid_metric` / `invalid_exercise`). Self-only, scope `sessions` like every ability route. MCP tool: `get_ability_history` |

The rows are written by the database (trigger `athlete_abilities_record_history`, in the same
statement as the change), so the app, v1 and MCP writes are all recorded without a second write
path. An unchanged re-save adds nothing; a cascade (account / space / exercise deleted) is not
recorded as a removal. The estimated max from the logs is still calculated on read and not in the
history.

### 3.4 Lifecycle — MANDATORY once the first key exists

`/api/v1` is a frozen external contract. Never delete/rename/replace a route by removing it. All
lifecycle is data on the one inventory `V1_ROUTES` (`server/api-v1/openapi.ts`):
`active → deprecated (Deprecation + Link: rel="successor-version") → sunset (Sunset ≥ 90 days out)
→ retired (410 endpoint_retired, hidden from spec, kept as tombstone)`. `validateLifecycle()` is
asserted by tests and blocks a single-deploy `active → 410`. Additive changes don't fire the gate.
Write `server/api-v1/VERSION-LIFECYCLE.md` when slice 8 is built (copy keyholder's).

### 3.5 The page

`/o/:orgId/coach/api`: mint (label, scopes preset "Full access" or custom checkboxes, optional
expiry), list (label, prefix, scopes, creator, last used — never hashes), revoke, and the two
copy buttons (key once, prompt always). Swedish UI via `t()`.

### 3.6 MCP — Claude as a connector (`server/mcp/`, 2026-11-23)

Erik, 2026-11-23: "it would be really nice to have an MCP so you can connect Claude from the phone
and log and update." The Worker is an MCP server at **`/api/v1/mcp`**.

**What it is.** A facade over `/api/v1`, never a second implementation: a tool call is turned into
the `/api/v1` request it stands for and sent back through the Worker in-process with the caller's
key (`server/mcp/routes.ts`). It passes the auth middleware again as that request, so scopes, the
idempotency ledger, the audit row (with the real `/api/v1/…` path, never the MCP path) and the
engines all apply unchanged. `server/mcp/tools.ts` builds each tool from a `V1_ROUTES` entry — the
path params, the query params and the request body's OpenAPI component schema — so a tool cannot
accept what the API does not.

**Transport** (`server/mcp/protocol.ts`, hand-written, no dependency). Streamable HTTP, stateless,
tools only: one JSON-RPC message per `POST`, one `application/json` object back; no session id, no
SSE stream; `GET` and `DELETE` answer `405`. Both protocol eras are served on the one endpoint:

| | Legacy (`2025-11-25`, `2025-06-18`, `2025-03-26`) | Modern (`2026-07-28`) |
|---|---|---|
| Opens with | `initialize` → `notifications/initialized` (202) | nothing — every request carries `params._meta["io.modelcontextprotocol/protocolVersion"]` |
| Methods | `initialize`, `ping`, `tools/list`, `tools/call` | `server/discover`, `tools/list`, `tools/call` |
| Results | plain | `resultType: "complete"`, `_meta` server info; `ttlMs` + `cacheScope` on discover and the list |
| Unknown method | `-32601` in a 200 | `-32601` with HTTP 404 |
| Bad version | 400 `-32022` with `data.supported` | the same; a mirrored header that disagrees with the body → 400 `-32020` |

A request is modern when it carries the `_meta` version (or the `MCP-Protocol-Version: 2026-07-28`
header) or is `server/discover`; `initialize` and everything else is legacy. The server is lenient
where it cannot hurt a conforming client: the mirrored headers (`MCP-Protocol-Version`,
`Mcp-Method`, `Mcp-Name`) and `clientCapabilities` may be absent; a header that is present and
wrong is refused. `Origin` is not checked (the calls come from Anthropic's servers, and a browser
would need the key anyway).

**Tools** (35): `whoami`, `get_guide`, `get_onboarding`, `get_abilities`, `get_ability_history`, `set_ability`,
`set_exercise_max`, `remove_ability`, `remove_exercise_max`, `search_exercises`, `add_exercise`,
`list_workouts`, `get_workout`, `create_workout`, `replace_workout_rows`, `list_programs`,
`get_program`, `create_program`, `replace_program_days`, `set_program_visibility`,
`explore_programs`, `get_public_program`, `follow_program`, `list_assignments`, `get_plan`,
`list_sessions`, `get_session`, `get_current_session`, `start_session`, `log_set`,
`remove_set_log`, `complete_session`, `abandon_session`, `import_session` — and the generic
**`api_request { method, path, query?, body? }`**, so nothing the API can do is out of reach.
Every tool carries a `title` and the read-only / destructive / idempotent hints; every writing
tool takes an optional `idempotency_key`. A tool answers the API's JSON as text; a failed call
answers the error envelope with `isError: true`. An answer above 140 000 characters is refused
with "ask for less" (Claude takes about 150 000 per tool result). The live-session writes
(`log_set`, `remove_set_log`, `complete_session`, `abandon_session`) always send `view=compact`
(§3.3e), so logging a workout set by set costs about a thousand characters per set, not the whole
session each time; `start_session`, `get_session` and `get_current_session` answer the whole record.

**Instructions.** The design said "server instructions = the integration prompt". Claude Code
shows a model only the first 4 096 characters of a server's instructions, and the prompt is about
28 000, so: `instructions` is the **short form** (`buildMcpInstructions`, under 4 000 characters,
from the same constants — the eight rules that matter most) and it tells the model to call
**`get_guide`** once, which answers the whole prompt (`GET /prompt?via=mcp`).

**The credential is the account's API key — two ways to present it:**

| Client | How |
|---|---|
| Claude Code | `claude mcp add --transport http finsksisu https://finsksisu.app/api/v1/mcp --header "Authorization: Bearer fs_live_…"` |
| Claude Messages API | `"mcp_servers": [{ "type": "url", "url": "https://finsksisu.app/api/v1/mcp", "name": "finsksisu", "authorization_token": "fs_live_…" }]` |
| Claude (web, desktop, phone) | a custom connector whose URL ends with the key: `https://finsksisu.app/api/v1/mcp/fs_live_…` |

How to add it in Claude: **Customize → Connectors → Add custom connector**; name it "Finsk Sisu";
paste `https://finsksisu.app/api/v1/mcp/<your key>` as the URL; if the dialog asks how to sign in,
choose **No sign-in**; add it and allow its tools. A connector added on the web or in the desktop
app is in the phone app at the next login (Anthropic's documentation: adding a custom connector
from the phone itself is in beta).

**The secret URL is a deliberate hobby-project call, not the proper design.** Claude's connector
dialog takes a URL and OAuth; a pasted bearer header ("Request headers") is in beta for a limited
set of organizations. So the key may ride in the URL — `/api/v1/mcp/<key>`, the one path where
`server/middleware/auth.ts` reads a key from the URL (`mcpUrlKey`), through the same check as the
header, still confined to `/api/v1/*`. What that costs: the key is in a URL, so it is stored by
Claude as connector configuration and appears in request logs (Cloudflare Workers Logs record the
URL). Anybody who has the URL has the account. Revoking the key in the app kills the connector at
once. The proper way is **OAuth** (protected-resource and authorization-server metadata,
`/authorize` + `/token` with PKCE, the issued token being a freshly minted `fs_live_` key) — named
here as the later step, not built ("we do not need to build security at all", Erik 2026-11-22).

What keeps a client from starting a sign-in that does not exist:

- A miss on the URL form (unknown, revoked or expired key, or something that is not a key) is a
  plain JSON **404** — never a 401, which would make an MCP client start an OAuth flow. The
  same goes for everything below `/api/v1/mcp/` that holds no usable key when no header is sent
  (`/api/v1/mcp/x/y`); a slash after the key (`/api/v1/mcp/<key>/`) is the same address.
- `/.well-known/*` reaches the Worker (`run_worker_first` in `wrangler.toml`, both environments)
  and answers a JSON 404. Before this the SPA fallback answered `200 text/html` to
  `/.well-known/oauth-protected-resource`, which a client reads as broken OAuth metadata.
- On the header form a wrong key is the usual `401 invalid_api_key` (no `WWW-Authenticate`).

Only an API key speaks MCP: a signed-in session (JWT) on `/api/v1/mcp` is `403 forbidden`. Any
valid key may open the endpoint (`mcp` is a contract segment in `checkV1Scope`) — the scope check
happens on each request a tool makes.

Verified 2026-11-23 against the local Worker with curl and with the official MCP inspector CLI
(handshake, tool list, a read tool, a write tool, both credential forms), and again on 2026-11-24 as
part of the whole story (onboarding → abilities → a workout → the session on the phone → what the
logs taught, read back with `get_abilities`). **Not verified:** a real
Claude connector against a public URL — the endpoint is not deployed. Known unknowns from
Anthropic's public tracker: a secret in the *query string* stopped working for tool calls in 2026
(so the key is a path segment, not `?key=`); whether a path secret is tolerated long-term is not
documented anywhere.

---

## 4. Tests required (Definition of Done for slice 8)

- Auth branch: valid / revoked / expired / wrong-org / membership-lost keys.
- Confinement: `fs_live_` on `/api/exercises` (in-app route) → 401/403.
- Scope: read key on POST → 403 `scope_denied`; granular scope enforced per resource.
- Cross-org: key of org A cannot read/write org B resources by id (404 uniform).
- Athlete key: cannot read another athlete's sessions.
- OpenAPI ↔ `V1_ROUTES` parity test; lifecycle validator test.
- Idempotency replay test.
- 1.4.0 (`tests/integration/api-v1-abilities.test.ts`): a happy path and the rule per new route —
  abilities, onboarding (every `save` in it is accepted as written), the live session.
- 1.7.0 (`tests/integration/ability-history.test.ts`): set / changed / removed are rows, an
  unchanged re-save is not; filters, paging, own rows only; append-only (no UPDATE/DELETE); the
  account delete cascades it (`user-delete-cascade.test.ts`).
- 1.5.0 (`tests/integration/api-v1-abilities.test.ts`): correct → logs, note and rating copied;
  one at a time; an open session cannot be corrected; complete with only a new note keeps the
  rating and replaces the original; `null` clears.
- 1.6.0 (`tests/unit/plan-next.test.ts`, `tests/integration/plan.test.ts`): `optional_now` holds
  only the bonus items of the week of `?date` (plus undated); `optional` keeps them all.
- MCP (`tests/unit/mcp.test.ts`, `tests/integration/mcp.test.ts`): real JSON-RPC messages through
  the Worker entry — initialize → tools/list → a read tool, a write tool, the generic tool; both
  eras; a wrong key (401 on the header, 404 in the URL); an unknown method; a notification; scopes
  enforced on the request a tool becomes; the audit rows carry `/api/v1/…` paths; every curated
  tool is a `V1_ROUTES` route.
