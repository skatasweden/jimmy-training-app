# Slice 1 — Auth + Organizations + Memberships — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Real auth (JWT), `user_profiles`/`user_events`, `organizations`/`organization_memberships`, the access-control primitives, `/api/user` + `/api/organizations`, and the first app surfaces (login/signup/forgot/reset, org picker, `/konto`, empty coach + train shells) — end-to-end locally on workerd + local Supabase.

**Architecture:** Two migrations (DB = tables + RLS + protection + orchestration RPCs, no business logic) → `server/middleware/{auth,org-access,platform-admin}.ts` (ported from keyholder, renamed company→org, baggage dropped) → `server/user/` + `server/organization/` engines and thin Hono routers mounted in the ONE list → React SPA: `AuthProvider`/`ProtectedRoute`, `OrgProvider`/`useActiveOrg`, hooks over `authFetch`, `components/ui`, i18n namespaces `auth`/`org`/`account`.

**Tech Stack:** TypeScript ESM, Hono 4 on Cloudflare Workers (workerd, `@cloudflare/vite-plugin`), Supabase (Postgres 17 + GoTrue) local on 54621/54622, `@supabase/supabase-js` 2, React 19, Vite 8, TanStack Query 5, react-router 7, i18next, Tailwind 3, vitest 4 (`@cloudflare/vitest-pool-workers` for `tests/**`, jsdom for `app/src/**`).

**Spec:** `docs/superpowers/specs/2026-08-18-slice-1-auth-org-design.md` (read it first — this plan argues from it). Decisions D1–D9 there are settled; do not re-open them.

## Global Constraints

Copied from the spec / CLAUDE.md — every task's requirements implicitly include these:

