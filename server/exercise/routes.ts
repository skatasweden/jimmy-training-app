/**
 * /api/exercises — the ONE shared exercise list (spec 2026-11-22 §4.4). The `:orgId` in the path
 * is the caller's own space (membership check = "you are signed in and this is your space"); the
 * exercises themselves belong to nobody.
 *   GET    /:orgId                                 the whole list (search + filters)       read.ts
 *   POST   /:orgId                                 get-or-create by name (201 new / 200 existing) create.ts
 *   GET    /:orgId/:exerciseId                                                             read.ts
 *   PATCH  /:orgId/:exerciseId                     409 exercise_exists on a name clash     update.ts
 *   DELETE /:orgId/:exerciseId                     soft delete; 409 exercise_in_use        update.ts
 * Changing an exercise (PATCH, DELETE, media) is for the account that added it — 403
 * not_your_exercise for everybody else; reading and using it is for everybody.
 *   PUT    /:orgId/:exerciseId/media/:kind         raw body → sniff                        media.ts
 *   DELETE /:orgId/:exerciseId/media/:kind                                                 media.ts
 *   GET    /:orgId/:exerciseId/media-urls          signed URLs (1 h)                       media.ts
 * A missing or deleted exercise id answers the uniform 404.
 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { requireBoundObject, requireMembership, requireRole } from '../middleware/org-access.js'
import { createExercise } from './create.js'
import { listExercises, readExercise, readExerciseRow } from './read.js'
import { softDeleteExercise, updateExercise } from './update.js'
import { isMediaKind, MEDIA_LIMITS, removeExerciseMedia, signExerciseMedia, uploadExerciseMedia } from './media.js'
import { canEditExercise, toExerciseDto } from './shared.js'

export function createExerciseRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  const m = requireMembership(supabase)
  const coach = requireRole('owner', 'coach')
  const bound = requireBoundObject(supabase, 'exercise', 'exerciseId')

  app.get('/:orgId', m, async (c) => {
    const list = await listExercises(supabase, {
      q: c.req.query('q'),
      movement_pattern: c.req.query('movement_pattern'),
      load_type: c.req.query('load_type'),
      equipment: c.req.query('equipment'),
    })
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.post('/:orgId', m, coach, async (c) => {
    const body = await c.req.json().catch(() => null)
    const r = await createExercise(supabase, c.get('userId'), body)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.exercise, r.created ? 201 : 200)
  })

  app.get('/:orgId/:exerciseId', m, bound, async (c) => {
    const ex = await readExercise(supabase, c.req.param('exerciseId'))
    if (!ex) return c.json({ error: 'not_found' }, 404)
    return c.json(ex)
  })

  app.patch('/:orgId/:exerciseId', m, coach, bound, async (c) => {
    const body = await c.req.json().catch(() => null)
    const r = await updateExercise(supabase, c.req.param('exerciseId'), c.get('userId'), body)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.exercise)
  })

  app.delete('/:orgId/:exerciseId', m, coach, bound, async (c) => {
    const r = await softDeleteExercise(supabase, c.req.param('exerciseId'), c.get('userId'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.body(null, 204)
  })

  app.put('/:orgId/:exerciseId/media/:kind', m, coach, bound, async (c) => {
    const kind = c.req.param('kind')
    if (!isMediaKind(kind)) return c.json({ error: 'invalid_kind' }, 400)
    // Cheap pre-check on the declared length; the engine re-checks the real byte count.
    const declared = Number(c.req.header('content-length') ?? '0')
    if (Number.isFinite(declared) && declared > MEDIA_LIMITS[kind]) return c.json({ error: 'payload_too_large' }, 413)
    const row = await readExerciseRow(supabase, c.req.param('exerciseId'))
    if (!row) return c.json({ error: 'not_found' }, 404)
    if (!canEditExercise(row, c.get('userId'))) return c.json({ error: 'not_your_exercise' }, 403)
    const bytes = await c.req.arrayBuffer()
    const r = await uploadExerciseMedia(supabase, { exerciseId: row.id, kind, bytes, previous: row.media ?? {} })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(toExerciseDto({ ...row, media: r.media }))
  })

  app.delete('/:orgId/:exerciseId/media/:kind', m, coach, bound, async (c) => {
    const kind = c.req.param('kind')
    if (!isMediaKind(kind)) return c.json({ error: 'invalid_kind' }, 400)
    const row = await readExerciseRow(supabase, c.req.param('exerciseId'))
    if (!row) return c.json({ error: 'not_found' }, 404)
    if (!canEditExercise(row, c.get('userId'))) return c.json({ error: 'not_your_exercise' }, 403)
    const r = await removeExerciseMedia(supabase, { exerciseId: row.id, kind, previous: row.media ?? {} })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(toExerciseDto({ ...row, media: r.media }))
  })

  app.get('/:orgId/:exerciseId/media-urls', m, bound, async (c) => {
    const row = await readExerciseRow(supabase, c.req.param('exerciseId'))
    if (!row) return c.json({ error: 'not_found' }, 404)
    const urls = await signExerciseMedia(supabase, row)
    if (!urls) return c.json({ error: 'sign_failed' }, 500)
    return c.json(urls)
  })

  return app
}
