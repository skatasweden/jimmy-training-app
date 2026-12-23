/**
 * /api/favorites — a member's favourite workouts (slice 7b) and programs (2026-12-23). Gate per route (docs/security/ACCESS-CONTROL-GATE.md):
 *   GET    /:orgId/mine        G2 + G6 (self by construction; the local bypass has no self → 403)       read.ts
 *   PUT    /:orgId/:workoutId  G2 + G3 (requireBoundObject workout) + G6 (self) — live workout only       toggle.ts add
 *   DELETE /:orgId/:workoutId  G2 + G3 + G6 (self)                                                       toggle.ts remove
 *   GET    /:orgId/programs             G2 + G6 (self)                                                  programs.ts
 *   PUT    /:orgId/programs/:programId  G2 + G6 (self) — a live program of your own, or a public one    programs.ts
 *   DELETE /:orgId/programs/:programId  G2 + G6 (self)                                                  programs.ts
 * Idempotent on both verbs (keyed on the workout or program, never a favourite id — a double tap or a stale
 * star can never 409/404). Denials are uniform: 403 non-member / no self, 404 foreign / missing /
 * malformed / soft-deleted (on PUT) workout. No coach route in this slice (spec §1.5).
 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { MEMBERSHIP_DENIED_BODY, requireBoundObject, requireMembership } from '../middleware/org-access.js'
import { addProgramFavorite, listMyProgramFavorites, removeProgramFavorite } from './programs.js'
import { listMyFavorites } from './read.js'
import { addFavorite, removeFavorite } from './toggle.js'

export function createFavoriteRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  const m = requireMembership(supabase)
  const bound = requireBoundObject(supabase, 'workout', 'workoutId')

  app.get('/:orgId/mine', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const list = await listMyFavorites(supabase, c.get('orgId'), userId)
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.get('/:orgId/programs', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const list = await listMyProgramFavorites(supabase, c.get('orgId'), userId)
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.on(['PUT', 'DELETE'], '/:orgId/programs/:programId', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const programId = c.req.param('programId')
    const favorite = c.req.method === 'PUT'
    const r = favorite ? await addProgramFavorite(supabase, c.get('orgId'), userId, programId) : await removeProgramFavorite(supabase, userId, programId)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ program_id: programId, favorite })
  })

  app.put('/:orgId/:workoutId', m, bound, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const workoutId = c.req.param('workoutId')
    const r = await addFavorite(supabase, c.get('orgId'), userId, workoutId)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ workout_id: workoutId, favorite: true })
  })

  app.delete('/:orgId/:workoutId', m, bound, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const workoutId = c.req.param('workoutId')
    const r = await removeFavorite(supabase, c.get('orgId'), userId, workoutId)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ workout_id: workoutId, favorite: false })
  })

  return app
}
