# Slice 1 — Auth + organizations + memberships — design

Status: approved in conversation 2026-08-18 (Erik), ready for the implementation plan.
Roadmap row: `docs/ROADMAP.md` slice 1 ("full" version — decision A, not the thin MVP cut).

## 1. Outcome — what is true when slice 1 is on `main`

**End-to-end locally (workerd + local Supabase):**

1. Jimmy opens `/signup`, creates an account (email + password + display name), confirms the email
   (Mailpit locally), logs in on `/login`.
2. With no membership he lands on `/` (org picker) with an inline "Create organization" form,
   creates "Finsk Sisu" and becomes `owner`.
3. He is redirected to `/o/<orgId>/coach` — an empty coach shell with navigation
   (Home · Members · Settings · Account · Train · Log out).
4. `/konto` works: display name, language (sv/en), change password (GoTrue reauthentication
   flow), GDPR export, recent activity.
5. `/forgot-password` sends a reset mail; `/reset-password` sets a new password.
6. Reloading `/o/<orgId>/…` never switches tenant; an org the user is not a member of answers a
   uniform 404 page. Cross-org API calls answer uniform 403/404.
7. An `athlete` member (created by hand in slice 1 — invitations are slice 2) sees only
   `/o/<orgId>/train` with a calm empty state.

**Platform primitives every later slice reuses:** `authMiddleware` (real JWT validation),
`org-access.ts` (`requireMembership`, `requireRole`, `requireSelfOrCoach`, `checkMembership`,
`assertBelongsToOrg`, `OBJECT_REGISTRY`, `pickAllowed`, `isSelfCredentialChange`),
`platform-admin.ts` (fail-closed stub), `AuthProvider`/`ProtectedRoute`, `OrgProvider`/
`useActiveOrg`, `useOrgHref`, query keys with `orgId`, the first `components/ui` set, i18n files
for auth/org/account.

**Not in slice 1:** invitations (slice 2), any training-domain table, API keys, delete account,
production deploy (separate step through the `deploy-to-production` skill after Erik has seen the
UI locally).

## 2. Decisions taken in the design conversation

| # | Decision | Rationale |
|---|---|---|
| D1 | Full slice 1 (roadmap row), not the thin MVP cut | Primitives are cheap now, expensive to retrofit (the keyholder lesson) |
| D2 | One account type, three membership roles (`owner`/`coach`/`athlete`) | Same person may be coach in one org and athlete in another; owner = coach + org authority |
| D3 | Open signup + explicit "Create organization" page (keyholder model); `/signup` linked only from `/login`, start-page CTAs stay on `/login` | Auto-creating an org would give misrouted athletes their own empty org; closed signup would make slice 2 a hard blocker |
| D4 | `/konto` = display name + locale, change password (reauth), GDPR export, recent events. **No** delete-account yet (⬜ in PRD until training data exists) | Nothing personal to erase yet beyond email/name; "leave org" + export covers slice 1 |
| D5 | Build strategy = hybrid: **port** keyholder's hardened primitives (auth, org-access, auth.tsx, user routes) line by line, stripping keyholder-only baggage at the port; **write new** the migrations, `organization/` routes and all pages | Proven security edges without importing company-lock/logo/terms/destroy code |
| D6 | Athletes cannot list org members in slice 1 (`GET …/members` is owner/coach) | G6 spirit — an athlete reads nothing about other athletes |
| D7 | Last-owner protection lives in TypeScript, not a DB trigger | keyholder's DB-side version caused more problems than it solved |
| D8 | Role-based landing after login/org pick: owner/coach → `/coach`, athlete → `/train`; a coach can always switch to `/train` | Owner and coach share one experience; a coach is also a valid athlete in their org |
| D9 | No auto-jump to an org on `/` — explicit choice always (0 orgs → inline create form; 1+ → list) | `docs`/PRD rule: reload/redirect never silently picks tenant |

## 3. Database (two migrations)

Conventions for both: `SET search_path = public, pg_temp` on every function; `(select
auth.uid())` in policies; separate policies per verb (never `FOR ALL` next to `FOR SELECT`);
`extensions.` schema for extension functions; `supabase db lint` at zero warnings.

### 3.1 `0001_auth_core.sql`

