/**
 * /api/organizations — the space surface. One account = one space (spec 2026-11-22): the
 * personal organization every account gets automatically (personal.ts). There is no route to
 * create, open, join, rename or manage members of an organization — the app has no organizations.
 *
 *   GET /                 my space(s) + role — the app shell finds the personal one here
 *   GET /:orgId           space detail (member only)
 *   GET /:orgId/my-role   the caller's role in it (always `owner` for a personal space)
 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { UNAUTHORIZED_BODY } from '../middleware/auth.js'
import { requireMembership } from '../middleware/org-access.js'
import { ORG_COLUMNS } from './create.js'

export function createOrganizationRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  const m = requireMembership(supabase)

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

  app.get('/:orgId', m, async (c) => {
    const { data, error } = await supabase.from('organizations').select(ORG_COLUMNS).eq('id', c.get('orgId')).is('deleted_at', null).maybeSingle()
    if (error) return c.json({ error: 'read_failed' }, 500)
    if (!data) return c.json({ error: 'not_found' }, 404)
    return c.json(data)
  })

  app.get('/:orgId/my-role', m, (c) => c.json({ role: c.get('memberRole') }))

  return app
}
