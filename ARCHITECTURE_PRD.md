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
| Email | Mailpit :54624 (auth) + Resend (app mail) | Resend | Invitations, password reset |
| Scheduled / background work | none in Phase 1 (cron would be `scheduled()` triggered via `/__scheduled`; queues emulated by Miniflare) | `[triggers] crons` / Cloudflare Queues in `wrangler.toml` | Never a `setInterval` twin |
| Config | `.dev.vars` (server-side, gitignored) + `app/.env` (`VITE_*`) | `wrangler secret put` (+ `--env staging`) | `worker-configuration.d.ts` generated from `wrangler.toml` |

---

## 2. Server domains (`server/<domain>/`)

| Folder | Responsibility | Routes mounted at | Status |
|---|---|---|---|
| `middleware/` | `auth.ts` (JWT / api-key / local service bypass), `org-access.ts` (`requireMembership`, `requireRole`, `requireSelfOrCoach`, `checkMembership`, `assertBelongsToOrg`, `OBJECT_REGISTRY`, `pickAllowed`), `platform-admin.ts` | — | 🟨 slice 0: `auth.ts` is a fail-closed stub (uniform 401 on every `/api/*`; regression test `tests/security/auth-wall.test.ts`); JWT/api-key + org-access land in slice 1 |
| `organization/` | create org (+owner membership), update (allow-list), list mine, members, role changes (ceiling + last-owner), leave | `/api/organizations` | ⬜ |
| `invitations/` | create/list/revoke invitations, public by-token, accept, create-account | `/api/invitations`, `/public/invitations` | ⬜ |
| `user/` | profile, login/logout events, GDPR export, delete account | `/api/user` | ⬜ |
| `exercise/` | library CRUD, soft-delete, media upload/download (magic bytes, attachment) | `/api/exercises` | ⬜ |
| `workout/` | workouts + rows, `prescription.ts` schema + validation, duplicate | `/api/workouts` | ⬜ |
| `program/` | programs + days, mode rules, duplicate, template flag | `/api/programs` | ⬜ |
| `program-schedule/` | `next.ts` — today/next per assignment (pure function + loader), calendar view | (used by assignment/athlete routes) | ⬜ |
| `assignment/` | assign, pause/resume/complete, list per athlete / per program | `/api/assignments` | ⬜ |
| `session/` | start (snapshot), log set, complete (advance cursor atomically), correct, history | `/api/sessions` | ⬜ |
| `athlete/` | athlete-facing read models: today, upcoming, history summary | `/api/athlete` | ⬜ |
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
| `organizations` | (self) | `deleted_at` | audit trigger | organization/* | ⬜ |
| `organization_memberships` | `org_id` | hard (membership removal revokes sessions) | UNIQUE (org,user), role CHECK, last-owner guard in TS | all | ⬜ |
| `user_profiles` | — (user) | — | trigger → `user_events` | user/* | ⬜ |
| `user_events` | — | — | append-only | user/* | ⬜ |
| `invitations` | `org_id` | — | token UNIQUE, expiry | invitations/* | ⬜ |
| `exercises` | `org_id` (NULL = global, Phase 2) | `deleted_at` | no hard delete when referenced | exercise/*, workout/*, session/* | ⬜ |
| `workouts` | `org_id` | `deleted_at` | — | workout/*, program/* | ⬜ |
| `workout_exercises` | via workout | hard (template rows) | UNIQUE (workout, position) | workout/* | ⬜ |
| `programs` | `org_id` | `deleted_at` | `schedule_mode` CHECK | program/* | ⬜ |
| `program_days` | via program | hard | mode-consistency CHECK, UNIQUEs | program/*, program-schedule/* | ⬜ |
| `program_assignments` | `org_id` | — (status) | partial UNIQUE one-active | assignment/*, athlete/* | ⬜ |
| `workout_sessions` | `org_id` + `athlete_user_id` | `deleted_at` | completed → immutable; no hard delete | session/*, athlete/* | ⬜ |
| `set_logs` | via session | — | immutable after completion; `exercise_id` NOT NULL; `outcome` CHECK done/adjusted/skipped | session/* | ⬜ |
| `workout_favorites` | `org_id` + `athlete_user_id` | hard (toggle) | UNIQUE (org, workout, athlete); self-scope | favorites/*, athlete/* | ⬜ |
| `api_keys` | `org_id` + `created_by` | `revoked_at` | hash-only storage, scopes CHECK | api-keys/*, middleware/auth | ⬜ |
| `api_key_audit` | `org_id` | — | append-only | api-v1/* | ⬜ |
| `exercise_chart` (Phase 2) | global | — | seed-protected like keyholder's global templates | reports/* | ⬜ |

Views: `active_exercises`, `active_workouts`, `active_programs`, `active_sessions` (filter
`deleted_at IS NULL`).

---

## 4. Frontend pages

Two surfaces under `/o/:orgId/*`. Coach dashboard is desktop-first (dense, builder UIs); athlete
surface is mobile-first (few words, big targets). Both must be usable on both.

### 4.1 Public / user-scoped

| Route | Page | Hooks → endpoints | Status |
|---|---|---|---|
| `/login`, `/signup`, `/forgot-password` | auth pages | Supabase auth | ⬜ |
| `/accept-invite?token=` | public accept | `GET /public/invitations/by-token/:t`, `POST /api/invitations/accept` | ⬜ |
| `/konto` | profile, password, GDPR export | `/api/user/*` | ⬜ |
| `/` (signed out) | **public start page** — marketing landing (`features/start/StartPage.tsx` + `start.css`, a 1:1 port of the TUR reference design; own scoped stylesheet, not the app design system). Sections: hero → intro → three steps → photo band → coach/app cards (on mobile ≤ 820px the photo band sits directly under the intro, before the three steps) → Instagram grid (curated tiles in `instagram-posts.ts`, click → official embed in a `<dialog>` player; embed.js loads on first click only, JT-F001) | none (static; all CTAs → `/login`) | ✅ |
| `/` (signed in) | org picker / redirect to last org **only via explicit choice** | `GET /api/organizations` | ⬜ |

### 4.2 Coach dashboard `/o/:orgId/coach/*` (roles owner/coach)

| Route | Page | Hooks → endpoints | Status |
|---|---|---|---|
| `/coach` | overview: athletes, active programs, recent sessions | `/api/athlete/overview` | ⬜ |
| `/coach/exercises`, `/coach/exercises/:id` | library list + editor | `useExercises` → `/api/exercises` | ⬜ |
| `/coach/workouts`, `/coach/workouts/:id` | workout builder | `useWorkouts` → `/api/workouts` | ⬜ |
| `/coach/programs`, `/coach/programs/:id` | program builder (sequence list / weekly grid) | `usePrograms` → `/api/programs` | ⬜ |
| `/coach/athletes`, `/coach/athletes/:userId` | athletes, assign program, view logs | `/api/assignments`, `/api/sessions` | ⬜ |
| `/coach/members` | members + invitations | `/api/organizations/:orgId/members`, `/api/invitations` | ⬜ |
| `/coach/api` | API keys + prompt kit | `/api/api-keys` | ⬜ |
| `/coach/settings` | org settings | `/api/organizations/:orgId` | ⬜ |

### 4.3 Athlete surface `/o/:orgId/train/*` (any member; athlete sees only self)

| Route | Page | Hooks → endpoints | Status |
|---|---|---|---|
| `/train` | Today / next workout, start button | `useToday` → `/api/athlete/today` | ⬜ |
| `/train/session/:sessionId` | set-by-set logging | `/api/sessions/:id/*` | ⬜ |
| `/train/program` | my program overview + progress | `/api/assignments/mine` | ⬜ |
| `/train/history`, `/train/history/:sessionId` | past sessions | `/api/sessions?mine=1` | ⬜ |
| `/train/favorites` | my favourite workouts, start ad hoc | `useFavorites` → `/api/favorites` | ⬜ |

---

## 5. Cross-cutting

- Query keys: `['orgs']`, `['org', orgId, 'exercises', …]` etc. — `orgId` in every key
  (`app/src/lib/query-keys.ts`).
- Realtime: `onOrgTableChange()` on `workout_sessions` so a coach watching an athlete sees live
  progress (nice-to-have; not Phase 1 critical).
- i18n: `app/src/locales/sv/*.json` source, `en/*.json` parity-tested.
- Security state: `PENDING-SECURITY-REVIEW.md`; gate: `docs/security/ACCESS-CONTROL-GATE.md`.
