# Personal Space + Public Programs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every account gets an auto-created personal space (invisible personal organization) and can build + train immediately; any creator can publish a program; every signed-in user can browse `/utforska` and follow a public program with one tap (deep copy into their personal space + self-assignment).

**Architecture:** Three stacked PRs, each shippable. PR 1 adds `organizations.is_personal` (migration + backfill + invariant triggers), the ONE idempotent engine `ensurePersonalOrg()` + `POST /api/user/personal-org`, new onboarding (auto-land in the personal space, "Kom igång" first-run mode removed, welcome card on the personal coach Hem), and nav/menu/switcher adaptations. PR 2 adds `programs.visibility` + `source_*_id` provenance columns, the publish toggle, and the ONE fail-closed public-read engine `server/explore/` with the `/utforska` pages. PR 3 adds the `program_deep_copy` RPC (atomic deep copy + self-assign via the existing `assignment_create_with_plan`), the follow engine/route/button, and best-effort media copying.

**Tech Stack:** Existing stack only — Hono on workerd, Supabase Postgres (migrations `20260828000017–19`), React 19 + TanStack Query 5, vitest (workers pool + jsdom). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-08-28-personal-space-public-programs-design.md` (approved by Erik 2026-08-28). The plan argues from the spec; executors read both.

## Global Constraints

- Worktree `/Users/erikwennberg/Desktop/jt-public-programs`, branch `work/public-programs` (PR 1). PR 2 branches `work/public-programs-2` off PR 1, PR 3 `work/public-programs-3` off PR 2. The user's main folder is never touched; dev-server verification uses port **5195**.
- Migrations are forward-only, next free numbers: `20260828000017`, `...18`, `...19`. Conventions from `supabase/migrations/` part 8 of this plan's research: header comment, `-- ── N. title ──` sections, `SET search_path = public, pg_temp` on EVERY function, REVOKE/GRANT immediately after `$$;`, named constraints, `RAISE EXCEPTION '<snake_code>' USING ERRCODE = 'check_violation'`, bare `gen_random_uuid()` (no `extensions.` prefix), recreate `active_*` views after ADD COLUMN (`SELECT *` freezes columns), explicit table grants, FK-side indexes.
- `organizations.slug` is **globally** UNIQUE. Personal-org slug = `'u-' + userId hex without dashes` (34 chars, deterministic, collision-free) in BOTH engine and backfill — deliberate refinement of the spec's "first 8 hex" (same intent, zero collision risk; recorded here).
- Spec route `POST /api/me/personal-org` is implemented as **`POST /api/user/personal-org`** — `/api/user` is the existing user-scoped router with the person-guard middleware; a second `/api/me` mount would violate Single Source Of Truth. Recorded deviation.
- G5: `visibility` becomes PATCH-writable on programs; `is_personal`, `source_program_id`, `source_workout_id`, `source_exercise_id` are server-owned and must NEVER appear in any WRITABLE_FIELDS.
- Uniform denials: 403 `{error:'forbidden'}` membership/role, 404 `{error:'not_found'}` object. Explore's not-public/missing/soft-deleted are indistinguishable 404s.
- Frontend: `/utforska` mounts OUTSIDE `OrgProvider` — never `useActiveOrg()`/`useOrgHref()` there. All UI text `t()` with sv source + en parity (CI-enforced). One green per screen; components from `app/src/components/ui/*` per `app/DESIGN_SYSTEM.md`.
- Every task ends: `npm run typecheck` green; server tasks also `npx vitest run <file>` green; app tasks `npm run test:app` green. Commit per task with conventional messages.
- `/api/v1` is untouched. The `visibility` field flowing through the shared `updateProgram` engine into v1 PATCH is purely additive (allowed); `V1_ROUTES`/OpenAPI are not edited in this work.
- Docs updated in the same PR that changes behavior (each PR has a docs task).

---

# PR 1 — Personal space + new onboarding (branch `work/public-programs`)

### Task 1: Migration `20260828000017_personal_orgs.sql`

**Files:**
- Create: `supabase/migrations/20260828000017_personal_orgs.sql`

**Interfaces:**
- Produces: column `organizations.is_personal boolean NOT NULL DEFAULT false`; RPC `create_organization_with_owner(p_name text, p_slug text, p_user_id uuid, p_is_personal boolean DEFAULT false)` (old 3-arg signature DROPPED); partial unique index `organizations_one_personal_per_user_idx`; triggers `trg_organizations_is_personal_immutable`, `trg_memberships_personal_org_guard`; backfilled personal org + owner membership for every existing auth user.

- [ ] **Step 1: Write the migration**

```sql
-- 20260828000017_personal_orgs.sql
-- Personal space (spec docs/superpowers/specs/2026-08-28-personal-space-public-programs-design.md §1).
-- Data + protection only:
--   * organizations.is_personal — the auto-created per-user space, invisible as an "organization" in the UI
--   * exactly ONE live personal org per user (partial unique index on created_by)
--   * a personal org can never be open (CHECK), never gains a second member (trigger),
--     and is_personal is immutable after insert (trigger)
--   * create_organization_with_owner gains p_is_personal (old signature DROPPED — one implementation)
--   * backfill: every existing auth user gets a personal org + owner membership (same shape as the RPC)

-- ── 1. organizations.is_personal ────────────────────────────────────────────────────────────
ALTER TABLE public.organizations
  ADD COLUMN is_personal boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.organizations.is_personal IS
  'true = the auto-created personal space of created_by (one live per user, enforced by organizations_one_personal_per_user_idx). Never open, never more than one member, immutable after insert.';

ALTER TABLE public.organizations
  ADD CONSTRAINT organizations_personal_not_open CHECK (NOT (is_personal AND join_mode = 'open'));

-- active_organizations is `SELECT *` and froze its column list at creation — recreate (precedent: 0004).
CREATE OR REPLACE VIEW public.active_organizations
WITH (security_invoker = true) AS
  SELECT * FROM public.organizations WHERE deleted_at IS NULL;

-- ── 2. exactly one live personal org per user ───────────────────────────────────────────────
-- Same pattern as program_assignments_one_open_idx. created_by is ON DELETE SET NULL — NULLs
-- never collide, so an orphaned personal org (deleted user) cannot block anything.
CREATE UNIQUE INDEX organizations_one_personal_per_user_idx
  ON public.organizations (created_by) WHERE is_personal AND deleted_at IS NULL;

-- ── 3. is_personal is immutable after insert ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.organizations_is_personal_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.is_personal IS DISTINCT FROM OLD.is_personal THEN
    RAISE EXCEPTION 'org_is_personal_immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_organizations_is_personal_immutable
  BEFORE UPDATE OF is_personal ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.organizations_is_personal_immutable();
REVOKE EXECUTE ON FUNCTION public.organizations_is_personal_immutable() FROM PUBLIC, anon, authenticated;

-- ── 4. a personal org never gains a second membership ───────────────────────────────────────
-- Backs addMembership()'s TS refusal (403 personal_org). Only the creator's own owner row may
-- ever be inserted; created_by NULL (deleted user) closes the org entirely (fail closed).
CREATE OR REPLACE FUNCTION public.memberships_personal_org_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_personal boolean;
  v_created_by uuid;
BEGIN
  SELECT is_personal, created_by INTO v_is_personal, v_created_by
    FROM public.organizations WHERE id = NEW.org_id;
  IF v_is_personal AND (v_created_by IS NULL OR NEW.user_id <> v_created_by OR NEW.role <> 'owner') THEN
    RAISE EXCEPTION 'personal_org_members_locked' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_memberships_personal_org_guard
  BEFORE INSERT ON public.organization_memberships
  FOR EACH ROW EXECUTE FUNCTION public.memberships_personal_org_guard();
REVOKE EXECUTE ON FUNCTION public.memberships_personal_org_guard() FROM PUBLIC, anon, authenticated;

-- ── 5. create_organization_with_owner gains p_is_personal ───────────────────────────────────
-- CREATE OR REPLACE with a new parameter list would OVERLOAD, not replace — drop the old
-- signature so exactly one implementation exists (CLAUDE.md "Single Source Of Truth").
DROP FUNCTION public.create_organization_with_owner(text, text, uuid);

CREATE OR REPLACE FUNCTION public.create_organization_with_owner(
  p_name text, p_slug text, p_user_id uuid, p_is_personal boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org_id uuid;
BEGIN
  INSERT INTO public.organizations (name, slug, created_by, is_personal)
  VALUES (btrim(p_name), p_slug, p_user_id, p_is_personal)
  RETURNING id INTO v_org_id;

  INSERT INTO public.organization_memberships (org_id, user_id, role)
  VALUES (v_org_id, p_user_id, 'owner');

  RETURN v_org_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.create_organization_with_owner(text, text, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.create_organization_with_owner(text, text, uuid, boolean) TO service_role;

-- ── 6. backfill: every existing auth user gets a personal org + owner membership ────────────
-- Runs as postgres inside the migration (organizations has no INSERT grant for service_role by
-- design — TS goes through the RPC). Slug 'u-<32 hex of user id>' is deterministic and globally
-- unique; name falls back display_name → email local-part → 'Min träning' and is capped at the
-- 80-char name CHECK.
INSERT INTO public.organizations (name, slug, created_by, is_personal, join_mode)
SELECT COALESCE(
         NULLIF(btrim(left(pr.display_name, 80)), ''),
         NULLIF(btrim(left(split_part(u.email::text, '@', 1), 80)), ''),
         'Min träning'
       ),
       'u-' || replace(u.id::text, '-', ''),
       u.id, true, 'invite'
  FROM auth.users u
  LEFT JOIN public.user_profiles pr ON pr.id = u.id
 WHERE NOT EXISTS (
   SELECT 1 FROM public.organizations o
    WHERE o.created_by = u.id AND o.is_personal AND o.deleted_at IS NULL
 );

INSERT INTO public.organization_memberships (org_id, user_id, role)
SELECT o.id, o.created_by, 'owner'
  FROM public.organizations o
 WHERE o.is_personal AND o.created_by IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM public.organization_memberships m
      WHERE m.org_id = o.id AND m.user_id = o.created_by
   );
```

- [ ] **Step 2: Apply and verify**

Run: `cd /Users/erikwennberg/Desktop/jt-public-programs && npx supabase migration up`
Expected: applies cleanly. Then verify the backfill on the local DB:
`psql postgresql://postgres:postgres@127.0.0.1:54622/postgres -c "SELECT count(*) FROM auth.users u WHERE NOT EXISTS (SELECT 1 FROM organizations o WHERE o.created_by = u.id AND o.is_personal AND o.deleted_at IS NULL);"`
Expected: `0`. Also `supabase db lint --fail-on error` (via `npx supabase db lint --fail-on error`): no errors.

- [ ] **Step 3: Commit**

```bash
git add supabase/migrations/20260828000017_personal_orgs.sql
git commit -m "feat(db): personal orgs — is_personal, invariants, RPC p_is_personal, backfill"
```

### Task 2: `ensurePersonalOrg` engine + route + membership guards (server)

**Files:**
- Create: `server/organization/personal.ts`
- Modify: `server/organization/create.ts` (ORG_COLUMNS + OrgRow + createOrganization RPC call), `server/organization/membership.ts` (personal refusal), `server/organization/join.ts` (propagate 403), `server/organization/update.ts` (join_mode refusal on personal), `server/organization/routes.ts` (list select + is_personal), `server/user/routes.ts` (mount POST /personal-org)
- Test: `tests/integration/personal-org.test.ts`, `tests/unit/join-mode.test.ts` (extend)

**Interfaces:**
- Consumes: RPC `create_organization_with_owner(p_name, p_slug, p_user_id, p_is_personal)` from Task 1; `logUserEvent` (`server/user/events.ts`); `ORG_COLUMNS`/`OrgRow` from `create.ts`.
- Produces: `ensurePersonalOrg(supabase: SupabaseClient, c: Context, userId: string): Promise<EnsurePersonalOrgResult>` where `EnsurePersonalOrgResult = { ok: true; org: OrgRow; created: boolean } | { ok: false; status: 500; error: 'personal_org_failed' }`; `personalOrgSlug(userId: string): string`; route `POST /api/user/personal-org` → `201 { org, role: 'owner', created: true }` or `200 { org, role: 'owner', created: false }`; `OrgRow` now carries `is_personal: boolean`; `AddMembershipResult` gains `{ ok: false; status: 403; error: 'personal_org' }`.

- [ ] **Step 1: Write the failing integration test**

Create `tests/integration/personal-org.test.ts` (helpers per `tests/helpers/users.ts`; note personal orgs of test users must be deleted explicitly in `afterAll` — `deleteTestUser` leaves the org behind with `created_by` NULL):

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { admin, api, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/**
 * Personal space (spec 2026-08-28 §1): ONE idempotent engine ensurePersonalOrg behind
 * POST /api/user/personal-org. Exactly one live personal org per user; never open; never a
 * second member; is_personal immutable.
 */
describe('personal org', () => {
  let user: TestUser, other: TestUser
  const created: string[] = []

  beforeAll(async () => {
    ;[user, other] = await Promise.all([createTestUser('po-user', 'Pia Personal'), createTestUser('po-other', 'Olle Other')])
  })
  afterAll(async () => {
    for (const id of created) await deleteOrg(id)
    await Promise.all([user, other].map((u) => deleteTestUser(u.id)))
  })

  it('POST /api/user/personal-org creates the org + owner membership once, then is idempotent', async () => {
    const res = await api('POST', '/api/user/personal-org', user.token)
    expect(res.status).toBe(201)
    const body = (await res.json()) as { org: { id: string; is_personal: boolean; join_mode: string; slug: string; name: string }; role: string; created: boolean }
    created.push(body.org.id)
    expect(body.role).toBe('owner')
    expect(body.created).toBe(true)
    expect(body.org.is_personal).toBe(true)
    expect(body.org.join_mode).toBe('invite')
    expect(body.org.slug).toBe(`u-${user.id.replace(/-/g, '')}`)
    expect(body.org.name).toBe('Pia Personal')

    const again = await api('POST', '/api/user/personal-org', user.token)
    expect(again.status).toBe(200)
    const b2 = (await again.json()) as { org: { id: string }; created: boolean }
    expect(b2.created).toBe(false)
    expect(b2.org.id).toBe(body.org.id)

    const { count } = await admin.from('organizations').select('id', { count: 'exact', head: true }).eq('created_by', user.id).eq('is_personal', true).is('deleted_at', null)
    expect(count).toBe(1)
    // audit: org_created logged with is_personal
    const events = (await (await api('GET', '/api/user/events', user.token)).json()) as Array<{ event_type: string; org_id: string; details: Record<string, unknown> }>
    const ev = events.find((e) => e.event_type === 'org_created' && e.org_id === body.org.id)
    expect(ev?.details.is_personal).toBe(true)
  })

  it('the list and detail DTOs expose is_personal; my-role is owner', async () => {
    const list = (await (await api('GET', '/api/organizations', user.token)).json()) as Array<{ id: string; is_personal: boolean; role: string }>
    const mine = list.find((o) => o.is_personal)
    expect(mine).toBeTruthy()
    expect(mine!.role).toBe('owner')
    const org = (await (await api('GET', `/api/organizations/${mine!.id}`, user.token)).json()) as { is_personal: boolean }
    expect(org.is_personal).toBe(true)
  })

  it('a personal org can never be opened: PATCH join_mode → 400 personal_org; direct SQL hits the CHECK', async () => {
    const orgId = created[0]!
    const res = await api('PATCH', `/api/organizations/${orgId}`, user.token, { join_mode: 'open' })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toBe('personal_org')
    const { error } = await admin.from('organizations').update({ join_mode: 'open' }).eq('id', orgId)
    expect(error?.message ?? '').toContain('organizations_personal_not_open')
    // renaming stays allowed
    expect((await api('PATCH', `/api/organizations/${orgId}`, user.token, { name: 'Pias rum' })).status).toBe(200)
  })

  it('a personal org never gains a second member: join → 403, direct insert → trigger error', async () => {
    const orgId = created[0]!
    expect((await api('POST', `/api/organizations/${orgId}/join`, other.token)).status).toBe(403)
    const { error } = await admin.from('organization_memberships').insert({ org_id: orgId, user_id: other.id, role: 'athlete' })
    expect(error?.message ?? '').toContain('personal_org_members_locked')
    const { count } = await admin.from('organization_memberships').select('id', { count: 'exact', head: true }).eq('org_id', orgId)
    expect(count).toBe(1)
  })

  it('is_personal is immutable and a personal org is never listed under /open', async () => {
    const orgId = created[0]!
    const { error } = await admin.from('organizations').update({ is_personal: false }).eq('id', orgId)
    expect(error?.message ?? '').toContain('org_is_personal_immutable')
    const open = (await (await api('GET', '/api/organizations/open', other.token)).json()) as Array<{ id: string }>
    expect(open.find((o) => o.id === orgId)).toBeUndefined()
  })

  it('a normal org create is unaffected (is_personal false) and 401 without a token', async () => {
    const res = await api('POST', '/api/organizations', other.token, { name: `Vanlig ${crypto.randomUUID().slice(0, 6)}` })
    expect(res.status).toBe(201)
    const body = (await res.json()) as { org: { id: string; is_personal: boolean } }
    created.push(body.org.id)
    expect(body.org.is_personal).toBe(false)
    expect((await api('POST', '/api/user/personal-org', null)).status).toBe(401)
  })
})
```

- [ ] **Step 2: Run it to confirm it fails**

Run: `npx vitest run tests/integration/personal-org.test.ts`
Expected: FAIL (404 on `/api/user/personal-org`, missing `is_personal` in DTOs).

- [ ] **Step 3: Implement**

(a) `server/organization/create.ts` — extend the shared shapes and pass the flag:

```ts
export const ORG_COLUMNS = 'id, name, slug, join_mode, is_personal, created_by, created_at, updated_at'
```
```ts
export interface OrgRow {
  id: string
  name: string
  slug: string
  join_mode: JoinMode
  is_personal: boolean
  created_by: string | null
  created_at: string
  updated_at: string
}
```
In `createOrganization` the RPC call becomes (explicit false — a user-created org is never personal):
```ts
    const { data, error } = await supabase.rpc('create_organization_with_owner', {
      p_name: name,
      p_slug: slug,
      p_user_id: userId,
      p_is_personal: false,
    })
```

(b) Create `server/organization/personal.ts`:

```ts
/**
 * The personal space — ONE idempotent engine (spec 2026-08-28 §1.2). Returns the caller's live
 * personal org or creates org + owner membership atomically via the SAME
 * create_organization_with_owner RPC (p_is_personal = true). Race-safe without a retry loop:
 * the slug is derived from the user id (globally unique), so ANY unique violation means the
 * personal org already exists (lost race / partial index) → re-read and answer it.
 * Self-only by construction: the caller can only ever ensure THEIR OWN space.
 */
import type { Context } from 'hono'
import type { SupabaseClient } from '@supabase/supabase-js'
import { logUserEvent } from '../user/events.js'
import { ORG_COLUMNS, ORG_NAME_MAX, type OrgRow } from './create.js'

export const PERSONAL_ORG_FALLBACK_NAME = 'Min träning'
const UNIQUE_VIOLATION = '23505'

