/**
 * /api/v1 — the frozen external contract surface (spec D7–D14, docs/EXTERNAL-API.md §3.3).
 *
 * A THIN facade over the SAME engines the in-app routes call (server/exercise/*, workout/*,
 * program/*, assignment/*, session/*, organization/members.ts) — never a parallel implementation.
 * Frozen payload shapes, one error envelope (errors.ts), `limit`/`offset` pagination, request-level
 * idempotency (idempotency.ts), an audit row per key write (audit.ts), lifecycle headers from
 * V1_ROUTES (openapi.ts). The routes mounted here are EXACTLY V1_ROUTES — a unit test proves it.
 *
 * Org identity: an API key (fs_live_) is locked to ONE org — the auth middleware puts it on
 * context and a client-supplied org id may only restate it (org_mismatch). JWT / local service
 * callers pass `?org_id=` and are membership-checked. After that, the SAME org-access primitives
 * as the in-app routes do G3/G4/G6 (requireBoundObject / requireBoundOwnedObject / requireRole).
 *
 * Gate per route family (docs/security/ACCESS-CONTROL-GATE.md): G1 auth middleware · G2 key
 * membership re-check or checkMembership · G3 `:id` bound to the org before any engine · G4
 * owner|coach on every catalog/assignment mutation + members read · G5 inside the engines
 * (bodies pass through the same normalisers) · G6 athlete keys self-scoped exactly like the
 * in-app list/read routes · G8 one envelope, engine prose never forwarded, request_id.
 */
import { deleteOwnZone, setOwnZone } from '../ability/zones-own.js'
import { Hono } from 'hono'
import type { Context, MiddlewareHandler } from 'hono'
import type { AppDeps } from '../mountRoutes.js'
import type { AuthVariables } from '../middleware/auth.js'
import { waitUntil } from '../middleware/auth.js'
import {
  checkMembership, COACH_ROLES, requireBoundObject, requireBoundOwnedObject, requireRole, type OrgVariables,
} from '../middleware/org-access.js'
import { createExercise } from '../exercise/create.js'
import { listExercises, parseHasVideo, readExercise, toExerciseCompact } from '../exercise/read.js'
import { isLanguageCode, listExerciseNames, removeExerciseTranslation, setExerciseTranslation } from '../exercise/translations.js'
import { softDeleteExercise, updateExercise } from '../exercise/update.js'
import { declaredTooLarge, isMediaKind, setExerciseMedia } from '../exercise/media.js'
import { createWorkout } from '../workout/create.js'
import { duplicateWorkout } from '../workout/duplicate.js'
import { writeBlockResult } from '../session/block-result.js'
import { listWorkouts, personalizeWorkout, readWorkout } from '../workout/read.js'
import type { WorkoutDto } from '../workout/shared.js'
import { replaceWorkoutRows } from '../workout/rows.js'
import { softDeleteWorkout, updateWorkout } from '../workout/update.js'
import { createProgram } from '../program/create.js'
import { duplicateProgram } from '../program/duplicate.js'
import { listPrograms, readProgram, readProgramsWithDays } from '../program/read.js'
import { replaceProgramDays } from '../program/days.js'
import { softDeleteProgram, updateProgram } from '../program/update.js'
import { createAssignment } from '../assignment/create.js'
import { listAssignments, readAssignment, readAssignmentRow } from '../assignment/read.js'
import { transitionAssignment } from '../assignment/status.js'
import { updateAssignment } from '../assignment/update.js'
import { isTransition, isUuid, parseDateParam, parseStatusFilter as parseAssignmentStatuses, TRANSITIONS } from '../assignment/validate.js'
import { findOpenSessionId, listSessions, readSession, readSessionRow } from '../session/read.js'
import { startSession, type StartSessionResult } from '../session/start.js'
import { findPlannedItemForDay, readPlan } from '../assignment-plan/read.js'
import { completePlanItem, skipPlanItem } from '../assignment-plan/finish.js'
import { reorderPlanItems } from '../assignment-plan/reorder.js'
import { addPlanItem } from '../assignment-plan/add.js'
import { removePlanItem } from '../assignment-plan/remove.js'
import { movePlanItem } from '../assignment-plan/move.js'
import { normalizeAdd, normalizeMove, normalizeReorder, normalizeSkip } from '../assignment-plan/validate.js'
import { listExploreCategories, listExplorePrograms, readExploreProgram, readOwnProgramContent } from '../explore/read.js'
import { listReviews, removeReview, upsertReview } from '../review/engine.js'
import { followProgram } from '../explore/follow.js'
import { listMyFavorites } from '../favorites/read.js'
import { addFavorite, removeFavorite } from '../favorites/toggle.js'
import { addProgramFavorite, listMyProgramFavorites, removeProgramFavorite } from '../favorites/programs.js'
import { logSet, recordRowVerdict, skipRest } from '../session/log.js'
import { completeSession } from '../session/complete.js'
import { parseSessionView, toCompactSession } from '../session/compact.js'
import { abandonSession, discardSession } from '../session/status.js'
import { reorderSession, swapExercise } from '../session/adjust.js'
import { correctSession } from '../session/correct.js'
import { restartSession } from '../session/restart.js'
import { deleteSession, listDeletedSessions, restoreSession } from '../session/remove.js'
import { updateSessionNotes } from '../session/notes.js'
import { addSessionMedia, isMediaId, parseMediaUpload, removeMedia, setMediaPoster } from '../social/media.js'
import { addFreePostMedia, createFreePost, deleteFreePost, publishFreePost, removeFreePostMedia, setFreePostMediaPoster, updateFreePost, updateSessionPostDescription } from '../social/post.js'
import { acceptFollower, declineFollower, listFollowers, listFollowing, parseFollowStatusFilter, removeFollower, requestFollow, unfollow } from '../social/follow.js'
import { markAllRead, readNotifications, unreadCount } from '../social/notifications.js'
import { isPersonId, searchPeople } from '../social/people.js'
import { readOwnProfile, readPersonProfile, removeAvatar, setAvatar, updateOwnProfile } from '../social/profile.js'
import { readAuthorPosts, readFeed, readPost } from '../social/posts.js'
import { addComment, deleteComment, likePost, listComments, listLikes, unlikePost } from '../social/reactions.js'
import { parsePosition, parseSetNumber, parseStatusFilter as parseSessionStatus } from '../session/validate.js'
import { buildOnboarding } from '../ability/onboarding.js'
import { readAbilities } from '../ability/read.js'
import { readAbilityHistory } from '../ability/history.js'
import { readCatalog } from '../ability/catalog.js'
import { copyProfile, createProfile, deleteProfile, getProfile, listProfiles, profileGap, setProfileItems, updateProfile } from '../ability/profiles.js'
import { listPersonSessions, readPersonSession } from '../social/person-sessions.js'
import { answerQuestion, readOpenQuestions, readSessionQuestions } from '../ability/questions.js'
import { createOwnTest, listTests, recordTest, removeTest, restoreTest } from '../ability/tests.js'
import { deleteExerciseMax, deleteMetric, setExerciseMax, setMetric, type AbilityResult } from '../ability/write.js'
import { listMembers } from '../organization/members.js'
import { readOptionalJsonBody } from '../lib/body.js'
import { apiError, engineError } from './errors.js'
import { isMutatingMethod, resourceIdOf, sanitizeLogField, writeApiKeyAudit } from './audit.js'
import {
  claimIdempotencyKey, fingerprintRequest, IDEMPOTENCY_HEADER, IDEMPOTENCY_KEY_MAX,
  purgeStaleClaims, releaseIdempotencyClaim, storeIdempotentResponse, type IdempotencyClaimInput,
} from './idempotency.js'
import { buildOpenApiDocument, buildOpenApiIndex, OPENAPI_VIEWS, openApiPart, lifecycleHeaderFields, lifecycleOf, versionLifecycle, type RouteLifecycle } from './openapi.js'
import { buildIntegrationPrompt } from './prompt.js'

export const MAX_PAGE_SIZE = 200
export const DEFAULT_PAGE_SIZE = 50

type V1Env = { Variables: AuthVariables & OrgVariables }
type Ctx = Context<V1Env>

// ── Lifecycle gate (mounted FIRST) ────────────────────────────────────────────────────────────
/**
 * OWASP API9: a RETIRED route → deterministic 410 endpoint_retired for every credential class;
 * DEPRECATED / SUNSET routes keep serving but advertise RFC 9745 Deprecation + RFC 8594 Sunset +
 * RFC 5829 Link; the whole-version status decorates every response. Absent lifecycle ⇒ 'active'
 * ⇒ zero behaviour change. Resolver/version are injectable so tests can drive non-active states
 * without mutating the frozen V1_ROUTES.
 */
