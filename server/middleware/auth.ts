/**
 * Auth middleware for every `/api/*` route (mounted in server/mountRoutes.ts AFTER `/api/health`
 * and `/public/*`). G1 of the access-control gate.
 *
 *   Bearer <supabase access token>  → verified by GoTrue (`supabase.auth.getUser(token)`);
 *                                     sets userId / userEmail / authVia = 'jwt'
 *   Bearer <service-role key>       → LOCAL ONLY (config.isLocal): userId = null, authVia =
 *                                     'service'. Any non-local SUPABASE_URL → 403. This is the
 *                                     curl/dev seam; tests use real user tokens.
 *   Bearer fs_live_…                → integration API key (slice 8, docs/EXTERNAL-API.md): hash
 *                                     lookup → ONE uniform 401 for unknown/revoked/expired →
 *                                     confined to /api/v1/* → membership re-checked → scope
 *                                     checked centrally → userId = the key's human owner,
 *                                     authVia = 'api', `apiKey` context set.
 *   anything else                   → 401 { error: 'unauthorized' } — one body, no reason (G8).
 *
 * ONE place where the key may ride in the URL instead of the header: the MCP endpoint,
 * `/api/v1/mcp/<fs_live_…>` (spec 2026-11-23 §4.7 — Claude's connector dialog takes a URL, not a
 * header). It is the SAME key through the SAME check below, still confined to /api/v1/*. Every
 * miss below `/api/v1/mcp/` answers 404 instead of 401/403 — a wrong key, and also a path that
 * holds no usable key when no header is sent: a 401 would make an MCP client start an OAuth
 * sign-in that this server does not have. A trailing slash after the key is accepted.
 */
import type { MiddlewareHandler } from 'hono'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AppConfig } from '../config.js'
import { hashToken, isApiKeyToken } from '../api-keys/generate.js'
import { apiError } from '../api-v1/errors.js'
import { checkV1Scope } from '../api-v1/scopes.js'
import { checkMembership, type MemberRole } from './org-access.js'

export type AuthVia = 'jwt' | 'service' | 'api'

/** Context attached when the request authenticated with an fs_live_ key. The key is locked to
 *  ONE org; the v1 facade derives orgId from here and never trusts a client-supplied org id. */
export interface ApiKeyContext {
  id: string
  orgId: string
  userId: string
  label: string
  tokenPrefix: string
  scopes: string[]
  /** The owner's CURRENT role in the org (re-checked per request). */
  role: MemberRole
}