export type EnsurePersonalOrgResult =
  | { ok: true; org: OrgRow; created: boolean }
  | { ok: false; status: 500; error: 'personal_org_failed' }

/** Deterministic, globally unique, matches the org slug CHECK: 'u-' + 32 hex chars. */
export function personalOrgSlug(userId: string): string {
  return `u-${userId.toLowerCase().replace(/-/g, '')}`
}

async function readPersonalOrg(supabase: SupabaseClient, userId: string): Promise<OrgRow | null | undefined> {
  const { data, error } = await supabase
    .from('organizations')
    .select(ORG_COLUMNS)
    .eq('created_by', userId)
    .eq('is_personal', true)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) {
    console.error('[personal-org] read failed', error.message)
    return undefined
  }
  return (data as unknown as OrgRow) ?? null
}

export async function ensurePersonalOrg(supabase: SupabaseClient, c: Context, userId: string): Promise<EnsurePersonalOrgResult> {
  const existing = await readPersonalOrg(supabase, userId)
  if (existing === undefined) return { ok: false, status: 500, error: 'personal_org_failed' }
  if (existing) return { ok: true, org: existing, created: false }

  const { data: profile } = await supabase.from('user_profiles').select('display_name, email').eq('id', userId).maybeSingle()
  const display = (profile?.display_name ?? '').trim().slice(0, ORG_NAME_MAX).trim()
  const emailLocal = (profile?.email ?? '').split('@')[0]?.trim().slice(0, ORG_NAME_MAX).trim() ?? ''
  const name = display || emailLocal || PERSONAL_ORG_FALLBACK_NAME

  const { error } = await supabase.rpc('create_organization_with_owner', {
    p_name: name,
    p_slug: personalOrgSlug(userId),
    p_user_id: userId,
    p_is_personal: true,
  })
  if (error && error.code !== UNIQUE_VIOLATION) {
    console.error('[personal-org] create RPC failed', error.message)
    return { ok: false, status: 500, error: 'personal_org_failed' }
  }
  const org = await readPersonalOrg(supabase, userId)
  if (!org) return { ok: false, status: 500, error: 'personal_org_failed' }
  if (!error) {
    await logUserEvent(supabase, c, {
      userId,
      performedBy: userId,
      eventType: 'org_created',
      orgId: org.id,
      details: { name: org.name, slug: org.slug, is_personal: true },
    })
  }
  return { ok: true, org, created: !error }
}
```

(c) `server/organization/membership.ts` — refuse personal orgs fail-closed. Result type:
```ts
export type AddMembershipResult =
  | { ok: true; role: MemberRole; created: boolean }
  | { ok: false; status: 403 | 500; error: string }
```
After the `existing` idempotency check (an existing member keeps working) and BEFORE the insert:
```ts
  // A personal org never gains a member beyond its creator (spec 2026-08-28 §1.1). Fail closed:
  // an unreadable org refuses too. The DB trigger memberships_personal_org_guard backs this.
  const { data: org, error: orgErr } = await supabase.from('organizations').select('is_personal').eq('id', p.orgId).maybeSingle()
  if (orgErr || !org) {
    console.error('[membership] org read failed', orgErr?.message)
    return { ok: false, status: 500, error: 'membership_failed' }
  }
  if (org.is_personal) return { ok: false, status: 403, error: 'personal_org' }
```

(d) `server/organization/join.ts` — propagate the engine's status instead of flattening to 500:
```ts
  const r = await addMembership(supabase, c, { orgId, userId, role: 'athlete', source: 'join' })
  if (!r.ok) return { ok: false, status: r.status === 403 ? 403 : 500, error: r.status === 403 ? 'forbidden' : 'join_failed' }
```
(join_mode CHECK means a personal org is never `open`, so this is defense in depth.)

(e) `server/organization/update.ts` — refuse `join_mode` on a personal org (the `before` read already carries `is_personal` via ORG_COLUMNS). After the `before` null-check:
```ts
  if ('join_mode' in updates && (before as OrgRow).is_personal) return { ok: false, status: 400, error: 'personal_org' }
```

(f) `server/organization/routes.ts` — the list select gains the flag (line 48):
```ts
      .select('id, name, slug, is_personal, created_at')
```

(g) `server/user/routes.ts` — mount the route (inside `createUserRoutes`, after the `/profile` routes; import `ensurePersonalOrg` from `../organization/personal.js`):
```ts
  // The personal space (spec 2026-08-28 §1.2): idempotent, self-only by construction (G1; the
  // person-guard above rejects the local service bypass).
  app.post('/personal-org', async (c) => {
    const userId = personId(c)!
    const r = await ensurePersonalOrg(supabase, c, userId)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ org: r.org, role: 'owner', created: r.created }, r.created ? 201 : 200)
  })
```

(h) `tests/unit/join-mode.test.ts` — extend the G5 assertion is unchanged (`['join_mode','name']`), and add:
```ts
  it('personal orgs: slug helper is deterministic and matches the org slug CHECK', async () => {
    const { personalOrgSlug } = await import('../../server/organization/personal')
    const id = '9F8E7D6C-1234-4abc-9def-001122334455'
    expect(personalOrgSlug(id)).toBe('u-9f8e7d6c12344abc9def001122334455')
    expect(personalOrgSlug(id)).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  })
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run tests/integration/personal-org.test.ts tests/unit/join-mode.test.ts tests/integration/organizations.test.ts tests/integration/join.test.ts && npm run typecheck`
Expected: ALL PASS (the two pre-existing files prove no regression in create/join).

- [ ] **Step 5: Commit**

```bash
git add server/organization/ server/user/routes.ts tests/integration/personal-org.test.ts tests/unit/join-mode.test.ts
git commit -m "feat(server): ensurePersonalOrg engine + POST /api/user/personal-org + personal-org guards"
```

### Task 3: Frontend — is_personal plumbing, bootstrap call, auto-landing, picker cleanup

**Files:**
- Modify: `app/src/hooks/useOrganizations.ts` (types), `app/src/lib/auth.tsx` (bootstrap ensure), `app/src/lib/nav-org.ts` (`pickNavOrg` personal fallback), `app/src/features/orgs/OrgPickerPage.tsx` (remove first-run mode + auto-forward), `app/src/components/shell/AppShell.tsx` (AccountLinks picker state), `app/src/locales/sv/org.json` + `en/org.json` (delete `picker.welcome.*`, add `personal.*`)
- Test: `app/src/features/orgs/OrgPickerPage.test.tsx` (rewrite affected cases)

**Interfaces:**
- Consumes: `POST /api/user/personal-org` (Task 2), `is_personal` in `GET /api/organizations` + `GET /api/organizations/:orgId`.
- Produces: `OrgSummary`/`Org` with `is_personal: boolean`; `/` auto-forwards a single-org user to `roleLanding` unless `location.state?.picker`; the sidebar "Organisationer" link sets `state={{ picker: true }}`; i18n key `org:personal.name` = "Mitt utrymme" / "My space".

- [ ] **Step 1: Update the app tests first (they encode the new behavior)**

In `app/src/features/orgs/OrgPickerPage.test.tsx`: delete the four `firstRun` tests (`'with zero orgs and no open orgs: welcome view…'`, `'with zero orgs and no open orgs there is no…'`, `'with zero orgs but an open org…'`, `'a member (has orgs) keeps the "Ny organisation"…'` — keep the last one but drop its two welcome-heading assertions) and REPLACE the first test with:

```tsx
  it('with exactly one org (the personal space) it auto-forwards to its landing', async () => {
    orgs.push({ id: 'o1', name: 'Pia', slug: 'u-abc', role: 'owner', is_personal: true, created_at: '2026-08-28' })
    renderPicker()
    await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe('/o/o1/coach'))
  })

  it('an explicit visit (state.picker) with one org stays on the picker', () => {
    orgs.push({ id: 'o1', name: 'Pia', slug: 'u-abc', role: 'owner', is_personal: true, created_at: '2026-08-28' })
    render(
      <MemoryRouter initialEntries={[{ pathname: '/', state: { picker: true } }]}>
        <Probe />
        <Routes>
          <Route path="/" element={<OrgPickerPage />} />
          <Route path="/o/:orgId/*" element={<div>org page</div>} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByTestId('loc').textContent).toBe('/')
    expect(within(screen.getByRole('main')).getByText('Mitt utrymme')).toBeTruthy()
  })

  it('with two orgs the picker renders (no auto-forward) and the personal space is labeled and listed first', () => {
    orgs.push({ id: 'o2', name: 'Skidklubben', slug: 'skidklubben', role: 'athlete', is_personal: false, created_at: '2026-08-18' })
    orgs.push({ id: 'o1', name: 'Pia', slug: 'u-abc', role: 'owner', is_personal: true, created_at: '2026-08-28' })
    renderPicker()
    expect(screen.getByTestId('loc').textContent).toBe('/')
    const main = within(screen.getByRole('main'))
    const rows = main.getAllByRole('link', { name: 'Öppna' })
    expect(rows[0]!.getAttribute('href')).toBe('/o/o1/coach')
    expect(main.getByText('Mitt utrymme')).toBeTruthy()
    expect(main.queryByText('Pia')).toBeNull()
  })
```
Also add `is_personal: false` to every remaining `orgs.push(...)` fixture in the file.

- [ ] **Step 2: Run to confirm failures**

Run: `npm run test:app -- OrgPickerPage`
Expected: FAIL (auto-forward + label + ordering unimplemented).

- [ ] **Step 3: Implement**

(a) `app/src/hooks/useOrganizations.ts`: add `is_personal: boolean` to `OrgSummary` (line 6) and `Org` (line 8).

(b) `app/src/lib/auth.tsx`: in the `AuthProvider` bootstrap effect, ensure the space exists once per session change (fire-and-forget, orgs refetch when it created). Replace the `useEffect` at lines 48–56 with:
```tsx
  useEffect(() => {
    void supabase.auth.getSession().then(({ data: { session } }) => {
      setState({ session, user: session?.user ?? null, loading: false })
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setState({ session, user: session?.user ?? null, loading: false })
    })
    return () => subscription.unsubscribe()
  }, [])

  // The personal space exists from the first session (spec 2026-08-28 §1.2): idempotent safety
  // net — the backfill covers old accounts, this covers brand-new ones right after confirm.
  const userId = state.user?.id ?? null
  useEffect(() => {
    if (!userId) return
    authFetch('/api/user/personal-org', { method: 'POST' })
      .then(async (res) => {
        if (res.ok && (await res.json().catch(() => null) as { created?: boolean } | null)?.created) {
          void queryClient.invalidateQueries({ queryKey: ['orgs'] })
        }
      })
      .catch(() => {})
  }, [userId])
```
(`queryClient` is already imported in this file for `signOut`.)

(c) `app/src/lib/nav-org.ts` — personal fallback (spec §1.3):
```ts
/** Pick the chrome's org outside `/o/:orgId`: the remembered one if still a membership, else the personal space, else the first. */
export function pickNavOrg<T extends { id: string; is_personal?: boolean }>(orgs: readonly T[]): T | null {
  if (orgs.length === 0) return null
  const remembered = readNavOrg()
  return orgs.find((o) => o.id === remembered) ?? orgs.find((o) => o.is_personal) ?? orgs[0]!
}
```

(d) `app/src/features/orgs/OrgPickerPage.tsx`:
- Delete the `firstRun` const and all four `firstRun` JSX branches (lines 32, 39–40 simplification, 61, 63–65, 66–72 per the exploration report).
- Sort the list personal-first and label it: where the org rows render `{o.name}`, use `{o.is_personal ? t('org:personal.name') : o.name}`; before rendering, `const list = [...(orgs.data ?? [])].sort((a, b) => Number(b.is_personal) - Number(a.is_personal) || a.name.localeCompare(b.name, 'sv'))`.
- Auto-forward (top of the component, after the hooks):
```tsx
  const location = useLocation()
  const navigate = useNavigate()
  const explicitPicker = Boolean((location.state as { picker?: boolean } | null)?.picker)
  useEffect(() => {
    if (!explicitPicker && !orgs.isLoading && list.length === 1) {
      navigate(roleLanding(list[0]!.id, list[0]!.role), { replace: true })
    }
  }, [explicitPicker, orgs.isLoading, list, navigate])
```
(import `useEffect`, `useLocation`; `useNavigate` + `roleLanding` are already imported for the follow handler.)

(e) `app/src/components/shell/AppShell.tsx` — `AccountLinks`' Organisationer link (line 79) gains `state={{ picker: true }}`:
```tsx
      <NavLink to="/" end state={{ picker: true }} onClick={onNavigate} className={({ isActive }) => `${row} ${isActive ? 'text-ink font-medium' : ''}`}>
```

(f) Locales: in `app/src/locales/sv/org.json` delete the whole `picker.welcome` object (5 keys) and add a top-level `"personal": { "name": "Mitt utrymme" }`; in `en/org.json` delete the mirrored `picker.welcome` and add `"personal": { "name": "My space" }` (parity test enforces the pair).

- [ ] **Step 4: Run the app tests + typecheck**

Run: `npm run test:app && npm run typecheck`
Expected: PASS (including locales-parity; fix any test still asserting on deleted welcome keys).

- [ ] **Step 5: Commit**

```bash
git add app/src
git commit -m "feat(app): personal-space bootstrap + auto-landing, remove Kom igång first-run mode"
```

### Task 4: Frontend — nav/menu/switcher for the personal space + welcome card

**Files:**
- Modify: `app/src/components/shell/nav-tree.ts` (personal filter + tabs), `app/src/components/shell/AppShell.tsx` (thread `isPersonal`, "Mitt utrymme" labels), `app/src/components/shell/OrgSwitcher.tsx` (label + order + `current` type), `app/src/features/coach/CoachLayout.tsx` (eyebrow label), `app/src/features/coach/settings/OrgSettingsPage.tsx` (hide join-mode toggle), `app/src/features/coach/home/CoachHomePage.tsx` (welcome card), `app/src/locales/sv/org.json` + `en/org.json` (welcome-card keys), `app/src/locales/sv/common.json` + `en/common.json` (if a nav label is needed)
- Test: `app/src/components/shell/nav-tree.test.ts` (extend), `app/src/features/coach/home/CoachHomePage.test.tsx` (new)

**Interfaces:**
- Consumes: `is_personal` on `Org`/`OrgSummary` (Task 3), `useOptionalActiveOrg()`, `usePrograms`, `useAssignments`, `useOpenOrganizations`/`useJoinOrganization`.
- Produces: `buildNavTree(t, orgId, opts?: { isPersonal?: boolean })` — personal drops the `athletes` + `members` leaves; `surfaceTabs(t, surface, orgId, opts?: { isPersonal?: boolean })` — personal coach tabs `home, workouts, programs, settings` (PR 2 swaps `settings` → `explore`); `NavOrgRef` gains `is_personal?: boolean`; `WelcomeCard` on the personal coach Hem (localStorage-dismissible, key `welcome:<orgId>`).

- [ ] **Step 1: Extend `nav-tree.test.ts` (failing first)**

Add to `app/src/components/shell/nav-tree.test.ts`:
```ts
  it('a personal org hides Atleter and Medlemmar and swaps the athletes tab', () => {
    const groups = filterNavByRole(buildNavTree(t, 'o1', { isPersonal: true }), 'owner')
    const coach = groups.find((g) => g.id === 'coach')!
    expect(coach.leaves.map((l) => l.key)).toEqual(['home', 'exercises', 'workouts', 'programs', 'api', 'settings'])
    const tabs = surfaceTabs(t, 'coach', 'o1', { isPersonal: true })
    expect(tabs.map((l) => l.key)).toEqual(['home', 'workouts', 'programs', 'settings'])
  })
```

- [ ] **Step 2: Run to confirm failure, then implement nav-tree**

Run: `npm run test:app -- nav-tree` → FAIL. Then in `app/src/components/shell/nav-tree.ts`:
- `export interface NavOrgRef { id: string; name: string; role: MemberRole; is_personal?: boolean }`
- `export interface NavTreeOpts { isPersonal?: boolean }`
- `coachLeaves(t, orgId)` unchanged; `buildNavTree`:
```ts
export function buildNavTree(t: T, orgId: string | null, opts: NavTreeOpts = {}): NavGroup[] {
  if (orgId === null) return []
  const drop = opts.isPersonal ? new Set(['athletes', 'members']) : new Set<string>()
  return [
    { id: 'coach', label: t('nav.coachSection'), roles: COACH_ROLES, leaves: coachLeaves(t, orgId).filter((l) => !drop.has(l.key)) },
    { id: 'train', label: t('nav.trainSection'), leaves: trainLeaves(t, orgId) },
  ]
}
```
- `surfaceTabs`:
```ts
export function surfaceTabs(t: T, surface: Surface, orgId: string | null, opts: NavTreeOpts = {}): NavLeaf[] {
  if (orgId === null) {
    return [
      { key: 'orgs', label: t('nav.orgs'), to: '/', end: true },
      { key: 'account', label: t('nav.account'), to: '/konto' },
    ]
  }
  if (surface === 'coach') {
    const all = coachLeaves(t, orgId)
    const keys = opts.isPersonal ? ['home', 'workouts', 'programs', 'settings'] : ['home', 'athletes', 'workouts', 'programs']
    return keys.map((k) => all.find((l) => l.key === k)!)
  }
  return trainLeaves(t, orgId)
}
```

- [ ] **Step 3: Thread `isPersonal` + labels through the chrome**

(a) `AppShell.tsx` line 33–36: include the flag in `navOrg`:
```tsx
  const navOrg = useMemo<NavOrgRef | null>(
    () => (active ? { id: active.orgId, name: active.org.name, role: active.role, is_personal: active.org.is_personal } : pickNavOrg(orgs.data ?? [])),
    [active, orgs.data],
  )
```
Line 41 + 43 pass the opts, and every rendered org name goes through a tiny helper added in this file:
```tsx
  const groups = useMemo<NavGroup[]>(() => (navOrg ? filterNavByRole(buildNavTree(t, navOrg.id, { isPersonal: navOrg.is_personal }), navOrg.role) : []), [t, navOrg])
  const tabs = useMemo(() => surfaceTabs(t, effectiveSurface, orgId, { isPersonal: navOrg?.is_personal }), [t, effectiveSurface, orgId, navOrg?.is_personal])
```
```tsx
/** The chrome's display name for an org — the personal space is always "Mitt utrymme". */
function orgLabel(t: (k: string) => string, org: { name: string; is_personal?: boolean }): string {
  return org.is_personal ? t('org:personal.name') : org.name
}
```
Use `orgLabel` for the `MobileTopRow` `label` and wherever `navOrg.name` / `active.org.name` renders in this file (the `useTranslation` call gains the `org` namespace: `useTranslation(['common', 'org'])` — update the bare `t('nav...')` calls to `t('common:nav...')` only if the default-ns lookup breaks; with an array the FIRST ns is default so `t('nav.home')` still resolves in `common`).
(b) `OrgSwitcher.tsx`: `current` prop type gains `is_personal?: boolean`; sort the rows list `[...list].sort((a, b) => Number(b.is_personal) - Number(a.is_personal) || a.name.localeCompare(b.name, 'sv'))`; row label (line 37) and button label (line 56) render via the same personal check (`o.is_personal ? t('org:personal.name') : o.name`).
(c) `CoachLayout.tsx` (line ~13): the org-name eyebrow uses the same check via `useActiveOrg().org`.
(d) `OrgSettingsPage.tsx`: wrap the join-mode `Card` (lines 72–85) in `{!org.is_personal ? ( … ) : null}`.

- [ ] **Step 4: The welcome card (failing test first)**

Create `app/src/features/coach/home/CoachHomePage.test.tsx`:
```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'

