# Jimmy Training App

Web-based training platform: an elite coach (Jimmy) builds exercises, workouts and programs in a
web dashboard; athletes follow a program and log their training in a super-simple, clean interface.

**This project is a deliberate sibling of keyholder** (the Swedish accounting system in
`redovisnings-core-functions`, production at keyholder.dev). Same tech stack, same providers, same
architecture rules, same security posture, same API/key model, same team workflow. Where keyholder
says *company / voucher / account / report*, this project says *organization / session log /
exercise / progress report*. When a rule below feels terse, the fuller keyholder rationale applies —
the two codebases are meant to be built the same way. See
[`docs/DOMAIN-MODEL.md`](docs/DOMAIN-MODEL.md) §1 for the one-to-one concept map.

**The one deliberate departure: runtime parity.** keyholder runs Node locally and Cloudflare
workerd in production, from two hand-copied entry files — and has shipped "works locally, breaks in
prod" repeatedly. This project runs **one Cloudflare Worker (API + frontend), one `wrangler.toml`,
one route list, and the same workerd runtime locally** via the Cloudflare Vite plugin. There is no
Node API server. See [`docs/RUNTIME-PARITY.md`](docs/RUNTIME-PARITY.md) — every "Runtime" and
"Commands" rule below is derived from it.

## Golden Rule

**Follow the architecture rules in this file.** Business logic lives in server TypeScript, the
database handles data + protection only, the frontend displays and collects input. All work must
maintain this clean separation from the very first commit — this project has no legacy to clean up,
so it must never acquire any.

## Map of the system

**[`ARCHITECTURE_PRD.md`](ARCHITECTURE_PRD.md)** is the living map of the whole system: every
domain folder, every database table, every frontend page with status, and how pages → hooks →
endpoints → tables connect. Open it before adding any new table, endpoint, page, or hook. Update it
whenever domain structure changes.

Deep references (read on demand, not every session):