- **Worktree:** all work in `/Users/erikwennberg/Desktop/jt-slice-1` on branch `work/slice-1-auth-org`, dev server on **port 5195**. Never touch `/Users/erikwennberg/Desktop/Project-jimmy-training-app` (the user's folder, stays on `main`, port 5190).
- **Server code is workerd code:** no `node:*` imports, no `process.env` (config comes from `AppConfig`), no `fs`. `npm run typecheck` (never bare `tsc`).
- **RLS does not protect routes** — every route enforces tenant/role/self-scope in TS via the primitives in `server/middleware/org-access.ts`. Gate G1–G9 (`docs/security/ACCESS-CONTROL-GATE.md`) applies to every route.
- **Uniform denial bodies:** `401 {"error":"unauthorized"}` · `403 {"error":"forbidden"}` (membership/role) · `404 {"error":"not_found"}` (object bind / non-member org / unknown route). Never `String(err)` to the client (G8). Note: the spec writes `'Unauthorized'`; the slice-0 test and `mountRoutes` already use snake-case codes (`internal_error`, `not_found`) — keep **`unauthorized`** (existing test `tests/security/auth-wall.test.ts` stays green).
- **Hand SQL locally:** there is no host `psql` — use `docker exec -i supabase_db_jimmy-training psql -U postgres -d postgres` (the local stack's DB container).
- **Migrations:** `supabase/migrations/YYYYMMDDHHMMSS_name.sql`, `SET search_path = public, pg_temp` on every function, `(select auth.uid())` in policies, separate policies per verb, SECURITY DEFINER RPCs `REVOKE … FROM PUBLIC, anon, authenticated; GRANT … TO service_role` in the same file, `extensions.` schema for extension functions, `supabase db lint --fail-on error` at zero.
- **Frontend:** UI text via `t()` — Swedish source in `app/src/locales/sv/*.json`, English in `en/*.json` in the same task; locale JSON has **sorted keys** (`npm run lint:locales`). Every org page lives under `/o/:orgId/*`, reads `useActiveOrg()`, links via `useOrgHref()`, `orgId` in every query key, hooks `enabled: !!orgId`. Frontend calls relative `/api/...` through `authFetch()` only. Design tokens/classes exactly as `DESIGN.md` (Fraunces + DM Sans, beige desk, white cards `rounded-[18px]`, one `accent` per screen). Auth pages never import `start.css`.
- **Roles:** `owner` / `coach` / `athlete`. Owner/coach land on `/o/:orgId/coach`, athlete on `/o/:orgId/train`. Athletes cannot list members (D6). Last-owner protection in TS (D7). No auto-jump on `/` (D9).
- **Copy:** the coach is presented as "Jimmy" in athlete-facing copy (memory: feedback-copy-say-jimmy), plain Swedish, proper å/ä/ö.
- **Commits:** conventional commits, English. Commit after every task (logical order migrations → middleware → routes → frontend → docs).
- **Not in slice 1:** invitations, training tables, API keys, delete account, production deploy.

Deviations from the spec text decided in this plan (each with reason):
1. Session revoke on membership removal uses the `revoke_user_sessions(p_user_id)` RPC (deletes `auth.sessions` + `auth.refresh_tokens`) instead of `auth.admin.signOut(userId,'global')` — that supabase-js method takes a **JWT**, not a user id, so it cannot revoke another user. The RPC is the gate file's own G7 pattern. Revoke fires when an owner removes someone else; a self-leave does not log the leaver out (their JWT stays valid until expiry either way).
2. `redirectTo` for password reset / `emailRedirectTo` for signup use `window.location.origin` (frontend has no `PUBLIC_APP_URL`; same origin by construction). The local port-pool origins are added to `supabase/config.toml` `additional_redirect_urls` so mail links work on 5195–5197.
3. Migration file names are timestamped (`20260818000001_auth_core.sql`, `20260818000002_organizations.sql`) per `supabase/MIGRATIONS.md`, and `MIGRATIONS.md`'s "planned baseline" list is replaced by the real one.

---

## File structure (what gets created / modified)

```
supabase/config.toml                       (modify: additional_redirect_urls + port pool)
supabase/migrations/20260818000001_auth_core.sql        (create)
supabase/migrations/20260818000002_organizations.sql    (create)

server/app-env.ts                          (create: AppEnv type = Auth + Org variables)
server/middleware/auth.ts                  (replace stub: JWT via getUser, local-only service bypass)
server/middleware/org-access.ts            (create: port of company-access.ts)
server/middleware/platform-admin.ts        (create: fail-closed stub)
server/user/events.ts                      (create: logUserEvent + clientInetAddress)
server/user/routes.ts                      (create: /api/user)
server/organization/slug.ts                (create: slugify)
server/organization/create.ts              (create: createOrganization engine)
server/organization/update.ts              (create: WRITABLE_FIELDS + updateOrganization)
server/organization/members.ts             (create: list / changeRole / remove + last-owner guard)
server/organization/routes.ts              (create: /api/organizations)
server/mountRoutes.ts                      (modify: mount both routers, pass supabase to auth)
worker/src/index.ts                        (unchanged)

tests/helpers/users.ts                     (create: createTestUser / api() / cleanup)
tests/helpers/fake-supabase.ts             (create: tiny chainable fake for unit tests)
tests/unit/org-access.test.ts              (create)
tests/unit/platform-admin.test.ts          (create)
tests/unit/slug.test.ts                    (create)
tests/security/auth-wall.test.ts           (modify: + service bypass prod → 403, bogus JWT)
tests/security/auth-jwt.test.ts            (create: valid JWT reaches a route)
tests/security/cross-org.test.ts           (create)
tests/security/athlete-scope.test.ts       (create)
tests/integration/user.test.ts             (create)
tests/integration/organizations.test.ts    (create)

tailwind.config.ts                         (modify: mono font, deep shadow, keyframes/animations)
app/vitest.config.ts                       (modify: test.env for VITE_SUPABASE_*)
app/src/globals.css                        (modify: WONK 0, tabular-nums, reduced motion)
app/src/locales/index.ts                   (modify: register auth/org/account namespaces)
app/src/locales/{sv,en}/common.json        (modify: loading/actions/nav/notFound keys)
app/src/locales/{sv,en}/auth.json          (create)
app/src/locales/{sv,en}/org.json           (create)
app/src/locales/{sv,en}/account.json       (create)
app/src/components/ui/{Button,Input,Field,Card,Badge,EmptyState,PageHeader}.tsx  (create)
app/src/components/ProtectedRoute.tsx      (create)
app/src/components/RoleGate.tsx            (create)
app/src/components/NotFoundPage.tsx        (create)
app/src/lib/safe-redirect.ts               (create)
app/src/lib/auth-errors.ts                 (create)
app/src/lib/auth.tsx                       (create: AuthProvider/useAuth)
app/src/lib/password-change.ts             (create: reauth-aware change)
app/src/lib/query-keys.ts                  (create)
app/src/lib/org-context.tsx                (create: OrgProvider/useActiveOrg)
app/src/lib/org-href.ts                    (create)
app/src/hooks/useOrganizations.ts          (create)
app/src/hooks/useMembers.ts                (create)
app/src/hooks/useProfile.ts                (create)
app/src/features/auth/AuthShell.tsx        (create: centered card frame)
app/src/features/auth/{LoginPage,SignupPage,ForgotPasswordPage,ResetPasswordPage}.tsx (create)
app/src/features/orgs/OrgPickerPage.tsx    (create)
app/src/features/account/AccountPage.tsx   (create)
app/src/features/coach/CoachLayout.tsx     (create)
app/src/features/coach/home/CoachHomePage.tsx        (create)
app/src/features/coach/members/MembersPage.tsx       (create)
app/src/features/coach/settings/OrgSettingsPage.tsx  (create)
app/src/features/train/TrainLayout.tsx     (create)
app/src/features/train/today/TrainHomePage.tsx       (create)
app/src/App.tsx                            (replace: full route table)
app/src/main.tsx                           (modify: AuthProvider in the stack)
app/src/lib/safe-redirect.test.ts, app/src/components/ProtectedRoute.test.tsx,
app/src/features/orgs/OrgPickerPage.test.tsx           (create)

ARCHITECTURE_PRD.md, docs/ROADMAP.md, app/FRONTEND.md, app/DESIGN_SYSTEM.md,
docs/DIRECTORY_STRUCTURE.md, supabase/MIGRATIONS.md, PENDING-SECURITY-REVIEW.md, SETUP.md (modify)
```

---
## Task 0: Worktree bootstrap (deps, env files, redirect allow-list, green baseline)

**Files:**
- Modify: `supabase/config.toml` (`[auth] additional_redirect_urls`)
- Create (gitignored, local only): `.dev.vars`, `app/.env` in the worktree

**Interfaces:**
- Produces: a worktree where `npx vitest run`, `npm run test:app`, `npm run typecheck` are green before any slice-1 code exists, and GoTrue accepts `redirectTo` on ports 5190/5195/5196/5197.

- [ ] **Step 1: Install dependencies and copy the local env files (values are the same local stack)**

```bash
cd /Users/erikwennberg/Desktop/jt-slice-1
git status --short            # must be clean, branch work/slice-1-auth-org
npm ci
cp /Users/erikwennberg/Desktop/Project-jimmy-training-app/.dev.vars .dev.vars
cp /Users/erikwennberg/Desktop/Project-jimmy-training-app/app/.env app/.env
sed -i '' 's#^PUBLIC_APP_URL=.*#PUBLIC_APP_URL=http://127.0.0.1:5195#' .dev.vars
grep -c 'SUPABASE_URL=http://127.0.0.1:54621' .dev.vars   # expect 1
```

- [ ] **Step 2: Allow the port-pool origins as auth redirect targets**

In `supabase/config.toml`, replace the `additional_redirect_urls` line under `[auth]` with:

```toml
additional_redirect_urls = ["http://127.0.0.1:5190", "http://localhost:5190", "http://127.0.0.1:5195", "http://127.0.0.1:5196", "http://127.0.0.1:5197"]
```

Add this comment line directly above it:

```toml
# 5195–5197 = the parallel-session port pool (CLAUDE.md "Parallel Sessions"): signup-confirmation
# and password-reset mails carry `redirectTo = window.location.origin + path`, and GoTrue only
# honours origins listed here. Prod's allow-list lives in the deploy skill (Step 3, auth config).
```

- [ ] **Step 3: Restart the local Supabase stack so GoTrue reloads the config (short outage on the shared 54621 stack — the user's 5190 server reconnects by itself)**

```bash
cd /Users/erikwennberg/Desktop/jt-slice-1
npx supabase stop && npx supabase start
npx supabase status | grep -E 'API URL|Mailpit|MAILPIT'
```

Expected: API URL `http://127.0.0.1:54621`, Mailpit `http://127.0.0.1:54624`.

- [ ] **Step 4: Prove the baseline is green**

```bash
npm run typecheck && npx vitest run && npm run test:app
```

Expected: all three exit 0 (slice-0 tests: health, auth-wall, config, no-node-imports; app: StartPage, locale parity).

- [ ] **Step 5: Commit the config change**

```bash
git add supabase/config.toml
git commit -m "chore(supabase): allow the local port-pool origins as auth redirect targets"
```

---

## Task 1: Migration `20260818000001_auth_core.sql` — `user_profiles`, `user_events`, triggers, RPCs

**Files:**
- Create: `supabase/migrations/20260818000001_auth_core.sql`

**Interfaces:**
- Produces (used by every later server task): tables `public.user_profiles(id, display_name, email, locale, is_active, created_at, updated_at)`, `public.user_events(id, user_id, performed_by, user_display_name, performed_by_display_name, org_id, event_type, occurred_at, ip_address, user_agent, details, created_at)`; RPCs `insert_user_event(p_user_id uuid, p_performed_by uuid, p_event_type text, p_org_id uuid, p_ip_address inet, p_user_agent text, p_details jsonb) RETURNS uuid` and `revoke_user_sessions(p_user_id uuid) RETURNS void` (both service_role only); trigger `handle_new_user` (profile on signup), `handle_user_updated` (email sync), `trg_user_event_profile_updated` (field diff → `profile_updated`), `set_updated_at()` generic.

- [ ] **Step 1: Write the migration**

```sql
-- 20260818000001_auth_core.sql
-- Slice 1 (auth core): user_profiles + user_events, the auth.users → profile triggers, the
-- append-only audit RPC and the session-revoke RPC. NO business logic here (CLAUDE.md
-- "Architecture"): tables, constraints, RLS, protection triggers, orchestration RPCs only.
-- Conventions: SET search_path on every function, (select auth.uid()) in policies, one policy
-- per verb, SECURITY DEFINER RPCs revoked from PUBLIC/anon/authenticated (supabase/MIGRATIONS.md).

-- ── generic updated_at maintenance ─────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ── user_profiles ──────────────────────────────────────────────────────────────────────────
CREATE TABLE public.user_profiles (
  id           uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL,
  email        text,
  locale       text NOT NULL DEFAULT 'sv' CHECK (locale IN ('sv', 'en')),
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.user_profiles IS 'One row per auth user, created by trigger on signup. Self-service writes only via /api/user (service role).';

CREATE TRIGGER trg_user_profiles_updated_at
  BEFORE UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ── user_events (append-only audit) ────────────────────────────────────────────────────────
CREATE TABLE public.user_events (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                   uuid NOT NULL,
  performed_by              uuid,
  user_display_name         text NOT NULL,
  performed_by_display_name text,
  org_id                    uuid,
  event_type                text NOT NULL CHECK (event_type IN (
                              'login', 'logout', 'profile_updated', 'password_changed',
                              'membership_created', 'membership_updated', 'membership_removed',
                              'org_created', 'org_updated', 'gdpr_data_exported')),
  occurred_at               timestamptz NOT NULL DEFAULT now(),
  ip_address                inet,
  user_agent                text,
  details                   jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at                timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.user_events IS 'Append-only user audit trail (login/logout, profile, memberships, GDPR). Slice 2 extends event_type with invitation_*.';
CREATE INDEX user_events_user_id_occurred_at_idx ON public.user_events (user_id, occurred_at DESC);

CREATE OR REPLACE FUNCTION public.trg_user_events_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'user_events are append-only — no UPDATE or DELETE allowed';
END;
$$;
CREATE TRIGGER trg_user_events_immutable
  BEFORE UPDATE OR DELETE ON public.user_events
  FOR EACH ROW EXECUTE FUNCTION public.trg_user_events_immutable();

-- ── the audit RPC (the ONLY writer the Worker uses) ────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.insert_user_event(
  p_user_id      uuid,
  p_performed_by uuid DEFAULT NULL,
  p_event_type   text DEFAULT 'login',
  p_org_id       uuid DEFAULT NULL,
  p_ip_address   inet DEFAULT NULL,
  p_user_agent   text DEFAULT NULL,
  p_details      jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_name      text;
  v_performer_name text;
  v_event_id       uuid;
BEGIN
  SELECT display_name INTO v_user_name FROM public.user_profiles WHERE id = p_user_id;
  IF p_performed_by IS NOT NULL THEN
    SELECT display_name INTO v_performer_name FROM public.user_profiles WHERE id = p_performed_by;
  END IF;

  INSERT INTO public.user_events (
    user_id, performed_by, user_display_name, performed_by_display_name,
    org_id, event_type, ip_address, user_agent, details)
  VALUES (
    p_user_id, p_performed_by, COALESCE(v_user_name, 'Unknown user'),
    CASE WHEN p_performed_by IS NULL THEN NULL ELSE COALESCE(v_performer_name, 'Unknown user') END,
    p_org_id, p_event_type, p_ip_address, p_user_agent, COALESCE(p_details, '{}'::jsonb))
  RETURNING id INTO v_event_id;

  RETURN v_event_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.insert_user_event(uuid, uuid, text, uuid, inet, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.insert_user_event(uuid, uuid, text, uuid, inet, text, jsonb) TO service_role;

-- ── auth.users → profile ───────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.user_profiles (id, display_name, email)
  VALUES (
    NEW.id,
    COALESCE(NULLIF(NEW.raw_user_meta_data->>'display_name', ''), split_part(NEW.email::text, '@', 1)),
    NEW.email
  );
  RETURN NEW;
END;
$$;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE OR REPLACE FUNCTION public.handle_user_updated()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.user_profiles SET email = NEW.email WHERE id = NEW.id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER on_auth_user_updated
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_user_updated();

-- ── profile diff → user_events (self-service is the only writer in slice 1) ────────────────
CREATE OR REPLACE FUNCTION public.trg_user_event_profile_updated()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_changes jsonb := '{}'::jsonb;
BEGIN
  IF OLD.display_name IS DISTINCT FROM NEW.display_name THEN
    v_changes := v_changes || jsonb_build_object('display_name', jsonb_build_object('old', OLD.display_name, 'new', NEW.display_name));
  END IF;
  IF OLD.email IS DISTINCT FROM NEW.email THEN
    v_changes := v_changes || jsonb_build_object('email', jsonb_build_object('old', OLD.email, 'new', NEW.email));
  END IF;
  IF OLD.locale IS DISTINCT FROM NEW.locale THEN
    v_changes := v_changes || jsonb_build_object('locale', jsonb_build_object('old', OLD.locale, 'new', NEW.locale));
  END IF;
  IF OLD.is_active IS DISTINCT FROM NEW.is_active THEN
    v_changes := v_changes || jsonb_build_object('is_active', jsonb_build_object('old', OLD.is_active, 'new', NEW.is_active));
  END IF;

  IF v_changes = '{}'::jsonb THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.user_events (user_id, performed_by, user_display_name, performed_by_display_name, event_type, details)
  VALUES (NEW.id, NEW.id, NEW.display_name, NEW.display_name, 'profile_updated', v_changes);
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_user_event_profile_updated
  AFTER UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.trg_user_event_profile_updated();

-- ── session revoke (G7: membership removal / credential change revokes sessions) ────────────
CREATE OR REPLACE FUNCTION public.revoke_user_sessions(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Deleting the session cascades its refresh_tokens; the explicit sweep catches legacy rows
  -- with session_id NULL. auth.refresh_tokens.user_id is varchar, hence the cast.
  DELETE FROM auth.sessions WHERE user_id = p_user_id;
  DELETE FROM auth.refresh_tokens WHERE user_id = p_user_id::text;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.revoke_user_sessions(uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.revoke_user_sessions(uuid) TO service_role;

-- ── RLS: read-own only; all writes go through the Worker (service role) ────────────────────
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_events   ENABLE ROW LEVEL SECURITY;

CREATE POLICY user_profiles_select_own ON public.user_profiles
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = id);

CREATE POLICY user_events_select_own ON public.user_events
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);
```

- [ ] **Step 2: Apply and lint**

```bash
cd /Users/erikwennberg/Desktop/jt-slice-1
npx supabase migration up
npx supabase db lint --fail-on error
```

Expected: `Applying migration 20260818000001_auth_core.sql...` then lint prints no errors (warnings must also be zero — if `function_search_path_mutable` or `auth_rls_initplan` shows up, fix the function/policy, do not suppress).

- [ ] **Step 3: Smoke the trigger by hand (psql via the CLI)**

```bash
docker exec supabase_db_jimmy-training psql -U postgres -d postgres -c "select count(*) from public.user_profiles; select proname from pg_proc where proname in ('insert_user_event','revoke_user_sessions','handle_new_user');"
```

Expected: 0 profiles (fresh DB) and the three function names.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20260818000001_auth_core.sql
git commit -m "feat(db): user_profiles + user_events, signup trigger, audit RPC, session revoke"
```

---

## Task 2: Migration `20260818000002_organizations.sql` — orgs, memberships, `is_org_member`, create RPC

**Files:**
- Create: `supabase/migrations/20260818000002_organizations.sql`

**Interfaces:**
- Produces: tables `public.organizations(id, name, slug UNIQUE, created_by, created_at, updated_at, deleted_at)`, `public.organization_memberships(id, org_id, user_id, role, invited_by, created_at)` with `UNIQUE (org_id, user_id)`; function `is_org_member(_org_id uuid) RETURNS boolean` (authenticated-callable); RPC `create_organization_with_owner(p_name text, p_slug text, p_user_id uuid) RETURNS uuid` (service_role only, raises `unique_violation` on slug clash); view `active_organizations`.

- [ ] **Step 1: Write the migration**

```sql
-- 20260818000002_organizations.sql
-- Slice 1 (tenant): organizations + organization_memberships, the client-callable is_org_member()
-- (RLS + future Realtime), the atomic create-org-with-owner RPC (orchestration only), RLS and
-- the active_organizations view. Audit events for org_created/org_updated/membership_* are
-- written from the route engines in TS where the performer is known (spec §3.2) — no audit
-- trigger here. Last-owner protection lives in TS (spec D7), not in a trigger.

CREATE TABLE public.organizations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  slug       text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
COMMENT ON TABLE public.organizations IS 'The tenant. Soft-deleted via deleted_at; always filter deleted_at IS NULL or use active_organizations.';

CREATE TRIGGER trg_organizations_updated_at
  BEFORE UPDATE ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.organization_memberships (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('owner', 'coach', 'athlete')),
  invited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, user_id)
);
COMMENT ON TABLE public.organization_memberships IS 'Who belongs to which org with which role. Owner membership is created atomically with the org.';
CREATE INDEX organization_memberships_user_id_idx ON public.organization_memberships (user_id);

-- ── is_org_member: client-callable, used by RLS below and by Realtime later ─────────────────
CREATE OR REPLACE FUNCTION public.is_org_member(_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_memberships m
    WHERE m.org_id = _org_id AND m.user_id = (select auth.uid())
  );
$$;
REVOKE EXECUTE ON FUNCTION public.is_org_member(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.is_org_member(uuid) TO authenticated, service_role;

-- ── atomic create (orchestration only — slug + validation happen in server/organization/) ──
CREATE OR REPLACE FUNCTION public.create_organization_with_owner(p_name text, p_slug text, p_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org_id uuid;
BEGIN
  INSERT INTO public.organizations (name, slug, created_by)
  VALUES (btrim(p_name), p_slug, p_user_id)
  RETURNING id INTO v_org_id;

  INSERT INTO public.organization_memberships (org_id, user_id, role)
  VALUES (v_org_id, p_user_id, 'owner');

  RETURN v_org_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.create_organization_with_owner(text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.create_organization_with_owner(text, text, uuid) TO service_role;

-- ── RLS: members read; no client writes (Worker + service role only) ───────────────────────
ALTER TABLE public.organizations            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_memberships ENABLE ROW LEVEL SECURITY;

CREATE POLICY organizations_select_member ON public.organizations
  FOR SELECT TO authenticated
  USING (public.is_org_member(id));

CREATE POLICY organization_memberships_select_member ON public.organization_memberships
  FOR SELECT TO authenticated
  USING (public.is_org_member(org_id));

-- ── active view (security_invoker so RLS of the caller applies, not the view owner's) ──────
CREATE VIEW public.active_organizations
WITH (security_invoker = true) AS
  SELECT * FROM public.organizations WHERE deleted_at IS NULL;
```

- [ ] **Step 2: Apply and lint**

```bash
cd /Users/erikwennberg/Desktop/jt-slice-1
npx supabase migration up
npx supabase db lint --fail-on error
```

Expected: migration applied; lint clean.

- [ ] **Step 3: Prove atomicity by hand — a slug clash must leave no orphan org**

```bash
docker exec -i supabase_db_jimmy-training psql -U postgres -d postgres <<'SQL'
-- a throwaway auth user for the RPC's FK
INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
VALUES ('00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'rpc-smoke@test.local', '', now(), '{}', '{"display_name":"RPC Smoke"}', now(), now())
ON CONFLICT DO NOTHING;
SELECT public.create_organization_with_owner('Smoke Org', 'smoke-org', '00000000-0000-0000-0000-00000000aa01');
SELECT public.create_organization_with_owner('Smoke Org 2', 'smoke-org', '00000000-0000-0000-0000-00000000aa01'); -- expect ERROR unique_violation
SELECT count(*) AS orgs FROM public.organizations WHERE slug = 'smoke-org';   -- expect 1
SELECT role FROM public.organization_memberships WHERE user_id = '00000000-0000-0000-0000-00000000aa01'; -- expect owner
DELETE FROM auth.users WHERE id = '00000000-0000-0000-0000-00000000aa01'; -- cascades profile + membership; org row stays (created_by → NULL) — delete it too:
DELETE FROM public.organizations WHERE slug = 'smoke-org';
SQL
```

Expected: second call errors with `duplicate key value violates unique constraint "organizations_slug_key"`, `orgs = 1`, role `owner`, cleanup succeeds.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20260818000002_organizations.sql
git commit -m "feat(db): organizations + memberships, is_org_member, atomic create-with-owner RPC"
```

---
## Task 3: Real `authMiddleware` (JWT via GoTrue, local-only service bypass) + test helpers

**Files:**
- Replace: `server/middleware/auth.ts`
- Create: `server/app-env.ts`
- Modify: `server/mountRoutes.ts` (pass `deps.supabase` into the middleware; import `AppEnv` from `app-env.ts`)
- Create: `tests/env.d.ts`, `tests/helpers/users.ts`
- Modify: `tests/security/auth-wall.test.ts` (+ prod-URL bypass → 403, bogus JWT stays 401)
- Create: `tests/security/auth-jwt.test.ts`

**Interfaces:**
- Consumes: `AppConfig` (`server/config.ts`: `supabaseServiceKey`, `isLocal`), `buildApp(env)` from `worker/src/index.ts`.
- Produces:
  ```ts
  // server/middleware/auth.ts
  export type AuthVia = 'jwt' | 'service'
  export interface AuthVariables { userId: string | null; userEmail: string; authVia: AuthVia }  // userId null ONLY for the local service bypass
  export const UNAUTHORIZED_BODY = { error: 'unauthorized' } as const
  export const FORBIDDEN_BODY = { error: 'forbidden' } as const
  export function authMiddleware(config: AppConfig, supabase: SupabaseClient): MiddlewareHandler<{ Variables: AuthVariables }>
  // server/app-env.ts
  export type AppEnv = { Variables: AuthVariables }          // Task 4 widens it with OrgVariables
  // tests/helpers/users.ts
  export interface TestUser { id: string; email: string; token: string }
  export const admin: SupabaseClient                          // service-role client for fixtures
  export function createTestUser(tag: string, displayName?: string): Promise<TestUser>
  export function deleteTestUser(id: string): Promise<void>
  export function api(method: 'GET'|'POST'|'PATCH'|'DELETE', path: string, token: string | null, body?: unknown): Promise<Response>
  ```

- [ ] **Step 1: Write the failing security tests**

`tests/env.d.ts`:
```ts
// Types the `env` export of `cloudflare:test` with the bindings wrangler.toml + .dev.vars provide
// (worker-configuration.d.ts declares `Env`). Tests read SUPABASE_URL / SUPABASE_SERVICE_KEY here.
declare module 'cloudflare:test' {
  interface ProvidedEnv extends Env {}
}
```

`tests/helpers/users.ts`:
```ts
import { env, SELF } from 'cloudflare:test'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * Integration fixtures against the SAME local Supabase the Worker uses (.dev.vars). Users are
 * created through the admin API (email confirmed) and signed in with the password grant to get a
 * real access token — the middleware under test verifies it with GoTrue, so nothing is faked.
 */
export const SUPABASE_URL = env.SUPABASE_URL
export const SERVICE_KEY = env.SUPABASE_SERVICE_KEY

const opts = { auth: { persistSession: false, autoRefreshToken: false } }
export const admin: SupabaseClient = createClient(SUPABASE_URL, SERVICE_KEY, opts)

export interface TestUser {
  id: string
  email: string
  token: string
}

const PASSWORD = 'testpass-123456!'

export async function createTestUser(tag: string, displayName = tag): Promise<TestUser> {
  const email = `${tag}-${crypto.randomUUID().slice(0, 8)}@test.local`
  const created = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { display_name: displayName },
  })
  if (created.error || !created.data.user) throw new Error(`createTestUser(${tag}): ${created.error?.message}`)
  const signIn = await createClient(SUPABASE_URL, SERVICE_KEY, opts).auth.signInWithPassword({ email, password: PASSWORD })
  if (signIn.error || !signIn.data.session) throw new Error(`signIn(${tag}): ${signIn.error?.message}`)
  return { id: created.data.user.id, email, token: signIn.data.session.access_token }
}

export async function deleteTestUser(id: string): Promise<void> {
  await admin.auth.admin.deleteUser(id)
}

export async function api(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  token: string | null,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return SELF.fetch(`http://app.local${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}
```

Append to `tests/security/auth-wall.test.ts` (inside the existing `describe`, keep everything already there):
```ts
  it('service-role bearer is 403 when SUPABASE_URL is not local (prod posture), 401 for junk', async () => {
    const { buildApp } = await import('../../worker/src/index')
    const prodLike = buildApp({
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_KEY: 'prod-service-key',
      PUBLIC_APP_URL: 'https://finsksisu.app',
    })
    const res = await prodLike.app.request('/api/user/profile', {
      headers: { Authorization: 'Bearer prod-service-key' },
    })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'forbidden' })
  })

  it('a bogus JWT is 401 uniform (GoTrue rejects, no detail leaks)', async () => {
    const res = await SELF.fetch('http://app.local/api/user/profile', {
      headers: { Authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.zzz' },
    })
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthorized' })
  })
```

`tests/security/auth-jwt.test.ts`:
```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { env } from 'cloudflare:test'
import { api, createTestUser, deleteTestUser, type TestUser } from '../helpers/users'

/**
 * G1 positive leg: a real GoTrue access token passes the wall; the local service-role bearer
 * passes locally (isLocal) and is 401 on user-scoped routes (no user identity). Uses
 * GET /api/user/profile — a route that exists from Task 5 on; until then this file is red.
 */
describe('auth middleware — JWT path', () => {
  let u: TestUser
  beforeAll(async () => { u = await createTestUser('jwt') })
  afterAll(async () => { await deleteTestUser(u.id) })

  it('valid JWT → 200 and the caller identity is the token subject', async () => {
    const res = await api('GET', '/api/user/profile', u.token)
    expect(res.status).toBe(200)
    expect(((await res.json()) as { id: string }).id).toBe(u.id)
  })

  it('local service-role bearer passes the wall but has no user → 401 on /api/user/*', async () => {
    const res = await api('GET', '/api/user/profile', env.SUPABASE_SERVICE_KEY)
    expect(res.status).toBe(401)
  })
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/security`
Expected: FAIL — `auth-jwt` gets 401 for a valid token (stub refuses everything); the prod-posture test gets 401 instead of 403.

- [ ] **Step 3: Write `server/app-env.ts` and the real middleware**

`server/app-env.ts`:
```ts
/**
 * The Hono environment shared by the app and every domain router: the variables the middlewares
 * set (`authMiddleware` → AuthVariables; `requireMembership` → OrgVariables, added in Task 4).
 * One place, so a router never declares its own divergent variable shape.
 */
import type { AuthVariables } from './middleware/auth.js'

export type AppEnv = { Variables: AuthVariables }
```

`server/middleware/auth.ts` (replace the whole file):
```ts
/**
 * Auth middleware for every `/api/*` route (mounted in server/mountRoutes.ts AFTER `/api/health`
 * and `/public/*`). G1 of the access-control gate.
 *
 *   Bearer <supabase access token>  → verified by GoTrue (`supabase.auth.getUser(token)`);
 *                                     sets userId / userEmail / authVia = 'jwt'
 *   Bearer <service-role key>       → LOCAL ONLY (config.isLocal): userId = null, authVia =
 *                                     'service'. Any non-local SUPABASE_URL → 403. This is the
 *                                     curl/dev seam; tests use real user tokens.
 *   anything else                   → 401 { error: 'unauthorized' } — one body, no reason (G8).
 *
 * Extension point (slice 8, docs/EXTERNAL-API.md): a `tr_live_` API-key branch goes between the
 * service check and the JWT call. Not built here — no dead code.
 */
import type { MiddlewareHandler } from 'hono'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AppConfig } from '../config.js'

export type AuthVia = 'jwt' | 'service'

export interface AuthVariables {
  /** null ONLY for the local service-role bypass (authVia 'service'). Routes that need a person answer 401 then. */
  userId: string | null
  userEmail: string
  authVia: AuthVia
}

export const UNAUTHORIZED_BODY = { error: 'unauthorized' } as const
export const FORBIDDEN_BODY = { error: 'forbidden' } as const

/** Constant-time string compare (G1: secrets are never compared with `===`). */
export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const ab = enc.encode(a)
  const bb = enc.encode(b)
  let diff = ab.length ^ bb.length
  const n = Math.max(ab.length, bb.length)
  for (let i = 0; i < n; i++) diff |= (ab[i % ab.length] ?? 0) ^ (bb[i % bb.length] ?? 0)
  return diff === 0
}

export function authMiddleware(
  config: AppConfig,
  supabase: SupabaseClient,
): MiddlewareHandler<{ Variables: AuthVariables }> {
  return async (c, next) => {
    const header = c.req.header('Authorization')
    if (!header || !header.startsWith('Bearer ')) return c.json(UNAUTHORIZED_BODY, 401)
    const token = header.slice('Bearer '.length).trim()
    if (!token) return c.json(UNAUTHORIZED_BODY, 401)

    if (timingSafeEqual(token, config.supabaseServiceKey)) {
      if (!config.isLocal) return c.json(FORBIDDEN_BODY, 403)
      c.set('userId', null)
      c.set('userEmail', 'system@local')
      c.set('authVia', 'service')
      await next()
      return
    }

    let user: { id: string; email?: string } | null = null
    try {
      const { data, error } = await supabase.auth.getUser(token)
      if (!error && data.user) user = data.user
    } catch (err) {
      console.error('[auth] getUser failed', err instanceof Error ? err.message : err)
    }
    if (!user) return c.json(UNAUTHORIZED_BODY, 401)

    c.set('userId', user.id)
    c.set('userEmail', user.email ?? '')
    c.set('authVia', 'jwt')
    await next()
  }
}
```

- [ ] **Step 4: Wire it in `server/mountRoutes.ts`**

Replace the `AppEnv` declaration and the auth line:
```ts
import type { AppEnv } from './app-env.js'
export type { AppEnv } from './app-env.js'
// ...
  // 3. The auth wall. Everything under /api/* from here on requires a verified caller.
  app.use('/api/*', authMiddleware(config, deps.supabase))
```
(Delete the old `export type AppEnv = { Variables: AuthVariables }` line and the now-unused `AuthVariables` import.)

- [ ] **Step 5: Typecheck + run the wall tests**

Run: `npm run typecheck && npx vitest run tests/security/auth-wall.test.ts tests/integration tests/unit`
Expected: typecheck clean; auth-wall all green (anonymous 401 for every probe, prod bypass 403, bogus JWT 401); `auth-jwt.test.ts` still red until Task 5 (`/api/user/profile` does not exist yet → 404 behind the wall). Do NOT skip it — it turns green in Task 5.

- [ ] **Step 6: Commit**

```bash
git add server/app-env.ts server/middleware/auth.ts server/mountRoutes.ts tests/env.d.ts tests/helpers/users.ts tests/security/auth-wall.test.ts tests/security/auth-jwt.test.ts
git commit -m "feat(auth): verify Supabase JWTs in the auth wall, local-only service bypass, test user fixtures"
```

---

## Task 4: `org-access.ts` (port) + `platform-admin.ts` (fail-closed) + unit tests

**Files:**
- Create: `server/middleware/org-access.ts`, `server/middleware/platform-admin.ts`
- Modify: `server/app-env.ts` (widen with `OrgVariables`)
- Create: `tests/helpers/fake-supabase.ts`, `tests/unit/org-access.test.ts`, `tests/unit/platform-admin.test.ts`

**Interfaces:**
- Consumes: `AuthVariables` (userId may be `null` = local service bypass → treated as owner-everywhere like keyholder).
- Produces:
  ```ts
  export type MemberRole = 'owner' | 'coach' | 'athlete'
  export const MEMBER_ROLES: readonly MemberRole[]
  export const COACH_ROLES: readonly MemberRole[]                 // ['owner','coach']
  export interface OrgVariables { orgId: string; memberRole: MemberRole }
  export const MEMBERSHIP_DENIED_BODY = { error: 'forbidden' } as const
  export const OBJECT_DENIED_BODY = { error: 'not_found' } as const
  export function objectDenied(c: Context): Response
  export function requireMembership(supabase): MiddlewareHandler   // reads c.req.param('orgId'); sets orgId + memberRole
  export function requireRole(...roles: MemberRole[]): MiddlewareHandler
  export function requireSelfOrCoach(paramName: string): MiddlewareHandler   // after requireMembership
  export function checkMembership(supabase, userId: string | null, orgId: string): Promise<MemberRole | null>
  export type ObjectKind = 'organization' | 'membership'
  export const OBJECT_REGISTRY: Record<ObjectKind, { table: string; orgColumn: string }>
  export function assertBelongsToOrg(supabase, kind, id, orgId): Promise<boolean>
  export function assertAllBelongToOrg(supabase, kind, ids: string[], orgId): Promise<boolean>
  export function pickAllowed(body: Record<string, unknown>, allowlist: readonly string[] | ReadonlySet<string>): Record<string, unknown>
  export function isSelfCredentialChange(actor: string | null | undefined, target: string | null | undefined): boolean
  // platform-admin.ts
  export function requirePlatformAdmin(): MiddlewareHandler        // always 403 { error: 'forbidden' } in slice 1
  export function isPlatformAdmin(userId: string | null | undefined): Promise<boolean>   // always false
  ```

- [ ] **Step 1: Write the fake and the failing unit tests**

`tests/helpers/fake-supabase.ts`:
```ts
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * A minimal chainable stand-in for the PostgREST builder, for UNIT tests of the middleware
 * primitives. `rows` is keyed by table; `.single()`/`.maybeSingle()` resolve the first row that
 * matches every `.eq()` filter; the awaited builder resolves all matches. Anything the primitives
 * do not call is not implemented on purpose — extend when a primitive grows.
 */
type Row = Record<string, unknown>

export function fakeSupabase(rows: Record<string, Row[]>): SupabaseClient {
  function from(table: string) {
    const filters: Array<[string, unknown]> = []
    let inFilter: [string, unknown[]] | null = null
    const matches = () =>
      (rows[table] ?? []).filter(
        (r) =>
          filters.every(([k, v]) => r[k] === v) &&
          (!inFilter || (inFilter[1] as unknown[]).includes(r[inFilter[0]])),
      )
    const builder = {
      select() { return builder },
      eq(k: string, v: unknown) { filters.push([k, v]); return builder },
      in(k: string, vs: unknown[]) { inFilter = [k, vs]; return builder },
      single() { const m = matches(); return Promise.resolve(m[0] ? { data: m[0], error: null } : { data: null, error: { message: 'no rows' } }) },
      maybeSingle() { const m = matches(); return Promise.resolve({ data: m[0] ?? null, error: null }) },
      then(resolve: (v: { data: Row[]; error: null }) => unknown) { return Promise.resolve({ data: matches(), error: null }).then(resolve) },
    }
    return builder
  }
  return { from } as unknown as SupabaseClient
}
```

`tests/unit/org-access.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import { fakeSupabase } from '../helpers/fake-supabase'
import {
  requireMembership, requireRole, requireSelfOrCoach, checkMembership,
  assertBelongsToOrg, assertAllBelongToOrg, pickAllowed, isSelfCredentialChange,
  OBJECT_DENIED_BODY, MEMBERSHIP_DENIED_BODY, type OrgVariables,
} from '../../server/middleware/org-access'
import type { AuthVariables } from '../../server/middleware/auth'

const ORG_A = '11111111-1111-1111-1111-111111111111'
const ORG_B = '22222222-2222-2222-2222-222222222222'
const OWNER = 'aaaaaaaa-0000-0000-0000-000000000001'
const ATHLETE = 'aaaaaaaa-0000-0000-0000-000000000002'
const OUTSIDER = 'aaaaaaaa-0000-0000-0000-000000000009'

const db = fakeSupabase({
  organization_memberships: [
    { id: 'm1', org_id: ORG_A, user_id: OWNER, role: 'owner' },
    { id: 'm2', org_id: ORG_A, user_id: ATHLETE, role: 'athlete' },
  ],
  organizations: [{ id: ORG_A }, { id: ORG_B }],
})

type Env = { Variables: AuthVariables & OrgVariables }

/** Build an app that pretends the auth wall already ran for `userId`. */
function appAs(userId: string | null) {
  const app = new Hono<Env>()
  app.use('*', async (c, next) => { c.set('userId', userId); c.set('userEmail', ''); c.set('authVia', userId ? 'jwt' : 'service'); await next() })
  app.get('/o/:orgId/any', requireMembership(db), (c) => c.json({ role: c.get('memberRole'), orgId: c.get('orgId') }))
  app.get('/o/:orgId/coach-only', requireMembership(db), requireRole('owner', 'coach'), (c) => c.json({ ok: true }))
  app.get('/o/:orgId/athletes/:athleteUserId', requireMembership(db), requireSelfOrCoach('athleteUserId'), (c) => c.json({ ok: true }))
  return app
}

describe('requireMembership (G2)', () => {
  it('member passes and gets role + orgId on context', async () => {
    const res = await appAs(OWNER).request(`/o/${ORG_A}/any`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ role: 'owner', orgId: ORG_A })
  })
  it('non-member → 403 uniform', async () => {
    const res = await appAs(OUTSIDER).request(`/o/${ORG_A}/any`)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual(MEMBERSHIP_DENIED_BODY)
  })
  it('member of A on B → 403 uniform (cross-org)', async () => {
    const res = await appAs(OWNER).request(`/o/${ORG_B}/any`)
    expect(res.status).toBe(403)
  })
  it('local service bypass (userId null) is treated as owner', async () => {
    const res = await appAs(null).request(`/o/${ORG_A}/any`)
    expect(await res.json()).toEqual({ role: 'owner', orgId: ORG_A })
  })
})

describe('requireRole (G4)', () => {
  it('owner passes, athlete 403 uniform', async () => {
    expect((await appAs(OWNER).request(`/o/${ORG_A}/coach-only`)).status).toBe(200)
    const res = await appAs(ATHLETE).request(`/o/${ORG_A}/coach-only`)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual(MEMBERSHIP_DENIED_BODY)
  })
})

describe('requireSelfOrCoach (G6)', () => {
  it('athlete reaches own resource, not another athlete\'s (404 uniform)', async () => {
    expect((await appAs(ATHLETE).request(`/o/${ORG_A}/athletes/${ATHLETE}`)).status).toBe(200)
    const res = await appAs(ATHLETE).request(`/o/${ORG_A}/athletes/${OWNER}`)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual(OBJECT_DENIED_BODY)
  })
  it('owner/coach reaches any athlete in the org', async () => {
    expect((await appAs(OWNER).request(`/o/${ORG_A}/athletes/${ATHLETE}`)).status).toBe(200)
  })
  it('the self comparison is case-insensitive (uuid semantics)', async () => {
    expect((await appAs(ATHLETE).request(`/o/${ORG_A}/athletes/${ATHLETE.toUpperCase()}`)).status).toBe(200)
  })
})

describe('checkMembership / assertBelongsToOrg (G3)', () => {
  it('checkMembership returns role or null; null userId → owner (local bypass)', async () => {
    expect(await checkMembership(db, OWNER, ORG_A)).toBe('owner')
    expect(await checkMembership(db, OUTSIDER, ORG_A)).toBeNull()
    expect(await checkMembership(db, null, ORG_A)).toBe('owner')
  })
  it('assertBelongsToOrg binds a membership row to its org, false for other org / unknown id', async () => {
    expect(await assertBelongsToOrg(db, 'membership', 'm2', ORG_A)).toBe(true)
    expect(await assertBelongsToOrg(db, 'membership', 'm2', ORG_B)).toBe(false)
    expect(await assertBelongsToOrg(db, 'membership', 'nope', ORG_A)).toBe(false)
    expect(await assertBelongsToOrg(db, 'organization', ORG_A, ORG_A)).toBe(true)
    expect(await assertBelongsToOrg(db, 'organization', ORG_A, ORG_B)).toBe(false)
  })
  it('assertAllBelongToOrg is all-or-nothing and fails closed on empty', async () => {
    expect(await assertAllBelongToOrg(db, 'membership', ['m1', 'm2'], ORG_A)).toBe(true)
    expect(await assertAllBelongToOrg(db, 'membership', ['m1', 'nope'], ORG_A)).toBe(false)
    expect(await assertAllBelongToOrg(db, 'membership', [], ORG_A)).toBe(false)
  })
})

describe('pickAllowed (G5) / isSelfCredentialChange (G7)', () => {
  it('copies only allow-listed keys', () => {
    expect(pickAllowed({ name: 'x', org_id: 'evil', role: 'owner' }, ['name'])).toEqual({ name: 'x' })
    expect(pickAllowed({}, new Set(['name']))).toEqual({})
  })
  it('self check is case-insensitive and false on missing ids', () => {
    expect(isSelfCredentialChange('AB0A', 'ab0a')).toBe(true)
    expect(isSelfCredentialChange('a', 'b')).toBe(false)
    expect(isSelfCredentialChange(null, 'b')).toBe(false)
  })
})
```

`tests/unit/platform-admin.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import { requirePlatformAdmin, isPlatformAdmin } from '../../server/middleware/platform-admin'
import type { AuthVariables } from '../../server/middleware/auth'

/** G9: platform authority is fail-closed until an allow-list exists — including for the local service bypass. */
describe('requirePlatformAdmin (fail-closed stub)', () => {
  for (const userId of ['aaaaaaaa-0000-0000-0000-000000000001', null]) {
    it(`denies userId=${userId} with 403 uniform`, async () => {
      const app = new Hono<{ Variables: AuthVariables }>()
      app.use('*', async (c, next) => { c.set('userId', userId); c.set('userEmail', ''); c.set('authVia', 'jwt'); await next() })
      app.get('/admin', requirePlatformAdmin(), (c) => c.json({ ok: true }))
      const res = await app.request('/admin')
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'forbidden' })
    })
  }
  it('isPlatformAdmin is false for everyone (incl. null)', async () => {
    expect(await isPlatformAdmin(null)).toBe(false)
    expect(await isPlatformAdmin('x')).toBe(false)
  })
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run tests/unit/org-access.test.ts tests/unit/platform-admin.test.ts`
Expected: FAIL — modules not found.

- [ ] **Step 3: Write `server/middleware/org-access.ts`**

```ts
/**
 * Tenant-isolation primitives — the ONE access-control system (docs/security/ACCESS-CONTROL-
 * GATE.md). Ported from keyholder's server/middleware/company-access.ts with company → org and
 * keyholder-only baggage dropped (company lock, terms gate, MFA policy, fyBelongsToCompany).
 *
 * The server uses the service-role key, so RLS does NOT protect routes: these functions are the
 * tenant boundary. Every route that reads or writes org data goes through them — never a bespoke
 * `.eq('org_id', …)` in a handler.
 *
 * Denials are UNIFORM (CWE-204 — a 403-vs-404 split is an existence oracle):
 *   MEMBERSHIP_DENIED_BODY 403 — you are not a member / lack the role (says nothing about objects)
 *   OBJECT_DENIED_BODY     404 — the object id does not resolve INSIDE your org (missing and
 *                                someone else's are indistinguishable)
 */
import type { Context, MiddlewareHandler } from 'hono'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AuthVariables } from './auth.js'

export type MemberRole = 'owner' | 'coach' | 'athlete'
export const MEMBER_ROLES: readonly MemberRole[] = ['owner', 'coach', 'athlete']
/** The roles that see the whole org (coach dashboard). Athletes see themselves (G6). */
export const COACH_ROLES: readonly MemberRole[] = ['owner', 'coach']

export interface OrgVariables {
  orgId: string
  memberRole: MemberRole
}

type Env = { Variables: AuthVariables & OrgVariables }

export const MEMBERSHIP_DENIED_BODY = { error: 'forbidden' } as const
export const OBJECT_DENIED_BODY = { error: 'not_found' } as const

export function objectDenied(c: Context) {
  return c.json(OBJECT_DENIED_BODY, 404)
}

export function isMemberRole(value: unknown): value is MemberRole {
  return typeof value === 'string' && (MEMBER_ROLES as readonly string[]).includes(value)
}

/**
 * G2. Verifies the caller is a member of `:orgId`; sets `orgId` + `memberRole`.
 * userId === null is the LOCAL service-role bypass (auth middleware refuses it in prod) → owner.
 */
export function requireMembership(supabase: SupabaseClient): MiddlewareHandler<Env> {
  return async (c, next) => {
    const orgId = c.req.param('orgId')
    if (!orgId) return c.json({ error: 'org_id_required' }, 400)
    const userId = c.get('userId')

    if (userId === null) {
      c.set('orgId', orgId)
      c.set('memberRole', 'owner')
      await next()
      return
    }

    const role = await checkMembership(supabase, userId, orgId)
    if (!role) return c.json(MEMBERSHIP_DENIED_BODY, 403)

    c.set('orgId', orgId)
    c.set('memberRole', role)
    await next()
  }
}

/** G4. Chain after requireMembership. Uniform 403 — same body as non-membership on purpose. */
export function requireRole(...roles: MemberRole[]): MiddlewareHandler<Env> {
  return async (c, next) => {
    const role = c.get('memberRole')
    if (!role || !roles.includes(role)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    await next()
  }
}

/**
 * G6. Chain after requireMembership on athlete-owned resources addressed by a user-id path param.
 * Passes when the param is the caller (uuid compare, case-insensitive) or the caller is
 * owner/coach. Otherwise the uniform OBJECT denial (404): another athlete's rows do not exist
 * from your point of view.
 */
export function requireSelfOrCoach(paramName: string): MiddlewareHandler<Env> {
  return async (c, next) => {
    const target = c.req.param(paramName)
    const userId = c.get('userId')
    const role = c.get('memberRole')
    const isCoach = role === 'owner' || role === 'coach' || userId === null
    if (isCoach || (target && userId && target.toLowerCase() === userId.toLowerCase())) {
      await next()
      return
    }
    return objectDenied(c)
  }
}

/** Standalone membership check when orgId is not a path param. null userId → 'owner' (local bypass). */
export async function checkMembership(
  supabase: SupabaseClient,
  userId: string | null,
  orgId: string,
): Promise<MemberRole | null> {
  if (userId === null) return 'owner'
  const { data } = await supabase
    .from('organization_memberships')
    .select('role')
    .eq('org_id', orgId)
    .eq('user_id', userId)
    .maybeSingle()
  return data && isMemberRole(data.role) ? data.role : null
}

/**
 * G3. The org-scoped object kinds that can be bound to a membership-checked org. Grows per slice
 * (exercise, workout, program, assignment, session, …). `organization` binds an org id to itself
 * so a body-supplied org id can be checked with the same primitive.
 */
export type ObjectKind = 'organization' | 'membership'

export const OBJECT_REGISTRY: Record<ObjectKind, { table: string; orgColumn: string }> = {
  organization: { table: 'organizations', orgColumn: 'id' },
  membership: { table: 'organization_memberships', orgColumn: 'org_id' },
}

/** True iff the row exists AND belongs to `expectedOrgId`. Query error → false (fail closed). */
export async function assertBelongsToOrg(
  supabase: SupabaseClient,
  kind: ObjectKind,
  id: string,
  expectedOrgId: string,
): Promise<boolean> {
  const spec = OBJECT_REGISTRY[kind]
  const { data } = await supabase.from(spec.table).select(spec.orgColumn).eq('id', id).maybeSingle()
  return !!data && (data as unknown as Record<string, unknown>)[spec.orgColumn] === expectedOrgId
}

/** Batch bind in ONE query. All-or-nothing; empty list is false (nothing proven). */
export async function assertAllBelongToOrg(
  supabase: SupabaseClient,
  kind: ObjectKind,
  ids: string[],
  expectedOrgId: string,
): Promise<boolean> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return false
  const spec = OBJECT_REGISTRY[kind]
  const { data, error } = await supabase
    .from(spec.table)
    .select('id')
    .in('id', unique)
    .eq(spec.orgColumn, expectedOrgId)
  if (error || !data) return false
  return data.length === unique.length
}

/** G5. Positive allow-list copy — a new dangerous column is excluded by default. */
export function pickAllowed(
  body: Record<string, unknown>,
  allowlist: ReadonlySet<string> | readonly string[],
): Record<string, unknown> {
  const allow = allowlist instanceof Set ? allowlist : new Set(allowlist)
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(body)) if (allow.has(key)) out[key] = value
  return out
}

/**
 * G7. Member-administration routes must never write the CALLER'S OWN credential (that would route
 * around GoTrue's reauthentication gate). Case-insensitive: uuid semantics.
 */
export function isSelfCredentialChange(
  actorUserId: string | null | undefined,
  targetUserId: string | null | undefined,
): boolean {
  if (!actorUserId || !targetUserId) return false
  return actorUserId.toLowerCase() === targetUserId.toLowerCase()
}
```

- [ ] **Step 4: Write `server/middleware/platform-admin.ts` and widen `AppEnv`**

`server/middleware/platform-admin.ts`:
```ts
/**
 * G9 — platform authority (global exercise library, admin routes). Slice 1 ships the gate as a
 * FAIL-CLOSED stub: there is no allow-list yet, so nobody is a platform admin — including the
 * local service-role bypass (userId === null), which keyholder waved through and this project
 * deliberately does not. When the first platform route arrives, the allow-list lands HERE (single
 * source), never in a route.
 */
import type { MiddlewareHandler } from 'hono'
import type { AuthVariables } from './auth.js'
import { MEMBERSHIP_DENIED_BODY } from './org-access.js'

export async function isPlatformAdmin(_userId: string | null | undefined): Promise<boolean> {
  return false
}

export function requirePlatformAdmin(): MiddlewareHandler<{ Variables: AuthVariables }> {
  return async (c, next) => {
    if (!(await isPlatformAdmin(c.get('userId')))) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    await next()
  }
}
```

`server/app-env.ts` becomes:
```ts
import type { AuthVariables } from './middleware/auth.js'
import type { OrgVariables } from './middleware/org-access.js'

export type AppEnv = { Variables: AuthVariables & OrgVariables }
```

- [ ] **Step 5: Run the unit tests + typecheck**

Run: `npm run typecheck && npx vitest run tests/unit`
Expected: PASS (org-access 12 tests, platform-admin 3, plus slice-0 config/no-node tests).

- [ ] **Step 6: Commit**

```bash
git add server/middleware/org-access.ts server/middleware/platform-admin.ts server/app-env.ts tests/helpers/fake-supabase.ts tests/unit/org-access.test.ts tests/unit/platform-admin.test.ts
git commit -m "feat(server): org-access primitives (port of company-access) + fail-closed platform-admin"
```

---
## Task 5: `server/user/` — events helper + `/api/user` routes + integration tests

**Files:**
- Create: `server/user/events.ts`, `server/user/routes.ts`
- Modify: `server/mountRoutes.ts` (mount `/api/user`)
- Create: `tests/integration/user.test.ts`

**Interfaces:**
- Consumes: `AppEnv`, `AppDeps` (`server/mountRoutes.ts`), `pickAllowed` (Task 4), RPC `insert_user_event` (Task 1).
- Produces:
  ```ts
  // server/user/events.ts
  export type UserEventType = 'login' | 'logout' | 'profile_updated' | 'password_changed' | 'membership_created' | 'membership_updated' | 'membership_removed' | 'org_created' | 'org_updated' | 'gdpr_data_exported'
  export function clientInetAddress(headers: Headers): string | null
  export function logUserEvent(supabase, c: Context, p: { userId: string; performedBy?: string | null; eventType: UserEventType; orgId?: string | null; details?: Record<string, unknown> }): Promise<void>
  // server/user/routes.ts
  export const PROFILE_WRITABLE_FIELDS = ['display_name', 'locale'] as const
  export function createUserRoutes(deps: AppDeps): Hono<AppEnv>
  ```
  Routes: `GET /profile` → `{ id, display_name, email, locale, is_active, created_at, updated_at }` · `PATCH /profile` (same shape back) · `POST /login-event|/logout-event|/password-changed-event` → `{ ok: true }` · `GET /events` → array (latest 50) · `GET /gdpr-export` → JSON attachment `{ exported_at, profile, memberships, events }`.

- [ ] **Step 1: Write the failing integration test**

`tests/integration/user.test.ts`:
```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { env } from 'cloudflare:test'
import { api, createTestUser, deleteTestUser, type TestUser } from '../helpers/users'

describe('/api/user', () => {
  let u: TestUser
  beforeAll(async () => { u = await createTestUser('user', 'Ulla Test') })
  afterAll(async () => { await deleteTestUser(u.id) })

  it('GET /profile returns the trigger-created profile (display_name from signup metadata)', async () => {
    const res = await api('GET', '/api/user/profile', u.token)
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body.id).toBe(u.id)
    expect(body.display_name).toBe('Ulla Test')
    expect(body.email).toBe(u.email)
    expect(body.locale).toBe('sv')
  })

  it('PATCH /profile updates only allow-listed fields and writes a profile_updated event', async () => {
    const res = await api('PATCH', '/api/user/profile', u.token, {
      display_name: '  Ulla Ny  ',
      locale: 'en',
      is_active: false,       // NOT writable (G5)
      email: 'evil@x.local',  // NOT writable
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body.display_name).toBe('Ulla Ny')
    expect(body.locale).toBe('en')
    expect(body.is_active).toBe(true)
    expect(body.email).toBe(u.email)

    const events = (await (await api('GET', '/api/user/events', u.token)).json()) as Array<Record<string, unknown>>
    const ev = events.find((e) => e.event_type === 'profile_updated')
    expect(ev).toBeTruthy()
    expect((ev!.details as Record<string, unknown>).display_name).toEqual({ old: 'Ulla Test', new: 'Ulla Ny' })
  })

  it('PATCH /profile rejects a bad locale / empty display name / no fields with 400', async () => {
    expect((await api('PATCH', '/api/user/profile', u.token, { locale: 'de' })).status).toBe(400)
    expect((await api('PATCH', '/api/user/profile', u.token, { display_name: '   ' })).status).toBe(400)
    expect((await api('PATCH', '/api/user/profile', u.token, { is_active: false })).status).toBe(400)
  })

  it('POST /login-event logs a login row visible in GET /events (latest first)', async () => {
    expect((await api('POST', '/api/user/login-event', u.token)).status).toBe(200)
    const events = (await (await api('GET', '/api/user/events', u.token)).json()) as Array<Record<string, unknown>>
    expect(events[0].event_type).toBe('login')
    expect(events.length).toBeLessThanOrEqual(50)
  })

  it('GET /gdpr-export is a JSON attachment with profile + memberships + events and logs the export', async () => {
    const res = await api('GET', '/api/user/gdpr-export', u.token)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="finsksisu-export-\d{4}-\d{2}-\d{2}\.json"$/)
    const body = (await res.json()) as Record<string, unknown>
    expect((body.profile as Record<string, unknown>).id).toBe(u.id)
    expect(Array.isArray(body.memberships)).toBe(true)
    expect(Array.isArray(body.events)).toBe(true)
    const events = (await (await api('GET', '/api/user/events', u.token)).json()) as Array<Record<string, unknown>>
    expect(events[0].event_type).toBe('gdpr_data_exported')
  })

  it('the local service-role bearer has no person → 401 on every /api/user route', async () => {
    for (const [m, p] of [['GET', '/api/user/profile'], ['GET', '/api/user/events'], ['POST', '/api/user/login-event'], ['GET', '/api/user/gdpr-export']] as const) {
      expect((await api(m, p, env.SUPABASE_SERVICE_KEY)).status, `${m} ${p}`).toBe(401)
    }
  })
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/integration/user.test.ts`
Expected: FAIL — 404 `not_found` on every route (nothing mounted at `/api/user`).

- [ ] **Step 3: Write `server/user/events.ts`**

```ts
/**
 * User audit trail writer — the ONE way server code writes `user_events` (via the service-role
 * RPC `insert_user_event`, which resolves display names). Never insert into the table directly.
 */
import type { Context } from 'hono'
import type { SupabaseClient } from '@supabase/supabase-js'

export type UserEventType =
  | 'login'
  | 'logout'
  | 'profile_updated'
  | 'password_changed'
  | 'membership_created'
  | 'membership_updated'
  | 'membership_removed'
  | 'org_created'
  | 'org_updated'
  | 'gdpr_data_exported'

const IPV4 = /^(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/
const IPV6 = /^[0-9a-f:.]+$/i

/**
 * The client address for AUDIT storage. `cf-connecting-ip` is set by Cloudflare at the edge in
 * production (server-observed, unforgeable). Locally (vite dev in workerd) it is absent → null.
 * Only a well-formed literal is returned: garbage would make the inet column reject the whole
 * event row.
 */
export function clientInetAddress(headers: Headers): string | null {
  const raw = headers.get('cf-connecting-ip')?.trim().toLowerCase()
  if (!raw) return null
  if (IPV4.test(raw)) return raw
  if (raw.includes(':') && IPV6.test(raw)) return raw
  return null
}

export async function logUserEvent(
  supabase: SupabaseClient,
  c: Context,
  params: {
    userId: string
    performedBy?: string | null
    eventType: UserEventType
    orgId?: string | null
    details?: Record<string, unknown>
  },
): Promise<void> {
  const { error } = await supabase.rpc('insert_user_event', {
    p_user_id: params.userId,
    p_performed_by: params.performedBy ?? null,
    p_event_type: params.eventType,
    p_org_id: params.orgId ?? null,
    p_ip_address: clientInetAddress(c.req.raw.headers),
    p_user_agent: c.req.header('user-agent')?.slice(0, 512) ?? null,
    p_details: params.details ?? {},
  })
  if (error) console.warn(`[audit] insert_user_event(${params.eventType}) failed: ${error.message}`)
}
```

- [ ] **Step 4: Write `server/user/routes.ts`**

```ts
/**
 * /api/user — the signed-in person's own profile, activity and GDPR export. USER-scoped (no org):
 * G1 by the auth wall; every handler additionally requires a person (the local service bypass has
 * none → 401). Writes go through the positive allow-list PROFILE_WRITABLE_FIELDS (G5); the DB
 * trigger writes the `profile_updated` diff. Errors are fixed strings, never `String(err)` (G8).
 */
import { Hono, type Context } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { pickAllowed } from '../middleware/org-access.js'
import { UNAUTHORIZED_BODY } from '../middleware/auth.js'
import { logUserEvent } from './events.js'

export const PROFILE_WRITABLE_FIELDS = ['display_name', 'locale'] as const
const LOCALES = new Set(['sv', 'en'])
const PROFILE_COLUMNS = 'id, display_name, email, locale, is_active, created_at, updated_at'
const MAX_DISPLAY_NAME = 80

/** The person behind the request, or null when the caller is the local service bypass. */
function personId(c: Context<AppEnv>): string | null {
  return c.get('userId')
}

export function createUserRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()

  // Every route here needs a person.
  app.use('*', async (c, next) => {
    if (!personId(c)) return c.json(UNAUTHORIZED_BODY, 401)
    await next()
  })

  app.get('/profile', async (c) => {
    const userId = personId(c)!
    const { data, error } = await supabase.from('user_profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle()
    if (error) return c.json({ error: 'profile_read_failed' }, 500)
    if (!data) return c.json({ error: 'not_found' }, 404)
    return c.json(data)
  })

  app.patch('/profile', async (c) => {
    const userId = personId(c)!
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') return c.json({ error: 'invalid_body' }, 400)

    const updates = pickAllowed(body, PROFILE_WRITABLE_FIELDS)
    if ('display_name' in updates) {
      const name = typeof updates.display_name === 'string' ? updates.display_name.trim() : ''
      if (name.length === 0 || name.length > MAX_DISPLAY_NAME) return c.json({ error: 'invalid_display_name' }, 400)
      updates.display_name = name
    }
    if ('locale' in updates && !LOCALES.has(updates.locale as string)) return c.json({ error: 'invalid_locale' }, 400)
    if (Object.keys(updates).length === 0) return c.json({ error: 'no_valid_fields' }, 400)

    const { data, error } = await supabase
      .from('user_profiles')
      .update(updates)
      .eq('id', userId)
      .select(PROFILE_COLUMNS)
      .single()
    if (error || !data) {
      console.error('[user] profile update failed', error?.message)
      return c.json({ error: 'profile_update_failed' }, 500)
    }
    return c.json(data)
  })

  for (const [path, eventType] of [
    ['/login-event', 'login'],
    ['/logout-event', 'logout'],
    ['/password-changed-event', 'password_changed'],
  ] as const) {
    app.post(path, async (c) => {
      const userId = personId(c)!
      await logUserEvent(supabase, c, { userId, performedBy: userId, eventType })
      return c.json({ ok: true })
    })
  }

  app.get('/events', async (c) => {
    const userId = personId(c)!
    const { data, error } = await supabase
      .from('user_events')
      .select('id, event_type, occurred_at, org_id, details, performed_by_display_name, ip_address, user_agent')
      .eq('user_id', userId)
      .order('occurred_at', { ascending: false })
      .limit(50)
    if (error) return c.json({ error: 'events_read_failed' }, 500)
    return c.json(data ?? [])
  })

  app.get('/gdpr-export', async (c) => {
    const userId = personId(c)!
    const [profileRes, membershipsRes, eventsRes] = await Promise.all([
      supabase.from('user_profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle(),
      supabase.from('organization_memberships').select('org_id, role, created_at').eq('user_id', userId),
      supabase.from('user_events').select('event_type, occurred_at, org_id, details, performed_by_display_name, ip_address, user_agent').eq('user_id', userId).order('occurred_at', { ascending: true }),
    ])
    if (profileRes.error || membershipsRes.error || eventsRes.error) return c.json({ error: 'export_failed' }, 500)

    // Org names for the memberships (allow-listed columns only — never `*`).
    const orgIds = (membershipsRes.data ?? []).map((m) => m.org_id as string)
    const orgNames = new Map<string, string>()
    if (orgIds.length > 0) {
      const { data: orgs } = await supabase.from('organizations').select('id, name').in('id', orgIds)
      for (const o of orgs ?? []) orgNames.set(o.id as string, o.name as string)
    }

    await logUserEvent(supabase, c, {
      userId,
      performedBy: userId,
      eventType: 'gdpr_data_exported',
      details: { memberships_count: orgIds.length, events_count: eventsRes.data?.length ?? 0 },
    })

    const exportedAt = new Date()
    const body = {
      exported_at: exportedAt.toISOString(),
      profile: profileRes.data,
      memberships: (membershipsRes.data ?? []).map((m) => ({ ...m, org_name: orgNames.get(m.org_id as string) ?? null })),
      events: eventsRes.data ?? [],
    }
    return new Response(JSON.stringify(body, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="finsksisu-export-${exportedAt.toISOString().slice(0, 10)}.json"`,
        'Cache-Control': 'no-store',
      },
    })
  })

  return app
}
```

- [ ] **Step 5: Mount it**

In `server/mountRoutes.ts` step 4, replace the comment block with:
```ts
import { createUserRoutes } from './user/routes.js'
// ...
  // 4. Domain routers — one line per domain, added in the slice that builds it:
  app.route('/api/user', createUserRoutes(deps))
  // app.route('/api/organizations', createOrganizationRoutes(deps))   // Task 6
  // app.route('/api/invitations',   createInvitationRoutes(deps))     // slice 2
  // app.route('/api/v1',            createApiV1Routes(deps))          // slice 8 (explicit)
```

- [ ] **Step 6: Run the tests**

Run: `npm run typecheck && npx vitest run tests/integration/user.test.ts tests/security`
Expected: PASS — user.test 6/6, `auth-jwt.test.ts` now green (valid JWT → 200 profile), auth-wall still green.

- [ ] **Step 7: Commit**

```bash
git add server/user server/mountRoutes.ts tests/integration/user.test.ts
git commit -m "feat(user): /api/user profile, activity events, GDPR export"
```

---
## Task 6: `server/organization/` — engines + `/api/organizations` + integration & security tests

**Files:**
- Create: `server/organization/slug.ts`, `server/organization/create.ts`, `server/organization/update.ts`, `server/organization/members.ts`, `server/organization/routes.ts`
- Modify: `server/mountRoutes.ts` (mount), `tests/helpers/users.ts` (+ `refreshToken`, org fixtures)
- Create: `tests/unit/slug.test.ts`, `tests/integration/organizations.test.ts`, `tests/security/cross-org.test.ts`, `tests/security/athlete-scope.test.ts`

**Interfaces:**
- Consumes: Task 4 primitives, `logUserEvent` (Task 5), RPCs `create_organization_with_owner`, `revoke_user_sessions` (Tasks 1–2).
- Produces:
  ```ts
  // slug.ts
  export function slugify(name: string): string            // 'Finsk Sisu' → 'finsk-sisu'; å/ä→a ö→o; max 40; '' → 'org'
  // create.ts
  export interface OrgRow { id: string; name: string; slug: string; created_by: string | null; created_at: string; updated_at: string }
  export type CreateOrgResult = { ok: true; org: OrgRow; role: 'owner' } | { ok: false; status: 400 | 500; error: string }
  export function createOrganization(supabase, c: Context, userId: string, input: unknown): Promise<CreateOrgResult>
  // update.ts
  export const WRITABLE_FIELDS = ['name'] as const
  export type UpdateOrgResult = { ok: true; org: OrgRow } | { ok: false; status: 400 | 404 | 500; error: string }
  export function updateOrganization(supabase, c, orgId: string, actorUserId: string | null, body: unknown): Promise<UpdateOrgResult>
  // members.ts
  export interface MemberView { user_id: string; role: MemberRole; display_name: string; email: string | null; created_at: string }
  export function listMembers(supabase, orgId): Promise<MemberView[] | null>
  export type MemberMutationResult = { ok: true } | { ok: false; status: 400 | 404 | 409 | 500; error: string }
  export function changeMemberRole(supabase, c, p: { orgId: string; actorUserId: string | null; targetUserId: string; newRole: unknown }): Promise<MemberMutationResult>
  export function removeMember(supabase, c, p: { orgId: string; actorUserId: string | null; targetUserId: string }): Promise<MemberMutationResult>
  // routes.ts
  export function createOrganizationRoutes(deps: AppDeps): Hono<AppEnv>
  // tests/helpers/users.ts additions
  export interface TestUser { id; email; token; refreshToken: string }
  export function createOrgAs(user: TestUser, name: string): Promise<{ id: string; slug: string }>
  export function addMember(orgId: string, userId: string, role: MemberRole): Promise<void>   // test seam (invitations = slice 2)
  export function deleteOrg(orgId: string): Promise<void>
  ```
  HTTP: `POST /api/organizations {name}` → 201 `{ org, role:'owner' }` · `GET /` → `[{ id, name, slug, role, created_at }]` · `GET /:orgId` → org · `GET /:orgId/my-role` → `{ role }` · `PATCH /:orgId {name}` (owner) → org · `GET /:orgId/members` (owner/coach) → `MemberView[]` · `PATCH /:orgId/members/:userId {role}` (owner) → `{ ok:true }` · `DELETE /:orgId/members/:userId` (owner or self) → 204. Last-owner guard → `409 { error: 'last_owner' }`.

- [ ] **Step 1: Extend the test helpers**

In `tests/helpers/users.ts`: add `refreshToken: string` to `TestUser`; in `createTestUser` return `refreshToken: signIn.data.session.refresh_token`. Append:
```ts
import type { MemberRole } from '../../server/middleware/org-access'

export async function createOrgAs(user: TestUser, name: string): Promise<{ id: string; slug: string }> {
  const res = await api('POST', '/api/organizations', user.token, { name })
  if (res.status !== 201) throw new Error(`createOrgAs(${name}): ${res.status} ${await res.text()}`)
  const body = (await res.json()) as { org: { id: string; slug: string } }
  return { id: body.org.id, slug: body.org.slug }
}

/** Test seam until invitations (slice 2): insert a membership directly with the service role. */
export async function addMember(orgId: string, userId: string, role: MemberRole): Promise<void> {
  const { error } = await admin.from('organization_memberships').insert({ org_id: orgId, user_id: userId, role })
  if (error) throw new Error(`addMember: ${error.message}`)
}

export async function deleteOrg(orgId: string): Promise<void> {
  await admin.from('organizations').delete().eq('id', orgId) // memberships cascade
}
```

- [ ] **Step 2: Write the failing tests**

`tests/unit/slug.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { slugify } from '../../server/organization/slug'

describe('slugify', () => {
  it('lowercases, folds å/ä/ö, collapses separators, trims dashes', () => {
    expect(slugify('Finsk Sisu')).toBe('finsk-sisu')
    expect(slugify('  Åre  Skidklubb ÖST!! ')).toBe('are-skidklubb-ost')
    expect(slugify('Ängby—Träning (2026)')).toBe('angby-traning-2026')
  })
  it('never returns empty and caps at 40 chars without a trailing dash', () => {
    expect(slugify('!!!')).toBe('org')
    const long = slugify('a'.repeat(39) + ' bcdef')
    expect(long.length).toBeLessThanOrEqual(40)
    expect(long.endsWith('-')).toBe(false)
  })
})
```

`tests/integration/organizations.test.ts`:
```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { env } from 'cloudflare:test'
import { api, addMember, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

describe('/api/organizations', () => {
  let owner: TestUser, coach: TestUser, athlete: TestUser
  let orgId: string
  const created: string[] = []
  beforeAll(async () => {
    ;[owner, coach, athlete] = await Promise.all([createTestUser('owner', 'Jimmy'), createTestUser('coach', 'Coach C'), createTestUser('athlete', 'Alva')])
  })
  afterAll(async () => {
    for (const id of created) await deleteOrg(id)
    await Promise.all([owner, coach, athlete].map((u) => deleteTestUser(u.id)))
  })

  it('POST creates the org with an owner membership atomically and logs org_created', async () => {
    const res = await api('POST', '/api/organizations', owner.token, { name: '  Finsk Sisu ' })
    expect(res.status).toBe(201)
    const body = (await res.json()) as { org: { id: string; name: string; slug: string }; role: string }
    expect(body.role).toBe('owner')
    expect(body.org.name).toBe('Finsk Sisu')
    expect(body.org.slug).toBe('finsk-sisu')
    orgId = body.org.id
    created.push(orgId)
    const role = (await (await api('GET', `/api/organizations/${orgId}/my-role`, owner.token)).json()) as { role: string }
    expect(role.role).toBe('owner')
    const events = (await (await api('GET', '/api/user/events', owner.token)).json()) as Array<{ event_type: string; org_id: string }>
    expect(events.find((e) => e.event_type === 'org_created')?.org_id).toBe(orgId)
  })

  it('a second org with the same name gets a suffixed unique slug', async () => {
    const second = await createOrgAs(owner, 'Finsk Sisu')
    created.push(second.id)
    expect(second.slug).toMatch(/^finsk-sisu-[0-9a-f]{4}$/)
  })

  it('POST validates the name (empty / too long / missing → 400)', async () => {
    expect((await api('POST', '/api/organizations', owner.token, { name: '   ' })).status).toBe(400)
    expect((await api('POST', '/api/organizations', owner.token, { name: 'x'.repeat(81) })).status).toBe(400)
    expect((await api('POST', '/api/organizations', owner.token, {})).status).toBe(400)
  })

  it('GET / lists my orgs with my role; a non-member sees an empty list', async () => {
    const mine = (await (await api('GET', '/api/organizations', owner.token)).json()) as Array<{ id: string; role: string; name: string }>
    expect(mine.map((o) => o.id)).toContain(orgId)
    expect(mine.find((o) => o.id === orgId)?.role).toBe('owner')
    expect(await (await api('GET', '/api/organizations', athlete.token)).json()).toEqual([])
  })

  it('PATCH /:orgId updates name only (slug/created_by ignored — G5) and logs org_updated', async () => {
    const res = await api('PATCH', `/api/organizations/${orgId}`, owner.token, { name: 'Finsk Sisu AB', slug: 'hacked', created_by: athlete.id })
    expect(res.status).toBe(200)
    const org = (await res.json()) as { name: string; slug: string; created_by: string }
    expect(org.name).toBe('Finsk Sisu AB')
    expect(org.slug).toBe('finsk-sisu')
    expect(org.created_by).toBe(owner.id)
    expect((await api('PATCH', `/api/organizations/${orgId}`, owner.token, { slug: 'x' })).status).toBe(400)
  })

  it('members: owner/coach can list with display names; athlete cannot (D6)', async () => {
    await addMember(orgId, coach.id, 'coach')
    await addMember(orgId, athlete.id, 'athlete')
    const list = (await (await api('GET', `/api/organizations/${orgId}/members`, coach.token)).json()) as Array<{ user_id: string; role: string; display_name: string; email: string }>
    expect(list.map((m) => m.role).sort()).toEqual(['athlete', 'coach', 'owner'])
    expect(list.find((m) => m.user_id === athlete.id)?.display_name).toBe('Alva')
    expect((await api('GET', `/api/organizations/${orgId}/members`, athlete.token)).status).toBe(403)
  })

  it('role change: owner only; invalid role 400; unknown member 404; logs membership_updated', async () => {
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${athlete.id}`, coach.token, { role: 'coach' })).status).toBe(403)
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${athlete.id}`, owner.token, { role: 'boss' })).status).toBe(400)
    expect((await api('PATCH', `/api/organizations/${orgId}/members/00000000-0000-0000-0000-000000000000`, owner.token, { role: 'coach' })).status).toBe(404)
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${athlete.id}`, owner.token, { role: 'coach' })).status).toBe(200)
    const role = (await (await api('GET', `/api/organizations/${orgId}/my-role`, athlete.token)).json()) as { role: string }
    expect(role.role).toBe('coach')
    const events = (await (await api('GET', '/api/user/events', athlete.token)).json()) as Array<{ event_type: string; details: Record<string, string> }>
    const ev = events.find((e) => e.event_type === 'membership_updated')
    expect(ev?.details).toEqual({ old_role: 'athlete', new_role: 'coach' })
    // back to athlete for the scope tests
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${athlete.id}`, owner.token, { role: 'athlete' })).status).toBe(200)
  })

  it('last-owner guard: the only owner can neither demote themself nor leave (409)', async () => {
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${owner.id}`, owner.token, { role: 'coach' })).status).toBe(409)
    expect((await api('DELETE', `/api/organizations/${orgId}/members/${owner.id}`, owner.token)).status).toBe(409)
    // promote the coach to owner → the original owner may now step down
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${coach.id}`, owner.token, { role: 'owner' })).status).toBe(200)
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${owner.id}`, owner.token, { role: 'coach' })).status).toBe(200)
    // restore
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${owner.id}`, coach.token, { role: 'owner' })).status).toBe(200)
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${coach.id}`, owner.token, { role: 'coach' })).status).toBe(200)
  })

  it('remove: owner removes the athlete → 204, membership gone, sessions revoked (refresh fails)', async () => {
    const res = await api('DELETE', `/api/organizations/${orgId}/members/${athlete.id}`, owner.token)
    expect(res.status).toBe(204)
    expect((await api('GET', `/api/organizations/${orgId}`, athlete.token)).status).toBe(403)
    const fresh = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
    const refreshed = await fresh.auth.refreshSession({ refresh_token: athlete.refreshToken })
    expect(refreshed.error).toBeTruthy()
    const events = (await (await api('GET', '/api/user/events', owner.token)).json()) as Array<{ event_type: string }>
    expect(events.some((e) => e.event_type === 'membership_removed')).toBe(true)
  })

  it('leave: a coach removes themself → 204 and no longer sees the org', async () => {
    expect((await api('DELETE', `/api/organizations/${orgId}/members/${coach.id}`, coach.token)).status).toBe(204)
    expect((await api('GET', `/api/organizations/${orgId}/my-role`, coach.token)).status).toBe(403)
  })
})
```

`tests/security/cross-org.test.ts`:
```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/** Cross-org denial (Definition of Done): a full member of org A must get uniform 403/404 on org B. */
describe('cross-org denial', () => {
  let a: TestUser, b: TestUser, orgA: string, orgB: string
  beforeAll(async () => {
    ;[a, b] = await Promise.all([createTestUser('xa'), createTestUser('xb')])
    orgA = (await createOrgAs(a, 'Org A')).id
    orgB = (await createOrgAs(b, 'Org B')).id
  })
  afterAll(async () => { await deleteOrg(orgA); await deleteOrg(orgB); await deleteTestUser(a.id); await deleteTestUser(b.id) })

  it('owner of A gets 403 {forbidden} on every B route', async () => {
    const probes: Array<['GET' | 'PATCH' | 'DELETE', string, unknown?]> = [
      ['GET', `/api/organizations/${orgB}`],
      ['GET', `/api/organizations/${orgB}/my-role`],
      ['PATCH', `/api/organizations/${orgB}`, { name: 'pwned' }],
      ['GET', `/api/organizations/${orgB}/members`],
      ['PATCH', `/api/organizations/${orgB}/members/${b.id}`, { role: 'athlete' }],
      ['DELETE', `/api/organizations/${orgB}/members/${b.id}`],
    ]
    for (const [m, p, body] of probes) {
      const res = await api(m, p, a.token, body)
      expect(res.status, `${m} ${p}`).toBe(403)
      expect(await res.json()).toEqual({ error: 'forbidden' })
    }
    // B untouched
    expect(((await (await api('GET', `/api/organizations/${orgB}`, b.token)).json()) as { name: string }).name).toBe('Org B')
  })

  it('an owner of A cannot address B\'s member inside A (G3 bind → 404 uniform)', async () => {
    const r1 = await api('PATCH', `/api/organizations/${orgA}/members/${b.id}`, a.token, { role: 'owner' })
    expect(r1.status).toBe(404)
    expect(await r1.json()).toEqual({ error: 'not_found' })
    const r2 = await api('DELETE', `/api/organizations/${orgA}/members/${b.id}`, a.token)
    expect(r2.status).toBe(404)
    // b still owner of B
    expect(((await (await api('GET', `/api/organizations/${orgB}/my-role`, b.token)).json()) as { role: string }).role).toBe('owner')
  })

  it('a non-existent org id answers exactly like a foreign one (no existence oracle)', async () => {
    const res = await api('GET', '/api/organizations/00000000-0000-0000-0000-000000000000', a.token)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'forbidden' })
  })
})
```

`tests/security/athlete-scope.test.ts`:
```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { api, addMember, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/** G4/G6 inside the tenant: an athlete cannot reach coach actions or read other members. */
describe('athlete scope', () => {
  let owner: TestUser, ath1: TestUser, ath2: TestUser, orgId: string
  beforeAll(async () => {
    ;[owner, ath1, ath2] = await Promise.all([createTestUser('own'), createTestUser('ath1'), createTestUser('ath2')])
    orgId = (await createOrgAs(owner, 'Scope Org')).id
    await addMember(orgId, ath1.id, 'athlete')
    await addMember(orgId, ath2.id, 'athlete')
  })
  afterAll(async () => { await deleteOrg(orgId); await Promise.all([owner, ath1, ath2].map((u) => deleteTestUser(u.id))) })

  it('athlete reads the org + own role but not the member list, cannot rename, cannot change roles', async () => {
    expect((await api('GET', `/api/organizations/${orgId}`, ath1.token)).status).toBe(200)
    expect(((await (await api('GET', `/api/organizations/${orgId}/my-role`, ath1.token)).json()) as { role: string }).role).toBe('athlete')
    expect((await api('GET', `/api/organizations/${orgId}/members`, ath1.token)).status).toBe(403)
    expect((await api('PATCH', `/api/organizations/${orgId}`, ath1.token, { name: 'x' })).status).toBe(403)
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${ath1.id}`, ath1.token, { role: 'owner' })).status).toBe(403)
    expect((await api('PATCH', `/api/organizations/${orgId}/members/${ath2.id}`, ath1.token, { role: 'coach' })).status).toBe(403)
  })

  it('athlete cannot remove another athlete (403) but may leave (204)', async () => {
    expect((await api('DELETE', `/api/organizations/${orgId}/members/${ath2.id}`, ath1.token)).status).toBe(403)
    expect(((await (await api('GET', `/api/organizations/${orgId}/my-role`, ath2.token)).json()) as { role: string }).role).toBe('athlete')
    expect((await api('DELETE', `/api/organizations/${orgId}/members/${ath1.id}`, ath1.token)).status).toBe(204)
    expect((await api('GET', `/api/organizations/${orgId}`, ath1.token)).status).toBe(403)
  })
})
```

- [ ] **Step 3: Run to verify they fail**

Run: `npx vitest run tests/unit/slug.test.ts tests/integration/organizations.test.ts tests/security/cross-org.test.ts tests/security/athlete-scope.test.ts`
Expected: FAIL — slug module missing; every org route 404 (`not_found`) → `createOrgAs` throws in `beforeAll`.

- [ ] **Step 4: Write `server/organization/slug.ts`**

```ts
/** URL-safe org slug from a display name. Deterministic; uniqueness is handled by create.ts. */
const FOLD: Record<string, string> = { å: 'a', ä: 'a', ö: 'o', æ: 'ae', ø: 'o', é: 'e', è: 'e', ü: 'u' }
export const SLUG_MAX = 40

export function slugify(name: string): string {
  const folded = name
    .toLowerCase()
    .replace(/[åäöæøéèü]/g, (ch) => FOLD[ch] ?? ch)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
  let slug = folded.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (slug.length > SLUG_MAX) slug = slug.slice(0, SLUG_MAX).replace(/-+$/g, '')
  return slug || 'org'
}

/** 4 hex chars from crypto — appended on a slug clash ("finsk-sisu-3f9a"). */
export function slugSuffix(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(2))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
```

- [ ] **Step 5: Write `server/organization/create.ts`**

```ts
/**
 * Create an organization — THE engine every write path uses (in-app now, /api/v1 later).
 * Validation + slug here (business logic in TS); the INSERT org + INSERT owner membership is one
 * transaction inside the RPC `create_organization_with_owner` (orchestration only).
 */
import type { Context } from 'hono'
import type { SupabaseClient } from '@supabase/supabase-js'
import { logUserEvent } from '../user/events.js'
import { slugify, slugSuffix, SLUG_MAX } from './slug.js'

export const ORG_COLUMNS = 'id, name, slug, created_by, created_at, updated_at'
export const ORG_NAME_MAX = 80

export interface OrgRow {
  id: string
  name: string
  slug: string
  created_by: string | null
  created_at: string
  updated_at: string
}

export type CreateOrgResult =
  | { ok: true; org: OrgRow; role: 'owner' }
  | { ok: false; status: 400 | 500; error: string }

export function normalizeOrgName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.trim()
  if (name.length === 0 || name.length > ORG_NAME_MAX) return null
  return name
}

const UNIQUE_VIOLATION = '23505'

export async function createOrganization(
  supabase: SupabaseClient,
  c: Context,
  userId: string,
  input: unknown,
): Promise<CreateOrgResult> {
  const name = normalizeOrgName((input as { name?: unknown } | null)?.name)
  if (!name) return { ok: false, status: 400, error: 'invalid_name' }

  const base = slugify(name)
  let orgId: string | null = null
  for (let attempt = 0; attempt < 4 && !orgId; attempt++) {
    const slug = attempt === 0 ? base : `${base.slice(0, SLUG_MAX - 5)}-${slugSuffix()}`
    const { data, error } = await supabase.rpc('create_organization_with_owner', {
      p_name: name,
      p_slug: slug,
      p_user_id: userId,
    })
    if (!error && typeof data === 'string') {
      orgId = data
      break
    }
    if (error?.code !== UNIQUE_VIOLATION) {
      console.error('[organization] create RPC failed', error?.message)
      return { ok: false, status: 500, error: 'create_failed' }
    }
  }
  if (!orgId) return { ok: false, status: 500, error: 'slug_conflict' }

  const { data: org, error: readErr } = await supabase.from('organizations').select(ORG_COLUMNS).eq('id', orgId).single()
  if (readErr || !org) return { ok: false, status: 500, error: 'create_failed' }

  await logUserEvent(supabase, c, {
    userId,
    performedBy: userId,
    eventType: 'org_created',
    orgId,
    details: { name: org.name, slug: org.slug },
  })
  return { ok: true, org: org as OrgRow, role: 'owner' }
}
```

- [ ] **Step 6: Write `server/organization/update.ts`**

```ts
/**
 * Update an organization — the G5 reference implementation for this project: a POSITIVE
 * allow-list (WRITABLE_FIELDS) copied through pickAllowed(); everything else in the body is
 * dropped silently, server-owned columns (slug, created_by, deleted_at) can never be written here.
 */
import type { Context } from 'hono'
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { logUserEvent } from '../user/events.js'
import { normalizeOrgName, ORG_COLUMNS, type OrgRow } from './create.js'

export const WRITABLE_FIELDS = ['name'] as const

export type UpdateOrgResult =
  | { ok: true; org: OrgRow }
  | { ok: false; status: 400 | 404 | 500; error: string }

export async function updateOrganization(
  supabase: SupabaseClient,
  c: Context,
  orgId: string,
  actorUserId: string | null,
  body: unknown,
): Promise<UpdateOrgResult> {
  if (!body || typeof body !== 'object') return { ok: false, status: 400, error: 'invalid_body' }
  const updates = pickAllowed(body as Record<string, unknown>, WRITABLE_FIELDS)
  if ('name' in updates) {
    const name = normalizeOrgName(updates.name)
    if (!name) return { ok: false, status: 400, error: 'invalid_name' }
    updates.name = name
  }
  if (Object.keys(updates).length === 0) return { ok: false, status: 400, error: 'no_valid_fields' }

  const { data: before } = await supabase.from('organizations').select(ORG_COLUMNS).eq('id', orgId).is('deleted_at', null).maybeSingle()
  if (!before) return { ok: false, status: 404, error: 'not_found' }

  const { data, error } = await supabase
    .from('organizations')
    .update(updates)
    .eq('id', orgId)
    .is('deleted_at', null)
    .select(ORG_COLUMNS)
    .single()
  if (error || !data) {
    console.error('[organization] update failed', error?.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }

  const changes: Record<string, { old: unknown; new: unknown }> = {}
  for (const key of Object.keys(updates)) {
    const b = (before as Record<string, unknown>)[key]
    const a = (data as Record<string, unknown>)[key]
    if (b !== a) changes[key] = { old: b, new: a }
  }
  if (actorUserId && Object.keys(changes).length > 0) {
    await logUserEvent(supabase, c, { userId: actorUserId, performedBy: actorUserId, eventType: 'org_updated', orgId, details: changes })
  }
  return { ok: true, org: data as OrgRow }
}
```

- [ ] **Step 7: Write `server/organization/members.ts`**

```ts
/**
 * Membership engine: list (owner/coach), role change (owner), remove/leave — with the LAST-OWNER
 * guard in TypeScript (spec D7) and session revoke on removal (G7, RPC revoke_user_sessions).
 * The route layer does G1/G2/G4; this file does G3 (target must be a member of THIS org → else
 * uniform 404) and the invariants.
 */
import type { Context } from 'hono'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isMemberRole, type MemberRole } from '../middleware/org-access.js'
import { logUserEvent } from '../user/events.js'

export interface MemberView {
  user_id: string
  role: MemberRole
  display_name: string
  email: string | null
  created_at: string
}

export type MemberMutationResult =
  | { ok: true }
  | { ok: false; status: 400 | 404 | 409 | 500; error: string }

/** null on a query error (route answers 500). Two queries — memberships and profiles have no direct FK. */
export async function listMembers(supabase: SupabaseClient, orgId: string): Promise<MemberView[] | null> {
  const { data: rows, error } = await supabase
    .from('organization_memberships')
    .select('user_id, role, created_at')
    .eq('org_id', orgId)
    .order('created_at', { ascending: true })
  if (error || !rows) return null
  const ids = rows.map((r) => r.user_id as string)
  const profiles = new Map<string, { display_name: string; email: string | null }>()
  if (ids.length > 0) {
    const { data: ps } = await supabase.from('user_profiles').select('id, display_name, email').in('id', ids)
    for (const p of ps ?? []) profiles.set(p.id as string, { display_name: p.display_name as string, email: (p.email as string | null) ?? null })
  }
  return rows.map((r) => ({
    user_id: r.user_id as string,
    role: r.role as MemberRole,
    display_name: profiles.get(r.user_id as string)?.display_name ?? '',
    email: profiles.get(r.user_id as string)?.email ?? null,
    created_at: r.created_at as string,
  }))
}

async function targetRole(supabase: SupabaseClient, orgId: string, userId: string): Promise<MemberRole | null> {
  const { data } = await supabase.from('organization_memberships').select('role').eq('org_id', orgId).eq('user_id', userId).maybeSingle()
  return data && isMemberRole(data.role) ? data.role : null
}

async function countOwners(supabase: SupabaseClient, orgId: string): Promise<number> {
  const { count } = await supabase
    .from('organization_memberships')
    .select('id', { count: 'exact', head: true })
    .eq('org_id', orgId)
    .eq('role', 'owner')
  return count ?? 0
}

export async function changeMemberRole(
  supabase: SupabaseClient,
  c: Context,
  p: { orgId: string; actorUserId: string | null; targetUserId: string; newRole: unknown },
): Promise<MemberMutationResult> {
  if (!isMemberRole(p.newRole)) return { ok: false, status: 400, error: 'invalid_role' }
  const current = await targetRole(supabase, p.orgId, p.targetUserId)
  if (!current) return { ok: false, status: 404, error: 'not_found' }            // G3: not a member of THIS org
  if (current === p.newRole) return { ok: true }
  if (current === 'owner' && (await countOwners(supabase, p.orgId)) <= 1) {
    return { ok: false, status: 409, error: 'last_owner' }
  }
  const { error } = await supabase
    .from('organization_memberships')
    .update({ role: p.newRole })
    .eq('org_id', p.orgId)
    .eq('user_id', p.targetUserId)
  if (error) {
    console.error('[membership] role update failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  await logUserEvent(supabase, c, {
    userId: p.targetUserId,
    performedBy: p.actorUserId,
    eventType: 'membership_updated',
    orgId: p.orgId,
    details: { old_role: current, new_role: p.newRole },
  })
  return { ok: true }
}

export async function removeMember(
  supabase: SupabaseClient,
  c: Context,
  p: { orgId: string; actorUserId: string | null; targetUserId: string },
): Promise<MemberMutationResult> {
  const current = await targetRole(supabase, p.orgId, p.targetUserId)
  if (!current) return { ok: false, status: 404, error: 'not_found' }
  if (current === 'owner' && (await countOwners(supabase, p.orgId)) <= 1) {
    return { ok: false, status: 409, error: 'last_owner' }
  }
  const { error } = await supabase.from('organization_memberships').delete().eq('org_id', p.orgId).eq('user_id', p.targetUserId)
  if (error) {
    console.error('[membership] delete failed', error.message)
    return { ok: false, status: 500, error: 'delete_failed' }
  }
  const isLeave = !!p.actorUserId && p.actorUserId.toLowerCase() === p.targetUserId.toLowerCase()
  if (!isLeave) {
    // G7: a removed member's sessions are revoked (refresh tokens die; access tokens expire).
    const { error: revokeErr } = await supabase.rpc('revoke_user_sessions', { p_user_id: p.targetUserId })
    if (revokeErr) console.warn('[membership] revoke_user_sessions failed', revokeErr.message)
  }
  await logUserEvent(supabase, c, {
    userId: p.targetUserId,
    performedBy: p.actorUserId,
    eventType: 'membership_removed',
    orgId: p.orgId,
    details: { role: current, left: isLeave },
  })
  return { ok: true }
}
```

- [ ] **Step 8: Write `server/organization/routes.ts` and mount**

```ts
/**
 * /api/organizations — the tenant surface. Gate per route (docs/security/ACCESS-CONTROL-GATE.md):
 *   POST /                       G1 (person)                       create.ts
 *   GET  /                       G1                                my orgs + role (org picker)
 *   GET  /:orgId                 G2                                org detail
 *   GET  /:orgId/my-role         G2
 *   PATCH /:orgId                G2 + G4 owner + G5 allow-list     update.ts
 *   GET  /:orgId/members         G2 + G4 owner|coach (D6)
 *   PATCH /:orgId/members/:userId  G2 + G4 owner + G3 (member of this org) + last-owner
 *   DELETE /:orgId/members/:userId G2 + (owner OR self) + G3 + last-owner + G7 revoke
 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { UNAUTHORIZED_BODY } from '../middleware/auth.js'
import { MEMBERSHIP_DENIED_BODY, requireMembership, requireRole } from '../middleware/org-access.js'
import { createOrganization, ORG_COLUMNS } from './create.js'
import { updateOrganization } from './update.js'
import { changeMemberRole, listMembers, removeMember } from './members.js'

export function createOrganizationRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  const m = requireMembership(supabase)

  app.post('/', async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(UNAUTHORIZED_BODY, 401)
    const body = await c.req.json().catch(() => null)
    const r = await createOrganization(supabase, c, userId, body)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ org: r.org, role: r.role }, 201)
  })

  app.get('/', async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(UNAUTHORIZED_BODY, 401)
    const { data: ms, error } = await supabase.from('organization_memberships').select('org_id, role').eq('user_id', userId)
    if (error) return c.json({ error: 'list_failed' }, 500)
    if (!ms || ms.length === 0) return c.json([])
    const roleByOrg = new Map(ms.map((r) => [r.org_id as string, r.role as string]))
    const { data: orgs, error: orgErr } = await supabase
      .from('organizations')
      .select('id, name, slug, created_at')
      .in('id', [...roleByOrg.keys()])
      .is('deleted_at', null)
      .order('name')
    if (orgErr) return c.json({ error: 'list_failed' }, 500)
    return c.json((orgs ?? []).map((o) => ({ ...o, role: roleByOrg.get(o.id as string) })))
  })

  app.get('/:orgId', m, async (c) => {
    const { data, error } = await supabase.from('organizations').select(ORG_COLUMNS).eq('id', c.get('orgId')).is('deleted_at', null).maybeSingle()
    if (error) return c.json({ error: 'read_failed' }, 500)
    if (!data) return c.json({ error: 'not_found' }, 404)
    return c.json(data)
  })

  app.get('/:orgId/my-role', m, (c) => c.json({ role: c.get('memberRole') }))

  app.patch('/:orgId', m, requireRole('owner'), async (c) => {
    const body = await c.req.json().catch(() => null)
    const r = await updateOrganization(supabase, c, c.get('orgId'), c.get('userId'), body)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.org)
  })

  app.get('/:orgId/members', m, requireRole('owner', 'coach'), async (c) => {
    const list = await listMembers(supabase, c.get('orgId'))
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.patch('/:orgId/members/:userId', m, requireRole('owner'), async (c) => {
    const body = (await c.req.json().catch(() => null)) as { role?: unknown } | null
    const r = await changeMemberRole(supabase, c, {
      orgId: c.get('orgId'),
      actorUserId: c.get('userId'),
      targetUserId: c.req.param('userId'),
      newRole: body?.role,
    })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ ok: true })
  })

  app.delete('/:orgId/members/:userId', m, async (c) => {
    const actor = c.get('userId')
    const target = c.req.param('userId')
    const isSelf = !!actor && actor.toLowerCase() === target.toLowerCase()
    // G4 in-handler: owner (or local service bypass) may remove anyone; anyone may remove themself.
    if (!isSelf && c.get('memberRole') !== 'owner') return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await removeMember(supabase, c, { orgId: c.get('orgId'), actorUserId: actor, targetUserId: target })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.body(null, 204)
  })

  return app
}
```

In `server/mountRoutes.ts`:
```ts
import { createOrganizationRoutes } from './organization/routes.js'
// ...
  app.route('/api/user', createUserRoutes(deps))
  app.route('/api/organizations', createOrganizationRoutes(deps))
```

- [ ] **Step 9: Run everything server-side**

Run: `npm run typecheck && npx vitest run && npm run test:security`
Expected: all green — unit (config, no-node, org-access, platform-admin, slug), integration (health, user, organizations), security (auth-wall, auth-jwt, cross-org, athlete-scope). If `organizations.test.ts` "sessions revoked" fails because `refreshSession` still succeeds: check that `revoke_user_sessions` was granted to `service_role` (Task 1) and that the RPC ran (`[membership] revoke_user_sessions failed` in the vitest output).

- [ ] **Step 10: Commit**

```bash
git add server/organization server/mountRoutes.ts tests/helpers/users.ts tests/unit/slug.test.ts tests/integration/organizations.test.ts tests/security/cross-org.test.ts tests/security/athlete-scope.test.ts
git commit -m "feat(organization): create/list/update orgs, members, roles, last-owner guard, session revoke"
```

---
## Task 7: Frontend plumbing — design tokens, `components/ui`, locales, `apiJson`, query keys, hooks

**Files:**
- Modify: `tailwind.config.ts`, `app/src/globals.css`, `app/vitest.config.ts`, `app/src/lib/api-client.ts`, `app/src/locales/index.ts`, `app/src/locales/sv/common.json`, `app/src/locales/en/common.json`
- Create: `app/src/locales/{sv,en}/auth.json`, `app/src/locales/{sv,en}/org.json`, `app/src/locales/{sv,en}/account.json`
- Create: `app/src/components/ui/{Button,Input,Field,Card,Badge,EmptyState,PageHeader}.tsx`
- Create: `app/src/lib/query-keys.ts`, `app/src/hooks/useOrganizations.ts`, `app/src/hooks/useMembers.ts`, `app/src/hooks/useProfile.ts`

**Interfaces:**
- Produces:
  ```ts
  // lib/api-client.ts (additions)
  export class ApiError extends Error { status: number; code: string }
  export async function apiJson<T>(path: string, init?: RequestInit): Promise<T>   // 204 → undefined as T; non-2xx → throws ApiError(code = body.error)
  // lib/query-keys.ts
  export const qk = { orgs(), org(orgId), myRole(orgId), members(orgId), profile(), events() }
  // hooks/useOrganizations.ts
  export interface OrgSummary { id: string; name: string; slug: string; role: MemberRole; created_at: string }
  export interface Org { id: string; name: string; slug: string; created_by: string | null; created_at: string; updated_at: string }
  export type MemberRole = 'owner' | 'coach' | 'athlete'
  export function useOrganizations()                       // GET /api/organizations
  export function useCreateOrganization()                  // POST → { org, role }
  export function useOrganization(orgId: string | undefined)
  export function useMyRole(orgId: string | undefined)      // { role }
  export function useUpdateOrganization(orgId: string)     // PATCH { name }
  // hooks/useMembers.ts
  export interface Member { user_id: string; role: MemberRole; display_name: string; email: string | null; created_at: string }
  export function useMembers(orgId: string | undefined, enabled?: boolean)
  export function useChangeMemberRole(orgId: string)       // { userId, role }
  export function useRemoveMember(orgId: string)           // userId
  // hooks/useProfile.ts
  export interface Profile { id: string; display_name: string; email: string | null; locale: 'sv' | 'en'; is_active: boolean; created_at: string; updated_at: string }
  export interface UserEvent { id: string; event_type: string; occurred_at: string; org_id: string | null; details: Record<string, unknown>; performed_by_display_name: string | null }
  export function useProfile(); export function useUpdateProfile(); export function useUserEvents(); export async function downloadGdprExport(): Promise<void>
  // components/ui
  Button({ variant?: 'primary'|'outline'|'accent', size?: 'default'|'athlete', loading?: boolean, ...button })
  Input(props: InputHTMLAttributes & { invalid?: boolean })      // forwardRef not needed (React 19 ref prop)
  Field({ label, htmlFor, error?, hint?, children })
  Card({ className?, children })
  Badge({ variant?: 'accent'|'pass'|'ink', children })
  EmptyState({ text, action?: ReactNode })
  PageHeader({ eyebrow?, title, actions?: ReactNode })
  ```
  i18n namespaces: `common` (+ `actions.*`, `error.generic`, `loading`, `nav.*`, `notFound.*`), `auth`, `org`, `account` — key lists in Step 3 (English mirrors every key).

- [ ] **Step 1: Design tokens + global CSS + jsdom env**

`tailwind.config.ts` — inside `theme.extend` add/replace:
```ts
      fontFamily: {
        display: ['Fraunces', 'Georgia', 'serif'],
        body: ['DM Sans', 'system-ui', 'sans-serif'],
        mono: ['Azeret Mono', 'ui-monospace', 'SF Mono', 'Menlo', 'monospace'],
      },
      boxShadow: {
        'card-hover': '0 16px 40px rgba(30, 19, 12, 0.08)',
        deep: '0 20px 52px rgba(30, 19, 12, 0.22)',
      },
      keyframes: {
        fadeUp: {
          from: { opacity: '0', transform: 'translateY(24px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        blink: { '0%, 100%': { opacity: '1' }, '50%': { opacity: '0' } },
      },
      animation: {
        'fade-up': 'fadeUp 0.7s cubic-bezier(0.16, 1, 0.3, 1) both',
        'fade-up-100': 'fadeUp 0.7s cubic-bezier(0.16, 1, 0.3, 1) 0.05s both',
        'fade-up-200': 'fadeUp 0.7s cubic-bezier(0.16, 1, 0.3, 1) 0.15s both',
        'fade-up-300': 'fadeUp 0.7s cubic-bezier(0.16, 1, 0.3, 1) 0.25s both',
        'fade-up-400': 'fadeUp 0.7s cubic-bezier(0.16, 1, 0.3, 1) 0.40s both',
        blink: 'blink 1s step-end infinite',
      },
```
(Keep the existing `colors` and `borderRadius` blocks untouched.)

`app/src/globals.css` — replace with:
```css
@tailwind base;
@tailwind components;
@tailwind utilities;

@layer base {
  html {
    @apply bg-bg text-brown-mid font-body antialiased;
  }
  h1, h2, h3 {
    @apply font-display text-brown;
  }
  /* Fraunces' WONK axis defaults to on (curled J/g/y). Off for display text. */
  .font-display {
    font-variation-settings: "WONK" 0;
  }
  .tabular-nums {
    font-variant-numeric: tabular-nums lining-nums;
  }
}

@media (prefers-reduced-motion: reduce) {
  .animate-fade-up, [class*='animate-fade-up-'] {
    animation: none;
    opacity: 1;
    transform: none;
  }
}
```

`app/index.html` — add Azeret Mono to the Fraunces/DM Sans font URL (both the `preload` and the `noscript` link): `...&family=DM+Sans:wght@400;500;600;700&family=Azeret+Mono:wght@400;500&display=swap`.

`app/vitest.config.ts` — inside `test:` add (so importing `lib/supabase.ts` in jsdom never throws):
```ts
    env: {
      VITE_SUPABASE_URL: 'http://127.0.0.1:54621',
      VITE_SUPABASE_ANON_KEY: 'test-anon-key',
    },
```

- [ ] **Step 2: `apiJson` in `lib/api-client.ts`**

Append to `app/src/lib/api-client.ts`:
```ts
/** Thrown by apiJson on a non-2xx answer. `code` is the server's fixed error string (G8: never prose). */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
  ) {
    super(`API ${status}: ${code}`)
    this.name = 'ApiError'
  }
}

/** authFetch + JSON body + uniform error. 204 resolves to undefined. */
export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await authFetch(path, init)
  if (res.status === 204) return undefined as T
  const body = (await res.json().catch(() => null)) as unknown
  if (!res.ok) {
    const code = body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string' ? (body as { error: string }).error : 'unknown_error'
    throw new ApiError(res.status, code)
  }
  return body as T
}
```

- [ ] **Step 3: Locale files (Swedish source, English mirror — keys SORTED, run `npm run lint:locales` after)**

`app/src/locales/sv/common.json` — merge these top-level keys into the existing file (keep `app` and `start` as they are):
```json
  "actions": {
    "back": "Tillbaka",
    "cancel": "Avbryt",
    "logout": "Logga ut",
    "retry": "Försök igen",
    "save": "Spara",
    "saving": "Sparar …"
  },
  "error": {
    "generic": "Något gick fel. Försök igen."
  },
  "loading": "Laddar …",
  "nav": {
    "account": "Konto",
    "coach": "Coach",
    "home": "Hem",
    "members": "Medlemmar",
    "settings": "Inställningar",
    "today": "Idag",
    "train": "Träna"
  },
  "notFound": {
    "back": "Till startsidan",
    "text": "Sidan finns inte, eller så har du inte tillgång till den.",
    "title": "Hittades inte"
  },
```
`en/common.json` mirror: back "Back", cancel "Cancel", logout "Log out", retry "Try again", save "Save", saving "Saving …", error.generic "Something went wrong. Please try again.", loading "Loading …", nav: account "Account", coach "Coach", home "Home", members "Members", settings "Settings", today "Today", train "Train", notFound: back "To the start page", text "The page does not exist, or you do not have access to it.", title "Not found".

`app/src/locales/sv/auth.json`:
```json
{
  "errors": {
    "generic": "Något gick fel. Försök igen.",
    "invalidCredentials": "Fel e-post eller lösenord.",
    "passwordMismatch": "Lösenorden matchar inte.",
    "passwordTooShort": "Lösenordet måste vara minst {{min}} tecken.",
    "tooManyAttempts": "För många försök. Vänta en stund och försök igen.",
    "userExists": "Det finns redan ett konto med den e-postadressen.",
    "weakPassword": "Lösenordet är för svagt."
  },
  "fields": {
    "displayName": "Namn",
    "email": "E-post",
    "newPassword": "Nytt lösenord",
    "newPasswordConfirm": "Upprepa nytt lösenord",
    "password": "Lösenord"
  },
  "forgot": {
    "back": "Tillbaka till inloggning",
    "sent": "Om det finns ett konto med den adressen har vi skickat ett mejl med en länk för att välja nytt lösenord.",
    "submit": "Skicka länk",
    "text": "Skriv din e-post så skickar vi en länk.",
    "title": "Glömt lösenord"
  },
  "login": {
    "forgot": "Glömt lösenordet?",
    "noAccount": "Har du inget konto?",
    "signup": "Skapa konto",
    "submit": "Logga in",
    "title": "Logga in"
  },
  "reset": {
    "done": "Lösenordet är bytt.",
    "invalid": "Länken är ogiltig eller har gått ut. Be om en ny.",
    "submit": "Spara nytt lösenord",
    "title": "Välj nytt lösenord",
    "toApp": "Fortsätt till appen"
  },
  "signup": {
    "checkMail": "Kolla din e-post — vi har skickat en länk för att bekräfta kontot.",
    "hasAccount": "Har du redan ett konto?",
    "login": "Logga in",
    "submit": "Skapa konto",
    "title": "Skapa konto"
  }
}
```
`en/auth.json`: errors — generic "Something went wrong. Please try again.", invalidCredentials "Wrong email or password.", passwordMismatch "The passwords do not match.", passwordTooShort "The password must be at least {{min}} characters.", tooManyAttempts "Too many attempts. Wait a moment and try again.", userExists "An account with that email already exists.", weakPassword "The password is too weak." · fields — displayName "Name", email "Email", newPassword "New password", newPasswordConfirm "Repeat new password", password "Password" · forgot — back "Back to login", sent "If an account with that address exists we have sent an email with a link to choose a new password.", submit "Send link", text "Enter your email and we will send you a link.", title "Forgot password" · login — forgot "Forgot your password?", noAccount "No account yet?", signup "Create account", submit "Log in", title "Log in" · reset — done "Your password has been changed.", invalid "The link is invalid or has expired. Request a new one.", submit "Save new password", title "Choose a new password", toApp "Continue to the app" · signup — checkMail "Check your email — we have sent a link to confirm the account.", hasAccount "Already have an account?", login "Log in", submit "Create account", title "Create account".

`app/src/locales/sv/org.json`:
```json
{
  "coachHome": {
    "comingNext": "Nästa steg: övningsbibliotek, pass och program.",
    "greeting": "Hej {{name}}."
  },
  "errors": {
    "generic": "Något gick fel. Försök igen.",
    "lastOwner": "Organisationen måste ha minst en ägare."
  },
  "members": {
    "confirmRemove": "Ta bort {{name}} från organisationen?",
    "empty": "Inga medlemmar ännu. Inbjudningar kommer i nästa steg.",
    "leave": "Lämna",
    "remove": "Ta bort",
    "roleLabel": "Roll",
    "title": "Medlemmar",
    "you": "du"
  },
  "picker": {
    "create": {
      "name": "Organisationens namn",
      "submit": "Skapa organisation",
      "text": "Du är inte med i någon organisation ännu. Skapa en så blir du dess ägare.",
      "title": "Skapa organisation"
    },
    "newOrg": "Ny organisation",
    "open": "Öppna",
    "title": "Dina organisationer"
  },
  "roles": {
    "athlete": "Atlet",
    "coach": "Coach",
    "owner": "Ägare"
  },
  "settings": {
    "name": "Namn",
    "saved": "Sparat.",
    "title": "Inställningar"
  },
  "train": {
    "empty": "Jimmy har inte tilldelat ett program än.",
    "title": "Idag"
  }
}
```
`en/org.json`: coachHome — comingNext "Next up: exercise library, workouts and programs.", greeting "Hi {{name}}." · errors — generic "Something went wrong. Please try again.", lastOwner "The organization must have at least one owner." · members — confirmRemove "Remove {{name}} from the organization?", empty "No members yet. Invitations arrive in the next step.", leave "Leave", remove "Remove", roleLabel "Role", title "Members", you "you" · picker — create.name "Organization name", create.submit "Create organization", create.text "You are not a member of any organization yet. Create one and you become its owner.", create.title "Create organization", newOrg "New organization", open "Open", title "Your organizations" · roles — athlete "Athlete", coach "Coach", owner "Owner" · settings — name "Name", saved "Saved.", title "Settings" · train — empty "Jimmy has not assigned a program yet.", title "Today".

`app/src/locales/sv/account.json`:
```json
{
  "activity": {
    "empty": "Ingen aktivitet ännu.",
    "title": "Senaste aktivitet",
    "types": {
      "gdpr_data_exported": "Data exporterad",
      "login": "Inloggning",
      "logout": "Utloggning",
      "membership_created": "Medlemskap skapat",
      "membership_removed": "Medlemskap borttaget",
      "membership_updated": "Roll ändrad",
      "org_created": "Organisation skapad",
      "org_updated": "Organisation uppdaterad",
      "password_changed": "Lösenord bytt",
      "profile_updated": "Profil uppdaterad"
    }
  },
  "gdpr": {
    "download": "Ladda ner mina uppgifter",
    "text": "En JSON-fil med din profil, dina medlemskap och din aktivitet.",
    "title": "Mina uppgifter"
  },
  "password": {
    "code": "Kod från mejlet",
    "codeSent": "Vi har skickat en kod till din e-post. Skriv den här för att bekräfta bytet.",
    "done": "Lösenordet är bytt.",
    "errors": {
      "badCode": "Fel eller utgången kod.",
      "generic": "Kunde inte byta lösenord. Försök igen.",
      "samePassword": "Det nya lösenordet måste skilja sig från det gamla.",
      "sessionExpired": "Sessionen har gått ut. Logga in igen.",
      "tooManyEmails": "För många mejl. Vänta en stund.",
      "weakPassword": "Lösenordet är för svagt."
    },
    "resend": "Skicka ny kod",
    "submit": "Byt lösenord",
    "title": "Byt lösenord"
  },
  "profile": {
    "displayName": "Namn",
    "email": "E-post",
    "language": "Språk",
    "languages": {
      "en": "Engelska",
      "sv": "Svenska"
    },
    "saved": "Sparat.",
    "title": "Profil"
  },
  "title": "Konto"
}
```
`en/account.json`: activity — empty "No activity yet.", title "Recent activity", types: gdpr_data_exported "Data exported", login "Login", logout "Logout", membership_created "Membership created", membership_removed "Membership removed", membership_updated "Role changed", org_created "Organization created", org_updated "Organization updated", password_changed "Password changed", profile_updated "Profile updated" · gdpr — download "Download my data", text "A JSON file with your profile, memberships and activity.", title "My data" · password — code "Code from the email", codeSent "We have sent a code to your email. Enter it here to confirm the change.", done "Your password has been changed.", errors: badCode "Wrong or expired code.", generic "Could not change the password. Please try again.", samePassword "The new password must differ from the old one.", sessionExpired "The session has expired. Log in again.", tooManyEmails "Too many emails. Wait a moment.", weakPassword "The password is too weak.", resend "Send a new code", submit "Change password", title "Change password" · profile — displayName "Name", email "Email", language "Language", languages: en "English", sv "Swedish", saved "Saved.", title "Profile" · title "Account".

`app/src/locales/index.ts` — register the namespaces:
```ts
import svCommon from './sv/common.json'
import enCommon from './en/common.json'
import svAuth from './sv/auth.json'
import enAuth from './en/auth.json'
import svOrg from './sv/org.json'
import enOrg from './en/org.json'
import svAccount from './sv/account.json'
import enAccount from './en/account.json'

export const resources = {
  sv: { common: svCommon, auth: svAuth, org: svOrg, account: svAccount },
  en: { common: enCommon, auth: enAuth, org: enOrg, account: enAccount },
} as const
// … in init(): ns: ['common', 'auth', 'org', 'account'],
```

Run: `npm run lint:locales && npm run test:app`
Expected: lint clean (sorted keys — if not, sort them); parity test green for all four namespaces.

- [ ] **Step 4: `components/ui`**

`app/src/components/ui/Button.tsx` — the file from `DESIGN.md` "Components", verbatim (it uses `t('common:loading')`, which now exists).

`app/src/components/ui/Input.tsx`:
```tsx
import type { InputHTMLAttributes } from 'react'

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean
}

/** Brandbook `.field input`: 16px (never zooms on mobile), 12px radius, focus = denser rule + soft shadow, never a colored outline. */
export function Input({ invalid, className = '', ...props }: InputProps) {
  const base =
    'w-full font-body text-[16px] text-brown bg-white border-[1.5px] rounded-[12px] px-[14px] py-[11px] outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-text-muted/55 focus:border-[rgba(26,15,9,.52)] focus:shadow-[0_6px_18px_rgba(30,19,12,.06)] disabled:opacity-50'
  const border = invalid ? 'border-accent' : 'border-border'
  return <input aria-invalid={invalid || undefined} className={`${base} ${border} ${className}`} {...props} />
}
```

`app/src/components/ui/Field.tsx`:
```tsx
import type { ReactNode } from 'react'

interface FieldProps {
  label: string
  htmlFor: string
  error?: string | null
  hint?: string
  children: ReactNode
}

/** Eyebrow label + control + one-line message (brandbook `.field`, `.field.err`). */
export function Field({ label, htmlFor, error, hint, children }: FieldProps) {
  return (
    <div className="block">
      <label htmlFor={htmlFor} className="mb-[6px] block text-[11px] font-bold uppercase tracking-[0.08em] text-text-muted/70">
        {label}
      </label>
      {children}
      {error ? (
        <p role="alert" className="mt-[6px] text-[13px] font-medium text-accent-dark">{error}</p>
      ) : hint ? (
        <p className="mt-[6px] text-[13px] font-medium text-text-muted">{hint}</p>
      ) : null}
    </div>
  )
}
```

`app/src/components/ui/Card.tsx`:
```tsx
import type { HTMLAttributes } from 'react'

/** DESIGN.md Card: white, 1.5px border, 18px radius. Decisions & panels — never data sheets. */
export function Card({ className = '', ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={`bg-white border-[1.5px] border-border rounded-[18px] p-6 md:p-7 ${className}`} {...props} />
}
```

`app/src/components/ui/Badge.tsx`:
```tsx
import type { ReactNode } from 'react'

const variants = {
  accent: 'bg-accent-light text-accent-dark',
  pass: 'bg-[rgba(45,122,79,.12)] text-pass',
  ink: 'bg-table-expanded text-text-body',
} as const

export function Badge({ variant = 'accent', children }: { variant?: keyof typeof variants; children: ReactNode }) {
  return (
    <span className={`inline-block text-[11px] font-bold tracking-[0.08em] uppercase rounded-[6px] px-3 py-[5px] leading-[1.3] ${variants[variant]}`}>
      {children}
    </span>
  )
}
```

`app/src/components/ui/EmptyState.tsx`:
```tsx
import type { ReactNode } from 'react'
import { Card } from './Card'

/** One calm sentence + (optionally) one action — the only place explanatory text is allowed on a surface (law § 9). */
export function EmptyState({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <Card className="text-center py-9 px-5">
      <p className="text-sm font-medium text-text-body leading-[1.62]">{text}</p>
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </Card>
  )
}
```

`app/src/components/ui/PageHeader.tsx`:
```tsx
import type { ReactNode } from 'react'

export function PageHeader({ eyebrow, title, actions }: { eyebrow?: string; title: string; actions?: ReactNode }) {
  return (
    <header className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow ? <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-text-muted/45">{eyebrow}</p> : null}
        <h1 className="font-display font-black text-[clamp(32px,4vw,54px)] tracking-[-0.04em] text-brown leading-[1.05]">{title}</h1>
      </div>
      {actions ? <div className="flex items-center gap-3">{actions}</div> : null}
    </header>
  )
}
```

- [ ] **Step 5: Query keys + hooks**

`app/src/lib/query-keys.ts`:
```ts
/** Central key factory. Every org-scoped key carries orgId (CLAUDE.md "URL-Scoped Organization Routing"). */
export const qk = {
  orgs: () => ['orgs'] as const,
  org: (orgId: string) => ['org', orgId] as const,
  myRole: (orgId: string) => ['org', orgId, 'my-role'] as const,
  members: (orgId: string) => ['org', orgId, 'members'] as const,
  profile: () => ['me', 'profile'] as const,
  events: () => ['me', 'events'] as const,
}
```

`app/src/hooks/useOrganizations.ts`:
```ts
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'

export type MemberRole = 'owner' | 'coach' | 'athlete'
export interface OrgSummary { id: string; name: string; slug: string; role: MemberRole; created_at: string }
export interface Org { id: string; name: string; slug: string; created_by: string | null; created_at: string; updated_at: string }

export function useOrganizations() {
  return useQuery({ queryKey: qk.orgs(), queryFn: () => apiJson<OrgSummary[]>('/api/organizations') })
}

export function useCreateOrganization() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (name: string) => apiJson<{ org: Org; role: MemberRole }>('/api/organizations', { method: 'POST', body: JSON.stringify({ name }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.orgs() }),
  })
}

export function useOrganization(orgId: string | undefined) {
  return useQuery({ queryKey: qk.org(orgId ?? ''), queryFn: () => apiJson<Org>(`/api/organizations/${orgId}`), enabled: !!orgId, retry: false })
}

export function useMyRole(orgId: string | undefined) {
  return useQuery({ queryKey: qk.myRole(orgId ?? ''), queryFn: () => apiJson<{ role: MemberRole }>(`/api/organizations/${orgId}/my-role`), enabled: !!orgId, retry: false })
}

export function useUpdateOrganization(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (name: string) => apiJson<Org>(`/api/organizations/${orgId}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
    onSuccess: (org) => {
      qc.setQueryData(qk.org(orgId), org)
      void qc.invalidateQueries({ queryKey: qk.orgs() })
    },
  })
}
```

`app/src/hooks/useMembers.ts`:
```ts
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import type { MemberRole } from './useOrganizations'

export interface Member { user_id: string; role: MemberRole; display_name: string; email: string | null; created_at: string }

/** Owner/coach only (D6) — pass `enabled=false` for athletes so the UI never fires a 403. */
export function useMembers(orgId: string | undefined, enabled = true) {
  return useQuery({ queryKey: qk.members(orgId ?? ''), queryFn: () => apiJson<Member[]>(`/api/organizations/${orgId}/members`), enabled: !!orgId && enabled })
}

export function useChangeMemberRole(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { userId: string; role: MemberRole }) => apiJson<{ ok: true }>(`/api/organizations/${orgId}/members/${p.userId}`, { method: 'PATCH', body: JSON.stringify({ role: p.role }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.members(orgId) }),
  })
}