const org = { id: 'o1', name: 'Pia', slug: 'u-abc', join_mode: 'invite', is_personal: true, created_by: 'u1', created_at: '', updated_at: '' }
let programs: unknown[] = []
let assignments: unknown[] = []
const openOrgs: Array<{ id: string; name: string; slug: string }> = []
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org, role: 'owner' }) }))
vi.mock('@/hooks/useProfile', () => ({ useProfile: () => ({ data: { display_name: 'Pia' } }) }))
vi.mock('@/hooks/usePrograms', () => ({ usePrograms: () => ({ data: programs, isLoading: false }) }))
vi.mock('@/hooks/useAssignments', () => ({ useAssignments: () => ({ data: assignments, isLoading: false }) }))
vi.mock('@/hooks/useOrganizations', () => ({
  useOpenOrganizations: () => ({ data: openOrgs, isLoading: false }),
  useJoinOrganization: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

import { CoachHomePage } from './CoachHomePage'

describe('CoachHomePage welcome card (personal space)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    localStorage.clear()
    programs = []
    assignments = []
    openOrgs.length = 0
    org.is_personal = true
  })

  function renderPage() {
    return render(<MemoryRouter><CoachHomePage /></MemoryRouter>)
  }

  it('renders the welcome card with the paths while the space is empty', () => {
    openOrgs.push({ id: 'fs', name: 'Finsk Sisu', slug: 'finsk-sisu' })
    renderPage()
    expect(screen.getByText('Kom igång')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Skapa ditt första program' }).getAttribute('href')).toBe('/o/o1/coach/programs/new')
    expect(screen.getByRole('button', { name: 'Följ' })).toBeTruthy()
  })

  it('is dismissible and stays dismissed (localStorage)', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Dölj' }))
    expect(screen.queryByText('Kom igång')).toBeNull()
    expect(localStorage.getItem('welcome:o1')).toBe('1')
  })

  it('does not render once the space has a program, or in a non-personal org', () => {
    programs = [{ id: 'p1' }]
    renderPage()
    expect(screen.queryByText('Kom igång')).toBeNull()
    programs = []
    org.is_personal = false
    renderPage()
    expect(screen.queryByText('Kom igång')).toBeNull()
  })
})
```
Run: `npm run test:app -- CoachHomePage` → FAIL. Then rewrite `CoachHomePage.tsx`:
```tsx
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useProfile } from '@/hooks/useProfile'
import { usePrograms } from '@/hooks/usePrograms'
import { useAssignments } from '@/hooks/useAssignments'
import { useJoinOrganization, useOpenOrganizations } from '@/hooks/useOrganizations'
import { Button, buttonClass } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { PageHeader } from '@/components/ui/PageHeader'

function readDismissed(orgId: string): boolean {
  try { return localStorage.getItem(`welcome:${orgId}`) === '1' } catch { return false }
}

/**
 * Coach Hem. In a personal space with no programs and no assignments it opens with the welcome
 * card (spec 2026-08-28 §1.3): the paths into the product — follow an open org, build your first
 * program (PR 2 adds Utforska). Dismissible per browser (localStorage), like nav:orgId.
 */
export function CoachHomePage() {
  const { t } = useTranslation('org')
  const { orgId, org } = useActiveOrg()
  const profile = useProfile()
  const programs = usePrograms(orgId)
  const assignments = useAssignments(orgId)
  const openOrgs = useOpenOrganizations()
  const join = useJoinOrganization()
  const navigate = useNavigate()
  const [dismissed, setDismissed] = useState(() => readDismissed(orgId))
  const [joinError, setJoinError] = useState<string | null>(null)

  const empty = (programs.data?.length ?? 0) === 0 && (assignments.data?.length ?? 0) === 0
  const showWelcome = org.is_personal && !dismissed && !programs.isLoading && !assignments.isLoading && empty

  function dismiss() {
    try { localStorage.setItem(`welcome:${orgId}`, '1') } catch { /* private mode */ }
    setDismissed(true)
  }

  async function follow(id: string) {
    setJoinError(null)
    try {
      const r = await join.mutateAsync(id)
      navigate(`/o/${r.org_id}/train`)
    } catch {
      setJoinError(t('errors.generic'))
    }
  }

  const title = profile.data ? t('coachHome.greeting', { name: profile.data.display_name }) : org.name
  return (
    <>
      <PageHeader title={title} />
      {showWelcome ? (
        <Card className="max-w-[560px] animate-fade-up-100">
          <div className="flex items-start justify-between gap-4">
            <h2 className="text-[clamp(1.35rem,1.15rem+0.8vw,1.75rem)] leading-[1.1]">{t('welcomeCard.title')}</h2>
            <Button variant="ghost" onClick={dismiss}>{t('welcomeCard.dismiss')}</Button>
          </div>
          <p className="mt-2 text-[0.95rem] text-muted leading-[1.65]">{t('welcomeCard.lead')}</p>
          <div className="mt-6 space-y-5">
            {(openOrgs.data ?? []).length > 0 ? (
              <div>
                <p className="eyebrow eyebrow--faint mb-2">{t('welcomeCard.followTitle')}</p>
                <ul className="divide-y divide-line-soft border-y border-line-soft">
                  {(openOrgs.data ?? []).map((o) => (
                    <li key={o.id} className="flex min-h-[44px] items-center justify-between gap-3 py-2">
                      <span className="text-[0.95rem]">{o.name}</span>
                      <Button variant="ghost" onClick={() => void follow(o.id)} loading={join.isPending}>{t('picker.follow')}</Button>
                    </li>
                  ))}
                </ul>
                {joinError ? <p className="mt-2 text-[0.85rem] text-danger" role="alert">{joinError}</p> : null}
              </div>
            ) : null}
            <div>
              <p className="eyebrow eyebrow--faint mb-2">{t('welcomeCard.buildTitle')}</p>
              <Link to={`/o/${orgId}/coach/programs/new`} className={buttonClass({ variant: 'ghost' })}>{t('welcomeCard.buildAction')}</Link>
            </div>
          </div>
        </Card>
      ) : (
        <Card className="max-w-[560px] animate-fade-up-100">
          <p className="text-[0.95rem] text-muted leading-[1.65]">{t('coachHome.comingNext')}</p>
        </Card>
      )}
    </>
  )
}
```
(NOTE: verify the exact key of the picker's Följ label — `grep -n '"follow"' app/src/locales/sv/org.json` — and reuse it; if it lives elsewhere, reference that key instead of `picker.follow`.)
Locales `sv/org.json` (+ en mirror — "Get started", "Hide", etc.):
```json
    "welcomeCard": {
      "buildAction": "Skapa ditt första program",
      "buildTitle": "Bygg själv",
      "dismiss": "Dölj",
      "followTitle": "Följ en öppen organisation",
      "lead": "Det här är ditt eget utrymme. Bygg egna program eller följ en organisation — allt du loggar samlas här.",
      "title": "Kom igång"
    }
```

- [ ] **Step 5: Run everything + commit**

Run: `npm run test:app && npm run typecheck`
Expected: PASS.
```bash
git add app/src
git commit -m "feat(app): personal-space chrome (Mitt utrymme, menu filter, tabs) + welcome card"
```

### Task 5: PR 1 — security tests, gate walk, docs, PR

**Files:**
- Modify: `tests/security/cross-org.test.ts` (personal-org probes), `PENDING-SECURITY-REVIEW.md` (row + gate report), `ARCHITECTURE_PRD.md` (§2 org domain, §3 organizations row, §4.1 picker row + coach Hem row), `docs/DOMAIN-MODEL.md` (§2 tenancy decision superseded + personal org bullet), `docs/ROADMAP.md` (new slice section), `app/FRONTEND.md` (new-user flows + hooks), `CLAUDE.md` (memberships paragraph + invariants), `Bussines-finsksisu/README.md` (§1 pivot)

**Interfaces:**
- Consumes: everything PR 1 built.
- Produces: a green PR against `main`.

- [ ] **Step 1: Security probes**

Extend `tests/security/cross-org.test.ts` with a `describe('personal org isolation')` block following that file's existing fixture pattern (userA with `POST /api/user/personal-org`, userB foreign):
```ts
  it('a foreign user gets uniform denials on someone else's personal org', async () => {
    // B probes A's personal org: read 403, role 403, PATCH 403, members 403, join 403
    expect((await api('GET', `/api/organizations/${personalOrgId}`, userB.token)).status).toBe(403)
    expect((await api('GET', `/api/organizations/${personalOrgId}/my-role`, userB.token)).status).toBe(403)
    expect((await api('PATCH', `/api/organizations/${personalOrgId}`, userB.token, { name: 'x' })).status).toBe(403)
    expect((await api('GET', `/api/organizations/${personalOrgId}/members`, userB.token)).status).toBe(403)
    expect((await api('POST', `/api/organizations/${personalOrgId}/join`, userB.token)).status).toBe(403)
  })
```
(Adapt fixtures/cleanup to the file's existing structure; personal org id pushed to its cleanup list.)

- [ ] **Step 2: Run the full suites**

Run: `npx vitest run && npm run test:app && npm run typecheck && npx vite build`
Expected: ALL PASS.

- [ ] **Step 3: Gate report + docs**

`PENDING-SECURITY-REVIEW.md`: add a "Waiting for review" row for `work/public-programs (PR 1)` (🟡 tenant — new org class + membership lock; migration + 2 protection triggers + RPC signature change) and a gate report block:
```
Gate report — personal space (PR 1)
G1 ✅ POST /api/user/personal-org behind authMiddleware + person guard (401 service bypass/anon — tested).
G2 ✅ personal org uses requireMembership everywhere as before; ensurePersonalOrg is self-only by construction (userId from the token, never a param).
G3 ✅ no new client-supplied object ids; org list/detail read through membership as before.
G4 ✅ join_mode PATCH refused 400 personal_org on personal orgs (owner-gated as before); create paths set is_personal server-side only.
G5 ✅ is_personal is NOT in WRITABLE_FIELDS (unit-tested list unchanged); DTOs expose it read-only.
G6 N/A — no athlete-owned rows touched.
G7 N/A — no credential surface.
G8 ✅ fixed error strings (personal_org, personal_org_failed); no error passthrough.
G9 N/A — no platform authority.
Invariants: one live personal org per user (partial UNIQUE, race-tested via idempotent POST); never open (CHECK + server 400); never a second member (trigger + addMembership 403 + join 403 — tested); is_personal immutable (trigger — tested). DoD: happy-path, authorization, cross-org denial probes, invariant regressions.
```
Docs edits (exact anchors):
- `docs/DOMAIN-MODEL.md` §2: replace the 2026-08-17 decision blockquote with the 2026-08-28 platform decision (every user creates and publishes; Jimmy/Finsk Sisu unchanged as a first-class org; personal org = `is_personal`, auto-created, invisible as an org in the UI; still no payments/AI) and add a bullet under "How a user becomes a member": "0. **Personal space** — `ensurePersonalOrg()` (server/organization/personal.ts) creates the user's own `is_personal` org + owner membership via the same RPC; never joinable, never invitable."
- `Bussines-finsksisu/README.md` §1: replace the "DECIDED 2026-08-17 … internal tool" paragraph with the 2026-08-28 pivot (platform where every user creates and publishes programs; Finsk Sisu remains the flagship org; still no pricing/billing), noting the old decision superseded.
- `docs/ROADMAP.md`: add a section "Personal space + public programs (2026-08-28 pivot, spec docs/superpowers/specs/2026-08-28-personal-space-public-programs-design.md)" with three slice rows (PR 1 🟨 → status updated as merged); add "merged cross-org 'all my training' view" to the ideas list.
- `CLAUDE.md`: in Authentication → Memberships, add the personal-org sentences (auto-created `is_personal` org via `ensurePersonalOrg()`; never open, never a second member); in Domain Invariants add "**Exactly one live personal org per user**, never joinable — enforced by partial UNIQUE + triggers + `addMembership()`."
- `ARCHITECTURE_PRD.md`: §2 organization row gains `personal.ts`; §3 organizations row gains `is_personal` + triggers; §4.1 `/` row rewritten (auto-forward single-org, explicit picker via state, first-run mode removed); coach Hem row gains the welcome card. §5 hook list: `useOrganizations` DTO change.
- `app/FRONTEND.md`: rewrite "New-user flows" (signup → confirm → `/` auto-forwards into `/o/<personal>/coach`; multi-org keeps the picker) + note the AuthProvider ensure call.

- [ ] **Step 4: Push + PR**

```bash
git add -A && git commit -m "docs: personal space — gate report, PRD, domain model, roadmap, business pivot"
git push -u origin work/public-programs
gh pr create --title "feat: personal space + new onboarding (PR 1/3)" --body "$(cat <<'EOF'
Personal space per the approved spec docs/superpowers/specs/2026-08-28-personal-space-public-programs-design.md §1 (PR 1 of 3).

- migration 20260828000017: organizations.is_personal + one-per-user partial UNIQUE + never-open CHECK + immutability & membership triggers + RPC p_is_personal + backfill
- ensurePersonalOrg() engine + POST /api/user/personal-org (idempotent, self-only)
- onboarding: signup/login lands directly in the personal space; org picker "Kom igång" first-run mode removed; welcome card on the personal coach Hem
- chrome: "Mitt utrymme" labeling, personal menu (no Atleter/Medlemmar), join-mode toggle hidden
- gate report + docs in PENDING-SECURITY-REVIEW.md / ARCHITECTURE_PRD.md / DOMAIN-MODEL.md / ROADMAP.md / FRONTEND.md / CLAUDE.md / Bussines-finsksisu README

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
gh pr checks --watch
```
Expected: all eight checks green. **Do not merge** — Erik reviews visuals first (memory rule).

---

# PR 2 — Publish + explore (branch `work/public-programs-2`, base PR 1)

```bash
git checkout -b work/public-programs-2   # from work/public-programs
```

### Task 6: Migration `20260828000018_program_visibility.sql`

**Files:**
- Create: `supabase/migrations/20260828000018_program_visibility.sql`

**Interfaces:**
- Produces: `programs.visibility text NOT NULL DEFAULT 'private'` (CHECK `private|public`); nullable provenance columns `programs.source_program_id`, `workouts.source_workout_id`, `exercises.source_exercise_id` (self-FK `ON DELETE SET NULL`); partial indexes for the explore list and the PR 3 dedupe lookups; recreated `active_programs`/`active_workouts`/`active_exercises` views.

- [ ] **Step 1: Write the migration**

```sql
-- 20260828000018_program_visibility.sql
-- Public programs (spec docs/superpowers/specs/2026-08-28-personal-space-public-programs-design.md §2).
-- Data + protection only:
--   * programs.visibility — 'private' (default) | 'public'; publish/unpublish decided in
--     server/program/update.ts (owner|coach, >= 1 day), read without membership ONLY through
--     the ONE explore engine server/explore/ (fail-closed closure; no RLS change — service role)
--   * source_program_id / source_workout_id / source_exercise_id — provenance set ONLY by the
--     PR 3 deep-copy RPC (attribution + dedupe); never client-writable

-- ── 1. programs.visibility ──────────────────────────────────────────────────────────────────
ALTER TABLE public.programs
  ADD COLUMN visibility text NOT NULL DEFAULT 'private'
  CONSTRAINT programs_visibility_check CHECK (visibility IN ('private', 'public'));
COMMENT ON COLUMN public.programs.visibility IS
  'private = members only (default); public = readable by ANY signed-in user through /api/explore (program + days + workouts + exercises closure). Publish requires >= 1 day (server).';

-- the explore list: public, live, newest first
CREATE INDEX programs_public_live_idx ON public.programs (updated_at DESC)
  WHERE visibility = 'public' AND deleted_at IS NULL;

