/**
 * /api/sessions — the athlete's ledger. Gate per route (docs/security/ACCESS-CONTROL-GATE.md):
 *   GET  /:orgId                          G2 (+G6: an athlete gets ONLY their own rows)              read.ts list
 *   GET  /:orgId/mine                     G2 + G6 (self by construction); ?status=&limit=&offset=       read.ts mine
 *   POST /:orgId                          G2 + G6 (self: athlete = caller) + G5 + G3 (assignment own+in org, item ∈ assignment, workout live)  start.ts
 *   GET  /:orgId/:sessionId               G2 + G3+G6 (requireBoundOwnedObject — coach or owner)        read.ts one
 *   PUT  /:orgId/:sessionId/rows/:position G2 + G3+G6 + SELF-ONLY write + G5 (VERDICT_FIELDS)          log.ts
 *   PUT  /:orgId/:sessionId/rows/:position/sets/:setNumber    same gate; ONE set (SET_FIELDS)          log.ts logSet
 *   DELETE /:orgId/:sessionId/rows/:position/sets/:setNumber  same gate; un-log ONE set                log.ts logSet(null)
 *   POST /:orgId/:sessionId/complete      G2 + G3+G6 + SELF-ONLY + G5 (COMPLETE_FIELDS)               complete.ts (RPC, atomic)
 *   POST /:orgId/:sessionId/abandon       G2 + G3+G6 + SELF-ONLY                                       status.ts
 *   POST /:orgId/:sessionId/discard       "Släng passet": abandon + soft delete, SELF-ONLY             status.ts discardSession
 *   POST /:orgId/:sessionId/restart       "Starta om passet": discard + the same workout from the start, SELF-ONLY  restart.ts
 *   POST /:orgId/:sessionId/rows/:position/skip-rest  "Nästa": the row's open sets skipped, SELF-ONLY  log.ts skipRest
 *   PUT  /:orgId/:sessionId/order         { order } the person's order of the rows, SELF-ONLY          adjust.ts reorderSession
 *   PUT  /:orgId/:sessionId/rows/:position/exercise  { exercise_id } swap the exercise, SELF-ONLY     adjust.ts swapExercise
 *   PUT  /:orgId/:sessionId/blocks/:group/result     the score of a formatted block, SELF-ONLY         block-result.ts
 *   DELETE /:orgId/:sessionId/blocks/:group/result   remove it (and the sets it stood for)            block-result.ts
 *   POST /:orgId/:sessionId/correct       G2 + G3+G6 + SELF-ONLY                                       correct.ts
 *   POST /:orgId/:sessionId/media         raw body (?kind=image|video&exercise_id=) SELF-ONLY          social/media.ts
 *   PUT  /:orgId/:sessionId/media/:mediaId/poster  raw image (a video's poster frame) SELF-ONLY         social/media.ts
 *   DELETE /:orgId/:sessionId/media/:mediaId       SELF-ONLY                                             social/media.ts
 *   PUT  /:orgId/:sessionId/post          { description } of a completed session's post, SELF-ONLY     social/post.ts
 *   DELETE /:orgId/:sessionId             soft delete (undoable), SELF-ONLY                              remove.ts
 *   POST /:orgId/:sessionId/restore       undo a delete; an unfinished one comes back in progress, SELF-ONLY (engine checks the owner)  remove.ts
 *   GET  /:orgId/deleted                  your deleted sessions                                          remove.ts
 *   PATCH /:orgId/:sessionId              { athlete_notes?, rpe_session? } directly, SELF-ONLY           notes.ts
 * (the session's post has the session's id — its media hang on that post id, also while the
 * session is in progress; free posts live under /api/social/posts)
 * Denials are uniform: 403 non-member, 404 foreign / missing / another athlete's row, 403 for a
 * coach on a write verb (a coach reads every session in the org, writes none — DOMAIN §2),
 * 400 for a foreign/bad id in a body, 409 for the one-in-progress rule (with the open session's
 * id) and a non-in-progress session. `?date=` on complete is parsed for the v1 contract but no
 * longer used for plan maths — completing a session finishes the plan item it started from
 * (server/session/complete.ts), not a cursor.
 */