export function createV1LifecycleMiddleware(opts?: {
  resolve?: (method: string, relPath: string) => RouteLifecycle
  version?: () => RouteLifecycle
}): MiddlewareHandler {
  const resolve = opts?.resolve ?? lifecycleOf
  const versionOf = opts?.version ?? versionLifecycle
  return async (c, next) => {
    const rel = c.req.path.replace(/^\/api\/v1/, '') || '/'
    for (const [k, v] of Object.entries(lifecycleHeaderFields(versionOf()))) c.header(k, v)
    const route = resolve(c.req.method, rel)
    if (route.status === 'active') {
      await next()
      return
    }
    console.log(`[api-v1.lifecycle] ${route.status} ${c.req.method} ${sanitizeLogField(rel)}`)
    for (const [k, v] of Object.entries(lifecycleHeaderFields(route))) c.header(k, v)
    if (route.status === 'retired') {
      return apiError(c, 'endpoint_retired', 'This endpoint has been retired. See the Sunset/Link response headers and GET /api/v1/openapi.json for the current surface.')
    }
    await next()
  }
}

// ── Context: which org, which person, which role ─────────────────────────────────────────────
/**
 * Sets `orgId` + `memberRole` from the KEY (client org id may only restate it) or, for JWT /
 * local service callers, from `?org_id=` + checkMembership — so every downstream primitive
 * (requireBoundObject, requireRole, …) is the in-app one, unchanged.
 */
function v1Context(deps: AppDeps): MiddlewareHandler<V1Env> {
  return async (c, next) => {
    const requested = c.req.query('org_id') ?? null
    const key = c.get('apiKey')
    if (key) {
      if (requested && requested.toLowerCase() !== key.orgId.toLowerCase()) {
        return apiError(c, 'org_mismatch', 'This API key is bound to a different organization')
      }
      c.set('orgId', key.orgId)
      c.set('memberRole', key.role)
      await next()
      return
    }
    if (!requested || !isUuid(requested)) return apiError(c, 'validation_error', 'org_id is required (query) when not authenticating with an API key')
    const role = await checkMembership(deps.supabase, c.get('userId'), requested)
    if (!role) return apiError(c, 'forbidden', 'Not a member of this organization')
    c.set('orgId', requested)
    c.set('memberRole', role)
    await next()
  }
}

