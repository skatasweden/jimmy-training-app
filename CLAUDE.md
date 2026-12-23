# Jimmy Training App

A hobby project, built for fun (Erik, 2026-11-22). A web app where anybody with an account builds
training programs, shares them, and follows other people's programs — and where an external AI
(Claude) can do all of it through an open API.

**One account = one space.** There are no organizations in the product: you build programs in
your own account, publish the ones you want to share, and when you follow somebody's program you
get your own copy that you can change. Building happens on the computer; the phone follows, stops
following and trains. The decisions behind this are in
[`docs/superpowers/specs/2026-11-22-one-space-open-api-design.md`](docs/superpowers/specs/2026-11-22-one-space-open-api-design.md)
— read it first; it supersedes anything in older specs and docs that talks about coaches,
athletes, organizations or members.

**No security work.** Erik's instruction: "we do not need to build security at all". Do not write
gate reports, cross-tenant test matrices, security-review entries or moderation features, and do
not block work on them. Login stays (the app has to know whose space it is) and the access checks
that already exist stay where they are — they cost nothing — but nothing new is added for
security's sake. The files `PENDING-SECURITY-REVIEW.md` and `docs/security/` are history.

**Where the code comes from.** The project started as a sibling of keyholder (the Swedish
accounting system in `redovisnings-core-functions`) and inherited its tech stack, API/key model
and PR workflow. It no longer follows keyholder's security posture or multi-tenant model (see
above) — when an older doc says "same as keyholder", that applies to the stack and the workflow
only.

**The one deliberate departure: runtime parity.** keyholder runs Node locally and Cloudflare
workerd in production, from two hand-copied entry files — and has shipped "works locally, breaks in
prod" repeatedly. This project runs **one Cloudflare Worker (API + frontend), one `wrangler.toml`,
one route list, and the same workerd runtime locally** via the Cloudflare Vite plugin. There is no
Node API server. See [`docs/RUNTIME-PARITY.md`](docs/RUNTIME-PARITY.md) — every "Runtime" and
"Commands" rule below is derived from it.

## Golden Rule

Business logic lives in server TypeScript, the database handles data + protection only, the
frontend displays and collects input. Keep it simple: this is a hobby project, so prefer the
smallest change that works and delete what is no longer used.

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
- Frontend internals (providers, hooks, data flow) → [`app/FRONTEND.md`](app/FRONTEND.md)
- Design system (builders vs training pages, mobile rules) → [`app/DESIGN_SYSTEM.md`](app/DESIGN_SYSTEM.md) — **read it before building or redesigning any page**; see "Redesigning a page" below
- Design world (**the public start page is the reference design for the whole product** — paper/ink/one green, Bricolage Grotesque + Inter, hairlines, 3px radius; palette, type, motion, law book, bootstrapping files) → [`DESIGN.md`](DESIGN.md); visual specimens → [`design-library/brandbook.html`](design-library/brandbook.html); the living reference → `app/src/features/start/`
- Migrations workflow (dev vs post-deploy) → [`supabase/MIGRATIONS.md`](supabase/MIGRATIONS.md)
- Git / PR / CI / worktree workflow → [`docs/WORKFLOW.md`](docs/WORKFLOW.md)
- External API (`/api/v1`, the "one key + one prompt" kit, onboarding, and the MCP endpoint `/api/v1/mcp` that connects Claude to an account) → [`docs/EXTERNAL-API.md`](docs/EXTERNAL-API.md)
- The digital coach (coach script, the session player) and abilities (zones, % of max in the person's own numbers, learning from the logs, MCP) → [`docs/superpowers/specs/2026-11-23-digital-coach-design.md`](docs/superpowers/specs/2026-11-23-digital-coach-design.md), [`docs/superpowers/specs/2026-11-23-abilities-zones-mcp-design.md`](docs/superpowers/specs/2026-11-23-abilities-zones-mcp-design.md)
- **CrossFit** (the knowledge bank: formats, scaling, weights, the two sources compared, what a lifting coach should look out for, how a workout is written) → [`docs/CROSSFIT.md`](docs/CROSSFIT.md) — read it before building or changing a CrossFit workout
- Local setup from zero → [`SETUP.md`](SETUP.md)
- **The loop framework** (idea → verifiable Loop-Spec → autonomous build loop → security queue →
  deploy; `/loopbyggaren` is the entry point) → [`Loop-Ramverk/README.md`](Loop-Ramverk/README.md)
- **The real training programs** (source PDFs/HTML + AI-readable markdown twins; the ski-program workbook, the 12-week warm-up protocol) → [`Tränningsprogram/README.md`](Tränningsprogram/README.md) — read the markdown twin, never parse the PDF/HTML; every file added there gets a markdown sibling in the same change
- **The business behind the app** (Jimmy, Finsk Sisu, products, athletes, team, budget) → [`Bussines-finsksisu/README.md`](Bussines-finsksisu/README.md) — read it before any product/pricing/positioning decision; its `TODO.md` is the business-side daily list (maintained via the `todo-update` skill, read via `todo-planera`)
- Production deploy → `.claude/skills/deploy-to-production/SKILL.md`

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
  logged sessions, audit).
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
  elsewhere). One more way to present the same key, on the MCP endpoint only: as the last part of
  the URL (`/api/v1/mcp/<key>`), because Claude's connector dialog takes a URL and no header — a
  secret URL by Erik's "no security work" call, not OAuth (`docs/EXTERNAL-API.md` §3.6). Unknown/revoked/expired → ONE `401 invalid_api_key`; membership is re-checked per
  request and a DB trigger revokes keys on membership loss; scopes are enforced centrally by
  `checkV1Scope()` (`server/api-v1/scopes.ts`) — never in a handler. Keys are minted/listed/revoked
  through the ONE engine `server/api-keys/mint.ts` (`/api/api-keys`); only the sha256 hash is
  stored, the raw key is returned once. Coach-only write scopes need owner/coach to mint;
  `sessions:write` (own sessions) is the only write an athlete may hold.
