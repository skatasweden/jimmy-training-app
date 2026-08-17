/**
 * Auth middleware for every `/api/*` route (mounted in server/mountRoutes.ts, AFTER `/api/health`
 * and `/public/*`).
 *
 * SLICE 0 STATE — FAIL-CLOSED STUB. Until slice 1 lands the JWT (Supabase access token) and
 * `tr_live_` API-key verification (CLAUDE.md "Authentication", docs/EXTERNAL-API.md), every
 * request to `/api/*` is refused with a uniform 401. Nothing behind this middleware can be reached
 * by anyone — which is the correct default for a gate that is not yet built (G1).
 *
 * Slice 1 replaces the body with: bearer parsing → JWT verification (jose, project JWKS) →
 * `c.set('userId', …)`, `c.set('authVia', 'jwt' | 'api_key' | 'service')`; the service-role bearer
 * bypass ONLY when `config.isLocal` (403 otherwise). Keep the uniform-denial shape: no detail
 * about WHY in the response body (G8).
 */
import type { MiddlewareHandler } from 'hono'
import type { AppConfig } from '../config.js'

export type AuthVia = 'jwt' | 'api_key' | 'service'

export interface AuthVariables {
  userId: string
  authVia: AuthVia
}

export function authMiddleware(_config: AppConfig): MiddlewareHandler<{ Variables: AuthVariables }> {
  return async (c) => {
    return c.json({ error: 'unauthorized' }, 401)
  }
}
