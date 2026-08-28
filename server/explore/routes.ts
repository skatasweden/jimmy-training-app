/**
 * /api/explore — published content for ANY signed-in user (spec 2026-08-28 §2.2–2.4).
 * Gate: G1 only (the auth wall). G2 is the deliberate, documented exception — signed-in +
 * visibility='public' replaces membership, single-sourced in read.ts. The ONE mutation,
 * POST /programs/:programId/follow, writes exclusively into the CALLER's personal space
 * (follow.ts — no client-supplied target org, athlete = caller).
 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { listExplorePrograms, readExploreProgram } from './read.js'
import { followProgram } from './follow.js'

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

  // G1 + person (no service bypass); the copy lands in the CALLER's personal space only (G4/G6
  // by construction — no client-supplied target org, athlete = caller, assigned_by = caller).
  app.post('/programs/:programId/follow', async (c) => {
    const r = await followProgram(supabase, c, c.get('userId'), c.req.param('programId'), c.req.query('date') ?? null)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ org_id: r.org_id, program_id: r.program_id, assignment_id: r.assignment_id }, 201)
  })

  return app
}
