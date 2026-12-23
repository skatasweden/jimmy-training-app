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
> **Current version: 1.17.0** (2026-12-23): supersets with any rests and the workout in words, start
> a session over, one program at a time, favourite programs (§3.3u). 1.16.0 texts in every language
> (§3.3t), 1.15.0 for time / AMRAP / EMOM (§3.3s), 1.12.0–1.14.0 (§3.3n–§3.3r). 1.11.0: exercise names in every language, deleting and
> restoring a session, changing its note and effort directly, a correction keeps its date
> (§3.3l). 1.10.0: the image and the video of an exercise you added (§3.3k). 1.9.0: program reviews, the rating on every public program, the
> friends scope, the rating sort, categories and the content of your own programs (§3.3j). 1.8.0:
> the history of abilities (§3.3i). 1.7.0: the post
> beside a session and its images/videos, people, follow requests, notifications, your profile,
> the feed, likes and comments (§3.3h). 1.6.0: `optional_now` on the plan (§3.3g). 1.5.0:
> correcting a finished session (§3.3f). 1.4.0: abilities, onboarding, the live session (§3.3e)
> and the MCP endpoint `/api/v1/mcp` (§3.6). Version history: §3.3b–§3.3u.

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
  scopes text[], expires_at, last_used_at, revoked_at, created_at, kind, raw_key`. Only the hash is
  stored; the raw key is shown once at mint — except for the connect link (`kind =
  'connect_link'`, §3.3m), whose raw key is kept so its owner can copy it again. RLS owner-only; the server reads it with service role.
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
| `GET/POST /exercises`, `GET/PATCH/DELETE /exercises/:id`, `PUT/DELETE /exercises/:id/media/:kind` (1.10.0) | `server/exercise/*` | `exercises:*` |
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

### 3.3g Version 1.6.0 — this week's bonus items (2026-11-26, additive)

Erik, 2026-11-26: a three-week weekly program with two bonus sessions a week listed all six bonus
sessions on Idag at once, with no week or date. The plan now says which of them to offer now.

Added (nothing removed or reshaped): `optional_now` on every plan (`GET /assignments/:id/plan`,
and the `plan` embedded in an assignment) — computed by `computePlan()`
(`server/assignment-plan/next.ts`). Weekly: the planned optional items dated inside the ISO week
(Monday–Sunday) of `?date`, plus undated ones. Sequence: the same list as `optional`. `optional`
still holds every planned bonus item (the program page lists the whole plan); Idag shows
`optional_now`.

### 3.3h Version 1.7.0 — the post and the media of a session (2026-11-26, additive)

Social part 2 (spec `docs/superpowers/specs/2026-11-26-social-feed-design.md` §5.4): every
completed session has a POST — a description the people who follow the person see — beside the
immutable session record, and a session carries up to 10 images / videos, on the whole session or
on one exercise of it. Same engines as the app (`server/social/`).

| Route | Engine | What it does |
|---|---|---|
| `POST /sessions/:id/complete` | `session/complete.ts` | + optional `description` (≤ 2000): the post is created in the same transaction. Left out: empty — a correction keeps the original's. `athlete_notes` stays the person's secret note. |
| `POST /sessions` (import) | same | + optional `description`. |
| `PUT /sessions/:id/post` | `social/post.ts` `updateSessionPostDescription` | `{ "description": "…" \| null }` → `{ data: SessionPost }`. Only a completed session (`resource_conflict`, `details.reason: session_not_completed`). MCP tool: `set_session_description`. |
| `POST /sessions/:id/media?kind=image\|video[&exercise_id=]` | `social/media.ts` `addSessionMedia` | The body is the raw file bytes (any `Content-Type`; the bytes decide): JPEG/PNG/WebP ≤ 8 MB, MP4/MOV/WebM ≤ 50 MB. 201 `{ data: PostMedia }` with a 1 h signed `url`. The media hang on the session's post (its id = the session id), also while the session is in progress — the post is shown once the session is completed. A session in progress or completed; `exercise_id` must be an exercise of the session (`validation_error`, `invalid_exercise`); the 11th → `resource_conflict` (`media_limit_reached`); not an image/video → `validation_error` (`unsupported_media_type`); too big → `payload_too_large`. An `Idempotency-Key` on an upload fingerprints the bytes. |
| `PUT /sessions/:id/media/:mediaId/poster` | `setMediaPoster` | A video's poster frame (raw image bytes). |
| `DELETE /sessions/:id/media/:mediaId` | `removeMedia` | `{ data: { id, deleted: true } }`. |

`GET /sessions/:id` (and every answer that carries a full Session) now has `post`
(`{ description, created_at, updated_at }` or null before completion) and `media` (`PostMedia[]`:
`id, post_id, exercise_id, kind, mime, size_bytes, position, url, poster_url, width, height,
created_at` — the Storage path is never exposed; `width`/`height` are the pixels read from the image's
(a video's poster's) header at upload, null when not known; the feed frames a post by its first item). The app converts video in the browser to 720p mp4 before upload; an
integrator sends whatever it has within the caps.
The app's finish sheet opens a correction with them filled in.

Records are still immutable: a correction is a new session that replaces the old one, never an
edit of a completed row.

#### 1.7.0, continued — people, follows, notifications, your profile (social part 3)

Spec §5.2/§5.3: like a private Instagram account, ONE way. A person asks to follow; the other
accepts or declines from their notifications; only an accepted follower sees the other's training
(`server/social/visibility.ts` `canSeeAuthor` — THE rule). The app's `/api/social/*` and
`/api/user/profile*` routes call the same engines. A person acts as themselves (the key's owner or
the JWT's person — the local service bypass gets `forbidden`). All of these ride on the `sessions`
scope (`profile`, `people`, `followers`, `following`, `notifications` → `sessions` in
`RESOURCE_BY_SEGMENT`).

| Route | Engine | What it does |
|---|---|---|
| `GET /profile` · `PATCH /profile` | `social/profile.ts` `readOwnProfile` / `updateOwnProfile` | Your `display_name` (≤ 80), `locale`, `bio` (≤ 160; `""`/`null` removes) and `avatar_url` (signed, 1 h). `invalid_bio` / `invalid_display_name` / `invalid_locale` as `validation_error`. |
| `PUT /profile/avatar` · `DELETE /profile/avatar` | `setAvatar` / `removeAvatar` | Raw image bytes (JPEG/PNG/WebP ≤ 2 MB and ≤ 1024 px on the longest side, read from the header — the Worker cannot shrink a picture; send a square ≤ 800 px JPEG) → bucket `social` at `users/<id>/avatar/<uuid>.<ext>`; replaces the previous one. Larger → `payload_too_large` (`avatar_too_large`). |
| `GET /people?q=` | `social/people.ts` `searchPeople` | Name contains `q` (2–60 characters, case-insensitive, LIKE wildcards dropped), ≤ 20, never yourself, never an inactive account. `PersonResult` = `{ id, display_name, avatar_url, bio, following }`. |
| `GET /people/:id` | `social/profile.ts` `readPersonProfile` | `{ person, is_self, following, follows_you, can_see, content }` — `content` ONLY when `can_see`, else `null`: `stats` (followers, following, sessions completed, last 30 days, `total_time_s`, `total_kg` — `social/stats.ts`), `best_lifts` (best estimated 1RM per exercise from the logs of the last 90 days, `server/ability/`), `abilities` (current values, never notes). Their sessions: `GET /people/:id/posts`. |
| `POST /people/:id/follow` · `DELETE /people/:id/follow` | `social/follow.ts` `requestFollow` / `unfollow` | 201 `{ user_id, following: "pending" }`; asking again = 200 with the current state; `cannot_follow_self`; unknown/inactive → `not_found`. DELETE cancels a request or unfollows (idempotent). |
| `GET /followers?status=` · `GET /following?status=` | `listFollowers` / `listFollowing` | `Follow` = `{ person, status, created_at, accepted_at }`, newest first, paginated. |
| `POST /followers/:id/accept` · `POST /followers/:id/decline` · `DELETE /followers/:id` | `acceptFollower` / `declineFollower` / `removeFollower` | Accept / decline a pending request (`not_found`, `details.reason: no_pending_request` when there is none) or remove a follower (idempotent). |
| `GET /notifications` · `GET /notifications/unread` · `POST /notifications/read` | `social/notifications.ts` | `{ requests: [{ person, requested_at }], items: Notification[] (≤ 50, newest first; a like / comment carries `post: { kind, workout_name, completed_at, excerpt, images, videos }` — which of your posts: a session by its workout and day, a free post by the start of its text, or by its `images` / `videos` counts when it has no text), unread }`; `{ unread }`; mark everything read. |

Tables (migration `20261126500002`): `follows` (one row per pair, `pending` → `accepted`, hard
delete) and `notifications` (`follow_request` · `follow_accepted` · `like` · `comment`), written
only through the RPCs `social_follow_request` / `social_follow_accept` / `social_follow_delete`
together with the follow. MCP tools: `search_people`, `get_person`, `follow_person`,
`unfollow_person`, `list_notifications`, `mark_notifications_read`, `accept_follow_request`,
`decline_follow_request`, `list_followers`, `list_following`, `remove_follower`, `get_profile`,
`update_profile` (the avatar upload and `GET /notifications/unread` are left out — §3.6).

#### 1.7.0, continued — the feed, likes, comments (social part 4)

Spec §5.5–5.7, §8.3. A **post** is the one beside a completed session (`kind: "session"`; its id
is the session id) or a free post (`kind: "free"`, below). Every
read and write goes through ONE rule — `visiblePosts()` (the RPC `social_visible_posts`, migration
`20261126500004`: the author, or an accepted follower of an active author, of a shared post — a
session post's session live and completed), behind `readFeed` / `readPost` / `loadVisiblePost()`; anything else is `not_found`,
never "exists but hidden". A post
never carries the secret `athlete_notes` (nor `rpe_session`). Same `sessions` scope (`feed`,
`posts` → `sessions` in `RESOURCE_BY_SEGMENT`).

| Route | Engine | Notes |
|---|---|---|
| `GET /feed?cursor=` | `social/posts.ts` `readFeed` | `{ data: { posts: Post[], next_cursor } }` — the posts of everybody who accepted you + your own, newest first (`published_at`, then id), 20 a page. `next_cursor` is opaque; pass it back as `cursor`; `null` at the end. A cursor we did not make → `validation_error` (`invalid_cursor`). |
| `GET /people/:id/posts?cursor=` | `readAuthorPosts` | One person's posts, same page shape; `not_found` unless they accepted you (or it is you). |
| `GET /posts/:id` | `readPost` | One `Post`: `kind`, `session_id`, `author`, `is_own`, `workout.name` (null for a free post), `program`, `description`, `completed_at` (null for a free post), `published_at`, `stats` { `duration_s` (training time: start to finish with every pause — over 30 min without a logged set — cut out, `social/stats.ts` `trainingSeconds`), `sets` (done, not skipped), `kg_lifted` (Σ reps × kg) } (null for a free post), `media` (signed URLs), `exercise_names`, `likes` { `count`, `liked_by_me` }, `comments` { `count` }. A corrected session's time is the original's. Your own free post also reads before it is shared (a draft). |
| `POST /posts/:id/like` · `DELETE /posts/:id/like` | `social/reactions.ts` `likePost` / `unlikePost` | `{ post_id, liked, likes }`; 201 when a like was added, 200 when it already was; DELETE is idempotent. The author gets a `like` notification (never for your own post; unlike removes it). |
| `GET /posts/:id/likes` | `listLikes` | `Person[]`, newest like first (paginated envelope). |
| `GET /posts/:id/comments` · `POST /posts/:id/comments` | `listComments` / `addComment` | Oldest first; each `Comment` = `{ id, post_id, author, body, created_at, can_delete }`. POST `{ body }` (trimmed, 1–500) → 201; `invalid_comment` as `validation_error`. The author gets a `comment` notification (with `comment_body` in `GET /notifications`). |
| `DELETE /posts/:id/comments/:commentId` | `deleteComment` | The comment's author or the post's author; soft delete; its notification goes. Somebody else's comment on somebody else's post → `forbidden`. |

A session post's description is edited on `PUT /sessions/:id/post` (the post's author, in their
own space). Tables (migration `20261126500001`): `posts`, `post_media`, `post_likes` (PK post +
person, hard delete) and `post_comments` (soft delete); likes and comments are written only through
the RPCs `social_post_like` / `social_post_unlike` / `social_comment_add` /
`social_comment_delete` together with their notification (migration `20261126500003`). The same
migration makes a correction (`session_complete` with `p_supersedes`) keep the post's place in the
feed and move its media, likes, comments and their notifications to the correction. MCP tools:
`get_feed`, `get_person_posts`, `get_post`, `like_post`, `unlike_post`, `list_likes`,
`list_comments`, `comment_on_post`, `delete_comment`. The GDPR export adds `likes` and `comments`.

#### 1.7.0, continued — free posts: a post without a session (§8.3)

Text and/or up to 10 images/videos, no workout. It is **not training**: it never counts in stats
(`GET /people/:id` `content.stats`), never shows in `GET /sessions`, has `workout`, `stats` and
`completed_at` null. It shows in the feed and on the profile like any post, with likes and
comments, under the same rule. Its author changes the text and the media and deletes it **for
real** (media, likes, comments and their notifications go with it). Engines: `server/social/post.ts`.
THE rule: once shared, a free post has text or at least one image/video (`post_needs_content`).

| Route | Engine | Notes |
|---|---|---|
| `POST /posts` | `createFreePost` | `{ "description" }` → 201 `{ data: Post }`, shared at once (text required — `validation_error`, `post_needs_content`). With images/videos: `{ "draft": true, "description"? }` → an unshared draft (`published_at: null`, only you see it). A draft never shared is thrown away with its files once it is a day old (swept when you write your next post — draft or not). Delete a draft you give up on (`DELETE /posts/:id`) rather than leaving it to the sweep. |
| `POST /posts/:id/media?kind=image\|video` · `PUT /posts/:id/media/:mediaId/poster` · `DELETE /posts/:id/media/:mediaId` | `addFreePostMedia` / `setFreePostMediaPoster` / `removeFreePostMedia` | Raw bytes, the same files and caps as a session's media (no `exercise_id`). A shared post without text keeps its last item (`resource_conflict`, `post_needs_content`). |
| `POST /posts/:id/publish` | `publishFreePost` | Share the draft, optionally `{ "description" }` as its final text; needs text or media (`resource_conflict`, `post_needs_content`). |
| `PATCH /posts/:id` | `updateFreePost` | `{ "description"?, "media"? }`, at least one. `media` is the whole list after the change, in order (≤ 10, distinct; more → `resource_conflict`, `media_limit_reached`): ids of the post's own media (one left out is deleted, files and all) and/or of media you uploaded onto one of your own unshared drafts — they move onto this post, so a new file is never seen before the change lands (the app's edit sheet does exactly this). Any other id → `validation_error` (`invalid_media`). Everything lands in one transaction or nothing does, so the same body can simply be sent again. A shared post keeps text or at least one item (`post_needs_content`). A session's post → `resource_conflict` (`not_a_free_post`) — use `PUT /sessions/:id/post`. |
| `DELETE /posts/:id` | `deleteFreePost` | `{ data: { id, deleted: true } }` — the one hard delete of the API (every other `DELETE` is soft); a session's post cannot be deleted (`not_a_free_post`). An upload racing the delete fails instead of leaving a file behind. |

Anybody else's post, or a missing one → `not_found`. Writes need `sessions:write`. MCP tools:
`create_post` (text only — images and videos are added in the app), `edit_post`, `delete_post`.
The GDPR export's `posts` lists both kinds (`kind`, `session_id`, `published_at`), drafts included.

### 3.3i Version 1.8.0 — the history of abilities (2026-11-26, additive)

Erik, 2026-11-26: an ability had one current value and a change overwrote it, so progress over
time could not be shown. From migration `20261126500005` every change is kept.

| Route | Engine | What it does |
|---|---|---|
| `GET /abilities/history` | `server/ability/history.ts` `readAbilityHistory` | Every value the key owner's abilities have had, newest first, in the page envelope: `{ metric, exercise_id, exercise_name, value, source, basis, measured_on, note, recorded_at }` — `value: null` = removed. `?metric=` (one of the six), `?exercise_id=` (the max in one lift); a bad filter is `validation_error` (`invalid_metric` / `invalid_exercise`). Self-only, scope `sessions` like every ability route. MCP tool: `get_ability_history` |

The rows are written by the database (trigger `athlete_abilities_record_history`, in the same
statement as the change), so the app, v1 and MCP writes are all recorded without a second write
path. An unchanged re-save adds nothing; a cascade (account / space / exercise deleted) is not
recorded as a removal. The estimated max from the logs is still calculated on read and not in the
history.


### 3.3j Version 1.9.0 — reviews and the program feed (2026-11-27, additive)

Erik, 2026-11-27: every program in the Program feed with Visa innehåll and Följ, ratings 1–5 with
a count and reviews, and a filter (friends, mine, best rated, category). Spec
`docs/superpowers/specs/2026-11-27-program-feed-reviews-design.md`; migration `20261127500001`.

| Route | Engine | What it does |
|---|---|---|
| `GET /explore/programs` (changed) | `server/explore/read.ts` `listExplorePrograms` | Each program now carries `rating: { average, count }` and its maker as a person (`creator.user_id`, `creator.avatar_url`). New `?scope=friends` (only people who accepted you as a follower) and `?sort=rating` (best average first, then most ratings, unrated last); `?category=` now matches without regard to case. A bad scope/sort is `validation_error`. |
| `GET /explore/categories` | `listExploreCategories` | The categories in use among public programs, most used first: `[{ name, count }]`. MCP: `list_program_categories` |
| `GET /explore/programs/:id/reviews` | `server/review/engine.ts` `listReviews` | `{ rating, mine, can_review, reason, items }` — `reason` is `own_program` or `not_followed` when you may not review. MCP: `get_program_reviews` |
| `PUT /explore/programs/:id/reviews/mine` | `upsertReview` | `{ rating: 1–5, body?: ≤ 1000 }` — 201 the first time, 200 after. Only for a program you follow or have followed (a copy of it was made for you), never your own: `forbidden` with `details.reason`. Reviews are public. MCP: `review_program` |
| `DELETE /explore/programs/:id/reviews/mine` | `removeReview` | Idempotent: `{ removed, rating }`. MCP: `remove_program_review` |
| `GET /programs/:id/content` | `readOwnProgramContent` | One of your programs in full, any visibility — the same shape as a public program plus `visibility`, `source_program_id` and `source_creator`; a copy carries the rating of its source. MCP: `get_program_content` |

Scope: everything under `/explore` is the `programs` resource, so writing a review needs
`programs:write` (or `write`). The average and count are calculated on read, never stored.
### 3.3k Version 1.10.0 — an exercise's image and video (2026-11-27, additive)

Erik, 2026-11-27: Sara's demo clips go onto the shared exercise list, uploaded with his key. The app
could already set an exercise's image and video; the open API could not.

| Route | Engine | What it does |
|---|---|---|
| `PUT /exercises/:id/media/:kind` | `server/exercise/media.ts` `setExerciseMedia` | The raw file bytes as the body; `kind` = `image` (JPEG/PNG/WebP ≤ 8 MB — the still shown before the video plays) or `video` (MP4/MOV/WebM ≤ 50 MB, identified by its bytes). Replaces the previous one of that kind and answers the exercise. Only the account that added the exercise: `role_denied`, `details.reason: not_your_exercise`. |
| `DELETE /exercises/:id/media/:kind` | same | Removes one kind (and its stored object). Idempotent. |

`setExerciseMedia` is the one entry for both the app route (`PUT/DELETE /api/exercises/:orgId/:id/media/:kind`)
and `/api/v1`. Scope: `exercises:write` (or `write`). No MCP tool: a tool call carries JSON, not file bytes.

### 3.3l Version 1.11.0 — languages and logged sessions (2026-12-16, additive)

The owner's list of 2026-12-16 (§1 languages, §2 logged sessions).

| Route | Engine | What it does |
|---|---|---|
| `GET /exercises/names` | `server/exercise/translations.ts` `listExerciseNames` | Every live exercise's name in every language it has: `{ id: { sv, en?, fi?, … } }`. Swedish is the original (the exercise's `name`); a client shows the reader's language, else English, else Swedish. |
| `PUT /exercises/:id/translations/:lang` | `setExerciseTranslation` | `{ name, description? }` in one language (`lang` = a 2–3 letter code, not `sv`: the Swedish name is the exercise's own `name`, changed with `PATCH`). Any account may translate — the list is shared. At most 30 languages per exercise. MCP: `translate_exercise`. |
| `DELETE /exercises/:id/translations/:lang` | `removeExerciseTranslation` | Removes one language. |
| `PATCH /sessions/:id` | `server/session/notes.ts` `updateSessionNotes` | `{ athlete_notes?, rpe_session? }` changed directly on your session — no correction; the sets and the date stay. MCP: `update_session_notes`. |
| `DELETE /sessions/:id` | `server/session/remove.ts` `deleteSession` | Soft-deletes a finished or abandoned session: it stops counting in statistics, the feed and the estimated max at once. A session in progress → `resource_conflict` `session_in_progress` (abandon it). MCP: `delete_session`. |
| `POST /sessions/:id/restore` | `restoreSession` | Undoes the delete. Since 1.17.0 a session that was never finished comes back in progress (§3.3u). A session a correction replaced → `resource_conflict` `session_replaced`. MCP: `restore_session`. |
| `GET /sessions/deleted` | `listDeletedSessions` | Your deleted sessions, newest first. MCP: `list_deleted_sessions`. |

Also: `Exercise.translations` (read and write; `name_en` stays, now the English entry of
`translations`), the profile's `locale` accepts any language code, and a correction keeps the
original's `started_at` and `completed_at` (it used to take the day it was corrected). `POST /sessions?date=YYYY-MM-DD` (import) dates the session that day — it used to ignore `date`. Error
answers from these engines carry a sentence that says what to do instead.

**What a person writes, in every language (same day, additive).** `Workout`, `Program` and a
program day (`ProgramDay`, and a day's `workout` embed) carry `translations`
`{ "<code>": { name, description? } }` — read on every workout/program/explore answer, written on
create, `PATCH` and `PUT …/days` (a day's label is its `name`; a day sent without `translations`
loses them, the same as any other field of a replaced day). The object's `name` / `description`
stay the original (Swedish); a reader sees their language, else English, else the original.
Following a program copies the translations with it; a session post's `workout` / `program` carry
the translations of the workout and the program it was trained from. The app reads its own
space's names in one call, `GET /api/names/:orgId` (in-app only, `server/names/read.ts`), and
fills missing names from the repo file `scripts/translations/*.json` with
`scripts/translations/apply.mjs` (through this API, never overwriting).

### 3.3m Connect your AI from the phone (2026-12-16 — in-app only, no `/api/v1` change)

The owner's list of 2026-12-16 (§11): the page **"Koppla din AI"** (`/o/:orgId/train/connect`,
the Konto sheet on the phone, the sidebar footer on the computer) makes a **connect link** — the
ready-made MCP address `<origin>/api/v1/mcp/<key>` (§3.6) — with one tap, and copies it again any
day.

- A connect link is an `api_keys` row with `kind = 'connect_link'`, minted by the ONE engine
  `server/api-keys/mint.ts` (`createConnectLink` / `getConnectLink` / `deleteConnectLink`): full
  access (`read` + `write`, like "Full access" on the desktop page), label "Koppla din AI", no
  expiry. **One link per AI** (since 2026-12-17, migration `20261218000005`): each has its own
  name (optional, default "Koppla din AI"); a new link never touches the others; "Radera" on a link
  revokes that one (it answers 404 on the MCP endpoint at once).
  Keys made on the desktop page (`kind = 'key'`) are never touched; the link shows up in the
  desktop key list as metadata and can be revoked there too.
- In-app routes (JWT, `requireMembership`, the caller's OWN links only): `GET` / `POST
  /api/api-keys/:orgId/connect-links` (`{ label? }`), `DELETE /api/api-keys/:orgId/connect-links/:keyId`.
  The raw keys are returned only to their signed-in owner.
- **Not in `/api/v1` or MCP, on purpose:** key management was never part of the open API (§3.5 —
  keys are made in the app), and an AI that holds a key has no use for reading or rotating the
  link it is connected through — rotating it would cut itself off. API keys are confined to
  `/api/v1`, so no key can reach these routes.
- **Security, later (owner: "Säkerhet, skitsamma. Det tar vi sista vi gör.").** The raw key of a
  live link is kept as plain text in `api_keys.raw_key` (cleared on revoke by a trigger), so it can
  be copied again. The later step: encrypt it with a key held outside the database (a Worker
  secret), keep it out of logs, and — better — OAuth login from the AI app, so everybody pastes the
  same address and no secret lives in a link. Nothing here blocks that: the bare `/api/v1/mcp`
  endpoint and the `/.well-known/*` OAuth probes stay as they are (§3.6), and the connect link is
  only one `kind` of key.

### 3.3n 1.12.0 — compact lists, the API description in parts, errors that help (2026-12-17, additive)

The owner's list of 2026-12-16 (§8 exercises, §9 API for AI): the exercise list (200 at a time)
and `openapi.json` were too large for one MCP answer (`TOOL_RESULT_MAX_CHARS` = 140 000), and an
error said what was wrong but not what to do. No new route — new query parameters on two existing
ones and one new field on every error. `V1_VERSION` is 1.12.0 (merged with §3.3o).

| Route | Engine | What it does |
|---|---|---|
| `GET /exercises?view=compact` (+ `lang`) | `server/exercise/read.ts` `listExercises` → `toExerciseCompact` | Each exercise as `ExerciseCompact` `{ id, name, movement_pattern, load_type, equipment }` — ~140 characters a row against ~590 (locally; more in prod, where Sara's exercises carry descriptions), so a page of 200 is ~28 000 characters. `lang` (e.g. `en`, `fi`) names each exercise in that language, else English, else the Swedish original. Default `view=full` is unchanged. Unknown `view` / `lang` → `validation_error` (`invalid_view` / `invalid_language`). |
| `GET /exercises?has_video=false` / `true` | `listExercises` (`has_video`) | `false` = only exercises without a video (no uploaded clip and no `video_url`), in the order to film them: `VIDEO_PRIORITY` first (`planka`, `armhavningar`), then by how many workout rows use the exercise, then by name. `true` = only those with one. Also on the in-app list (`GET /api/exercises/:orgId?has_video=`, the "Demovideo" filter on Övningar). Anything else → `validation_error` `invalid_has_video` (in-app: no filter). |
| `GET /openapi.json?view=index` | `server/api-v1/openapi.ts` `buildOpenApiIndex` | A table of contents, ~16 000 characters: `{ version, how_to_read, tags: [{ name, endpoints: [{ method, path, summary }] }] }`, the summary cut to its first sentence (≤ 140 characters). |
| `GET /openapi.json?tag=<tag>` / `?path=<path>` | `openApiPart` | One part of the document: the paths of one tag (the first path segment, e.g. `sessions`) and/or one path (`/sessions/{id}/complete`, or written as a route, `/sessions/:id/complete`), with only the component schemas those paths reach — a valid OpenAPI 3.1 document. The whole document is ~340 000 characters; the largest tag part (`sessions`) ~69 000, the largest path part ~30 000. Unknown tag / path → `validation_error` `invalid_tag` / `invalid_path` (the message lists the tags). Without parameters: the whole document, as before. |

**Errors that help.** Every error body carries `hint` — what to do instead, in words an AI can act
on (which endpoint to call, which value to send): the hint for `details.reason` when
`REASON_HINTS` has one (`invalid_exercise`, `invalid_prescription`, `session_in_progress`,
`mode_locked`, `program_in_use`, `not_your_exercise`, `plan_changed`, …), else the hint for the
`code` (`ERROR_CODE_HINTS`, typed so a new code without a hint does not compile). The envelope is
now `{ error, code, message, hint, details?, request_id }`; nothing was removed or renamed. A tool
call that fails answers the same body (MCP: `isError`), and a missing tool argument says what to
give ("Missing argument: workout_id. Give it: The workout.").

**MCP.** `get_api_description` = `GET /openapi.json` with `view` / `tag` / `path`.
`search_exercises` takes `view`, `lang` and `has_video` (its default answer is unchanged). The
"too large for one tool result" answer points at both. The integration prompt and the MCP
instructions say all three.

**Exercises added** (migration `20261217300001_more_shared_exercises.sql`, data only): Burpees,
Thrusters, Wall balls, Double unders, Toes-to-bar, Pull-ups, Bänkpress (barbell), Löpning,
Roddmaskin, Cykel — each inserted only when no live shared exercise has that name, with English
and Finnish in `translations` and fixed ids so its Down block removes exactly these rows (and only
when nothing uses them).

### 3.3o 1.12.0 — abilities you approve, tests, requirement profiles, sharing (2026-12-17, additive)

The owner's list of 2026-12-16 (§2–7). All additive; one behaviour change, stated plainly:
**the kilos of a percent-based set now come from an approved max only** (an entered max, a test,
or an estimate the person said yes to). The estimate from the logs is still in `GET /abilities`
(`estimated`, `effective_one_rm_kg` kept for 1.4.0 readers) but is no longer used by itself; the
new `in_use_one_rm_kg` is the max in use, and `suggestion.reason` may be `no_max_yet`.

| Route | Engine | What it does |
|---|---|---|
| `GET /abilities/catalog` | `server/ability/catalog.ts` | Every ability described once: category, kind (intensity / guide / body), storage, unit, better, sided, `texts {lang:{name,instructions}}`, `retest_weeks`, `is_standard`; `current` null = never measured. |
| `GET`/`POST /abilities/tests`, `DELETE /abilities/tests/:id`, `POST …/:id/restore`, `POST /abilities/tests/own` | `server/ability/tests.ts` | A test result `{ability, value}` or `{ability, left, right}`; range-checked with the range in the message; an ability stored as one value (max HR, FTP, a lift's max) is set directly. Every result kept (soft delete). Own tests are private. |
| `GET /abilities/questions`, `GET /sessions/:id/questions`, `POST /sessions/:id/questions/:exercise_id` | `server/ability/questions.ts` | The questions after a session: `over` (> 10 % at once; 2.5–10 % only after two sessions in a row), `first_max`, `under` (every planned set ≥ 10 % under the plan; "lower" only after 3 in a row, "lighter start" after > 21 days' break). At most one per exercise and session, never again once answered; test sessions raise none. |
| `PATCH /sessions/:id` `{is_test}` | `server/session/notes.ts` | A test run: kept, never counted in statistics, the estimate, the questions or the feed. `is_test` on every Session. |
| `GET`/`POST /requirement-profiles`, `GET`/`PATCH`/`DELETE /requirement-profiles/:id`, `PUT …/:id/items`, `POST …/:id/copy`, `GET …/:id/gap?level=` | `server/ability/profiles.ts` | Requirement profiles (the app's — Puckelpist, Klättring, draft targets — and your own) and the gap: approved values only, the weaker side of a sided test, × body weight for lifts, "not tested" never zero, `focus` = the three biggest weighted gaps; `note: physical_prerequisites_not_skill`. |
| `PATCH /profile` `{sharing}`, `GET /people/:id` | `server/social/sharing.ts`, `server/social/profile.ts` | Sharing item by item — `body_weight` (default private), `abilities`, `stats` (followers), `sessions` (private) — each private / followers / public. Something not shared is null, as if never entered; `content.stats` may be null; `content.sessions_shared`. |
| `GET /people/:id/sessions`, `GET /people/:id/sessions/:session_id` | `server/social/person-sessions.ts` | Another person's completed sessions set by set when they share sessions with you — never the note, the per-set notes, the post or the media. |

**The check at the set:** `PUT /sessions/:id/rows/:position/sets/:setNumber` with kilos far from both the plan and the max (over 1.8 × the larger, or under a fifth of the smaller; over 500 kg with neither) answers `409 resource_conflict` with `details.reason: weight_unlikely` once — ask the person, then send the set again with `"confirmed": true`.

MCP: `get_ability_catalog`, `record_test`, `list_test_results`, `delete_test_result`,
`get_ability_questions`, `answer_ability_question`, `list_requirement_profiles`,
`get_requirement_profile`, `get_requirement_gap`, `create_requirement_profile`,
`copy_requirement_profile`, `set_requirement_items`, `list_person_sessions`,
`get_person_session`; `update_session_notes` takes `is_test`, `update_profile` takes `sharing`.
Tables: `ability_catalog`, `ability_test_results`, `ability_questions`, `requirement_profiles`,
`requirement_profile_items`, `user_profiles.sharing`, `workout_sessions.is_test` (migrations
`20261217000001`–`0002`, each with a Down block).

### 3.3p 1.12.0 — the session player never stops you (2026-12-17, additive)

The owner's list of 2026-12-16 §10: from every state of a session there is a way on, and an agent
has the same ways as the phone. The player's states and their ways out are in
[`SESSION-PLAYER-STATES.md`](SESSION-PLAYER-STATES.md). `V1_VERSION` is not bumped by this track.

| Route | Engine | What it does |
|---|---|---|
| `POST /sessions/:id/rows/:position/skip-rest` | `server/session/log.ts` `skipRest` | Marks every planned set of the row that is not logged yet as `skipped` (never `done`); what is logged stays. `{ "block": true }` covers the row's whole superset / circuit ("end the circuit after round 3 of 5"). Idempotent. `?view=compact` as on `log-set`. MCP: `skip_rest_of_exercise`. |
| `PUT /sessions/:id/order` | `server/session/adjust.ts` `reorderSession` | `{ "order": [positions] }` — a permutation of the snapshot's positions, the person's own order for this session ("do this exercise later"); `null` goes back to the plan's. The coach script plays blocks in that order (`buildCoachScript(rows, …, order)`); the session's `row_order` says it. MCP: `reorder_session`. |
| `PUT /sessions/:id/rows/:position/exercise` | `swapExercise` | `{ "exercise_id": "<shared exercise>" }` swaps the row's exercise for this session only (the machine is taken); the row says `swapped_from` (the planned one). `null` or the planned id undoes it. Sets logged after the swap are logged against the new exercise; one logged before keeps its own, also when it is changed. The planned kilos do not come along (1.17.0). MCP: `swap_exercise`. |
| `POST /sessions/:id/discard` | `server/session/status.ts` `discardSession` | Throws an open session away: abandoned and soft-deleted in one statement (its logs kept, restorable with `POST /sessions/:id/restore`); its draft post goes. `→ { data: { id, deleted: true } }`. MCP: `discard_session`. |

Also: completing a session that stood open for hours (more than 4 h from the start to its first set,
or from its last set to the finish) dates it by its sets — `started_at` = the first set minus its
work, `completed_at` = the last set — instead of the moment it was closed
(`server/session/times.ts` `finishTimes`). Sets marked `skipped` never feed the estimated max and
never make the system suggest a lower ability.

### 3.3r 1.14.0 — own zones (2026-12-17, additive)

- `PUT /abilities/zones/{zone}` (zone 1–5) `{ bpm?, watts?, pace_s_per_km? }`, each `{ min, max }`
  (the person's own range — bpm 30–250, watts 1–2000, pace 60–1200 s/km with `min` = the fast end)
  or `null` (back to the range worked out from max heart rate / FTP / threshold pace); a measure left
  out is unchanged. `DELETE /abilities/zones/{zone}` resets the whole zone. Both answer `Abilities`.
- `GET /abilities` `zones[].own` = `{ bpm, watts, pace_s_per_km }` booleans: which ranges are set by
  hand. Every guide uses the own range wherever it used the worked-out one; a session freezes it at
  start (`snapshot.abilities.own_zones`). Errors: `invalid_zone`, `invalid_body`, `invalid_range`.
- MCP: `set_own_zone`, `reset_own_zone`. One engine: `server/ability/zones-own.ts`.

### 3.3q 1.13.0 — skip a question after a session (2026-12-17, additive)

`POST /sessions/:id/questions/:exercise_id` takes `{ "answer": "skip" }` besides the question's own
`options`: the person does not want to answer. The question closes like any answer and nothing
changes (a skipped first max is not asked again within 30 days, like `keep`). `skip` is never listed
in `options` — it is always allowed. Migration `20261218000004` widens the answer CHECK. MCP:
`answer_ability_question` says so. `V1_VERSION` is 1.13.0.

### 3.3s 1.15.0 — a clock around a block: for time, AMRAP, EMOM (2026-12-23, additive)

Design: `docs/superpowers/specs/2026-12-23-wod-formats-design.md`. A block is the rows that share a `superset_group` (one row is enough).

- **Write** `blocks` with the workout or with its rows (`POST /workouts`, `PUT /workouts/:id/rows` as
  `{ rows, blocks }`): `{ "A": { "format": "for_time", "time_cap_s": 1200 } }`,
  `{ "format": "amrap", "duration_s": 720, "windows"?, "rest_s"? }`, `{ "format": "emom", "every_s": 60, "alternate"? }`;
  all take `effort_percent`, `goal` (≤ 120) and `versions` (`elite` / `rx` / `scaled` / `beginner`, written out).
  The rounds are the rows' sets. Rows sent without `blocks` keep the formats whose letter is still used;
  `{ "A": null }` takes one away. Error: `invalid_blocks`.
- **Prescription**: `calories`; `max: "reps" | "calories" | "distance_m"` (alone, with `time_s`, or "5+" as
  `reps` + `max: "reps"`); `women: { kg?, reps?, … }` for "60/42.5 kg"; `once: "start" | "end"` on a row.
- **Read** `coach.blocks[]` = `{ group, positions, steps, format, rounds, phases[], clock_s }` — play the phases.
- **Log** one result per block, not its sets: `PUT /sessions/:id/blocks/:group/result` (`time_s`, or `capped: true`
  + `rounds` / `reps`; AMRAP `rounds` + `reps`, `windows[]` or `amounts`; EMOM `rounds`; optional `weights`, `level`,
  `variant`, `splits_s`, `note`). The server writes the set logs. `DELETE` takes result and sets away.
- MCP: `record_block_result`, `remove_block_result`. Migration `20261223000001`.

### 3.3t 1.16.0 — every text of a workout in every language (2026-12-23, additive)

Names and descriptions have had `translations` since 1.11.0. The texts without a name of their own
now have a field beside them, `{ "en": "…", "fi": "…" }` (Swedish is the original and is refused as
a key; an empty text removes that language; needs the original): `goal_translations` on a block,
`text_translations` on each of its `versions` and on a `free` load, `notes_translations` on a
prescription. Errors: `invalid_blocks`, `invalid_text_translations`. They live inside `blocks` and
`prescription`, so following a program copies them and a session freezes them; a session's
`snapshot.workout` also carries the workout's `translations`. Reading order everywhere: the reader's
language → English → the original (`pickText`, `app/src/lib/content-name.ts`). The builder keeps a
translation as long as its original is unchanged and drops it when the words change. No migration.

### 3.3u 1.17.0 — supersets in words, start over, one program at a time (2026-12-23, additive)

Design: `docs/superpowers/specs/2026-12-23-supersets-one-program-design.md`. No route is removed or
renamed and no field goes away; what behaves differently is listed under "Changed behaviour".

**Supersets.** The rows of a superset stand one after another with exactly the same `superset_group`.
`rest_s` on a row is the rest before the next exercise (`0` = straight on), on the LAST row the rest
after each round, and `rest_s` on one set (0–1800) counts for that set only. So "straight on, 60 s
after round 1, 5 min after round 2" is `rest_s: 0` on the first row and, on the last,
`rest_s: 60` with `rest_s: 300` on set 2.

- **`coach.plays`** — `[{ positions: number[], text: string }]`, one per block in order, built from
  the coach steps (`server/coach/plays.ts`): `3 rounds: 3 reps Front squat → straight on → 3 reps Back
  squat → rest 60 s (round 2: 300 s)`. On every workout and session that carries `coach`. English;
  exercise names as they are; seconds.
- **`coach.warnings[].code`**, three more: `superset_alone` (a letter only one row has, e.g. A1 and
  A2), `superset_split` (rows of one letter with other rows between them), `rest_ignored` (a rest on any row
  of a block with a format, where the clock decides — once per block; send `blocks: { "A": null }` for an ordinary
  superset). A rest between the exercises of a superset is a normal choice and never a warning.
- **A refused row says where**: `message` = `rows[2].prescription.sets[1].reps: a whole number, 1–999.`
  The codes in `details.reason` are the same.
- **`hint`** for `invalid_superset_group`, `invalid_day`, `invalid_day_shape`, `invalid_week`,
  `invalid_weekday`, `invalid_length_weeks`, `is_correction`, `session_replaced`; `already_assigned`
  and `not_active` name resume.

**New routes** (the engines the app uses, the scopes of their neighbours):

| Route | Engine | What |
|---|---|---|
| `POST /sessions/:id/restart` | `server/session/restart.ts` `restartSession` | Starts the session in progress over: 201 + a NEW session (new id, no logs, no swaps, the plan's order) for the same plan item, with the snapshot built from the workout as it is now. The old one is thrown away as by discard. 409 `not_in_progress`, `is_correction`; a second call with the old id is 404. MCP: `restart_session`. |
| `GET /favorites/programs` | `server/favorites/programs.ts` `listMyProgramFavorites` | `{ program_id, created_at, own, program }` (the program as in `/explore/programs`), by name, paged. One that is no longer public, or was deleted, drops out. MCP: `list_favorite_programs`. |
| `PUT`/`DELETE /favorites/programs/:id` | `addProgramFavorite` / `removeProgramFavorite` | Your own program or a public one, without following it. Idempotent; `→ { data: { program_id, favorite } }`. `PUT` on anything else: 404. Scope `workouts:write`, like the workout favourites. MCP: `favorite_program`, `unfavorite_program`. |

**New fields.** Assignment: `paused_at`; `paused_assignments: [{ id, program_id, program_name }]` in the
answer of create and resume (`[]` = nothing was paused), and in the answer of
`POST /explore/programs/:id/follow`; `open_session_id` (uuid or null) in the answer of cancel and
complete. Session: `previous[exercise_id].by_row` when the exercise is in several rows.
`coach.steps[].guide.from.one_rm_kg.lighter_start`. The schema now also has
`exercises[].in_use_one_rm_kg` and the reason `no_max_yet` (sent since 1.12.0), and `blocks` takes
`null` per letter on write (accepted since 1.15.0).

**Changed behaviour:**

- **A person follows one program at a time.** Beginning (`POST /assignments`, follow) or resuming a
  program pauses the active one in the same transaction. Before, several could be active at once. 409
  `already_assigned` still answers for a program that is active or paused, and then nothing is paused.
- **Resume moves a weekly plan** forward by the whole weeks the pause lasted; what was late before it
  is still late. The weeks count from the first required session that was not late when the pause
  began, so it lands in the week of the resume: pausing after the week's last session loses nothing.
  A sequence program never moves. Before, everything from the pause was overdue.
- **`PATCH /assignments/:id { start_date }` moves the planned items** of a weekly program by the whole
  weeks between the two start weeks.
- **`start_date` left out** is today, or the coming Monday when a weekly program has a required
  workout in week 1 on a weekday that has passed. `?date=` on follow is the caller's today, not the start.
- **`POST /sessions/:id/restore` of a session that was never finished** (discarded or abandoned) brings it
  back `in_progress`; before, it came back abandoned and could not be continued. 409
  `session_in_progress` with `details.session_id` while another session is open.
- **`GET …/plan`**: an old rest day no longer stands as `next` (it stays in `upcoming`); an item's
  `session_id` is null while its session is deleted; editing a program never finishes the plan.
- **A rest day** may be just `{ "workout_id": null }`: it is stored with the label "Vila". `{}` is
  still 400 `invalid_day`.
- **Rests in rounds of different length**: when a round ends on an earlier row, because the last row
  has no set in it, the rest after the round is still the last row's (unless the set that ends the
  round has its own `rest_s`).
- **A swap leaves the planned kilos behind**: on a swapped row every `kg` load reads `{ "kind": "free" }`
  (and `women.kg` is gone), so `{}` stores no kilos and `weight_unlikely` compares with the new
  exercise's own max only. Undoing the swap brings them back. A set logged before a swap (or before it
  was undone) stays in the exercise it was done in when it is changed.
- **`rest_after_s` of `?view=compact`** passes the sets of the round that are already answered: when the
  last exercise of a superset was skipped, the rest after the round is still answered.
- **`amounts` in an amrap with windows and a finisher** may have a place for every window (`null` = not
  reached). A list of only the sets that were done works as before.
- **`POST …/plan/items` with a finished item as `after_item_id`** and the same workout puts that item
  back with its label, note and `is_optional`.
- A correction keeps the original's `is_test`; a swapped-in exercise gets the person's own kilos; a
  back-off set (`percent_top_set`) has no `guide` until the top set is known; the questions after a
  session never compare with an exercise that was swapped away.

**MCP.** No tool schema contains a `$ref` any more (the fields of `blocks` were invisible to a client).
`create_workout` and `replace_workout_rows` show the superset above; `replace_program_days`,
`remove_exercise_max`, `restore_session`, `start_session` and `follow_program` say what really happens.
Migrations `20261224000001`–`0004`.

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

**Tools** (100 incl. `api_request`; the list below is not complete, the later ones are named in the section of their version, §3.3j–§3.3u): `whoami`, `get_guide`, `get_onboarding`, `get_abilities`, `get_ability_history`, `set_ability`,
`set_exercise_max`, `remove_ability`, `remove_exercise_max`, `search_exercises`, `add_exercise`,
`list_workouts`, `get_workout`, `create_workout`, `replace_workout_rows`, `list_programs`,
`get_program`, `create_program`, `replace_program_days`, `set_program_visibility`,
`explore_programs`, `get_public_program`, `follow_program`, `list_assignments`, `get_plan`,
`list_sessions`, `get_session`, `get_current_session`, `start_session`, `log_set`,
`remove_set_log`, `complete_session`, `abandon_session`, `import_session`, `correct_session`,
`update_session_notes`, `delete_session`, `restore_session`, `list_deleted_sessions`,
`get_exercise_names`, `translate_exercise`, `set_session_description`, `get_api_description` (1.12.0); the social routes (§3.3h): `search_people`, `get_person`,
`follow_person`, `unfollow_person`, `list_notifications`, `mark_notifications_read`,
`accept_follow_request`, `decline_follow_request`, `list_followers`, `list_following`,
`remove_follower`, `get_profile`, `update_profile`, `get_feed`, `get_person_posts`, `get_post`,
`like_post`, `unlike_post`, `list_likes`, `list_comments`, `comment_on_post`, `delete_comment` —
and the generic **`api_request { method, path, query?, body? }`**, so nothing the API can do is
out of reach. Left out as tools on purpose, reachable through `api_request`:
`GET /notifications/unread` (`list_notifications` already carries `unread`) and
`PUT`/`DELETE /profile/avatar` (raw image bytes — the picture is chosen in the app), like the
other raw-byte uploads (`POST /sessions/:id/media`, `PUT …/poster`).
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
- 1.8.0 (`tests/integration/ability-history.test.ts`): set / changed / removed are rows, an
  unchanged re-save is not; filters, paging, own rows only; append-only (no UPDATE/DELETE); the
  account delete cascades it (`user-delete-cascade.test.ts`).
- 1.5.0 (`tests/integration/api-v1-abilities.test.ts`): correct → logs, note and rating copied;
  one at a time; an open session cannot be corrected; complete with only a new note keeps the
  rating and replaces the original; `null` clears.
- 1.6.0 (`tests/unit/plan-next.test.ts`, `tests/integration/plan.test.ts`): `optional_now` holds
  only the bonus items of the week of `?date` (plus undated); `optional` keeps them all.
- 1.7.0 (`tests/integration/session-posts-media.test.ts`): media upload (raw bytes, idempotent
  replay, 415 → `validation_error`), post on complete / import, `PUT …/post` before and after
  completion, delete; the app routes with every refusal, the 10-per-session limit, a correction
  keeping the description and the media, the GDPR export.
- 1.7.0 social part 3 (`tests/integration/social-follows.test.ts`): bio + avatar, search, THE rule
  (no content before acceptance, one way only), request / decline / accept / remove / cancel and
  their notifications, mark read, inactive accounts, the DB constraints, the GDPR export, and the
  same flow over `/api/v1` with a key.
- 1.7.0 social part 4 (`tests/integration/social-feed.test.ts`, `tests/unit/social-feed.test.ts`):
  the feed card (stats, never the secret note), THE rule on every read and write (a pending
  follower gets 404), likes (idempotent, one notification, unlike removes it), comments (add,
  list, delete by either author, soft, notification with the text), profile content (totals, best
  estimated 1RM, abilities without notes, the sessions as posts), cursor pages of 20 with a tie on
  `created_at`, a correction keeping likes and comments, the same over `/api/v1` with a key and
  scope enforcement, and the GDPR export.
- 1.17.0 (`tests/integration/mcp.test.ts`, `tests/integration/api-v1-open.test.ts`,
  `tests/unit/mcp.test.ts`, `tests/unit/api-v1-prompt.test.ts`): a superset through MCP with rests
  0 / 60 / 0 / 300 read back as `plays` and steps; the guide's examples are accepted as written and
  play as the guide says; restart, restore with another session open, one program at a time,
  favourite programs; no tool schema has a `$ref`.
- MCP (`tests/unit/mcp.test.ts`, `tests/integration/mcp.test.ts`): real JSON-RPC messages through
  the Worker entry — initialize → tools/list → a read tool, a write tool, the generic tool; both
  eras; a wrong key (401 on the header, 404 in the URL); an unknown method; a notification; scopes
  enforced on the request a tool becomes; the audit rows carry `/api/v1/…` paths; every curated
  tool is a `V1_ROUTES` route.