-- ── 2. provenance columns (deep copy — PR 3 sets them; schema ships now so PR 2 is additive) ─
ALTER TABLE public.programs
  ADD COLUMN source_program_id uuid REFERENCES public.programs(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.programs.source_program_id IS
  'the public program this row was deep-copied from (follow, PR 3) — attribution + cross-follow dedupe; server-owned, never client-writable.';
ALTER TABLE public.workouts
  ADD COLUMN source_workout_id uuid REFERENCES public.workouts(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.workouts.source_workout_id IS
  'the workout this row was deep-copied from (follow, PR 3); server-owned.';
ALTER TABLE public.exercises
  ADD COLUMN source_exercise_id uuid REFERENCES public.exercises(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.exercises.source_exercise_id IS
  'the exercise this row was deep-copied from (follow, PR 3); server-owned.';

-- dedupe lookups ("is there already a live copy of X in this org") + FK-side coverage.
-- UNIQUE on the LIVE rows: at most one live copy per source per org, which makes the PR 3
-- deep-copy dedupe race-safe (a concurrent second copy fails 23505 and retries into reuse).
CREATE UNIQUE INDEX programs_source_program_idx  ON public.programs  (org_id, source_program_id)  WHERE source_program_id  IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX workouts_source_workout_idx  ON public.workouts  (org_id, source_workout_id)  WHERE source_workout_id  IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX exercises_source_exercise_idx ON public.exercises (org_id, source_exercise_id) WHERE source_exercise_id IS NOT NULL AND deleted_at IS NULL;

-- ── 3. active_* views froze their column lists — recreate (also picks up 0016's category miss) ─
CREATE OR REPLACE VIEW public.active_programs
WITH (security_invoker = true) AS
  SELECT * FROM public.programs WHERE deleted_at IS NULL;
CREATE OR REPLACE VIEW public.active_workouts
WITH (security_invoker = true) AS
  SELECT * FROM public.workouts WHERE deleted_at IS NULL;
CREATE OR REPLACE VIEW public.active_exercises
WITH (security_invoker = true) AS
  SELECT * FROM public.exercises WHERE deleted_at IS NULL;
```

- [ ] **Step 2: Apply + lint**

Run: `npx supabase migration up && npx supabase db lint --fail-on error`
Expected: clean.

- [ ] **Step 3: Commit**

```bash
git add supabase/migrations/20260828000018_program_visibility.sql
git commit -m "feat(db): program visibility + source provenance columns"
```

### Task 7: Server — publish via the program PATCH engine

**Files:**
- Modify: `server/program/validate.ts` (`PROGRAM_VISIBILITIES`, `PATCH_WRITABLE_FIELDS`, patch normaliser), `server/program/shared.ts` (`visibility` in columns/records/DTOs), `server/program/update.ts` (PATCH fields + publish rule)
- Test: `tests/unit/program-validate.test.ts` (extend), publish cases go into Task 8's `tests/integration/explore.test.ts`

**Interfaces:**
- Consumes: `programs.visibility` (Task 6).
- Produces: `ProgramVisibility = 'private' | 'public'`; `PATCH_WRITABLE_FIELDS = [...WRITABLE_FIELDS, 'visibility']`; `ProgramDto`/`ProgramSummaryDto` carry `visibility: ProgramVisibility`; PATCH `{visibility:'public'}` on a program with zero days → `400 empty_program`; create always `private` (`visibility` is NOT in create's `WRITABLE_FIELDS`). `source_program_id` is NOT exposed in any DTO.

- [ ] **Step 1: Failing unit tests**

Extend `tests/unit/program-validate.test.ts`:
```ts
import { normalizeProgramInput, normalizeProgramPatch, PATCH_WRITABLE_FIELDS, PROGRAM_VISIBILITIES, WRITABLE_FIELDS } from '../../server/program/validate'

  it('visibility: PATCH-only, closed list', () => {
    expect([...PROGRAM_VISIBILITIES]).toEqual(['private', 'public'])
    expect([...WRITABLE_FIELDS]).not.toContain('visibility')
    expect([...PATCH_WRITABLE_FIELDS]).toContain('visibility')
    expect([...PATCH_WRITABLE_FIELDS]).not.toContain('source_program_id')
    const ok = normalizeProgramPatch({ visibility: 'public' })
    expect(ok.ok && ok.value.visibility === 'public').toBe(true)
    for (const bad of ['PUBLIC', 'open', '', 1, null]) {
      const r = normalizeProgramPatch({ visibility: bad })
      expect(r.ok).toBe(false)
    }
    // create never accepts it: not on the create allow-list, and the normaliser ignores it
    const created = normalizeProgramInput({ name: 'X' })
    expect(created.ok && !('visibility' in created.value)).toBe(true)
  })
```
Run: `npx vitest run tests/unit/program-validate.test.ts` → FAIL.

- [ ] **Step 2: Implement**

(a) `server/program/validate.ts`:
```ts
export const PROGRAM_VISIBILITIES = ['private', 'public'] as const
export type ProgramVisibility = (typeof PROGRAM_VISIBILITIES)[number]
```
```ts
/** PATCH additionally allows visibility (publish/unpublish — update.ts enforces the >=1-day rule). */
export const PATCH_WRITABLE_FIELDS = [...WRITABLE_FIELDS, 'visibility'] as const
```
`ProgramPatch` gains `visibility?: ProgramVisibility`. In `normalizeProgramPatch`, before the empty-check:
```ts
  if ('visibility' in b) {
    if (typeof b.visibility !== 'string' || !(PROGRAM_VISIBILITIES as readonly string[]).includes(b.visibility)) return { ok: false, error: 'invalid_visibility' }
    out.visibility = b.visibility as ProgramVisibility
  }
```

(b) `server/program/shared.ts`: `PROGRAM_COLUMNS` gains `, visibility` (NOT `source_program_id` — internal); `ProgramRowRecord`, `ProgramDto`, `ProgramSummaryDto` gain `visibility: ProgramVisibility` (import the type); `toProgramDto`/`toProgramSummaryDto` map `visibility: row.visibility`.

(c) `server/program/update.ts`: `pickAllowed(body, PATCH_WRITABLE_FIELDS)` (import changes), and the publish rule — restructure the "needs current row" branch so it also triggers for publishing:
```ts
  const needsCurrent = patch.schedule_mode !== undefined || patch.length_weeks !== undefined || patch.visibility === 'public'
  if (needsCurrent) {
    const current = await readProgram(supabase, orgId, programId)
    if (!current) return { ok: false, status: 404, error: 'not_found' }
    if (patch.visibility === 'public' && current.days.length === 0) return { ok: false, status: 400, error: 'empty_program' }
    if (patch.schedule_mode !== undefined || patch.length_weeks !== undefined) {
      /* …the existing mode/length block verbatim, using `current`… */
    }
  }
```
(Keep the existing mode/length logic byte-identical inside the inner `if`; only the outer read is shared now. The "nothing effectively changes" early-return must not fire when `patch.visibility` is present.)

- [ ] **Step 3: Run + commit**

Run: `npx vitest run tests/unit/program-validate.test.ts tests/integration/programs.test.ts && npm run typecheck`
Expected: PASS (programs.test.ts proves no PATCH regression).
```bash
git add server/program tests/unit/program-validate.test.ts
git commit -m "feat(server): program visibility — publish/unpublish through the PATCH engine"
```

### Task 8: Server — the explore engine (`server/explore/`)

**Files:**
- Create: `server/explore/shared.ts`, `server/explore/read.ts`, `server/explore/routes.ts`
- Modify: `server/mountRoutes.ts` (mount `/api/explore`)
- Test: `tests/integration/explore.test.ts`, `tests/security/explore-access.test.ts`

**Interfaces:**
- Consumes: `signCovers` (`server/media/cover.js`), `signObjectUrls` + `EXERCISE_MEDIA_BUCKET` (`server/exercise/media.js`), `Prescription` (`server/workout/prescription.js`), `ScheduleMode`/`likeEscape`-style escaping (reimplemented locally — `likeEscape` in `server/program/read.ts` is not exported; EXPORT it from there and import).
- Produces: `GET /api/explore/programs?q&category&creator&limit&offset` → `ExploreProgramSummaryDto[]`; `GET /api/explore/programs/:programId` → `ExploreProgramDto` | 404. DTOs expose NO internal ids except the program's own `id` and `creator.org_id`, and never storage paths.

- [ ] **Step 1: Write the failing integration test**

Create `tests/integration/explore.test.ts`:
```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/** Publish (PATCH visibility) + the ONE public-read engine /api/explore (spec 2026-08-28 §2.1–2.3). */
describe('publish + explore', () => {
  let owner: TestUser, athlete: TestUser, outsider: TestUser
  let orgId: string
  let exerciseId: string, workoutId: string, programId: string, privateProgramId: string
  const created: string[] = []
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    ;[owner, athlete, outsider] = await Promise.all([
      createTestUser('ex-owner', 'Coach Cia'),
      createTestUser('ex-ath', 'Atlet Alva'),
      createTestUser('ex-out', 'Utomstående Uno'),
    ])
    orgId = (await createOrgAs(owner, `Explore ${stamp}`)).id
    created.push(orgId)
    await admin.from('organization_memberships').insert({ org_id: orgId, user_id: athlete.id, role: 'athlete' })

    const ex = await api('POST', `/api/exercises/${orgId}`, owner.token, { name: `Knäböj ${stamp}`, description: 'Djup och kontrollerad.' })
    exerciseId = ((await ex.json()) as { id: string }).id
    const w = await api('POST', `/api/workouts/${orgId}`, owner.token, {
      name: `Benpass ${stamp}`,
      est_duration_min: 45,
      rows: [{ exercise_id: exerciseId, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 100 } }] } }],
    })
    workoutId = ((await w.json()) as { id: string }).id
    const p = await api('POST', `/api/programs/${orgId}`, owner.token, {
      name: `Basblock ${stamp}`,
      category: 'Skidor',
      days: [{ workout_id: workoutId }, { label: 'Vila' }],
    })
    programId = ((await p.json()) as { id: string }).id
    const p2 = await api('POST', `/api/programs/${orgId}`, owner.token, { name: `Hemligt ${stamp}`, days: [{ workout_id: workoutId }] })
    privateProgramId = ((await p2.json()) as { id: string }).id
  })
  afterAll(async () => {
    for (const id of created) await deleteOrg(id)
    await Promise.all([owner, athlete, outsider].map((u) => deleteTestUser(u.id)))
  })

  it('publish gate: athlete 403, empty program 400, owner 200; DTO carries visibility', async () => {
    expect((await api('PATCH', `/api/programs/${orgId}/${programId}`, athlete.token, { visibility: 'public' })).status).toBe(403)
    const empty = await api('POST', `/api/programs/${orgId}`, owner.token, { name: `Tomt ${stamp}` })
    const emptyId = ((await empty.json()) as { id: string }).id
    const refuse = await api('PATCH', `/api/programs/${orgId}/${emptyId}`, owner.token, { visibility: 'public' })
    expect(refuse.status).toBe(400)
    expect(((await refuse.json()) as { error: string }).error).toBe('empty_program')
    const ok = await api('PATCH', `/api/programs/${orgId}/${programId}`, owner.token, { visibility: 'public' })
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as { visibility: string }).visibility).toBe('public')
  })

  it('a signed-in non-member lists public programs (creator = org name) and reads the full closure', async () => {
    const res = await api('GET', '/api/explore/programs', outsider.token)
    expect(res.status).toBe(200)
    const list = (await res.json()) as Array<{ id: string; name: string; category: string | null; day_count: number; creator: { org_id: string; name: string } }>
    const hit = list.find((r) => r.id === programId)
    expect(hit).toBeTruthy()
    expect(hit!.creator).toEqual({ org_id: orgId, name: `Explore ${stamp}` })
    expect(hit!.day_count).toBe(2)
    expect(list.find((r) => r.id === privateProgramId)).toBeUndefined()

    const detail = await api('GET', `/api/explore/programs/${programId}`, outsider.token)
    expect(detail.status).toBe(200)
    const d = (await detail.json()) as {
      id: string; name: string; days: Array<{ label: string | null; workout: { name: string; rows: Array<{ prescription: unknown; exercise: { name: string; description: string | null } | null }> } | null }>
    }
    expect(d.days.length).toBe(2)
    const dayWithWorkout = d.days.find((x) => x.workout)!
    expect(dayWithWorkout.workout!.name).toBe(`Benpass ${stamp}`)
    expect(dayWithWorkout.workout!.rows[0]!.exercise!.name).toBe(`Knäböj ${stamp}`)
    expect(dayWithWorkout.workout!.rows[0]!.exercise!.description).toBe('Djup och kontrollerad.')
    expect((dayWithWorkout.workout!.rows[0]!.prescription as { sets: unknown[] }).sets.length).toBe(1)
    expect(d.days.find((x) => !x.workout)?.label).toBe('Vila')
  })

  it('filters: q, category, creator; unknown creator matches nothing', async () => {
    const byQ = (await (await api('GET', `/api/explore/programs?q=Basblock ${stamp}`, outsider.token)).json()) as Array<{ id: string }>
    expect(byQ.some((r) => r.id === programId)).toBe(true)
    const byCat = (await (await api('GET', '/api/explore/programs?category=Skidor', outsider.token)).json()) as Array<{ id: string }>
    expect(byCat.some((r) => r.id === programId)).toBe(true)
    const byCreator = (await (await api('GET', `/api/explore/programs?creator=${orgId}`, outsider.token)).json()) as Array<{ id: string }>
    expect(byCreator.every((r) => true) && byCreator.some((r) => r.id === programId)).toBe(true)
    const none = (await (await api('GET', `/api/explore/programs?creator=00000000-0000-0000-0000-000000000000`, outsider.token)).json()) as Array<{ id: string }>
    expect(none.length).toBe(0)
  })

  it('a personal-space creator is named by display name', async () => {
    const po = (await (await api('POST', '/api/user/personal-org', outsider.token)).json()) as { org: { id: string } }
    created.push(po.org.id)
    const w = await api('POST', `/api/workouts/${po.org.id}`, outsider.token, { name: `Eget pass ${stamp}` })
    const wid = ((await w.json()) as { id: string }).id
    const p = await api('POST', `/api/programs/${po.org.id}`, outsider.token, { name: `Eget program ${stamp}`, days: [{ workout_id: wid }] })
    const pid = ((await p.json()) as { id: string }).id
    expect((await api('PATCH', `/api/programs/${po.org.id}/${pid}`, outsider.token, { visibility: 'public' })).status).toBe(200)
    const list = (await (await api('GET', `/api/explore/programs?creator=${po.org.id}`, owner.token)).json()) as Array<{ id: string; creator: { name: string } }>
    expect(list.find((r) => r.id === pid)?.creator.name).toBe('Utomstående Uno')
  })

  it('unpublish hides immediately: list excludes it and detail answers 404', async () => {
    expect((await api('PATCH', `/api/programs/${orgId}/${programId}`, owner.token, { visibility: 'private' })).status).toBe(200)
    const list = (await (await api('GET', '/api/explore/programs', outsider.token)).json()) as Array<{ id: string }>
    expect(list.find((r) => r.id === programId)).toBeUndefined()
    expect((await api('GET', `/api/explore/programs/${programId}`, outsider.token)).status).toBe(404)
    expect((await api('PATCH', `/api/programs/${orgId}/${programId}`, owner.token, { visibility: 'public' })).status).toBe(200)
  })
})
```

- [ ] **Step 2: Run to confirm it fails**

Run: `npx vitest run tests/integration/explore.test.ts`
Expected: FAIL (route 404, visibility unknown).

- [ ] **Step 3: Implement the engine**

First, in `server/program/read.ts`, export the escaper: `export function likeEscape(…)` (unchanged body).

(a) `server/explore/shared.ts`:
```ts
/**
 * Explore DTOs — the allow-list shapes any signed-in user may see of PUBLISHED content
 * (spec 2026-08-28 §2.2–2.3, G8). Deliberately minimal: no org internals, no storage paths, no
 * timestamps, and no internal ids except the program's own id and the creator org id (the
 * filterable creator identity). Everything else is closed by construction.
 */
import type { ScheduleMode } from '../program/validate.js'
import type { Prescription } from '../workout/prescription.js'

export const EXPLORE_LIMIT_DEFAULT = 100
export const EXPLORE_LIMIT_MAX = 200

export interface ExploreCreator {
  org_id: string
  name: string
}

export interface ExploreProgramSummaryDto {
  id: string
  name: string
  description: string | null
  category: string | null
  schedule_mode: ScheduleMode
  length_weeks: number | null
  day_count: number
  cover_url: string | null
  creator: ExploreCreator
}

export interface ExploreExerciseDto {
  name: string
  description: string | null
  /** External https link (YouTube/Vimeo …). */
  video_url: string | null
  /** 1 h signed URLs for uploaded media — null when absent or signing failed. */
  media: { image_url: string | null; video_url: string | null }
}

export interface ExploreRowDto {
  position: number
  superset_group: string | null
  prescription: Prescription
  exercise: ExploreExerciseDto
}

export interface ExploreWorkoutDto {
  name: string
  est_duration_min: number | null
  cover_url: string | null
  rows: ExploreRowDto[]
}

export interface ExploreDayDto {
  sequence_index: number | null
  week_number: number | null
  weekday: number | null
  slot: number
  label: string | null
  notes: string | null
  is_optional: boolean
  workout: ExploreWorkoutDto | null
}

export interface ExploreProgramDto extends ExploreProgramSummaryDto {
  days: ExploreDayDto[]
}
```

(b) `server/explore/read.ts` — the ONE fail-closed closure engine:
```ts
/**
 * The public-read engine (spec 2026-08-28 §2.3) — the ONLY place published content is read
 * without membership. Fail-closed closure rule: starting from a live `visibility='public'`
 * program in a LIVE org, it may read exactly the rows reachable from it (days → workouts →
 * workout_exercises → exercises), each re-checked to belong to the program's org and to be live;
 * anything that fails a check is DROPPED, never widened. It mints signed URLs for exactly those
 * objects and never lists buckets, never reads assignments/sessions/members/favorites.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { signCovers } from '../media/cover.js'
import { EXERCISE_MEDIA_BUCKET, signObjectUrls } from '../exercise/media.js'
import { coverUrlOf } from '../workout/shared.js'
import type { MediaObject } from '../media/engine.js'
import type { ExerciseMedia } from '../exercise/shared.js'
import type { Prescription } from '../workout/prescription.js'
import type { ScheduleMode } from '../program/validate.js'
import { likeEscape } from '../program/read.js'
import {
  EXPLORE_LIMIT_DEFAULT, EXPLORE_LIMIT_MAX,
  type ExploreDayDto, type ExploreProgramDto, type ExploreProgramSummaryDto,
} from './shared.js'

const Q_MAX = 80
const CATEGORY_MAX = 40
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface OrgEmbed { id: string; name: string; is_personal: boolean; created_by: string | null; deleted_at: string | null }
interface ExerciseEmbed { id: string; org_id: string | null; name: string; description: string | null; video_url: string | null; media: ExerciseMedia; deleted_at: string | null }
interface RowEmbed { id: string; position: number; exercise_id: string; superset_group: string | null; prescription: Prescription; exercise: ExerciseEmbed | ExerciseEmbed[] | null }
interface WorkoutEmbed { id: string; org_id: string; name: string; est_duration_min: number | null; cover: MediaObject | null; deleted_at: string | null; rows: RowEmbed[] }
interface DayEmbed {
  id: string; workout_id: string | null; sequence_index: number | null; week_number: number | null
  weekday: number | null; slot: number; label: string | null; notes: string | null; is_optional: boolean
  workout: WorkoutEmbed | WorkoutEmbed[] | null
}
interface ProgramEmbed {
  id: string; org_id: string; name: string; description: string | null; category: string | null
  schedule_mode: ScheduleMode; length_weeks: number | null; cover: MediaObject | null
  org: OrgEmbed | OrgEmbed[] | null
}

function one<T>(v: T | T[] | null | undefined): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : (v ?? null)
}

/** Creator display names: real org → org name; personal space → the owner's display name. ONE profiles query. */
async function creatorNames(supabase: SupabaseClient, orgs: OrgEmbed[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const personalOwners = [...new Set(orgs.filter((o) => o.is_personal && o.created_by).map((o) => o.created_by as string))]
  const profiles = new Map<string, string>()
  if (personalOwners.length > 0) {
    const { data } = await supabase.from('user_profiles').select('id, display_name').in('id', personalOwners)
    for (const p of data ?? []) profiles.set(p.id as string, p.display_name as string)
  }
  for (const o of orgs) {
    out.set(o.id, o.is_personal ? (profiles.get(o.created_by ?? '') ?? o.name) : o.name)
  }
  return out
}

const LIST_SELECT =
  'id, org_id, name, description, category, schedule_mode, length_weeks, cover, updated_at, ' +
  'days:program_days(count), org:organizations!inner(id, name, is_personal, created_by, deleted_at)'

export interface ExploreFilters {
  q?: string
  category?: string
  creator?: string
  limit?: string
  offset?: string
}

/** null on a DB error (route answers 500). Unknown creator/limit shapes match nothing / clamp. */
export async function listExplorePrograms(supabase: SupabaseClient, filters: ExploreFilters): Promise<ExploreProgramSummaryDto[] | null> {
  let query = supabase
    .from('programs')
    .select(LIST_SELECT)
    .eq('visibility', 'public')
    .is('deleted_at', null)
    .is('org.deleted_at', null)
  const q = (filters.q ?? '').trim().slice(0, Q_MAX)
  if (q) query = query.ilike('name', `%${likeEscape(q)}%`)
  const category = (filters.category ?? '').trim().slice(0, CATEGORY_MAX)
  if (category) query = query.eq('category', category)
  const creator = (filters.creator ?? '').trim()
  if (creator) {
    if (!UUID_RE.test(creator)) return []
    query = query.eq('org_id', creator)
  }
  const limit = Math.min(Math.max(Number(filters.limit) || EXPLORE_LIMIT_DEFAULT, 1), EXPLORE_LIMIT_MAX)
  const offset = Math.max(Number(filters.offset) || 0, 0)
  const { data, error } = await query.order('updated_at', { ascending: false }).range(offset, offset + limit - 1)
  if (error) {
    console.error('[explore] list failed', error.message)
    return null
  }
  const rows = (data ?? []) as unknown as Array<ProgramEmbed & { days: Array<{ count: number }> }>
  const live = rows.filter((r) => !!one(r.org) && one(r.org)!.deleted_at === null)
  const names = await creatorNames(supabase, live.map((r) => one(r.org)!))
  const urls = await signCovers(supabase, live.map((r) => r.cover))
  return live.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    category: r.category ?? null,
    schedule_mode: r.schedule_mode,
    length_weeks: r.length_weeks ?? null,
    day_count: r.days?.[0]?.count ?? 0,
    cover_url: coverUrlOf(r.cover, urls),
    creator: { org_id: r.org_id, name: names.get(r.org_id) ?? one(r.org)!.name },
  }))
}

