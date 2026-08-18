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
