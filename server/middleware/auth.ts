/**
 * Auth middleware for every `/api/*` route (mounted in server/mountRoutes.ts AFTER `/api/health`
 * and `/public/*`). G1 of the access-control gate.
 *
 *   Bearer <supabase access token>  → verified by GoTrue (`supabase.auth.getUser(token)`);
 *                                     sets userId / userEmail / authVia = 'jwt'
 *   Bearer <service-role key>       → LOCAL ONLY (config.isLocal): userId = null, authVia =
 *                                     'service'. Any non-local SUPABASE_URL → 403. This is the
 *                                     curl/dev seam; tests use real user tokens.
 *   anything else                   → 401 { error: 'unauthorized' } — one body, no reason (G8).
 *
 * Extension point (slice 8, docs/EXTERNAL-API.md): a `tr_live_` API-key branch goes between the
 * service check and the JWT call. Not built here — no dead code.
 */
import type { MiddlewareHandler } from 'hono'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AppConfig } from '../config.js'

export type AuthVia = 'jwt' | 'service'

export interface AuthVariables {
  /** null ONLY for the local service-role bypass (authVia 'service'). Routes that need a person answer 401 then. */
  userId: string | null
  userEmail: string
  authVia: AuthVia
}

export const UNAUTHORIZED_BODY = { error: 'unauthorized' } as const
export const FORBIDDEN_BODY = { error: 'forbidden' } as const

/** Constant-time string compare (G1: secrets are never compared with `===`). */
export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const ab = enc.encode(a)
  const bb = enc.encode(b)
  let diff = ab.length ^ bb.length
  const n = Math.max(ab.length, bb.length)
  for (let i = 0; i < n; i++) diff |= (ab[i % ab.length] ?? 0) ^ (bb[i % bb.length] ?? 0)
  return diff === 0
}

export function authMiddleware(
  config: AppConfig,
  supabase: SupabaseClient,
): MiddlewareHandler<{ Variables: AuthVariables }> {
  return async (c, next) => {
    const header = c.req.header('Authorization')
    if (!header || !header.startsWith('Bearer ')) return c.json(UNAUTHORIZED_BODY, 401)
    const token = header.slice('Bearer '.length).trim()
    if (!token) return c.json(UNAUTHORIZED_BODY, 401)

    if (timingSafeEqual(token, config.supabaseServiceKey)) {
      if (!config.isLocal) return c.json(FORBIDDEN_BODY, 403)
      c.set('userId', null)
      c.set('userEmail', 'system@local')
      c.set('authVia', 'service')
      await next()
      return
    }

    let user: { id: string; email?: string } | null = null
    try {
      const { data, error } = await supabase.auth.getUser(token)
      if (!error && data.user) user = data.user
    } catch (err) {
      console.error('[auth] getUser failed', err instanceof Error ? err.message : err)
    }
    if (!user) return c.json(UNAUTHORIZED_BODY, 401)

    c.set('userId', user.id)
    c.set('userEmail', user.email ?? '')
    c.set('authVia', 'jwt')
    await next()
  }
}