const DETAIL_SELECT =
  'id, org_id, name, description, category, schedule_mode, length_weeks, cover, ' +
  'days:program_days(id, workout_id, sequence_index, week_number, weekday, slot, label, notes, is_optional, ' +
  'workout:workouts(id, org_id, name, est_duration_min, cover, deleted_at, ' +
  'rows:workout_exercises(id, position, exercise_id, superset_group, prescription, ' +
  'exercise:exercises(id, org_id, name, description, video_url, media, deleted_at)))), ' +
  'org:organizations!inner(id, name, is_personal, created_by, deleted_at)'

/** The full closure of ONE public program, or null (missing / private / soft-deleted / dead org — indistinguishable). */
export async function readExploreProgram(supabase: SupabaseClient, programId: string): Promise<ExploreProgramDto | null> {
  if (!UUID_RE.test(programId)) return null
  const { data, error } = await supabase
    .from('programs')
    .select(DETAIL_SELECT)
    .eq('id', programId)
    .eq('visibility', 'public')
    .is('deleted_at', null)
    .is('org.deleted_at', null)
    .maybeSingle()
  if (error) {
    console.error('[explore] read failed', error.message)
    return null
  }
  if (!data) return null
  const row = data as unknown as ProgramEmbed & { days: DayEmbed[] }
  const org = one(row.org)
  if (!org || org.deleted_at !== null) return null

  // Fail-closed closure: drop any day whose workout is dead or foreign; drop any row whose
  // exercise is dead or foreign. A rest marker (workout_id null) passes as-is.
  const days = (row.days ?? [])
    .map((d) => ({ ...d, workout: one(d.workout) }))
    .filter((d) => d.workout === null || (d.workout.deleted_at === null && d.workout.org_id === row.org_id))
    .sort((a, b) =>
      (a.sequence_index ?? Number.MAX_SAFE_INTEGER) - (b.sequence_index ?? Number.MAX_SAFE_INTEGER) ||
      (a.week_number ?? 0) - (b.week_number ?? 0) ||
      (a.weekday ?? 0) - (b.weekday ?? 0) ||
      a.slot - b.slot,
    )

  const covers = [row.cover, ...days.map((d) => d.workout?.cover)]
  const mediaPaths: string[] = []
  for (const d of days) {
    for (const r of d.workout?.rows ?? []) {
      const ex = one(r.exercise)
      if (!ex || ex.deleted_at !== null || ex.org_id !== row.org_id) continue
      if (ex.media?.image?.path) mediaPaths.push(ex.media.image.path)
      if (ex.media?.video?.path) mediaPaths.push(ex.media.video.path)
    }
  }
  const [coverUrls, mediaUrls, names] = await Promise.all([
    signCovers(supabase, covers),
    signObjectUrls(supabase, EXERCISE_MEDIA_BUCKET, mediaPaths).then((m) => m ?? new Map<string, string>()),
    creatorNames(supabase, [org]),
  ])

  const dayDtos: ExploreDayDto[] = days.map((d) => ({
    sequence_index: d.sequence_index ?? null,
    week_number: d.week_number ?? null,
    weekday: d.weekday ?? null,
    slot: d.slot,
    label: d.label ?? null,
    notes: d.notes ?? null,
    is_optional: !!d.is_optional,
    workout: d.workout
      ? {
          name: d.workout.name,
          est_duration_min: d.workout.est_duration_min ?? null,
          cover_url: coverUrlOf(d.workout.cover, coverUrls),
          rows: [...(d.workout.rows ?? [])]
            .sort((a, b) => a.position - b.position)
            .flatMap((r) => {
              const ex = one(r.exercise)
              if (!ex || ex.deleted_at !== null || ex.org_id !== row.org_id) return []
              return [{
                position: r.position,
                superset_group: r.superset_group ?? null,
                prescription: r.prescription,
                exercise: {
                  name: ex.name,
                  description: ex.description ?? null,
                  video_url: ex.video_url ?? null,
                  media: {
                    image_url: ex.media?.image?.path ? (mediaUrls.get(ex.media.image.path) ?? null) : null,
                    video_url: ex.media?.video?.path ? (mediaUrls.get(ex.media.video.path) ?? null) : null,
                  },
                },
              }]
            }),
        }
      : null,
  }))

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    category: row.category ?? null,
    schedule_mode: row.schedule_mode,
    length_weeks: row.length_weeks ?? null,
    day_count: dayDtos.length,
    cover_url: coverUrlOf(row.cover, coverUrls),
    creator: { org_id: row.org_id, name: names.get(row.org_id) ?? org.name },
    days: dayDtos,
  }
}
```

(c) `server/explore/routes.ts`:
```ts
/**
 * /api/explore — published content for ANY signed-in user (spec 2026-08-28 §2.2–2.3).
 * Gate: G1 only (the auth wall). G2 is the deliberate, documented exception — signed-in +
 * visibility='public' replaces membership, single-sourced in read.ts. No mutation here (PR 3
 * adds POST /programs/:programId/follow).
 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { listExplorePrograms, readExploreProgram } from './read.js'

export function createExploreRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()

  app.get('/programs', async (c) => {
    const list = await listExplorePrograms(supabase, {
      q: c.req.query('q'),
      category: c.req.query('category'),
      creator: c.req.query('creator'),
      limit: c.req.query('limit'),
      offset: c.req.query('offset'),
    })
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.get('/programs/:programId', async (c) => {
    const program = await readExploreProgram(supabase, c.req.param('programId'))
    if (!program) return c.json({ error: 'not_found' }, 404)
    return c.json(program)
  })

  return app
}
```

(d) `server/mountRoutes.ts`: import + mount after favorites:
```ts
  app.route('/api/explore', createExploreRoutes(deps))
```

- [ ] **Step 4: Write the security tests**

Create `tests/security/explore-access.test.ts` (follow the fixture pattern of `tests/security/cross-org.test.ts` — fresh users/org per file, cleanup in `afterAll`):
```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

/**
 * The explore surface is the project's first read-without-membership: these are the closure's
 * fail-closed regressions (spec 2026-08-28 §3). Private/deleted content must be indistinguishable
 * from missing; DTOs must not leak org internals or storage paths.
 */
describe('explore access (fail-closed closure)', () => {
  let owner: TestUser, outsider: TestUser
  let orgId: string, workoutId: string, deadWorkoutId: string, exerciseId: string, programId: string
  const created: string[] = []
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    ;[owner, outsider] = await Promise.all([createTestUser('sec-owner', 'Ägare'), createTestUser('sec-out', 'Utanför')])
    orgId = (await createOrgAs(owner, `Sec ${stamp}`)).id
    created.push(orgId)
    exerciseId = (((await (await api('POST', `/api/exercises/${orgId}`, owner.token, { name: `Marklyft ${stamp}` })).json()) as { id: string })).id
    workoutId = (((await (await api('POST', `/api/workouts/${orgId}`, owner.token, {
      name: `Pass A ${stamp}`, rows: [{ exercise_id: exerciseId, prescription: { sets: [{ reps: 3, load: { kind: 'kg', value: 120 } }] } }],
    })).json()) as { id: string })).id
    deadWorkoutId = (((await (await api('POST', `/api/workouts/${orgId}`, owner.token, { name: `Pass B ${stamp}` })).json()) as { id: string })).id
    programId = (((await (await api('POST', `/api/programs/${orgId}`, owner.token, {
      name: `Sec program ${stamp}`, days: [{ workout_id: workoutId }, { workout_id: deadWorkoutId }],
    })).json()) as { id: string })).id
    expect((await api('PATCH', `/api/programs/${orgId}/${programId}`, owner.token, { visibility: 'public' })).status).toBe(200)
  })
  afterAll(async () => {
    for (const id of created) await deleteOrg(id)
    await Promise.all([owner, outsider].map((u) => deleteTestUser(u.id)))
  })

  it('401 unauthenticated on both routes', async () => {
    expect((await api('GET', '/api/explore/programs', null)).status).toBe(401)
    expect((await api('GET', `/api/explore/programs/${programId}`, null)).status).toBe(401)
  })

  it('the detail DTO is exactly the allow-list — no org internals, no storage paths, no foreign ids', async () => {
    const d = (await (await api('GET', `/api/explore/programs/${programId}`, outsider.token)).json()) as Record<string, unknown>
    expect(Object.keys(d).sort()).toEqual(['category', 'cover_url', 'creator', 'day_count', 'days', 'description', 'id', 'length_weeks', 'name', 'schedule_mode'])
    expect(Object.keys(d.creator as object).sort()).toEqual(['name', 'org_id'])
    const day = (d.days as Array<Record<string, unknown>>).find((x) => x.workout)!
    expect(Object.keys(day).sort()).toEqual(['is_optional', 'label', 'notes', 'sequence_index', 'slot', 'week_number', 'weekday', 'workout'])
    const workout = day.workout as Record<string, unknown>
    expect(Object.keys(workout).sort()).toEqual(['cover_url', 'est_duration_min', 'name', 'rows'])
    const row = (workout.rows as Array<Record<string, unknown>>)[0]!
    expect(Object.keys(row).sort()).toEqual(['exercise', 'position', 'prescription', 'superset_group'])
    expect(Object.keys(row.exercise as object).sort()).toEqual(['description', 'media', 'name', 'video_url'])
    expect(JSON.stringify(d)).not.toContain('orgs/') // storage paths never leak
  })

  it('private and soft-deleted are indistinguishable from missing (uniform 404)', async () => {
    const p2 = (((await (await api('POST', `/api/programs/${orgId}`, owner.token, { name: `Priv ${stamp}`, days: [{ workout_id: workoutId }] })).json()) as { id: string })).id
    expect((await api('GET', `/api/explore/programs/${p2}`, outsider.token)).status).toBe(404)
    expect((await api('GET', '/api/explore/programs/00000000-0000-0000-0000-000000000000', outsider.token)).status).toBe(404)
    expect((await api('GET', '/api/explore/programs/not-a-uuid', outsider.token)).status).toBe(404)
  })

  it('soft-deleting a referenced workout drops its day from the closure (fail closed, no error)', async () => {
    expect((await api('DELETE', `/api/workouts/${orgId}/${deadWorkoutId}`, owner.token)).status).toBe(204)
    const d = (await (await api('GET', `/api/explore/programs/${programId}`, outsider.token)).json()) as { days: Array<{ workout: { name: string } | null }> }
    expect(d.days.length).toBe(1)
    expect(d.days[0]!.workout!.name).toBe(`Pass A ${stamp}`)
  })

  it('soft-deleting the org hides its public programs entirely', async () => {
    const ghostOwner = await createTestUser('sec-ghost', 'Spöke')
    const ghostOrg = (await createOrgAs(ghostOwner, `Ghost ${stamp}`)).id
    created.push(ghostOrg)
    const w = (((await (await api('POST', `/api/workouts/${ghostOrg}`, ghostOwner.token, { name: `G ${stamp}` })).json()) as { id: string })).id
    const p = (((await (await api('POST', `/api/programs/${ghostOrg}`, ghostOwner.token, { name: `G-prog ${stamp}`, days: [{ workout_id: w }] })).json()) as { id: string })).id
    expect((await api('PATCH', `/api/programs/${ghostOrg}/${p}`, ghostOwner.token, { visibility: 'public' })).status).toBe(200)
    await admin.from('organizations').update({ deleted_at: new Date().toISOString() }).eq('id', ghostOrg)
    const list = (await (await api('GET', `/api/explore/programs?creator=${ghostOrg}`, outsider.token)).json()) as Array<{ id: string }>
    expect(list.length).toBe(0)
    expect((await api('GET', `/api/explore/programs/${p}`, outsider.token)).status).toBe(404)
    await deleteTestUser(ghostOwner.id)
  })

  it('explore never exposes org-scoped routes: the outsider still cannot read the org itself', async () => {
    expect((await api('GET', `/api/organizations/${orgId}`, outsider.token)).status).toBe(403)
    expect((await api('GET', `/api/programs/${orgId}`, outsider.token)).status).toBe(403)
    expect((await api('GET', `/api/programs/${orgId}/${programId}`, outsider.token)).status).toBe(403)
  })
})
```

- [ ] **Step 5: Run everything**

Run: `npx vitest run tests/integration/explore.test.ts tests/security/explore-access.test.ts && npx vitest run && npm run typecheck`
Expected: ALL PASS.

- [ ] **Step 6: Commit**

```bash
git add server/explore server/program/read.ts server/mountRoutes.ts tests/integration/explore.test.ts tests/security/explore-access.test.ts
git commit -m "feat(server): the explore engine — fail-closed public read of published programs"
```

### Task 9: Frontend — /utforska pages, publish toggle, nav entries

**Files:**
- Create: `app/src/hooks/useExplore.ts`, `app/src/features/explore/ExplorePage.tsx`, `app/src/features/explore/ExploreProgramPage.tsx`, `app/src/locales/sv/explore.json`, `app/src/locales/en/explore.json`
- Modify: `app/src/App.tsx` (routes), `app/src/lib/query-keys.ts`, `app/src/locales/index.ts` (namespace), `app/src/locales/sv/common.json` + `en/common.json` (`nav.explore`), `app/src/components/shell/nav-tree.ts` (explore leaves + personal tab swap), `app/src/components/shell/nav-tree.test.ts`, `app/src/hooks/usePrograms.ts` (`visibility` on types + widen `programMeta` param), `app/src/features/coach/programs/ProgramsPage.tsx` (pair + public badge), `app/src/features/train/programs/TrainProgramsPage.tsx` (explore link), `app/src/features/coach/programs/ProgramEditorPage.tsx` (share section), `app/src/locales/sv/programs.json` + `en/programs.json` (share keys), `app/src/locales/GLOSSARY.md`
- Test: `app/src/features/explore/ExplorePage.test.tsx`, nav-tree test update

**Interfaces:**
- Consumes: `GET /api/explore/programs[...]` (Task 8), `useUpdateProgram` (publish PATCH), `qk` factory, `CoverImage`, `ChipGroup`, `Rows/Row`, `EmptyState`, `AppShell`, `programMeta`.
- Produces: routes `/utforska` + `/utforska/:programId` (ProtectedRoute, NO OrgProvider); hooks `useExplorePrograms(filters)` / `useExploreProgram(id)`; query keys `qk.explore(filters?)` / `qk.exploreProgram(id)`; nav leaf `explore` in BOTH groups; personal coach tabs now `home, workouts, programs, explore`; a "Dela offentligt" section in the program editor with explicit confirm + error handling (NOT autosaved); i18n namespace `explore`.

- [ ] **Step 1: Hook + keys + types**

`app/src/lib/query-keys.ts` — add:
```ts
  /** User-scoped (like profile/events): the explore surface has no org. */
  explore: (filters?: Record<string, string | undefined>) =>
    filters ? (['explore', 'programs', 'list', filters] as const) : (['explore', 'programs', 'list'] as const),
  exploreProgram: (programId: string) => ['explore', 'programs', 'one', programId] as const,
```
`app/src/hooks/usePrograms.ts`: `Program` and `ProgramSummary` gain `visibility: 'private' | 'public'`; widen the meta helper signature to
```ts
export function programMeta(p: Pick<ProgramSummary, 'category' | 'schedule_mode' | 'length_weeks' | 'day_count'>, t: (k: string, o?: Record<string, unknown>) => string): string {
```
Create `app/src/hooks/useExplore.ts`:
```ts
import { useQuery } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import type { Prescription } from '@/lib/prescription'
import type { ScheduleMode } from '@/hooks/usePrograms'

/** Mirrors server/explore/shared.ts — the allow-list DTOs of published content. */
export interface ExploreCreator { org_id: string; name: string }
export interface ExploreProgramSummary {
  id: string
  name: string
  description: string | null
  category: string | null
  schedule_mode: ScheduleMode
  length_weeks: number | null
  day_count: number
  cover_url: string | null
  creator: ExploreCreator
}
export interface ExploreExercise {
  name: string
  description: string | null
  video_url: string | null
  media: { image_url: string | null; video_url: string | null }
}
export interface ExploreRow { position: number; superset_group: string | null; prescription: Prescription; exercise: ExploreExercise }
export interface ExploreWorkout { name: string; est_duration_min: number | null; cover_url: string | null; rows: ExploreRow[] }
export interface ExploreDay {
  sequence_index: number | null
  week_number: number | null
  weekday: number | null
  slot: number
  label: string | null
  notes: string | null
  is_optional: boolean
  workout: ExploreWorkout | null
}
export interface ExploreProgram extends ExploreProgramSummary { days: ExploreDay[] }

export interface ExploreFilters { q?: string; category?: string; creator?: string }

function toSearch(filters: ExploreFilters): string {
  const p = new URLSearchParams()
  if (filters.q?.trim()) p.set('q', filters.q.trim())
  if (filters.category) p.set('category', filters.category)
  if (filters.creator) p.set('creator', filters.creator)
  const s = p.toString()
  return s ? `?${s}` : ''
}

export function useExplorePrograms(filters: ExploreFilters = {}) {
  const key = { q: filters.q?.trim() || undefined, category: filters.category || undefined, creator: filters.creator || undefined }
  return useQuery({
    queryKey: qk.explore(key),
    queryFn: () => apiJson<ExploreProgramSummary[]>(`/api/explore/programs${toSearch(filters)}`),
    placeholderData: (prev) => prev,
  })
}

export function useExploreProgram(programId: string | undefined) {
  return useQuery({
    queryKey: qk.exploreProgram(programId ?? ''),
    queryFn: () => apiJson<ExploreProgram>(`/api/explore/programs/${programId}`),
    enabled: !!programId,
    retry: false,
  })
}
```
(Verify the `Prescription` import path with `grep -n "export .*Prescription" app/src/lib/prescription.ts` — if the type lives elsewhere, import from there.)

- [ ] **Step 2: Pages + routes + nav + locales**

(a) `app/src/features/explore/ExplorePage.tsx` — list with search + chips. Model rows on `ProgramsPage`'s `ProgramRow`/`ProgramCard` (cover thumb · name · `programMeta` line · creator). Structure (wrap in AppShell exactly like `features/account/AccountPage.tsx` does — check its wrapper with `grep -n "AppShell" app/src/features/account/AccountPage.tsx` and mirror it, `column="wide"`):
```tsx
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { AppShell } from '@/components/shell/AppShell'
import { PageHeader } from '@/components/ui/PageHeader'
import { Input } from '@/components/ui/Input'
import { ChipGroup } from '@/components/ui/ChipGroup'
import { EmptyState } from '@/components/ui/EmptyState'
import { CoverImage } from '@/components/media/CoverImage'
import { apiErrorText } from '@/lib/api-errors'
import { programMeta } from '@/hooks/usePrograms'
import { useExplorePrograms, type ExploreProgramSummary } from '@/hooks/useExplore'

/** `/utforska` — all public programs (signed-in only). User-scoped like /konto: no OrgProvider. */
export function ExplorePage() {
  const { t } = useTranslation(['explore', 'programs', 'common'])
  const [q, setQ] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const [creator, setCreator] = useState<string | null>(null)
  const list = useExplorePrograms({ q })
  const items = list.data ?? []
  const categories = useMemo(() => Array.from(new Set(items.map((p) => p.category).filter((c): c is string => !!c))).sort((a, b) => a.localeCompare(b, 'sv')), [items])
  const creators = useMemo(() => {
    const seen = new Map<string, string>()
    for (const p of items) if (!seen.has(p.creator.org_id)) seen.set(p.creator.org_id, p.creator.name)
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1], 'sv'))
  }, [items])
  const activeCategory = category && categories.includes(category) ? category : null
  const activeCreator = creator && creators.some(([id]) => id === creator) ? creator : null
  const visible = items.filter((p) => (!activeCategory || p.category === activeCategory) && (!activeCreator || p.creator.org_id === activeCreator))

  return (
    <AppShell column="wide">
      <PageHeader title={t('explore:list.title')} eyebrow={list.data ? t('explore:list.count', { count: visible.length }) : undefined} />
      <div className="mb-8 space-y-4">
        <label className="block w-full max-w-[420px]">
          <span className="sr-only">{t('explore:list.search')}</span>
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('explore:list.searchPlaceholder')} autoComplete="off" />
        </label>
        {categories.length > 0 ? <ChipGroup options={categories} value={activeCategory} onChange={setCategory} label={t('explore:list.filterCategory')} render={(c) => c} /> : null}
        {creators.length > 1 ? <ChipGroup options={creators.map(([id]) => id)} value={activeCreator} onChange={setCreator} label={t('explore:list.filterCreator')} render={(id) => creators.find(([cid]) => cid === id)?.[1] ?? id} /> : null}
      </div>
      {list.isLoading ? <p className="font-mono text-[0.85rem] uppercase tracking-[0.04em] text-faint">{t('common:loading')}</p> : null}
      {list.isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(list.error)}</p> : null}
      {list.data && visible.length === 0 ? <EmptyState text={t('explore:list.empty')} /> : null}
      <ol className="border-t border-line">
        {visible.map((p) => <ExploreRow key={p.id} program={p} />)}
      </ol>
    </AppShell>
  )
}

