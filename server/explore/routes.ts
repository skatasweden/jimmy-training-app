/**
 * /api/explore — published content for ANY signed-in user (spec 2026-08-28 §2.2–2.4).
 * Gate: G1 only (the auth wall). G2 is the deliberate, documented exception — signed-in +
 * visibility='public' replaces membership, single-sourced in read.ts. The ONE mutation,
 * POST /programs/:programId/follow, writes exclusively into the CALLER's personal space
 * (follow.ts — no client-supplied target org, athlete = caller). Reviews (2026-11-27): the
 * caller's own review of a public program, through server/review/engine.ts.
 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { listExploreCategories, listExplorePrograms, readExploreProgram } from './read.js'
import { followProgram } from './follow.js'
import { listReviews, removeReview, upsertReview } from '../review/engine.js'

export function createExploreRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()

  app.get('/programs', async (c) => {
    const r = await listExplorePrograms(supabase, {
      q: c.req.query('q'),
      category: c.req.query('category'),
      creator: c.req.query('creator'),
      scope: c.req.query('scope'),
      sort: c.req.query('sort'),
      limit: c.req.query('limit'),
      offset: c.req.query('offset'),
    }, c.get('userId') ?? null)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.programs)
  })

  // The categories in use (the filter's choices).
  app.get('/categories', async (c) => {
    const list = await listExploreCategories(supabase)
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
    return c.json({ org_id: r.org_id, program_id: r.program_id, assignment_id: r.assignment_id, paused_assignments: r.paused_assignments }, 201)
  })

  // Reviews of a public program (server/review/engine.ts holds the rules): the summary, your own
  // review, whether you may write one, the newest reviews.
  app.get('/programs/:programId/reviews', async (c) => {
    const r = await listReviews(supabase, c.get('userId') ?? null, c.req.param('programId'), {
      limit: Number(c.req.query('limit')) || undefined,
      offset: Number(c.req.query('offset')) || undefined,
    })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ ...r.reviews, has_more: r.has_more })
  })
  app.put('/programs/:programId/reviews/mine', async (c) => {
    const body = await c.req.json().catch(() => null)
    const r = await upsertReview(supabase, c.get('userId') ?? null, c.req.param('programId'), body)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ review: r.review, rating: r.rating }, r.created ? 201 : 200)
  })
  app.delete('/programs/:programId/reviews/mine', async (c) => {
    const r = await removeReview(supabase, c.get('userId') ?? null, c.req.param('programId'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ removed: r.removed, rating: r.rating })
  })

  return app
}