- **Password change from a logged-in session** goes through the shared hook + the GoTrue
  reauthentication flow — never hardcode the OTP length in the UI, and never let a member-admin
  route write the caller's own credential (`isSelfCredentialChange()`).
- **The space (2026-08-28, the only kind since 2026-11-22):** every account has ONE auto-created
  **personal organization** (`organizations.is_personal`) — the database's name for "your space".
  Created by the ONE idempotent engine `ensurePersonalOrg()` (`server/organization/personal.ts`,
  `POST /api/user/personal-org`, called on session bootstrap). It has exactly one membership (you,
  `owner`); DB triggers refuse a second. There is no route or engine that creates, opens, joins,
  renames or manages members of any other organization. `/api/organizations` is three reads
  (`GET /`, `GET /:orgId`, `GET /:orgId/my-role`) for the app shell.
- **User event audit trail:** `user_events` tracks login/logout, profile and membership changes,
  GDPR actions. GDPR export at `GET /api/user/gdpr-export` from day one — athlete health-adjacent
  data (body weight, injuries, RPE) is personal data under GDPR.

## Access checks (existing — keep, do not extend)

The server uses the Supabase service-role key, so RLS does not protect API routes; the routes
check access in TypeScript with the helpers in `server/middleware/org-access.ts`
(`requireMembership`, `requireRole`, `requireBoundObject`, `requireBoundOwnedObject`,
`assertBelongsToOrg`). With one member per space these all reduce to "is this your space, and does
this object live in it". Use the same helpers on new routes so your space stays yours — that is
the whole requirement. The `owner`/`coach`/`athlete` roles still exist in the schema and in the
helpers; in practice everybody is `owner` of their own space.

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

## Routing

The space id is in the URL: every page of your space lives under `/o/:orgId/*` in
`app/src/App.tsx` — training under `/o/:orgId/train/*`, the builders under `/o/:orgId/coach/*`.
`/` forwards a signed-in account to its own space; a URL for any other organization goes back to
`/`. Pages read the space via `useActiveOrg()`, build links with `useOrgHref()`, put `orgId` in
every TanStack query key and gate hooks with `enabled: !!orgId`. Outside the space: `/konto` and
`/utforska/:programId` (one public program). All signed-in routes render inside ONE persistent
chrome (`AppShell`, a layout route); the navigation tree is `components/shell/nav-tree.ts`.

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
- **Exercises are ONE shared list** (2026-11-22, migration `20261122000020`): every live exercise
  has `org_id NULL`; names are unique (case-insensitive), so `createExercise()` is get-or-create
  by name. Everybody reads and uses every exercise; only the account that added one may change or
  delete it (`canEditExercise()`), and an exercise used by a workout cannot be deleted. Never
  reintroduce per-space exercises — shared exercises are what make statistics comparable.