- `user_profiles` — `id uuid PK REFERENCES auth.users(id) ON DELETE CASCADE`, `display_name text
  NOT NULL`, `email text`, `locale text NOT NULL DEFAULT 'sv' CHECK (locale IN ('sv','en'))`,
  `is_active boolean NOT NULL DEFAULT true`, `created_at`, `updated_at`.
  - Trigger `handle_new_user` (AFTER INSERT on `auth.users`, SECURITY DEFINER): inserts the
    profile with `display_name = COALESCE(raw_user_meta_data->>'display_name',
    split_part(email,'@',1))`.
  - Trigger `handle_user_updated` (AFTER UPDATE OF email on `auth.users`): syncs `email`.
  - Trigger `trg_user_event_profile_updated` (AFTER UPDATE): writes `profile_updated` with a
    field diff into `user_events` (only `display_name`, `email`, `locale`, `is_active`);
    `performed_by` = the profile's own user (self-service is the only writer in slice 1).
- `user_events` — append-only audit: `id`, `user_id uuid NOT NULL`, `performed_by uuid`,
  `user_display_name text NOT NULL`, `performed_by_display_name text`, `org_id uuid NULL`,
  `event_type text NOT NULL CHECK (event_type IN ('login','logout','profile_updated',
  'password_changed','membership_created','membership_updated','membership_removed',
  'org_created','org_updated','gdpr_data_exported'))`, `occurred_at`, `ip_address inet`,
  `user_agent text`, `details jsonb NOT NULL DEFAULT '{}'`, `created_at`. Index
  `(user_id, occurred_at DESC)`. Slice 2 extends the CHECK with `invitation_*`.
  - RPC `insert_user_event(p_user_id, p_performed_by, p_event_type, p_org_id, p_ip_address,
    p_user_agent, p_details)` — SECURITY DEFINER, resolves display names, `REVOKE FROM PUBLIC,
    anon, authenticated`, `GRANT EXECUTE TO service_role`.
- RLS on both: `SELECT` where `(select auth.uid()) = id` / `= user_id`; no client INSERT/UPDATE/
  DELETE policies (all writes via service role from the Worker).

### 3.2 `0002_organizations.sql`

- `organizations` — `id`, `name text NOT NULL`, `slug text NOT NULL UNIQUE`, `created_by uuid`,
  `created_at`, `updated_at`, `deleted_at timestamptz NULL`. No audit trigger: `org_created` /
  `org_updated` events are written from the route engines (`create.ts` / `update.ts`), where the
  performer is known — the same pattern as the membership events. (The PRD's "audit trigger"
  cell for `organizations` is corrected to "events from TS" in the same PR.)
- `organization_memberships` — `id`, `org_id uuid NOT NULL REFERENCES organizations(id)`,
  `user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`, `role text NOT NULL CHECK
  (role IN ('owner','coach','athlete'))`, `invited_by uuid`, `created_at`. `UNIQUE (org_id,
  user_id)`; index on `user_id`.
- `is_org_member(_org_id uuid) RETURNS boolean` — `sql STABLE SECURITY DEFINER`, callable by
  `authenticated` (used by RLS + future Realtime).
- `create_organization_with_owner(p_name text, p_slug text, p_user_id uuid) RETURNS uuid` —
  SECURITY DEFINER, orchestration only (INSERT org, INSERT owner membership, one transaction),
  `REVOKE FROM PUBLIC, anon, authenticated`, `GRANT EXECUTE TO service_role`.
- RLS: `organizations` SELECT where `is_org_member(id)`; `organization_memberships` SELECT where
  `is_org_member(org_id)`; no client writes.
- View `active_organizations` (`deleted_at IS NULL`).

## 4. Server

### 4.1 Middleware

- `server/middleware/auth.ts` (replaces the slice-0 stub): Bearer JWT → `supabase.auth.getUser
  (token)` → `c.set('userId', user.id)`. Local-only service-role bypass: only when
  `config.supabaseUrl` host is `localhost`/`127.0.0.1`; otherwise 403. Uniform `401 {error:
  'Unauthorized'}`. `/api/health` and `/public/*` remain in front of the wall. An api-key branch is
  left as a documented extension point for slice 8 (no dead code).
