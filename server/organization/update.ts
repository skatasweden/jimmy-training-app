/**
 * Update an organization — the G5 reference implementation for this project: a POSITIVE
 * allow-list (WRITABLE_FIELDS) copied through pickAllowed(); everything else in the body is
 * dropped silently, server-owned columns (slug, created_by, deleted_at) can never be written here.
 */
import type { Context } from 'hono'
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { logUserEvent } from '../user/events.js'
import { isJoinMode, normalizeOrgName, ORG_COLUMNS, type OrgRow } from './create.js'

export const WRITABLE_FIELDS = ['name', 'join_mode'] as const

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
  if ('join_mode' in updates && !isJoinMode(updates.join_mode)) return { ok: false, status: 400, error: 'invalid_join_mode' }
  if (Object.keys(updates).length === 0) return { ok: false, status: 400, error: 'no_valid_fields' }

  const { data: before } = await supabase.from('organizations').select(ORG_COLUMNS).eq('id', orgId).is('deleted_at', null).maybeSingle()
  if (!before) return { ok: false, status: 404, error: 'not_found' }
  // A personal org can never be opened (spec 2026-08-28 §1.1) — the DB CHECK backs this.
  if ('join_mode' in updates && (before as OrgRow).is_personal) return { ok: false, status: 400, error: 'personal_org' }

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