import { writeBlockResult } from './block-result.js'
import { Hono } from 'hono'
import type { Context } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { MEMBERSHIP_DENIED_BODY, objectDenied, requireBoundOwnedObject, requireMembership } from '../middleware/org-access.js'
import { parseDateParam } from '../assignment/validate.js'
import { readOptionalJsonBody } from '../lib/body.js'
import { completeSession } from './complete.js'
import { correctSession } from './correct.js'
import { logSet, recordRowVerdict, skipRest } from './log.js'
import { reorderSession, swapExercise } from './adjust.js'
import { listMySessions, listSessions, readSession, readSessionRow } from './read.js'
import { startSession } from './start.js'
import { abandonSession, discardSession } from './status.js'
import { deleteSession, listDeletedSessions, restoreSession } from './remove.js'
import { restartSession } from './restart.js'
import { updateSessionNotes } from './notes.js'
import { addSessionMedia, isMediaId, parseMediaUpload, removeMedia, setMediaPoster } from '../social/media.js'
import { updateSessionPostDescription } from '../social/post.js'
import { isUuid, parseLimit, parseOffset, parsePosition, parseSetNumber, parseStatusFilter } from './validate.js'

/** Writes are self-only: the bound row's owner must be the caller (the local bypass has no self). */
function isOwner(c: Context<AppEnv>): boolean {
  const userId = c.get('userId')
  const owner = c.get('objectOwnerId')
  return !!userId && !!owner && owner.toLowerCase() === userId.toLowerCase()
}