- `server/middleware/org-access.ts` — port of keyholder `company-access.ts` renamed
  (`company` → `org`): `requireMembership(supabase)` (sets `orgId`, `memberRole`),
  `requireRole(...roles)`, `checkMembership(supabase, userId, orgId)`, `OBJECT_REGISTRY` (slice
  1: `organization`, `membership`; grows per slice), `assertBelongsToOrg`,
  `assertAllBelongToOrg`, `pickAllowed(body, WRITABLE_FIELDS)`, `isSelfCredentialChange`,
  `objectDenied()` (uniform 404). **New:** `requireSelfOrCoach(paramName)` — passes when
  `c.req.param(paramName) === userId` or `memberRole ∈ {owner, coach}`, else uniform 404. Dropped
  at the port: `requireUnlockedCompany`, `fyBelongsToCompany`, terms-gate.
- `server/middleware/platform-admin.ts` — `requirePlatformAdmin()` fail-closed stub (always
  403) with a test; G9 single source for later.

### 4.2 `server/organization/` → `/api/organizations`

| Verb | Route | Gate | Behaviour |
|---|---|---|---|
| POST | `/` | G1 | `create.ts`: slug from name (unique suffix on clash), RPC `create_organization_with_owner`, event `org_created`; returns org + role |
| GET | `/` | G1 | my orgs with my role (org picker) |
| GET | `/:orgId` | G2 | org detail |
| GET | `/:orgId/my-role` | G2 | `{ role }` |
| PATCH | `/:orgId` | G2 + G4 `owner` | `update.ts`, `WRITABLE_FIELDS = ['name']` (G5), event `org_updated` |
| GET | `/:orgId/members` | G2 + G4 `owner`,`coach` | members with `display_name`, `email`, `role`, `created_at` (D6) |
| PATCH | `/:orgId/members/:userId` | G2 + G3 + G4 `owner` | role change; last-owner guard (cannot demote the only owner, incl. self); event `membership_updated` |
| DELETE | `/:orgId/members/:userId` | G2 + G3 + (`owner` **or** self) | remove / leave; last-owner guard; event `membership_removed`; revokes the removed user's sessions (`auth.admin.signOut(userId,'global')`, G7) |

### 4.3 `server/user/` → `/api/user` (port)

`GET /profile`, `PATCH /profile` (`WRITABLE_FIELDS = ['display_name','locale']`),
`POST /login-event`, `POST /logout-event`, `POST /password-changed-event`, `GET /events` (mine,
latest 50), `GET /gdpr-export` (profile + memberships + events as JSON, `Content-Disposition:
attachment`, logs `gdpr_data_exported`).

### 4.4 Hygiene

All errors `c.json({ error: '<fixed string>' }, status)`; never `String(err)` to the client
(G8). Both modules mounted in `server/mountRoutes.ts` — the ONE list.

## 5. Frontend

### 5.1 Lib / plumbing

- `lib/auth.tsx` — `AuthProvider` (port): `session`, `user`, `loading`, `signIn`, `signUp`,
  `signOut`; posts login/logout events. `ProtectedRoute` → `/login?redirect=<path>` (only
  same-origin relative paths are honoured on return).
- `lib/auth-errors.ts` — maps GoTrue errors to uniform translated messages.
- `lib/org-context.tsx` — `OrgProvider` + `useActiveOrg()` → `{ orgId, org, role, loading }`
  from the URL + `GET /api/organizations/:orgId` and `/my-role`; non-member → `NotFoundPage`.
- `lib/org-href.ts` — `useOrgHref()`.
- `lib/query-keys.ts` — `qk.orgs()`, `qk.org(orgId)`, `qk.myRole(orgId)`, `qk.members(orgId)`,
  `qk.profile()`, `qk.events()`.
- `hooks/useOrganizations.ts`, `hooks/useMembers.ts`, `hooks/useProfile.ts` — `authFetch` only.

### 5.2 Routes