- **Following a public program copies the program and its workouts into the follower's own
  space** through the ONE RPC `program_deep_copy` (atomic: copy + provenance + dedupe +
  self-assign). Exercises are not copied — the copy's rows point at the same shared exercises.
  Never membership in the creator's space, never a second copy path; the creator never sees the
  follower or their logs.
- **The coach script is the ONE definition of how a workout runs** (`server/coach/script.ts`): the
  order of the sets, the clock of each one, the rest after it, and the person's own numbers for it
  (`guide`: kilos from a percentage, watts / heart rate / pace from a zone). The training page
  plays it and `/api/v1` returns it; never work out an order, a rest or a target in the client or
  in a second engine. Time and intensity live in the structured fields (`time_s`, `rest_s`, a
  `zone` / `percent_*` load) — never in `notes`; `coach.warnings` tells the writer what is missing and
  `coach.plays` says in words how each block runs, every rest included.
- **Abilities are one current value per account, metric and exercise** (`athlete_abilities`,
  `server/ability/`). What the logs teach (the estimated 1RM) is calculated on read, never stored,
  and only *suggests*: a percentage has no kilos until the person has saved a max, and the system
  never changes an entered value by itself. A session freezes the abilities it was started with
  (`snapshot.abilities`). Abilities are edited in the web dashboard, on the phone's Förmåga page
  (2026-11-27, its edit sheets) and through the API; the session player shows them and never asks
  for them. Every in-app save sends the day it was measured (`measured_on`, the device's local day
  — `localDay()` in `app/src/lib/day.ts`). **Every change is kept** (2026-11-26):
  `athlete_ability_history` is appended by a DB trigger in the same statement — never written
  from server code, never updated or deleted — and read through `server/ability/history.ts`.
- **Logged sessions are immutable-by-default.** A `workout_session` snapshots the prescription
  (`prescription_snapshot` JSONB) at the moment it is started; later edits to the workout/program
  never change what the athlete saw and logged. Corrections append; deletion is soft.
- **A program has exactly one scheduling mode** — `sequence` (ordered days the athlete progresses
  through at their own pace) or `weekly` (week N × weekday). Never mix modes inside one program.
- **One followed program at a time** (2026-12-23): a person has at most one `active` assignment
  (partial UNIQUE `(org_id, athlete_user_id)`). Following or resuming a program pauses the active
  one in the same RPC — its place is kept — and the answer names it (`paused_assignments`). At most
  one open (active or paused) assignment per program. A program to remember without following it is a
  favourite (`program_favorites`, `server/favorites/programs.ts`). "Next workout" is computed by
  the server (`server/program-schedule/`) — never by the client.
- **Every `set_log` references an `exercise_id`** — never free-text-only, and always an exercise
  of the shared list, so the same movement is the same row for every account.
- **Prescriptions are structured, not prose.** Sets/reps/load/tempo/rest/RPE live in typed columns
  or a typed JSONB schema validated in `server/`, so they can be aggregated later.
- **The real programs set the bar.** `docs/DOMAIN-MODEL.md` §6 lists what Jimmy's actual ski
  programs require (blocks, session-indexed "Pass 1–8" progression, %RM/RPE/RIR loads, top-set +
  back-off, per-athlete overrides, weekly waves). Do not simplify the prescription model below
  that bar — design for the freerider program, ship the generic one first.

## Language Rules

