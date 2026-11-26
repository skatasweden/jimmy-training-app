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

/** The id of the person's live personal space, or null (none yet / a DB error). */
export async function personalOrgId(supabase: SupabaseClient, userId: string): Promise<string | null> {
  const org = await readPersonalOrg(supabase, userId)
  return org ? org.id : null
}

export async function ensurePersonalOrg(supabase: SupabaseClient, c: Context, userId: string): Promise<EnsurePersonalOrgResult> {
  const existing = await readPersonalOrg(supabase, userId)
  if (existing === undefined) return { ok: false, status: 500, error: 'personal_org_failed' }
  if (existing) return { ok: true, org: existing, created: false }

  const { data: profile } = await supabase.from('user_profiles').select('display_name, email').eq('id', userId).maybeSingle()
  const display = (profile?.display_name ?? '').trim().slice(0, ORG_NAME_MAX).trim()
  const emailLocal = ((profile?.email ?? '').split('@')[0] ?? '').trim().slice(0, ORG_NAME_MAX).trim()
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