| Route | Page | Notes |
|---|---|---|
| `/` signed out | `StartPage` (exists) | unchanged |
| `/login`, `/signup`, `/forgot-password`, `/reset-password` | `features/auth/*` | `/reset-password` is the mail-link landing |
| `/` signed in | `OrgPickerPage` | 0 orgs → inline create form; 1+ → list with role badge; explicit choice only (D9) |
| `/konto` | `AccountPage` | profile, locale, change password (reauth), GDPR export button, activity list |
| `/o/:orgId/coach` | `CoachHomePage` | empty shell: greeting + "coming next" (per slice) |
| `/o/:orgId/coach/members` | `MembersPage` | list, role change (owner), remove/leave; invite button arrives in slice 2 |
| `/o/:orgId/coach/settings` | `OrgSettingsPage` | name (owner) |
| `/o/:orgId/train` | `TrainHomePage` | calm empty state ("Jimmy har inte tilldelat ett program än") |
| `*` under `/o/:orgId` | `NotFoundPage` | uniform |

### 5.3 Shells and components

- `CoachLayout` — dark-ink sidebar: Home · Members · Settings · Account · Train · Log out. Nav
  entries for future pages are added per slice — no grey placeholders. `RoleGate(owner|coach)` in
  front (UX only; the server enforces).
- `TrainLayout` — bottom bar, `max-w-[520px]`, one tab "Idag" for now.
- `components/ui/` first set, copied exactly from `DESIGN.md` "Components": `Button`, `Input`,
  `Field`, `Card`, `Badge`, `EmptyState`, `PageHeader`. Auth pages use these — never
  `start.css`.
- i18n: `locales/sv/{auth,org,account}.json` + `en/*` in the same PR; parity test covers them.

## 6. Auth flows and e-mail

- Signup: `supabase.auth.signUp({ email, password, options: { data: { display_name } } })` →
  confirmation mail → profile via trigger. Page shows "check your mail".
- Login: `signInWithPassword` → `POST /api/user/login-event` → role-based landing (D8). Uniform
  error copy, never raw GoTrue text.
- Forgot: `resetPasswordForEmail(email, { redirectTo: PUBLIC_APP_URL + '/reset-password' })`;
  always answers "if the account exists we sent a mail" (no enumeration). `/reset-password` →
  `updateUser({ password })`.
- Change password signed in: `reauthenticate()` → OTP by mail → `updateUser({ password, nonce
  })`; OTP length taken from the response, never hardcoded → `POST /api/user/password-changed-
  event`.
- Membership removal revokes sessions server-side (G7).
- Parity: local `supabase/config.toml` and prod auth config (site_url `https://finsksisu.app`,
  redirect allow-list incl. `/reset-password`, email confirmation on, SMTP via Resend) — prod
  side is applied through the `deploy-to-production` skill, verified, never written from memory.

## 7. Tests

- **Unit (workerd):** `org-access.test.ts` (each primitive: member / non-member / role /
  object-bind uniform 404 / `requireSelfOrCoach`), `auth.test.ts` (valid JWT, invalid, service
  bypass local vs prod URL → 403), `platform-admin.test.ts` (fail-closed), `pickAllowed`.
- **Integration (local Supabase):** create org → owner membership atomic; list mine; update
  ignores non-allow-listed fields; members list; role change; **last-owner guard** (demote +
  leave); remove revokes session; user profile / events / gdpr-export.
- **Security (DoD):** cross-org denial (member of A on B's routes → uniform 403/404); athlete
  cannot change roles or list members; the slice-0 auth-wall test stays.
- **App (jsdom):** `ProtectedRoute` redirect with safe `?redirect=`, `OrgPicker` no auto-jump,
  locale parity.

## 8. Docs, delivery, gate

- Same PR updates: `ARCHITECTURE_PRD.md` (domains/tables/pages ⬜→✅, "delete account" ⬜ row),
  `docs/ROADMAP.md` (slice 1 ✅), `app/FRONTEND.md` (actual file names), `PENDING-SECURITY-
  REVIEW.md` (slice 1 into the queue + G1–G9 checklist), `docs/DIRECTORY_STRUCTURE.md`,
  `supabase/MIGRATIONS.md` if needed.
- One worktree (`../jt-slice-1`, branch `work/slice-1-auth-org`), one PR, logical commits
  (migrations → middleware → routes → frontend → docs). UI shown locally on port 5195 before the
  PR is opened. Gate report (G1–G9 ✅ / N/A / ⚠️) in the PR description.
- Production deploy is a separate step via the deploy skill after Erik's local OK.
