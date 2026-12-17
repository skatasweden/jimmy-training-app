/**
 * /api/exercises — the ONE shared exercise list (spec 2026-11-22 §4.4). The `:orgId` in the path
 * is the caller's own space (membership check = "you are signed in and this is your space"); the
 * exercises themselves belong to nobody.
 *   GET    /:orgId                                 the whole list (search + filters;       read.ts
 *                                                  has_video=false = the ones to film, in order)
 *   POST   /:orgId                                 get-or-create by name (201 new / 200 existing) create.ts
 *   GET    /:orgId/:exerciseId                                                             read.ts
 *   PATCH  /:orgId/:exerciseId                     409 exercise_exists on a name clash     update.ts
 *   DELETE /:orgId/:exerciseId                     soft delete; 409 exercise_in_use        update.ts
 * Changing an exercise (PATCH, DELETE, media) is for the account that added it — 403
 * not_your_exercise for everybody else; reading and using it is for everybody.
 *   PUT    /:orgId/:exerciseId/media/:kind         raw body → sniff                        media.ts
 *   DELETE /:orgId/:exerciseId/media/:kind                                                 media.ts
 *   GET    /:orgId/:exerciseId/media-urls          signed URLs (1 h)                       media.ts
 *   GET    /:orgId/images                          { images: id → signed image URL } (1 h) media.ts
 *   GET    /names                                  id → { sv, en, fi … } (no space needed) translations.ts
 *   PUT    /:orgId/:exerciseId/translations/:lang  { name, description? } — anybody         translations.ts
 *   DELETE /:orgId/:exerciseId/translations/:lang                                          translations.ts
 * A missing or deleted exercise id answers the uniform 404.
 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { requireBoundObject, requireMembership, requireRole } from '../middleware/org-access.js'
import { createExercise } from './create.js'
import { listExercises, parseHasVideo, readExercise, readExerciseRow } from './read.js'
import { softDeleteExercise, updateExercise } from './update.js'
import { listExerciseNames, removeExerciseTranslation, setExerciseTranslation } from './translations.js'
import { declaredTooLarge, isMediaKind, setExerciseMedia, signAllExerciseImages, signExerciseMedia } from './media.js'

export function createExerciseRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  const m = requireMembership(supabase)
  const coach = requireRole('owner', 'coach')
  const bound = requireBoundObject(supabase, 'exercise', 'exerciseId')

  // id → { sv, en, fi … } for every exercise — the app shows names in the reader's language. The
  // list is shared by everybody, so no space is needed (registered before /:orgId).
  app.get('/names', async (c) => {
    const names = await listExerciseNames(supabase)
    if (!names) return c.json({ error: 'list_failed' }, 500)
    return c.json(names)
  })

  app.get('/:orgId', m, async (c) => {
    const list = await listExercises(supabase, {
      q: c.req.query('q'),
      movement_pattern: c.req.query('movement_pattern'),
      load_type: c.req.query('load_type'),
      equipment: c.req.query('equipment'),
      has_video: parseHasVideo(c.req.query('has_video')),
    })
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  // Every exercise's image in one call — the gallery's thumbnails (registered before /:orgId/:exerciseId).
  app.get('/:orgId/images', m, async (c) => {
    const r = await signAllExerciseImages(supabase)
    if (!r) return c.json({ error: 'sign_failed' }, 500)
    return c.json(r)
  })

  // A translation improves the shared list for everybody: any account may add or correct one.
  app.put('/:orgId/:exerciseId/translations/:lang', m, bound, async (c) => {
    const body = await c.req.json().catch(() => null)
    const r = await setExerciseTranslation(supabase, c.req.param('exerciseId'), c.req.param('lang'), body)
    if (!r.ok) return c.json({ error: r.error, message: r.message }, r.status)
    return c.json(r.exercise)
  })

  app.delete('/:orgId/:exerciseId/translations/:lang', m, bound, async (c) => {
    const r = await removeExerciseTranslation(supabase, c.req.param('exerciseId'), c.req.param('lang'))
    if (!r.ok) return c.json({ error: r.error, message: r.message }, r.status)
    return c.json(r.exercise)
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
    if (declaredTooLarge(kind, c.req.header('content-length'))) return c.json({ error: 'payload_too_large' }, 413)
    const r = await setExerciseMedia(supabase, { exerciseId: c.req.param('exerciseId'), actorUserId: c.get('userId'), kind, bytes: await c.req.arrayBuffer() })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.exercise)
  })

  app.delete('/:orgId/:exerciseId/media/:kind', m, coach, bound, async (c) => {
    const kind = c.req.param('kind')
    if (!isMediaKind(kind)) return c.json({ error: 'invalid_kind' }, 400)
    const r = await setExerciseMedia(supabase, { exerciseId: c.req.param('exerciseId'), actorUserId: c.get('userId'), kind, bytes: null })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.exercise)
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
