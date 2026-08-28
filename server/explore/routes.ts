/**
 * /api/explore — published content for ANY signed-in user (spec 2026-08-28 §2.2–2.3).
 * Gate: G1 only (the auth wall). G2 is the deliberate, documented exception — signed-in +
 * visibility='public' replaces membership, single-sourced in read.ts. No mutation here (PR 3
 * adds POST /programs/:programId/follow).
 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { listExplorePrograms, readExploreProgram } from './read.js'

export function createExploreRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()

  app.get('/programs', async (c) => {
    const list = await listExplorePrograms(supabase, {
      q: c.req.query('q'),
      category: c.req.query('category'),
      creator: c.req.query('creator'),
      limit: c.req.query('limit'),
      offset: c.req.query('offset'),
    })
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.get('/programs/:programId', async (c) => {
    const program = await readExploreProgram(supabase, c.req.param('programId'))
    if (!program) return c.json({ error: 'not_found' }, 404)
    return c.json(program)
  })

  return app
}
