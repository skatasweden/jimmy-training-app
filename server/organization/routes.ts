/**
 * /api/organizations — the tenant surface. Gate per route (docs/security/ACCESS-CONTROL-GATE.md):
 *   POST /                       G1 (person)                       create.ts
 *   GET  /                       G1                                my orgs + role (org picker)
 *   GET  /open                   G1 (registered BEFORE /:orgId)    join.ts — open orgs I am not in
 *   POST /:orgId/join            G1 + join_mode gate (NOT requireMembership — the caller is
 *                                becoming a member; org bound live+open in join.ts, else 404/403)
 *   GET  /:orgId                 G2                                org detail
 *   GET  /:orgId/my-role         G2
 *   PATCH /:orgId                G2 + G4 owner + G5 allow-list     update.ts (name, join_mode)
 *   GET  /:orgId/members         G2 + G4 owner|coach (D6)
 *   PATCH /:orgId/members/:userId  G2 + G4 owner + G3 (member of this org) + last-owner
 *   DELETE /:orgId/members/:userId G2 + (owner OR self) + G3 + last-owner + G7 revoke
 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { UNAUTHORIZED_BODY } from '../middleware/auth.js'
import { MEMBERSHIP_DENIED_BODY, requireMembership, requireRole } from '../middleware/org-access.js'
import { createOrganization, ORG_COLUMNS } from './create.js'
import { updateOrganization } from './update.js'
import { changeMemberRole, listMembers, removeMember } from './members.js'
import { joinOrganization, listOpenOrganizations } from './join.js'

export function createOrganizationRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  const m = requireMembership(supabase)

  app.post('/', async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(UNAUTHORIZED_BODY, 401)
    const body = await c.req.json().catch(() => null)
    const r = await createOrganization(supabase, c, userId, body)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ org: r.org, role: r.role }, 201)
  })

  app.get('/', async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(UNAUTHORIZED_BODY, 401)
    const { data: ms, error } = await supabase.from('organization_memberships').select('org_id, role').eq('user_id', userId)
    if (error) return c.json({ error: 'list_failed' }, 500)
    if (!ms || ms.length === 0) return c.json([])
    const roleByOrg = new Map(ms.map((r) => [r.org_id as string, r.role as string]))
    const { data: orgs, error: orgErr } = await supabase
      .from('organizations')
      .select('id, name, slug, is_personal, created_at')
      .in('id', [...roleByOrg.keys()])
      .is('deleted_at', null)
      .order('name')
    if (orgErr) return c.json({ error: 'list_failed' }, 500)
    return c.json((orgs ?? []).map((o) => ({ ...o, role: roleByOrg.get(o.id as string) })))
  })

  // Static segment first — Hono matches in registration order, and `/:orgId` + requireMembership
  // would otherwise turn "open" into a (non-member) 404.
  app.get('/open', async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(UNAUTHORIZED_BODY, 401)
    const list = await listOpenOrganizations(supabase, userId)
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.post('/:orgId/join', async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(UNAUTHORIZED_BODY, 401)
    const orgId = c.req.param('orgId')
    const r = await joinOrganization(supabase, c, orgId, userId)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ org_id: orgId, role: r.role, created: r.created }, r.created ? 201 : 200)
  })

  app.get('/:orgId', m, async (c) => {
    const { data, error } = await supabase.from('organizations').select(ORG_COLUMNS).eq('id', c.get('orgId')).is('deleted_at', null).maybeSingle()
    if (error) return c.json({ error: 'read_failed' }, 500)
    if (!data) return c.json({ error: 'not_found' }, 404)
    return c.json(data)
  })

  app.get('/:orgId/my-role', m, (c) => c.json({ role: c.get('memberRole') }))

  app.patch('/:orgId', m, requireRole('owner'), async (c) => {
    const body = await c.req.json().catch(() => null)
    const r = await updateOrganization(supabase, c, c.get('orgId'), c.get('userId'), body)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.org)
  })

  app.get('/:orgId/members', m, requireRole('owner', 'coach'), async (c) => {
    const list = await listMembers(supabase, c.get('orgId'))
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.patch('/:orgId/members/:userId', m, requireRole('owner'), async (c) => {
    const body = (await c.req.json().catch(() => null)) as { role?: unknown } | null
    const r = await changeMemberRole(supabase, c, {
      orgId: c.get('orgId'),
      actorUserId: c.get('userId'),
      targetUserId: c.req.param('userId'),
      newRole: body?.role,
    })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ ok: true })
  })

  app.delete('/:orgId/members/:userId', m, async (c) => {
    const actor = c.get('userId')
    const target = c.req.param('userId')
    const isSelf = !!actor && actor.toLowerCase() === target.toLowerCase()
    // G4 in-handler: owner (or local service bypass) may remove anyone; anyone may remove themself.
    if (!isSelf && c.get('memberRole') !== 'owner') return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await removeMember(supabase, c, { orgId: c.get('orgId'), actorUserId: actor, targetUserId: target })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.body(null, 204)
  })

  return app
}
