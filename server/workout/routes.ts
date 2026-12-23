/**
 * /api/workouts — the org's workouts ("pass"). Gate per route (docs/security/ACCESS-CONTROL-GATE.md):
 *   GET    /:orgId                          G2 (any member reads the catalog)              read.ts list
 *   POST   /:orgId                          G2 + G4 owner|coach + G5 + G3 (rows→exercises)  create.ts
 *   GET    /:orgId/:workoutId               G2 + G3 (requireBoundObject)                   read.ts
 *   PATCH  /:orgId/:workoutId               G2 + G4 + G3 + G5 (WRITABLE_FIELDS)            update.ts
 *   PUT    /:orgId/:workoutId/rows          G2 + G4 + G3 + G5 (row allow-list) + G3 (rows)  rows.ts
 *   DELETE /:orgId/:workoutId               G2 + G4 + G3 — soft delete                     update.ts
 *   POST   /:orgId/:workoutId/duplicate     G2 + G4 + G3 → create.ts                        duplicate.ts
 *   PUT    /:orgId/:workoutId/cover         G2 + G4 + G3 + G8 (raw image body → sniff)       media/cover.ts
 *   DELETE /:orgId/:workoutId/cover         G2 + G4 + G3                                    media/cover.ts
 * Every workout answer carries `coach` resolved for the caller (the guides in their own numbers).
 * Athletes read (slice 2 rule); every mutation is owner/coach. Denials are uniform: 403
 * non-member/role, 404 foreign or missing object, 400 for a foreign exercise/row id in a body.
 */
import { Hono } from 'hono'
import type { Context } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { requireBoundObject, requireMembership, requireRole } from '../middleware/org-access.js'
import { MEDIA_LIMITS } from '../media/engine.js'
import { removeCover, uploadCover } from '../media/cover.js'
import { createWorkout } from './create.js'
import { duplicateWorkout } from './duplicate.js'
import { listWorkouts, personalizeWorkout, readWorkout } from './read.js'
import { replaceWorkoutRows } from './rows.js'
import type { WorkoutDto } from './shared.js'
import { softDeleteWorkout, updateWorkout } from './update.js'

export function createWorkoutRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  const m = requireMembership(supabase)
  const coach = requireRole('owner', 'coach')
  const bound = requireBoundObject(supabase, 'workout', 'workoutId')
  /** Every workout answer carries the coach script in the CALLER's own numbers (read.ts personalizeWorkout). */
  const mine = (c: Context<AppEnv>, w: WorkoutDto) => personalizeWorkout(supabase, c.get('orgId'), c.get('userId'), w)

  app.get('/:orgId', m, async (c) => {
    const list = await listWorkouts(supabase, c.get('orgId'), { q: c.req.query('q'), tag: c.req.query('tag') })
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.post('/:orgId', m, coach, async (c) => {
    const body = await c.req.json().catch(() => null)
    const r = await createWorkout(supabase, c.get('orgId'), c.get('userId'), body)
    if (!r.ok) return c.json({ error: r.error, ...(r.message ? { message: r.message } : {}) }, r.status)
    return c.json(await mine(c, r.workout), 201)
  })

  app.get('/:orgId/:workoutId', m, bound, async (c) => {
    const w = await readWorkout(supabase, c.get('orgId'), c.req.param('workoutId'))
    if (!w) return c.json({ error: 'not_found' }, 404)
    return c.json(await mine(c, w))
  })

  app.patch('/:orgId/:workoutId', m, coach, bound, async (c) => {
    const body = await c.req.json().catch(() => null)
    const r = await updateWorkout(supabase, c.get('orgId'), c.req.param('workoutId'), body)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(await mine(c, r.workout))
  })

  app.put('/:orgId/:workoutId/rows', m, coach, bound, async (c) => {
    const body = (await c.req.json().catch(() => null)) as { rows?: unknown; blocks?: unknown } | null
    if (!body || typeof body !== 'object') return c.json({ error: 'invalid_body' }, 400)
    const r = await replaceWorkoutRows(supabase, c.get('orgId'), c.req.param('workoutId'), body.rows, body.blocks)
    if (!r.ok) return c.json({ error: r.error, ...(r.message ? { message: r.message } : {}) }, r.status)
    return c.json(await mine(c, r.workout))
  })

  app.delete('/:orgId/:workoutId', m, coach, bound, async (c) => {
    const r = await softDeleteWorkout(supabase, c.get('orgId'), c.req.param('workoutId'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.body(null, 204)
  })

  app.post('/:orgId/:workoutId/duplicate', m, coach, bound, async (c) => {
    const r = await duplicateWorkout(supabase, c.get('orgId'), c.get('userId'), c.req.param('workoutId'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(await mine(c, r.workout), 201)
  })

  // The cover is ONE image through the shared engine (G8): declared length pre-check, then the
  // engine re-checks the real byte count + magic bytes. Both verbs answer the full DTO (cover_url).
  app.put('/:orgId/:workoutId/cover', m, coach, bound, async (c) => {
    const declared = Number(c.req.header('content-length') ?? '0')
    if (Number.isFinite(declared) && declared > MEDIA_LIMITS.image) return c.json({ error: 'payload_too_large' }, 413)
    const bytes = await c.req.arrayBuffer()
    const r = await uploadCover(supabase, { owner: 'workout', orgId: c.get('orgId'), id: c.req.param('workoutId'), bytes })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    const w = await readWorkout(supabase, c.get('orgId'), c.req.param('workoutId'))
    if (!w) return c.json({ error: 'not_found' }, 404)
    return c.json(await mine(c, w))
  })

  app.delete('/:orgId/:workoutId/cover', m, coach, bound, async (c) => {
    const r = await removeCover(supabase, { owner: 'workout', orgId: c.get('orgId'), id: c.req.param('workoutId') })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    const w = await readWorkout(supabase, c.get('orgId'), c.req.param('workoutId'))
    if (!w) return c.json({ error: 'not_found' }, 404)
    return c.json(await mine(c, w))
  })

  return app
}
