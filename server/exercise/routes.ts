/**
 * /api/exercises — the org's exercise library. Gate per route (docs/security/ACCESS-CONTROL-GATE.md):
 *   GET    /:orgId                                 G2 (any member reads the catalog)     read.ts list
 *   POST   /:orgId                                 G2 + G4 owner|coach + G5              create.ts
 *   GET    /:orgId/:exerciseId                     G2 + G3 (requireBoundObject)          read.ts
 *   PATCH  /:orgId/:exerciseId                     G2 + G4 + G3 + G5 (WRITABLE_FIELDS)   update.ts
 *   DELETE /:orgId/:exerciseId                     G2 + G4 + G3 — soft delete            update.ts
 *   PUT    /:orgId/:exerciseId/media/:kind         G2 + G4 + G3 + G8 (raw body → sniff)  media.ts
 *   DELETE /:orgId/:exerciseId/media/:kind         G2 + G4 + G3                          media.ts
 *   GET    /:orgId/:exerciseId/media-urls          G2 + G3 — signed URLs (1 h)           media.ts
 * Athletes read (slice 2 rule: the catalog is readable by every member); every mutation is
 * owner/coach. Denials are uniform: 403 non-member/role, 404 foreign or missing object.
 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { requireBoundObject, requireMembership, requireRole } from '../middleware/org-access.js'
import { createExercise } from './create.js'
import { listExercises, readExercise, readExerciseRow } from './read.js'
import { softDeleteExercise, updateExercise } from './update.js'
import { isMediaKind, MEDIA_LIMITS, removeExerciseMedia, signExerciseMedia, uploadExerciseMedia } from './media.js'
import { toExerciseDto } from './shared.js'

export function createExerciseRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  const m = requireMembership(supabase)
  const coach = requireRole('owner', 'coach')
  const bound = requireBoundObject(supabase, 'exercise', 'exerciseId')

  app.get('/:orgId', m, async (c) => {
    const list = await listExercises(supabase, c.get('orgId'), {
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
    const r = await createExercise(supabase, c.get('orgId'), c.get('userId'), body)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.exercise, 201)
  })

  app.get('/:orgId/:exerciseId', m, bound, async (c) => {
    const ex = await readExercise(supabase, c.get('orgId'), c.req.param('exerciseId'))
    if (!ex) return c.json({ error: 'not_found' }, 404)
    return c.json(ex)
  })

  app.patch('/:orgId/:exerciseId', m, coach, bound, async (c) => {
    const body = await c.req.json().catch(() => null)
    const r = await updateExercise(supabase, c.get('orgId'), c.req.param('exerciseId'), body)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.exercise)
  })

  app.delete('/:orgId/:exerciseId', m, coach, bound, async (c) => {
    const r = await softDeleteExercise(supabase, c.get('orgId'), c.req.param('exerciseId'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.body(null, 204)
  })

  app.put('/:orgId/:exerciseId/media/:kind', m, coach, bound, async (c) => {
    const kind = c.req.param('kind')
    if (!isMediaKind(kind)) return c.json({ error: 'invalid_kind' }, 400)
    // Cheap pre-check on the declared length; the engine re-checks the real byte count.
    const declared = Number(c.req.header('content-length') ?? '0')
    if (Number.isFinite(declared) && declared > MEDIA_LIMITS[kind]) return c.json({ error: 'payload_too_large' }, 413)
    const row = await readExerciseRow(supabase, c.get('orgId'), c.req.param('exerciseId'))
    if (!row) return c.json({ error: 'not_found' }, 404)
    const bytes = await c.req.arrayBuffer()
    const r = await uploadExerciseMedia(supabase, { orgId: c.get('orgId'), exerciseId: row.id, kind, bytes, previous: row.media ?? {} })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(toExerciseDto({ ...row, media: r.media }))
  })

  app.delete('/:orgId/:exerciseId/media/:kind', m, coach, bound, async (c) => {
    const kind = c.req.param('kind')
    if (!isMediaKind(kind)) return c.json({ error: 'invalid_kind' }, 400)
    const row = await readExerciseRow(supabase, c.get('orgId'), c.req.param('exerciseId'))
    if (!row) return c.json({ error: 'not_found' }, 404)
    const r = await removeExerciseMedia(supabase, { orgId: c.get('orgId'), exerciseId: row.id, kind, previous: row.media ?? {} })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(toExerciseDto({ ...row, media: r.media }))
  })

  app.get('/:orgId/:exerciseId/media-urls', m, bound, async (c) => {
    const row = await readExerciseRow(supabase, c.get('orgId'), c.req.param('exerciseId'))
    if (!row) return c.json({ error: 'not_found' }, 404)
    const urls = await signExerciseMedia(supabase, row)
    if (!urls) return c.json({ error: 'sign_failed' }, 500)
    return c.json(urls)
  })

  return app
}
