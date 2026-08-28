/**
 * Create an organization — THE engine every write path uses (in-app now, /api/v1 later).
 * Validation + slug here (business logic in TS); the INSERT org + INSERT owner membership is one
 * transaction inside the RPC `create_organization_with_owner` (orchestration only).
 */
import type { Context } from 'hono'
import type { SupabaseClient } from '@supabase/supabase-js'
import { logUserEvent } from '../user/events.js'
import { slugify, slugSuffix, SLUG_MAX } from '../lib/slug.js'

export const ORG_COLUMNS = 'id, name, slug, join_mode, is_personal, created_by, created_at, updated_at'

/** Who may become a member without a coach acting: nobody (`invite`) or any signed-in user as athlete (`open`). */
export const JOIN_MODES = ['invite', 'open'] as const
export type JoinMode = (typeof JOIN_MODES)[number]
export function isJoinMode(value: unknown): value is JoinMode {
  return typeof value === 'string' && (JOIN_MODES as readonly string[]).includes(value)
}
export const ORG_NAME_MAX = 80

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
      p_is_personal: false,
    })
    if (!error && typeof data === 'string') {
      orgId = data
      break
    }
    if (!error) {
      // RPC returned ok but the payload is not the uuid string we expect — a schema/contract
      // drift, not a retryable slug collision. Fail loudly rather than silently retrying.
      console.error('[organization] create RPC returned ok but non-string data', typeof data)
      return { ok: false, status: 500, error: 'create_failed' }
    }
    if (error.code !== UNIQUE_VIOLATION) {
      console.error('[organization] create RPC failed', error.message)
      return { ok: false, status: 500, error: 'create_failed' }
    }
  }
  if (!orgId) return { ok: false, status: 500, error: 'slug_conflict' }

  const { data: org, error: readErr } = await supabase.from('organizations').select(ORG_COLUMNS).eq('id', orgId).single()
  if (readErr || !org) {
    console.error('[organization] read-back after create failed', readErr?.message)
    return { ok: false, status: 500, error: 'create_failed' }
  }

  await logUserEvent(supabase, c, {
    userId,
    performedBy: userId,
    eventType: 'org_created',
    orgId,
    details: { name: org.name, slug: org.slug },
  })
  return { ok: true, org: org as OrgRow, role: 'owner' }
}
