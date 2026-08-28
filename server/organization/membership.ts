/**
 * addMembership() — THE one membership-creating engine. Every path that turns a user into a
 * member of an org calls this: self-join on an open org now (server/organization/join.ts),
 * invitation accept later (slice 2b), /api/v1 later. Owner-on-create is the single exception —
 * it is written atomically with the org inside the `create_organization_with_owner` RPC.
 *
 * Idempotent: a user who is already a member keeps their EXISTING role (a coach "joining" their
 * own open org is not downgraded to athlete) and no second row / second event is written.
 * The caller does the authorization (join_mode, invitation token, role gate); this function
 * only knows how to insert one row and log it.
 */
import type { Context } from 'hono'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isMemberRole, type MemberRole } from '../middleware/org-access.js'
import { logUserEvent } from '../user/events.js'

export type MembershipSource = 'join' | 'invite'

export type AddMembershipResult =
  | { ok: true; role: MemberRole; created: boolean }
  | { ok: false; status: 403 | 500; error: string }

const UNIQUE_VIOLATION = '23505'

export async function addMembership(
  supabase: SupabaseClient,
  c: Context,
  p: { orgId: string; userId: string; role: MemberRole; source: MembershipSource; invitedBy?: string | null },
): Promise<AddMembershipResult> {
  const { data: existing, error: readErr } = await supabase
    .from('organization_memberships')
    .select('role')
    .eq('org_id', p.orgId)
    .eq('user_id', p.userId)
    .maybeSingle()
  if (readErr) {
    console.error('[membership] read failed', readErr.message)
    return { ok: false, status: 500, error: 'membership_failed' }
  }
  if (existing && isMemberRole(existing.role)) return { ok: true, role: existing.role, created: false }

  // A personal org never gains a member beyond its creator (spec 2026-08-28 §1.1). Fail closed:
  // an unreadable org refuses too. The DB trigger memberships_personal_org_guard backs this.
  const { data: org, error: orgErr } = await supabase.from('organizations').select('is_personal').eq('id', p.orgId).maybeSingle()
  if (orgErr || !org) {
    console.error('[membership] org read failed', orgErr?.message)
    return { ok: false, status: 500, error: 'membership_failed' }
  }
  if (org.is_personal) return { ok: false, status: 403, error: 'personal_org' }

  const { error } = await supabase
    .from('organization_memberships')
    .insert({ org_id: p.orgId, user_id: p.userId, role: p.role, invited_by: p.invitedBy ?? null })
  if (error) {
    if (error.code === UNIQUE_VIOLATION) {
      // Lost a race with a concurrent join/accept — the row exists now; report it as existing.
      const { data: raced } = await supabase.from('organization_memberships').select('role').eq('org_id', p.orgId).eq('user_id', p.userId).maybeSingle()
      if (raced && isMemberRole(raced.role)) return { ok: true, role: raced.role, created: false }
    }
    console.error('[membership] insert failed', error.message)
    return { ok: false, status: 500, error: 'membership_failed' }
  }

  await logUserEvent(supabase, c, {
    userId: p.userId,
    performedBy: p.source === 'join' ? p.userId : (p.invitedBy ?? null),
    eventType: p.source === 'join' ? 'membership_joined' : 'membership_created',
    orgId: p.orgId,
    details: { role: p.role, source: p.source },
  })
  return { ok: true, role: p.role, created: true }
}