// ── Idempotency (writes with an Idempotency-Key header) ──────────────────────────────────────
function v1Idempotency(deps: AppDeps): MiddlewareHandler<V1Env> {
  return async (c, next) => {
    const key = c.req.header(IDEMPOTENCY_HEADER)
    if (!key || !isMutatingMethod(c.req.method)) {
      await next()
      return
    }
    if (key.length > IDEMPOTENCY_KEY_MAX) return apiError(c, 'validation_error', `${IDEMPOTENCY_HEADER} must be 1..${IDEMPOTENCY_KEY_MAX} characters`)
    // A file upload (1.7.0 media) is fingerprinted by the hash of its bytes; the handler then reads
    // the same cached bytes. Everything else is JSON.
    const isJson = (c.req.header('content-type') ?? 'application/json').toLowerCase().includes('json')
    const body = isJson ? await c.req.json().catch(() => null) : { bytes_sha256: await sha256Hex(await c.req.arrayBuffer()) }
    const input: IdempotencyClaimInput = {
      orgId: c.get('orgId'),
      key,
      fingerprint: await fingerprintRequest(c.req.method, c.req.path, body),
    }
    let claim
    try {
      claim = await claimIdempotencyKey(deps.supabase, input)
    } catch (err) {
      console.error('[api-v1] idempotency claim failed', err instanceof Error ? err.message : err)
      return apiError(c, 'internal_error', '')
    }
    if (claim.kind === 'replay') {
      c.header('Idempotency-Replayed', 'true')
      return c.json(claim.body as object, claim.status as 200)
    }
    if (claim.kind === 'conflict') {
      return apiError(c, 'idempotency_conflict', claim.reason === 'in_flight'
        ? 'A request with this Idempotency-Key is still in flight'
        : 'This Idempotency-Key was already used with a different request body', { reason: claim.reason })
    }
    await next()
    const status = c.res.status
    if (status >= 200 && status < 300) {
      const responseBody = await c.res.clone().json().catch(() => null)
      await storeIdempotentResponse(deps.supabase, input, status, responseBody, resourceIdOf(responseBody))
      waitUntil(c, purgeStaleClaims(deps.supabase))
    } else {
      await releaseIdempotencyClaim(deps.supabase, input)
    }
  }
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

// ── Audit (key writes) ───────────────────────────────────────────────────────────────────────
function v1Audit(deps: AppDeps): MiddlewareHandler<V1Env> {
  return async (c, next) => {
    await next()
    const apiKey = c.get('apiKey')
    if (!apiKey || !isMutatingMethod(c.req.method)) return
    const status = c.res.status
    const resourceId = status >= 200 && status < 300 ? resourceIdOf(await c.res.clone().json().catch(() => null)) : null
    waitUntil(c, writeApiKeyAudit(deps.supabase, { apiKey, method: c.req.method, path: c.req.path, status, resourceId }))
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────
function parsePagination(c: Ctx): { limit: number; offset: number } {
  const rawLimit = Number.parseInt(c.req.query('limit') ?? '', 10)
  const rawOffset = Number.parseInt(c.req.query('offset') ?? '', 10)
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), MAX_PAGE_SIZE) : DEFAULT_PAGE_SIZE
  const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? rawOffset : 0
  return { limit, offset }
}

/** Slice an engine list into the v1 page envelope (engines cap at 500; stable sort is theirs). */
function page<T>(c: Ctx, items: T[], p: { limit: number; offset: number }) {
  const data = items.slice(p.offset, p.offset + p.limit)
  return c.json({ data, pagination: { limit: p.limit, offset: p.offset, has_more: items.length > p.offset + p.limit } })
}

function isCoach(c: Ctx): boolean {
  return (COACH_ROLES as readonly string[]).includes(c.get('memberRole')) || c.get('userId') === null
}

const BAD_VIEW = 'view must be full or compact'
const NOT_JSON = 'The body is not valid JSON. Send a JSON object, or no body at all.'

async function jsonBody(c: Ctx): Promise<unknown> {
  return c.req.json().catch(() => null)
}

function baseUrlOf(c: Ctx): string {
  return new URL(c.req.url).origin
}

function isIsoDateTime(v: string | undefined): v is string {
  return v !== undefined && v !== '' && !Number.isNaN(Date.parse(v))
}

/**
 * Run an in-app org-access primitive unchanged, but render ITS denial in the v1 envelope. The
 * primitive decides (same G3/G4/G6 logic as every in-app route); only the body differs. When it
 * passes (calls next) the chain continues normally.
 */
function withEnvelope(mw: MiddlewareHandler<V1Env>, code: 'role_denied' | 'not_found', message: string): MiddlewareHandler<V1Env> {
  return async (c, next) => {
    let passed = false
    const res = await mw(c, async () => {
      passed = true
      await next()
    })
    if (passed) return res
    return apiError(c, code, message)
  }
}

// ── The facade ───────────────────────────────────────────────────────────────────────────────
export function createApiV1Routes(deps: AppDeps): Hono<V1Env> {
  const { supabase } = deps
  const app = new Hono<V1Env>()
  const NOT_FOUND = 'Not found in your organization'
  const coach = withEnvelope(requireRole('owner', 'coach'), 'role_denied', 'This action requires the owner or coach role')
  const boundExercise = withEnvelope(requireBoundObject(supabase, 'exercise', 'id'), 'not_found', NOT_FOUND)
  const boundWorkout = withEnvelope(requireBoundObject(supabase, 'workout', 'id'), 'not_found', NOT_FOUND)
  /** Every workout answer carries the coach script in the key owner's own numbers (workout/read.ts personalizeWorkout). */
  const mine = (c: Ctx, w: WorkoutDto) => personalizeWorkout(supabase, c.get('orgId'), c.get('userId'), w)
  const boundProgram = withEnvelope(requireBoundObject(supabase, 'program', 'id'), 'not_found', NOT_FOUND)
  const boundAssignment = withEnvelope(requireBoundOwnedObject(supabase, 'assignment', 'id'), 'not_found', NOT_FOUND)
  const boundSession = withEnvelope(requireBoundOwnedObject(supabase, 'session', 'id'), 'not_found', NOT_FOUND)

  // Order: lifecycle (410 first) → context (org/role) → idempotency (a replay returns before the
  // audit sees it) → audit (key writes) → handler.
  app.use('*', createV1LifecycleMiddleware())
  app.use('*', v1Context(deps))
  app.use('*', v1Idempotency(deps))
  app.use('*', v1Audit(deps))

  // ── contract / introspection ──
  app.get('/me', async (c) => {
    const { data: org } = await supabase.from('organizations').select('id, name, slug').eq('id', c.get('orgId')).maybeSingle()
    const key = c.get('apiKey')
    return c.json({
      data: {
        organization: org ? { id: org.id, name: org.name, slug: org.slug } : { id: c.get('orgId'), name: '', slug: '' },
        user_id: c.get('userId'),
        role: c.get('memberRole'),
        auth: c.get('authVia'),
        key: key ? { id: key.id, label: key.label, token_prefix: key.tokenPrefix, scopes: key.scopes } : null,
      },
    })
  })
  // 1.12.0 — the document in parts: ?view=index (table of contents), ?tag=…, ?path=… (openapi.ts openApiPart).
  app.get('/openapi.json', (c) => {
    const view = c.req.query('view')
    if (view !== undefined && !(OPENAPI_VIEWS as readonly string[]).includes(view)) return apiError(c, 'validation_error', 'view must be full or index', { reason: 'invalid_view' }, 'view is full (the whole document) or index (a table of contents of every endpoint).')
    if (view === 'index') return c.json(buildOpenApiIndex())
    const tag = c.req.query('tag')
    const path = c.req.query('path')
    const doc = buildOpenApiDocument(baseUrlOf(c))
    if (tag === undefined && path === undefined) return c.json(doc)
    const part = openApiPart(doc, { tag, path })
    if (!part.ok) return apiError(c, 'validation_error', part.message, { reason: part.error })
    return c.json(part.document)
  })
  app.get('/prompt', async (c) => {
    const { data: org } = await supabase.from('organizations').select('name').eq('id', c.get('orgId')).maybeSingle()
    return c.text(buildIntegrationPrompt({ baseUrl: baseUrlOf(c), orgId: c.get('orgId'), orgName: org?.name ?? null, via: c.req.query('via') === 'mcp' ? 'mcp' : 'http' }))
  })

  // ── exercises ──
  app.get('/exercises', async (c) => {
    // 1.12.0 — has_video (the ones to film, in order), view=compact (+ lang): the same read engine.
    const view = c.req.query('view') ?? 'full'
    if (view !== 'full' && view !== 'compact') return apiError(c, 'validation_error', 'view must be full or compact', { reason: 'invalid_view' })
    const rawHasVideo = c.req.query('has_video')
    const has_video = parseHasVideo(rawHasVideo)
    if (rawHasVideo !== undefined && has_video === undefined) return apiError(c, 'validation_error', 'has_video must be true or false', { reason: 'invalid_has_video' })
    const lang = c.req.query('lang')
    if (lang !== undefined && !isLanguageCode(lang)) return apiError(c, 'validation_error', 'lang must be a language code such as en or fi', { reason: 'invalid_language' })
    const list = await listExercises(supabase, {
      q: c.req.query('q'), movement_pattern: c.req.query('movement_pattern'), load_type: c.req.query('load_type'), equipment: c.req.query('equipment'), has_video,
    })
    if (!list) return apiError(c, 'internal_error', '')
    return page(c, view === 'compact' ? list.map((ex) => toExerciseCompact(ex, lang)) : list, parsePagination(c))
  })
  app.post('/exercises', coach, async (c) => {
    const r = await createExercise(supabase, c.get('userId'), await jsonBody(c))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.exercise }, r.created ? 201 : 200)
  })
  // 1.11.0 — the exercise names in every language (id → { sv, en, fi … }), and writing a translation.
  app.get('/exercises/names', async (c) => {
    const names = await listExerciseNames(supabase)
    if (!names) return apiError(c, 'internal_error', '')
    return c.json({ data: names })
  })
  app.put('/exercises/:id/translations/:lang', boundExercise, async (c) => {
    const r = await setExerciseTranslation(supabase, c.req.param('id'), c.req.param('lang'), await jsonBody(c))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.exercise })
  })
  app.delete('/exercises/:id/translations/:lang', boundExercise, async (c) => {
    const r = await removeExerciseTranslation(supabase, c.req.param('id'), c.req.param('lang'))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.exercise })
  })
  app.get('/exercises/:id', boundExercise, async (c) => {
    const ex = await readExercise(supabase, c.req.param('id'))
    if (!ex) return objectDeniedV1(c)
    return c.json({ data: ex })
  })
  app.patch('/exercises/:id', coach, boundExercise, async (c) => {
    const r = await updateExercise(supabase, c.req.param('id'), c.get('userId'), await jsonBody(c))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.exercise })
  })
  app.delete('/exercises/:id', coach, boundExercise, async (c) => {
    const r = await softDeleteExercise(supabase, c.req.param('id'), c.get('userId'))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: { id: c.req.param('id'), deleted: true } })
  })
  // 1.10.0 — the exercise's own image / video (the raw file bytes), the app's media slot, same engine.
  app.put('/exercises/:id/media/:kind', coach, boundExercise, async (c) => {
    const kind = c.req.param('kind')
    if (!isMediaKind(kind)) return apiError(c, 'validation_error', 'kind must be image or video', { reason: 'invalid_kind' })
    if (declaredTooLarge(kind, c.req.header('content-length'))) return engineError(c, { status: 413, error: 'payload_too_large' })
    const r = await setExerciseMedia(supabase, { exerciseId: c.req.param('id'), actorUserId: c.get('userId'), kind, bytes: await c.req.arrayBuffer() })
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.exercise })
  })
  app.delete('/exercises/:id/media/:kind', coach, boundExercise, async (c) => {
    const kind = c.req.param('kind')
    if (!isMediaKind(kind)) return apiError(c, 'validation_error', 'kind must be image or video', { reason: 'invalid_kind' })
    const r = await setExerciseMedia(supabase, { exerciseId: c.req.param('id'), actorUserId: c.get('userId'), kind, bytes: null })
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.exercise })
  })

  // ── workouts ──
  app.get('/workouts', async (c) => {
    const list = await listWorkouts(supabase, c.get('orgId'), { q: c.req.query('q'), tag: c.req.query('tag') })
    if (!list) return apiError(c, 'internal_error', '')
    return page(c, list, parsePagination(c))
  })
  app.post('/workouts', coach, async (c) => {
    const r = await createWorkout(supabase, c.get('orgId'), c.get('userId'), await jsonBody(c))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: await mine(c, r.workout) }, 201)
  })
  app.get('/workouts/:id', boundWorkout, async (c) => {
    const w = await readWorkout(supabase, c.get('orgId'), c.req.param('id'))
    if (!w) return objectDeniedV1(c)
    return c.json({ data: await mine(c, w) })
  })
  app.patch('/workouts/:id', coach, boundWorkout, async (c) => {
    const r = await updateWorkout(supabase, c.get('orgId'), c.req.param('id'), await jsonBody(c))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: await mine(c, r.workout) })
  })
  app.put('/workouts/:id/rows', coach, boundWorkout, async (c) => {
    const body = (await jsonBody(c)) as { rows?: unknown; blocks?: unknown } | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) return apiError(c, 'validation_error', 'Body must be { rows: [...], blocks?: {...} }', { reason: 'invalid_body' })
    const r = await replaceWorkoutRows(supabase, c.get('orgId'), c.req.param('id'), body.rows, body.blocks)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: await mine(c, r.workout) })
  })
  app.delete('/workouts/:id', coach, boundWorkout, async (c) => {
    const r = await softDeleteWorkout(supabase, c.get('orgId'), c.req.param('id'))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: { id: c.req.param('id'), deleted: true } })
  })
  app.post('/workouts/:id/duplicate', coach, boundWorkout, async (c) => {
    const r = await duplicateWorkout(supabase, c.get('orgId'), c.get('userId'), c.req.param('id'))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: await mine(c, r.workout) }, 201)
  })

  // ── programs ──
  app.get('/programs', async (c) => {
    const list = await listPrograms(supabase, c.get('orgId'), { q: c.req.query('q'), mode: c.req.query('mode') })
    if (!list) return apiError(c, 'internal_error', '')
    return page(c, list, parsePagination(c))
  })
  app.post('/programs', coach, async (c) => {
    const r = await createProgram(supabase, c.get('orgId'), c.get('userId'), await jsonBody(c))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.program }, 201)
  })
  app.get('/programs/:id', boundProgram, async (c) => {
    const p = await readProgram(supabase, c.get('orgId'), c.req.param('id'))
    if (!p) return objectDeniedV1(c)
    return c.json({ data: p })
  })
  // 1.9.0 — everything in one of your programs (days → workouts → prescriptions → exercises)
  app.get('/programs/:id/content', boundProgram, async (c) => {
    const p = await readOwnProgramContent(supabase, c.get('orgId'), c.req.param('id'))
    if (!p) return objectDeniedV1(c)
    return c.json({ data: p })
  })
  app.patch('/programs/:id', coach, boundProgram, async (c) => {
    const r = await updateProgram(supabase, c.get('orgId'), c.req.param('id'), await jsonBody(c))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.program })
  })
  app.put('/programs/:id/days', coach, boundProgram, async (c) => {
    const body = (await jsonBody(c)) as { days?: unknown } | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) return apiError(c, 'validation_error', 'Body must be { days: [...] }', { reason: 'invalid_body' })
    const r = await replaceProgramDays(supabase, c.get('orgId'), c.req.param('id'), body.days)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.program })
  })
  app.delete('/programs/:id', coach, boundProgram, async (c) => {
    const r = await softDeleteProgram(supabase, c.get('orgId'), c.req.param('id'))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: { id: c.req.param('id'), deleted: true } })
  })
  app.post('/programs/:id/duplicate', coach, boundProgram, async (c) => {
    const r = await duplicateProgram(supabase, c.get('orgId'), c.get('userId'), c.req.param('id'))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.program }, 201)
  })

  // ── assignments ──
  app.get('/assignments', async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return apiError(c, 'validation_error', 'date must be YYYY-MM-DD', { reason: date.error })
    const statuses = parseAssignmentStatuses(c.req.query('status'))
    if (!statuses.ok) return apiError(c, 'validation_error', 'Unknown status filter', { reason: statuses.error })
    const athleteFilter = c.req.query('athlete_user_id')
    const programFilter = c.req.query('program_id')
    if (athleteFilter !== undefined && !isUuid(athleteFilter)) return apiError(c, 'validation_error', 'athlete_user_id must be a uuid', { reason: 'invalid_athlete' })
    if (programFilter !== undefined && !isUuid(programFilter)) return apiError(c, 'validation_error', 'program_id must be a uuid', { reason: 'invalid_program' })
    const userId = c.get('userId')
    // G6: an athlete asking for someone else's rows gets the uniform object denial.
    if (!isCoach(c) && athleteFilter && userId && athleteFilter.toLowerCase() !== userId.toLowerCase()) return objectDeniedV1(c)
    const list = await listAssignments(
      supabase, c.get('orgId'),
      { athleteUserId: athleteFilter, programId: programFilter, statuses: statuses.value, date: date.value },
      isCoach(c) ? null : userId,
    )
    if (!list) return apiError(c, 'internal_error', '')
    return page(c, list, parsePagination(c))
  })
  app.post('/assignments', coach, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return apiError(c, 'validation_error', 'date must be YYYY-MM-DD', { reason: date.error })
    const r = await createAssignment(supabase, c.get('orgId'), c.get('userId'), await jsonBody(c), { self: false, date: date.value })
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.assignment }, 201)
  })
  app.get('/assignments/:id', boundAssignment, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return apiError(c, 'validation_error', 'date must be YYYY-MM-DD', { reason: date.error })
    const a = await readAssignment(supabase, c.get('orgId'), c.req.param('id'), date.value)
    if (!a) return objectDeniedV1(c)
    return c.json({ data: a })
  })
  app.patch('/assignments/:id', coach, boundAssignment, async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return apiError(c, 'validation_error', 'date must be YYYY-MM-DD', { reason: date.error })
    const r = await updateAssignment(supabase, c.get('orgId'), c.req.param('id'), await jsonBody(c), date.value)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.assignment })
  })
  for (const transition of TRANSITIONS) {
    app.post(`/assignments/:id/${transition}`, boundAssignment, async (c) => {
      const date = parseDateParam(c.req.query('date'))
      if (!date.ok) return apiError(c, 'validation_error', 'date must be YYYY-MM-DD', { reason: date.error })
      if (!isTransition(transition)) return objectDeniedV1(c)
      const r = await transitionAssignment(supabase, c.get('orgId'), c.req.param('id'), transition, date.value)
      if (!r.ok) return engineError(c, r)
      return c.json({ data: r.assignment })
    })
  }

  // ── the plan queue of an assignment (1.2.0) — what the app's Idag and program pages do ──
  const planDate = (c: Ctx) => parseDateParam(c.req.query('date'))
  app.get('/assignments/:id/plan', boundAssignment, async (c) => {
    const date = planDate(c)
    if (!date.ok) return apiError(c, 'validation_error', 'date must be YYYY-MM-DD', { reason: date.error })
    const orgId = c.get('orgId')
    const row = await readAssignmentRow(supabase, orgId, c.req.param('id'))
    if (!row) return objectDeniedV1(c)
    const programs = await readProgramsWithDays(supabase, orgId, [row.program_id])
    if (!programs) return apiError(c, 'internal_error', '')
    const program = programs.get(row.program_id)
    if (!program) return objectDeniedV1(c)
    const plan = await readPlan(supabase, orgId, row, program.schedule_mode, date.value ?? new Date().toISOString().slice(0, 10))
    if (!plan) return apiError(c, 'internal_error', '')
    return c.json({ data: plan })
  })
  app.post('/assignments/:id/plan/reorder', boundAssignment, async (c) => {
    const date = planDate(c)
    if (!date.ok) return apiError(c, 'validation_error', 'date must be YYYY-MM-DD', { reason: date.error })
    const v = normalizeReorder(await jsonBody(c))
    if (!v.ok) return apiError(c, 'validation_error', 'Body must be { item_ids: [...], plan_version }', { reason: v.error })
    const r = await reorderPlanItems(supabase, c.get('orgId'), c.req.param('id'), v.value.item_ids, v.value.plan_version, date.value)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.assignment })
  })
  app.post('/assignments/:id/plan/items', boundAssignment, async (c) => {
    const date = planDate(c)
    if (!date.ok) return apiError(c, 'validation_error', 'date must be YYYY-MM-DD', { reason: date.error })
    const v = normalizeAdd(await jsonBody(c))
    if (!v.ok) return apiError(c, 'validation_error', 'Body must be { workout_id, after_item_id? }', { reason: v.error })
    const r = await addPlanItem(supabase, c.get('orgId'), c.req.param('id'), v.value.workout_id, v.value.after_item_id, isCoach(c) ? 'coach' : 'athlete', date.value)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.assignment }, 201)
  })
  app.post('/assignments/:id/plan/items/:itemId/skip', boundAssignment, async (c) => {
    const date = planDate(c)
    if (!date.ok) return apiError(c, 'validation_error', 'date must be YYYY-MM-DD', { reason: date.error })
    if (!isUuid(c.req.param('itemId'))) return objectDeniedV1(c)
    const v = normalizeSkip(await jsonBody(c))
    if (!v.ok) return apiError(c, 'validation_error', 'Body may be { reason }', { reason: v.error })
    const r = await skipPlanItem(supabase, c.get('orgId'), c.req.param('id'), c.req.param('itemId'), v.value.reason, date.value)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.assignment })
  })
  app.post('/assignments/:id/plan/items/:itemId/done', boundAssignment, async (c) => {
    const date = planDate(c)
    if (!date.ok) return apiError(c, 'validation_error', 'date must be YYYY-MM-DD', { reason: date.error })
    if (!isUuid(c.req.param('itemId'))) return objectDeniedV1(c)
    const r = await completePlanItem(supabase, c.get('orgId'), c.req.param('id'), c.req.param('itemId'), date.value)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.assignment })
  })
  app.post('/assignments/:id/plan/items/:itemId/move', boundAssignment, async (c) => {
    const date = planDate(c)
    if (!date.ok) return apiError(c, 'validation_error', 'date must be YYYY-MM-DD', { reason: date.error })
    if (!isUuid(c.req.param('itemId'))) return objectDeniedV1(c)
    const v = normalizeMove(await jsonBody(c))
    if (!v.ok) return apiError(c, 'validation_error', 'Body must be { scheduled_date }', { reason: v.error })
    const r = await movePlanItem(supabase, c.get('orgId'), c.req.param('id'), c.req.param('itemId'), v.value.scheduled_date, date.value)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.assignment })
  })
  app.delete('/assignments/:id/plan/items/:itemId', boundAssignment, async (c) => {
    const date = planDate(c)
    if (!date.ok) return apiError(c, 'validation_error', 'date must be YYYY-MM-DD', { reason: date.error })
    if (!isUuid(c.req.param('itemId'))) return objectDeniedV1(c)
    const r = await removePlanItem(supabase, c.get('orgId'), c.req.param('id'), c.req.param('itemId'), date.value)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.assignment })
  })

  // ── explore: everybody's public programs, and follow (1.2.0) ──
  app.get('/explore/programs', async (c) => {
    const p = parsePagination(c)
    const r = await listExplorePrograms(supabase, {
      q: c.req.query('q'), category: c.req.query('category'), creator: c.req.query('creator'),
      scope: c.req.query('scope'), sort: c.req.query('sort'),
      limit: String(p.limit + 1), offset: String(p.offset),
    }, c.get('userId') ?? null)
    if (!r.ok) return r.status === 400 ? apiError(c, 'validation_error', 'scope must be all|friends, sort must be recent|rating', { reason: r.error }) : apiError(c, 'internal_error', '')
    const list = r.programs
    return c.json({ data: list.slice(0, p.limit), pagination: { limit: p.limit, offset: p.offset, has_more: list.length > p.limit } })
  })
  // 1.9.0 — the categories in use among public programs (the filter's choices)
  app.get('/explore/categories', async (c) => {
    const list = await listExploreCategories(supabase)
    if (!list) return apiError(c, 'internal_error', '')
    return c.json({ data: list })
  })
  // 1.9.0 — reviews: one per person per public program (rating 1–5 + optional text)
  const reviewError = (c: Ctx, r: { status: number; error: string }) =>
    r.status === 403
      ? apiError(c, 'forbidden', r.error === 'own_program' ? 'You cannot review your own program' : r.error === 'not_followed' ? 'Follow the program first — reviews come from people who follow or have followed it' : 'This belongs to a person (no service caller)', { reason: r.error })
      : engineError(c, r)
  app.get('/explore/programs/:id/reviews', async (c) => {
    const p = parsePagination(c)
    const r = await listReviews(supabase, c.get('userId') ?? null, c.req.param('id'), p)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.reviews, pagination: { limit: p.limit, offset: p.offset, has_more: r.has_more } })
  })
  app.put('/explore/programs/:id/reviews/mine', async (c) => {
    const r = await upsertReview(supabase, c.get('userId') ?? null, c.req.param('id'), await jsonBody(c))
    if (!r.ok) return reviewError(c, r)
    return c.json({ data: { review: r.review, rating: r.rating } }, r.created ? 201 : 200)
  })
  app.delete('/explore/programs/:id/reviews/mine', async (c) => {
    const r = await removeReview(supabase, c.get('userId') ?? null, c.req.param('id'))
    if (!r.ok) return reviewError(c, r)
    return c.json({ data: { removed: r.removed, rating: r.rating } })
  })
  app.get('/explore/programs/:id', async (c) => {
    const program = await readExploreProgram(supabase, c.req.param('id'))
    if (!program) return apiError(c, 'not_found', 'No such public program')
    return c.json({ data: program })
  })
  app.post('/explore/programs/:id/follow', async (c) => {
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return apiError(c, 'validation_error', 'date must be YYYY-MM-DD', { reason: date.error })
    const r = await followProgram(supabase, c, c.get('userId'), c.req.param('id'), date.value ?? null)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: { program_id: r.program_id, assignment_id: r.assignment_id, paused_assignments: r.paused_assignments } }, 201)
  })

  // ── favourite workouts (1.2.0) ──
  app.get('/favorites', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', 'Favourites belong to a person (no service caller)')
    const list = await listMyFavorites(supabase, c.get('orgId'), userId)
    if (!list) return apiError(c, 'internal_error', '')
    return page(c, list, parsePagination(c))
  })
  app.put('/favorites/:id', boundWorkout, async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', 'Favourites belong to a person (no service caller)')
    const r = await addFavorite(supabase, c.get('orgId'), userId, c.req.param('id'))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: { workout_id: c.req.param('id'), favorite: true } })
  })
  app.delete('/favorites/:id', boundWorkout, async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', 'Favourites belong to a person (no service caller)')
    const r = await removeFavorite(supabase, c.get('orgId'), userId, c.req.param('id'))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: { workout_id: c.req.param('id'), favorite: false } })
  })

  // ── favourite programs (1.17.0) — no bound middleware: a public program of another space may be starred, the engine decides ──
  app.get('/favorites/programs', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', 'Favourites belong to a person (no service caller)')
    const list = await listMyProgramFavorites(supabase, c.get('orgId'), userId)
    if (!list) return apiError(c, 'internal_error', '')
    return page(c, list, parsePagination(c))
  })
  app.put('/favorites/programs/:id', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', 'Favourites belong to a person (no service caller)')
    const r = await addProgramFavorite(supabase, c.get('orgId'), userId, c.req.param('id'))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: { program_id: c.req.param('id'), favorite: true } })
  })
  app.delete('/favorites/programs/:id', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', 'Favourites belong to a person (no service caller)')
    const r = await removeProgramFavorite(supabase, userId, c.req.param('id'))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: { program_id: c.req.param('id'), favorite: false } })
  })

  // ── abilities: what the key owner can do (1.4.0) — self-only, the same engine as the abilities page ──
  const PERSON_ONLY = 'This belongs to a person (no service caller)'
  const abilityAnswer = (c: Ctx, r: AbilityResult) => (r.ok ? c.json({ data: r.abilities }) : engineError(c, r))
  app.get('/abilities', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const abilities = await readAbilities(supabase, c.get('orgId'), userId)
    if (!abilities) return apiError(c, 'internal_error', '')
    return c.json({ data: abilities })
  })
  // 1.8.0 — every value an ability has had (the trigger on athlete_abilities appends one per change)
  app.get('/abilities/history', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const r = await readAbilityHistory(supabase, c.get('orgId'), userId, { metric: c.req.query('metric'), exercise_id: c.req.query('exercise_id') })
    if (!r.ok) return engineError(c, r)
    return page(c, r.entries, parsePagination(c))
  })
  // 1.12.0 — the catalog, tests and the questions after a session (the same engines as the app)
  app.get('/abilities/catalog', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const catalog = await readCatalog(supabase, c.get('orgId'), userId)
    if (!catalog) return apiError(c, 'internal_error', '')
    return c.json({ data: { abilities: catalog } })
  })
  app.get('/abilities/tests', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const r = await listTests(supabase, c.get('orgId'), userId, c.req.query('ability'))
    if (!r.ok) return engineError(c, r)
    return page(c, r.value, parsePagination(c))
  })
  app.post('/abilities/tests/own', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const r = await createOwnTest(supabase, userId, await jsonBody(c))
    return r.ok ? c.json({ data: r.value }, 201) : engineError(c, r)
  })
  app.post('/abilities/tests', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const r = await recordTest(supabase, c.get('orgId'), userId, await jsonBody(c))
    return r.ok ? c.json({ data: r.value }, 201) : engineError(c, r)
  })
  app.delete('/abilities/tests/:id', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const r = await removeTest(supabase, c.get('orgId'), userId, c.req.param('id'))
    return r.ok ? c.json({ data: r.value }) : engineError(c, r)
  })
  app.post('/abilities/tests/:id/restore', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const r = await restoreTest(supabase, c.get('orgId'), userId, c.req.param('id'))
    return r.ok ? c.json({ data: r.value }) : engineError(c, r)
  })
  app.get('/abilities/questions', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const q = await readOpenQuestions(supabase, c.get('orgId'), userId)
    if (!q) return apiError(c, 'internal_error', '')
    return c.json({ data: { questions: q } })
  })
  app.get('/sessions/:id/questions', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const q = await readSessionQuestions(supabase, c.get('orgId'), userId, c.req.param('id'))
    if (q === undefined) return apiError(c, 'internal_error', '')
    if (q === null) return apiError(c, 'not_found', 'No completed session of yours with that id.')
    return c.json({ data: { questions: q } })
  })
  app.post('/sessions/:id/questions/:exercise_id', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const r = await answerQuestion(supabase, c.get('orgId'), userId, c.req.param('id'), c.req.param('exercise_id'), await jsonBody(c))
    return r.ok ? c.json({ data: r.value }) : engineError(c, r)
  })
  // 1.12.0 — requirement profiles (the same engine as the app)
  app.get('/requirement-profiles', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const list = await listProfiles(supabase, userId)
    if (!list) return apiError(c, 'internal_error', '')
    return c.json({ data: list })
  })
  app.post('/requirement-profiles', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const r = await createProfile(supabase, c.get('orgId'), userId, await jsonBody(c))
    return r.ok ? c.json({ data: r.value }, 201) : engineError(c, r)
  })
  app.get('/requirement-profiles/:id', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const r = await getProfile(supabase, userId, c.req.param('id'))
    return r.ok ? c.json({ data: r.value }) : engineError(c, r)
  })
  app.get('/requirement-profiles/:id/gap', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const r = await profileGap(supabase, c.get('orgId'), userId, c.req.param('id'), c.req.query('level'))
    return r.ok ? c.json({ data: r.value }) : engineError(c, r)
  })
  app.patch('/requirement-profiles/:id', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const r = await updateProfile(supabase, userId, c.req.param('id'), await jsonBody(c))
    return r.ok ? c.json({ data: r.value }) : engineError(c, r)
  })
  app.put('/requirement-profiles/:id/items', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const r = await setProfileItems(supabase, userId, c.req.param('id'), await jsonBody(c))
    return r.ok ? c.json({ data: r.value }) : engineError(c, r)
  })
  app.post('/requirement-profiles/:id/copy', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const r = await copyProfile(supabase, c.get('orgId'), userId, c.req.param('id'))
    return r.ok ? c.json({ data: r.value }, 201) : engineError(c, r)
  })
  app.delete('/requirement-profiles/:id', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const r = await deleteProfile(supabase, userId, c.req.param('id'))
    return r.ok ? c.json({ data: r.value }) : engineError(c, r)
  })
  app.put('/abilities/metrics/:metric', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    return abilityAnswer(c, await setMetric(supabase, c.get('orgId'), userId, c.req.param('metric'), await jsonBody(c)))
  })
  app.delete('/abilities/metrics/:metric', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    return abilityAnswer(c, await deleteMetric(supabase, c.get('orgId'), userId, c.req.param('metric')))
  })
  app.put('/abilities/zones/:zone', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    return abilityAnswer(c, await setOwnZone(supabase, c.get('orgId'), userId, c.req.param('zone'), await jsonBody(c)))
  })
  app.delete('/abilities/zones/:zone', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    return abilityAnswer(c, await deleteOwnZone(supabase, c.get('orgId'), userId, c.req.param('zone')))
  })
  app.put('/abilities/exercises/:id', boundExercise, async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    return abilityAnswer(c, await setExerciseMax(supabase, c.get('orgId'), userId, c.req.param('id'), await jsonBody(c)))
  })
  app.delete('/abilities/exercises/:id', boundExercise, async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    return abilityAnswer(c, await deleteExerciseMax(supabase, c.get('orgId'), userId, c.req.param('id')))
  })

  // ── onboarding: the questions to ask a new person, from what is already set (1.4.0) ──
  app.get('/onboarding', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const abilities = await readAbilities(supabase, c.get('orgId'), userId)
    if (!abilities) return apiError(c, 'internal_error', '')
    return c.json({ data: buildOnboarding(abilities) })
  })

  // ── sessions ──
  /** A refused start: the one-in-progress rule also says WHICH session is open (details.session_id). */
  const startRefused = (c: Ctx, r: Extract<StartSessionResult, { ok: false }>) =>
    r.session_id ? apiError(c, 'resource_conflict', `Conflict: ${r.error}`, { reason: r.error, session_id: r.session_id }) : engineError(c, r)
  /** Session writes are self-only: the bound row's athlete must be the caller (same rule as the app). */
  const ownSession = (c: Ctx): boolean => {
    const userId = c.get('userId')
    const owner = c.get('objectOwnerId')
    return !!userId && !!owner && owner.toLowerCase() === userId.toLowerCase()
  }
  const NOT_YOUR_SESSION = 'Only the person training can log their own session'

  app.get('/sessions', async (c) => {
    const status = parseSessionStatus(c.req.query('status'))
    if (!status.ok) return apiError(c, 'validation_error', 'Unknown status filter', { reason: status.error })
    const athleteFilter = c.req.query('athlete_user_id')
    const assignmentFilter = c.req.query('assignment_id')
    if (athleteFilter !== undefined && !isUuid(athleteFilter)) return apiError(c, 'validation_error', 'athlete_user_id must be a uuid', { reason: 'invalid_athlete' })
    if (assignmentFilter !== undefined && !isUuid(assignmentFilter)) return apiError(c, 'validation_error', 'assignment_id must be a uuid', { reason: 'invalid_assignment' })
    const from = c.req.query('from')
    const to = c.req.query('to')
    if (from !== undefined && !isIsoDateTime(from)) return apiError(c, 'validation_error', 'from must be ISO 8601', { reason: 'invalid_from' })
    if (to !== undefined && !isIsoDateTime(to)) return apiError(c, 'validation_error', 'to must be ISO 8601', { reason: 'invalid_to' })
    const userId = c.get('userId')
    if (!isCoach(c) && athleteFilter && userId && athleteFilter.toLowerCase() !== userId.toLowerCase()) return objectDeniedV1(c)
    const p = parsePagination(c)
    const list = await listSessions(
      supabase, c.get('orgId'),
      { athleteUserId: athleteFilter, assignmentId: assignmentFilter, status: status.value, limit: p.limit + 1, offset: p.offset, from, to },
      isCoach(c) ? null : userId,
    )
    if (!list) return apiError(c, 'internal_error', '')
    return c.json({ data: list.slice(0, p.limit), pagination: { limit: p.limit, offset: p.offset, has_more: list.length > p.limit } })
  })
  // The live session (1.4.0) — what the training page does: start, tick sets off, finish. Registered
  // BEFORE /sessions/:id so `current` and `start` are never read as a session id.
  app.get('/sessions/current', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const openId = await findOpenSessionId(supabase, c.get('orgId'), userId)
    return c.json({ data: openId ? await readSession(supabase, c.get('orgId'), openId) : null })
  })
  app.post('/sessions/start', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', PERSON_ONLY)
    const r = await startSession(supabase, c.get('orgId'), userId, await jsonBody(c))
    if (!r.ok) return startRefused(c, r)
    return c.json({ data: r.session }, 201)
  })
  // 1.11.0 — your deleted sessions (restorable), newest first
  app.get('/sessions/deleted', async (c) => {
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', 'A session needs a person (no service caller)')
    const p = parsePagination(c)
    const list = await listDeletedSessions(supabase, c.get('orgId'), userId, 200)
    if (!list) return apiError(c, 'internal_error', '')
    return page(c, list, p)
  })
  app.get('/sessions/:id', boundSession, async (c) => {
    const s = await readSession(supabase, c.get('orgId'), c.req.param('id'))
    if (!s) return objectDeniedV1(c)
    return c.json({ data: s })
  })
  app.put('/sessions/:id/rows/:position/sets/:setNumber', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    const position = parsePosition(c.req.param('position'))
    const setNumber = parseSetNumber(c.req.param('setNumber'))
    if (position === null || setNumber === null) return objectDeniedV1(c)
    const view = parseSessionView(c.req.query('view'))
    if (!view) return apiError(c, 'validation_error', BAD_VIEW, { reason: 'invalid_view' })
    // No body (or `{}`) = the set was done as prescribed; a body that does not parse is refused.
    const body = await readOptionalJsonBody(c)
    if (!body.ok) return apiError(c, 'validation_error', NOT_JSON, { reason: 'invalid_body' })
    const r = await logSet(supabase, c.get('orgId'), c.req.param('id'), position, setNumber, body.body)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: view === 'compact' ? toCompactSession(r.session, { position, setNumber }) : r.session })
  })
  app.delete('/sessions/:id/rows/:position/sets/:setNumber', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    const position = parsePosition(c.req.param('position'))
    const setNumber = parseSetNumber(c.req.param('setNumber'))
    if (position === null || setNumber === null) return objectDeniedV1(c)
    const view = parseSessionView(c.req.query('view'))
    if (!view) return apiError(c, 'validation_error', BAD_VIEW, { reason: 'invalid_view' })
    const r = await logSet(supabase, c.get('orgId'), c.req.param('id'), position, setNumber, null)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: view === 'compact' ? toCompactSession(r.session) : r.session })
  })
  app.post('/sessions/:id/complete', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return apiError(c, 'validation_error', 'date must be YYYY-MM-DD', { reason: date.error })
    const view = parseSessionView(c.req.query('view'))
    if (!view) return apiError(c, 'validation_error', BAD_VIEW, { reason: 'invalid_view' })
    const body = await readOptionalJsonBody(c)
    if (!body.ok) return apiError(c, 'validation_error', NOT_JSON, { reason: 'invalid_body' })
    const r = await completeSession(supabase, c.get('orgId'), c.req.param('id'), body.body, date.value)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: view === 'compact' ? toCompactSession(r.session) : r.session })
  })
  app.post('/sessions/:id/abandon', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    const view = parseSessionView(c.req.query('view'))
    if (!view) return apiError(c, 'validation_error', BAD_VIEW, { reason: 'invalid_view' })
    const r = await abandonSession(supabase, c.get('orgId'), c.req.param('id'))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: view === 'compact' ? toCompactSession(r.session) : r.session })
  })
  // 1.12.0 — the session player never stops you: skip the rest of an exercise, the person's own
  // order, a swapped exercise, and throwing a session away — the app's engines, the same paths.
  app.post('/sessions/:id/rows/:position/skip-rest', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    const position = parsePosition(c.req.param('position'))
    if (position === null) return objectDeniedV1(c)
    const view = parseSessionView(c.req.query('view'))
    if (!view) return apiError(c, 'validation_error', BAD_VIEW, { reason: 'invalid_view' })
    const body = await readOptionalJsonBody(c)
    if (!body.ok) return apiError(c, 'validation_error', NOT_JSON, { reason: 'invalid_body' })
    const r = await skipRest(supabase, c.get('orgId'), c.req.param('id'), position, body.body)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: view === 'compact' ? toCompactSession(r.session) : r.session })
  })
  // 1.15.0 — the score of a formatted block (for time, amrap, emom): the app's engine, the same path.
  app.put('/sessions/:id/blocks/:group/result', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    const view = parseSessionView(c.req.query('view'))
    if (!view) return apiError(c, 'validation_error', BAD_VIEW, { reason: 'invalid_view' })
    const body = await jsonBody(c)
    if (body === null) return apiError(c, 'validation_error', NOT_JSON, { reason: 'invalid_body' })
    const r = await writeBlockResult(supabase, c.get('orgId'), c.req.param('id'), c.req.param('group'), body)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: view === 'compact' ? toCompactSession(r.session) : r.session })
  })
  app.delete('/sessions/:id/blocks/:group/result', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    const view = parseSessionView(c.req.query('view'))
    if (!view) return apiError(c, 'validation_error', BAD_VIEW, { reason: 'invalid_view' })
    const r = await writeBlockResult(supabase, c.get('orgId'), c.req.param('id'), c.req.param('group'), null)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: view === 'compact' ? toCompactSession(r.session) : r.session })
  })
  app.put('/sessions/:id/order', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    const r = await reorderSession(supabase, c.get('orgId'), c.req.param('id'), await jsonBody(c))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.session })
  })
  app.put('/sessions/:id/rows/:position/exercise', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    const position = parsePosition(c.req.param('position'))
    if (position === null) return objectDeniedV1(c)
    const r = await swapExercise(supabase, c.get('orgId'), c.req.param('id'), position, await jsonBody(c))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.session })
  })
  app.post('/sessions/:id/discard', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    const r = await discardSession(supabase, c.get('orgId'), c.req.param('id'))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: { id: r.id, deleted: true } })
  })
  // Start over (1.17.0) — the app's "Starta om passet".
  app.post('/sessions/:id/restart', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    const r = await restartSession(supabase, c.get('orgId'), c.req.param('id'))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.session }, 201)
  })
  // Correct a completed session (1.5.0) — the app's "Rätta", through the same engine.
  app.post('/sessions/:id/correct', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    const r = await correctSession(supabase, c.get('orgId'), c.req.param('id'), c.get('userId') as string)
    if (!r.ok) return r.session_id ? apiError(c, 'resource_conflict', `Conflict: ${r.error}`, { reason: r.error, session_id: r.session_id }) : engineError(c, r)
    return c.json({ data: r.session }, 201)
  })
  // 1.11.0 — delete a session from history (soft, undoable), restore it, change its note / RPE directly.
  app.delete('/sessions/:id', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    const r = await deleteSession(supabase, c.get('orgId'), c.req.param('id'), c.get('userId') as string)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: { id: r.id, deleted: true } })
  })
  app.post('/sessions/:id/restore', async (c) => {
    const userId = c.get('userId')
    if (!userId || !isUuid(c.req.param('id'))) return objectDeniedV1(c)
    const r = await restoreSession(supabase, c.get('orgId'), c.req.param('id'), userId)
    if (!r.ok) return r.session_id ? apiError(c, 'resource_conflict', r.message ?? `Conflict: ${r.error}`, { reason: r.error, session_id: r.session_id }) : engineError(c, r)
    return c.json({ data: r.session })
  })
  app.patch('/sessions/:id', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    const r = await updateSessionNotes(supabase, c.get('orgId'), c.req.param('id'), c.get('userId') as string, await jsonBody(c))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.session })
  })
  // The post beside a session and its images / videos (1.7.0) — the app's finish sheet, same engines.
  app.post('/sessions/:id/media', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    const q = parseMediaUpload(c.req.query('kind'), c.req.query('exercise_id'), c.req.header('content-length'))
    if (!q.ok) return engineError(c, q)
    const session = await readSessionRow(supabase, c.get('orgId'), c.req.param('id'))
    if (!session) return objectDeniedV1(c)
    const r = await addSessionMedia(supabase, { session, authorId: c.get('userId') as string, kind: q.kind, exerciseId: q.exerciseId, bytes: await c.req.arrayBuffer() })
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.media }, 201)
  })
  app.put('/sessions/:id/media/:mediaId/poster', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    if (!isMediaId(c.req.param('mediaId'))) return objectDeniedV1(c)
    const q = parseMediaUpload('image', undefined, c.req.header('content-length'))
    if (!q.ok) return engineError(c, q)
    const session = await readSessionRow(supabase, c.get('orgId'), c.req.param('id'))
    if (!session) return objectDeniedV1(c)
    const r = await setMediaPoster(supabase, { postId: session.id, mediaId: c.req.param('mediaId'), bytes: await c.req.arrayBuffer() })
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.media })
  })
  app.delete('/sessions/:id/media/:mediaId', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    if (!isMediaId(c.req.param('mediaId'))) return objectDeniedV1(c)
    const r = await removeMedia(supabase, { postId: c.req.param('id'), mediaId: c.req.param('mediaId') })
    if (!r.ok) return engineError(c, r)
    return c.json({ data: { id: c.req.param('mediaId'), deleted: true } })
  })
  app.put('/sessions/:id/post', boundSession, async (c) => {
    if (!ownSession(c)) return apiError(c, 'forbidden', NOT_YOUR_SESSION)
    const session = await readSessionRow(supabase, c.get('orgId'), c.req.param('id'))
    if (!session) return objectDeniedV1(c)
    const r = await updateSessionPostDescription(supabase, { sessionId: session.id, status: session.status, body: await jsonBody(c) })
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.post })
  })
  app.post('/sessions', async (c) => {
    // Import a COMPLETED session for the key owner: start → verdict per row → complete, through
    // the slice 7 engines (same snapshot, same immutability). Any failure after start abandons the
    // session so no half-imported row lingers and the one-in-progress rule does not block a retry.
    const date = parseDateParam(c.req.query('date'))
    if (!date.ok) return apiError(c, 'validation_error', 'date must be YYYY-MM-DD', { reason: date.error })
    const body = (await jsonBody(c)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object' || Array.isArray(body)) return apiError(c, 'validation_error', 'Body must be an object', { reason: 'invalid_body' })
    const rows = body.rows === undefined || body.rows === null ? [] : body.rows
    if (!Array.isArray(rows)) return apiError(c, 'validation_error', 'rows must be an array', { reason: 'invalid_rows' })
    const userId = c.get('userId')
    if (!userId) return apiError(c, 'forbidden', 'A session needs a person (no service caller)')
    const orgId = c.get('orgId')

    // Frozen import contract (docs/EXTERNAL-API.md): program_day_id is still accepted and resolved
    // to the caller's first PLANNED item for that day; plan_item_id is the additive alternative
    // (and wins when both are present). Ownership is bound BEFORE resolving so a foreign assignment
    // always dies with the uniform 404 — never a 409 that would leak whether it has planned items.
    let planItemId = body.plan_item_id ?? undefined
    if (planItemId == null && body.program_day_id != null) {
      if (!isUuid(body.assignment_id) || !isUuid(body.program_day_id)) return apiError(c, 'validation_error', 'assignment_id and program_day_id must be uuids', { reason: 'invalid_plan_item' })
      const a = await readAssignmentRow(supabase, orgId, body.assignment_id as string)
      if (!a || a.athlete_user_id.toLowerCase() !== userId.toLowerCase()) return engineError(c, { status: 404, error: 'not_found' })
      const resolved = await findPlannedItemForDay(supabase, orgId, body.assignment_id as string, body.program_day_id as string)
      if (!resolved) return engineError(c, { status: 409, error: 'item_not_planned' })
      planItemId = resolved
    }
    const started = await startSession(supabase, orgId, userId, { assignment_id: body.assignment_id, plan_item_id: planItemId, workout_id: body.workout_id })
    if (!started.ok) return startRefused(c, started)
    const sessionId = started.session.id
    const fail = async (failure: { status: number; error: string }) => {
      await abandonSession(supabase, orgId, sessionId)
      return engineError(c, failure)
    }
    for (const raw of rows) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail({ status: 400, error: 'invalid_rows' })
      const row = raw as Record<string, unknown>
      const position = typeof row.position === 'number' && Number.isInteger(row.position) && row.position >= 0 && row.position < 1000 ? row.position : null
      if (position === null) return fail({ status: 400, error: 'invalid_position' })
      const v = await recordRowVerdict(supabase, orgId, sessionId, position, { outcome: row.outcome, sets: row.sets, adjustment_note: row.adjustment_note })
      if (!v.ok) return fail(v)
    }
    const done = await completeSession(supabase, orgId, sessionId, { athlete_notes: body.athlete_notes, rpe_session: body.rpe_session, description: body.description }, date.value, date.value)
    if (!done.ok) return fail(done)
    return c.json({ data: done.session }, 201)
  })

  // ── people, follows, notifications, your profile (1.7.0 social) — the app's /api/social and
  //    /api/user/profile, same engines. A person acts as themselves: a key's owner, or the JWT's person.
  const NO_PERSON = 'This call acts as a person — use an API key or a signed-in session'
  const NO_SUCH_PERSON = 'No such person'
  const personOf = (c: Ctx): string | null => c.get('userId')
  app.get('/profile', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await readOwnProfile(supabase, me)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.profile })
  })
  app.patch('/profile', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await updateOwnProfile(supabase, me, await jsonBody(c))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.profile })
  })
  app.put('/profile/avatar', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const q = parseMediaUpload('image', undefined, c.req.header('content-length'))
    if (!q.ok) return engineError(c, q)
    const r = await setAvatar(supabase, me, await c.req.arrayBuffer())
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.profile })
  })
  app.delete('/profile/avatar', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await removeAvatar(supabase, me)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.profile })
  })
  app.get('/people', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await searchPeople(supabase, me, c.req.query('q'))
    if (!r.ok) return engineError(c, r)
    return page(c, r.people, parsePagination(c))
  })
  app.get('/people/:id', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    if (!isPersonId(c.req.param('id'))) return apiError(c, 'not_found', NO_SUCH_PERSON)
    const r = await readPersonProfile(supabase, me, c.req.param('id'))
    if (!r.ok) return r.status === 404 ? apiError(c, 'not_found', NO_SUCH_PERSON) : engineError(c, r)
    return c.json({ data: r.profile })
  })
  // 1.12.0 — a person's sessions in detail, when they share sessions with you
  app.get('/people/:id/sessions', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    if (!isPersonId(c.req.param('id'))) return apiError(c, 'not_found', NO_SUCH_PERSON)
    const p = parsePagination(c)
    const r = await listPersonSessions(supabase, me, c.req.param('id'), 200, 0)
    if (!r.ok) return r.status === 404 ? apiError(c, 'not_found', r.message ?? NO_SUCH_PERSON) : engineError(c, r)
    return page(c, r.sessions, p)
  })
  app.get('/people/:id/sessions/:session_id', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    if (!isPersonId(c.req.param('id'))) return apiError(c, 'not_found', NO_SUCH_PERSON)
    const r = await readPersonSession(supabase, me, c.req.param('id'), c.req.param('session_id'))
    if (!r.ok) return r.status === 404 ? apiError(c, 'not_found', r.message ?? 'No such session shared with you.') : engineError(c, r)
    return c.json({ data: r.session })
  })
  app.post('/people/:id/follow', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    if (!isPersonId(c.req.param('id'))) return apiError(c, 'not_found', NO_SUCH_PERSON)
    const r = await requestFollow(supabase, me, c.req.param('id'))
    if (!r.ok) return r.status === 404 ? apiError(c, 'not_found', NO_SUCH_PERSON) : engineError(c, r)
    return c.json({ data: { user_id: c.req.param('id'), following: r.following } }, r.created ? 201 : 200)
  })
  app.delete('/people/:id/follow', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    if (!isPersonId(c.req.param('id'))) return apiError(c, 'not_found', NO_SUCH_PERSON)
    const r = await unfollow(supabase, me, c.req.param('id'))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: { user_id: c.req.param('id'), following: 'none' } })
  })
  for (const side of ['followers', 'following'] as const) {
    app.get(`/${side}`, async (c) => {
      const me = personOf(c)
      if (!me) return apiError(c, 'forbidden', NO_PERSON)
      const status = parseFollowStatusFilter(c.req.query('status'))
      if (!status.ok) return apiError(c, 'validation_error', 'status must be pending or accepted', { reason: status.error })
      const r = side === 'followers' ? await listFollowers(supabase, me, status.value) : await listFollowing(supabase, me, status.value)
      if (!r.ok) return engineError(c, r)
      return page(c, r.follows, parsePagination(c))
    })
  }
  for (const [verb, engine, followsYou] of [['accept', acceptFollower, 'accepted'], ['decline', declineFollower, 'none']] as const) {
    app.post(`/followers/:id/${verb}`, async (c) => {
      const me = personOf(c)
      if (!me) return apiError(c, 'forbidden', NO_PERSON)
      if (!isPersonId(c.req.param('id'))) return apiError(c, 'not_found', NO_SUCH_PERSON)
      const r = await engine(supabase, me, c.req.param('id'))
      if (!r.ok) return r.status === 404 ? apiError(c, 'not_found', 'No pending follow request from this person', { reason: r.error }) : engineError(c, r)
      return c.json({ data: { user_id: c.req.param('id'), follows_you: followsYou } })
    })
  }
  app.delete('/followers/:id', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    if (!isPersonId(c.req.param('id'))) return apiError(c, 'not_found', NO_SUCH_PERSON)
    const r = await removeFollower(supabase, me, c.req.param('id'))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: { user_id: c.req.param('id'), follows_you: 'none' } })
  })
  app.get('/notifications', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await readNotifications(supabase, me)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.notifications })
  })
  app.get('/notifications/unread', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const n = await unreadCount(supabase, me)
    if (n === null) return apiError(c, 'internal_error', '')
    return c.json({ data: { unread: n } })
  })
  app.post('/notifications/read', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await markAllRead(supabase, me)
    if (!r.ok) return engineError(c, r)
    return c.json({ data: { marked: r.marked, unread: 0 } })
  })

  // ── the feed, posts, likes, comments (1.7.0 social) — the app's /api/social, same engines.
  //    A post is the one beside a completed session (post id = session id) or a free post.
  const NO_SUCH_POST = 'No such post (or it is not shared with you)'
  const postError = (c: Ctx, r: { status: number; error: string }) => (r.status === 404 ? apiError(c, 'not_found', NO_SUCH_POST) : engineError(c, r))
  app.get('/feed', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await readFeed(supabase, me, c.req.query('cursor'))
    if (!r.ok) return engineError(c, r)
    return c.json({ data: r.page })
  })
  app.get('/people/:id/posts', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    if (!isPersonId(c.req.param('id'))) return apiError(c, 'not_found', NO_SUCH_PERSON)
    const r = await readAuthorPosts(supabase, me, c.req.param('id'), c.req.query('cursor'))
    if (!r.ok) return r.status === 404 ? apiError(c, 'not_found', 'No such person, or they have not accepted you as a follower') : engineError(c, r)
    return c.json({ data: r.page })
  })
  // free posts (1.7.0, §8.3): text and/or images/videos without a workout — server/social/post.ts
  const NOT_FREE = 'This is the post of a session — change it with PUT /sessions/{id}/post'
  const freePostError = (c: Ctx, r: { status: number; error: string }) => (r.status === 409 && r.error === 'not_a_free_post' ? apiError(c, 'resource_conflict', NOT_FREE, { reason: r.error }) : postError(c, r))
  app.post('/posts', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await createFreePost(supabase, me, await jsonBody(c))
    if (!r.ok) return freePostError(c, r)
    return c.json({ data: r.post }, 201)
  })
  app.patch('/posts/:id', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await updateFreePost(supabase, me, c.req.param('id'), await jsonBody(c))
    if (!r.ok) return freePostError(c, r)
    return c.json({ data: r.post })
  })
  app.post('/posts/:id/publish', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await publishFreePost(supabase, me, c.req.param('id'), await jsonBody(c))
    if (!r.ok) return freePostError(c, r)
    return c.json({ data: r.post })
  })
  app.delete('/posts/:id', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await deleteFreePost(supabase, me, c.req.param('id'))
    if (!r.ok) return freePostError(c, r)
    return c.json({ data: { id: c.req.param('id'), deleted: true } })
  })
  app.post('/posts/:id/media', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const q = parseMediaUpload(c.req.query('kind'), c.req.query('exercise_id'), c.req.header('content-length'))
    if (!q.ok) return engineError(c, q)
    const r = await addFreePostMedia(supabase, { authorId: me, postId: c.req.param('id'), kind: q.kind, exerciseId: q.exerciseId, bytes: await c.req.arrayBuffer() })
    if (!r.ok) return freePostError(c, r)
    return c.json({ data: r.media }, 201)
  })
  app.put('/posts/:id/media/:mediaId/poster', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    if (!isMediaId(c.req.param('mediaId'))) return apiError(c, 'not_found', NO_SUCH_POST)
    const q = parseMediaUpload('image', undefined, c.req.header('content-length'))
    if (!q.ok) return engineError(c, q)
    const r = await setFreePostMediaPoster(supabase, { authorId: me, postId: c.req.param('id'), mediaId: c.req.param('mediaId'), bytes: await c.req.arrayBuffer() })
    if (!r.ok) return freePostError(c, r)
    return c.json({ data: r.media })
  })
  app.delete('/posts/:id/media/:mediaId', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    if (!isMediaId(c.req.param('mediaId'))) return apiError(c, 'not_found', NO_SUCH_POST)
    const r = await removeFreePostMedia(supabase, { authorId: me, postId: c.req.param('id'), mediaId: c.req.param('mediaId') })
    if (!r.ok) return freePostError(c, r)
    return c.json({ data: { id: c.req.param('mediaId'), deleted: true } })
  })
  app.get('/posts/:id', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await readPost(supabase, me, c.req.param('id'))
    if (!r.ok) return postError(c, r)
    return c.json({ data: r.post })
  })
  app.post('/posts/:id/like', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await likePost(supabase, me, c.req.param('id'))
    if (!r.ok) return postError(c, r)
    return c.json({ data: r.state }, r.changed ? 201 : 200)
  })
  app.delete('/posts/:id/like', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await unlikePost(supabase, me, c.req.param('id'))
    if (!r.ok) return postError(c, r)
    return c.json({ data: r.state })
  })
  app.get('/posts/:id/likes', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await listLikes(supabase, me, c.req.param('id'))
    if (!r.ok) return postError(c, r)
    return page(c, r.people, parsePagination(c))
  })
  app.get('/posts/:id/comments', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await listComments(supabase, me, c.req.param('id'))
    if (!r.ok) return postError(c, r)
    return page(c, r.comments, parsePagination(c))
  })
  app.post('/posts/:id/comments', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await addComment(supabase, me, c.req.param('id'), await jsonBody(c))
    if (!r.ok) return postError(c, r)
    return c.json({ data: r.comment }, 201)
  })
  app.delete('/posts/:id/comments/:commentId', async (c) => {
    const me = personOf(c)
    if (!me) return apiError(c, 'forbidden', NO_PERSON)
    const r = await deleteComment(supabase, me, c.req.param('id'), c.req.param('commentId'))
    if (!r.ok) {
      if (r.status === 403) return apiError(c, 'forbidden', 'Only the comment\'s author or the post\'s author can delete it')
      return r.status === 404 ? apiError(c, 'not_found', 'No such comment') : engineError(c, r)
    }
    return c.json({ data: { id: c.req.param('commentId'), deleted: true } })
  })

  // ── members ──
  app.get('/members', coach, async (c) => {
    const list = await listMembers(supabase, c.get('orgId'))
    if (!list) return apiError(c, 'internal_error', '')
    return page(c, list, parsePagination(c))
  })

  // A sub-app's notFound is not consulted when mounted via app.route(); the catch-all keeps the
  // envelope on unknown v1 paths (registered LAST so every real route wins).
  app.all('*', (c) => apiError(c, 'not_found', 'No such endpoint — see GET /api/v1/openapi.json', undefined, 'GET /openapi.json?view=index lists every endpoint (method + path); paths are relative to /api/v1 and ids go in the path, e.g. /workouts/{id}.'))

  return app
}

/** The uniform OBJECT denial in the v1 envelope (missing and another org's object look the same). */
function objectDeniedV1(c: Ctx): Response {
  return apiError(c, 'not_found', 'Not found in your organization')
}

/** Used by the parity test: the method+path pairs this module mounts. */
export function mountedV1Routes(app: Hono<V1Env>): Array<{ method: string; path: string }> {
  return app.routes
    .filter((r) => r.method !== 'ALL' && r.method !== 'USE')
    .map((r) => ({ method: r.method.toLowerCase(), path: r.path }))
}
