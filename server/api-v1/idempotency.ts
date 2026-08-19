/**
 * Request-level idempotency for /api/v1 writes (spec D13).
 *
 * Wire convention: the caller sends a unique `Idempotency-Key` header per logical write. A retry
 * with the same key + same body replays the stored response; the same key with a DIFFERENT body
 * is a 409 idempotency_conflict. Storage: api_idempotency_keys, UNIQUE (org_id, idempotency_key)
 * — never a bare key, two tenants must not collide. Claim/store flow:
 *   1. INSERT a claim row (response_status NULL).
 *   2. Unique violation ⇒ someone holds the key: stored response + matching fingerprint ⇒ replay;
 *      fingerprint mismatch ⇒ conflict; no stored response yet ⇒ conflict (in flight).
 *   3. Handler 2xx ⇒ UPDATE the claim with the response (kept PERMANENTLY — the durable ledger).
 *   4. Handler non-2xx ⇒ DELETE the claim so an identical retry can execute.
 * Only claims that died mid-flight (NULL status) expire, after 72 h, purged opportunistically.
 * Web Crypto only (workerd).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export const IDEMPOTENCY_HEADER = 'Idempotency-Key'
export const IDEMPOTENCY_KEY_MAX = 200
export const STALE_CLAIM_TTL_HOURS = 72
const PG_UNIQUE_VIOLATION = '23505'

export interface IdempotencyClaimInput {
  orgId: string
  key: string
  fingerprint: string
}

export type IdempotencyClaim =
  | { kind: 'fresh' }
  | { kind: 'replay'; status: number; body: unknown }
  | { kind: 'conflict'; reason: 'fingerprint_mismatch' | 'in_flight' }

export async function fingerprintRequest(method: string, path: string, body: unknown): Promise<string> {
  const text = `${method.toUpperCase()} ${path}\n${JSON.stringify(body ?? null)}`
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function claimIdempotencyKey(supabase: SupabaseClient, input: IdempotencyClaimInput): Promise<IdempotencyClaim> {
  const { error } = await supabase
    .from('api_idempotency_keys')
    .insert({ org_id: input.orgId, idempotency_key: input.key, request_fingerprint: input.fingerprint })
    .select('id')
    .single()
  if (!error) return { kind: 'fresh' }
  if (error.code !== PG_UNIQUE_VIOLATION) throw new Error(`idempotency claim failed: ${error.message}`)

  const { data: existing, error: lookupError } = await supabase
    .from('api_idempotency_keys')
    .select('request_fingerprint, response_status, response_body')
    .eq('org_id', input.orgId)
    .eq('idempotency_key', input.key)
    .maybeSingle()
  if (lookupError || !existing) return { kind: 'conflict', reason: 'in_flight' }
  if (existing.request_fingerprint !== input.fingerprint) return { kind: 'conflict', reason: 'fingerprint_mismatch' }
  if (existing.response_status == null) return { kind: 'conflict', reason: 'in_flight' }
  return { kind: 'replay', status: existing.response_status as number, body: existing.response_body }
}

export async function storeIdempotentResponse(
  supabase: SupabaseClient,
  input: IdempotencyClaimInput,
  status: number,
  body: unknown,
  resourceId?: string | null,
): Promise<void> {
  const { error } = await supabase
    .from('api_idempotency_keys')
    .update({ response_status: status, response_body: body, ...(resourceId ? { resource_id: resourceId } : {}) })
    .eq('org_id', input.orgId)
    .eq('idempotency_key', input.key)
  if (error) console.warn(`[api-v1] failed to store idempotent response: ${error.message}`)
}

export async function releaseIdempotencyClaim(supabase: SupabaseClient, input: IdempotencyClaimInput): Promise<void> {
  const { error } = await supabase
    .from('api_idempotency_keys')
    .delete()
    .eq('org_id', input.orgId)
    .eq('idempotency_key', input.key)
    .is('response_status', null)
  if (error) console.warn(`[api-v1] failed to release idempotency claim: ${error.message}`)
}

/** Purge STALE CLAIMS ONLY (NULL status older than the TTL). Completed rows are never deleted. */
export async function purgeStaleClaims(supabase: SupabaseClient): Promise<void> {
  const cutoff = new Date(Date.now() - STALE_CLAIM_TTL_HOURS * 3600 * 1000).toISOString()
  const { error } = await supabase.from('api_idempotency_keys').delete().is('response_status', null).lt('created_at', cutoff)
  if (error) console.warn(`[api-v1] idempotency purge failed: ${error.message}`)
}
