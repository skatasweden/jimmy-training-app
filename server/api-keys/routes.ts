/**
 * /api/api-keys — the coach page's management routes (JWT; spec D18). Gate per route
 * (docs/security/ACCESS-CONTROL-GATE.md):
 *   GET    /:orgId          G2 (+G6: an athlete lists ONLY their own keys)            mint.ts list
 *   POST   /:orgId          G2 + G4 inside the engine (write scopes ⇒ owner|coach) + G5  mint.ts mint
 *   DELETE /:orgId/:keyId   G2 + G3 (key ∈ org, else uniform 404) + G4 (owner of key or owner|coach)
 * The raw key is in the POST response ONCE and nowhere else. Never hashes in any response.
 * Both lifecycle events are audited in user_events (api_key_created / api_key_revoked).
 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { COACH_ROLES, MEMBERSHIP_DENIED_BODY, requireMembership } from '../middleware/org-access.js'
import { logUserEvent } from '../user/events.js'
import { listApiKeys, mintApiKey, revokeApiKey, type MintInput } from './mint.js'

export function createApiKeyRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  const m = requireMembership(supabase)

  app.get('/:orgId', m, async (c) => {
    const role = c.get('memberRole')
    const userId = c.get('userId')
    const isCoach = (COACH_ROLES as readonly string[]).includes(role) || userId === null
    const list = await listApiKeys(supabase, c.get('orgId'), isCoach ? null : userId)
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json({ keys: list })
  })

  app.post('/:orgId', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403) // the local service bypass is not a person
    const body = (await c.req.json().catch(() => null)) as MintInput | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'invalid_body' }, 400)
    const r = await mintApiKey(supabase, { orgId: c.get('orgId'), userId, role: c.get('memberRole'), input: body })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    await logUserEvent(supabase, c, {
      userId,
      performedBy: userId,
      eventType: 'api_key_created',
      orgId: c.get('orgId'),
      details: { key_id: r.record.id, label: r.record.label, token_prefix: r.record.token_prefix, scopes: r.record.scopes, expires_at: r.record.expires_at },
    })
    return c.json({ key: r.raw, record: r.record }, 201)
  })

  app.delete('/:orgId/:keyId', m, async (c) => {
    const r = await revokeApiKey(supabase, {
      orgId: c.get('orgId'),
      keyId: c.req.param('keyId'),
      actorUserId: c.get('userId'),
      actorRole: c.get('memberRole'),
    })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    await logUserEvent(supabase, c, {
      userId: r.record.user_id,
      performedBy: c.get('userId'),
      eventType: 'api_key_revoked',
      orgId: c.get('orgId'),
      details: { key_id: r.record.id, label: r.record.label, token_prefix: r.record.token_prefix },
    })
    return c.json({ id: r.record.id, revoked_at: r.record.revoked_at })
  })

  return app
}