- **Frontend UI text: translatable, Swedish as source.** All UI text is `t('feature.x.y')` with
  the Swedish text in `app/src/locales/sv/*.json`; every other language (today `en`, `fi`) gets
  its translation in the same PR (AI-generated, glossary-checked, `app/src/locales/GLOSSARY.md`).
  Proper å/ä/ö. Languages are discovered from the folders: a new language = a folder with
  `_language.json` (`{ name, order }`) and every namespace — no code change
  (`app/src/locales/languages.ts`). Dates and numbers go through `Intl` with the current
  language; never hardcode a word in a component. Exercise names are data, not UI text: show
  them with `useExerciseName()` (the reader's language → English → Swedish).
- **Database: English.** Table names, column names, RPC names, migration comments.
- **Code: English.** Variable names, function names, types, comments.
- **CLAUDE.md and docs: English.**
- Chat with the user: Swedish (global preference).

## Important Rules

- A user must be logged in before doing anything; their space exists from the first session.
- DB uses UUID primary keys with natural-key UNIQUE constraints (e.g. `(org_id, slug)`).
- Always filter `deleted_at IS NULL` (or use the `active_*` views) when querying soft-deleted
  tables.
- No Vite proxy: `/api/*`, `/public/*` and `/.well-known/*` are served by the Worker on the same
  origin (`run_worker_first` in `wrangler.toml`), in dev and in prod alike. (`/.well-known/*` so
  an MCP client probing for OAuth metadata gets the Worker's JSON 404, never `index.html`.)

## Testing Rules

- Tests use current local ports and shared config/env. No hardcoded historical ports.
- A skipped integration or verification test is not a passing system.
- A new route gets a happy-path test and a test for the rule it protects. No security test matrix
  is required (see "No security work" at the top). Existing access tests stay green.
- When replacing a route, replace its tests in the same change.

## Definition Of Done

- server logic exists in the correct domain folder; the route is mounted in
  `server/mountRoutes.ts`
- everything the app can do, `/api/v1` can do (the open API is the product — add the v1 route in
  the same change, through the same engine function)
- tests are added or updated; `npm run typecheck`, `npx vitest run` and `npm run test:app` pass
- frontend user text is Swedish via `t()` with English added
- duplicate or legacy code paths are removed
- the dev server is restarted and both halves verified (`/` and `/api/health`)
- any new binding/secret is in `wrangler.toml` (+ `[env.staging]`), `worker-configuration.d.ts`
  regenerated, `.dev.vars` updated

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
completeness fix live 2026-08-19, tag `4daae0f`; the live-check polish (PR #41) live 2026-08-19, tag `c9bd654`; slice 8 (external API: `api_keys`, `/api/v1`, OpenAPI, prompt, `/coach/api`) live 2026-08-19, tag `4a074a4`; slice 3b (cover images on workouts + programs) live 2026-08-20, tag `b14fe7b`; the JT-F010 trigger fix live 2026-08-20, tag `4592a62`; the AppShell navigation (PR #54) + network-retry (PR #52) live 2026-08-23, tag `bf584ad`; the athlete plan queue (PR #58) live 2026-08-24, tag `796c2b8`; the SortableRows coach-builders refactor (PR #60) live 2026-08-24, tag `b27bbf0`; incident redeploy same day, tag `bfc5558` — the `796c2b8`/`b27bbf0` builds shipped without the gitignored `app/.env.*` baked in (SPA threw on load; deploy skill now copies the env files into the worktree and greps the bundle for the Supabase ref before deploying); the onboarding welcome + mobile top-row menu (PR #65) live 2026-08-28, tag `ccf15ef` — same operation flipped prod `organizations.join_mode` for Finsksisu to `open` (data, not a migration); program category + the responsive program lists (PR #66, migration `20260828000016`) live 2026-08-28, tag `a238d0e`; the coach editor autosave + drill-down navigation (PR #69, spec `docs/superpowers/specs/2026-08-28-editor-drilldown-autosave-design.md`, frontend-only) live 2026-08-28, tag `9ec5652`; the personal space + public programs + follow stack (PRs #71/#72/#73, spec `docs/superpowers/specs/2026-08-28-personal-space-public-programs-design.md`, migrations `20260828000017`–`0019` incl. the personal-org backfill over `auth.users`) live 2026-08-28, tag `7675b73`; **the one-space product (PRs #75–#81: no organizations, open API 1.2.0, the shared exercise list — migration `20261122000020` — install as an app, the phone redesign) live 2026-11-22, tag `3f190ba`, version `bcdc07d2…`** — the same operation folded the old team organization "Finsksisu" into its owner's space with the one-off `supabase/one-off/20261122_fold_team_orgs.sql` (25 workouts, 2 programs, 3 assignments, 5 sessions, 1 API key moved; the membership removed, the organization soft-deleted; row backup in `gitignored/prod-backup-2026-11-22/`); PR #84 (`work/mobile-xlock`) live 2026-11-22 (UTC), tag `a01c637`; **the digital coach (PR #85, spec `docs/superpowers/specs/2026-11-23-digital-coach-design.md`: the session player, the coach clock, set-by-set logging, open API 1.3.0 — Worker only, no migration, no new secret) live 2026-11-23, tag `45b02dd`, version `63c4dbd8…`**; **abilities, zones, learning from the logs, onboarding and the MCP endpoint (PR #88, spec `docs/superpowers/specs/2026-11-23-abilities-zones-mcp-design.md`, open API 1.4.0, migrations `20261123000021`–`0022`, `/.well-known/*` added to `run_worker_first` — no new secret) live 2026-11-24, tag `79fb5ca`, version `a6b10713…`**; the program feed's empty text (PR #91, frontend only) live 2026-11-24, tag `1837476`, version `6c54a096…`; **correcting a finished session through the open API and MCP (PR #94, open API 1.5.0, `correct_session`) + the session player's sideways lock (PR #92) live 2026-11-26, tag `10cf07b`, version `d69fb3a5…`** — Worker only, no migration, no new secret; **the social layer (PR #98, spec `docs/superpowers/specs/2026-11-26-social-feed-design.md`: Flöde, follow requests + the bell, session and free posts with images/video, likes and comments, the flame and double tap, swipe between tabs, open API 1.7.0; migrations `20261126500001`–`0004`, bucket `social` — no new secret) together with this week's bonus sessions (PR #96) live 2026-11-27, tag `35a500f`, version `7235ce3d…`**; **the ability history (PR #97: every change of an ability kept in `athlete_ability_history`, `GET /api/v1/abilities/history`, open API 1.8.0; migration `20261126500005`, no new secret) live 2026-11-27, tag `9065a72`, version `7dfd038a…`**; **simple passwords (PR #100: 6 characters, no other rules — the app's `PASSWORD_MIN_LENGTH` 8 → 6 and prod auth `password_min_length` 12 → 6 via the Management API; no migration, no new secret) live 2026-11-27, tag `c9e5843`, version `3e234e1d…`**; a session's time on the post card and the profile's total time count training, not a session left open (PR #103: start to finish with every pause — over 30 min without a logged set — cut out, `server/social/stats.ts` `trainingSeconds`; Worker only, no migration, no new secret) live 2026-11-27, tag `aca3e0a`, version `0e24af12…`; **entering your own abilities on the phone (PR #104, spec `docs/superpowers/specs/2026-11-27-phone-abilities-edit-design.md`: Konto → Förmåga edits the metrics and maxes in sheets, every in-app save sends `measured_on` = the device's local day — frontend only, no migration, no new secret) live 2026-11-27, tag `7d34b15`, version `75832c26…`**; the Kravprofiler filter, the soft phone pages, skipping a question, several AI links (PRs #121–#123, migrations `20261218000004`–`0005`) live 2026-12-17, tag `a1c2d20`, version `809dad9d…`; **own zones (PR #124: `athlete_zones`, migration `20261218000006`, open API 1.14.0, MCP `set_own_zone` / `reset_own_zone` — no new secret) live 2026-12-17, tag `8d918f5`, version `eeb37d66…`**; **the Program feed — every program as a post with Visa innehåll + Följ, Alla · Vänner · Mina, a filter (best rated, category), ratings 1–5 and reviews (PR #106, spec `docs/superpowers/specs/2026-11-27-program-feed-reviews-design.md`, open API 1.9.0; migration `20261127500001`, no new secret) live 2026-11-27, tag `ce370d9`, version `fc3af071…`**; fresh data on the phone (PR #105: every page refetches when the app comes back, pull to refresh at the top of every phone page, a failed background refetch keeps the page instead of "not found", own writes refresh the feed and the profile, follow requests waiting for an answer on top of Flöde — frontend only, no migration, no new secret) live 2026-11-27, tag `1f46b50`, version `d84919e9…` — the same build carries PR #106 (program feed + reviews, migration `20261127500001`), first deployed by its own session as tag `ce370d9`; **an exercise's image and video through the open API (PR #111, open API 1.10.0: `PUT/DELETE /api/v1/exercises/:id/media/:kind` through `setExerciseMedia`; the session player shows the clip full width like a feed clip — Worker only, no migration, no new secret) live 2026-11-27, tag `552fa9e`, version `ecc1f5ab…`** — the same evening Sara's demo clips were imported: 236 new exercises on the shared list (through the app engine, via the Finsksisu MCP connector) and a 4:5 video + poster on 242 exercises (one-off service-role import mirroring `uploadExerciseMedia` + RPC `exercise_set_media`; scripts and the clip→name map in the gitignored `Sara-finland-tyngdlyfterska/_work/`); **the picture-first exercise picker (PR #113: the image per row, a tap plays the clip with how to do it and "Lägg till i passet"; `DemoVideo` — frontend only) live 2026-11-28, tag `58aa0c3`, version `7e277058…`** — deployed from the PR before its merge because GitHub Actions stopped starting (`startup_failure`) on 2026-11-27: the account had lost GitHub Pro, which also switched off the `protect-main` ruleset; #113 merged 2026-11-30 as `3ce7ce5`, the same tree; **the owner's list of 2026-12-16 (PR #115: languages sv/en/fi for UI and content, test mode and editing of logged sessions, the ability catalog + standard tests, abilities that change only with a yes, the questions after a session and the check at the set, requirement profiles, sharing item by item, the session player that never gets stuck, connect your AI on the phone, open API 1.12.0; migrations `20261216000001`–`20261217300001` — no new secret) live 2026-12-16, tag `71f4c25`, version `29337bc7…`**; Min profil and Kravprofiler as rows of their own in the Konto sheet (PR #117, frontend only) live 2026-12-16, tag `c449434`, version `36fffc5d…`; **the requirement bar and the sport profiles (PR #119: the gap shown as a bar with the requirement in the middle, (i) for the test, Alla/Svagheter/Styrkor, the Start level, `level_names` (Klättring on V-grades), Friåkare/Alpint/CrossFit from published data, 13 new tests, times as a clock; migrations `20261218000001`–`0003`, no new secret) live 2026-12-17, tag `888b3c2`, version `5d63f2ed…`**; the how-to-connect film on Koppla din AI (PR #126) + byte ranges for `/video/*` so it plays on iPhone (PR #127: `[assets] binding = "ASSETS"`, `/video/*` in `run_worker_first`, `server/media/range.ts` — no migration, no new secret) live 2026-12-17, tag `ac11bc3`, version `34349c9a…`; **building on the phone (PR #129: exercises, workouts and programs as soft-card pages under `/train/build/*`, reached from Konto → Skapa; the exercise gallery with `GET /api/exercises/:orgId/images` — Worker + SPA, no migration, no new secret) live 2026-12-17, tag `72a3205`, version `976f7a58…`**; **a clock around a block (PRs #131, #132, spec `docs/superpowers/specs/2026-12-23-wod-formats-design.md`: for time, AMRAP and EMOM with one clock and one result, calories, men/women pairs, open API 1.15.0; migration `20261223000001`, no new secret) live 2026-12-23, tag `5f9c7dd`, version `f16b4b44…`**; **every text of a workout in every language (PR #134: `goal_translations`, `text_translations`, `notes_translations`, and the app shows translated descriptions; open API 1.16.0 — Worker only, no migration, no new secret) live 2026-12-23, tag `b5e213c`, version `a11b7f77…`**; **the session view (PR #136, spec `docs/superpowers/specs/2026-12-23-session-view-design.md`: every exercise open with its film, one set alone on the screen, one save per superset round, one card per clock) together with supersets as one card, "Starta om passet", one active program at a time and favourite programs (spec `docs/superpowers/specs/2026-12-23-supersets-one-program-design.md`, open API 1.17.0; migrations `20261224000001`–`0005`, no new secret) live 2026-12-23, tag `728bdf3`, version `4596166c…`** — the first migration paused the one program that was not trained last (row backup in `gitignored/prod-backup-2026-12-23/`); **every rest starts with one tap (PR #138: a rest row under the set or the round it comes after, each with its own length; back on the phone closes the open layer instead of leaving the session — frontend only, no migration, no new secret) live 2026-12-23, tag `258cff4`, version `77c04cca…`**; later slices follow through the same skill). Production: the Supabase project `vttihgjpwlotrjwrxrfo`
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

## Redesigning a page — MANDATORY

"Make a new design for X" means new shapes inside the rules that exist, never a page from a blank
sheet (Erik, 2026-11-24, after the rebuilt session player could be dragged sideways on the phone
while Idag and Program could not). Before writing UI: read `app/DESIGN_SYSTEM.md` (the contract,
"The phone frame", the section for the surface you are on) and the reference page it names.
Before saying a phone page is done: run "The phone frame" check at 320 and 375 px with the
longest real content, every sheet and full-screen layer of the page included, and keep
`app/src/styles.test.ts` green. A rule you had to discover goes into `app/DESIGN_SYSTEM.md` in the
same PR.

## Product direction

Decided 2026-11-22 (`docs/superpowers/specs/2026-11-22-one-space-open-api-design.md`): one
account = one space; an open API that can do everything; follow = your own editable copy; the
phone only follows and trains; one shared exercise list. **Where the work stands and what is
still open: §0 of that spec** (kept current), with the slice table in `docs/ROADMAP.md` under
"One account, one space, open API". `docs/ROADMAP.md` and
`docs/DOMAIN-MODEL.md` describe the earlier coach-and-athlete product and are kept as history
where they disagree with the spec.