export interface AuthVariables {
  /** null ONLY for the local service-role bypass (authVia 'service'). Routes that need a person answer 401 then. */
  userId: string | null
  userEmail: string
  authVia: AuthVia
  apiKey?: ApiKeyContext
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

const API_KEY_SELECT = 'id, org_id, user_id, label, token_prefix, scopes, expires_at, revoked_at'

interface ApiKeyRow {
  id: string
  org_id: string
  user_id: string
  label: string
  token_prefix: string
  scopes: string[]
  expires_at: string | null
  revoked_at: string | null
}

export function isV1Path(path: string): boolean {
  return path === '/api/v1' || path.startsWith('/api/v1/')
}

/** Where the MCP endpoint is mounted (server/mountRoutes.ts). */
export const MCP_PATH = '/api/v1/mcp'

/** Anything below the MCP endpoint — where a miss is a 404, never a 401 (see the header). */
export function isBelowMcp(path: string): boolean {
  return path.startsWith(`${MCP_PATH}/`)
}

/**
 * `/api/v1/mcp/<key>` → the key; one trailing slash is fine (an address pasted with a slash at
 * the end is the same address). null for every other path (the bare endpoint included).
 */
export function mcpUrlKey(path: string): string | null {
  if (!isBelowMcp(path)) return null
  const rest = path.slice(MCP_PATH.length + 1).replace(/\/$/, '')
  return rest.length > 0 && !rest.includes('/') ? rest : null
}

/**
 * The credential a request presents: the key in the MCP URL when the path has one, else the
 * bearer token of the Authorization header. null = nothing usable.
 */
export function requestCredential(path: string, authorization: string | undefined): { token: string; viaUrl: boolean } | null {
  const urlKey = mcpUrlKey(path)
  if (urlKey) return { token: urlKey, viaUrl: true }
  if (!authorization || !authorization.startsWith('Bearer ')) return null
  const token = authorization.slice('Bearer '.length).trim()
  return token ? { token, viaUrl: false } : null
}

export function authMiddleware(
  config: AppConfig,
  supabase: SupabaseClient,
): MiddlewareHandler<{ Variables: AuthVariables }> {
  return async (c, next) => {
    const credential = requestCredential(c.req.path, c.req.header('Authorization'))
    // A URL credential is an API key or nothing — and every miss is a plain 404 (see the header),
    // also a path below the endpoint that holds no usable key (`/api/v1/mcp/x/y`) and no header.
    const urlMiss = () => apiError(c, 'not_found', 'No such endpoint')
    if (!credential) return isBelowMcp(c.req.path) ? urlMiss() : c.json(UNAUTHORIZED_BODY, 401)
    const { token, viaUrl } = credential
    if (viaUrl && !isApiKeyToken(token)) return urlMiss()

    if (timingSafeEqual(token, config.supabaseServiceKey)) {
      if (!config.isLocal) return c.json(FORBIDDEN_BODY, 403)
      c.set('userId', null)
      c.set('userEmail', 'system@local')
      c.set('authVia', 'service')
      await next()
      return
    }

    // ── Integration API key path — fs_live_<base64url> (per-org-per-person) ──────────────────
    if (isApiKeyToken(token)) {
      // THE answer every credential miss gives. Unknown, revoked and expired are ONE body: a
      // distinct "expired" code would tell a caller the value they hold is genuine (an oracle).
      const keyMiss = () => (viaUrl ? urlMiss() : apiError(c, 'invalid_api_key', 'Invalid, revoked or expired API key'))

      const hash = await hashToken(token)
      // No `.is('revoked_at', null)` filter: revoked must be told apart here (same uniform answer,
      // but a revoked genuine key is not a guess). token_hash is a plain UNIQUE → maybeSingle is safe.
      const { data, error } = await supabase.from('api_keys').select(API_KEY_SELECT).eq('token_hash', hash).maybeSingle()
      if (error) {
        console.error('[auth] api key lookup failed', error.message)
        return keyMiss()
      }
      const key = data as ApiKeyRow | null
      if (!key) return keyMiss()
      if (key.revoked_at) return keyMiss()
      if (key.expires_at && new Date(key.expires_at).getTime() <= Date.now()) return keyMiss()

      // Confinement: keys may ONLY call the frozen /api/v1 contract surface.
      if (!isV1Path(c.req.path)) return apiError(c, 'endpoint_not_allowed', 'API keys may only call /api/v1/* endpoints')

      // Per-request membership re-check: a key whose owner lost membership is dead even if the
      // auto-revoke trigger has not fired yet.
      const role = await checkMembership(supabase, key.user_id, key.org_id)
      if (!role) return viaUrl ? urlMiss() : apiError(c, 'membership_revoked', 'The key owner is no longer a member of this organization')

      // The ONE scope gate (server/api-v1/scopes.ts) — no handler re-implements it.
      const scope = checkV1Scope(key.scopes, c.req.method, c.req.path)
      if (!scope.ok) return apiError(c, 'scope_denied', scope.message)

      touchLastUsed(c, supabase, key.id)

      c.set('userId', key.user_id)
      c.set('userEmail', '')
      c.set('authVia', 'api')
      c.set('apiKey', {
        id: key.id,
        orgId: key.org_id,
        userId: key.user_id,
        label: key.label,
        tokenPrefix: key.token_prefix,
        scopes: key.scopes,
        role,
      })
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

/** Best-effort `last_used_at` touch, kept alive past the response with waitUntil when available. */
function touchLastUsed(c: { executionCtx?: { waitUntil(p: Promise<unknown>): void } }, supabase: SupabaseClient, keyId: string): void {
  const p = supabase
    .from('api_keys')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', keyId)
    .then(({ error }) => {
      if (error) console.warn('[auth] last_used_at touch failed', error.message)
    })
  waitUntil(c, Promise.resolve(p))
}

/** `c.executionCtx` throws outside a Workers fetch handler (some test harnesses); fall back to fire-and-forget. */
export function waitUntil(c: { executionCtx?: { waitUntil(p: Promise<unknown>): void } }, p: Promise<unknown>): void {
  try {
    c.executionCtx?.waitUntil(p)
  } catch {
    void p
  }
}
