/**
 * /api/programs — the org's programs. Gate per route (docs/security/ACCESS-CONTROL-GATE.md):
 *   GET    /:orgId                          G2 (any member reads the catalog)              read.ts list
 *   POST   /:orgId                          G2 + G4 owner|coach + G5 + G3 (days→workouts)   create.ts
 *   GET    /:orgId/:programId               G2 + G3 (requireBoundObject)                   read.ts
 *   GET    /:orgId/:programId/content       G2 + G3 — days → workouts → rows → exercises     explore/read.ts readOwnProgramContent
 *   PATCH  /:orgId/:programId               G2 + G4 + G3 + G5 (WRITABLE_FIELDS) + mode lock update.ts
 *   PUT    /:orgId/:programId/days          G2 + G4 + G3 + G5 (day allow-list) + G3 (days)  days.ts
 *   DELETE /:orgId/:programId               G2 + G4 + G3 — soft delete (409 program_in_use while OPEN assignments exist) update.ts
 *   POST   /:orgId/:programId/duplicate     G2 + G4 + G3 → create.ts                        duplicate.ts
 *   PUT    /:orgId/:programId/cover         G2 + G4 + G3 + G8 (raw image body → sniff)       media/cover.ts
 *   DELETE /:orgId/:programId/cover         G2 + G4 + G3                                    media/cover.ts
 * Athletes read (slice 2 rule); every mutation is owner/coach. Denials are uniform: 403
 * non-member/role, 404 foreign or missing object, 400 for a foreign workout/day id in a body,
 * 409 mode_locked when the schedule mode would change under existing days OR assignments (slice 6).

 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { requireBoundObject, requireMembership, requireRole } from '../middleware/org-access.js'
import { MEDIA_LIMITS } from '../media/engine.js'
import { removeCover, uploadCover } from '../media/cover.js'
import { createProgram } from './create.js'
import { duplicateProgram } from './duplicate.js'
import { listPrograms, readProgram } from './read.js'
import { replaceProgramDays } from './days.js'
import { softDeleteProgram, updateProgram } from './update.js'
import { readOwnProgramContent } from '../explore/read.js'

export function createProgramRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  const m = requireMembership(supabase)
  const coach = requireRole('owner', 'coach')
  const bound = requireBoundObject(supabase, 'program', 'programId')

  app.get('/:orgId', m, async (c) => {
    const list = await listPrograms(supabase, c.get('orgId'), { q: c.req.query('q'), mode: c.req.query('mode') })
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.post('/:orgId', m, coach, async (c) => {
    const body = await c.req.json().catch(() => null)
    const r = await createProgram(supabase, c.get('orgId'), c.get('userId'), body)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.program, 201)
  })

  app.get('/:orgId/:programId', m, bound, async (c) => {
    const p = await readProgram(supabase, c.get('orgId'), c.req.param('programId'))
    if (!p) return c.json({ error: 'not_found' }, 404)
    return c.json(p)
  })

  // Everything in it, read-only — the same closure as a public program's page ("Visa innehåll").
  app.get('/:orgId/:programId/content', m, bound, async (c) => {
    const p = await readOwnProgramContent(supabase, c.get('orgId'), c.req.param('programId'))
    if (!p) return c.json({ error: 'not_found' }, 404)
    return c.json(p)
  })

  app.patch('/:orgId/:programId', m, coach, bound, async (c) => {
    const body = await c.req.json().catch(() => null)
    const r = await updateProgram(supabase, c.get('orgId'), c.req.param('programId'), body)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.program)
  })

  app.put('/:orgId/:programId/days', m, coach, bound, async (c) => {
    const body = (await c.req.json().catch(() => null)) as { days?: unknown } | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'invalid_body' }, 400)
    const r = await replaceProgramDays(supabase, c.get('orgId'), c.req.param('programId'), body.days)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.program)
  })

  app.delete('/:orgId/:programId', m, coach, bound, async (c) => {
    const r = await softDeleteProgram(supabase, c.get('orgId'), c.req.param('programId'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.body(null, 204)
  })

  app.post('/:orgId/:programId/duplicate', m, coach, bound, async (c) => {
    const r = await duplicateProgram(supabase, c.get('orgId'), c.get('userId'), c.req.param('programId'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.program, 201)
  })

  // The cover is ONE image through the shared engine (G8): declared length pre-check, then the
  // engine re-checks the real byte count + magic bytes. Both verbs answer the full DTO (cover_url).
  app.put('/:orgId/:programId/cover', m, coach, bound, async (c) => {
    const declared = Number(c.req.header('content-length') ?? '0')
    if (Number.isFinite(declared) && declared > MEDIA_LIMITS.image) return c.json({ error: 'payload_too_large' }, 413)
    const bytes = await c.req.arrayBuffer()
    const r = await uploadCover(supabase, { owner: 'program', orgId: c.get('orgId'), id: c.req.param('programId'), bytes })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    const p = await readProgram(supabase, c.get('orgId'), c.req.param('programId'))
    if (!p) return c.json({ error: 'not_found' }, 404)
    return c.json(p)
  })

  app.delete('/:orgId/:programId/cover', m, coach, bound, async (c) => {
    const r = await removeCover(supabase, { owner: 'program', orgId: c.get('orgId'), id: c.req.param('programId') })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    const p = await readProgram(supabase, c.get('orgId'), c.req.param('programId'))
    if (!p) return c.json({ error: 'not_found' }, 404)
    return c.json(p)
  })

  return app
}
