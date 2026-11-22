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
  /** Set by requireBoundOwnedObject: the owner (athlete_user_id) of the bound row. */
  objectOwnerId?: string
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
  const { data, error } = await supabase
    .from('organization_memberships')
    .select('role')
    .eq('org_id', orgId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) {
    console.warn('[org-access] checkMembership query failed', error.message)
    return null
  }
  return data && isMemberRole(data.role) ? data.role : null
}

/**
 * G3. The org-scoped object kinds that can be bound to a membership-checked org. Grows per slice
 * (exercise, workout, program, assignment, session, …). `organization` binds an org id to itself
 * so a body-supplied org id can be checked with the same primitive.
 */
export type ObjectKind = 'organization' | 'membership' | 'exercise' | 'workout' | 'program' | 'assignment' | 'session'

/**
 * `ownerColumn` marks athlete-owned kinds (G6): the user id column that must equal the caller for
 * a non-coach to see/act on the row (assignment, session). Favourites (slice 7b) have no kind:
 * they are keyed on the workout id (`requireBoundObject('workout')`) and self-only by construction.
 */
export const OBJECT_REGISTRY: Record<ObjectKind, { table: string; orgColumn: string; ownerColumn?: string; shared?: boolean }> = {
  organization: { table: 'organizations', orgColumn: 'id' },
  membership: { table: 'organization_memberships', orgColumn: 'org_id' },
  // The ONE shared exercise list (2026-11-22): a live exercise has org_id NULL and binds to every space.
  exercise: { table: 'exercises', orgColumn: 'org_id', shared: true },
  workout: { table: 'workouts', orgColumn: 'org_id' },
  program: { table: 'programs', orgColumn: 'org_id' },
  assignment: { table: 'program_assignments', orgColumn: 'org_id', ownerColumn: 'athlete_user_id' },
  session: { table: 'workout_sessions', orgColumn: 'org_id', ownerColumn: 'athlete_user_id' },
}

/** True iff the row exists AND belongs to `expectedOrgId`. Query error → false (fail closed). */
export async function assertBelongsToOrg(
  supabase: SupabaseClient,
  kind: ObjectKind,
  id: string,
  expectedOrgId: string,
): Promise<boolean> {
  const spec = OBJECT_REGISTRY[kind]
  const { data, error } = await supabase.from(spec.table).select(spec.orgColumn).eq('id', id).maybeSingle()
  if (error) {
    console.warn('[org-access] assertBelongsToOrg query failed', error.message)
    return false
  }
  if (!data) return false
  const owner = (data as unknown as Record<string, unknown>)[spec.orgColumn]
  return spec.shared ? owner === null : owner === expectedOrgId
}

/**
 * G3 as middleware: chain after requireMembership on routes with an object-id path param. The id
 * is bound to the membership-checked org through assertBelongsToOrg; a foreign or missing id gets
 * the uniform OBJECT denial (404) before any engine runs. Engines still re-filter by org_id — the
 * bind is the first lock, the query filter the second.
 */
export function requireBoundObject(supabase: SupabaseClient, kind: ObjectKind, paramName: string): MiddlewareHandler<Env> {
  return async (c, next) => {
    const id = c.req.param(paramName)
    const orgId = c.get('orgId')
    if (!id || !orgId || !(await assertBelongsToOrg(supabase, kind, id, orgId))) return objectDenied(c)
    await next()
  }
}

/**
 * G3 + G6 as ONE middleware for athlete-owned kinds (those with `ownerColumn` in the registry):
 * chain after requireMembership on routes with an object-id path param. The row must exist INSIDE
 * the membership-checked org (G3) AND the caller must be owner/coach OR the row's owner (G6);
 * anything else gets the uniform OBJECT denial (404) — another athlete's row does not exist from
 * your point of view. Sets `c.get('objectOwnerId')` for the handler. Local service bypass
 * (userId null) counts as coach.
 */
export function requireBoundOwnedObject(supabase: SupabaseClient, kind: ObjectKind, paramName: string): MiddlewareHandler<Env> {
  const spec = OBJECT_REGISTRY[kind]
  if (!spec.ownerColumn) throw new Error(`requireBoundOwnedObject: ${kind} has no ownerColumn`)
  const ownerColumn = spec.ownerColumn
  return async (c, next) => {
    const id = c.req.param(paramName)
    const orgId = c.get('orgId')
    if (!id || !orgId) return objectDenied(c)
    const { data, error } = await supabase.from(spec.table).select(`${spec.orgColumn}, ${ownerColumn}`).eq('id', id).maybeSingle()
    if (error) {
      console.warn('[org-access] requireBoundOwnedObject query failed', error.message)
      return objectDenied(c)
    }
    const row = data as unknown as Record<string, unknown> | null
    if (!row || row[spec.orgColumn] !== orgId) return objectDenied(c)
    const owner = String(row[ownerColumn] ?? '')
    const userId = c.get('userId')
    const role = c.get('memberRole')
    const isCoach = role === 'owner' || role === 'coach' || userId === null
    if (!isCoach && !(userId && owner.toLowerCase() === userId.toLowerCase())) return objectDenied(c)
    c.set('objectOwnerId', owner)
    await next()
  }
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
