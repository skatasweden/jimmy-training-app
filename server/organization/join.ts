/**
 * Open organization + "Följ" (slice 2). Two engines:
 *   listOpenOrganizations(userId) — the open orgs the caller is NOT yet a member of (id/name/slug
 *     only: this is the one place a non-member reads anything about an org, so it stays minimal).
 *   joinOrganization(orgId, userId) — the ONLY self-service way into an org. Fail-closed: the org
 *     must exist, be live (deleted_at IS NULL) AND have join_mode = 'open'; then addMembership()
 *     writes the athlete row (idempotent — an existing member keeps their role).
 * There is no "join any org": join_mode is the gate, checked here in TS, never by the UI.
 */
import type { Context } from 'hono'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { MemberRole } from '../middleware/org-access.js'
import { addMembership } from './membership.js'

export interface OpenOrgSummary {
  id: string
  name: string
  slug: string
}

export type JoinResult =
  | { ok: true; role: MemberRole; created: boolean }
  | { ok: false; status: 403 | 404 | 500; error: string }

/** null on a query error (route answers 500). */
export async function listOpenOrganizations(supabase: SupabaseClient, userId: string): Promise<OpenOrgSummary[] | null> {
  const { data: mine, error: mErr } = await supabase.from('organization_memberships').select('org_id').eq('user_id', userId)
  if (mErr) return null
  const memberOf = new Set((mine ?? []).map((r) => r.org_id as string))
  const { data: orgs, error } = await supabase
    .from('organizations')
    .select('id, name, slug')
    .eq('join_mode', 'open')
    .is('deleted_at', null)
    .order('name')
  if (error) return null
  return (orgs ?? [])
    .filter((o) => !memberOf.has(o.id as string))
    .map((o) => ({ id: o.id as string, name: o.name as string, slug: o.slug as string }))
}

export async function joinOrganization(supabase: SupabaseClient, c: Context, orgId: string, userId: string): Promise<JoinResult> {
  const { data: org, error } = await supabase.from('organizations').select('id, join_mode').eq('id', orgId).is('deleted_at', null).maybeSingle()
  if (error) {
    console.error('[join] org read failed', error.message)
    return { ok: false, status: 500, error: 'join_failed' }
  }
  if (!org) return { ok: false, status: 404, error: 'not_found' }
  if (org.join_mode !== 'open') return { ok: false, status: 403, error: 'forbidden' }
  const r = await addMembership(supabase, c, { orgId, userId, role: 'athlete', source: 'join' })
  if (!r.ok) return { ok: false, status: r.status === 403 ? 403 : 500, error: r.status === 403 ? 'forbidden' : 'join_failed' }
  return { ok: true, role: r.role, created: r.created }
}
