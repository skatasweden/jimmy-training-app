/**
 * /api/assignments/:orgId/:assignmentId/plan — the athlete's queue. Gate per route
 * (docs/security/ACCESS-CONTROL-GATE.md):
 *   ALL routes                 G1 (auth wall) + G2 (requireMembership) + G3+G6 (requireBoundOwnedObject
 *                              assignment — the caller's own, or coach/owner; uniform 404 otherwise)
 *   item ids in the path/body  the assignment bind owns EVERY 404; an item id inside a bound
 *                              assignment that's foreign/missing/already-finished is an item-level
 *                              issue, never a second existence oracle — 409 (skip/done/reorder/move/
 *                              remove) or 400 invalid_item (add's body-referenced after_item_id,
 *                              same convention as invalid_workout) — controller ruling, fix round 1
 *   POST bodies                G5 positive allow-lists (validate.ts)
 * Every mutation answers the fresh AssignmentDto (plan embedded). ?date= = the caller's local day.
 * The athlete-vs-coach distinction only decides `source` on add — both may act on the plan.
 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { requireBoundOwnedObject, requireMembership } from '../middleware/org-access.js'
import { parseDateParam } from '../assignment/validate.js'
import { skipPlanItem, completePlanItem } from './finish.js'
import { reorderPlanItems } from './reorder.js'
import { addPlanItem } from './add.js'
import { removePlanItem } from './remove.js'
import { movePlanItem } from './move.js'
import { readPlan } from './read.js'
import { readAssignmentRow } from '../assignment/read.js'
import { readProgramsWithDays } from '../program/read.js'
import { isUuid, normalizeAdd, normalizeMove, normalizeReorder, normalizeSkip } from './validate.js'

export function createAssignmentPlanRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  const m = requireMembership(supabase)
  const bound = requireBoundOwnedObject(supabase, 'assignment', 'assignmentId')

  app.get('/:orgId/:assignmentId/plan', m, bound, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const orgId = c.get('orgId')
    const assignmentId = c.req.param('assignmentId')
    const row = await readAssignmentRow(supabase, orgId, assignmentId)
    if (!row) return c.json({ error: 'not_found' }, 404)
    const programs = await readProgramsWithDays(supabase, orgId, [row.program_id])
    const program = programs?.get(row.program_id)
    if (!programs) return c.json({ error: 'list_failed' }, 500)
    if (!program) return c.json({ error: 'not_found' }, 404)
    const plan = await readPlan(supabase, orgId, row, program.schedule_mode, date.value ?? new Date().toISOString().slice(0, 10))
    if (!plan) return c.json({ error: 'list_failed' }, 500)
    return c.json(plan)
  })

  app.post('/:orgId/:assignmentId/plan/reorder', m, bound, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const v = normalizeReorder(await c.req.json().catch(() => null))
    if (!v.ok) return c.json({ error: v.error }, 400)
    const r = await reorderPlanItems(supabase, c.get('orgId'), c.req.param('assignmentId'), v.value.item_ids, v.value.plan_version, date.value)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.assignment)
  })

  app.post('/:orgId/:assignmentId/plan/items', m, bound, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const v = normalizeAdd(await c.req.json().catch(() => null))
    if (!v.ok) return c.json({ error: v.error }, 400)
    const role = c.get('memberRole')
    const source = role === 'owner' || role === 'coach' ? 'coach' as const : 'athlete' as const
    const r = await addPlanItem(supabase, c.get('orgId'), c.req.param('assignmentId'), v.value.workout_id, v.value.after_item_id, source, date.value)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.assignment)
  })

  app.post('/:orgId/:assignmentId/plan/items/:itemId/skip', m, bound, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const itemId = c.req.param('itemId')
    if (!isUuid(itemId)) return c.json({ error: 'not_found' }, 404)
    const v = normalizeSkip(await c.req.json().catch(() => null))
    if (!v.ok) return c.json({ error: v.error }, 400)
    const r = await skipPlanItem(supabase, c.get('orgId'), c.req.param('assignmentId'), itemId, v.value.reason, date.value)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.assignment)
  })

  app.post('/:orgId/:assignmentId/plan/items/:itemId/done', m, bound, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const itemId = c.req.param('itemId')
    if (!isUuid(itemId)) return c.json({ error: 'not_found' }, 404)
    const r = await completePlanItem(supabase, c.get('orgId'), c.req.param('assignmentId'), itemId, date.value)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.assignment)
  })

  app.post('/:orgId/:assignmentId/plan/items/:itemId/move', m, bound, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const itemId = c.req.param('itemId')
    if (!isUuid(itemId)) return c.json({ error: 'not_found' }, 404)
    const v = normalizeMove(await c.req.json().catch(() => null))
    if (!v.ok) return c.json({ error: v.error }, 400)
    const r = await movePlanItem(supabase, c.get('orgId'), c.req.param('assignmentId'), itemId, v.value.scheduled_date, date.value)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.assignment)
  })

  app.delete('/:orgId/:assignmentId/plan/items/:itemId', m, bound, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const itemId = c.req.param('itemId')
    if (!isUuid(itemId)) return c.json({ error: 'not_found' }, 404)
    const r = await removePlanItem(supabase, c.get('orgId'), c.req.param('assignmentId'), itemId, date.value)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.assignment)
  })

  return app
}
