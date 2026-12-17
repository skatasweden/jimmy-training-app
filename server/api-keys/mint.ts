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
/** Never `token_hash`, never `raw_key` — a list shows metadata only. */
export const KEY_COLUMNS = 'id, org_id, user_id, label, kind, token_prefix, scopes, expires_at, last_used_at, revoked_at, created_at'

export interface ApiKeyRecord {
  id: string
  org_id: string
  user_id: string
  label: string
  /** 'key' (the desktop API page) or 'connect_link' (the "Koppla din AI" page). */
  kind: 'key' | 'connect_link'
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

  return insertKey(supabase, { org_id: orgId, user_id: userId, label, scopes: scopes.value, expires_at: expiresAt, kind: 'key' })
}

/** THE one insert: generate, store the hash (and, for a connect link only, the raw key). */
async function insertKey(
  supabase: SupabaseClient,
  row: { org_id: string; user_id: string; label: string; scopes: string[]; expires_at: string | null; kind: ApiKeyRecord['kind'] },
): Promise<MintOutcome> {
  const { raw, hash, prefix } = await generateApiKey()
  const { data, error } = await supabase
    .from('api_keys')
    .insert({ ...row, token_hash: hash, token_prefix: prefix, raw_key: row.kind === 'connect_link' ? raw : null })
    .select(KEY_COLUMNS)
    .single()
  if (error || !data) {
    console.error('[api-keys] mint insert failed', error?.message)
    return { ok: false, status: 500, error: 'mint_failed' }
  }
  return { ok: true, raw, record: data as unknown as ApiKeyRecord }
}

// ── The connect links ("Koppla din AI", owner list 2026-12-16 §11; several since 2026-12-17) ──────
// A full-access key (read + write, like "Full access" on the desktop page) whose raw value is kept
// so its owner can copy the ready-made address again any day. One per AI, each with its own name
// (Erik 2026-12-17: "man måste kunna se alla AI man har skapat"); a new one never touches the
// others. Only ever read back for the signed-in owner (`userId` filter on every query). The raw key
// is plain text by the owner's decision ("security last"); encryption outside the DB / OAuth is the
// later step.

/** The name a connect link gets when none is given — shown on the desktop page's key list too. */
export const CONNECT_LINK_LABEL = 'Koppla din AI'
const CONNECT_LINK_SCOPES = ['read', 'write']

export interface ConnectLinkItem { raw: string; record: ApiKeyRecord }
export type ConnectLinksRead =
  | { ok: true; links: ConnectLinkItem[] }
  | { ok: false; status: 500; error: string }

/** The caller's live connect links (raw key + metadata), newest first. */
export async function listConnectLinks(supabase: SupabaseClient, params: { orgId: string; userId: string }): Promise<ConnectLinksRead> {
  const { data, error } = await supabase
    .from('api_keys')
    .select(`${KEY_COLUMNS}, raw_key`)
    .eq('org_id', params.orgId)
    .eq('user_id', params.userId)
    .eq('kind', 'connect_link')
    .is('revoked_at', null)
    .order('created_at', { ascending: false })
  if (error) {
    console.error('[api-keys] connect links read failed', error.message)
    return { ok: false, status: 500, error: 'read_failed' }
  }
  const links: ConnectLinkItem[] = []
  for (const row of (data ?? []) as unknown as Array<ApiKeyRecord & { raw_key: string | null }>) {
    const { raw_key, ...record } = row
    // an expired link (none are minted with an expiry, but the column exists) is no link
    if (!raw_key || (record.expires_at && Date.parse(record.expires_at) <= Date.now())) continue
    links.push({ raw: raw_key, record })
  }
  return { ok: true, links }
}

/** Make a new connect link with the given name (default "Koppla din AI"); the others stay as they are. */
export async function createConnectLink(
  supabase: SupabaseClient,
  params: { orgId: string; userId: string; role: MemberRole; label?: unknown },
): Promise<MintOutcome> {
  const { orgId, userId, role } = params
  if (requiresCoachRole(CONNECT_LINK_SCOPES) && !(COACH_ROLES as readonly string[]).includes(role)) {
    return { ok: false, status: 403, error: 'write_key_requires_coach' }
  }
  if (params.label !== undefined && params.label !== null && typeof params.label !== 'string') return { ok: false, status: 400, error: 'invalid_label' }
  const label = (typeof params.label === 'string' ? params.label.trim() : '') || CONNECT_LINK_LABEL
  if (label.length > LABEL_MAX) return { ok: false, status: 400, error: 'invalid_label' }
  return insertKey(supabase, { org_id: orgId, user_id: userId, label, scopes: CONNECT_LINK_SCOPES, expires_at: null, kind: 'connect_link' })
}

/** Delete (revoke) one of the caller's connect links — it stops working at once. Not theirs / none → 404. */
export async function deleteConnectLink(
  supabase: SupabaseClient,
  params: { orgId: string; userId: string; keyId: string },
): Promise<{ ok: true; record: ApiKeyRecord } | { ok: false; status: 404 | 500; error: string }> {
  if (!UUID_RE.test(params.keyId)) return { ok: false, status: 404, error: 'not_found' }
  const { data, error } = await supabase
    .from('api_keys')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', params.keyId)
    .eq('org_id', params.orgId)
    .eq('user_id', params.userId)
    .eq('kind', 'connect_link')
    .is('revoked_at', null)
    .select(KEY_COLUMNS)
  if (error) {
    console.error('[api-keys] connect link revoke failed', error.message)
    return { ok: false, status: 500, error: 'revoke_failed' }
  }
  const record = ((data ?? [])[0] as unknown as ApiKeyRecord | undefined) ?? null
  return record ? { ok: true, record } : { ok: false, status: 404, error: 'not_found' }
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