export function useRemoveMember(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (userId: string) => apiJson<void>(`/api/organizations/${orgId}/members/${userId}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.members(orgId) })
      void qc.invalidateQueries({ queryKey: qk.orgs() })
    },
  })
}
```

`app/src/hooks/useProfile.ts`:
```ts
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson, authFetch } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'

export interface Profile { id: string; display_name: string; email: string | null; locale: 'sv' | 'en'; is_active: boolean; created_at: string; updated_at: string }
export interface UserEvent { id: string; event_type: string; occurred_at: string; org_id: string | null; details: Record<string, unknown>; performed_by_display_name: string | null }

export function useProfile() {
  return useQuery({ queryKey: qk.profile(), queryFn: () => apiJson<Profile>('/api/user/profile') })
}

export function useUpdateProfile() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: Partial<Pick<Profile, 'display_name' | 'locale'>>) => apiJson<Profile>('/api/user/profile', { method: 'PATCH', body: JSON.stringify(p) }),
    onSuccess: (profile) => {
      qc.setQueryData(qk.profile(), profile)
      void qc.invalidateQueries({ queryKey: qk.events() })
    },
  })
}

export function useUserEvents() {
  return useQuery({ queryKey: qk.events(), queryFn: () => apiJson<UserEvent[]>('/api/user/events') })
}

/** Streams the export to a download; the server forces `Content-Disposition: attachment`. */
export async function downloadGdprExport(): Promise<void> {
  const res = await authFetch('/api/user/gdpr-export')
  if (!res.ok) throw new Error('export_failed')
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] ?? 'finsksisu-export.json'
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
```

- [ ] **Step 6: Typecheck + app tests**

Run: `npm run typecheck:app && npm run lint:locales && npm run test:app`
Expected: clean; StartPage + locale parity green.

- [ ] **Step 7: Commit**

```bash
git add tailwind.config.ts app/index.html app/src/globals.css app/vitest.config.ts app/src/lib/api-client.ts app/src/lib/query-keys.ts app/src/locales app/src/components/ui app/src/hooks
git commit -m "feat(app): design tokens, ui components, auth/org/account locales, apiJson, query keys, hooks"
```

---
## Task 8: Auth on the client — `AuthProvider`, `ProtectedRoute`, auth pages, org picker, route table

**Files:**
- Create: `app/src/lib/safe-redirect.ts`, `app/src/lib/auth-errors.ts`, `app/src/lib/auth.tsx`, `app/src/components/ProtectedRoute.tsx`, `app/src/components/NotFoundPage.tsx`, `app/src/features/auth/AuthShell.tsx`, `app/src/features/auth/LoginPage.tsx`, `app/src/features/auth/SignupPage.tsx`, `app/src/features/auth/ForgotPasswordPage.tsx`, `app/src/features/auth/ResetPasswordPage.tsx`, `app/src/features/orgs/OrgPickerPage.tsx`
- Modify: `app/src/App.tsx`, `app/src/main.tsx`
- Create tests: `app/src/lib/safe-redirect.test.ts`, `app/src/components/ProtectedRoute.test.tsx`, `app/src/features/orgs/OrgPickerPage.test.tsx`

**Interfaces:**
- Consumes: `supabase` (`lib/supabase.ts`), `authFetch`, `queryClient`, hooks + ui from Task 7.
- Produces:
  ```ts
  // lib/safe-redirect.ts
  export function safeRedirectPath(value: string | null | undefined, fallback?: string): string   // only same-origin relative paths ('/x'), never '//evil', never protocol
  // lib/auth-errors.ts
  export const PASSWORD_MIN_LENGTH = 8
  export function loginErrorText(err: unknown): string       // uniform: invalidCredentials | tooManyAttempts
  export function signupErrorText(err: unknown): string      // userExists | weakPassword | tooManyAttempts | generic
  export function passwordErrorText(err: unknown): string    // for reset/change: weakPassword | tooManyAttempts | generic
  // lib/auth.tsx
  export function AuthProvider({ children })
  export function useAuth(): { session: Session | null; user: User | null; loading: boolean;
    signIn(email, password): Promise<{ error: Error | null }>;
    signUp(email, password, displayName): Promise<{ error: Error | null; needsConfirmation: boolean }>;
    signOut(): Promise<void>;
    requestPasswordReset(email): Promise<void>;
    updatePassword(newPassword): Promise<{ error: Error | null }> }
  export function roleLanding(orgId: string, role: MemberRole): string   // owner|coach → /o/:id/coach, athlete → /o/:id/train
  // components
  ProtectedRoute({ children })   // loading → Loading; no user → <Navigate to="/login?redirect=<path+search>">
  NotFoundPage()                 // uniform, used for unknown routes AND non-member orgs
  ```
  Routes after this task: `/` (StartPage signed-out / OrgPickerPage signed-in), `/login`, `/signup`, `/forgot-password`, `/reset-password`, `*` NotFound. (`/konto`, `/o/:orgId/*` arrive in Task 9.)

- [ ] **Step 1: Write the failing app tests**

`app/src/lib/safe-redirect.test.ts`:
```ts
import { describe, it, expect } from 'vitest'
import { safeRedirectPath } from './safe-redirect'

describe('safeRedirectPath', () => {
  it('honours same-origin relative paths only', () => {
    expect(safeRedirectPath('/o/abc/coach?x=1')).toBe('/o/abc/coach?x=1')
    expect(safeRedirectPath('/konto')).toBe('/konto')
  })
  it('falls back for anything that could leave the origin or is malformed', () => {
    for (const bad of ['//evil.com', '/\\evil.com', 'https://evil.com', 'javascript:alert(1)', 'konto', '', null, undefined, '/x\r\nLocation: y']) {
      expect(safeRedirectPath(bad as string)).toBe('/')
    }
    expect(safeRedirectPath('//evil.com', '/fallback')).toBe('/fallback')
  })
})
```

`app/src/components/ProtectedRoute.test.tsx`:
```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import i18n from '../locales'

const authState = { user: null as null | { id: string }, loading: false }
vi.mock('@/lib/auth', () => ({ useAuth: () => authState }))

import { ProtectedRoute } from './ProtectedRoute'

function LoginProbe() {
  const loc = useLocation()
  return <div data-testid="login">{loc.pathname + loc.search}</div>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<LoginProbe />} />
        <Route path="/konto" element={<ProtectedRoute><div>secret</div></ProtectedRoute>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('ProtectedRoute', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); authState.user = null; authState.loading = false })

  it('redirects a signed-out visitor to /login with the current path as ?redirect=', () => {
    renderAt('/konto?tab=x')
    expect(screen.getByTestId('login').textContent).toBe('/login?redirect=%2Fkonto%3Ftab%3Dx')
  })
  it('renders children when signed in', () => {
    authState.user = { id: 'u1' }
    renderAt('/konto')
    expect(screen.getByText('secret')).toBeTruthy()
  })
  it('shows the loading state while the session resolves (no redirect flash)', () => {
    authState.loading = true
    renderAt('/konto')
    expect(screen.queryByTestId('login')).toBeNull()
    expect(screen.getByText('Laddar …')).toBeTruthy()
  })
})
```

`app/src/features/orgs/OrgPickerPage.test.tsx`:
```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import i18n from '../../locales'

const orgs: Array<{ id: string; name: string; slug: string; role: string; created_at: string }> = []
vi.mock('@/hooks/useOrganizations', () => ({
  useOrganizations: () => ({ data: orgs, isLoading: false, isError: false }),
  useCreateOrganization: () => ({ mutateAsync: vi.fn(), isPending: false, error: null }),
}))
vi.mock('@/lib/auth', () => ({
  useAuth: () => ({ user: { id: 'u1', email: 'j@x.se' }, loading: false, signOut: vi.fn() }),
  roleLanding: (id: string, role: string) => (role === 'athlete' ? `/o/${id}/train` : `/o/${id}/coach`),
}))

import { OrgPickerPage } from './OrgPickerPage'

function Probe() { const l = useLocation(); return <div data-testid="loc">{l.pathname}</div> }

function renderPicker() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Probe />
      <Routes>
        <Route path="/" element={<OrgPickerPage />} />
        <Route path="/o/:orgId/*" element={<div>org page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('OrgPickerPage (D9: explicit choice, never auto-jump)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); orgs.length = 0 })

  it('with exactly one org it still shows the list and stays on / (no auto-navigate)', () => {
    // Not "Finsk Sisu" — the wordmark in the top bar carries that text too (getByText must be unique).
    orgs.push({ id: 'o1', name: 'Skidklubben', slug: 'skidklubben', role: 'owner', created_at: '2026-08-18' })
    renderPicker()
    expect(screen.getByText('Skidklubben')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Öppna' }).getAttribute('href')).toBe('/o/o1/coach')
    expect(screen.getByTestId('loc').textContent).toBe('/')
    expect(screen.queryByText('org page')).toBeNull()
  })
  it('an athlete membership links to /train', () => {
    orgs.push({ id: 'o2', name: 'Klubben', slug: 'klubben', role: 'athlete', created_at: '2026-08-18' })
    renderPicker()
    expect(screen.getByRole('link', { name: 'Öppna' }).getAttribute('href')).toBe('/o/o2/train')
  })
  it('with zero orgs it shows the inline create form', () => {
    renderPicker()
    expect(screen.getByRole('heading', { name: 'Skapa organisation' })).toBeTruthy()
    expect(screen.getByLabelText('Organisationens namn')).toBeTruthy()
  })
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm run test:app`
Expected: FAIL — modules `./safe-redirect`, `./ProtectedRoute`, `./OrgPickerPage` not found.

- [ ] **Step 3: `lib/safe-redirect.ts` and `lib/auth-errors.ts`**

`app/src/lib/safe-redirect.ts`:
```ts
/**
 * The only redirect targets we ever follow after login are same-origin RELATIVE paths. Anything
 * else — protocol-relative `//host`, backslash tricks, absolute URLs, CR/LF — collapses to the
 * fallback. Used by ProtectedRoute (writes ?redirect=) and LoginPage (reads it).
 */
export function safeRedirectPath(value: string | null | undefined, fallback = '/'): string {
  if (!value) return fallback
  if (!value.startsWith('/')) return fallback
  if (value.startsWith('//') || value.startsWith('/\\')) return fallback
  if (/[\r\n]/.test(value)) return fallback
  return value
}
```

`app/src/lib/auth-errors.ts`:
```ts
// GoTrue errors → uniform translated messages. Raw GoTrue text is English prose and must never
// reach the UI (Language Rules + G8). Login collapses wrong-password / unknown-account /
// unconfirmed into ONE message so the form is not an account-enumeration oracle.
import i18next from 'i18next'

export const PASSWORD_MIN_LENGTH = 8

const RATE_LIMIT = new Set(['over_request_rate_limit', 'over_email_send_rate_limit'])

function codeOf(err: unknown): string | undefined {
  return (err as { code?: string } | null | undefined)?.code
}

export function loginErrorText(err: unknown): string {
  if (RATE_LIMIT.has(codeOf(err) ?? '')) return i18next.t('auth:errors.tooManyAttempts')
  return i18next.t('auth:errors.invalidCredentials')
}

export function signupErrorText(err: unknown): string {
  const code = codeOf(err)
  if (code === 'user_already_exists' || code === 'email_exists') return i18next.t('auth:errors.userExists')
  if (code === 'weak_password') return i18next.t('auth:errors.weakPassword')
  if (RATE_LIMIT.has(code ?? '')) return i18next.t('auth:errors.tooManyAttempts')
  return i18next.t('auth:errors.generic')
}

export function passwordErrorText(err: unknown): string {
  const code = codeOf(err)
  if (code === 'weak_password') return i18next.t('auth:errors.weakPassword')
  if (RATE_LIMIT.has(code ?? '')) return i18next.t('auth:errors.tooManyAttempts')
  return i18next.t('auth:errors.generic')
}
```

- [ ] **Step 4: `lib/auth.tsx`**

```tsx
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { authFetch } from './api-client'
import { queryClient } from './query-client'
import type { MemberRole } from '@/hooks/useOrganizations'

/**
 * AuthProvider — the ONLY place the app talks to supabase.auth (CLAUDE.md "Frontend Data
 * Access"). Ported from keyholder's auth.tsx minus captcha / OTP-login / terms. Business state
 * never lives here; it exposes the session and the auth actions and posts the login/logout
 * audit events to /api/user.
 */
interface AuthState {
  session: Session | null
  user: User | null
  loading: boolean
}

interface AuthContextValue extends AuthState {
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>
  signUp: (email: string, password: string, displayName: string) => Promise<{ error: Error | null; needsConfirmation: boolean }>
  signOut: () => Promise<void>
  requestPasswordReset: (email: string) => Promise<void>
  updatePassword: (newPassword: string) => Promise<{ error: Error | null }>
}

const AuthContext = createContext<AuthContextValue | null>(null)

/** Role-based landing (spec D8): owner/coach → coach dashboard, athlete → train. */
export function roleLanding(orgId: string, role: MemberRole): string {
  return role === 'athlete' ? `/o/${orgId}/train` : `/o/${orgId}/coach`
}

/** GoTrue's `code` travels with the Error so pages can translate without parsing prose. */
class GoTrueCallError extends Error {
  readonly code?: string
  constructor(error: { message: string; code?: string }) {
    super(error.message)
    this.name = 'GoTrueCallError'
    this.code = error.code
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ session: null, user: null, loading: true })

  useEffect(() => {
    void supabase.auth.getSession().then(({ data: { session } }) => {
      setState({ session, user: session?.user ?? null, loading: false })
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setState({ session, user: session?.user ?? null, loading: false })
    })
    return () => subscription.unsubscribe()
  }, [])

  async function signIn(email: string, password: string) {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (!error) authFetch('/api/user/login-event', { method: 'POST' }).catch(() => {})
    return { error: error ? new GoTrueCallError(error) : null }
  }

  async function signUp(email: string, password: string, displayName: string) {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { display_name: displayName.trim() },
        // Same origin by construction (one Worker) — GoTrue must have this origin allow-listed.
        emailRedirectTo: `${window.location.origin}/`,
      },
    })
    return { error: error ? new GoTrueCallError(error) : null, needsConfirmation: !error && !data.session }
  }

  async function signOut() {
    // The logout event must land before the token dies.
    await authFetch('/api/user/logout-event', { method: 'POST' }).catch(() => {})
    queryClient.clear()
    // scope 'local': this device only — never kick the user off their other devices.
    await supabase.auth.signOut({ scope: 'local' })
  }

  async function requestPasswordReset(email: string) {
    // Always "if the account exists we sent a mail" (spec §6) — the result is intentionally ignored.
    await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` }).catch(() => {})
  }

  async function updatePassword(newPassword: string) {
    const { error } = await supabase.auth.updateUser({ password: newPassword })
    if (!error) authFetch('/api/user/password-changed-event', { method: 'POST' }).catch(() => {})
    return { error: error ? new GoTrueCallError(error) : null }
  }

  return (
    <AuthContext.Provider value={{ ...state, signIn, signUp, signOut, requestPasswordReset, updatePassword }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider')
  return ctx
}
```

- [ ] **Step 5: `ProtectedRoute`, `NotFoundPage`, `AuthShell`**

`app/src/components/ProtectedRoute.tsx`:
```tsx
import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'

export function LoadingScreen() {
  const { t } = useTranslation('common')
  return (
    <div className="min-h-[100dvh] bg-bg flex items-center justify-center">
      <div className="text-[13px] font-medium text-text-muted">{t('loading')}</div>
    </div>
  )
}

/** Signed-out → /login?redirect=<current path>. Only same-origin paths are ever written or read (safeRedirectPath). */
export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth()
  const location = useLocation()
  if (loading) return <LoadingScreen />
  if (!user) {
    const target = location.pathname + location.search
    const qs = target && target !== '/' ? `?redirect=${encodeURIComponent(target)}` : ''
    return <Navigate to={`/login${qs}`} replace />
  }
  return <>{children}</>
}
```

`app/src/components/NotFoundPage.tsx`:
```tsx
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Card } from './ui/Card'

/** ONE 404 page — unknown routes and orgs you are not a member of look identical (no existence oracle). */
export function NotFoundPage() {
  const { t } = useTranslation('common')
  return (
    <main className="min-h-[100dvh] bg-bg flex items-center justify-center px-4">
      <Card className="w-full max-w-[420px] text-center">
        <h1 className="font-display font-extrabold text-[18px] text-brown tracking-[-0.02em]">{t('notFound.title')}</h1>
        <p className="mt-2 text-sm font-medium text-text-body leading-[1.62]">{t('notFound.text')}</p>
        <Link to="/" className="mt-5 inline-block text-sm font-medium text-brown underline underline-offset-4">{t('notFound.back')}</Link>
      </Card>
    </main>
  )
}
```

`app/src/features/auth/AuthShell.tsx`:
```tsx
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Card } from '@/components/ui/Card'

/** Centered card on the beige desk with the wordmark. All four auth pages use it — never start.css. */
export function AuthShell({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  const { t } = useTranslation('common')
  return (
    <main className="min-h-[100dvh] bg-bg flex flex-col items-center justify-center px-4 py-10">
      <Link to="/" className="mb-7 font-display font-black text-[26px] tracking-[-0.03em] text-brown">
        {t('app.name')}
      </Link>
      <Card className="w-full max-w-[420px] animate-fade-up">
        <h1 className="font-display font-extrabold text-[22px] text-brown tracking-[-0.02em] mb-5">{title}</h1>
        {children}
      </Card>
      {footer ? <div className="mt-5 text-[13px] font-medium text-text-muted">{footer}</div> : null}
    </main>
  )
}
```

- [ ] **Step 6: The four auth pages**

`app/src/features/auth/LoginPage.tsx`:
```tsx
import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { loginErrorText } from '@/lib/auth-errors'
import { safeRedirectPath } from '@/lib/safe-redirect'
import { AuthShell } from './AuthShell'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'

export function LoginPage() {
  const { t } = useTranslation('auth')
  const { user, loading, signIn } = useAuth()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const redirect = safeRedirectPath(params.get('redirect'))

  if (!loading && user) return <Navigate to={redirect} replace />

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error } = await signIn(email.trim(), password)
    setBusy(false)
    if (error) return setError(loginErrorText(error))
    navigate(redirect, { replace: true })
  }

  return (
    <AuthShell
      title={t('login.title')}
      footer={<span>{t('login.noAccount')} <Link className="text-brown underline underline-offset-4" to="/signup">{t('login.signup')}</Link></span>}
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field label={t('fields.email')} htmlFor="email">
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label={t('fields.password')} htmlFor="password" error={error}>
          <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} invalid={!!error} />
        </Field>
        <div className="flex items-center justify-between pt-1">
          <Link to="/forgot-password" className="text-[13px] font-medium text-text-muted hover:text-brown">{t('login.forgot')}</Link>
          <Button type="submit" variant="accent" loading={busy}>{t('login.submit')}</Button>
        </div>
      </form>
    </AuthShell>
  )
}
```

`app/src/features/auth/SignupPage.tsx`:
```tsx
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { PASSWORD_MIN_LENGTH, signupErrorText } from '@/lib/auth-errors'
import { AuthShell } from './AuthShell'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'

export function SignupPage() {
  const { t } = useTranslation('auth')
  const { signUp } = useAuth()
  const navigate = useNavigate()
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (password.length < PASSWORD_MIN_LENGTH) return setError(t('errors.passwordTooShort', { min: PASSWORD_MIN_LENGTH }))
    if (password !== confirm) return setError(t('errors.passwordMismatch'))
    setBusy(true)
    const { error, needsConfirmation } = await signUp(email.trim(), password, displayName)
    setBusy(false)
    if (error) return setError(signupErrorText(error))
    if (needsConfirmation) setSent(true)
    else navigate('/', { replace: true })
  }

  const footer = <span>{t('signup.hasAccount')} <Link className="text-brown underline underline-offset-4" to="/login">{t('signup.login')}</Link></span>

  if (sent) {
    return (
      <AuthShell title={t('signup.title')} footer={footer}>
        <p className="text-sm font-medium text-text-body leading-[1.62]">{t('signup.checkMail')}</p>
      </AuthShell>
    )
  }

  return (
    <AuthShell title={t('signup.title')} footer={footer}>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field label={t('fields.displayName')} htmlFor="displayName">
          <Input id="displayName" autoComplete="name" required maxLength={80} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <Field label={t('fields.email')} htmlFor="email">
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label={t('fields.password')} htmlFor="password">
          <Input id="password" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN_LENGTH} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label={t('fields.newPasswordConfirm')} htmlFor="confirm" error={error}>
          <Input id="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} invalid={!!error} />
        </Field>
        <div className="flex justify-end pt-1">
          <Button type="submit" variant="accent" loading={busy}>{t('signup.submit')}</Button>
        </div>
      </form>
    </AuthShell>
  )
}
```

`app/src/features/auth/ForgotPasswordPage.tsx`:
```tsx
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { AuthShell } from './AuthShell'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'

export function ForgotPasswordPage() {
  const { t } = useTranslation('auth')
  const { requestPasswordReset } = useAuth()
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    await requestPasswordReset(email.trim())
    setBusy(false)
    setSent(true) // always — no account enumeration
  }

  const footer = <Link className="text-brown underline underline-offset-4" to="/login">{t('forgot.back')}</Link>
  return (
    <AuthShell title={t('forgot.title')} footer={footer}>
      {sent ? (
        <p className="text-sm font-medium text-text-body leading-[1.62]">{t('forgot.sent')}</p>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <p className="text-sm font-medium text-text-body leading-[1.62]">{t('forgot.text')}</p>
          <Field label={t('fields.email')} htmlFor="email">
            <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <div className="flex justify-end pt-1">
            <Button type="submit" variant="accent" loading={busy}>{t('forgot.submit')}</Button>
          </div>
        </form>
      )}
    </AuthShell>
  )
}
```

`app/src/features/auth/ResetPasswordPage.tsx` (the mail-link landing; supabase-js `detectSessionInUrl` turns the recovery hash into a session before this renders):
```tsx
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { PASSWORD_MIN_LENGTH, passwordErrorText } from '@/lib/auth-errors'
import { LoadingScreen } from '@/components/ProtectedRoute'
import { AuthShell } from './AuthShell'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'

export function ResetPasswordPage() {
  const { t } = useTranslation('auth')
  const { user, loading, updatePassword } = useAuth()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  if (loading) return <LoadingScreen />

  if (!user) {
    return (
      <AuthShell title={t('reset.title')} footer={<Link className="text-brown underline underline-offset-4" to="/forgot-password">{t('forgot.title')}</Link>}>
        <p className="text-sm font-medium text-text-body leading-[1.62]">{t('reset.invalid')}</p>
      </AuthShell>
    )
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (password.length < PASSWORD_MIN_LENGTH) return setError(t('errors.passwordTooShort', { min: PASSWORD_MIN_LENGTH }))
    if (password !== confirm) return setError(t('errors.passwordMismatch'))
    setBusy(true)
    const { error } = await updatePassword(password)
    setBusy(false)
    if (error) return setError(passwordErrorText(error))
    setDone(true)
  }

  if (done) {
    return (
      <AuthShell title={t('reset.title')}>
        <p className="text-sm font-medium text-text-body leading-[1.62]">{t('reset.done')}</p>
        <Link to="/" className="mt-5 inline-block"><Button variant="primary">{t('reset.toApp')}</Button></Link>
      </AuthShell>
    )
  }

  return (
    <AuthShell title={t('reset.title')}>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field label={t('fields.newPassword')} htmlFor="password">
          <Input id="password" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN_LENGTH} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label={t('fields.newPasswordConfirm')} htmlFor="confirm" error={error}>
          <Input id="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} invalid={!!error} />
        </Field>
        <div className="flex justify-end pt-1">
          <Button type="submit" variant="accent" loading={busy}>{t('reset.submit')}</Button>
        </div>
      </form>
    </AuthShell>
  )
}
```

- [ ] **Step 7: `OrgPickerPage`**

`app/src/features/orgs/OrgPickerPage.tsx`:
```tsx
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { roleLanding, useAuth } from '@/lib/auth'
import { useCreateOrganization, useOrganizations } from '@/hooks/useOrganizations'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'

/**
 * `/` for a signed-in user. Spec D9: an explicit choice ALWAYS — 0 orgs → the inline create form,
 * 1+ → the list with a role badge; never auto-jump. Landing per role (D8).
 */
export function OrgPickerPage() {
  const { t } = useTranslation(['org', 'common'])
  const { signOut } = useAuth()
  const orgs = useOrganizations()
  const [creating, setCreating] = useState(false)
  const list = orgs.data ?? []
  const showCreate = !orgs.isLoading && (list.length === 0 || creating)

  return (
    <main className="min-h-[100dvh] bg-bg px-4 py-10">
      <div className="mx-auto w-full max-w-[640px]">
        <div className="mb-8 flex items-center justify-between">
          <span className="font-display font-black text-[22px] tracking-[-0.03em] text-brown">{t('common:app.name')}</span>
          <nav className="flex items-center gap-4 text-sm font-medium text-text-body">
            <Link to="/konto" className="hover:text-brown transition-colors duration-150">{t('common:nav.account')}</Link>
            <button type="button" onClick={() => void signOut()} className="hover:text-brown transition-colors duration-150 cursor-pointer">{t('common:actions.logout')}</button>
          </nav>
        </div>

        <PageHeader
          title={t('org:picker.title')}
          actions={list.length > 0 && !creating ? <Button variant="outline" onClick={() => setCreating(true)}>{t('org:picker.newOrg')}</Button> : null}
        />

        {orgs.isLoading ? <p className="text-[13px] font-medium text-text-muted">{t('common:loading')}</p> : null}
        {orgs.isError ? <p className="text-[13px] font-medium text-accent-dark">{t('common:error.generic')}</p> : null}

        <div className="space-y-4">
          {list.map((o) => (
            <Card key={o.id} className="flex items-center justify-between gap-4 animate-fade-up">
              <div>
                <h2 className="font-display font-extrabold text-[18px] text-brown tracking-[-0.02em]">{o.name}</h2>
                <div className="mt-2"><Badge variant={o.role === 'athlete' ? 'ink' : 'accent'}>{t(`org:roles.${o.role}`)}</Badge></div>
              </div>
              <Link to={roleLanding(o.id, o.role)} className="font-body font-semibold rounded-pill text-sm px-6 py-2 bg-brown text-white hover:bg-brown/90 transition-all duration-200">
                {t('org:picker.open')}
              </Link>
            </Card>
          ))}
          {showCreate ? <CreateOrgCard onCancel={list.length > 0 ? () => setCreating(false) : undefined} /> : null}
        </div>
      </div>
    </main>
  )
}

function CreateOrgCard({ onCancel }: { onCancel?: () => void }) {
  const { t } = useTranslation(['org', 'common'])
  const navigate = useNavigate()
  const create = useCreateOrganization()
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      const { org, role } = await create.mutateAsync(name.trim())
      navigate(roleLanding(org.id, role))
    } catch {
      setError(t('org:errors.generic'))
    }
  }

  return (
    <Card className="animate-fade-up-100">
      <h2 className="font-display font-extrabold text-[18px] text-brown tracking-[-0.02em]">{t('org:picker.create.title')}</h2>
      {!onCancel ? <p className="mt-2 text-sm font-medium text-text-body leading-[1.62]">{t('org:picker.create.text')}</p> : null}
      <form onSubmit={onSubmit} className="mt-5 space-y-4" noValidate>
        <Field label={t('org:picker.create.name')} htmlFor="orgName" error={error}>
          <Input id="orgName" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} invalid={!!error} />
        </Field>
        <div className="flex justify-end gap-3">
          {onCancel ? <Button type="button" variant="outline" onClick={onCancel}>{t('common:actions.cancel')}</Button> : null}
          <Button type="submit" variant="accent" loading={create.isPending} disabled={name.trim().length === 0}>{t('org:picker.create.submit')}</Button>
        </div>
      </form>
    </Card>
  )
}
```

- [ ] **Step 8: Route table + provider stack**

`app/src/App.tsx`:
```tsx
import { Routes, Route } from 'react-router-dom'
import { useAuth } from './lib/auth'
import { StartPage } from './features/start/StartPage'
import { LoginPage } from './features/auth/LoginPage'
import { SignupPage } from './features/auth/SignupPage'
import { ForgotPasswordPage } from './features/auth/ForgotPasswordPage'
import { ResetPasswordPage } from './features/auth/ResetPasswordPage'
import { OrgPickerPage } from './features/orgs/OrgPickerPage'
import { LoadingScreen } from './components/ProtectedRoute'
import { NotFoundPage } from './components/NotFoundPage'

/** `/` — public start page signed out, the org picker signed in (explicit choice, D9). */
function HomeRoute() {
  const { user, loading } = useAuth()
  if (loading) return <LoadingScreen />
  return user ? <OrgPickerPage /> : <StartPage />
}

/**
 * Route table (app/FRONTEND.md). Public: /, /login, /signup, /forgot-password, /reset-password.
 * Task 9 adds ProtectedRoute → /konto and /o/:orgId/* (coach + train surfaces).
 */
export function App() {
  return (
    <Routes>
      <Route path="/" element={<HomeRoute />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}
```

`app/src/main.tsx` — wrap: `QueryClientProvider → AuthProvider → BrowserRouter → App`:
```tsx
import { AuthProvider } from './lib/auth'
// ...
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
```

- [ ] **Step 9: Run tests + typecheck, then look at it in the browser**

Run: `npm run typecheck:app && npm run test:app`
Expected: PASS (safe-redirect 2, ProtectedRoute 3, OrgPicker 3, StartPage, parity).

Then start the session's dev server and walk the flow:
```bash
cd /Users/erikwennberg/Desktop/jt-slice-1
lsof -ti :5195 | xargs kill -9 2>/dev/null
nohup npx vite --port 5195 > /tmp/jimmy-dev-5195.log 2>&1 &
sleep 4
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:5195/            # 200
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:5195/api/health  # 200
```
Manual: `/signup` → confirm mail in Mailpit (http://127.0.0.1:54624) → lands on `/` (picker with create form) → create "Finsk Sisu" (navigates to `/o/<id>/coach`, which is the NotFound page until Task 9 — expected). `/forgot-password` → mail → `/reset-password` sets a new password. `/login` with a wrong password shows "Fel e-post eller lösenord."

- [ ] **Step 10: Commit**

```bash
git add app/src
git commit -m "feat(app): AuthProvider, ProtectedRoute, login/signup/forgot/reset pages, org picker, route table"
```

---
## Task 9: Org context, the two shells, coach/train/account pages, full route table

**Files:**
- Create: `app/src/lib/org-context.tsx`, `app/src/lib/org-href.ts`, `app/src/lib/password-change.ts`, `app/src/components/RoleGate.tsx`, `app/src/features/coach/CoachLayout.tsx`, `app/src/features/coach/home/CoachHomePage.tsx`, `app/src/features/coach/members/MembersPage.tsx`, `app/src/features/coach/settings/OrgSettingsPage.tsx`, `app/src/features/train/TrainLayout.tsx`, `app/src/features/train/today/TrainHomePage.tsx`, `app/src/features/account/AccountPage.tsx`
- Modify: `app/src/App.tsx`

**Interfaces:**
- Consumes: Task 7 hooks/ui, Task 8 `useAuth`/`roleLanding`/`ProtectedRoute`/`NotFoundPage`/`LoadingScreen`.
- Produces:
  ```ts
  // lib/org-context.tsx
  export function OrgProvider({ children })                 // reads :orgId; loads org + my-role; error/non-member → <NotFoundPage/>; loading → <LoadingScreen/>
  export function useActiveOrg(): { orgId: string; org: Org; role: MemberRole }
  // lib/org-href.ts
  export function useOrgHref(): (path: string) => string    // href('/coach/members') → '/o/<orgId>/coach/members'
  // lib/password-change.ts
  export type PasswordChangeResult = { status: 'ok' } | { status: 'code_sent' } | { status: 'code_required'; message: string } | { status: 'bad_code' } | { status: 'error'; message: string }
  export function changePassword(newPassword: string, code?: string): Promise<PasswordChangeResult>
  export function requestReauthCode(): Promise<{ error: string | null }>
  // components/RoleGate.tsx
  export function RoleGate({ roles: MemberRole[], children })  // wrong role → <Navigate to={roleLanding(orgId, role)} replace/>
  ```
  Final route table: `/`, `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/konto`, `/o/:orgId` (→ role landing), `/o/:orgId/coach` (+ `/members`, `/settings`), `/o/:orgId/train`, `*` NotFound.

- [ ] **Step 1: `org-context.tsx`, `org-href.ts`, `RoleGate.tsx`**

`app/src/lib/org-context.tsx`:
```tsx
import { createContext, useContext, type ReactNode } from 'react'
import { useParams } from 'react-router-dom'
import { useMyRole, useOrganization, type MemberRole, type Org } from '@/hooks/useOrganizations'
import { LoadingScreen } from '@/components/ProtectedRoute'
import { NotFoundPage } from '@/components/NotFoundPage'

/**
 * The URL owns the active organization (CLAUDE.md "URL-Scoped Organization Routing"): orgId is
 * read from `/o/:orgId/*`, never from storage. Membership + role come from the API; a 403/404
 * (not a member / no such org) renders the SAME NotFoundPage — reload never switches tenant.
 */
interface ActiveOrg {
  orgId: string
  org: Org
  role: MemberRole
}

const OrgContext = createContext<ActiveOrg | null>(null)

export function OrgProvider({ children }: { children: ReactNode }) {
  const { orgId } = useParams<{ orgId: string }>()
  const org = useOrganization(orgId)
  const role = useMyRole(orgId)

  if (!orgId) return <NotFoundPage />
  if (org.isLoading || role.isLoading) return <LoadingScreen />
  if (org.isError || role.isError || !org.data || !role.data) return <NotFoundPage />

  return <OrgContext.Provider value={{ orgId, org: org.data, role: role.data.role }}>{children}</OrgContext.Provider>
}

export function useActiveOrg(): ActiveOrg {
  const ctx = useContext(OrgContext)
  if (!ctx) throw new Error('useActiveOrg must be used under /o/:orgId (OrgProvider)')
  return ctx
}
```

`app/src/lib/org-href.ts`:
```ts
import { useCallback } from 'react'
import { useActiveOrg } from './org-context'

/** Every org-scoped link/navigate goes through this — never a hand-built `/o/${id}` string in a page. */
export function useOrgHref(): (path: string) => string {
  const { orgId } = useActiveOrg()
  return useCallback((path: string) => `/o/${orgId}${path.startsWith('/') ? path : `/${path}`}`, [orgId])
}
```

`app/src/components/RoleGate.tsx`:
```tsx
import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { roleLanding } from '@/lib/auth'
import { useActiveOrg } from '@/lib/org-context'
import type { MemberRole } from '@/hooks/useOrganizations'

/** UX only — the server enforces roles. An athlete on /coach is sent to /train, never shown a dead end. */
export function RoleGate({ roles, children }: { roles: MemberRole[]; children: ReactNode }) {
  const { orgId, role } = useActiveOrg()
  if (!roles.includes(role)) return <Navigate to={roleLanding(orgId, role)} replace />
  return <>{children}</>
}
```

- [ ] **Step 2: `CoachLayout` and `TrainLayout`**

`app/src/features/coach/CoachLayout.tsx`:
```tsx
import { NavLink, Outlet, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/lib/auth'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'

/**
 * Coach dashboard shell (DESIGN.md "The two surfaces"): dark-ink sidebar (a component, not a
 * theme), content on the beige desk. Nav entries are added per slice — no grey placeholders.
 */
const navClass = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-[10px] rounded-[10px] px-[10px] py-2 text-sm font-medium transition-colors duration-150 ${
    isActive ? 'bg-bg/10 text-bg' : 'text-bg/70 hover:text-bg'
  }`

export function CoachLayout() {
  const { t } = useTranslation('common')
  const { org } = useActiveOrg()
  const href = useOrgHref()
  const { signOut } = useAuth()

  return (
    <div className="min-h-[100dvh] bg-bg md:flex">
      <aside className="bg-brown text-bg px-4 py-[22px] md:w-[240px] md:shrink-0 md:min-h-[100dvh] md:sticky md:top-0 md:h-[100dvh] flex flex-col">
        <div className="mx-2 mb-[22px] font-display font-black text-[19px] tracking-[-0.03em]">{t('app.name')}</div>
        <nav className="flex md:flex-col gap-1 overflow-x-auto">
          <NavLink to={href('/coach')} end className={navClass}>{t('nav.home')}</NavLink>
          <NavLink to={href('/coach/members')} className={navClass}>{t('nav.members')}</NavLink>
          <NavLink to={href('/coach/settings')} className={navClass}>{t('nav.settings')}</NavLink>
        </nav>
        <nav className="mt-4 md:mt-auto flex md:flex-col gap-1 border-t border-bg/10 pt-4">
          <Link to="/konto" className="flex items-center rounded-[10px] px-[10px] py-2 text-sm font-medium text-bg/70 hover:text-bg transition-colors duration-150">{t('nav.account')}</Link>
          <Link to={href('/train')} className="flex items-center rounded-[10px] px-[10px] py-2 text-sm font-medium text-bg/70 hover:text-bg transition-colors duration-150">{t('nav.train')}</Link>
          <button type="button" onClick={() => void signOut()} className="flex items-center rounded-[10px] px-[10px] py-2 text-left text-sm font-medium text-bg/70 hover:text-bg transition-colors duration-150 cursor-pointer">{t('actions.logout')}</button>
        </nav>
        <div className="mt-4 border-t border-bg/10 px-[10px] pt-[10px] text-[12px] text-bg/50">{org.name}</div>
      </aside>
      <main className="flex-1 px-5 py-8 md:px-10 md:py-10">
        <div className="mx-auto w-full max-w-[1100px]">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
```

`app/src/features/train/TrainLayout.tsx`:
```tsx
import { Link, NavLink, Outlet } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'

/** Athlete shell: mobile-first, max-w-[520px], bottom bar with one tab for now ("Idag"). Targets ≥44px, text ≥14px. */
export function TrainLayout() {
  const { t } = useTranslation('common')
  const { org } = useActiveOrg()
  const href = useOrgHref()
  return (
    <div className="min-h-[100dvh] bg-bg">
      <header className="mx-auto flex w-full max-w-[520px] items-center justify-between px-4 pt-5">
        <span className="text-[13px] font-medium text-text-muted">{org.name}</span>
        <Link to="/konto" className="min-h-[44px] inline-flex items-center text-sm font-medium text-text-body hover:text-brown">{t('nav.account')}</Link>
      </header>
      <main className="mx-auto w-full max-w-[520px] px-4 pb-24 pt-2">
        <Outlet />
      </main>
      <nav className="fixed inset-x-0 bottom-0 border-t-[1.5px] border-border bg-white">
        <div className="mx-auto flex w-full max-w-[520px]">
          <NavLink
            to={href('/train')}
            end
            className={({ isActive }) => `flex min-h-[56px] flex-1 items-center justify-center text-sm font-semibold [touch-action:manipulation] ${isActive ? 'text-brown' : 'text-text-muted'}`}
          >
            {t('nav.today')}
          </NavLink>
        </div>
      </nav>
    </div>
  )
}
```

- [ ] **Step 3: Coach pages**

`app/src/features/coach/home/CoachHomePage.tsx`:
```tsx
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useProfile } from '@/hooks/useProfile'
import { Card } from '@/components/ui/Card'
import { PageHeader } from '@/components/ui/PageHeader'

/** Empty coach shell — greeting + what arrives next. Slices 3–6 replace the card with the overview. */
export function CoachHomePage() {
  const { t } = useTranslation('org')
  const { org } = useActiveOrg()
  const profile = useProfile()
  return (
    <>
      <PageHeader eyebrow={org.name} title={t('coachHome.greeting', { name: profile.data?.display_name ?? '' })} />
      <Card className="max-w-[560px] animate-fade-up-100">
        <p className="text-sm font-medium text-text-body leading-[1.62]">{t('coachHome.comingNext')}</p>
      </Card>
    </>
  )
}
```

`app/src/features/coach/members/MembersPage.tsx`:
```tsx
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { ApiError } from '@/lib/api-client'
import { useAuth } from '@/lib/auth'
import { useActiveOrg } from '@/lib/org-context'
import { useChangeMemberRole, useMembers, useRemoveMember, type Member } from '@/hooks/useMembers'
import type { MemberRole } from '@/hooks/useOrganizations'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'

const ROLES: MemberRole[] = ['owner', 'coach', 'athlete']

/** Members list (owner/coach). Owner: change roles + remove; anyone: leave. Invite button lands in slice 2. */
export function MembersPage() {
  const { t } = useTranslation(['org', 'common'])
  const { orgId, role: myRole } = useActiveOrg()
  const { user } = useAuth()
  const members = useMembers(orgId, myRole === 'owner' || myRole === 'coach')
  const list = members.data ?? []

  return (
    <>
      <PageHeader title={t('org:members.title')} />
      {members.isLoading ? <p className="text-[13px] font-medium text-text-muted">{t('common:loading')}</p> : null}
      {members.isError ? <p className="text-[13px] font-medium text-accent-dark">{t('common:error.generic')}</p> : null}
      {!members.isLoading && list.length === 0 ? <EmptyState text={t('org:members.empty')} /> : null}
      {list.length > 0 ? (
        <ul className="bg-white border-y border-[rgba(26,15,9,.13)]">
          {list.map((m) => (
            <MemberRow key={m.user_id} member={m} isSelf={m.user_id === user?.id} canManage={myRole === 'owner'} orgId={orgId} />
          ))}
        </ul>
      ) : null}
    </>
  )
}

function MemberRow({ member, isSelf, canManage, orgId }: { member: Member; isSelf: boolean; canManage: boolean; orgId: string }) {
  const { t } = useTranslation(['org', 'common'])
  const navigate = useNavigate()
  const changeRole = useChangeMemberRole(orgId)
  const remove = useRemoveMember(orgId)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function errorText(err: unknown) {
    return err instanceof ApiError && err.code === 'last_owner' ? t('org:errors.lastOwner') : t('org:errors.generic')
  }

  async function onRole(role: MemberRole) {
    setError(null)
    try { await changeRole.mutateAsync({ userId: member.user_id, role }) } catch (err) { setError(errorText(err)) }
  }

  async function onRemove() {
    setError(null)
    try {
      await remove.mutateAsync(member.user_id)
      if (isSelf) navigate('/', { replace: true })
    } catch (err) {
      setError(errorText(err))
      setConfirming(false)
    }
  }

  return (
    <li className="flex flex-col gap-3 border-b border-[rgba(26,15,9,.13)] px-4 py-3 md:flex-row md:items-center md:justify-between">
      <div className="min-w-0">
        <div className="text-sm font-semibold text-brown">
          {member.display_name}{isSelf ? <span className="ml-2 text-[13px] font-medium text-text-muted">({t('org:members.you')})</span> : null}
        </div>
        <div className="text-[13px] font-medium text-text-muted">{member.email}</div>
        {error ? <p role="alert" className="mt-1 text-[13px] font-medium text-accent-dark">{error}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canManage ? (
          <div role="group" aria-label={t('org:members.roleLabel')} className="flex rounded-pill border-[1.5px] border-border bg-bg-alt/40 p-[2px]">
            {ROLES.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => void onRole(r)}
                disabled={changeRole.isPending}
                aria-pressed={member.role === r}
                className={`rounded-pill px-3 py-1 text-[13px] font-semibold transition-colors duration-150 cursor-pointer ${member.role === r ? 'bg-brown text-white' : 'text-text-body hover:text-brown'}`}
              >
                {t(`org:roles.${r}`)}
              </button>
            ))}
          </div>
        ) : (
          <Badge variant={member.role === 'athlete' ? 'ink' : 'accent'}>{t(`org:roles.${member.role}`)}</Badge>
        )}
        {(canManage || isSelf) ? (
          confirming ? (
            <>
              <span className="text-[13px] font-medium text-text-body">{t('org:members.confirmRemove', { name: member.display_name })}</span>
              <Button variant="accent" onClick={() => void onRemove()} loading={remove.isPending}>{isSelf ? t('org:members.leave') : t('org:members.remove')}</Button>
              <Button variant="outline" onClick={() => setConfirming(false)}>{t('common:actions.cancel')}</Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => setConfirming(true)}>{isSelf ? t('org:members.leave') : t('org:members.remove')}</Button>
          )
        ) : null}
      </div>
    </li>
  )
}
```

`app/src/features/coach/settings/OrgSettingsPage.tsx`:
```tsx
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useUpdateOrganization } from '@/hooks/useOrganizations'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'

/** Org settings: name (owner edits; coach sees it read-only). The server gates the PATCH (owner). */
export function OrgSettingsPage() {
  const { t } = useTranslation(['org', 'common'])
  const { orgId, org, role } = useActiveOrg()
  const update = useUpdateOrganization(orgId)
  const [name, setName] = useState(org.name)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const canEdit = role === 'owner'

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setSaved(false)
    setError(null)
    try {
      await update.mutateAsync(name.trim())
      setSaved(true)
    } catch {
      setError(t('org:errors.generic'))
    }
  }

  return (
    <>
      <PageHeader title={t('org:settings.title')} />
      <Card className="max-w-[560px]">
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <Field label={t('org:settings.name')} htmlFor="orgName" error={error} hint={saved ? t('org:settings.saved') : undefined}>
            <Input id="orgName" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} disabled={!canEdit} invalid={!!error} />
          </Field>
          {canEdit ? (
            <div className="flex justify-end">
              <Button type="submit" variant="primary" loading={update.isPending} disabled={name.trim().length === 0 || name.trim() === org.name}>{t('common:actions.save')}</Button>
            </div>
          ) : null}
        </form>
      </Card>
    </>
  )
}
```

- [ ] **Step 4: Train home**

`app/src/features/train/today/TrainHomePage.tsx`:
```tsx
import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/ui/EmptyState'

/** The athlete's home. Until slice 6/7 assigns programs it is one calm sentence. */
export function TrainHomePage() {
  const { t } = useTranslation('org')
  return (
    <>
      <h1 className="font-display font-black text-[30px] tracking-[-0.04em] leading-[1.05] text-brown mt-3 mb-5">{t('train.title')}</h1>
      <EmptyState text={t('train.empty')} />
    </>
  )
}
```

- [ ] **Step 5: `password-change.ts` (port) and `AccountPage`**

`app/src/lib/password-change.ts`:
```ts
import i18next from 'i18next'
import { supabase } from './supabase'
import { authFetch } from './api-client'

/**
 * Password change from a logged-in session — keyholder's reauth-aware flow. Optimistic: try the
 * change; when GoTrue answers `reauthentication_needed` (secure_password_change + session older
 * than 24h) it emails a code (`reauthenticate()`), the UI shows the code field, and the retry
 * carries `nonce`. The code LENGTH is GoTrue config — never hardcoded here or in the UI.
 * (Local config has secure_password_change=false, so locally the change goes straight through.)
 */
export type PasswordChangeResult =
  | { status: 'ok' }
  | { status: 'code_sent' }
  | { status: 'code_required'; message: string }
  | { status: 'bad_code' }
  | { status: 'error'; message: string }

function localize(error: unknown): string {
  switch ((error as { code?: string } | null)?.code) {
    case 'same_password': return i18next.t('account:password.errors.samePassword')
    case 'weak_password': return i18next.t('account:password.errors.weakPassword')
    case 'over_email_send_rate_limit': return i18next.t('account:password.errors.tooManyEmails')
    case 'over_request_rate_limit': return i18next.t('auth:errors.tooManyAttempts')
    case 'session_expired':
    case 'session_not_found': return i18next.t('account:password.errors.sessionExpired')
    default: return i18next.t('account:password.errors.generic')
  }
}

export async function changePassword(newPassword: string, code?: string): Promise<PasswordChangeResult> {
  const nonce = code?.trim()
  const { error } = await supabase.auth.updateUser(nonce ? { password: newPassword, nonce } : { password: newPassword })
  if (!error) {
    authFetch('/api/user/password-changed-event', { method: 'POST' }).catch(() => {})
    return { status: 'ok' }
  }
  const errorCode = (error as { code?: string }).code
  if (errorCode === 'reauthentication_needed') {
    const { error: sendError } = await supabase.auth.reauthenticate()
    if (sendError) return { status: 'code_required', message: localize(sendError) }
    return { status: 'code_sent' }
  }
  if (errorCode === 'reauthentication_not_valid') return { status: 'bad_code' }
  return { status: 'error', message: localize(error) }
}

export async function requestReauthCode(): Promise<{ error: string | null }> {
  const { error } = await supabase.auth.reauthenticate()
  return { error: error ? localize(error) : null }
}
```

`app/src/features/account/AccountPage.tsx`:
```tsx
import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import i18next from 'i18next'
import { useAuth } from '@/lib/auth'
import { PASSWORD_MIN_LENGTH } from '@/lib/auth-errors'
import { changePassword, requestReauthCode } from '@/lib/password-change'
import { downloadGdprExport, useProfile, useUpdateProfile, useUserEvents } from '@/hooks/useProfile'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'

/** `/konto` — USER-scoped (the documented exception to /o/:orgId): profile, language, password, GDPR export, activity. */
export function AccountPage() {
  const { t } = useTranslation(['account', 'common'])
  const { signOut } = useAuth()
  return (
    <main className="min-h-[100dvh] bg-bg px-4 py-8 md:py-10">
      <div className="mx-auto w-full max-w-[640px]">
        <div className="mb-6 flex items-center justify-between text-sm font-medium text-text-body">
          <Link to="/" className="hover:text-brown transition-colors duration-150">← {t('common:actions.back')}</Link>
          <button type="button" onClick={() => void signOut()} className="hover:text-brown transition-colors duration-150 cursor-pointer">{t('common:actions.logout')}</button>
        </div>
        <PageHeader title={t('account:title')} />
        <div className="space-y-5">
          <ProfileCard />
          <PasswordCard />
          <GdprCard />
          <ActivityCard />
        </div>
      </div>
    </main>
  )
}

function ProfileCard() {
  const { t } = useTranslation(['account', 'common'])
  const profile = useProfile()
  const update = useUpdateProfile()
  const [name, setName] = useState('')
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { if (profile.data) setName(profile.data.display_name) }, [profile.data])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setSaved(false); setError(null)
    try { await update.mutateAsync({ display_name: name.trim() }); setSaved(true) } catch { setError(t('common:error.generic')) }
  }
  async function onLocale(locale: 'sv' | 'en') {
    await i18next.changeLanguage(locale)
    try { await update.mutateAsync({ locale }) } catch { setError(t('common:error.generic')) }
  }

  const locale = profile.data?.locale ?? 'sv'
  return (
    <Card>
      <h2 className="font-display font-extrabold text-[18px] text-brown tracking-[-0.02em] mb-4">{t('account:profile.title')}</h2>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field label={t('account:profile.email')} htmlFor="email">
          <Input id="email" value={profile.data?.email ?? ''} disabled readOnly />
        </Field>
        <Field label={t('account:profile.displayName')} htmlFor="displayName" error={error} hint={saved ? t('account:profile.saved') : undefined}>
          <Input id="displayName" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div>
          <span className="mb-[6px] block text-[11px] font-bold uppercase tracking-[0.08em] text-text-muted/70">{t('account:profile.language')}</span>
          <div role="group" aria-label={t('account:profile.language')} className="inline-flex rounded-pill border-[1.5px] border-border bg-bg-alt/40 p-[2px]">
            {(['sv', 'en'] as const).map((l) => (
              <button key={l} type="button" aria-pressed={locale === l} onClick={() => void onLocale(l)} className={`rounded-pill px-4 py-1 text-[13px] font-semibold transition-colors duration-150 cursor-pointer ${locale === l ? 'bg-brown text-white' : 'text-text-body hover:text-brown'}`}>
                {t(`account:profile.languages.${l}`)}
              </button>
            ))}
          </div>
        </div>
        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={update.isPending} disabled={name.trim().length === 0}>{t('common:actions.save')}</Button>
        </div>
      </form>
    </Card>
  )
}

function PasswordCard() {
  const { t } = useTranslation(['account', 'auth'])
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [code, setCode] = useState('')
  const [needCode, setNeedCode] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'info' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setMessage(null)
    if (password.length < PASSWORD_MIN_LENGTH) return setMessage({ kind: 'error', text: t('auth:errors.passwordTooShort', { min: PASSWORD_MIN_LENGTH }) })
    if (password !== confirm) return setMessage({ kind: 'error', text: t('auth:errors.passwordMismatch') })
    setBusy(true)
    const r = await changePassword(password, needCode ? code : undefined)
    setBusy(false)
    switch (r.status) {
      case 'ok': setNeedCode(false); setPassword(''); setConfirm(''); setCode(''); setMessage({ kind: 'ok', text: t('account:password.done') }); break
      case 'code_sent': setNeedCode(true); setMessage({ kind: 'info', text: t('account:password.codeSent') }); break
      case 'code_required': setNeedCode(true); setMessage({ kind: 'error', text: r.message }); break
      case 'bad_code': setMessage({ kind: 'error', text: t('account:password.errors.badCode') }); break
      case 'error': setMessage({ kind: 'error', text: r.message }); break
    }
  }

  async function onResend() {
    const { error } = await requestReauthCode()
    setMessage(error ? { kind: 'error', text: error } : { kind: 'info', text: t('account:password.codeSent') })
  }

  return (
    <Card>
      <h2 className="font-display font-extrabold text-[18px] text-brown tracking-[-0.02em] mb-4">{t('account:password.title')}</h2>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field label={t('auth:fields.newPassword')} htmlFor="newPassword">
          <Input id="newPassword" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN_LENGTH} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label={t('auth:fields.newPasswordConfirm')} htmlFor="newPasswordConfirm">
          <Input id="newPasswordConfirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        {needCode ? (
          <Field label={t('account:password.code')} htmlFor="reauthCode">
            <Input id="reauthCode" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
        ) : null}
        {message ? (
          <p role={message.kind === 'error' ? 'alert' : 'status'} className={`text-[13px] font-medium ${message.kind === 'error' ? 'text-accent-dark' : message.kind === 'ok' ? 'text-pass' : 'text-text-body'}`}>{message.text}</p>
        ) : null}
        <div className="flex justify-end gap-3">
          {needCode ? <Button type="button" variant="outline" onClick={() => void onResend()}>{t('account:password.resend')}</Button> : null}
          <Button type="submit" variant="primary" loading={busy}>{t('account:password.submit')}</Button>
        </div>
      </form>
    </Card>
  )
}

function GdprCard() {
  const { t } = useTranslation(['account', 'common'])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function onDownload() {
    setBusy(true); setError(null)
    try { await downloadGdprExport() } catch { setError(t('common:error.generic')) } finally { setBusy(false) }
  }
  return (
    <Card>
      <h2 className="font-display font-extrabold text-[18px] text-brown tracking-[-0.02em] mb-2">{t('account:gdpr.title')}</h2>
      <p className="text-sm font-medium text-text-body leading-[1.62]">{t('account:gdpr.text')}</p>
      {error ? <p role="alert" className="mt-2 text-[13px] font-medium text-accent-dark">{error}</p> : null}
      <div className="mt-4"><Button variant="outline" onClick={() => void onDownload()} loading={busy}>{t('account:gdpr.download')}</Button></div>
    </Card>
  )
}

function ActivityCard() {
  const { t, i18n } = useTranslation(['account', 'common'])
  const events = useUserEvents()
  const list = events.data ?? []
  const fmt = new Intl.DateTimeFormat(i18n.language === 'en' ? 'en-GB' : 'sv-SE', { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <Card>
      <h2 className="font-display font-extrabold text-[18px] text-brown tracking-[-0.02em] mb-4">{t('account:activity.title')}</h2>
      {list.length === 0 ? <p className="text-sm font-medium text-text-body">{t('account:activity.empty')}</p> : (
        <ul className="divide-y divide-[rgba(26,15,9,.13)]">
          {list.map((e) => (
            <li key={e.id} className="flex items-center justify-between py-2 text-sm">
              <span className="font-medium text-brown">{t(`account:activity.types.${e.event_type}`, { defaultValue: e.event_type })}</span>
              <span className="text-[13px] font-medium text-text-muted tabular-nums">{fmt.format(new Date(e.occurred_at))}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
```

- [ ] **Step 6: Complete the route table in `App.tsx`**

Add these imports and routes (keep the Task 8 ones):
```tsx
import { Navigate } from 'react-router-dom'
import { ProtectedRoute } from './components/ProtectedRoute'
import { RoleGate } from './components/RoleGate'
import { OrgProvider, useActiveOrg } from './lib/org-context'
import { roleLanding } from './lib/auth'
import { AccountPage } from './features/account/AccountPage'
import { CoachLayout } from './features/coach/CoachLayout'
import { CoachHomePage } from './features/coach/home/CoachHomePage'
import { MembersPage } from './features/coach/members/MembersPage'
import { OrgSettingsPage } from './features/coach/settings/OrgSettingsPage'
import { TrainLayout } from './features/train/TrainLayout'
import { TrainHomePage } from './features/train/today/TrainHomePage'

/** `/o/:orgId` with no surface → the caller's role landing (D8). */
function OrgIndexRedirect() {
  const { orgId, role } = useActiveOrg()
  return <Navigate to={roleLanding(orgId, role)} replace />
}

function OrgRoutes() {
  return (
    <Routes>
      <Route index element={<OrgIndexRedirect />} />
      <Route path="coach" element={<RoleGate roles={['owner', 'coach']}><CoachLayout /></RoleGate>}>
        <Route index element={<CoachHomePage />} />
        <Route path="members" element={<MembersPage />} />
        <Route path="settings" element={<OrgSettingsPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      <Route path="train" element={<TrainLayout />}>
        <Route index element={<TrainHomePage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}
// inside <Routes> of App(), before the "*" route:
      <Route path="/konto" element={<ProtectedRoute><AccountPage /></ProtectedRoute>} />
      <Route path="/o/:orgId/*" element={<ProtectedRoute><OrgProvider><OrgRoutes /></OrgProvider></ProtectedRoute>} />
```
Update the App.tsx doc comment to the final table (drop "Task 9 adds …").

- [ ] **Step 7: Verify — typecheck, tests, build, and the whole flow in the browser on 5195**

```bash
cd /Users/erikwennberg/Desktop/jt-slice-1
npm run typecheck && npm run test:app && npx vitest run && npx vite build
lsof -ti :5195 | xargs kill -9 2>/dev/null
nohup npx vite --port 5195 > /tmp/jimmy-dev-5195.log 2>&1 &
sleep 4
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:5195/ && curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:5195/api/health
```
Expected: everything green; build emits `dist/client` + `dist/finsksisu_app`; both curls 200.

Walk spec §1 by hand (and take screenshots for Erik — memory: show visual changes locally first):
1. `/signup` (Jimmy) → Mailpit link → `/` picker create form → "Finsk Sisu" → `/o/<id>/coach` shell with sidebar Home · Members · Settings · Account · Train · Log out.
2. `/konto`: rename, switch language (UI flips to English), change password (goes straight through locally), download export (a `.json` file), activity list shows the rows.
3. `/forgot-password` → mail → `/reset-password` → new password → login works.
4. Reload `/o/<id>/coach/members` → stays on that org. Open `/o/00000000-0000-0000-0000-000000000000/coach` → NotFound page.
5. Second account (athlete) — add the membership by hand (slice 2 brings invitations):
   `docker exec supabase_db_jimmy-training psql -U postgres -d postgres -c "insert into organization_memberships (org_id, user_id, role) values ('<orgId>', (select id from auth.users where email='<athlete-mail>'), 'athlete')"`
   → login as athlete → picker shows the org with badge "Atlet" → Öppna → `/o/<id>/train` with "Jimmy har inte tilldelat ett program än." Visiting `/o/<id>/coach` bounces to `/train`.
6. As owner: Members shows both; change the athlete to coach and back; the last-owner guard blocks demoting yourself ("Organisationen måste ha minst en ägare.").

- [ ] **Step 8: Commit**

```bash
git add app/src
git commit -m "feat(app): org context + role landing, coach and train shells, members/settings/account pages"
```

---
## Task 10: Docs, security hub, gate report, PR (merge only after Erik's local OK)

**Files:**
- Modify: `ARCHITECTURE_PRD.md`, `docs/ROADMAP.md`, `app/FRONTEND.md`, `app/DESIGN_SYSTEM.md`, `docs/DIRECTORY_STRUCTURE.md`, `supabase/MIGRATIONS.md`, `PENDING-SECURITY-REVIEW.md`, `SETUP.md`

**Interfaces:**
- Consumes: everything above (verify each claim against the tree before writing it — never from memory).

- [ ] **Step 1: `ARCHITECTURE_PRD.md`**

  - §2 `middleware/` row → status `✅ slice 1: auth.ts (JWT via GoTrue, local-only service bypass), org-access.ts (requireMembership/requireRole/requireSelfOrCoach/checkMembership/assertBelongsToOrg/OBJECT_REGISTRY{organization,membership}/pickAllowed/isSelfCredentialChange), platform-admin.ts (fail-closed stub)`.
  - `organization/` row → `✅ slice 1` and responsibility text: `create.ts (slug + RPC create_organization_with_owner + org_created), update.ts (WRITABLE_FIELDS=['name'] — G5 reference), members.ts (list owner/coach · role change owner · remove/leave · last-owner guard in TS · revoke_user_sessions on removal), routes.ts`.
  - `user/` row → `✅ slice 1` with `events.ts (logUserEvent) + routes.ts (profile GET/PATCH, login/logout/password-changed events, events, gdpr-export)`; append `— delete account ⬜ (later slice)`.
  - §3: `organizations` Protection cell `audit trigger` → `events from TS (org_created/org_updated in create.ts/update.ts)`, status ✅; `organization_memberships` ✅; `user_profiles` ✅ (`trigger → user_events (profile_updated diff)`); `user_events` ✅ (`append-only (BEFORE UPDATE/DELETE trigger)`). Add a line under the table: `RPCs: insert_user_event, revoke_user_sessions, create_organization_with_owner (service_role only), is_org_member (authenticated). View: active_organizations.`
  - §4.1: `/login, /signup, /forgot-password` row → add `/reset-password`, status ✅ (`features/auth/*`, `AuthShell`); `/konto` ✅ (`useProfile/useUpdateProfile/useUserEvents/downloadGdprExport → /api/user/*; password via lib/password-change.ts`) and a new row `| /konto — delete account | ⬜ later slice | — | ⬜ |`; `/` signed-in → ✅ (`OrgPickerPage`, `useOrganizations` → `GET /api/organizations`, no auto-jump).
  - §4.2: `/coach` → `🟨 slice 1 shell (CoachHomePage greeting + "coming next")`; `/coach/members` → ✅ (`useMembers/useChangeMemberRole/useRemoveMember` — invitations ⬜ slice 2); `/coach/settings` → ✅ (`useUpdateOrganization`).
  - §4.3: `/train` → `🟨 slice 1 empty state (TrainHomePage)`.
  - §5: query keys line → `qk.orgs() / qk.org(orgId) / qk.myRole(orgId) / qk.members(orgId) / qk.profile() / qk.events()`.

- [ ] **Step 2: `docs/ROADMAP.md`** — slice 1 row status → `✅ 2026-08-18 (PR #NN — fill in after `gh pr create`)`; in the "What done means" cell change `forgot-password (email OTP)` to `forgot-password (reset link)` (the built flow is the mail link, not an OTP field).

- [ ] **Step 3: `app/FRONTEND.md`** — replace the "Lib files" table with the real files: `lib/auth.tsx` (`AuthProvider`, `useAuth`, `roleLanding`), `lib/auth-errors.ts`, `lib/safe-redirect.ts`, `lib/password-change.ts`, `lib/org-context.tsx` (`OrgProvider`, `useActiveOrg` — via `GET /api/organizations/:orgId` + `/my-role`, not `/me`), `lib/org-href.ts`, `lib/query-keys.ts` (`qk`), `lib/api-client.ts` (`authFetch`, `apiJson`, `ApiError`), `locales/index.ts` (not `lib/i18n.ts`); "Hooks" table: mark `useOrganizations/useCreateOrganization/useOrganization/useMyRole/useUpdateOrganization`, `useMembers/useChangeMemberRole/useRemoveMember`, `useProfile/useUpdateProfile/useUserEvents` as built; provider stack: `QueryClientProvider → AuthProvider → BrowserRouter → App`; add `/reset-password` to the public list; note `components/ui/*` first set + `ProtectedRoute`, `RoleGate`, `NotFoundPage`.

- [ ] **Step 4: `app/DESIGN_SYSTEM.md`** — "Reference implementations": coach → `features/coach/members/MembersPage.tsx` (sheet-style list + inline role control), athlete → `features/train/today/TrainHomePage.tsx`, auth/user-scoped → `features/auth/AuthShell.tsx` + `features/account/AccountPage.tsx`; add the rule "segmented pill group instead of native `<select>` for ≤4 options — reference `MembersPage` role control".

- [ ] **Step 5: `docs/DIRECTORY_STRUCTURE.md`** — add the new files under `server/`, `app/src/`, `tests/`, `supabase/migrations/` (mirror the File structure section of this plan). **`supabase/MIGRATIONS.md`** — replace the "Planned baseline (slice 1)" list with the two real files and one line each; note "still dev mode — nothing pushed to prod yet". **`SETUP.md`** — in the local-auth section note that `additional_redirect_urls` includes 5195–5197 for parallel sessions.

- [ ] **Step 6: `PENDING-SECURITY-REVIEW.md`** — add to **Waiting for review**:
  `| work/slice-1-auth-org (PR #NN) | 2026-08-18 | supabase/migrations/20260818000001_auth_core.sql, 20260818000002_organizations.sql, server/middleware/{auth,org-access,platform-admin}.ts, server/user/*, server/organization/*, app/src/lib/{auth,org-context}.tsx | 🔴 auth, tenant, migration, RLS, trigger | Waiting (merged after Erik's local OK; not deployed) | – |`
  and, under it, the gate report (also pasted into the PR body):

  ```
  Gate report — slice 1
  G1 ✅ authMiddleware verifies GoTrue JWTs; service bearer local-only (403 non-local, tested); timing-safe compare; /api/health + /public/* stay in front.
  G2 ✅ requireMembership on every /:orgId route; GET / and POST / are user-scoped (membership rows of the caller only).
  G3 ✅ members/:userId bound to the org via targetRole() → uniform 404; OBJECT_REGISTRY {organization, membership} + assertBelongsToOrg/assertAllBelongToOrg ready (unit-tested); no other client ids in slice 1.
  G4 ✅ PATCH org → owner; GET members → owner|coach (D6); PATCH members → owner; DELETE members → owner OR self (in-handler); last-owner guard on demote/leave/remove.
  G5 ✅ WRITABLE_FIELDS=['name'] (org), PROFILE_WRITABLE_FIELDS=['display_name','locale'] via pickAllowed; server-owned columns unreachable (tested).
  G6 ✅ requireSelfOrCoach built + unit-tested; N/A on slice-1 routes (no athlete-owned rows yet) — athlete-scope test covers members/roles instead.
  G7 ✅ password change = own session (updateUser + reauth nonce); no admin.updateUserById anywhere; membership removal → revoke_user_sessions (tested: refresh fails).
  G8 ✅ fixed error strings only; onError uniform 500; GDPR export forced attachment + no-store; no uploads in slice 1.
  G9 ✅ requirePlatformAdmin fail-closed incl. userId null (tested); no platform routes yet.
  DoD tests: happy-path (organizations/user), authorization (coach PATCH → 403), cross-org (cross-org.test.ts), athlete-cannot-see-others (athlete-scope.test.ts), invariants (last-owner 409, append-only events trigger, allow-lists).
  Known non-findings, recorded: access tokens stay valid until expiry after removal (stateless JWT; membership check denies routes immediately); local service bypass sets userId=null and is treated as owner by requireMembership (keyholder parity; prod refuses the bearer with 403).
  ```

- [ ] **Step 7: Full verification, then PR**

```bash
cd /Users/erikwennberg/Desktop/jt-slice-1
npm run typecheck && npm run check:node-guard && npx vitest run && npm run test:security && npm run lint:locales && npm run test:app && npx vite build && npx supabase db lint --fail-on error
git add -A && git status --short      # only intended files (never .dev.vars / app/.env — both gitignored)
git commit -m "docs: slice 1 — PRD, roadmap, frontend/design docs, migrations baseline, security hub + gate report"
git push -u origin work/slice-1-auth-org
gh pr create --title "feat: slice 1 — auth, organizations, memberships" --body-file - <<'MD'
## Slice 1 — Auth + organizations + memberships

Spec: `docs/superpowers/specs/2026-08-18-slice-1-auth-org-design.md` · Plan: `docs/superpowers/plans/2026-08-18-slice-1-auth-org.md`

- DB: `user_profiles`, `user_events` (append-only), `organizations`, `organization_memberships`; RPCs `insert_user_event`, `revoke_user_sessions`, `create_organization_with_owner`, `is_org_member`; RLS read-own/member; `active_organizations`.
- Server: real `authMiddleware` (GoTrue JWT, local-only service bypass), `org-access.ts` primitives, fail-closed `platform-admin.ts`, `/api/user`, `/api/organizations` (last-owner guard, session revoke on removal).
- App: AuthProvider/ProtectedRoute, login/signup/forgot/reset, org picker (no auto-jump), `/konto`, `/o/:orgId/coach` shell (+members, settings), `/o/:orgId/train` empty state, `components/ui`, i18n `auth`/`org`/`account`.
- Not here: invitations (slice 2), delete account, deploy (deploy skill after local OK).

### Gate report (G1–G9)
<paste the block from PENDING-SECURITY-REVIEW.md>

### Verified locally
typecheck · vitest (workerd) · security-unit · vitest (app) · lint:locales · vite build · supabase db lint — all green; UI walked on :5195 (spec §1 steps 1–7).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
MD
gh pr checks --watch
```
Expected: all 8 blocking checks green. Put the PR number into `docs/ROADMAP.md` + `PENDING-SECURITY-REVIEW.md` (`#NN`) and push a follow-up commit if you had to guess it.

- [ ] **Step 8: Hand over to Erik — do NOT merge yet**

Report: PR URL, the 5195 URL, and screenshots (login, picker, coach shell, members, konto, train). Erik OKs the UI locally (spec §8, memory "show visual changes locally first"). After OK: `gh pr merge --merge --delete-branch`, then in the worktree `git worktree remove` is done from the user's folder by Erik (or `sync-local`), and slice 1 stays "not deployed" until the deploy skill runs.

---

## Self-review (done while writing)

**Spec coverage** — §1 outcomes 1–7: signup/confirm/login (T8), picker + create → owner (T6/T8), coach shell nav (T9), `/konto` incl. locale/password/GDPR/activity (T5/T9), forgot/reset (T8), URL-scoped org + uniform 404 (T9 OrgProvider, T4/T6 API), athlete sees only `/train` (T9 RoleGate + T6 D6). §3 tables/RPCs/RLS/view (T1/T2). §4.1 middleware (T3/T4), §4.2 routes table verb-by-verb (T6), §4.3 user routes (T5), §4.4 hygiene (all). §5.1 lib files (T7/T8/T9), §5.2 routes (T8/T9), §5.3 shells + `components/ui` + i18n (T7/T9). §6 flows (T8/T9; reauth flow ported; revoke on removal via RPC — deviation 1 recorded). §7 tests: unit org-access/auth/platform-admin/pickAllowed (T3/T4), integration create/list/update/members/role/last-owner/remove-revokes/user (T5/T6), security cross-org + athlete + auth-wall (T3/T6), app ProtectedRoute/OrgPicker/parity (T7/T8). §8 docs + PR + gate report (T10).
**Placeholders** — none: every step carries the code or the exact edit; the doc-update steps name the exact cells/rows to change.
**Type consistency** — `AuthVariables.userId: string | null` used consistently (T3→T4→T5→T6); `MemberRole` defined once server-side (`org-access.ts`) and once app-side (`hooks/useOrganizations.ts`, re-exported to `useMembers`); `qk` names identical across hooks; `roleLanding(orgId, role)` from `lib/auth.tsx` used by OrgPicker, RoleGate, OrgIndexRedirect; `MEMBERSHIP_DENIED_BODY`/`OBJECT_DENIED_BODY`/`UNAUTHORIZED_BODY` bodies match every test literal (`forbidden`/`not_found`/`unauthorized`).