function ExploreRow({ program: p }: { program: ExploreProgramSummary }) {
  const { t } = useTranslation(['explore', 'programs'])
  const tp = (k: string, o?: Record<string, unknown>) => t(`programs:${k}`, o) as string
  return (
    <li className="border-b border-line">
      <Link to={`/utforska/${p.id}`} className="flex items-center gap-4 py-4 transition-colors duration-250 hover:bg-paper-2/50">
        <div className="w-[72px] shrink-0"><CoverImage url={p.cover_url} name={p.name} variant="thumb" /></div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-[1.05rem] font-semibold">{p.name}</p>
          <p className="truncate font-mono text-[0.85rem] tracking-[0.04em] text-faint">{programMeta(p, tp)}</p>
        </div>
        <span className="shrink-0 font-mono text-[0.8rem] uppercase tracking-[0.1em] text-muted">{p.creator.name}</span>
      </Link>
    </li>
  )
}
```
(b) `app/src/features/explore/ExploreProgramPage.tsx` — the read-only detail (Follow arrives in PR 3): hero cover (`CoverImage variant="hero"`), `PageHeader` (eyebrow = creator name · meta line, title = program name), description paragraph, then the day list — mono gutter "DAG N" (sequence) or `Vecka {week} · {weekday name}` (weekly; reuse the weekday translation used by the athlete plan — `grep -rn "weekdayKey" app/src/lib/schedule.ts` and use `t(\`common:\${weekdayKey(d.weekday)}\`)` exactly as `PlanItemRow` does), each day row expandable (useState) to show the workout's rows: exercise name + `summarizePrescription(row.prescription)` (import from `@/lib/prescription`; verify export name with grep) + exercise description + `<img>`/`<video>` from `media.image_url`/`media.video_url` + external `video_url` link. Rest markers render label + `Badge` "Vila". 404 → `NotFoundPage` content pattern: `if (detail.isError) return <AppShell column="narrow"><EmptyState text={t('explore:detail.notFound')} action={<Link to="/utforska" className={buttonClass({ variant: 'ghost' })}>{t('explore:detail.back')}</Link>} /></AppShell>`.
(c) `app/src/App.tsx`: add above the `/konto` route (and extend the doc comment at lines 91–96 — `/utforska` is the third user-scoped exception):
```tsx
      <Route path="/utforska" element={<ProtectedRoute><ExplorePage /></ProtectedRoute>} />
      <Route path="/utforska/:programId" element={<ProtectedRoute><ExploreProgramPage /></ProtectedRoute>} />
```
(d) `nav-tree.ts`: `coachLeaves` gains `{ key: 'explore', label: t('nav.explore'), to: '/utforska' }` between `programs` and `athletes`; `trainLeaves` gains the same leaf after `programs`. `surfaceTabs` personal coach keys become `['home', 'workouts', 'programs', 'explore']`. Update `nav-tree.test.ts`: the exact-leaf assertions gain `'explore'`; the Task 4 personal test's tab expectation becomes `['home', 'workouts', 'programs', 'explore']`.
(e) Locales: `sv/common.json` + `en/common.json` `nav.explore`: "Utforska" / "Explore". New namespace files `sv/explore.json`:
```json
{
  "detail": {
    "back": "Till Utforska",
    "notFound": "Programmet finns inte längre — det kan ha avpublicerats.",
    "rest": "Vila"
  },
  "list": {
    "count_one": "{{count} program",
    "count_other": "{{count}} program",
    "empty": "Inga publika program ännu.",
    "filterCategory": "Kategori",
    "filterCreator": "Skapare",
    "search": "Sök",
    "searchPlaceholder": "Sök program …",
    "title": "Utforska"
  }
}
```
(fix the `count_one` interpolation braces to `{{count}}`), `en/explore.json` mirrored ("Explore", "No public programs yet.", …). Register in `locales/index.ts` (2 imports + 2 resources entries + `'explore'` in `ns`). `GLOSSARY.md` gains rows: `utforska → explore`, `publicera/dela offentligt → publish`, `utrymme/personligt utrymme → space/personal space`, `följa (ett publikt program) → follow`.

- [ ] **Step 3: Publish toggle + list entry points**

