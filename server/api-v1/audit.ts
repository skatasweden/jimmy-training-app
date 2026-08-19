/**
 * Audit of key-authenticated /api/v1 writes (spec D14): one api_key_audit row per mutating
 * request made with an fs_live_ key — which key, which route, which status, which resource.
 * Written after the handler via waitUntil so it never delays the response. JWT v1 writes are the
 * app's own actor and are not recorded here.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ApiKeyContext } from '../middleware/auth.js'

const PATH_MAX = 300
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Strip CR/LF/TAB from a client-influenced value before a log/audit sink (G8 log-forging hygiene). */
export function sanitizeLogField(s: string): string {
  return s.replace(/[\r\n\t]/g, ' ')
}

export function isMutatingMethod(method: string): boolean {
  return method === 'POST' || method === 'PATCH' || method === 'PUT' || method === 'DELETE'
}

/** `data.id` of a 2xx body when it is a uuid — the created/changed resource. */
export function resourceIdOf(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null
  const data = (body as { data?: unknown }).data
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const id = (data as { id?: unknown }).id
  return typeof id === 'string' && UUID_RE.test(id) ? id : null
}

export async function writeApiKeyAudit(
  supabase: SupabaseClient,
  params: { apiKey: ApiKeyContext; method: string; path: string; status: number; resourceId: string | null },
): Promise<void> {
  const { error } = await supabase.from('api_key_audit').insert({
    org_id: params.apiKey.orgId,
    api_key_id: params.apiKey.id,
    user_id: params.apiKey.userId,
    method: params.method,
    path: sanitizeLogField(params.path).slice(0, PATH_MAX),
    status: params.status,
    resource_id: params.resourceId,
  })
  if (error) console.warn(`[api-v1] audit insert failed: ${error.message}`)
}
