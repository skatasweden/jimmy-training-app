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
(`GET /me`, `GET /openapi.json`, `GET /prompt`) are open to any valid key.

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

Not in v1 yet: uploading images/videos (covers, exercise media — set `video_url` instead) and
logging a session set by set while it is in progress (`POST /sessions` imports a finished one).
A remote MCP endpoint over the same engines, so Claude.ai chat can use the API as a connector, is
the natural next step.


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

Not in v1 (app only, as before): logging a session set by set — the app's
`PUT/DELETE /api/sessions/:orgId/:sessionId/rows/:position/sets/:setNumber`. `POST /sessions` still
imports a completed session.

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

---

## 4. Tests required (Definition of Done for slice 8)

- Auth branch: valid / revoked / expired / wrong-org / membership-lost keys.
- Confinement: `fs_live_` on `/api/exercises` (in-app route) → 401/403.
- Scope: read key on POST → 403 `scope_denied`; granular scope enforced per resource.
- Cross-org: key of org A cannot read/write org B resources by id (404 uniform).
- Athlete key: cannot read another athlete's sessions.
- OpenAPI ↔ `V1_ROUTES` parity test; lifecycle validator test.
- Idempotency replay test.
