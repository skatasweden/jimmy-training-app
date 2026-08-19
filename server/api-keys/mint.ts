/**
 * The ONE API-key engine (spec D5/D18): mint (validate + role-vs-scope gate + generate + insert),
 * list (never the hash), revoke (soft). The in-app /api/api-keys routes are its only caller today;
 * a future master/management plane would call the same functions — never a second insert path.
 *
 * Role-vs-scope gate: coach-only write scopes (everything but sessions:write) require owner/coach
 * (every catalog/assignment/member write engine gates on those roles, so such a key minted by an
 * athlete would 403 on every call — refuse at mint). Read scopes + sessions:write: any member; the
 * facade applies G6 to an athlete's reads/own-session writes exactly as in-app.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { MemberRole } from '../middleware/org-access.js'
import { COACH_ROLES } from '../middleware/org-access.js'
import { ALL_SCOPES, requiresCoachRole, SCOPE_ORDER } from '../api-v1/scopes.js'
import { generateApiKey } from './generate.js'

export const LABEL_MAX = 100
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const KEY_COLUMNS = 'id, org_id, user_id, label, token_prefix, scopes, expires_at, last_used_at, revoked_at, created_at'

export interface ApiKeyRecord {
  id: string
  org_id: string
  user_id: string
  label: string
  token_prefix: string
  scopes: string[]
  expires_at: string | null
  last_used_at: string | null
  revoked_at: string | null
  created_at: string
}

export interface ApiKeyListItem extends ApiKeyRecord {
  created_by_name: string | null
}

export interface MintInput {
  label?: unknown
  scopes?: unknown
  expires_at?: unknown
}

export type MintOutcome =
  | { ok: true; raw: string; record: ApiKeyRecord }
  | { ok: false; status: 400 | 403 | 500; error: string }

/** Normalise a scope list: strings only, known scopes only, de-duplicated, stable order. */
export function normalizeScopes(raw: unknown): { ok: true; value: string[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: ['read'] }
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: 'invalid_scopes' }
  const set = new Set<string>()
  for (const s of raw) {
    if (typeof s !== 'string' || !ALL_SCOPES.has(s)) return { ok: false, error: 'invalid_scopes' }
    set.add(s)
  }
  return { ok: true, value: SCOPE_ORDER.filter((s) => set.has(s)) }
}

export async function mintApiKey(
  supabase: SupabaseClient,
  params: { orgId: string; userId: string; role: MemberRole; input: MintInput },
): Promise<MintOutcome> {
  const { orgId, userId, role, input } = params

  const label = typeof input.label === 'string' ? input.label.trim() : ''
  if (!label) return { ok: false, status: 400, error: 'invalid_label' }
  if (label.length > LABEL_MAX) return { ok: false, status: 400, error: 'invalid_label' }

  const scopes = normalizeScopes(input.scopes)
  if (!scopes.ok) return { ok: false, status: 400, error: scopes.error }

  if (requiresCoachRole(scopes.value) && !(COACH_ROLES as readonly string[]).includes(role)) {
    return { ok: false, status: 403, error: 'write_key_requires_coach' }
  }

  let expiresAt: string | null = null
  if (input.expires_at !== undefined && input.expires_at !== null && input.expires_at !== '') {
    if (typeof input.expires_at !== 'string' || Number.isNaN(Date.parse(input.expires_at))) {
      return { ok: false, status: 400, error: 'invalid_expires_at' }
    }
    if (Date.parse(input.expires_at) <= Date.now()) return { ok: false, status: 400, error: 'invalid_expires_at' }
    expiresAt = new Date(input.expires_at).toISOString()
  }

  const { raw, hash, prefix } = await generateApiKey()
  const { data, error } = await supabase
    .from('api_keys')
    .insert({ org_id: orgId, user_id: userId, label, token_hash: hash, token_prefix: prefix, scopes: scopes.value, expires_at: expiresAt })
    .select(KEY_COLUMNS)
    .single()
  if (error || !data) {
    console.error('[api-keys] mint insert failed', error?.message)
    return { ok: false, status: 500, error: 'mint_failed' }
  }
  return { ok: true, raw, record: data as unknown as ApiKeyRecord }
}

/** The org's keys (coach) or only the caller's (athlete) — metadata + creator name, never the hash. */
export async function listApiKeys(supabase: SupabaseClient, orgId: string, onlyUserId: string | null): Promise<ApiKeyListItem[] | null> {
  let q = supabase.from('api_keys').select(KEY_COLUMNS).eq('org_id', orgId).order('created_at', { ascending: false })
  if (onlyUserId) q = q.eq('user_id', onlyUserId)
  const { data, error } = await q
  if (error) {
    console.error('[api-keys] list failed', error.message)
    return null
  }
  const rows = (data ?? []) as unknown as ApiKeyRecord[]
  const ids = [...new Set(rows.map((r) => r.user_id))]
  const names = new Map<string, string>()
  if (ids.length > 0) {
    const { data: profiles } = await supabase.from('user_profiles').select('id, display_name').in('id', ids)
    for (const p of profiles ?? []) names.set(p.id as string, (p.display_name as string | null) ?? '')
  }
  return rows.map((r) => ({ ...r, created_by_name: names.get(r.user_id) ?? null }))
}

export type RevokeOutcome =
  | { ok: true; record: ApiKeyRecord }
  | { ok: false; status: 403 | 404 | 500; error: string }

/** Soft revoke. Owner of the key always; owner/coach of the org any key; else 403. Missing / foreign / already revoked → 404. */
export async function revokeApiKey(
  supabase: SupabaseClient,
  params: { orgId: string; keyId: string; actorUserId: string | null; actorRole: MemberRole },
): Promise<RevokeOutcome> {
  const { orgId, keyId, actorUserId, actorRole } = params
  // A malformed id must never reach a uuid filter (22P02 → 500): not-a-uuid is simply not found.
  if (!UUID_RE.test(keyId)) return { ok: false, status: 404, error: 'not_found' }
  const { data: existing, error: lookupError } = await supabase
    .from('api_keys')
    .select(KEY_COLUMNS)
    .eq('id', keyId)
    .eq('org_id', orgId)
    .maybeSingle()
  if (lookupError) {
    console.error('[api-keys] revoke lookup failed', lookupError.message)
    return { ok: false, status: 500, error: 'revoke_failed' }
  }
  const row = existing as unknown as ApiKeyRecord | null
  if (!row || row.revoked_at) return { ok: false, status: 404, error: 'not_found' }
  const isCoach = (COACH_ROLES as readonly string[]).includes(actorRole) || actorUserId === null
  const isOwner = !!actorUserId && row.user_id.toLowerCase() === actorUserId.toLowerCase()
  if (!isCoach && !isOwner) return { ok: false, status: 403, error: 'forbidden' }

  const { data, error } = await supabase
    .from('api_keys')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', keyId)
    .eq('org_id', orgId)
    .is('revoked_at', null)
    .select(KEY_COLUMNS)
    .maybeSingle()
  if (error) {
    console.error('[api-keys] revoke failed', error.message)
    return { ok: false, status: 500, error: 'revoke_failed' }
  }
  if (!data) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, record: data as unknown as ApiKeyRecord }
}
