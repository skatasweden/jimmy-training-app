/**
 * /api/assignments — athlete ↔ program. Gate per route (docs/security/ACCESS-CONTROL-GATE.md):
 *   GET    /:orgId                       G2 (+G6: an athlete gets ONLY their own rows)         read.ts list
 *   GET    /:orgId/mine                  G2 + G6 (self by construction)                          read.ts mine
 *   POST   /:orgId                       G2 + G4 owner|coach + G5 + G3 (program live, athlete member) create.ts
 *   POST   /:orgId/self                  G2 + G6 (self) + G5 + G3 (program)                     create.ts (same engine)
 *   GET    /:orgId/:assignmentId         G2 + G3+G6 (requireBoundOwnedObject)                   read.ts one (+days)
 *   PATCH  /:orgId/:assignmentId         G2 + G4 owner|coach + G3+G6 + G5 (WRITABLE_FIELDS)     update.ts
 *   POST   …/pause|resume|complete|cancel G2 + G3+G6                                            status.ts
 *   POST   …/advance {program_day_id}    G2 + G3+G6 + G3 (day ∈ program, = current next)        advance.ts
 * Denials are uniform: 403 non-member/role, 404 foreign / missing / another athlete's row,
 * 400 for a foreign program / non-member athlete in a body, 409 for the one-open rule, illegal
 * transitions and a moved cursor. `?date=YYYY-MM-DD` = the caller's local day (schedule maths).
 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { MEMBERSHIP_DENIED_BODY, objectDenied, requireBoundOwnedObject, requireMembership, requireRole } from '../middleware/org-access.js'
import { advanceAssignmentCursor } from './advance.js'
import { createAssignment } from './create.js'
import { listAssignments, listMyAssignments, readAssignment } from './read.js'
import { transitionAssignment } from './status.js'
import { updateAssignment } from './update.js'
import { isTransition, isUuid, parseDateParam, parseStatusFilter, TRANSITIONS } from './validate.js'
import { readSkippedItems, SKIPPED_LIMIT_DEFAULT, SKIPPED_LIMIT_MAX } from '../assignment-plan/read.js'

export function createAssignmentRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  const m = requireMembership(supabase)
  const coach = requireRole('owner', 'coach')
  const bound = requireBoundOwnedObject(supabase, 'assignment', 'assignmentId')

  app.get('/:orgId', m, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const statuses = parseStatusFilter(c.req.query('status'))
    if (!statuses.ok) return c.json({ error: statuses.error }, 400)
    const role = c.get('memberRole')
    const userId = c.get('userId')
    const isCoach = role === 'owner' || role === 'coach' || userId === null
    const athleteFilter = c.req.query('athlete_user_id')
    const programFilter = c.req.query('program_id')
    if (athleteFilter !== undefined && !isUuid(athleteFilter)) return c.json({ error: 'invalid_athlete' }, 400)
    if (programFilter !== undefined && !isUuid(programFilter)) return c.json({ error: 'invalid_program' }, 400)
    // G6: an athlete asking for someone else's rows gets the uniform object denial.
    if (!isCoach && athleteFilter && userId && athleteFilter.toLowerCase() !== userId.toLowerCase()) return objectDenied(c)
    const list = await listAssignments(
      supabase,
      c.get('orgId'),
      { athleteUserId: athleteFilter, programId: programFilter, statuses: statuses.value, date: date.value },
      isCoach ? null : userId,
    )
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.get('/:orgId/mine', m, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403) // the local service bypass has no "mine"
    const list = await listMyAssignments(supabase, c.get('orgId'), userId, date.value)
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.post('/:orgId', m, coach, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const body = await c.req.json().catch(() => null)
    const r = await createAssignment(supabase, c.get('orgId'), c.get('userId'), body, { self: false, date: date.value })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.assignment, 201)
  })

  app.post('/:orgId/self', m, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const body = await c.req.json().catch(() => null)
    const r = await createAssignment(supabase, c.get('orgId'), c.get('userId'), body, { self: true, date: date.value })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.assignment, 201)
  })

  function parseSkippedLimit(raw: string | undefined): number | null {
    if (raw === undefined || raw === '') return SKIPPED_LIMIT_DEFAULT
    if (!/^\d{1,3}$/.test(raw)) return null
    const n = Number(raw)
    return n >= 1 && n <= SKIPPED_LIMIT_MAX ? n : null
  }

  app.get('/:orgId/mine/skipped', m, async (c) => {
    const limit = parseSkippedLimit(c.req.query('limit'))
    if (limit === null) return c.json({ error: 'invalid_limit' }, 400)
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403) // the local service bypass has no "mine"
    const list = await readSkippedItems(supabase, c.get('orgId'), userId, limit)
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.get('/:orgId/skipped', m, async (c) => {
    const limit = parseSkippedLimit(c.req.query('limit'))
    if (limit === null) return c.json({ error: 'invalid_limit' }, 400)
    const athlete = c.req.query('athlete_user_id')
    if (!isUuid(athlete)) return c.json({ error: 'invalid_athlete' }, 400)
    // G6: self or coach — same rule as requireSelfOrCoach, applied to the query param
    const role = c.get('memberRole')
    const userId = c.get('userId')
    const isCoach = role === 'owner' || role === 'coach' || userId === null
    if (!isCoach && (!userId || athlete.toLowerCase() !== userId.toLowerCase())) return objectDenied(c)
    const list = await readSkippedItems(supabase, c.get('orgId'), athlete, limit)
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.get('/:orgId/:assignmentId', m, bound, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const a = await readAssignment(supabase, c.get('orgId'), c.req.param('assignmentId'), date.value)
    if (!a) return c.json({ error: 'not_found' }, 404)
    return c.json(a)
  })

  app.patch('/:orgId/:assignmentId', m, coach, bound, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const body = await c.req.json().catch(() => null)
    const r = await updateAssignment(supabase, c.get('orgId'), c.req.param('assignmentId'), body, date.value)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.assignment)
  })

  for (const transition of TRANSITIONS) {
    app.post(`/:orgId/:assignmentId/${transition}`, m, bound, async (c) => {
      const date = parseDateParam(c.req.query('date'))
      if (!date.ok) return c.json({ error: date.error }, 400)
      if (!isTransition(transition)) return c.json({ error: 'not_found' }, 404)
      const r = await transitionAssignment(supabase, c.get('orgId'), c.req.param('assignmentId'), transition, date.value)
      if (!r.ok) return c.json({ error: r.error }, r.status)
      return c.json(r.assignment)
    })
  }

  app.post('/:orgId/:assignmentId/advance', m, bound, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const body = (await c.req.json().catch(() => null)) as { program_day_id?: unknown } | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'invalid_body' }, 400)
    const r = await advanceAssignmentCursor(supabase, { orgId: c.get('orgId'), assignmentId: c.req.param('assignmentId'), programDayId: body.program_day_id, date: date.value })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.assignment)
  })

  return app
}