- Product phases and slice order → [`docs/ROADMAP.md`](docs/ROADMAP.md)
- Domain model, invariants, the accounting↔training concept map, Phase 2 "chart of exercises" → [`docs/DOMAIN-MODEL.md`](docs/DOMAIN-MODEL.md)
- Where logic lives + decision tree + stored vs calculated → [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- **Runtime parity — one Worker, local = production, why keyholder's split failed** → [`docs/RUNTIME-PARITY.md`](docs/RUNTIME-PARITY.md)
- Directory tree → [`docs/DIRECTORY_STRUCTURE.md`](docs/DIRECTORY_STRUCTURE.md)
- Frontend internals (providers, hooks, data flow, the two surfaces) → [`app/FRONTEND.md`](app/FRONTEND.md)
- Design system (coach dashboard vs athlete surface, mobile rules) → [`app/DESIGN_SYSTEM.md`](app/DESIGN_SYSTEM.md)
- Design world (**the public start page is the reference design for the whole product** — paper/ink/one green, Bricolage Grotesque + Inter, hairlines, 3px radius; palette, type, motion, law book, bootstrapping files) → [`DESIGN.md`](DESIGN.md); visual specimens → [`design-library/brandbook.html`](design-library/brandbook.html); the living reference → `app/src/features/start/`
- Migrations workflow (dev vs post-deploy) → [`supabase/MIGRATIONS.md`](supabase/MIGRATIONS.md)
- Git / PR / CI / worktree workflow → [`docs/WORKFLOW.md`](docs/WORKFLOW.md)
- **Security hub — [`PENDING-SECURITY-REVIEW.md`](PENDING-SECURITY-REVIEW.md)** is the single always-current map of the project's security state (review queue, open findings, manual checks). Reconcile it whenever ANY security-relevant work runs. The access-control gate lives in [`docs/security/ACCESS-CONTROL-GATE.md`](docs/security/ACCESS-CONTROL-GATE.md).
- External API (coach/integrator keys, `/api/v1`, the "one key + one prompt" kit) → [`docs/EXTERNAL-API.md`](docs/EXTERNAL-API.md)
- Local setup from zero → [`SETUP.md`](SETUP.md)
- **The loop framework** (idea → verifiable Loop-Spec → autonomous build loop → security queue →
  deploy; `/loopbyggaren` is the entry point) → [`Loop-Ramverk/README.md`](Loop-Ramverk/README.md)
- **The real training programs** (source PDFs/HTML + AI-readable markdown twins; the ski-program workbook, the 12-week warm-up protocol) → [`Tränningsprogram/README.md`](Tränningsprogram/README.md) — read the markdown twin, never parse the PDF/HTML; every file added there gets a markdown sibling in the same change
- **The business behind the app** (Jimmy, Finsk Sisu, products, athletes, team, budget) → [`Bussines-finsksisu/README.md`](Bussines-finsksisu/README.md) — read it before any product/pricing/positioning decision; its `TODO.md` is the business-side daily list (maintained via the `todo-update` skill, read via `todo-planera`)
- Production deploy → `.claude/skills/deploy-to-production/SKILL.md` (to be created before the first deploy; until then there IS no production)

## Tech Stack (identical to keyholder — except the runtime, see `docs/RUNTIME-PARITY.md`)

- TypeScript (ESM), Node.js 20+ (tooling only — the API never runs on Node)
- Supabase (local Docker, **port 54621** API, **port 54622** Postgres) — Postgres, Auth, Storage, Realtime
- React 19, Vite, Tailwind 3, TanStack Query 5, react-router 7, i18next
- Hono on **Cloudflare Workers** (workerd) — the API runtime locally AND in production
- **One Cloudflare Worker** serves API (`/api/*`, `/public/*`) + the SPA (Workers Static Assets),
  same origin. No Cloudflare Pages, no separate API host, no CORS layer.
- `@cloudflare/vite-plugin` (dev: workerd inside `vite dev`), `wrangler` (types, deploy),
  `@cloudflare/vitest-pool-workers` (server tests run in workerd), vitest

## Supabase (local)

```
supabase/config.toml — project_id "jimmy-training", ports 54621 (API), 54622 (DB), 54623 (Studio), 54624 (Mailpit)
.dev.vars            — SUPABASE_URL + SUPABASE_SERVICE_KEY + PUBLIC_APP_URL (server-side; read by wrangler, the Vite plugin AND vitest)
app/.env             — VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY (frontend only)
```

Both files are gitignored. There is no root `.env`, no `VITE_API_PORT`, no API base URL: the
frontend calls relative `/api/...` and the Worker is on the same origin. The Supabase ports are
deliberately offset from keyholder's local stack (54521–54529 / 5174 / 3006) so both projects run
side by side. Migrations in `supabase/migrations/` — see `supabase/MIGRATIONS.md`.

## Commands

One package root (`package.json` at repo root — Vite root is `app/`), one `npm install`.

```bash
npx supabase start                    # Supabase (first time: see SETUP.md)
npx supabase migration up             # apply new migrations (preserves data)
npx vite --port 5190                  # THE dev server: SPA (HMR) + API in workerd, one origin → http://127.0.0.1:5190
npx vitest run                        # server/integration/security tests — inside workerd
npm run test:app                      # app tests (jsdom)
npm run typecheck                     # tsc --noEmit -p . (server/worker/tests, workers-types) + -p app
npx vite build                        # bundles SPA + Worker (what CI's `build` check runs)
npm run types                         # regenerate worker-configuration.d.ts after any wrangler.toml / .dev.vars change
```

## After Making Changes — MANDATORY

**After ANY code or migration change, Claude MUST restart the dev server before telling the user to test.**

```bash
# 1. Kill the old dev server (one process = SPA + Worker)
lsof -ti :5190 | xargs kill -9 2>/dev/null

# 2. NEVER run a bare `npx tsc` anywhere in this repo — both tsconfigs are noEmit, use
#    `npm run typecheck`. Emitted .js files SHADOW .ts/.tsx sources and break Vite/wrangler.

# 3. If migrations changed: npx supabase migration up   (never db reset once real data exists — see below)
#    If wrangler.toml changed: npm run types

# 4. Start the dev server
nohup npx vite --port 5190 > /tmp/jimmy-dev.log 2>&1 &

# 5. Verify BOTH halves respond before telling the user to test
curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:5190/            # 200 = SPA
curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:5190/api/health  # 200 = Worker in workerd
```

## Parallel Sessions & Worktree Isolation — MANDATORY

Multiple Claude sessions (and the user) may run against this repo at the same time. Same rule as
keyholder, learned the hard way there:

1. **The user's primary folder `/Users/erikwennberg/Desktop/Project-jimmy-training-app` is SACRED.**
   No agent runs `git checkout`, `git switch`, `git branch -d`, `git commit`, `git stash`, or
   `git push` in it. It stays on `main` and runs the user's reference dev server (**5190**). The
   user `git pull`s here to SEE merged work.
2. **One session = one worktree.** To change anything, work in your OWN worktree:
   ```bash
   git worktree add ../jt-<label> -b work/<label> origin/main
   cd ../jt-<label>
   ```
   If you land in a tree with uncommitted changes you didn't make, or on a branch you didn't check
   out, STOP — that is someone else's tree.
3. **Port pool — 5190 is RESERVED for the user.** One port per session (the dev server hosts SPA
   and Worker together, so there is no separate API port to coordinate):

   | Slot | Port |
   |---|---|
   | reserved (user) | 5190 |
   | A | 5195 |
   | B | 5196 |
   | C | 5197 |

   `npx vite --port <slot>` in the worktree. `vite.config.ts` disables the Worker inspector port by
   default (opt-in via `VITE_INSPECTOR_PORT`) so parallel sessions never collide on it. Every
   worktree talks to the same local Supabase (54621).
4. **When done:** merge to `main` via PR, then `git worktree remove ../jt-<label>` and delete the
   branch. Never leave the user's folder parked on your branch.

**Single-session exception:** on a machine where exactly ONE Claude session runs at a time, the
session may work directly in the clone on `work/<label>` branches, provided the clone returns to
`main` after every merge.

## Architecture (summary — full version in `docs/ARCHITECTURE.md`)

- **DB (migrations):** tables, columns, constraints, RLS, protection triggers (immutability of
  logged sessions, audit), reference data (the global exercise library / Phase 2 exercise chart).
  NO business logic.
- **Server (`server/<domain>/`):** ALL business logic — program scheduling (which workout is "next"
  for an athlete), progression math, volume/1RM calculations, validations, transformations, reports.
- **Frontend:** display + user input. Calls `/api/*`. Never queries business tables directly.

Decision: anything that "thinks" or "decides" → `server/`. If in doubt → `server/`.

## Frontend Data Access — MANDATORY

The frontend must not access business data directly from Supabase.

- Frontend Supabase usage is for auth/session (and Realtime subscriptions) only.
- Reads and writes for business tables go through `/api/*`.
- Frontend hooks for business operations must use `authFetch()` from `app/src/lib/api-client.ts`.
- Direct frontend queries to `organizations`, `exercises`, `workouts`, `programs`,
  `program_assignments`, `workout_sessions`, `set_logs`, etc. are not allowed unless this file
  explicitly documents an exception.
- **Documented exception — media:** the browser renders images/videos from a short-lived
  **signed Storage URL** minted by the server after `requireMembership` (1 h) — exercises via
  `GET /api/exercises/:orgId/:id/media-urls`; workout/program **cover images** (slice 3b) as a
  `cover_url` field embedded in the read DTOs (bucket `covers`). Uploads still go through the Worker
  (`PUT …/media/:kind`, `PUT …/cover` — magic-byte validated by THE engine `server/media/engine.ts`,
  covers via `server/media/cover.ts`). The frontend never talks to Storage with its own credentials
  and never lists a bucket. **Explore extension (2026-08-28):** the explore DTOs embed signed URLs
  for PUBLISHED content after G1 only — minted exclusively by `server/explore/read.ts` for the
  objects inside the published closure, nothing else.

## Authentication

- **Supabase Auth** with email/password. No OAuth, no magic links (same as keyholder; revisit only
  with an explicit decision). Email confirmation enabled locally; local mails land in Mailpit at
  http://127.0.0.1:54624.
- **Frontend:** `AuthProvider` (`app/src/lib/auth.tsx`) exposes `useAuth()`. All API hooks use
  `authFetch()`. All routes except `/login`, `/signup`, `/forgot-password` and the public invite
  accept page are wrapped in `<ProtectedRoute>`.
- **Server:** `server/middleware/auth.ts` validates the JWT on all `/api/*` routes and sets
  `c.get('userId')`. **Service-role bearer bypass is LOCAL ONLY** (checked against
  `SUPABASE_URL` pointing to localhost); in production it returns 403.
- **API keys (slice 8, `docs/EXTERNAL-API.md`):** `Authorization: Bearer fs_live_…` authenticates
  as the key's human owner inside the key's org, ONLY on `/api/v1/*` (`403 endpoint_not_allowed`
  elsewhere). Unknown/revoked/expired → ONE `401 invalid_api_key`; membership is re-checked per
  request and a DB trigger revokes keys on membership loss; scopes are enforced centrally by
  `checkV1Scope()` (`server/api-v1/scopes.ts`) — never in a handler. Keys are minted/listed/revoked
  through the ONE engine `server/api-keys/mint.ts` (`/api/api-keys`); only the sha256 hash is
  stored, the raw key is returned once. Coach-only write scopes need owner/coach to mint;
  `sessions:write` (own sessions) is the only write an athlete may hold.
- **Password change from a logged-in session** goes through the shared hook + the GoTrue
  reauthentication flow — never hardcode the OTP length in the UI, and never let a member-admin
  route write the caller's own credential (`isSelfCredentialChange()`).
- **Memberships:** `organization_memberships` (roles: `owner` / `coach` / `athlete`). Owner
  membership is auto-created on organization create. Athletes join an **open** organization
  (`organizations.join_mode = 'open'`, Finsk Sisu) by tapping "Följ" (`POST
  /api/organizations/:orgId/join`, decided 2026-08-18); invite-only orgs (`'invite'`, the
  default) get **invitations** later (token, 7-day expiry, session email must match — slice 2b,
  deferred). Both go through the ONE `addMembership()` engine. There is no "join any org":
  the server checks `join_mode` fail-closed.
- **Personal space (2026-08-28):** every account has an auto-created **personal organization**
  (`organizations.is_personal`, invisible as an "organization" in the UI) via the ONE idempotent
  engine `ensurePersonalOrg()` (`server/organization/personal.ts`, `POST /api/user/personal-org`,
  called on session bootstrap; existing accounts backfilled by migration `20260828000017`). A
  personal org can never be `open`, never gains a second membership (`addMembership()` refuses
  403 `personal_org`; DB triggers back both), and `is_personal` is immutable.
- **User event audit trail:** `user_events` tracks login/logout, profile and membership changes,
  GDPR actions. GDPR export at `GET /api/user/gdpr-export` from day one — athlete health-adjacent
  data (body weight, injuries, RPE) is personal data under GDPR.

## Authorization & Tenant Safety — MANDATORY

The server uses the Supabase service-role key. That means RLS does NOT protect API routes. Every
route must enforce tenant access in TypeScript.

- The tenant is the **organization** (`org_id`). Never trust `orgId`, `exerciseId`, `workoutId`,
  `programId`, `assignmentId`, `sessionId`, `athleteUserId`, or any other business ID from the
  client by itself.
- Every route that reads or writes org data MUST verify the authenticated user is a member of the
  target org before running business queries. Resolve resource → `org_id` first, then check.
- **Athlete scoping is a second boundary inside the tenant.** An athlete may only read/write
  their OWN assignments, sessions and logs (`athlete_user_id = userId`). Coaches/owners see all
  athletes in their org. This is enforced with `requireSelfOrCoach()` — never by the UI.
- Role-restricted actions (create/edit exercises, workouts, programs, assign programs, invite
  athletes) must check role explicitly in server code (`owner`/`coach`).
- Use the shared helpers in `server/middleware/org-access.ts`. Do not reimplement.
  - `requireMembership()` — Hono middleware for routes with `:orgId` param
  - `requireRole(...roles)` — chain after `requireMembership` for role gating
  - `requireSelfOrCoach()` — athlete-scoped resources addressed by a user-id param
  - `requireBoundOwnedObject(supabase, kind, param)` — G3 + G6 in one for athlete-owned kinds
    (registry `ownerColumn`: assignment now, session/favorite later) — coach or owner, else 404
  - `checkMembership()` — standalone function when orgId is not a path param
  - `assertBelongsToOrg(supabase, kind, id, orgId)` — generic object binder over `OBJECT_REGISTRY`

## The Access-Control Gate — MANDATORY (every new function is checked against it)

The project has ONE access-control system, copied from keyholder's hardened design. **Every new or
changed function that touches org data, auth, files, or platform authority MUST be checked against
[`docs/security/ACCESS-CONTROL-GATE.md`](docs/security/ACCESS-CONTROL-GATE.md) before it is
"done".** Standing instruction to Claude:

1. **Before writing code** — state which gate checks (G1–G9) apply and which primitive each uses.
2. **While building** — funnel authorization through the existing primitives; extend them, never
   copy-paste a bespoke check.
3. **Before declaring done** — walk the gate against the diff and report a short checklist
   (✅ / N/A-with-reason / ⚠️ gap). Any ⚠️ is fixed or explicitly escalated.
4. **On any pre-existing route it edits** — fix the *class*, not just the instance.

The nine checks in one line each (full detail in the gate file): **G1** authenticated · **G2**
member of the org · **G3** every object id bound to the org (`assertBelongsToOrg`) · **G4** explicit
role gate on every mutating verb · **G5** positive `WRITABLE_FIELDS` allow-list · **G6** athlete
self-scope on athlete-owned rows · **G7** self-only credential changes + session revoke ·
**G8** error/log/upload hygiene (no `String(err)` to client, magic-byte upload validation, forced
`attachment` download) · **G9** platform authority (global exercise library, admin) gated
single-source, fail-closed.

Plus the Definition-of-Done tests: happy-path + authorization + **cross-org denial** +
**athlete-cannot-see-other-athlete** + invariant regression, with uniform 403/404 denials.

## Database Lint & Realtime Conventions — MANDATORY

Keep Supabase advisor warnings at zero from the first migration:

- **RLS policies:** wrap auth functions in a subquery — `(select auth.uid())`, never bare
  `auth.uid()`. Never add a `FOR ALL` policy on a table that also has a `FOR SELECT` policy —
  write separate INSERT/UPDATE/DELETE policies.
- **Functions:** every `CREATE FUNCTION` pins `SET search_path = public, pg_temp`. New SECURITY
  DEFINER RPCs: `REVOKE EXECUTE FROM PUBLIC, anon, authenticated` + `GRANT service_role` in the
  same migration, unless intentionally client-callable like `is_org_member()`.
- **Indexes:** check an equivalent index doesn't already exist before adding one.
- **Realtime postgres_changes:** org-scoped subscriptions must use `onOrgTableChange()` from
  `app/src/lib/realtime.ts` — never `event: '*'` with an `org_id` filter (DELETE events only carry
  the PK, so a filtered `*` subscription errors and silently drops invalidations).

## URL-Scoped Organization Routing — MANDATORY

The URL owns the active organization. Reload must never silently switch tenant.

Every new page must:
- live under `/o/:orgId/*` in `app/src/App.tsx` (coach dashboard under `/o/:orgId/coach/*`,
  athlete surface under `/o/:orgId/train/*`)
- read the org via `useActiveOrg()`
- use `useOrgHref()` for all links and `navigate()` calls
- include `orgId` in every TanStack query key
- gate hooks with `enabled: !!orgId`

**Documented exceptions:** `/konto` (account/profile) and `/utforska[/:programId]` (the explore
surface over published programs, 2026-08-28) are USER-scoped at top level — no `OrgProvider`, so
no `useActiveOrg()`/`useOrgHref()` there; links are plain paths.

## Single Source Of Truth — MANDATORY

Each business capability has one canonical implementation and one canonical route.

- No legacy routes, legacy RPCs and new implementations alive in parallel.
- When changing an endpoint, update frontend hooks, tests, docs, and examples in the same change.
- If a route module exists in `server/`, it must be mounted in `server/mountRoutes.ts` (the ONE
  route list) or deleted. No dead route files, no second entry point.
- **Every write path — in-app UI, `/api/v1` external keys, future imports — flows through the same
  engine functions** (`server/<domain>/create.ts` etc.). Never write to `workout_sessions`,
  `set_logs`, `programs`, … from a second path.

## Runtime — One Worker, Local = Production — MANDATORY

Full rationale and design in [`docs/RUNTIME-PARITY.md`](docs/RUNTIME-PARITY.md). The rules:

- **One entry, one route list, one config.** `worker/src/index.ts` is the ONLY API entry (locally
  and in prod); it calls `mountRoutes()` from `server/mountRoutes.ts` (the ONLY route list);
  `wrangler.toml` at repo root is the ONLY runtime config. No `server/index.ts`, no
  `@hono/node-server`, no second list, no second toml — ever.
- **Local dev runs workerd.** `npx vite --port <port>` starts the SPA (HMR) and the Worker in the
  real Cloudflare runtime on one origin. Never start the API any other way.
- **Every module under `server/` is workerd code**: V8 only — no `fs`, no native bindings
  (`sharp`, `canvas`, native video/image libs), no Node-only globals, no heavy per-request CPU
  (~30 s cap, billed), no large memory (128 MB), no long-lived processes. Root `tsconfig.json`
  uses `@cloudflare/workers-types` and NO `@types/node`, so a Node-only import fails
  `npm run typecheck`; `vite build` fails if it cannot bundle for Workers. Both are BLOCKING in CI.
- **Server code never reads `process.env`.** `buildApp(env)` builds `AppConfig` from the Worker
  `env` once and passes it explicitly (`mountRoutes(app, { supabase, config })`). `scheduled()` /
  `queue()` build the same `AppConfig` — one config path.
- **Frontend calls relative `/api/...` / `/public/...`.** No API base URL, no `VITE_API_*`, no CORS
  layer (same origin by construction). If a browser integrator ever needs `/api/v1` cross-origin,
  add allowlist CORS then, gate-checked.
- Escalation order when a feature needs Node-only power: (1) push the work to the client
  (image/video compression, thumbnails → browser Canvas/File API); (2) fan out short parallel
  requests; (3) durable Cloudflare Queue for long work; (4) only as a last resort a dedicated Node
  service, documented in `ARCHITECTURE_PRD.md`. Never a poll-table + poller. Exercise media (video
  demos, images) is the obvious trap: compress on the client or store as-is — never transcode in a
  route handler.

## Local ↔ Production Parity — MANDATORY

If a feature works locally but fails in production because some infra exists only on your machine,
the feature is not done. Parity is mechanical here (same runtime, same config, same route list);
what remains is infra:

- DB extensions, GUCs and triggers are enabled by migration, never ad hoc. Hosted Supabase puts
  extensions in the `extensions` schema — always `extensions.gen_random_bytes(...)`,
  `CREATE EXTENSION … WITH SCHEMA extensions`.
- Scheduled/background work is `[triggers] crons` + `scheduled()` or a Cloudflare Queue +
  `queue()` in `worker/src/index.ts` — never a Node `setInterval` twin. Cron does not auto-fire
  locally: trigger it explicitly (`--test-scheduled` / `/__scheduled`) and verify it in staging.
- New binding / secret / cron / queue → `wrangler.toml` (top level AND `[env.staging]`),
  `npx wrangler types`, `.dev.vars` — in the **same PR** — and the deploy skill's secret list once
  it exists. If you can't enumerate what a route needs, you cannot guarantee parity.
- **Staging is a real cloud mirror**: `[env.staging]` in the same `wrangler.toml` against a
  Supabase preview branch built from the same migrations. `vite build` → deploy to staging → smoke
  test → build + deploy prod from the SAME commit (the Vite plugin selects the env at build time). Never a second Cloudflare account, never a different commit for prod.
- Code comments must reflect reality — "production runs X via cron" is only true if
  `wrangler.toml` has the entry.

## API Version Lifecycle — MANDATORY (from the first `/api/v1` route)

`/api/v1` is a **frozen external contract** the moment the first external key is minted. Never
delete, rename or replace an existing `/api/v1` route by removing it. Lifecycle is data on the one
inventory `V1_ROUTES` (`server/api-v1/openapi.ts`): `active → deprecated → sunset (≥90 days) →
retired (410)`, with RFC 9745 `Deprecation` / RFC 8594 `Sunset` / RFC 5829 `Link` headers. Purely
additive changes do not fire this gate. Details in [`docs/EXTERNAL-API.md`](docs/EXTERNAL-API.md).

## Transactions & Destructive Operations — MANDATORY

- Any multi-table mutation must be atomic (RPC used only for orchestration, never business logic).
- No best-effort multi-step delete flows in route handlers.
- Hard-delete is dev/test-only unless explicitly documented. **Logged training data
  (`workout_sessions`, `set_logs`) is soft-deleted by default** — an athlete's history is their
  record; a coach editing a program must never rewrite what an athlete already logged.

## Domain Invariants — MANDATORY

The training-domain equivalents of keyholder's fiscal-year / balance rules. Full text in
[`docs/DOMAIN-MODEL.md`](docs/DOMAIN-MODEL.md).

- **Exactly one live personal org per user, never joinable.** Enforced by partial UNIQUE
  (`organizations_one_personal_per_user_idx`), the never-open CHECK, the membership-lock trigger
  and `addMembership()` — all four, never the UI.
- **Published content is read ONLY through `server/explore/`.** The fail-closed closure engine
  (program → days → workouts → rows → exercises, each re-bound to the program's org, dead rows
  dropped) is the single read-without-membership path — never a second one, never a widened
  select.
- **Following a public program deep-copies it into the follower's PERSONAL space** through the
  ONE RPC `program_deep_copy` (atomic: closure copy + provenance + dedupe + self-assign) —
  never membership in the creator's org, never a second copy path; the creator never sees the
  follower or their logs.
- **Logged sessions are immutable-by-default.** A `workout_session` snapshots the prescription
  (`prescription_snapshot` JSONB) at the moment it is started; later edits to the workout/program
  never change what the athlete saw and logged. Corrections append; deletion is soft.
- **A program has exactly one scheduling mode** — `sequence` (ordered days the athlete progresses
  through at their own pace) or `weekly` (week N × weekday). Never mix modes inside one program.
- **Exactly one active assignment per athlete per program**, and "next workout" is computed by
  the server (`server/program-schedule/`) — never by the client.
- **Every `set_log` references an `exercise_id`** — never free-text-only. This is what makes the
  Phase 2 exercise chart (roll-ups, reports) additive instead of a rewrite.
- **Prescriptions are structured, not prose.** Sets/reps/load/tempo/rest/RPE live in typed columns
  or a typed JSONB schema validated in `server/`, so they can be aggregated later.
- **The real programs set the bar.** `docs/DOMAIN-MODEL.md` §6 lists what Jimmy's actual ski
  programs require (blocks, session-indexed "Pass 1–8" progression, %RM/RPE/RIR loads, top-set +
  back-off, per-athlete overrides, weekly waves). Do not simplify the prescription model below
  that bar — design for the freerider program, ship the generic one first.

## Language Rules

- **Frontend UI text: translatable, Swedish as source.** All UI text is `t('feature.x.y')` with
  the Swedish text in `app/src/locales/sv/*.json`; the English translation is added in the same
  PR (AI-generated, glossary-checked, `app/src/locales/GLOSSARY.md`). Proper å/ä/ö. Set up from
  the very first page — keyholder retrofitted i18n and it cost a full report's worth of work.
- **Database: English.** Table names, column names, RPC names, migration comments.
- **Code: English.** Variable names, function names, types, comments.
- **CLAUDE.md and docs: English.**
- Chat with the user: Swedish (global preference).

## Important Rules

- **Auth first, organization second:** a user must be logged in before doing anything; a coach must
  create an organization before creating exercises/workouts/programs; an athlete must be a member
  (via "Följ" on an open org, later via invitation) before seeing anything.
- DB uses UUID primary keys with natural-key UNIQUE constraints (e.g. `(org_id, slug)`).
- Always filter `deleted_at IS NULL` (or use the `active_*` views) when querying soft-deleted
  tables.
- No Vite proxy: `/api/*` and `/public/*` are served by the Worker on the same origin
  (`run_worker_first` in `wrangler.toml`), in dev and in prod alike.
- No AI features in Phase 1. Anything AI later follows keyholder's agent rules (BYOK / global keys
  via UI, never hardcoded models or keys, human approval before writes).

