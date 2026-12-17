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
 *   (2026-12-17, the owner's list §3–5)
 *   GET    /:orgId/catalog                  every ability described once, with the current value     catalog.ts
 *   GET    /:orgId/tests?ability=           test results, newest first                                tests.ts
 *   POST   /:orgId/tests                    { ability, value | left/right, tested_on?, note?, exercise_id? }
 *   DELETE /:orgId/tests/:id  · POST /:orgId/tests/:id/restore
 *   POST   /:orgId/tests/own                a test of your own (for a requirement profile)
 *   GET    /:orgId/questions                open questions of the last 7 days' sessions               questions.ts
 *   GET    /:orgId/sessions/:sessionId/questions
 *   POST   /:orgId/sessions/:sessionId/questions/:exerciseId   { answer, value? }
 *   GET    /:orgId/profiles · POST /:orgId/profiles · GET /:orgId/profiles/:id (?level=, with the gap)    profiles.ts
 *   PATCH  /:orgId/profiles/:id · PUT /:orgId/profiles/:id/items · POST /:orgId/profiles/:id/copy · DELETE /:orgId/profiles/:id
 * Every write answers the fresh AbilitiesDto. The exercise id is bound to the shared list
 * (requireBoundObject) → 404 for an unknown one; an unknown metric is 400 invalid_metric.
 */
import { deleteOwnZone, setOwnZone } from './zones-own.js'
import { Hono } from 'hono'
import type { Context } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { MEMBERSHIP_DENIED_BODY, requireBoundObject, requireMembership } from '../middleware/org-access.js'
import { readCatalog } from './catalog.js'
import { readAbilityHistory } from './history.js'
import { answerQuestion, readOpenQuestions, readSessionQuestions } from './questions.js'
import { copyProfile, createProfile, deleteProfile, getProfile, listProfiles, profileGap, setProfileItems, updateProfile } from './profiles.js'
import { createOwnTest, listTests, recordTest, removeTest, restoreTest } from './tests.js'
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

  app.put('/:orgId/zones/:zone', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const body = await c.req.json().catch(() => null)
    return respond(c, await setOwnZone(supabase, c.get('orgId'), userId, c.req.param('zone'), body))
  })

  app.delete('/:orgId/zones/:zone', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    return respond(c, await deleteOwnZone(supabase, c.get('orgId'), userId, c.req.param('zone')))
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

  const fail = (c: Context<AppEnv>, r: { status: number; error: string; message?: string }) =>
    c.json({ error: r.error, ...(r.message ? { message: r.message } : {}) }, r.status as 400)

  app.get('/:orgId/catalog', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const catalog = await readCatalog(supabase, c.get('orgId'), userId)
    return catalog ? c.json({ abilities: catalog }) : c.json({ error: 'read_failed' }, 500)
  })

  app.get('/:orgId/tests', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await listTests(supabase, c.get('orgId'), userId, c.req.query('ability'))
    return r.ok ? c.json({ results: r.value }) : fail(c, r)
  })

  app.post('/:orgId/tests/own', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await createOwnTest(supabase, userId, await c.req.json().catch(() => null))
    return r.ok ? c.json(r.value, 201) : fail(c, r)
  })

  app.post('/:orgId/tests', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await recordTest(supabase, c.get('orgId'), userId, await c.req.json().catch(() => null))
    return r.ok ? c.json(r.value, 201) : fail(c, r)
  })

  app.delete('/:orgId/tests/:id', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await removeTest(supabase, c.get('orgId'), userId, c.req.param('id'))
    return r.ok ? c.json(r.value) : fail(c, r)
  })

  app.post('/:orgId/tests/:id/restore', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await restoreTest(supabase, c.get('orgId'), userId, c.req.param('id'))
    return r.ok ? c.json(r.value) : fail(c, r)
  })

  app.get('/:orgId/questions', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const q = await readOpenQuestions(supabase, c.get('orgId'), userId)
    return q ? c.json({ questions: q }) : c.json({ error: 'read_failed' }, 500)
  })

  app.get('/:orgId/sessions/:sessionId/questions', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const q = await readSessionQuestions(supabase, c.get('orgId'), userId, c.req.param('sessionId'))
    if (q === undefined) return c.json({ error: 'read_failed' }, 500)
    return q === null ? c.json({ error: 'not_found' }, 404) : c.json({ questions: q })
  })

  app.post('/:orgId/sessions/:sessionId/questions/:exerciseId', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await answerQuestion(supabase, c.get('orgId'), userId, c.req.param('sessionId'), c.req.param('exerciseId'), await c.req.json().catch(() => null))
    return r.ok ? c.json(r.value) : fail(c, r)
  })

  // requirement profiles (2026-12-17, the owner's list §6)
  const user = (c: Context<AppEnv>) => c.get('userId') as string | undefined
  app.get('/:orgId/profiles', m, async (c) => {
    const u = user(c)
    if (!u) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const list = await listProfiles(supabase, u)
    return list ? c.json({ profiles: list }) : c.json({ error: 'read_failed' }, 500)
  })
  app.post('/:orgId/profiles', m, async (c) => {
    const u = user(c)
    if (!u) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await createProfile(supabase, c.get('orgId'), u, await c.req.json().catch(() => null))
    return r.ok ? c.json(r.value, 201) : fail(c, r)
  })
  app.get('/:orgId/profiles/:id', m, async (c) => {
    const u = user(c)
    if (!u) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await profileGap(supabase, c.get('orgId'), u, c.req.param('id'), c.req.query('level'))
    return r.ok ? c.json(r.value) : fail(c, r)
  })
  app.get('/:orgId/profiles/:id/items', m, async (c) => {
    const u = user(c)
    if (!u) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await getProfile(supabase, u, c.req.param('id'))
    return r.ok ? c.json(r.value) : fail(c, r)
  })
  app.patch('/:orgId/profiles/:id', m, async (c) => {
    const u = user(c)
    if (!u) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await updateProfile(supabase, u, c.req.param('id'), await c.req.json().catch(() => null))
    return r.ok ? c.json(r.value) : fail(c, r)
  })
  app.put('/:orgId/profiles/:id/items', m, async (c) => {
    const u = user(c)
    if (!u) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await setProfileItems(supabase, u, c.req.param('id'), await c.req.json().catch(() => null))
    return r.ok ? c.json(r.value) : fail(c, r)
  })
  app.post('/:orgId/profiles/:id/copy', m, async (c) => {
    const u = user(c)
    if (!u) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await copyProfile(supabase, c.get('orgId'), u, c.req.param('id'))
    return r.ok ? c.json(r.value, 201) : fail(c, r)
  })
  app.delete('/:orgId/profiles/:id', m, async (c) => {
    const u = user(c)
    if (!u) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await deleteProfile(supabase, u, c.req.param('id'))
    return r.ok ? c.json(r.value) : fail(c, r)
  })

  return app
}
