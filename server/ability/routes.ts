/**
 * /api/abilities — what the signed-in person can do (spec 2026-11-23 §4.1). Self-only by
 * construction: every route acts on the CALLER's abilities in their space (the local service
 * bypass has no self → 403), so there is no user id in a path or a body.
 *   GET    /:orgId                          the AbilitiesDto                          read.ts
 *   PUT    /:orgId/metrics/:metric          { value, measured_on?, note? }             write.ts setMetric
 *   DELETE /:orgId/metrics/:metric                                                     write.ts deleteMetric
 *   PUT    /:orgId/exercises/:exerciseId    { one_rm_kg } | { from_set: { weight_kg, reps, formula? } }   write.ts setExerciseMax
 *   DELETE /:orgId/exercises/:exerciseId                                               write.ts deleteExerciseMax
 *   GET    /:orgId/history?metric=&exercise_id=  every value an ability has had, newest first   history.ts (2026-11-26)
 * Every write answers the fresh AbilitiesDto. The exercise id is bound to the shared list
 * (requireBoundObject) → 404 for an unknown one; an unknown metric is 400 invalid_metric.
 */
import { Hono } from 'hono'
import type { Context } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { MEMBERSHIP_DENIED_BODY, requireBoundObject, requireMembership } from '../middleware/org-access.js'
import { readAbilityHistory } from './history.js'
import { readAbilities } from './read.js'
import { deleteExerciseMax, deleteMetric, setExerciseMax, setMetric, type AbilityResult } from './write.js'

export function createAbilityRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  const m = requireMembership(supabase)
  const boundExercise = requireBoundObject(supabase, 'exercise', 'exerciseId')

  const respond = (c: Context<AppEnv>, r: AbilityResult) => (r.ok ? c.json(r.abilities) : c.json({ error: r.error }, r.status))

  app.get('/:orgId', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const abilities = await readAbilities(supabase, c.get('orgId'), userId)
    if (!abilities) return c.json({ error: 'read_failed' }, 500)
    return c.json(abilities)
  })

  app.get('/:orgId/history', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await readAbilityHistory(supabase, c.get('orgId'), userId, { metric: c.req.query('metric'), exercise_id: c.req.query('exercise_id') })
    return r.ok ? c.json({ entries: r.entries }) : c.json({ error: r.error }, r.status)
  })

  app.put('/:orgId/metrics/:metric', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const body = await c.req.json().catch(() => null)
    return respond(c, await setMetric(supabase, c.get('orgId'), userId, c.req.param('metric'), body))
  })

  app.delete('/:orgId/metrics/:metric', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    return respond(c, await deleteMetric(supabase, c.get('orgId'), userId, c.req.param('metric')))
  })

  app.put('/:orgId/exercises/:exerciseId', m, boundExercise, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const body = await c.req.json().catch(() => null)
    return respond(c, await setExerciseMax(supabase, c.get('orgId'), userId, c.req.param('exerciseId'), body))
  })

  app.delete('/:orgId/exercises/:exerciseId', m, boundExercise, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    return respond(c, await deleteExerciseMax(supabase, c.get('orgId'), userId, c.req.param('exerciseId')))
  })

  return app
}