(a) `ProgramEditorPage.tsx` — a "Delning" section rendered with the other sections (NOT inside `metaSave`): local state `const [shareConfirm, setShareConfirm] = useState(false)` + `const [shareError, setShareError] = useState<string | null>(null)`; uses the existing `update` mutation (`useUpdateProgram`):
```tsx
      <section className="mt-10 max-w-[560px]">
        <p className="eyebrow eyebrow--faint mb-3">{t('programs:share.title')}</p>
        {program.visibility === 'public' ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-[0.95rem] text-muted leading-[1.65]">{t('programs:share.publicState')}</p>
            <Button variant="ghost" onClick={() => void onShare('private')} loading={update.isPending}>{t('programs:share.unpublish')}</Button>
          </div>
        ) : shareConfirm ? (
          <div className="space-y-3">
            <p className="text-[0.95rem] text-muted leading-[1.65]">{t('programs:share.confirmText')}</p>
            <div className="flex gap-3">
              <Button onClick={() => void onShare('public')} loading={update.isPending}>{t('programs:share.confirm')}</Button>
              <Button variant="ghost" onClick={() => setShareConfirm(false)}>{t('common:actions.cancel')}</Button>
            </div>
          </div>
        ) : (
          <Button variant="ghost" onClick={() => setShareConfirm(true)}>{t('programs:share.publish')}</Button>
        )}
        {shareError ? <p className="mt-2 text-[0.85rem] text-danger" role="alert">{shareError}</p> : null}
      </section>
```
```tsx
  async function onShare(visibility: 'private' | 'public') {
    setShareError(null)
    try {
      await update.mutateAsync({ visibility })
      setShareConfirm(false)
    } catch (err) {
      setShareError(err instanceof ApiError && err.code === 'empty_program' ? t('programs:share.emptyError') : apiErrorText(err))
    }
  }
```
(NOTE: the confirm button is `variant` primary by default — the page's ONE green; verify no other primary renders simultaneously on the edit page — the header actions are ghost, so this is fine. If `update` autosave-collides, `metaSave` never sends `visibility` — it is not in `ProgramFormValues` — so there is no clobber path.)
`sv/programs.json` gains (en mirrored):
```json
  "share": {
    "confirm": "Publicera",
    "confirmText": "Alla med konto kan se programmets innehåll: dagar, pass, övningar och media. Du kan sluta dela när som helst.",
    "emptyError": "Programmet behöver minst en dag innan det kan delas.",
    "publicState": "Programmet är publikt — alla med konto kan se det under Utforska.",
    "publish": "Dela offentligt",
    "title": "Delning",
    "unpublish": "Sluta dela"
  }
```
(b) `ProgramsPage.tsx` — above the filter block, the pair (uses `href` already in scope):
```tsx
      <nav aria-label={t('programs:list.surfaces')} className="mb-6 inline-flex rounded border border-line p-[2px] text-[0.85rem] font-medium">
        <span aria-current="page" className="rounded-sm bg-ink px-[0.85em] py-[0.45em] text-paper">{t('programs:list.mine')}</span>
        <Link to="/utforska" className="px-[0.85em] py-[0.45em] text-muted transition-colors duration-250 hover:text-ink">{t('common:nav.explore')}</Link>
      </nav>
```
and a `Badge` on the row/card when `p.visibility === 'public'`: `<Badge variant="accent">{t('programs:list.publicBadge')}</Badge>` (keys `list.mine` "Mina program", `list.surfaces` "Programytor", `list.publicBadge` "Publikt" + en mirror).
(c) `TrainProgramsPage.tsx` — under the list, a quiet link: `<p className="mt-8"><Link to="/utforska" className="link-arrow">{t('explore:list.title')}</Link></p>` (add `'explore'` to that page's `useTranslation` array).

- [ ] **Step 4: App test**

Create `app/src/features/explore/ExplorePage.test.tsx`:
```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../locales'

let items: unknown[] = []
vi.mock('@/hooks/useExplore', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useExplorePrograms: () => ({ data: items, isLoading: false, isError: false }),
}))
vi.mock('@/hooks/useOrganizations', () => ({ useOrganizations: () => ({ data: [], isLoading: false }) }))
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, loading: false, signOut: vi.fn() }), roleLanding: () => '/' }))
vi.mock('@/lib/org-context', () => ({ useOptionalActiveOrg: () => null }))

import { ExplorePage } from './ExplorePage'

describe('ExplorePage', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); items = [] })

  it('renders rows with creator + meta and filters by category chip', () => {
    items = [
      { id: 'p1', name: 'Basblock', description: null, category: 'Skidor', schedule_mode: 'sequence', length_weeks: null, day_count: 4, cover_url: null, creator: { org_id: 'o1', name: 'Finsk Sisu' } },
      { id: 'p2', name: 'Styrka', description: null, category: 'Gym', schedule_mode: 'weekly', length_weeks: 6, day_count: 12, cover_url: null, creator: { org_id: 'o2', name: 'Pia' } },
    ]
    render(<MemoryRouter><ExplorePage /></MemoryRouter>)
    const main = within(screen.getByRole('main'))
    expect(main.getByText('Basblock')).toBeTruthy()
    expect(main.getByText('Finsk Sisu')).toBeTruthy()
    fireEvent.click(main.getByRole('button', { name: 'Skidor' }))
    expect(main.queryByText('Styrka')).toBeNull()
    expect(main.getByText('Basblock')).toBeTruthy()
  })

  it('empty state without programs', () => {
    render(<MemoryRouter><ExplorePage /></MemoryRouter>)
    expect(screen.getByText('Inga publika program ännu.')).toBeTruthy()
  })
})
```

- [ ] **Step 5: Run + commit**

Run: `npm run test:app && npm run typecheck && npx vitest run`
Expected: ALL PASS (locale parity included).
```bash
git add app/src
git commit -m "feat(app): /utforska explore surface + publish toggle + nav entries"
```

### Task 10: PR 2 — docs, gate report, security queue, PR

**Files:**
- Modify: `PENDING-SECURITY-REVIEW.md` (JT-F011 + row + gate report), `ARCHITECTURE_PRD.md` (explore domain + tables + pages + keys), `docs/DOMAIN-MODEL.md` (§3.3 visibility/provenance + new explore section), `CLAUDE.md` (URL exceptions + frontend-data-access media exception + invariants), `app/FRONTEND.md` (page recipe exception + hooks), `docs/ROADMAP.md` (slice status)

- [ ] **Step 1: Security queue**

`PENDING-SECURITY-REVIEW.md`:
- New Open finding: `| JT-F011 | Medium (abuse/moderation, no data exposure) | logged in, no relation to any org | server/explore/, programs.visibility | Publishing is self-service with NO platform moderation: any account can publish any content (name/description/media) to every signed-in user, and there is no admin unpublish, no reporting, no rate limit on publishes. Interim manual check: emergency unpublish = service-role SQL (\`UPDATE programs SET visibility='private' WHERE id=…\`) documented here; the recorded follow-up is a G9 platform-admin unpublish surface + a report/flag path before any public marketing push. | Open | Erik / 2026-08-28 |`
- Update the ID list line to `… JT-F011` and add the "Waiting for review" row for `work/public-programs-2 (PR 2)` — 🔴 tenant (FIRST read-without-membership class) + migration.
- Gate report block:
```
Gate report — publish + explore (PR 2)
G1 ✅ /api/explore/* behind authMiddleware (401 tested).
G2 ✅ deliberate documented exception: signed-in + visibility='public' replaces membership, single-sourced in server/explore/read.ts; org-scoped routes unchanged (outsider still 403 — tested).
G3 ✅ closure re-binds every reachable row to the program's org (workout.org_id / exercise.org_id re-checked; dead/foreign DROPPED — tested); detail id must be a live public program in a live org, else uniform 404.
G4 ✅ publish = owner|coach PATCH (athlete 403 tested); explore has no mutation.
G5 ✅ visibility on PATCH_WRITABLE_FIELDS only (create refuses; unit-tested); source_*_id server-owned, in NO allow-list.
G6 N/A — no athlete-owned rows readable or writable through explore.
G7 N/A.
G8 ✅ DTOs are allow-list-exact (key-set tested), no storage paths (tested), signed URLs 1 h, fixed error strings, hostile q escaped.
G9 ⚠ recorded — no platform moderation/admin unpublish yet: JT-F011 (interim service-role SQL manual check).
DoD tests: happy-path list/detail/filters, publish authorization, uniform-404 probes, soft-delete closure regressions, creator naming both org kinds, unpublish immediacy.
```

- [ ] **Step 2: Docs**

- `CLAUDE.md`: URL-scoped routing exception list gains `/utforska` (user-scoped, signed-in); the media exception paragraph gains "explore detail embeds signed URLs for published content via `server/explore/` after G1"; Domain Invariants gains "**Published content is read ONLY through `server/explore/`** — fail-closed closure, no second public read path."
- `docs/DOMAIN-MODEL.md`: §3.3 programs table gains `visibility` + `source_program_id` rows (and workouts/exercises their `source_*` rows in §3.1/3.2); new subsection "§2.1 Public programs (2026-08-28)" describing publish semantics + the closure + the copy-on-follow model (D1).
- `ARCHITECTURE_PRD.md`: §2 new `explore/` row (mounted `/api/explore`, status ✅); §3 programs row gains `visibility` + provenance columns + migration `20260828000018`; §4.1 gains the `/utforska` + `/utforska/:programId` rows (hooks → endpoints); §5 query keys gains `qk.explore`/`qk.exploreProgram`; coach programs page row gains the pair + publish section.
- `app/FRONTEND.md`: hooks table gains `useExplore`; "Adding a new page" gets a note that user-scoped pages (`/konto`, `/utforska`) skip steps 3–4's org parts; New-user flows mention Utforska.
- `docs/ROADMAP.md`: PR 2 slice row status.

- [ ] **Step 3: Full suite + PR**

Run: `npx vitest run && npm run test:app && npm run typecheck && npx vite build`
Expected: ALL PASS.
```bash
git add -A && git commit -m "docs(explore): gate report, JT-F011 moderation gap, PRD/domain-model/frontend updates"
git push -u origin work/public-programs-2
gh pr create --base work/public-programs --title "feat: publish + explore (PR 2/3)" --body "$(cat <<'EOF'
Publish + the /utforska explore surface per the approved spec §2 (PR 2 of 3, stacked on PR 1).

- migration 20260828000018: programs.visibility + source_*_id provenance columns + indexes
- publish/unpublish through the ONE program PATCH engine (owner|coach, >= 1 day, 400 empty_program)
- server/explore/ — the ONE fail-closed read-without-membership engine (allow-list DTOs, closure re-binding, signed media URLs)
- /utforska list (search + category/creator chips) + detail; nav entries in both groups; "Mina program | Utforska" pair; "Dela offentligt" editor section (explicit confirm, never autosaved)
- security: JT-F011 (no moderation surface — interim service-role unpublish) recorded; gate report in PENDING-SECURITY-REVIEW.md

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
gh pr checks --watch
```
Expected: green. **Do not merge** — Erik reviews visuals first.

---

# PR 3 — Follow = deep copy + self-assign (branch `work/public-programs-3`, base PR 2)

```bash
git checkout -b work/public-programs-3   # from work/public-programs-2
```

### Task 11: Migration `20260828000019_program_deep_copy.sql`

**Files:**
- Create: `supabase/migrations/20260828000019_program_deep_copy.sql`

**Interfaces:**
- Consumes: `assignment_create_with_plan(uuid, uuid, uuid, uuid, date, text)` (migration 0015), the `source_*_id` columns + UNIQUE dedupe indexes (0018).
- Produces: RPC `program_deep_copy(p_source_program_id uuid, p_org_id uuid, p_athlete_user_id uuid, p_start_date date) RETURNS jsonb` — `{ program_id, assignment_id, program_copied, copied_exercises: [{source_id, copy_id}], copied_workouts: [{source_id, copy_id}] }`; service_role-only; raises `invalid_source` (check_violation) or propagates `23505` (open assignment / concurrent-copy race).

- [ ] **Step 1: Write the migration**

```sql
-- 20260828000019_program_deep_copy.sql
-- Follow a public program (spec docs/superpowers/specs/2026-08-28-personal-space-public-programs-design.md §2.4).
-- ONE orchestration RPC (invoker-rights, service_role-only — the TS engine server/explore/follow.ts
-- validates and decides): re-checks the source is live+public inside the transaction, deep-copies
-- the LIVE closure (exercises → workouts + rows → program + days) into the target org with
-- source_*_id provenance, dedupes against existing live copies (the UNIQUE source indexes from
-- 0018 make the dedupe race-safe), then self-assigns via the SAME assignment_create_with_plan.
-- Any failure rolls the whole copy back. Media objects are NOT copied here (columns reset) —
-- the TS engine copies Storage objects best-effort after commit (rows are the record).

-- ── 1. program_deep_copy ────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.program_deep_copy(
  p_source_program_id uuid, p_org_id uuid, p_athlete_user_id uuid, p_start_date date
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_source public.programs%ROWTYPE;
  v_program_id uuid;
  v_program_copied boolean := false;
  v_assignment_id uuid;
  v_ex_pairs jsonb := '[]'::jsonb;
  v_w_pairs jsonb := '[]'::jsonb;
BEGIN
  -- the source must be a LIVE, PUBLIC program in a LIVE org (re-checked inside the transaction)
  SELECT p.* INTO v_source
    FROM public.programs p
    JOIN public.organizations o ON o.id = p.org_id AND o.deleted_at IS NULL
   WHERE p.id = p_source_program_id AND p.visibility = 'public' AND p.deleted_at IS NULL;
  IF v_source.id IS NULL THEN
    RAISE EXCEPTION 'invalid_source' USING ERRCODE = 'check_violation';
  END IF;

  -- dedupe: an existing live copy in the target org is reused as-is (spec: re-follow assigns
  -- the existing copy afresh; content is NOT re-synced)
  SELECT id INTO v_program_id
    FROM public.programs
   WHERE org_id = p_org_id AND source_program_id = p_source_program_id AND deleted_at IS NULL
   LIMIT 1;

  IF v_program_id IS NULL THEN
    v_program_copied := true;

    -- exercises: the live closure (live days → live workouts → rows → live exercises), minus
    -- those the target already holds a live copy of (cross-follow dedupe)
    WITH src AS (
      SELECT DISTINCT e.*
        FROM public.program_days d
        JOIN public.workouts w  ON w.id = d.workout_id AND w.deleted_at IS NULL AND w.org_id = v_source.org_id
        JOIN public.workout_exercises we ON we.workout_id = w.id
        JOIN public.exercises e ON e.id = we.exercise_id AND e.deleted_at IS NULL AND e.org_id = v_source.org_id
       WHERE d.program_id = v_source.id
    ), missing AS (
      SELECT s.* FROM src s
       WHERE NOT EXISTS (
         SELECT 1 FROM public.exercises t
          WHERE t.org_id = p_org_id AND t.source_exercise_id = s.id AND t.deleted_at IS NULL
       )
    ), ins AS (
      INSERT INTO public.exercises
        (org_id, slug, name, name_en, description, movement_pattern, primary_muscles, secondary_muscles,
         equipment, load_type, video_url, media, is_global, code, created_by, source_exercise_id)
      SELECT p_org_id,
             left(m.slug, 31) || '-' || left(replace(gen_random_uuid()::text, '-', ''), 8),
             m.name, m.name_en, m.description, m.movement_pattern, m.primary_muscles, m.secondary_muscles,
             m.equipment, m.load_type, m.video_url, '{}'::jsonb, false, m.code, p_athlete_user_id, m.id
        FROM missing m
      RETURNING id, source_exercise_id
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object('source_id', source_exercise_id, 'copy_id', id)), '[]'::jsonb)
      INTO v_ex_pairs FROM ins;

    -- workouts (same dedupe), covers reset — the TS engine copies objects after commit
    WITH src AS (
      SELECT DISTINCT w.*
        FROM public.program_days d
        JOIN public.workouts w ON w.id = d.workout_id AND w.deleted_at IS NULL AND w.org_id = v_source.org_id
       WHERE d.program_id = v_source.id
    ), missing AS (
      SELECT s.* FROM src s
       WHERE NOT EXISTS (
         SELECT 1 FROM public.workouts t
          WHERE t.org_id = p_org_id AND t.source_workout_id = s.id AND t.deleted_at IS NULL
       )
    ), ins AS (
      INSERT INTO public.workouts
        (org_id, slug, name, description, est_duration_min, tags, cover, created_by, source_workout_id)
      SELECT p_org_id,
             left(m.slug, 31) || '-' || left(replace(gen_random_uuid()::text, '-', ''), 8),
             m.name, m.description, m.est_duration_min, m.tags, NULL, p_athlete_user_id, m.id
        FROM missing m
      RETURNING id, source_workout_id
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object('source_id', source_workout_id, 'copy_id', id)), '[]'::jsonb)
      INTO v_w_pairs FROM ins;

    -- rows for the NEW workout copies only (a reused copy keeps its own rows); the exercise is
    -- remapped through provenance — every live source exercise now has exactly one live copy
    INSERT INTO public.workout_exercises (workout_id, exercise_id, position, superset_group, prescription, progression)
    SELECT (pair->>'copy_id')::uuid, tex.id, we.position, we.superset_group, we.prescription, we.progression
      FROM jsonb_array_elements(v_w_pairs) pair
      JOIN public.workout_exercises we ON we.workout_id = (pair->>'source_id')::uuid
      JOIN public.exercises se  ON se.id = we.exercise_id AND se.deleted_at IS NULL AND se.org_id = v_source.org_id
      JOIN public.exercises tex ON tex.org_id = p_org_id AND tex.source_exercise_id = se.id AND tex.deleted_at IS NULL;

    -- the program itself: name kept, fresh slug, always private, never a template
    INSERT INTO public.programs
      (org_id, slug, name, description, category, schedule_mode, length_weeks, is_template,
       visibility, created_by, source_program_id)
    VALUES
      (p_org_id,
       left(v_source.slug, 31) || '-' || left(replace(gen_random_uuid()::text, '-', ''), 8),
       v_source.name, v_source.description, v_source.category, v_source.schedule_mode, v_source.length_weeks,
       false, 'private', p_athlete_user_id, v_source.id)
    RETURNING id INTO v_program_id;

    -- days: live workouts remapped via provenance, rest markers as-is; sequence renumbered 1..N
    INSERT INTO public.program_days
      (program_id, workout_id, sequence_index, week_number, weekday, slot, label, notes, is_optional)
    SELECT v_program_id,
           tw.id,
           CASE WHEN v_source.schedule_mode = 'sequence'
                THEN (row_number() OVER (ORDER BY d.sequence_index))::integer END,
           d.week_number, d.weekday, d.slot, d.label, d.notes, d.is_optional
      FROM public.program_days d
      LEFT JOIN public.workouts sw ON sw.id = d.workout_id
      LEFT JOIN public.workouts tw ON tw.org_id = p_org_id AND tw.source_workout_id = sw.id AND tw.deleted_at IS NULL
     WHERE d.program_id = v_source.id
       AND (d.workout_id IS NULL OR (sw.deleted_at IS NULL AND sw.org_id = v_source.org_id AND tw.id IS NOT NULL));
  END IF;

  -- self-assign through the ONE engine (assignment + initial plan queue, same transaction).
  -- A 23505 here (one OPEN assignment per athlete/program) rolls everything back → TS: 409.
  v_assignment_id := public.assignment_create_with_plan(
    p_org_id, v_program_id, p_athlete_user_id, p_athlete_user_id, p_start_date, NULL);

  RETURN jsonb_build_object(
    'program_id', v_program_id,
    'assignment_id', v_assignment_id,
    'program_copied', v_program_copied,
    'copied_exercises', v_ex_pairs,
    'copied_workouts', v_w_pairs
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.program_deep_copy(uuid, uuid, uuid, date) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.program_deep_copy(uuid, uuid, uuid, date) TO service_role;
```

- [ ] **Step 2: Apply + lint + commit**

Run: `npx supabase migration up && npx supabase db lint --fail-on error`
```bash
git add supabase/migrations/20260828000019_program_deep_copy.sql
git commit -m "feat(db): program_deep_copy RPC — atomic follow (copy closure + self-assign)"
```

### Task 12: Server — the follow engine + route + media copy

**Files:**
- Create: `server/explore/follow.ts`
- Modify: `server/explore/routes.ts` (POST follow), `server/media/cover.ts` (`copyCover` gains `fromOrgId?`), `server/exercise/media.ts` (`copyExerciseMediaAcrossOrgs`)
- Test: `tests/integration/follow.test.ts`, `tests/security/explore-access.test.ts` (extend)

**Interfaces:**
- Consumes: RPC `program_deep_copy` (Task 11), `ensurePersonalOrg` (PR 1), `todayIso`/`isValidIsoDate` (`server/program-schedule/next.js`), `copyObject`/`removeObjects`/`MEDIA_KINDS` (`server/media/engine.js`), `mediaObjectPath`/`EXERCISE_MEDIA_BUCKET` (`server/exercise/media.js`).
- Produces: `POST /api/explore/programs/:programId/follow?date=` → `201 { org_id, program_id, assignment_id }` | `404 not_found` | `409 already_assigned` | `403 forbidden` (service bypass) | `500 follow_failed`; `copyCover(supabase, { owner, orgId, fromId, toId, fromOrgId? })`; `copyExerciseMediaAcrossOrgs(supabase, { fromOrgId, toOrgId, fromId, toId }): Promise<void>`.

- [ ] **Step 1: Write the failing integration test**

Create `tests/integration/follow.test.ts`:
```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { admin, api, apiUpload, createOrgAs, createTestUser, deleteOrg, deleteTestUser, listCoverObjects, listExerciseObjects, purgeOrgCovers, purgeOrgMedia, type TestUser } from '../helpers/users'
import { PNG_1X1 } from '../helpers/media'

/** Follow = deep copy into the personal space + self-assign, ONE transaction (spec §2.4). */
describe('follow a public program', () => {
  let creator: TestUser, follower: TestUser
  let orgId: string, personalOrgId: string
  let exerciseId: string, workoutId: string, programId: string
  const created: string[] = []
  const stamp = crypto.randomUUID().slice(0, 6)

  async function counts(org: string) {
    const [p, w, e] = await Promise.all([
      admin.from('programs').select('id', { count: 'exact', head: true }).eq('org_id', org).is('deleted_at', null),
      admin.from('workouts').select('id', { count: 'exact', head: true }).eq('org_id', org).is('deleted_at', null),
      admin.from('exercises').select('id', { count: 'exact', head: true }).eq('org_id', org).is('deleted_at', null),
    ])
    return { programs: p.count ?? 0, workouts: w.count ?? 0, exercises: e.count ?? 0 }
  }

  beforeAll(async () => {
    ;[creator, follower] = await Promise.all([createTestUser('fo-creator', 'Coach Cia'), createTestUser('fo-follower', 'Följaren Fia')])
    orgId = (await createOrgAs(creator, `Källa ${stamp}`)).id
    created.push(orgId)
    exerciseId = (((await (await api('POST', `/api/exercises/${orgId}`, creator.token, { name: `Frontböj ${stamp}`, description: 'Upprätt.' })).json()) as { id: string })).id
    expect((await apiUpload(`/api/exercises/${orgId}/${exerciseId}/media/image`, creator.token, PNG_1X1.slice().buffer as ArrayBuffer)).status).toBe(200)
    workoutId = (((await (await api('POST', `/api/workouts/${orgId}`, creator.token, {
      name: `Underkropp ${stamp}`, est_duration_min: 40,
      rows: [{ exercise_id: exerciseId, superset_group: 'A', prescription: { sets: [{ reps: 5, load: { kind: 'percent_rm', value: 80, rm_reps: 1 } }] } }],
    })).json()) as { id: string })).id
    expect((await apiUpload(`/api/workouts/${orgId}/${workoutId}/cover`, creator.token, PNG_1X1.slice().buffer as ArrayBuffer)).status).toBe(200)
    programId = (((await (await api('POST', `/api/programs/${orgId}`, creator.token, {
      name: `Vinterblock ${stamp}`, category: 'Skidor',
      days: [{ workout_id: workoutId }, { label: 'Vila' }, { workout_id: workoutId }],
    })).json()) as { id: string })).id
    expect((await api('PATCH', `/api/programs/${orgId}/${programId}`, creator.token, { visibility: 'public' })).status).toBe(200)
  })
  afterAll(async () => {
    for (const id of created) {
      await purgeOrgMedia(id)
      await purgeOrgCovers(id)
      await deleteOrg(id)
    }
    await Promise.all([creator, follower].map((u) => deleteTestUser(u.id)))
  })

  it('happy path: 201 → private copy with provenance + plan-backed assignment in the personal space', async () => {
    const res = await api('POST', `/api/explore/programs/${programId}/follow`, follower.token)
    expect(res.status).toBe(201)
    const r = (await res.json()) as { org_id: string; program_id: string; assignment_id: string }
    personalOrgId = r.org_id
    created.push(personalOrgId)

    const { data: org } = await admin.from('organizations').select('is_personal, created_by').eq('id', r.org_id).single()
    expect(org).toEqual({ is_personal: true, created_by: follower.id })

    const copy = (await (await api('GET', `/api/programs/${r.org_id}/${r.program_id}`, follower.token)).json()) as {
      name: string; visibility: string; category: string | null; days: Array<{ workout: { name: string } | null; label: string | null }>
    }
    expect(copy.name).toBe(`Vinterblock ${stamp}`)
    expect(copy.visibility).toBe('private')
    expect(copy.category).toBe('Skidor')
    expect(copy.days.length).toBe(3)
    expect(copy.days.filter((d) => d.workout).length).toBe(2)
    expect(copy.days[1]!.label).toBe('Vila')

    const { data: progRow } = await admin.from('programs').select('source_program_id').eq('id', r.program_id).single()
    expect(progRow!.source_program_id).toBe(programId)
    // ONE workout copy referenced by both days (dedupe within the follow)
    const c = await counts(r.org_id)
    expect(c).toEqual({ programs: 1, workouts: 1, exercises: 1 })

    const mine = (await (await api('GET', `/api/assignments/${r.org_id}/mine`, follower.token)).json()) as Array<{ id: string; program_id: string; status: string; plan: { next: { name?: string } | null } | null }>
    expect(mine.length).toBe(1)
    expect(mine[0]!.program_id).toBe(r.program_id)
    expect(mine[0]!.status).toBe('active')
    expect(mine[0]!.plan?.next).toBeTruthy()
  })

  it('media followed along: copied exercise answers signed URLs from the personal org paths; source untouched', async () => {
    const { data: exCopy } = await admin.from('exercises').select('id, media').eq('org_id', personalOrgId).eq('source_exercise_id', exerciseId).single()
    expect(exCopy).toBeTruthy()
    const media = (exCopy!.media ?? {}) as { image?: { path?: string } }
    expect(media.image?.path ?? '').toContain(`orgs/${personalOrgId}/`)
    const urls = (await (await api('GET', `/api/exercises/${personalOrgId}/${exCopy!.id}/media-urls`, follower.token)).json()) as { image: string | null }
    expect(urls.image).toBeTruthy()
    expect((await listExerciseObjects(orgId, exerciseId)).length).toBe(1)
    const { data: wCopy } = await admin.from('workouts').select('id, cover').eq('org_id', personalOrgId).eq('source_workout_id', workoutId).single()
    expect(((wCopy!.cover ?? {}) as { path?: string }).path ?? '').toContain(`orgs/${personalOrgId}/`)
    expect((await listCoverObjects(personalOrgId, 'workouts', wCopy!.id as string)).length).toBe(1)
  })

  it('re-follow with an OPEN assignment → 409 already_assigned, and nothing new is created', async () => {
    const before = await counts(personalOrgId)
    const res = await api('POST', `/api/explore/programs/${programId}/follow`, follower.token)
    expect(res.status).toBe(409)
    expect(((await res.json()) as { error: string }).error).toBe('already_assigned')
    expect(await counts(personalOrgId)).toEqual(before)
  })

  it('re-follow after cancel reuses the existing copy (dedupe) and assigns afresh', async () => {
    const mine = (await (await api('GET', `/api/assignments/${personalOrgId}/mine`, follower.token)).json()) as Array<{ id: string }>
    expect((await api('POST', `/api/assignments/${personalOrgId}/${mine[0]!.id}/cancel`, follower.token)).status).toBe(200)
    const before = await counts(personalOrgId)
    const res = await api('POST', `/api/explore/programs/${programId}/follow`, follower.token)
    expect(res.status).toBe(201)
    const r = (await res.json()) as { program_id: string }
    expect(await counts(personalOrgId)).toEqual(before)
    const again = (await (await api('GET', `/api/assignments/${personalOrgId}/mine`, follower.token)).json()) as Array<{ program_id: string; status: string }>
    expect(again.length).toBe(1)
    expect(again[0]!.program_id).toBe(r.program_id)
  })

  it('the follower owns the copy (may edit it); the creator sees nothing new', async () => {
    const { data: progRow } = await admin.from('programs').select('id').eq('org_id', personalOrgId).eq('source_program_id', programId).single()
    expect((await api('PATCH', `/api/programs/${personalOrgId}/${progRow!.id}`, follower.token, { name: 'Min variant' })).status).toBe(200)
    expect(await counts(orgId)).toEqual({ programs: 1, workouts: 1, exercises: 1 })
    expect((await api('GET', `/api/organizations/${personalOrgId}`, creator.token)).status).toBe(403)
    expect((await api('GET', `/api/sessions/${personalOrgId}`, creator.token)).status).toBe(403)
  })

  it('unknown / private / unauthenticated', async () => {
    expect((await api('POST', '/api/explore/programs/00000000-0000-0000-0000-000000000000/follow', follower.token)).status).toBe(404)
    const priv = (((await (await api('POST', `/api/programs/${orgId}`, creator.token, { name: `Priv ${stamp}`, days: [{ workout_id: workoutId }] })).json()) as { id: string })).id
    expect((await api('POST', `/api/explore/programs/${priv}/follow`, follower.token)).status).toBe(404)
    expect((await api('POST', `/api/explore/programs/${programId}/follow`, null)).status).toBe(401)
  })
})
```

- [ ] **Step 2: Run to confirm it fails, then implement**

Run: `npx vitest run tests/integration/follow.test.ts` → FAIL (404 route).

(a) `server/media/cover.ts` — cross-org copy support. `copyCover`'s input gains `fromOrgId?: string` and the source read uses it:
```ts
export async function copyCover(supabase: SupabaseClient, input: { owner: CoverOwner; orgId: string; fromId: string; toId: string; fromOrgId?: string }): Promise<MediaObject | null> {
  const { owner, orgId, fromId, toId } = input
  const source = await readCover(supabase, owner, input.fromOrgId ?? orgId, fromId)
```
(everything else in the function byte-identical — the new path is minted under `orgId`, the TARGET org.)

(b) `server/exercise/media.ts` — append:
```ts
/**
 * Follow support (spec 2026-08-28 §2.4.5): duplicate a source exercise's uploaded objects into
 * the copy's own org paths and merge them via the SAME exercise_set_media RPC. Best effort —
 * every failure logs and continues (rows are the record, media is convenience); never throws.
 */
export async function copyExerciseMediaAcrossOrgs(
  supabase: SupabaseClient,
  p: { fromOrgId: string; toOrgId: string; fromId: string; toId: string },
): Promise<void> {
  const { data, error } = await supabase.from('exercises').select('media').eq('id', p.fromId).eq('org_id', p.fromOrgId).maybeSingle()
  if (error || !data) {
    console.warn('[exercise-media] copy source read failed', error?.message)
    return
  }
  const media = ((data as { media: ExerciseMedia | null }).media ?? {}) as ExerciseMedia
  for (const kind of MEDIA_KINDS) {
    const obj = media[kind]
    if (!obj?.path) continue
    const dot = obj.path.lastIndexOf('.')
    const ext = dot > 0 ? obj.path.slice(dot + 1) : kind === 'image' ? 'jpg' : 'mp4'
    const path = mediaObjectPath(p.toOrgId, p.toId, kind, ext)
    if (!(await copyObject(supabase, EXERCISE_MEDIA_BUCKET, obj.path, path))) continue
    const object: MediaObject = { path, mime: obj.mime, size_bytes: obj.size_bytes }
    const { error: setErr } = await supabase.rpc('exercise_set_media', { p_exercise_id: p.toId, p_org_id: p.toOrgId, p_kind: kind, p_object: object })
    if (setErr) {
      console.warn('[exercise-media] copy merge failed', setErr.message)
      await removeObjects(supabase, EXERCISE_MEDIA_BUCKET, [path])
    }
  }
}
```
(`copyObject` joins the existing import from `../media/engine.js`.)

(c) Create `server/explore/follow.ts`:
```ts
/**
 * Follow = deep copy + self-assign, one tap (spec 2026-08-28 §2.4). The TS engine validates and
 * decides; the RPC program_deep_copy does the mechanical row duplication + the assignment in ONE
 * transaction. The copy ALWAYS lands in the caller's personal space. Storage objects are copied
 * best-effort AFTER commit — a media failure logs and continues. The creator is never notified
 * and never sees the follower.
 */
import type { Context } from 'hono'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ensurePersonalOrg } from '../organization/personal.js'
import { isValidIsoDate, todayIso } from '../program-schedule/next.js'
import { copyCover } from '../media/cover.js'
import { copyExerciseMediaAcrossOrgs } from '../exercise/media.js'

const UNIQUE_VIOLATION = '23505'

interface CopyPair { source_id: string; copy_id: string }
interface DeepCopyResult {
  program_id: string
  assignment_id: string
  program_copied: boolean
  copied_exercises: CopyPair[]
  copied_workouts: CopyPair[]
}

export type FollowResult =
  | { ok: true; org_id: string; program_id: string; assignment_id: string }
  | { ok: false; status: 403 | 404 | 409 | 500; error: string }

export async function followProgram(
  supabase: SupabaseClient,
  c: Context,
  userId: string | null,
  programId: string,
  date: string | null,
): Promise<FollowResult> {
  if (!userId) return { ok: false, status: 403, error: 'forbidden' } // the local service bypass has no self

  // Pre-bind for a clean uniform 404 (the RPC re-checks inside the transaction — G3).
  const { data: source, error: srcErr } = await supabase
    .from('programs')
    .select('id, org_id, org:organizations!inner(deleted_at)')
    .eq('id', programId)
    .eq('visibility', 'public')
    .is('deleted_at', null)
    .is('org.deleted_at', null)
    .maybeSingle()
  if (srcErr) {
    console.error('[follow] source read failed', srcErr.message)
    return { ok: false, status: 500, error: 'follow_failed' }
  }
  if (!source) return { ok: false, status: 404, error: 'not_found' }

  const personal = await ensurePersonalOrg(supabase, c, userId)
  if (!personal.ok) return { ok: false, status: 500, error: 'follow_failed' }

  const params = {
    p_source_program_id: programId,
    p_org_id: personal.org.id,
    p_athlete_user_id: userId,
    p_start_date: date && isValidIsoDate(date) ? date : todayIso(),
  }
  let { data, error } = await supabase.rpc('program_deep_copy', params)
  if (error && error.code === UNIQUE_VIOLATION) {
    // Either the one-open assignment (the common re-follow) or a lost concurrent-copy race.
    // ONE retry disambiguates: a raced copy now dedupes and succeeds; an open assignment
    // conflicts again → 409.
    ;({ data, error } = await supabase.rpc('program_deep_copy', params))
  }
  if (error || !data) {
    if (error?.code === UNIQUE_VIOLATION || (error?.message ?? '').includes('duplicate key')) return { ok: false, status: 409, error: 'already_assigned' }
    if ((error?.message ?? '').includes('invalid_source')) return { ok: false, status: 404, error: 'not_found' }
    console.error('[follow] deep copy failed', error?.message)
    return { ok: false, status: 500, error: 'follow_failed' }
  }
  const r = data as unknown as DeepCopyResult

  // Best-effort media copy after commit (rows are the record, media is convenience).
  for (const pair of r.copied_exercises ?? []) {
    await copyExerciseMediaAcrossOrgs(supabase, { fromOrgId: source.org_id, toOrgId: personal.org.id, fromId: pair.source_id, toId: pair.copy_id })
  }
  for (const pair of r.copied_workouts ?? []) {
    await copyCover(supabase, { owner: 'workout', orgId: personal.org.id, fromOrgId: source.org_id, fromId: pair.source_id, toId: pair.copy_id })
  }
  if (r.program_copied) {
    await copyCover(supabase, { owner: 'program', orgId: personal.org.id, fromOrgId: source.org_id, fromId: programId, toId: r.program_id })
  }

  return { ok: true, org_id: personal.org.id, program_id: r.program_id, assignment_id: r.assignment_id }
}
```

(d) `server/explore/routes.ts` — add below the GET routes (import `followProgram`):
```ts
  // G1 + person (no service bypass); the copy lands in the CALLER's personal space only (G4/G6
  // by construction — no client-supplied target org, athlete = caller, assigned_by = caller).
  app.post('/programs/:programId/follow', async (c) => {
    const r = await followProgram(supabase, c, c.get('userId'), c.req.param('programId'), c.req.query('date') ?? null)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ org_id: r.org_id, program_id: r.program_id, assignment_id: r.assignment_id }, 201)
  })
```
(Update the routes.ts header comment: PR 3 note replaced by the follow line.)

- [ ] **Step 3: Extend the security file**

`tests/security/explore-access.test.ts` — add:
```ts
  it('follow: 401 unauthenticated, uniform 404 on private/unknown, and the creator never reaches the copy', async () => {
    expect((await api('POST', `/api/explore/programs/${programId}/follow`, null)).status).toBe(401)
    expect((await api('POST', '/api/explore/programs/00000000-0000-0000-0000-000000000000/follow', outsider.token)).status).toBe(404)
    const followRes = await api('POST', `/api/explore/programs/${programId}/follow`, outsider.token)
    expect(followRes.status).toBe(201)
    const r = (await followRes.json()) as { org_id: string; program_id: string }
    created.push(r.org_id)
    // cross-org denial BOTH directions: the creator is no member of the follower's space
    expect((await api('GET', `/api/organizations/${r.org_id}`, owner.token)).status).toBe(403)
    expect((await api('GET', `/api/programs/${r.org_id}/${r.program_id}`, owner.token)).status).toBe(403)
    expect((await api('GET', `/api/sessions/${r.org_id}`, owner.token)).status).toBe(403)
    expect((await api('GET', `/api/assignments/${r.org_id}`, owner.token)).status).toBe(403)
  })
```

- [ ] **Step 4: Run everything + commit**

Run: `npx vitest run tests/integration/follow.test.ts tests/security/explore-access.test.ts && npx vitest run && npm run typecheck`
Expected: ALL PASS.
```bash
git add server tests
git commit -m "feat(server): follow engine — deep copy + self-assign + best-effort media copy"
```

### Task 13: Frontend — the Follow button + welcome-card Utforska path

**Files:**
- Modify: `app/src/hooks/useExplore.ts` (`useFollowProgram`), `app/src/features/explore/ExploreProgramPage.tsx` (the button), `app/src/features/coach/home/CoachHomePage.tsx` (Utforska path — completes spec §1.3's three paths), `app/src/locales/sv/explore.json` + `en/explore.json` + `sv/org.json` + `en/org.json` (keys), `app/src/features/coach/home/CoachHomePage.test.tsx` (extend)
- Test: `app/src/features/explore/ExploreProgramPage.test.tsx`

**Interfaces:**
- Consumes: `POST /api/explore/programs/:programId/follow` (Task 12), `localToday` (`@/hooks/useAssignments`), `qk.assignmentsRoot`, `useOrganizations` (personal-org lookup for the 409 link).
- Produces: `useFollowProgram()` mutation; the ONE primary on the explore detail ("Följ programmet") navigating to `/o/<org_id>/train`.

- [ ] **Step 1: Hook**

Append to `app/src/hooks/useExplore.ts`:
```ts
export interface FollowResponse { org_id: string; program_id: string; assignment_id: string }

/** Follow = deep copy into MY personal space + self-assign (spec §2.4). Invalidates the personal org's assignment tree + the org list (the space may have been created just now). */
export function useFollowProgram() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (programId: string) => apiJson<FollowResponse>(`/api/explore/programs/${programId}/follow?date=${localToday()}`, { method: 'POST' }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: qk.assignmentsRoot(r.org_id) })
      void qc.invalidateQueries({ queryKey: qk.orgs() })
    },
  })
}
```
(add `useMutation`, `useQueryClient` and `localToday` imports.)

- [ ] **Step 2: The button on `ExploreProgramPage`**

Under the `PageHeader` (the screen's ONE green, athlete-sized):
```tsx
  const follow = useFollowProgram()
  const navigate = useNavigate()
  const orgs = useOrganizations()
  const personalOrg = (orgs.data ?? []).find((o) => o.is_personal) ?? null
  const [followError, setFollowError] = useState<ReactNode | null>(null)

  async function onFollow() {
    setFollowError(null)
    try {
      const r = await follow.mutateAsync(programId!)
      navigate(`/o/${r.org_id}/train`)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'already_assigned') {
        setFollowError(
          <>
            {t('explore:detail.alreadyFollowing')}{' '}
            {personalOrg ? <Link to={`/o/${personalOrg.id}/train`} className="link-arrow">{t('explore:detail.goToToday')}</Link> : null}
          </>,
        )
      } else {
        setFollowError(apiErrorText(err))
      }
    }
  }
```
```tsx
      <div className="mt-6 max-w-[420px]">
        <Button size="athlete" onClick={() => void onFollow()} loading={follow.isPending}>{t('explore:detail.follow')}</Button>
        {followError ? <p className="mt-2 text-[0.9rem] text-danger" role="alert">{followError}</p> : null}
      </div>
```
Keys (`sv/explore.json` + en mirror): `detail.follow` "Följ programmet" / "Follow this program", `detail.alreadyFollowing` "Du följer redan det här programmet." / "You are already following this program.", `detail.goToToday` "Till Idag" / "To Today", `detail.followLead` "Programmet kopieras till ditt utrymme — skaparen ser aldrig din träning." / "The program is copied into your space — the creator never sees your training." (render `followLead` as a muted line under the button).

- [ ] **Step 3: Welcome-card Utforska path (spec §1.3's first path)**

In `CoachHomePage.tsx`'s welcome card, ABOVE the follow section:
```tsx
            <div>
              <p className="eyebrow eyebrow--faint mb-2">{t('welcomeCard.exploreTitle')}</p>
              <Link to="/utforska" className={buttonClass({ variant: 'ghost' })}>{t('welcomeCard.exploreAction')}</Link>
            </div>
```
Keys: `welcomeCard.exploreTitle` "Hitta ett program" / "Find a program", `welcomeCard.exploreAction` "Utforska program" / "Explore programs". Extend `CoachHomePage.test.tsx`:
```tsx
    expect(screen.getByRole('link', { name: 'Utforska program' }).getAttribute('href')).toBe('/utforska')
```

- [ ] **Step 4: App test for the detail page**

Create `app/src/features/explore/ExploreProgramPage.test.tsx` mocking `useExploreProgram` (one sequence day with one row) + `useFollowProgram` (`mutateAsync` resolving `{ org_id: 'po1', program_id: 'p9', assignment_id: 'a1' }`), the same auth/org-context/organizations mocks as `ExplorePage.test.tsx`, `MemoryRouter initialEntries={['/utforska/p1']}` with a `/o/:orgId/*` probe route; assert: program name renders, the workout name + exercise name render, clicking "Följ programmet" navigates to `/o/po1/train`; with `mutateAsync` rejecting `new ApiError(409, 'already_assigned')` the message "Du följer redan det här programmet." renders and location stays.

- [ ] **Step 5: Run + commit**

Run: `npm run test:app && npm run typecheck`
```bash
git add app/src
git commit -m "feat(app): follow button on /utforska + welcome-card explore path"
```

### Task 14: PR 3 — docs, gate report, PR + final verification

**Files:**
- Modify: `PENDING-SECURITY-REVIEW.md` (row + gate report), `ARCHITECTURE_PRD.md` (follow route + RPC + hooks), `docs/DOMAIN-MODEL.md` (the copy model D1 under the explore section; provenance semantics), `docs/ROADMAP.md` (slice status), `app/FRONTEND.md` (hook row), `CLAUDE.md` (invariants: copy always lands in the personal space; ONE deep-copy RPC)

- [ ] **Step 1: Gate report + row**

`PENDING-SECURITY-REVIEW.md` — "Waiting for review" row for `work/public-programs-3 (PR 3)` (🔴 tenant — cross-org COPY path + new RPC writing 5 tables; athlete-owned assignment) and:
```
Gate report — follow (PR 3)
G1 ✅ POST /api/explore/programs/:id/follow behind the wall; the local service bypass is refused 403 (no self).
G2 ✅ target org = the caller's OWN personal space via ensurePersonalOrg — never a client-supplied org id.
G3 ✅ source re-bound live+public+live-org in TS AND re-checked inside the RPC transaction; the copy closure joins every child to the SOURCE org and remaps through provenance only.
G4 ✅ the caller writes only into their own personal org (owner there by construction); no role bypass — the RPC is service_role-only, EXECUTE revoked from clients.
G5 ✅ no client fields reach the copy: the RPC writes fixed column sets; source_*_id server-owned; date param validated (isValidIsoDate) before the cast.
G6 ✅ assignment athlete = caller, assigned_by = caller (self-scope by construction; tested).
G7 N/A.
G8 ✅ fixed error strings (not_found/already_assigned/follow_failed); media copied into the TARGET org's paths (never a cross-org path left in a row — copy resets media/cover, post-commit copy re-points); best-effort failures logged server-side only.
G9 N/A beyond JT-F011 (already recorded in PR 2).
Invariants: ONE transaction (RPC) — any failure leaves nothing (tested: 409 leaves counts unchanged); dedupe by UNIQUE source indexes (race-safe, one retry in TS); re-follow semantics per spec (open → 409; terminal → fresh assignment on the SAME copy); creator sees nothing (cross-org denial both directions tested).
DoD tests: happy path, authorization (401/403), cross-org denial both directions, athlete-self-scope by construction + probes, atomicity/dedupe regressions, media path assertions.
```

- [ ] **Step 2: Docs**

- `ARCHITECTURE_PRD.md`: explore row gains `follow.ts` + the POST route; §3 RPC list gains `program_deep_copy`; §4 explore detail row gains the Follow button; FRONTEND hook row `useFollowProgram`.
- `docs/DOMAIN-MODEL.md`: the explore section gains the D1 copy model (frozen at fetch, creator never sees the follower, provenance columns enable later update-tracking — out of scope).
- `CLAUDE.md` Domain Invariants: "**Following a public program deep-copies it into the follower's personal space** through the ONE RPC `program_deep_copy` — never membership in the creator's org, never a second copy path."
- `docs/ROADMAP.md`: PR 3 slice status.

- [ ] **Step 3: Full verification + PR**

Run: `npx vitest run && npm run test:app && npm run typecheck && npx vite build`
Expected: ALL PASS.
```bash
git add -A && git commit -m "docs(follow): gate report + PRD/domain-model/roadmap updates"
git push -u origin work/public-programs-3
gh pr create --base work/public-programs-2 --title "feat: follow public programs — deep copy + self-assign (PR 3/3)" --body "$(cat <<'EOF'
Follow per the approved spec §2.4 (PR 3 of 3, stacked on PR 2).

- migration 20260828000019: program_deep_copy RPC — atomic closure copy (exercises → workouts + rows → program + days, provenance + dedupe) + self-assign via assignment_create_with_plan
- server/explore/follow.ts + POST /api/explore/programs/:id/follow (403/404/409/500 mapped; one dedupe-race retry)
- best-effort media copy AFTER commit into the personal org's own paths (copyCover fromOrgId + copyExerciseMediaAcrossOrgs)
- Follow button on /utforska/:id (navigates to the personal Idag; 409 links there) + the welcome card's Utforska path
- gate report + docs

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
gh pr checks --watch
```
Expected: green. **Do not merge** — Erik reviews visuals first.

- [ ] **Step 4: Local demo for Erik**

```bash
lsof -ti :5195 | xargs kill -9 2>/dev/null
cd /Users/erikwennberg/Desktop/jt-public-programs && nohup npx vite --port 5195 > /tmp/jt-public-programs-dev.log 2>&1 &
sleep 5
curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:5195/            # expect 200
curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:5195/api/health  # expect 200
```
Then screenshot (Chrome automation) the key surfaces for Erik's review: signup→personal landing, the welcome card, `/utforska` list + detail, the publish section, a follow round-trip landing on Idag.

---

# Self-review notes (spec coverage)

- Spec §1.1 schema → Task 1. §1.2 engine/route → Task 2 (route name deviation recorded in Global Constraints). §1.3 UX → Tasks 3–4 (welcome card's third path completes in Task 13; auto-forward implements "land directly" for ALL entry paths including mail-confirm, with the explicit-picker escape for multi-org and menu access).
- Spec §2.1 publish → Tasks 6–7 (+ toggle Task 9). §2.2 explore surface → Tasks 8–9. §2.3 closure engine → Task 8. §2.4 follow → Tasks 11–13 (media §2.4.5 = reset-in-RPC + post-commit copy; response §2.4.6 exact).
- Spec §3 gates → the three gate reports (Tasks 5, 10, 14). §4 testing list → personal-org tests (Task 2/5), publish/explore tests (Task 8), follow tests (Task 12); the §4 regression "multi-program Idag renders one card per assignment" is existing behavior covered by `TrainHomePage` rendering `list.map` — no new test needed (verified in exploration; the follow happy path asserts the assignment appears in `/mine`).
- Spec §5 docs list → Tasks 5, 10, 14. §6 out-of-scope respected (no update tracking, no logged-out explore, no follower lists, no moderation UI beyond JT-F011's record).
- Type consistency: `OrgRow.is_personal` (Task 2) ↔ `Org`/`OrgSummary.is_personal` (Task 3) ↔ `NavOrgRef.is_personal` (Task 4); `ProgramVisibility` (Task 7) ↔ `Program.visibility` (Task 9); `ExploreProgramSummaryDto` (Task 8) ↔ `ExploreProgramSummary` (Task 9); `FollowResult`/`FollowResponse` (Tasks 12/13); `CopyPair` snake_case matches the RPC's `jsonb_build_object('source_id', …, 'copy_id', …)`.