## Testing Rules — MANDATORY

- Tests use current local ports and shared config/env. No hardcoded historical ports.
- A skipped integration or verification test is not a passing system.
- Every new route has: happy-path test, authorization test, cross-org denial test,
  athlete-self-scope test (where athlete-owned rows are involved), and a regression test for the
  invariant it protects.
- When replacing a route, replace its tests in the same change.

## Definition Of Done — REQUIRED FOR EVERY FEATURE

A feature is not done until:

- server logic exists in the correct domain folder
- auth, membership, role and athlete-scope checks are implemented and gate-checked (G1–G9)
- tests are added or updated
- frontend user text is Swedish via `t()` with English added
- `ARCHITECTURE_PRD.md` and other docs are updated
- duplicate or legacy code paths are removed
- the dev server is restarted and both halves verified (`/` and `/api/health`) if code or
  migrations changed
- the route is mounted in `server/mountRoutes.ts`; any new binding/secret is in `wrangler.toml`
  (+ `[env.staging]`), `worker-configuration.d.ts` regenerated, `.dev.vars` updated

## GitHub & CI

Same flow as keyholder, from the first commit — see [`docs/WORKFLOW.md`](docs/WORKFLOW.md):

- **Every change reaches `main` via a pull request** (`git push -u origin <branch>` →
  `gh pr create` → `gh pr checks --watch` → `gh pr merge --merge --delete-branch`). Claude drives
  the flow with the `gh` CLI. Set up the `protect-main` ruleset (require PR + required checks, no
  bypass actors) as soon as the GitHub repo exists.
