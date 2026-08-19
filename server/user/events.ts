/**
 * User audit trail writer — the ONE way server code writes `user_events` (via the service-role
 * RPC `insert_user_event`, which resolves display names). Never insert into the table directly.
 */
import type { Context } from 'hono'
import type { SupabaseClient } from '@supabase/supabase-js'

export type UserEventType =
  | 'login'
  | 'logout'
  | 'profile_updated'
  | 'password_changed'
  | 'membership_created'
  | 'membership_joined'
  | 'membership_updated'
  | 'membership_removed'
  | 'org_created'
  | 'org_updated'
  | 'gdpr_data_exported'
  | 'api_key_created'
  | 'api_key_revoked'

const IPV4 = /^(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/
const IPV6 = /^[0-9a-f:.]+$/i

/**
 * The client address for AUDIT storage. `cf-connecting-ip` is set by Cloudflare at the edge in
 * production (server-observed, unforgeable). Locally (vite dev in workerd) it is absent → null.
 * Only a well-formed literal is returned: garbage would make the inet column reject the whole
 * event row.
 */
export function clientInetAddress(headers: Headers): string | null {
  const raw = headers.get('cf-connecting-ip')?.trim().toLowerCase()
  if (!raw) return null
  if (IPV4.test(raw)) return raw
  if (raw.includes(':') && IPV6.test(raw)) return raw
  return null
}

export async function logUserEvent(
  supabase: SupabaseClient,
  c: Context,
  params: {
    userId: string
    performedBy?: string | null
    eventType: UserEventType
    orgId?: string | null
    details?: Record<string, unknown>
  },
): Promise<void> {
  const { error } = await supabase.rpc('insert_user_event', {
    p_user_id: params.userId,
    p_performed_by: params.performedBy ?? null,
    p_event_type: params.eventType,
    p_org_id: params.orgId ?? null,
    p_ip_address: clientInetAddress(c.req.raw.headers),
    p_user_agent: c.req.header('user-agent')?.slice(0, 512) ?? null,
    p_details: params.details ?? {},
  })
  if (error) console.warn(`[audit] insert_user_event(${params.eventType}) failed: ${error.message}`)
}
