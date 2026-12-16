/**
 * /api/names — GET /:orgId: the names of your space's workouts, programs and days in every
 * language (read.ts). Membership-gated like every other read of the space.
 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { requireMembership } from '../middleware/org-access.js'
import { readSpaceNames } from './read.js'

export function createNameRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  app.get('/:orgId', requireMembership(supabase), async (c) => {
    const names = await readSpaceNames(supabase, c.get('orgId'))
    if (!names) return c.json({ error: 'list_failed' }, 500)
    return c.json(names)
  })
  return app
}