- **Blocking checks:** `tsc (app)`, `tsc (server+worker)`, `build` (Vite + Worker bundle),
  `vitest (app)`, `vitest (server, workerd)`, `security-unit`, `duplicate-migration`,
  `supabase db lint`. Never merge on blocking red. There is no `route-sync` job — there is only
  one route list.
- **Fast lane:** frontend-only presentation changes under `app/**` (not `app/src/locales/`) with
  green `npm run typecheck` may be merged as soon as checks pass — still via PR.
- Docs-only PRs short-circuit CI (`changes` job) — one command via the `push-ultra-fast` skill.
- Conventional commits: `feat|fix|docs|test|chore(scope): message`.

## Deployment

**Live since 2026-08-17** (first deploy = commit `e9958f0`, the public start page + `/api/health`; slice 1 live 2026-08-18, tag `7b2ddf9`; slice 2 (open org + Följ) live 2026-08-18, tag `6e7ebf1`; slices 3 + 4 (exercise library, workouts)
live 2026-08-19, tag `0bbe386`; slices 5, 6, 7, 7b (programs, assignments, sessions, favourites) + the GDPR-export
completeness fix live 2026-08-19, tag `4daae0f`; the live-check polish (PR #41) live 2026-08-19, tag `c9bd654`; slice 8 (external API: `api_keys`, `/api/v1`, OpenAPI, prompt, `/coach/api`) live 2026-08-19, tag `4a074a4`; slice 3b (cover images on workouts + programs) live 2026-08-20, tag `b14fe7b`; the JT-F010 trigger fix live 2026-08-20, tag `4592a62`; the AppShell navigation (PR #54) + network-retry (PR #52) live 2026-08-23, tag `bf584ad`; the athlete plan queue (PR #58) live 2026-08-24, tag `796c2b8`; the SortableRows coach-builders refactor (PR #60) live 2026-08-24, tag `b27bbf0`; incident redeploy same day, tag `bfc5558` — the `796c2b8`/`b27bbf0` builds shipped without the gitignored `app/.env.*` baked in (SPA threw on load; deploy skill now copies the env files into the worktree and greps the bundle for the Supabase ref before deploying); the onboarding welcome + mobile top-row menu (PR #65) live 2026-08-28, tag `ccf15ef` — same operation flipped prod `organizations.join_mode` for Finsksisu to `open` (data, not a migration); program category + the responsive program lists (PR #66, migration `20260828000016`) live 2026-08-28, tag `a238d0e`; the coach editor autosave + drill-down navigation (PR #69, spec `docs/superpowers/specs/2026-08-28-editor-drilldown-autosave-design.md`, frontend-only) live 2026-08-28, tag `9ec5652`; the personal space + public programs + follow stack (PRs #71/#72/#73, spec `docs/superpowers/specs/2026-08-28-personal-space-public-programs-design.md`, migrations `20260828000017`–`0019` incl. the personal-org backfill over `auth.users`) live 2026-08-28, tag `7675b73`; later slices follow through the same skill). Production: the Supabase project `vttihgjpwlotrjwrxrfo`
(EU, Frankfurt `eu-central-1` — decided 2026-08-17: the requirement is EU residency, not
Stockholm) + **one Cloudflare Worker**
(`finsksisu-app`, API + static SPA, custom domains `finsksisu.app` + `www`) + `[env.staging]` (own
`workers.dev` URL, Supabase preview branch). Deploy = `CLOUDFLARE_ENV=staging vite build --mode staging` →
`wrangler deploy --config dist/finsksisu_app/wrangler.json` → smoke test → `vite build` + the same
`wrangler deploy --config …` for prod from the same commit (the env is baked in at build time).
Staging answers on `https://finsksisu-app-staging.erikwennbergare.workers.dev` against the Supabase
preview branch `staging` (`oharxgwazczhxfaidbia`).
**The deploy skill exists: `.claude/skills/deploy-to-production/SKILL.md`** (keyholder's, adapted
— minus Pages, minus the route-sync/two-entry checks; its "First deploy (bootstrap)" section is
the live provisioning checklist and its "Credentials" table says which keys live where). Every
deploy, every secret change and every prod auth-config change goes through the skill. Never write
"deployed" into a doc from memory — verify against prod first.

## Product phases (see `docs/ROADMAP.md`)

- **Phase 1 — coach creates, athlete follows.** Exercises → workouts (pass) → programs with
  `sequence` or `weekly` scheduling → assign to athletes → athlete sees "today / next" and logs sets
  in a dead-simple interface. Open org + "Följ", org memberships, external API keys for the
  coach; invitations deferred (slice 2b). **No report pages.**
- **Phase 2 — the chart of exercises.** Exercises become a coded, hierarchical taxonomy
  (movement pattern → category → exercise, like a BAS chart of accounts) so logs roll up into
  progress/volume/report pages. Designed now (`docs/DOMAIN-MODEL.md` §5) so Phase 1 stays
  additive; not built until Phase 1 is live.