export function createSessionRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  const m = requireMembership(supabase)
  const bound = requireBoundOwnedObject(supabase, 'session', 'sessionId')

  app.get('/:orgId', m, async (c) => {
    const status = parseStatusFilter(c.req.query('status'))
    if (!status.ok) return c.json({ error: status.error }, 400)
    const limit = parseLimit(c.req.query('limit'))
    if (!limit.ok) return c.json({ error: limit.error }, 400)
    const role = c.get('memberRole')
    const userId = c.get('userId')
    const isCoach = role === 'owner' || role === 'coach' || userId === null
    const athleteFilter = c.req.query('athlete_user_id')
    const assignmentFilter = c.req.query('assignment_id')
    if (athleteFilter !== undefined && !isUuid(athleteFilter)) return c.json({ error: 'invalid_athlete' }, 400)
    if (assignmentFilter !== undefined && !isUuid(assignmentFilter)) return c.json({ error: 'invalid_assignment' }, 400)
    // G6: an athlete asking for someone else's rows gets the uniform object denial.
    if (!isCoach && athleteFilter && userId && athleteFilter.toLowerCase() !== userId.toLowerCase()) return objectDenied(c)
    const list = await listSessions(
      supabase,
      c.get('orgId'),
      { athleteUserId: athleteFilter, assignmentId: assignmentFilter, status: status.value, limit: limit.value },
      isCoach ? null : userId,
    )
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.get('/:orgId/mine', m, async (c) => {
    const status = parseStatusFilter(c.req.query('status'))
    if (!status.ok) return c.json({ error: status.error }, 400)
    const limit = parseLimit(c.req.query('limit'))
    if (!limit.ok) return c.json({ error: limit.error }, 400)
    const offset = parseOffset(c.req.query('offset'))
    if (!offset.ok) return c.json({ error: offset.error }, 400)
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403) // the local service bypass has no "mine"
    const list = await listMySessions(supabase, c.get('orgId'), userId, { status: status.value, limit: limit.value, offset: offset.value })
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  // your deleted sessions — the ones "Ångra" can bring back (remove.ts)
  app.get('/:orgId/deleted', m, async (c) => {
    const limit = parseLimit(c.req.query('limit'))
    if (!limit.ok) return c.json({ error: limit.error }, 400)
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const list = await listDeletedSessions(supabase, c.get('orgId'), userId, limit.value)
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.post('/:orgId', m, async (c) => {
    const body = await c.req.json().catch(() => null)
    const r = await startSession(supabase, c.get('orgId'), c.get('userId'), body)
    if (!r.ok) return c.json(r.session_id ? { error: r.error, session_id: r.session_id } : { error: r.error }, r.status)
    return c.json(r.session, 201)
  })

  app.get('/:orgId/:sessionId', m, bound, async (c) => {
    const s = await readSession(supabase, c.get('orgId'), c.req.param('sessionId'))
    if (!s) return c.json({ error: 'not_found' }, 404)
    return c.json(s)
  })

  app.put('/:orgId/:sessionId/rows/:position', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const position = parsePosition(c.req.param('position'))
    if (position === null) return c.json({ error: 'not_found' }, 404)
    const body = await c.req.json().catch(() => null)
    const r = await recordRowVerdict(supabase, c.get('orgId'), c.req.param('sessionId'), position, body)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.session)
  })

  app.put('/:orgId/:sessionId/rows/:position/sets/:setNumber', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const position = parsePosition(c.req.param('position'))
    const setNumber = parseSetNumber(c.req.param('setNumber'))
    if (position === null || setNumber === null) return c.json({ error: 'not_found' }, 404)
    const body = await readOptionalJsonBody(c)
    if (!body.ok) return c.json({ error: 'invalid_body' }, 400)
    const r = await logSet(supabase, c.get('orgId'), c.req.param('sessionId'), position, setNumber, body.body)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.session)
  })

  app.delete('/:orgId/:sessionId/rows/:position/sets/:setNumber', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const position = parsePosition(c.req.param('position'))
    const setNumber = parseSetNumber(c.req.param('setNumber'))
    if (position === null || setNumber === null) return c.json({ error: 'not_found' }, 404)
    const r = await logSet(supabase, c.get('orgId'), c.req.param('sessionId'), position, setNumber, null)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.session)
  })

  app.post('/:orgId/:sessionId/complete', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return c.json({ error: date.error }, 400)
    const body = await readOptionalJsonBody(c)
    if (!body.ok) return c.json({ error: 'invalid_body' }, 400)
    const r = await completeSession(supabase, c.get('orgId'), c.req.param('sessionId'), body.body, date.value)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.session)
  })

  app.post('/:orgId/:sessionId/abandon', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await abandonSession(supabase, c.get('orgId'), c.req.param('sessionId'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.session)
  })

  // ── the player never stops you (2026-12-17) ──
  app.post('/:orgId/:sessionId/discard', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await discardSession(supabase, c.get('orgId'), c.req.param('sessionId'))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ id: r.id, deleted: true })
  })

  app.post('/:orgId/:sessionId/restart', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await restartSession(supabase, c.get('orgId'), c.req.param('sessionId'))
    if (!r.ok) return c.json({ error: r.error, message: r.message }, r.status)
    return c.json(r.session, 201)
  })

  app.post('/:orgId/:sessionId/rows/:position/skip-rest', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const position = parsePosition(c.req.param('position'))
    if (position === null) return c.json({ error: 'not_found' }, 404)
    const body = await readOptionalJsonBody(c)
    if (!body.ok) return c.json({ error: 'invalid_body' }, 400)
    const r = await skipRest(supabase, c.get('orgId'), c.req.param('sessionId'), position, body.body)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.session)
  })

  app.put('/:orgId/:sessionId/order', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await reorderSession(supabase, c.get('orgId'), c.req.param('sessionId'), await c.req.json().catch(() => null))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.session)
  })

  app.put('/:orgId/:sessionId/rows/:position/exercise', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const position = parsePosition(c.req.param('position'))
    if (position === null) return c.json({ error: 'not_found' }, 404)
    const r = await swapExercise(supabase, c.get('orgId'), c.req.param('sessionId'), position, await c.req.json().catch(() => null))
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.session)
  })

  app.put('/:orgId/:sessionId/blocks/:group/result', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const body = await c.req.json().catch(() => null)
    if (body === null) return c.json({ error: 'invalid_body' }, 400) // null means "remove": that is DELETE
    const r = await writeBlockResult(supabase, c.get('orgId'), c.req.param('sessionId'), c.req.param('group'), body)
    if (!r.ok) return c.json({ error: r.error, ...(r.message ? { message: r.message } : {}) }, r.status)
    return c.json(r.session)
  })

  app.delete('/:orgId/:sessionId/blocks/:group/result', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await writeBlockResult(supabase, c.get('orgId'), c.req.param('sessionId'), c.req.param('group'), null)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.session)
  })

  app.post('/:orgId/:sessionId/correct', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await correctSession(supabase, c.get('orgId'), c.req.param('sessionId'), c.get('userId') as string)
    if (!r.ok) return c.json(r.session_id ? { error: r.error, session_id: r.session_id } : { error: r.error }, r.status)
    return c.json(r.session, 201)
  })

  // ── delete / restore, and the note + RPE changed directly (2026-12-16) ──
  app.delete('/:orgId/:sessionId', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const r = await deleteSession(supabase, c.get('orgId'), c.req.param('sessionId'), c.get('userId') as string)
    if (!r.ok) return c.json({ error: r.error, message: r.message }, r.status)
    return c.json({ id: r.id, deleted: true })
  })

  // a deleted row no longer binds (bound filters deleted_at), so the engine checks it is yours
  app.post('/:orgId/:sessionId/restore', m, async (c) => {
    const userId = c.get('userId')
    if (!userId || !isUuid(c.req.param('sessionId'))) return c.json({ error: 'not_found' }, 404)
    const r = await restoreSession(supabase, c.get('orgId'), c.req.param('sessionId'), userId)
    if (!r.ok) return c.json({ error: r.error, message: r.message, session_id: r.session_id }, r.status)
    return c.json(r.session)
  })

  app.patch('/:orgId/:sessionId', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const body = await c.req.json().catch(() => null)
    const r = await updateSessionNotes(supabase, c.get('orgId'), c.req.param('sessionId'), c.get('userId') as string, body)
    if (!r.ok) return c.json({ error: r.error, message: r.message }, r.status)
    return c.json(r.session)
  })

  // ── the post and its media (social 2026-11-26 §5.4) ──
  app.post('/:orgId/:sessionId/media', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const q = parseMediaUpload(c.req.query('kind'), c.req.query('exercise_id'), c.req.header('content-length'))
    if (!q.ok) return c.json({ error: q.error }, q.status)
    const session = await readSessionRow(supabase, c.get('orgId'), c.req.param('sessionId'))
    if (!session) return c.json({ error: 'not_found' }, 404)
    const r = await addSessionMedia(supabase, { session, authorId: c.get('userId') as string, kind: q.kind, exerciseId: q.exerciseId, bytes: await c.req.arrayBuffer() })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.media, 201)
  })

  app.put('/:orgId/:sessionId/media/:mediaId/poster', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    if (!isMediaId(c.req.param('mediaId'))) return c.json({ error: 'not_found' }, 404)
    const q = parseMediaUpload('image', undefined, c.req.header('content-length'))
    if (!q.ok) return c.json({ error: q.error }, q.status)
    const session = await readSessionRow(supabase, c.get('orgId'), c.req.param('sessionId'))
    if (!session) return c.json({ error: 'not_found' }, 404)
    const r = await setMediaPoster(supabase, { postId: session.id, mediaId: c.req.param('mediaId'), bytes: await c.req.arrayBuffer() })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.media)
  })

  app.delete('/:orgId/:sessionId/media/:mediaId', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    if (!isMediaId(c.req.param('mediaId'))) return c.json({ error: 'not_found' }, 404)
    const r = await removeMedia(supabase, { postId: c.req.param('sessionId'), mediaId: c.req.param('mediaId') })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.body(null, 204)
  })

  app.put('/:orgId/:sessionId/post', m, bound, async (c) => {
    if (!isOwner(c)) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const body = await c.req.json().catch(() => null)
    const session = await readSessionRow(supabase, c.get('orgId'), c.req.param('sessionId'))
    if (!session) return c.json({ error: 'not_found' }, 404)
    const r = await updateSessionPostDescription(supabase, { sessionId: session.id, status: session.status, body })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json(r.post)
  })

  return app
}
