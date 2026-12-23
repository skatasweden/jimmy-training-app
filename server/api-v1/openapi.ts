/**
 * /api/v1 inventory + lifecycle + OpenAPI 3.1 document (spec D10, D15, D16).
 *
 * V1_ROUTES is THE canonical inventory: the facade (routes.ts) mounts exactly this list, the
 * lifecycle gate reads each entry's `lifecycle`, and the OpenAPI document is generated from the
 * entries + the validate constants the engines enforce (MOVEMENT_PATTERNS, LOAD_KINDS, …). A unit
 * test asserts parity in every direction (tests/unit/api-v1-openapi.test.ts).
 *
 * API version lifecycle (OWASP API9:2023 — Improper Inventory Management): a route's (and the
 * whole version's) lifecycle is DATA on V1_ROUTES. Absent `lifecycle` ⇒ 'active'. Retirement is
 * CODE-DRIVEN (edit V1_ROUTES → PR → deploy) — no runtime toggle, so no platform authority to
 * guard (G9). Strict forward machine: active → deprecated → sunset → retired, enforced by
 * validateLifecycle(): never straight to retired, ≥ MIN_DEPRECATION_WINDOW_DAYS between the
 * advertised deprecation and the sunset, retired only after the sunset has elapsed.
 * Full procedure: server/api-v1/VERSION-LIFECYCLE.md.
 */
import { COACH_WARNINGS } from '../coach/script.js'
import { EQUIPMENT, EXERCISE_DESCRIPTION_MAX, EXERCISE_NAME_MAX, LOAD_TYPES, MOVEMENT_PATTERNS } from '../exercise/validate.js'
import { EST_DURATION_MAX, EST_DURATION_MIN, ROWS_MAX, WORKOUT_DESCRIPTION_MAX, WORKOUT_NAME_MAX } from '../workout/validate.js'
import { BLOCK_FORMATS, BLOCK_LIMITS, VERSION_LEVELS } from '../workout/blocks.js'
import { LOAD_KINDS, MAX_KINDS, ONCE_KINDS, PRESCRIPTION_LIMITS } from '../workout/prescription.js'
import { ZONE_LEVELS, ZONE_MEASURE_BOUNDS } from '../ability/zones.js'
import { ONE_RM_FORMULAS, ONE_RM_REPS_MAX, SYSTEM_FORMULA } from '../ability/formulas.js'
import { LEARN_WINDOW_DAYS } from '../ability/learn.js'
import { ABILITY_METRICS, ABILITY_NOTE_MAX, ABILITY_SOURCES, METRIC_SPECS, PERSON_METRICS } from '../ability/metrics.js'
import { DAYS_MAX, LENGTH_WEEKS_MAX, LENGTH_WEEKS_MIN, PROGRAM_DESCRIPTION_MAX, PROGRAM_NAME_MAX, SCHEDULE_MODES } from '../program/validate.js'
import { ASSIGNMENT_STATUSES, NOTES_MAX, TRANSITIONS, type Transition } from '../assignment/validate.js'
import { RESULT_LIMITS, VARIANTS } from '../session/block-result.js'
import { SESSION_VIEWS } from '../session/compact.js'
import { OUTCOMES, SESSION_LIMITS, SESSION_STATUSES } from '../session/validate.js'
import { MEMBER_ROLES } from '../middleware/org-access.js'
import { MEDIA_LIMITS } from '../media/engine.js'
import { POST_MEDIA_MAX } from '../social/media.js'
import { POST_LIMITS } from '../social/post.js'
import { SEARCH_LIMITS } from '../social/people.js'
import { AVATAR_LIMITS, PROFILE_LIMITS } from '../social/profile.js'
import { NOTIFICATION_KINDS, NOTIFICATIONS_LIST_MAX } from '../social/notifications.js'
import { FEED_PAGE_SIZE } from '../social/posts.js'
import { COMMENT_LIMITS } from '../social/reactions.js'
import { ERROR_CODE_DESCRIPTIONS, ERROR_CODE_STATUS } from './errors.js'
import { RESOURCE_BY_SEGMENT, SCOPE_ORDER, SCOPE_RESOURCES } from './scopes.js'

/** Bump on every contract change (additive → minor, fix → patch). Breaking changes never happen
 *  in place — they are a deprecation on V1_ROUTES and a successor route/version. */
export const V1_VERSION = '1.17.0'

// ── Lifecycle ────────────────────────────────────────────────────────────────────────────────
export type RouteStatus = 'active' | 'deprecated' | 'sunset' | 'retired'

export interface RouteLifecycle {
  status: RouteStatus
  /** ISO date the route/version was first advertised as deprecated. Required for any non-active status. */
  deprecated_at?: string
  /** ISO date the route stops (or stopped) being served. Required for sunset / retired. */
  sunset_at?: string
  /** Hono path of the replacement, surfaced as `Link: rel="successor-version"`. */
  successor?: string
}

export const MIN_DEPRECATION_WINDOW_DAYS = 90

export const V1_STATUS: RouteStatus = 'active'
export const V1_DEPRECATED_AT: string | null = null
export const V1_SUNSET_AT: string | null = null
export const V1_SUCCESSOR: string | null = null

export function versionLifecycle(): RouteLifecycle {
  return {
    status: V1_STATUS,
    ...(V1_DEPRECATED_AT ? { deprecated_at: V1_DEPRECATED_AT } : {}),
    ...(V1_SUNSET_AT ? { sunset_at: V1_SUNSET_AT } : {}),
    ...(V1_SUCCESSOR ? { successor: V1_SUCCESSOR } : {}),
  }
}

// ── The inventory ────────────────────────────────────────────────────────────────────────────
export type V1Method = 'get' | 'post' | 'patch' | 'put' | 'delete'

export interface V1QueryParam {
  name: string
  schema: Record<string, unknown>
  description: string
}

export interface V1RouteEntry {
  method: V1Method
  path: string
  summary: string
  description?: string
  /** Component schema name of the request body (writes). */
  request?: string
  /** The route also accepts no body at all (the document then says `requestBody.required: false`). */
  bodyOptional?: boolean
  /** The body is the raw bytes of a file (1.7.0 media uploads): `media` = an image or a video, `image` = an image only. */
  rawBody?: 'media' | 'image'
  /**
   * Component schema name of `data` in the response; `list` wraps it in the pagination envelope.
   * `compact` = the schema `data` has instead when the request says `?view=compact`.
   */
  response: { schema: string; list?: boolean; status?: 200 | 201; compact?: string }
  query?: V1QueryParam[]
  /** Path params that are NOT a uuid (the default): name → schema + what it is. */
  params?: Record<string, { schema: Record<string, unknown>; description: string }>
  /** Coach/owner only (an athlete key gets role_denied). */
  coachOnly?: boolean
  lifecycle?: RouteLifecycle
}

const ID = { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
const LANG_PARAM = { schema: { type: 'string', pattern: '^[a-z]{2,3}$' }, description: 'Language code, e.g. en or fi (not sv — that is the original).' }
const EXERCISE_MEDIA_KIND_PARAM = { schema: { type: 'string', enum: ['image', 'video'] }, description: 'image = the still shown before the video plays; video = the demo clip.' }
const CURSOR_PARAM: V1QueryParam = { name: 'cursor', schema: { type: 'string' }, description: 'next_cursor of the previous page; leave out for the first page.' }
const PAGINATION: V1QueryParam[] = [
  { name: 'limit', schema: { type: 'integer', minimum: 1, maximum: 200, default: 50 }, description: 'Page size (max 200).' },
  { name: 'offset', schema: { type: 'integer', minimum: 0, default: 0 }, description: 'Rows to skip.' },
]
const POSITION_PARAM = { schema: { type: 'integer', minimum: 0 }, description: 'Row position in the session\'s snapshot (0-based) — `position` of a coach step.' }
const GROUP_PARAM = { schema: { type: 'string', pattern: '^[A-Za-z0-9]{1,8}$' }, description: 'The block: its superset letter — `group` of a coach block or step.' }
const SET_NUMBER_PARAM = { schema: { type: 'integer', minimum: 1, maximum: SESSION_LIMITS.setsMax }, description: 'Set number inside the row (1-based) — `set_number` of a coach step. A number above the plan logs an extra set, which must carry what was done (reps, weight_kg, time_s or distance_m) — an empty one is refused (`invalid_sets`), so a coach step\'s `index` sent by mistake is an error, not a silent empty set.' }
const METRIC_PARAM = { schema: { type: 'string', enum: [...PERSON_METRICS] }, description: `Which ability: ${PERSON_METRICS.map((m) => `${m} (${METRIC_SPECS[m].min}–${METRIC_SPECS[m].max} ${METRIC_SPECS[m].unit})`).join(', ')}.` }
const ZONE_PARAM = { schema: { type: 'integer', minimum: 1, maximum: 5 }, description: 'The zone, 1 (very easy) – 5 (max).' }
const VIEW_PARAM: V1QueryParam = { name: 'view', schema: { type: 'string', enum: [...SESSION_VIEWS], default: 'full' }, description: 'compact = a short answer (`SessionCompact`): the set just written, the progress and `next`, the next set to do with the person\'s own numbers — instead of the whole session (20–30 000 characters). For logging set by set from a chat; the MCP tools use it. Read the whole record with GET /sessions/{id}.' }
const DATE_PARAM: V1QueryParam = { name: 'date', schema: { type: 'string', format: 'date' }, description: "The caller's local day (YYYY-MM-DD) for schedule maths. Defaults to today (UTC)." }

const TRANSITION_SUMMARIES: Record<Transition, string> = {
  pause: 'Pause the program (409 when it is not active). The plan stays where it is.',
  resume: 'Go on with a paused program. It becomes the active one: the program that was active is paused and named in `paused_assignments`, and a weekly plan moves forward by the whole weeks the pause lasted (1.17.0), counted from the first required session that was not late when the pause began.',
  complete: 'Finish the program for good. A session of it that is still in progress is left alone and named in `open_session_id` (1.17.0).',
  cancel: 'Stop following the program for good; what was logged stays. A session of it that is still in progress is left alone and named in `open_session_id` (1.17.0).',
}

export const V1_ROUTES: ReadonlyArray<V1RouteEntry> = [
  { method: 'get', path: '/me', summary: 'Introspect the credential: organization, owner, role, scopes.', response: { schema: 'Me' } },
  { method: 'get', path: '/openapi.json', summary: 'This document — or a part of it (1.12.0): the whole document is larger than one MCP answer.', response: { schema: 'OpenApiDocument' }, query: [
    { name: 'view', schema: { type: 'string', enum: ['full', 'index'], default: 'full' }, description: 'index = a small table of contents instead of the document: every tag with its endpoints (method, path, one-line summary). Start here, then fetch the part you need with tag or path.' },
    { name: 'tag', schema: { type: 'string' }, description: 'Only the endpoints of this tag (the first path segment, e.g. workouts, sessions) and the schemas they use — a valid OpenAPI document of its own.' },
    { name: 'path', schema: { type: 'string' }, description: 'Only this path (every method), written as in the document, e.g. /sessions/{id}/complete, and the schemas it uses.' },
  ] },
  { method: 'get', path: '/prompt', summary: 'The integration prompt (plain text) for the key\'s organization.', response: { schema: 'PromptText' }, query: [
    { name: 'via', schema: { type: 'string', enum: ['http', 'mcp'], default: 'http' }, description: 'mcp = the same rules worded for a reader that uses the MCP tools (1.4.0).' },
  ] },

  // ── exercises ──
  { method: 'get', path: '/exercises', summary: 'List the shared exercise list (the same for every account).', response: { schema: 'Exercise', list: true, compact: 'ExerciseCompact' }, query: [
    { name: 'q', schema: { type: 'string' }, description: 'Name search (case-insensitive substring, every language).' },
    { name: 'movement_pattern', schema: { type: 'string', enum: [...MOVEMENT_PATTERNS] }, description: 'Filter by movement pattern.' },
    { name: 'load_type', schema: { type: 'string', enum: [...LOAD_TYPES] }, description: 'Filter by load type.' },
    { name: 'equipment', schema: { type: 'string', enum: [...EQUIPMENT] }, description: 'Filter by one equipment tag.' },
    { name: 'has_video', schema: { type: 'string', enum: ['true', 'false'] }, description: 'true = only exercises with a video (uploaded or linked); false = only those WITHOUT one, in the order to film them (plank and push-ups first, then the most used in workouts) (1.12.0).' },
    { name: 'view', schema: { type: 'string', enum: ['full', 'compact'], default: 'full' }, description: 'compact = each exercise as { id, name, movement_pattern, load_type, equipment } only (`ExerciseCompact`, about 120 characters each): 200 fit in one answer. For picking exercises; read one in full with GET /exercises/{id} (1.12.0).' },
    { name: 'lang', schema: { type: 'string', pattern: '^[a-z]{2,3}$' }, description: 'With view=compact: `name` in this language (e.g. en, fi) when the exercise has it, else English, else the Swedish original (1.12.0).' },
    ...PAGINATION,
  ] },
  { method: 'post', path: '/exercises', summary: 'Add an exercise to the shared list — get-or-create by name: 201 for a new name, 200 with the existing exercise when the name is taken.', request: 'ExerciseInput', response: { schema: 'Exercise', status: 201 }, coachOnly: true },
  { method: 'get', path: '/exercises/names', summary: 'Every exercise\'s name in every language (1.11.0): { "<exercise id>": { "sv": "Knäböj", "en": "Back squat", "fi": "Takakyykky" } }. sv is the original; a missing language falls back to en, then sv. Small enough to read in one call.', response: { schema: 'ExerciseNames' } },
  { method: 'get', path: '/exercises/:id', summary: 'Read one exercise.', response: { schema: 'Exercise' } },
  { method: 'put', path: '/exercises/:id/translations/:lang', summary: 'Add or correct the exercise in one language (1.11.0) — any account may, a translation improves the shared list. lang = a language code other than sv (sv is the original: PATCH the exercise instead).', request: 'ExerciseTranslationInput', response: { schema: 'Exercise' }, params: { lang: LANG_PARAM } },
  { method: 'delete', path: '/exercises/:id/translations/:lang', summary: 'Remove the exercise\'s translation in one language (1.11.0); its name then falls back to English, then Swedish.', response: { schema: 'Exercise' }, params: { lang: LANG_PARAM } },
  { method: 'patch', path: '/exercises/:id', summary: 'Update an exercise you added (partial). 403 not_your_exercise for anybody else\'s; 409 exercise_exists on a name clash.', request: 'ExercisePatch', response: { schema: 'Exercise' }, coachOnly: true },
  { method: 'delete', path: '/exercises/:id', summary: 'Soft-delete an exercise you added. 409 exercise_in_use while any workout uses it.', response: { schema: 'Deleted' }, coachOnly: true },
  { method: 'put', path: '/exercises/:id/media/:kind', summary: `Set the image or the video of an exercise you added (1.10.0) — the raw file bytes as the body. JPEG/PNG/WebP ≤ ${MEDIA_LIMITS.image / 1048576} MB for \`image\` (the poster/still), MP4/MOV/WebM ≤ ${MEDIA_LIMITS.video / 1048576} MB for \`video\` (identified by its bytes; an H.264 MP4 plays everywhere). Replaces the previous one of that kind. role_denied (details.reason not_your_exercise) for anybody else's exercise.`, rawBody: 'media', response: { schema: 'Exercise' }, params: { kind: EXERCISE_MEDIA_KIND_PARAM }, coachOnly: true },
  { method: 'delete', path: '/exercises/:id/media/:kind', summary: 'Remove the image or the video of an exercise you added (1.10.0). Idempotent.', response: { schema: 'Exercise' }, params: { kind: EXERCISE_MEDIA_KIND_PARAM }, coachOnly: true },

  // ── workouts ──
  { method: 'get', path: '/workouts', summary: 'List the organization\'s workouts (summaries).', response: { schema: 'WorkoutSummary', list: true }, query: [
    { name: 'q', schema: { type: 'string' }, description: 'Name search.' },
    { name: 'tag', schema: { type: 'string' }, description: 'Filter by tag.' },
    ...PAGINATION,
  ] },
  { method: 'post', path: '/workouts', summary: 'Create a workout, optionally with its rows inline.', request: 'WorkoutInput', response: { schema: 'Workout', status: 201 }, coachOnly: true },
  { method: 'get', path: '/workouts/:id', summary: 'Read one workout with its rows.', response: { schema: 'Workout' } },
  { method: 'patch', path: '/workouts/:id', summary: 'Update workout meta (partial; rows via PUT …/rows).', request: 'WorkoutMetaInput', response: { schema: 'Workout' }, coachOnly: true },
  { method: 'put', path: '/workouts/:id/rows', summary: 'Replace the whole ordered row list atomically (keep row ids to keep history). `blocks` (1.15.0) says how each superset runs — for time, amrap, emom; left out, the blocks whose letter is still there are kept.', request: 'WorkoutRowsInput', response: { schema: 'Workout' }, coachOnly: true },
  { method: 'delete', path: '/workouts/:id', summary: 'Soft-delete a workout.', response: { schema: 'Deleted' }, coachOnly: true },
  { method: 'post', path: '/workouts/:id/duplicate', summary: 'Copy a workout (meta + rows) into a new one named "… (kopia)".', response: { schema: 'Workout', status: 201 }, coachOnly: true },

  // ── programs ──
  { method: 'get', path: '/programs', summary: 'List the organization\'s programs (summaries).', response: { schema: 'ProgramSummary', list: true }, query: [
    { name: 'q', schema: { type: 'string' }, description: 'Name search.' },
    { name: 'mode', schema: { type: 'string', enum: [...SCHEDULE_MODES] }, description: 'Filter by schedule mode.' },
    ...PAGINATION,
  ] },
  { method: 'post', path: '/programs', summary: 'Create a program, optionally with its days inline.', request: 'ProgramInput', response: { schema: 'Program', status: 201 }, coachOnly: true },
  { method: 'get', path: '/programs/:id', summary: 'Read one program with its days.', response: { schema: 'Program' } },
  { method: 'get', path: '/programs/:id/content', summary: 'Everything in one of your programs, read-only (1.9.0): days → workouts → prescriptions → exercises — the same shape as a public program, plus visibility and source_program_id.', response: { schema: 'OwnProgramContent' } },
  { method: 'patch', path: '/programs/:id', summary: 'Update program meta (partial). The schedule mode is locked once days or assignments exist.', request: 'ProgramMetaInput', response: { schema: 'Program' }, coachOnly: true },
  { method: 'put', path: '/programs/:id/days', summary: 'Replace the whole day list atomically (sequence: ordered list; weekly: week × weekday).', request: 'ProgramDaysInput', response: { schema: 'Program' }, coachOnly: true },
  { method: 'delete', path: '/programs/:id', summary: 'Soft-delete a program (409 while it has open assignments).', response: { schema: 'Deleted' }, coachOnly: true },
  { method: 'post', path: '/programs/:id/duplicate', summary: 'Copy a program (meta + days) into a new private one.', response: { schema: 'Program', status: 201 }, coachOnly: true },

  // ── assignments ──
  { method: 'get', path: '/assignments', summary: 'List assignments (coach: whole org; athlete key: own only).', response: { schema: 'Assignment', list: true }, query: [
    { name: 'athlete_user_id', schema: { type: 'string', format: 'uuid' }, description: 'Filter by athlete.' },
    { name: 'program_id', schema: { type: 'string', format: 'uuid' }, description: 'Filter by program.' },
    { name: 'status', schema: { type: 'string', description: `Comma-separated subset of ${ASSIGNMENT_STATUSES.join('|')}` }, description: 'Filter by status (comma-separated).' },
    DATE_PARAM,
    ...PAGINATION,
  ] },
  { method: 'post', path: '/assignments', summary: 'Follow a program of your space: athlete_user_id = your own user id. One program at a time (1.17.0): the one that was active is paused, and `paused_assignments` says which. 409 already_assigned when this program is already followed — a paused one goes on with POST /assignments/:id/resume.', request: 'AssignmentInput', response: { schema: 'Assignment', status: 201 }, coachOnly: true, query: [DATE_PARAM] },
  { method: 'get', path: '/assignments/:id', summary: 'Read one assignment with its computed schedule and the program days.', response: { schema: 'Assignment' }, query: [DATE_PARAM] },
  { method: 'patch', path: '/assignments/:id', summary: 'Change start_date / notes. A new start_date moves the planned sessions of a weekly program by the whole weeks between the two start weeks (1.17.0); done and skipped ones stay.', request: 'AssignmentPatch', response: { schema: 'Assignment' }, coachOnly: true, query: [DATE_PARAM] },
  ...TRANSITIONS.map<V1RouteEntry>((t) => ({
    method: 'post',
    path: `/assignments/:id/${t}`,
    summary: TRANSITION_SUMMARIES[t],
    response: { schema: 'Assignment' },
    query: [DATE_PARAM],
  })),

  // ── the plan queue of an assignment (1.2.0) ──
  { method: 'get', path: '/assignments/:id/plan', summary: 'Read the plan queue of an assignment: next, today, upcoming, optional, finished.', response: { schema: 'Plan' }, query: [DATE_PARAM] },
  { method: 'post', path: '/assignments/:id/plan/reorder', summary: 'Reorder the planned items (sequence programs). Send every planned item id in the new order plus the current plan_version.', request: 'PlanReorder', response: { schema: 'Assignment' }, query: [DATE_PARAM] },
  { method: 'post', path: '/assignments/:id/plan/items', summary: 'Add a workout of your space to the plan (after an item, or last).', request: 'PlanAdd', response: { schema: 'Assignment', status: 201 }, query: [DATE_PARAM] },
  { method: 'post', path: '/assignments/:id/plan/items/:itemId/skip', summary: 'Skip a planned item (optional reason).', request: 'PlanSkip', response: { schema: 'Assignment' }, query: [DATE_PARAM] },
  { method: 'post', path: '/assignments/:id/plan/items/:itemId/done', summary: 'Mark a planned item done without logging a session (a rest day, or training done outside the app).', response: { schema: 'Assignment' }, query: [DATE_PARAM] },
  { method: 'post', path: '/assignments/:id/plan/items/:itemId/move', summary: 'Move a planned item to another date (weekly programs).', request: 'PlanMove', response: { schema: 'Assignment' }, query: [DATE_PARAM] },
  { method: 'delete', path: '/assignments/:id/plan/items/:itemId', summary: 'Remove a planned item you added yourself.', response: { schema: 'Assignment' }, query: [DATE_PARAM] },

  // ── explore: everybody's public programs (1.2.0) ──
  { method: 'get', path: '/explore/programs', summary: 'List public programs from every account.', response: { schema: 'ExploreProgramSummary', list: true }, query: [
    { name: 'q', schema: { type: 'string' }, description: 'Name contains (case-insensitive).' },
    { name: 'category', schema: { type: 'string' }, description: 'Exact category.' },
    { name: 'creator', schema: { type: 'string', format: 'uuid' }, description: 'Only this creator (creator.org_id).' },
    { name: 'scope', schema: { type: 'string', enum: ['all', 'friends'], default: 'all' }, description: 'friends = only programs by people who accepted you as a follower (1.9.0).' },
    { name: 'sort', schema: { type: 'string', enum: ['recent', 'rating'], default: 'recent' }, description: 'recent = last changed first; rating = best average first, then most ratings, unrated last (1.9.0).' },
    ...PAGINATION,
  ] },
  { method: 'get', path: '/explore/categories', summary: 'The categories in use among public programs, most used first (1.9.0) — the values for the category filter.', response: { schema: 'ExploreCategory', list: true } },
  { method: 'get', path: '/explore/programs/:id/reviews', summary: 'The reviews of a public program (1.9.0): the average and count, your own review, whether you may write one (can_review / reason), the newest reviews.', response: { schema: 'ProgramReviews' }, query: [...PAGINATION] },
  { method: 'put', path: '/explore/programs/:id/reviews/mine', summary: 'Write or change your review of a public program (1.9.0): rating 1–5 and an optional text. Only for a program you follow or have followed, never your own (forbidden, details.reason own_program | not_followed). Reviews are public.', request: 'ReviewInput', response: { schema: 'ReviewWritten', status: 201 } },
  { method: 'delete', path: '/explore/programs/:id/reviews/mine', summary: 'Remove your review of a program (1.9.0). Idempotent.', response: { schema: 'ReviewRemoved' } },
  { method: 'get', path: '/explore/programs/:id', summary: 'Read one public program in full: days, workouts, prescriptions, exercises.', response: { schema: 'ExploreProgram' } },
  { method: 'post', path: '/explore/programs/:id/follow', summary: 'Follow a public program: copies it into YOUR space (your own editable program + workouts) and starts it for you — today, or the coming Monday when a weekly program would start behind. One program at a time (1.17.0): the one that was active is paused (`paused_assignments`).', response: { schema: 'Followed', status: 201 }, query: [DATE_PARAM] },

  // ── favourite workouts (1.2.0) ──
  { method: 'get', path: '/favorites', summary: 'List your favourite workouts.', response: { schema: 'Favorite', list: true }, query: [...PAGINATION] },
  { method: 'put', path: '/favorites/:id', summary: 'Mark a workout (id = workout id) as a favourite. Idempotent.', response: { schema: 'FavoriteMark' } },
  { method: 'delete', path: '/favorites/:id', summary: 'Remove the favourite mark from a workout (id = workout id). Idempotent.', response: { schema: 'FavoriteMark' } },

  // ── favourite programs (1.17.0) ──
  { method: 'get', path: '/favorites/programs', summary: 'List your favourite programs (1.17.0), by name: your own and public ones you want to find again. A program that is no longer public drops out.', response: { schema: 'ProgramFavorite', list: true }, query: [...PAGINATION] },
  { method: 'put', path: '/favorites/programs/:id', summary: 'Mark a program as a favourite (1.17.0): one of your own or a public one — without following it. Idempotent.', response: { schema: 'ProgramFavoriteMark' } },
  { method: 'delete', path: '/favorites/programs/:id', summary: 'Remove the favourite mark from a program (1.17.0). Idempotent.', response: { schema: 'ProgramFavoriteMark' } },

  // ── sessions ──
  { method: 'get', path: '/sessions', summary: 'List logged sessions (coach: whole org; athlete key: own only). Newest first.', response: { schema: 'SessionSummary', list: true }, query: [
    { name: 'athlete_user_id', schema: { type: 'string', format: 'uuid' }, description: 'Filter by athlete.' },
    { name: 'assignment_id', schema: { type: 'string', format: 'uuid' }, description: 'Filter by assignment.' },
    { name: 'status', schema: { type: 'string', enum: [...SESSION_STATUSES] }, description: 'Filter by status.' },
    { name: 'from', schema: { type: 'string', format: 'date-time' }, description: 'started_at ≥ from (ISO 8601).' },
    { name: 'to', schema: { type: 'string', format: 'date-time' }, description: 'started_at ≤ to (ISO 8601).' },
    ...PAGINATION,
  ] },
  { method: 'get', path: '/sessions/deleted', summary: 'Your deleted sessions (1.11.0), newest first — the ones POST /sessions/:id/restore can bring back.', response: { schema: 'SessionSummary', list: true }, query: [...PAGINATION] },
  { method: 'get', path: '/sessions/:id', summary: 'Read one session: the prescription snapshot and every set log.', response: { schema: 'Session' } },
  { method: 'patch', path: '/sessions/:id', summary: 'Change the note (athlete_notes), how hard it felt (rpe_session) and whether it was a test run (is_test, 1.12.0) of your session directly (1.11.0) — no correction needed; the sets and the date stay as they are. A key left out keeps its value, null clears it.', request: 'SessionNotes', response: { schema: 'Session' } },
  { method: 'delete', path: '/sessions/:id', summary: 'Delete a finished or abandoned session from your history (1.11.0). Soft and undoable (POST /sessions/:id/restore): it stops counting in statistics, the feed and the estimated max at once. A session still in progress: abandon it instead.', response: { schema: 'Deleted' } },
  { method: 'post', path: '/sessions/:id/restore', summary: 'Undo a delete, a discard or an abandon. A finished session counts again everywhere; one that was never finished comes back in progress (1.17.0) — 409 session_in_progress with details.session_id while another session is open. A session that a correction replaced cannot be restored (session_replaced) — restore the correction.', response: { schema: 'Session' } },
  // 1.7.0 — the post beside a session and its images / videos (social)
  { method: 'post', path: '/sessions/:id/media', summary: `Attach ONE image or video to your session (in progress or completed) — the raw file bytes as the body, \`?kind=image|video\`, optionally \`?exercise_id=\` (an exercise of the session) to put it on that exercise. JPEG/PNG/WebP ≤ ${MEDIA_LIMITS.image / 1048576} MB, MP4/MOV/WebM ≤ ${MEDIA_LIMITS.video / 1048576} MB (identified by its bytes); at most ${POST_MEDIA_MAX} per session (409 media_limit_reached).`, rawBody: 'media', response: { schema: 'PostMedia', status: 201 }, query: [
    { name: 'kind', schema: { type: 'string', enum: ['image', 'video'] }, description: 'What the bytes are (required).' },
    { name: 'exercise_id', schema: { type: 'string', format: 'uuid' }, description: 'Put it on this exercise of the session (optional; else on the whole session).' },
  ] },
  { method: 'put', path: '/sessions/:id/media/:mediaId/poster', summary: 'Set the poster frame (an image) of a video of your session. Replaces the previous one.', rawBody: 'image', response: { schema: 'PostMedia' } },
  { method: 'delete', path: '/sessions/:id/media/:mediaId', summary: 'Remove one image or video of your session.', response: { schema: 'Deleted' } },
  { method: 'put', path: '/sessions/:id/post', summary: 'Change the description of the post of your COMPLETED session — what the people who follow you see (never athlete_notes). 409 session_not_completed before it is finished.', request: 'SessionPostInput', response: { schema: 'SessionPost' } },
  { method: 'post', path: '/sessions', summary: 'Import a COMPLETED session for the key owner (start → verdict per row → complete, through the same engines as the app).', request: 'SessionImport', response: { schema: 'Session', status: 201 }, query: [{ name: 'date', schema: { type: 'string', format: 'date' }, description: 'The day the session was trained (YYYY-MM-DD, 1.11.0): it is dated that day (noon UTC). Left out: now.' }] },
  // the live session (1.4.0) — what the training page does while the person trains
  { method: 'get', path: '/sessions/current', summary: 'The key owner\'s session in progress, or null when nothing is started.', response: { schema: 'CurrentSession' } },
  { method: 'post', path: '/sessions/start', summary: 'Start a session for the key owner: an ad hoc workout, or a planned item of an assignment. One session at a time — 409 session_in_progress carries details.session_id.', request: 'SessionStart', response: { schema: 'Session', status: 201 } },
  { method: 'put', path: '/sessions/:id/rows/:position/sets/:setNumber', summary: 'Log ONE set of a session in progress. An empty body = done as prescribed (a percent_rm set logs the person\'s resolved kilos); send only what differed; { "skipped": true } skips it. Idempotent — logging the same set again replaces it.', request: 'LoggedSet', bodyOptional: true, response: { schema: 'Session', compact: 'SessionCompact' }, query: [VIEW_PARAM], params: { position: POSITION_PARAM, setNumber: SET_NUMBER_PARAM } },
  { method: 'delete', path: '/sessions/:id/rows/:position/sets/:setNumber', summary: 'Un-log one set of a session in progress.', response: { schema: 'Session', compact: 'SessionCompact' }, query: [VIEW_PARAM], params: { position: POSITION_PARAM, setNumber: SET_NUMBER_PARAM } },
  { method: 'post', path: '/sessions/:id/complete', summary: 'Finish the session in progress (it becomes immutable; the plan item it was started from is done). A field the body leaves out keeps what the session holds (a correction starts with the original\'s); null clears it.', request: 'SessionComplete', bodyOptional: true, response: { schema: 'Session', compact: 'SessionCompact' }, query: [DATE_PARAM, VIEW_PARAM] },
  { method: 'post', path: '/sessions/:id/abandon', summary: 'Abandon the session in progress (what was logged is kept; the plan item stays planned).', response: { schema: 'Session', compact: 'SessionCompact' }, query: [VIEW_PARAM] },
  { method: 'post', path: '/sessions/:id/rows/:position/skip-rest', summary: 'Go on to the next exercise in the middle of this one (1.12.0): what is logged stays, every planned set of the row not logged yet becomes skipped — never done. { "block": true } does it for the whole superset / circuit the row is in (end the circuit after round 3 of 5). A set logged meanwhile is never overwritten; un-log a skipped set (DELETE …/sets/:setNumber) to take it back. Skipped sets never feed the estimated max.', request: 'SkipRest', bodyOptional: true, response: { schema: 'Session', compact: 'SessionCompact' }, query: [VIEW_PARAM], params: { position: POSITION_PARAM } },
  { method: 'put', path: '/sessions/:id/blocks/:group/result', summary: 'Write the score of a block with a format in the session in progress (1.15.0): for_time → { "time_s": 754 } (or { "capped": true, "rounds": 4, "reps": 11 } when the time ran out), amrap → { "rounds": 7, "reps": 12 }, emom → { "rounds": 10 } (all of them when left out). The sets the score stands for are logged for you — never log them one by one. Idempotent: writing it again replaces the score and its sets.', request: 'BlockResult', response: { schema: 'Session', compact: 'SessionCompact' }, query: [VIEW_PARAM], params: { group: GROUP_PARAM } },
  { method: 'delete', path: '/sessions/:id/blocks/:group/result', summary: 'Remove the score of a block, and the sets it stood for (1.15.0).', response: { schema: 'Session', compact: 'SessionCompact' }, query: [VIEW_PARAM], params: { group: GROUP_PARAM } },
  { method: 'put', path: '/sessions/:id/order', summary: 'Do the exercises of the session in progress in another order (1.12.0): `order` = every row position of the snapshot once, in the order the person does them; a superset moves as one block. `coach.steps` and `row_order` follow it. null = the plan\'s order again.', request: 'SessionOrder', response: { schema: 'Session' } },
  { method: 'put', path: '/sessions/:id/rows/:position/exercise', summary: 'Swap the exercise of one row of the session in progress for another of the shared list (1.12.0) — the machine is taken, something hurts. The prescription stays, except its kilos: they were meant for the planned exercise, so ask the person what they lift (1.17.0). Sets logged from now on carry the new exercise (the row says `swapped_from`); a set already logged keeps the one it was done in, also when it is changed. null (or the planned exercise) undoes the swap.', request: 'SessionSwap', response: { schema: 'Session' }, params: { position: POSITION_PARAM } },
  { method: 'post', path: '/sessions/:id/discard', summary: 'Throw away the session in progress (1.12.0): abandoned and deleted at once — gone from history and statistics. Soft and undoable: POST /sessions/:id/restore brings it back in progress. Ask the person first.', response: { schema: 'Deleted' } },
  { method: 'post', path: '/sessions/:id/restart', summary: 'Start the session in progress over (1.17.0): a NEW session (new id) of the same workout, for the same plan item, with nothing logged, no swaps and the plan\'s order — from the workout as it is now. The old one is thrown away as by discard. 409 not_in_progress; 409 is_correction for a correction (discard it and correct again). Ask the person first.', response: { schema: 'Session', status: 201 } },
  { method: 'post', path: '/sessions/:id/correct', summary: 'Correct a COMPLETED session (1.5.0): opens a new session in progress that replaces it — the same prescription, the logs, athlete_notes and rpe_session copied. Change what was wrong (log or un-log sets), then complete it: the original is replaced in the same transaction. The correction keeps the original\'s date (1.11.0). Abandoning the correction leaves the original untouched. To change only the note or the effort, PATCH /sessions/:id instead. One session at a time (resource_conflict, details.session_id).', response: { schema: 'Session', status: 201 } },

  // ── abilities: what the key owner can do (1.4.0) ──
  { method: 'get', path: '/abilities', summary: 'Read your abilities: the entered values, what the logs say (estimated 1RM per exercise, suggestions) and your own zone table.', response: { schema: 'Abilities' } },
  { method: 'get', path: '/abilities/history', summary: 'Every value your abilities have had, newest first (1.8.0): one entry per change — set (value) or removed (value null) — with when it was recorded. Filter by metric, or by exercise_id for the max in one lift. The estimate from the logs is not stored, so it is not in here.', response: { schema: 'AbilityHistoryEntry', list: true }, query: [
    { name: 'metric', schema: { type: 'string', enum: [...ABILITY_METRICS] }, description: 'Only this ability (one_rm_kg = the max in a lift).' },
    { name: 'exercise_id', schema: { type: 'string', format: 'uuid' }, description: 'Only the max in this exercise.' },
    ...PAGINATION,
  ] },
  // ── the ability catalog, tests, the questions after a session (1.12.0) ──
  { method: 'get', path: '/abilities/catalog', summary: 'Every ability described once (1.12.0): category, what it is for (intensity / guide / body), unit, whether higher or lower is better, sides, how to test it (texts per language), when to test again — and the person\'s current value (null = never measured, never zero). The standard tests (is_standard) take about 30 minutes in all.', response: { schema: 'AbilityCatalog' } },
  { method: 'get', path: '/abilities/tests', summary: 'Every test result, newest first (1.12.0) — the development over time. Filter with ability.', response: { schema: 'TestResult', list: true }, query: [{ name: 'ability', schema: { type: 'string' }, description: 'Only this catalog key.' }, ...PAGINATION] },
  { method: 'post', path: '/abilities/tests', summary: 'Record a test (1.12.0): { ability, value } or for a sided test { ability, left?, right? }; tested_on defaults to today. A test is the person\'s own number: an ability stored as one value (max_hr_bpm, ftp_w, one_rm_kg with exercise_id, …) is set by it directly. A value outside the entry\'s range is refused with the range in the message.', request: 'TestInput', response: { schema: 'TestRecorded', status: 201 } },
  { method: 'delete', path: '/abilities/tests/:id', summary: 'Delete one test result (1.12.0). Soft and undoable (POST /abilities/tests/:id/restore).', response: { schema: 'TestResult' } },
  { method: 'post', path: '/abilities/tests/:id/restore', summary: 'Undo the deletion of a test result (1.12.0).', response: { schema: 'TestResult' } },
  { method: 'post', path: '/abilities/tests/own', summary: 'Add a test of your own (1.12.0) — for a requirement profile that needs a sport-specific test. Private to you; record results with POST /abilities/tests.', request: 'OwnTestInput', response: { schema: 'CatalogEntry', status: 201 } },
  { method: 'get', path: '/abilities/questions', summary: 'The open questions after the person\'s sessions of the last 7 days (1.12.0). An ability never changes without the person\'s yes: when a session points to a higher max, to a first max, or was clearly lighter than the plan, a question waits here. Put it to the person and send their answer.', response: { schema: 'AbilityQuestions' } },
  { method: 'get', path: '/sessions/:id/questions', summary: 'The open questions of one completed session (1.12.0) — at most one per exercise, never again once answered.', response: { schema: 'AbilityQuestions' } },
  { method: 'post', path: '/sessions/:id/questions/:exercise_id', summary: 'Answer the question of one exercise of a session (1.12.0). answer is one of the question\'s options: update / lower save the max (value, default suggested_kg); keep, heavy_day, correct (then correct the set with correct_session), lighter_start (lighter kilos for 2 weeks) and pain (advice, no change) change nothing. skip (1.13.0) is always allowed: the person does not want to answer — the question closes and nothing changes.', request: 'AnswerInput', response: { schema: 'AnswerResult' } },
  // ── requirement profiles (1.12.0) ──
  { method: 'get', path: '/requirement-profiles', summary: 'The requirement profiles you can use (1.12.0): the app\'s own (kind system — targets may be drafts) and yours. A profile says what a sport asks of the body, ability by ability, per level.', response: { schema: 'RequirementProfile', list: true } },
  { method: 'post', path: '/requirement-profiles', summary: 'Create a requirement profile of your own (1.12.0), optionally with its items. Your own tests (POST /abilities/tests/own) can be in it.', request: 'RequirementProfileInput', response: { schema: 'RequirementProfileFull', status: 201 } },
  { method: 'get', path: '/requirement-profiles/:id', summary: 'One requirement profile with every item at every level (1.12.0).', response: { schema: 'RequirementProfileFull' } },
  { method: 'get', path: '/requirement-profiles/:id/gap', summary: 'Your gap to a requirement profile at one level (1.12.0; default its lowest): each item with your approved value (weaker side for sided tests), met / gap / not tested, the shortfall, and `focus` — the three biggest weighted gaps. Not tested is never counted as zero. It measures physical prerequisites, not skill.', response: { schema: 'RequirementProfileGap' }, query: [{ name: 'level', schema: { type: 'string', enum: ['starter', 'recreational', 'competitive', 'elite'] }, description: 'The level to compare with.' }] },
  { method: 'patch', path: '/requirement-profiles/:id', summary: 'Change your own profile\'s name, description, translations or status (1.12.0). The app\'s profiles are read-only: copy one first.', request: 'RequirementProfilePatch', response: { schema: 'RequirementProfileFull' } },
  { method: 'put', path: '/requirement-profiles/:id/items', summary: 'Replace every item of your own profile (1.12.0).', request: 'RequirementProfileItems', response: { schema: 'RequirementProfileFull' } },
  { method: 'post', path: '/requirement-profiles/:id/copy', summary: 'Copy a profile (the app\'s or yours) into a new profile of your own, items and all (1.12.0).', response: { schema: 'RequirementProfileFull', status: 201 } },
  { method: 'delete', path: '/requirement-profiles/:id', summary: 'Delete your own profile (1.12.0).', response: { schema: 'Deleted' } },
  { method: 'put', path: '/abilities/metrics/:metric', summary: 'Set one person-level ability (max heart rate, FTP, threshold pace, VO2max, body weight). Replaces the current value.', request: 'AbilityMetricInput', response: { schema: 'Abilities' }, params: { metric: METRIC_PARAM } },
  { method: 'delete', path: '/abilities/metrics/:metric', summary: 'Remove one person-level ability. Idempotent.', response: { schema: 'Abilities' }, params: { metric: METRIC_PARAM } },
  { method: 'put', path: '/abilities/zones/:zone', summary: 'Set your own ranges for one zone (1.14.0) — e.g. zone 2 = 135–148 bpm from a lab test. Each of bpm, watts, pace_s_per_km is { min, max } (your own range, used instead of the one worked out from max heart rate / FTP / threshold pace, in GET /abilities and in every workout\'s guide from the next session on) or null (back to the worked-out range); a measure left out is unchanged. Pace in seconds per km, min = the fast end.', request: 'OwnZoneInput', response: { schema: 'Abilities' }, params: { zone: ZONE_PARAM } },
  { method: 'delete', path: '/abilities/zones/:zone', summary: 'Back to the worked-out ranges for one zone, all measures (1.14.0). Idempotent.', response: { schema: 'Abilities' }, params: { zone: ZONE_PARAM } },
  { method: 'put', path: '/abilities/exercises/:id', summary: 'Set your max (1RM) in one exercise (id = exercise id): the number itself, or a heavy set the server works the max out from.', request: 'AbilityExerciseMaxInput', response: { schema: 'Abilities' } },
  { method: 'delete', path: '/abilities/exercises/:id', summary: 'Remove your entered max in one exercise (id = exercise id) — percent_rm sets in that lift have no kilos until a new max is saved; an estimate from the logs is only a suggestion. Idempotent.', response: { schema: 'Abilities' } },

  // ── onboarding (1.4.0) ──
  { method: 'get', path: '/onboarding', summary: 'The questions to ask a new person about what they can do, with how to save each answer — generated from what is already set.', response: { schema: 'Onboarding' } },

  // ── people, follows, notifications, your profile (1.7.0 social) ──
  { method: 'get', path: '/profile', summary: 'Your own profile: display name, language, bio and a signed URL of your profile picture.', response: { schema: 'OwnProfile' } },
  { method: 'patch', path: '/profile', summary: `Change your display name (≤ ${PROFILE_LIMITS.displayNameMax}), language (sv | en) and/or bio (≤ ${PROFILE_LIMITS.bioMax} characters; "" or null removes it). Partial.`, request: 'OwnProfilePatch', response: { schema: 'OwnProfile' } },
  { method: 'put', path: '/profile/avatar', summary: `Set your profile picture — the raw image bytes as the body (JPEG/PNG/WebP ≤ ${AVATAR_LIMITS.maxBytes / 1048576} MB and ≤ ${AVATAR_LIMITS.maxSide} px on the longest side, identified by its bytes; a square ≤ 800 px JPEG is what the app sends). Larger → payload_too_large (avatar_too_large). Replaces the previous one.`, rawBody: 'image', response: { schema: 'OwnProfile' } },
  { method: 'delete', path: '/profile/avatar', summary: 'Remove your profile picture. Idempotent.', response: { schema: 'OwnProfile' } },
  { method: 'get', path: '/people', summary: `Find people by name (case-insensitive, ${SEARCH_LIMITS.min}–${SEARCH_LIMITS.max} characters, at most ${SEARCH_LIMITS.results} results, never yourself), each with whether you follow them. Only who they are — never their training.`, response: { schema: 'PersonResult', list: true }, query: [
    { name: 'q', schema: { type: 'string', minLength: SEARCH_LIMITS.min, maxLength: SEARCH_LIMITS.max }, description: 'Part of the display name (required).' },
    ...PAGINATION,
  ] },
  { method: 'get', path: '/people/:id', summary: 'A person\'s profile (id = their user id): who they are, where you stand with each other, and `content` — what they share with you, item by item (1.12.0: body weight, abilities, statistics, sessions; each private / followers / public). A follower gets what is shared with followers; anybody gets what is public. Something not shared is null, exactly as if never entered. `can_see` = you may see their posts.', response: { schema: 'PersonProfile' } },
  { method: 'get', path: '/people/:id/sessions', summary: 'A person\'s completed sessions, newest first (1.12.0) — only when they share sessions with you. Never their secret note.', response: { schema: 'SessionSummary', list: true }, query: [...PAGINATION] },
  { method: 'get', path: '/people/:id/sessions/:session_id', summary: 'One of a person\'s completed sessions set by set (1.12.0) — only when they share sessions with you. Never their secret note.', response: { schema: 'Session' } },
  { method: 'post', path: '/people/:id/follow', summary: 'Ask to follow a person: a pending request they accept or decline (201). Asking again answers the current state (200). You see their training once they accept. 400 cannot_follow_self.', response: { schema: 'FollowState', status: 201 } },
  { method: 'delete', path: '/people/:id/follow', summary: 'Cancel your request to follow a person, or stop following them. Idempotent.', response: { schema: 'FollowState' } },
  { method: 'get', path: '/followers', summary: 'The people who follow you or asked to (newest first).', response: { schema: 'Follow', list: true }, query: [
    { name: 'status', schema: { type: 'string', enum: ['pending', 'accepted'] }, description: 'pending = the requests waiting for your answer; accepted = your followers.' },
    ...PAGINATION,
  ] },
  { method: 'get', path: '/following', summary: 'The people you follow or asked to follow (newest first).', response: { schema: 'Follow', list: true }, query: [
    { name: 'status', schema: { type: 'string', enum: ['pending', 'accepted'] }, description: 'pending = requests they have not answered; accepted = people you follow.' },
    ...PAGINATION,
  ] },
  { method: 'post', path: '/followers/:id/accept', summary: 'Accept a person\'s pending follow request (id = their user id): they then see your training. 404 when there is no pending request.', response: { schema: 'FollowerState' } },
  { method: 'post', path: '/followers/:id/decline', summary: 'Decline a person\'s pending follow request. 404 when there is no pending request.', response: { schema: 'FollowerState' } },
  { method: 'delete', path: '/followers/:id', summary: 'Remove a follower (or a pending request): they no longer see your training. Idempotent.', response: { schema: 'FollowerState' } },
  { method: 'get', path: '/notifications', summary: `Your notifications: the pending follow requests (answer with /followers/{id}/accept or /decline), then the rest newest first (at most ${NOTIFICATIONS_LIST_MAX}), and how many are unread.`, response: { schema: 'Notifications' } },
  { method: 'get', path: '/notifications/unread', summary: 'How many notifications are unread.', response: { schema: 'UnreadCount' } },
  { method: 'post', path: '/notifications/read', summary: 'Mark every notification read.', response: { schema: 'MarkedRead' } },
  // the feed, likes, comments (1.7.0 social) — a post is the one beside a completed session (post id = session id) or a free post
  { method: 'get', path: '/feed', summary: `Your feed: the posts of everybody who accepted you as a follower, and your own, newest first, ${FEED_PAGE_SIZE} a page. A session post: the workout, the description, the images/videos, time · sets · kilos; a free post (kind free): text and/or images/videos, no workout and no stats. Likes and comments counts on both. Never anybody's secret note.`, response: { schema: 'PostPage' }, query: [CURSOR_PARAM] },
  { method: 'get', path: '/people/:id/posts', summary: `One person's posts (their completed sessions and free posts), newest first, ${FEED_PAGE_SIZE} a page — only when they have accepted you as a follower (or it is you); 404 otherwise.`, response: { schema: 'PostPage' }, query: [CURSOR_PARAM] },
  { method: 'get', path: '/posts/:id', summary: 'One post (a session post\'s id is its session id). 404 unless its author has accepted you (or it is yours — your own free post also before it is shared).', response: { schema: 'Post' } },
  // free posts (1.7.0): text and/or images/videos without a workout — not training (no stats, not in GET /sessions)
  { method: 'post', path: '/posts', summary: `Write a free post — text and/or up to ${POST_MEDIA_MAX} images/videos, no workout; it shows in the feed of the people who follow you and on your profile, never in your sessions or stats. \`{ "description" }\` shares it at once (text required: 400 post_needs_content). With images/videos: \`{ "draft": true, "description"? }\` → upload each with POST /posts/{id}/media → POST /posts/{id}/publish.`, request: 'FreePostInput', response: { schema: 'Post', status: 201 } },
  { method: 'patch', path: '/posts/:id', summary: `Change your free post: \`description\` and/or \`media\` — the ids of the images/videos it has after the change, in order (at most ${POST_MEDIA_MAX}; one left out is deleted for real; an id of media uploaded onto one of your unshared drafts moves it onto this post, so a file nobody sees can be added in the same step). All of it lands in one transaction or none of it. A shared post keeps text or at least one image/video (409 post_needs_content). A session\'s post is changed with PUT /sessions/{id}/post (409 not_a_free_post here).`, request: 'FreePostPatch', response: { schema: 'Post' } },
  { method: 'post', path: '/posts/:id/publish', summary: 'Share your free post\'s draft, optionally with its final description. It needs text or at least one image/video (409 post_needs_content). Already shared: answers the post unchanged.', request: 'FreePostPublish', bodyOptional: true, response: { schema: 'Post' } },
  { method: 'delete', path: '/posts/:id', summary: 'Delete your free post for real — its images/videos, likes and comments go with it. A session\'s post cannot be deleted (409 not_a_free_post).', response: { schema: 'Deleted' } },
  { method: 'post', path: '/posts/:id/media', summary: `Attach ONE image or video to your free post — the raw file bytes as the body, \`?kind=image|video\`. Same files and caps as a session's media; at most ${POST_MEDIA_MAX} per post (409 media_limit_reached).`, rawBody: 'media', response: { schema: 'PostMedia', status: 201 }, query: [
    { name: 'kind', schema: { type: 'string', enum: ['image', 'video'] }, description: 'What the bytes are (required).' },
  ] },
  { method: 'put', path: '/posts/:id/media/:mediaId/poster', summary: 'Set the poster frame (an image) of a video of your free post. Replaces the previous one.', rawBody: 'image', response: { schema: 'PostMedia' } },
  { method: 'delete', path: '/posts/:id/media/:mediaId', summary: 'Remove one image or video of your free post. A shared post without text keeps its last one (409 post_needs_content).', response: { schema: 'Deleted' } },
  { method: 'post', path: '/posts/:id/like', summary: 'Like a post (201; 200 when it was already liked). Its author gets a notification.', response: { schema: 'LikeState', status: 201 } },
  { method: 'delete', path: '/posts/:id/like', summary: 'Take your like back. Idempotent.', response: { schema: 'LikeState' } },
  { method: 'get', path: '/posts/:id/likes', summary: 'The people who liked a post, newest like first.', response: { schema: 'Person', list: true }, query: [...PAGINATION] },
  { method: 'get', path: '/posts/:id/comments', summary: 'The comments on a post, oldest first.', response: { schema: 'Comment', list: true }, query: [...PAGINATION] },
  { method: 'post', path: '/posts/:id/comments', summary: `Comment on a post (1–${COMMENT_LIMITS.bodyMax} characters). Its author gets a notification.`, request: 'CommentInput', response: { schema: 'Comment', status: 201 } },
  { method: 'delete', path: '/posts/:id/comments/:commentId', summary: 'Delete a comment — yours, or any comment on your own post. 403 for somebody else\'s comment on somebody else\'s post.', response: { schema: 'Deleted' } },

  // ── members ──
  { method: 'get', path: '/members', summary: 'List the organization\'s members (coach/owner only).', response: { schema: 'Member', list: true }, query: [...PAGINATION], coachOnly: true },
]

export function honoPathToOpenApi(path: string): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, '{$1}')
}

const V1_LIFECYCLE_MATCHERS = V1_ROUTES.map((r) => ({
  method: r.method.toUpperCase(),
  re: new RegExp('^' + r.path.replace(/:[A-Za-z0-9_]+/g, '[^/]+') + '$'),
  lifecycle: (r.lifecycle ?? { status: 'active' as RouteStatus }) as RouteLifecycle,
}))

/** Lifecycle of a v1-relative path (e.g. '/exercises/abc'). Unknown paths and routes without a
 *  `lifecycle` resolve to 'active' — the default is "serve normally, advertise nothing". */
export function lifecycleOf(method: string, relPath: string): RouteLifecycle {
  const m = method.toUpperCase()
  const hit = V1_LIFECYCLE_MATCHERS.find((x) => x.method === m && x.re.test(relPath))
  return hit ? hit.lifecycle : { status: 'active' }
}

/** RFC 8594 `Sunset` values are HTTP-dates. */
export function toHttpDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toUTCString()
}

/** RFC 9745 `Deprecation` value: a Structured-Field Date `@<unix-seconds>`. null when unparseable. */
export function toSfDate(iso: string): string | null {
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? null : `@${Math.floor(ms / 1000)}`
}

/** The advisory headers a non-active lifecycle emits (pure; values derive from static constants,
 *  never client input — no header-injection vector). 'active' emits nothing. */
export function lifecycleHeaderFields(lc: RouteLifecycle): Record<string, string> {
  if (lc.status === 'active') return {}
  const h: Record<string, string> = {}
  const dep = lc.deprecated_at ? toSfDate(lc.deprecated_at) : null
  if (dep) h['Deprecation'] = dep
  if (lc.sunset_at) h['Sunset'] = toHttpDate(lc.sunset_at)
  if (lc.successor) h['Link'] = `<${lc.successor}>; rel="successor-version"`
  return h
}

function cleanLifecycle(lc: RouteLifecycle) {
  return {
    status: lc.status,
    ...(lc.deprecated_at ? { deprecated_at: lc.deprecated_at } : {}),
    ...(lc.sunset_at ? { sunset_at: lc.sunset_at } : {}),
    ...(lc.successor ? { successor: lc.successor } : {}),
  }
}

const DAY_MS = 24 * 60 * 60 * 1000

/** Static state-machine guard over the lifecycle metadata. Returns human-readable violations
 *  (empty = valid). A unit test asserts it is empty for the real V1_ROUTES + version lifecycle. */
export function validateLifecycle(
  routes: ReadonlyArray<V1RouteEntry> = V1_ROUTES,
  version: RouteLifecycle = versionLifecycle(),
  now: number = Date.now(),
): string[] {
  const errors: string[] = []
  const check = (label: string, lc: RouteLifecycle) => {
    if (lc.status === 'active') return
    if (!lc.deprecated_at) {
      errors.push(`${label}: status '${lc.status}' requires deprecated_at — a route may never jump straight from active to ${lc.status} (advertise deprecation first).`)
    }
    if ((lc.status === 'sunset' || lc.status === 'retired') && !lc.sunset_at) {
      errors.push(`${label}: status '${lc.status}' requires a sunset_at date.`)
    }
    for (const [field, val] of [['deprecated_at', lc.deprecated_at], ['sunset_at', lc.sunset_at]] as const) {
      if (val && Number.isNaN(Date.parse(val))) errors.push(`${label}: ${field} is not a valid date: ${val}`)
    }
    if (lc.deprecated_at && lc.sunset_at) {
      const dep = Date.parse(lc.deprecated_at)
      const sun = Date.parse(lc.sunset_at)
      if (!Number.isNaN(dep) && !Number.isNaN(sun) && sun - dep < MIN_DEPRECATION_WINDOW_DAYS * DAY_MS) {
        errors.push(`${label}: sunset_at must be at least ${MIN_DEPRECATION_WINDOW_DAYS} days after deprecated_at (advertised migration window).`)
      }
    }
    if (lc.status === 'retired' && lc.sunset_at) {
      const sun = Date.parse(lc.sunset_at)
      if (!Number.isNaN(sun) && sun > now) {
        errors.push(`${label}: a route may only be retired AFTER its advertised sunset_at has passed — sunset_at ${lc.sunset_at} is still in the future.`)
      }
    }
  }
  check('version v1', version)
  for (const r of routes) if (r.lifecycle) check(`${r.method.toUpperCase()} ${r.path}`, r.lifecycle)
  return errors
}

export const VENDOR_EXT = 'x-finsksisu'

/** Post-process the document with the lifecycle metadata: retired routes are DELETED from paths
 *  (undiscoverable); deprecated/sunset routes are flagged; a top-level vendor block enumerates
 *  every non-active route — emitted ONLY when something is non-active (all-active ⇒ true no-op). */
export function applyLifecycleToDocument(
  doc: { paths?: Record<string, Record<string, unknown>>; [VENDOR_EXT]?: Record<string, unknown> },
  routes: ReadonlyArray<V1RouteEntry> = V1_ROUTES,
  version: RouteLifecycle = versionLifecycle(),
): void {
  const enumerated: Array<Record<string, unknown>> = []
  const paths = doc.paths ?? {}
  for (const entry of routes) {
    const lc = entry.lifecycle
    if (!lc || lc.status === 'active') continue
    enumerated.push({ method: entry.method.toUpperCase(), path: entry.path, ...cleanLifecycle(lc) })
    const oaPath = honoPathToOpenApi(entry.path)
    const pathItem = paths[oaPath]
    if (!pathItem) continue
    if (lc.status === 'retired') {
      delete pathItem[entry.method]
      if (Object.keys(pathItem).length === 0) delete paths[oaPath]
    } else {
      const op = pathItem[entry.method] as Record<string, unknown> | undefined
      if (op) {
        op.deprecated = true
        op[VENDOR_EXT] = { ...(op[VENDOR_EXT] as Record<string, unknown> | undefined), lifecycle: cleanLifecycle(lc) }
      }
    }
  }
  if (version.status !== 'active' || enumerated.length > 0) {
    const xk = (doc[VENDOR_EXT] ??= {})
    xk.lifecycle = { version: cleanLifecycle(version), routes: enumerated }
  }
}

// ── Component schemas (from the engines' constants) ──────────────────────────────────────────
type Schema = Record<string, unknown>
const uuid: Schema = { type: 'string', format: 'uuid' }
const ts: Schema = { type: 'string', format: 'date-time' }
/** OpenAPI 3.1 nullability: `type: [T, 'null']` for simple schemas, anyOf for refs/objects without a type. */
/** "… or null". An `enum` gets null too: `type: ['string','null']` with an enum that has no null still refuses null. */
const nullable = (s: Schema): Schema =>
  typeof s.type === 'string'
    ? { ...s, type: [s.type, 'null'], ...(Array.isArray(s.enum) ? { enum: [...(s.enum as unknown[]), null] } : {}) }
    : { anyOf: [s, { type: 'null' }] }
const str = (max?: number): Schema => (max ? { type: 'string', maxLength: max } : { type: 'string' })
const strArr: Schema = { type: 'array', items: { type: 'string' } }
const obj = (properties: Record<string, Schema>, required?: string[]): Schema => ({ type: 'object', properties, ...(required ? { required } : {}) })

export function buildComponentSchemas(): Record<string, Schema> {
  const P = PRESCRIPTION_LIMITS
  // 1.16.0 — a text without a name of its own, in other languages (server/lib/translations.ts)
  const textIn = (field: string, max: number): Schema => ({ type: 'object', additionalProperties: str(max), description: `\`${field}\` in other languages (1.16.0): { "en": "…", "fi": "…" }; \`${field}\` itself is the original (Swedish). The app shows the reader's language, then English, then the original.` })
  const load = obj({
    kind: { type: 'string', enum: [...LOAD_KINDS] },
    value: { type: 'number', minimum: 0, description: `kg / % / RPE / RIR / zone (1–5) / watts (≤ ${P.wattsMax}) value — absent for bodyweight and free. percent_ftp goes to ${P.percentFtpMax}. A zone always has one.` },
    level: { type: 'string', enum: [...ZONE_LEVELS], description: 'zone only, WRITE-ONLY alias for value: very_easy = 1 … max = 5. Stored and read back as value.' },
    rm_reps: { type: 'integer', minimum: 1, maximum: P.rmRepsMax, description: 'percent_rm only: which RM the percentage refers to (1 = 1RM). Default 1.' },
    text: str(P.freeTextMax),
    text_translations: textIn('text', P.freeTextMax),
  }, ['kind'])
  const setTarget = obj({
    reps: { type: 'integer', minimum: 1, maximum: P.repsMax },
    reps_range: obj({ min: { type: 'integer', minimum: 1 }, max: { type: 'integer', maximum: P.repsMax } }, ['min', 'max']),
    time_s: { type: 'integer', minimum: 1, maximum: P.timeSMax },
    distance_m: { type: 'integer', minimum: 1, maximum: P.distanceMMax },
    calories: { type: 'integer', minimum: 1, maximum: P.caloriesMax, description: 'Calories on a rower, bike or ski erg (1.15.0).' },
    max: { type: 'string', enum: [...MAX_KINDS], description: 'As many as possible of this (1.15.0): alone, beside time_s ("2 min for calories"), or max: reps beside reps ("5+").' },
    women: { ...obj({ reps: { type: 'integer', minimum: 1 }, time_s: { type: 'integer', minimum: 1 }, distance_m: { type: 'integer', minimum: 1 }, calories: { type: 'integer', minimum: 1 }, kg: { type: 'number', minimum: 0 } }), description: 'The second number of a pair (1.15.0), "60/42.5 kg": only for a value the set itself has (kg = a kg load). The app shows both; which one was used is said when it is logged.' },
    load,
    rpe: { type: 'number', minimum: P.rpeMin, maximum: P.rpeMax },
    rir: { type: 'integer', minimum: 0, maximum: P.rirMax },
    rest_s: { type: 'integer', minimum: 0, maximum: P.restSMax, description: 'The rest after THIS set, instead of the row\'s rest_s. 0 = straight on.' },
  }, ['load'])
  ;(setTarget as { description?: string }).description = 'Exactly ONE of reps | reps_range | time_s | distance_m | calories — or `max` alone — plus a load.'
  const prescription = obj({
    sets: { type: 'array', minItems: 1, maxItems: P.setsMax, items: setTarget },
    rest_s: { type: 'integer', minimum: 0, maximum: P.restSMax, description: 'Seconds of rest after each set of the row; 0 = straight on. In a superset: the pause before the next exercise (0 = none), and on the LAST row the rest after each round.' },
    tempo: { type: 'string', maxLength: P.tempoMax, pattern: '^[0-9xX-]{1,12}$' },
    notes: str(P.notesMax),
    notes_translations: textIn('notes', P.notesMax),
    once: { type: 'string', enum: [...ONCE_KINDS], description: 'Only in a block with a format (for_time, amrap) (1.15.0): the row is done once — start = before the first round (a buy-in), end = after the last (a finisher).' },
  }, ['sets'])

  // 1.15.0 — how a superset block runs (server/workout/blocks.ts)
  const B = BLOCK_LIMITS
  const clock = (description: string): Schema => ({ type: 'integer', minimum: B.clockSMin, maximum: B.clockSMax, description })
  const workoutBlock = obj({
    format: { type: 'string', enum: [...BLOCK_FORMATS], description: 'for_time = all the work as fast as possible; amrap = as many rounds and reps as possible in duration_s; emom = a new start every every_s.' },
    time_cap_s: clock('for_time: the clock stops here. Leave out for no cap.'),
    duration_s: clock('amrap, required: the length of the window.'),
    windows: { type: 'integer', minimum: 1, maximum: B.windowsMax, default: 1, description: 'amrap: how many times the window is repeated ("3 × 4 min"), rest_s between.' },
    every_s: clock('emom, required: a new start every this many seconds (60 = every minute, 120 = every other).'),
    alternate: { type: 'boolean', default: false, description: 'emom: one row per interval, in order (min 1 row, min 2 burpees …), instead of every row in each.' },
    rest_s: { type: 'integer', minimum: 0, maximum: B.restSMax, description: 'for_time: rest between rounds. amrap: rest between windows. emom: an extra rest after each round.' },
    effort_percent: { type: 'integer', minimum: 1, maximum: 100, description: 'How hard it is meant to be; shown only.' },
    goal: { ...str(B.goalMax), description: 'What to aim for ("Under 10 min"); shown only.' },
    goal_translations: textIn('goal', B.goalMax),
    versions: { type: 'array', items: obj({ level: { type: 'string', enum: [...VERSION_LEVELS] }, text: str(B.versionTextMax), text_translations: textIn('text', B.versionTextMax) }, ['level', 'text']), description: 'Other levels of the same block in words; the rows are the workout as prescribed.' },
  }, ['format'])
  ;(workoutBlock as { description?: string }).description = 'How ONE superset block runs. The rounds and rep schemes are the rows\' sets: 5 rounds = five sets on each row, 21-15-9 = three, a chipper = one; an amrap lists ONE round (or the first rounds of a ladder).'
  const workoutBlocks: Schema = { type: 'object', additionalProperties: { $ref: '#/components/schemas/WorkoutBlock' }, description: 'By superset letter (1.15.0): { "A": { "format": "amrap", "duration_s": 720 } }. A letter without a block is an ordinary superset. One row alone can be a block: give it a letter.' }
  const workoutBlocksInput: Schema = { ...workoutBlocks, additionalProperties: nullable({ $ref: '#/components/schemas/WorkoutBlock' }), description: `${workoutBlocks.description} { "A": null } makes A an ordinary superset again. Left out when the rows are replaced: the blocks whose letter is still there are kept.` }
  const perSet = (what: Schema, description: string): Schema => ({ type: 'object', additionalProperties: { anyOf: [what, { type: 'array', items: nullable(what) }] }, description })
  const blockResult = obj({
    time_s: { type: 'integer', minimum: 1, maximum: RESULT_LIMITS.timeSMax, description: 'for_time: start to finish.' },
    rounds: { type: 'integer', minimum: 0, maximum: RESULT_LIMITS.roundsMax, description: 'Full rounds done.' },
    reps: { type: 'integer', minimum: 0, maximum: RESULT_LIMITS.repsMax, description: 'Reps (or calories) into the round that was not finished; a run or a hold counts as one.' },
    windows: { type: 'array', maxItems: B.windowsMax, items: obj({ rounds: { type: 'integer', minimum: 0 }, reps: { type: 'integer', minimum: 0 } }), description: 'amrap with windows: the score of each, instead of rounds and reps.' },
    capped: { type: 'boolean', description: 'for_time: the time ran out before the work was done — then give rounds and reps.' },
    level: { type: 'string', enum: [...VERSION_LEVELS], description: 'Which version was done.' },
    variant: { type: 'string', enum: [...VARIANTS], description: 'Which number of a pair was used ("60/42.5 kg": men = 60). Without it a paired value is stored empty — ask the person.' },
    splits_s: { type: 'array', items: { type: 'integer', minimum: 0 }, description: 'Seconds each round took, in order.' },
    weights: perSet({ type: 'number', minimum: 0 }, 'Kilos used, by row position, when they differ from the plan: { "2": 40 } or one per set { "2": [60, 65, null] }.'),
    amounts: perSet({ type: 'integer', minimum: 0 }, 'What a set came to in its own unit (reps, calories, metres), by row position — for `max` sets and missed reps. A list is one per set that was done, in order; in an amrap with windows and a finisher also one per planned set of every window, null where it was not reached (1.17.0).'),
    note: str(RESULT_LIMITS.noteMax),
  })
  ;(blockResult as { description?: string }).description = 'The score of a block with a format.'

  const media = obj({ mime: { type: 'string' }, size_bytes: { type: 'integer' } })
  const coverUrl = nullable({ type: 'string', format: 'uri', description: 'Signed URL to the cover image, valid 1 hour, minted at read time. Read-only — covers are uploaded in the app (slice 3b, additive 2026-08-20).' })
  const exerciseTranslation = obj({ name: str(EXERCISE_NAME_MAX), description: str(EXERCISE_DESCRIPTION_MAX) }, ['name'])
  const exerciseNames = { type: 'object', description: 'exercise id → { language code → name }', additionalProperties: { type: 'object', additionalProperties: { type: 'string' } } } as Schema
  const exercise = obj({
    id: uuid, org_id: nullable(uuid), slug: str(), name: { ...str(), description: 'The original name (Swedish).' }, name_en: nullable({ ...str(), description: 'The English name (= translations.en.name).' }),
    translations: { type: 'object', additionalProperties: exerciseTranslation, description: 'The exercise in other languages (1.11.0): { "<code>": { name, description? } }. Set with PUT /exercises/:id/translations/:lang.' },
    description: nullable({ ...str(), description: 'The original description (Swedish).' }),
    movement_pattern: { type: 'string', enum: [...MOVEMENT_PATTERNS] }, load_type: { type: 'string', enum: [...LOAD_TYPES] },
    equipment: { type: 'array', items: { type: 'string', enum: [...EQUIPMENT] } }, primary_muscles: strArr, secondary_muscles: strArr,
    video_url: nullable(str()), media: obj({ image: nullable(media), video: nullable(media) }), code: nullable(str()),
    created_by: nullable(uuid), created_at: ts, updated_at: ts,
  })
  const exerciseCompact = obj({
    id: uuid, name: { ...str(), description: 'In the `lang` asked for when the exercise has it, else English, else the Swedish original.' },
    movement_pattern: { type: 'string', enum: [...MOVEMENT_PATTERNS] }, load_type: { type: 'string', enum: [...LOAD_TYPES] },
    equipment: { type: 'array', items: { type: 'string', enum: [...EQUIPMENT] } },
  }, ['id', 'name', 'movement_pattern', 'load_type', 'equipment'])
  ;(exerciseCompact as { description?: string }).description = 'An exercise in short (1.12.0, `?view=compact`): enough to pick one for a workout row.'
  const exerciseInput = obj({
    name: { ...str(EXERCISE_NAME_MAX), description: 'The name in Swedish (the original).' }, name_en: nullable(str(EXERCISE_NAME_MAX)),
    translations: { type: 'object', additionalProperties: exerciseTranslation, description: 'Every other language at once (1.11.0), replacing what is there: { "en": { "name": "…" }, "fi": { "name": "…" } }. To change one language, PUT /exercises/:id/translations/:lang.' },
    description: nullable(str(EXERCISE_DESCRIPTION_MAX)),
    movement_pattern: { type: 'string', enum: [...MOVEMENT_PATTERNS], default: 'other' }, load_type: { type: 'string', enum: [...LOAD_TYPES], default: 'weight' },
    equipment: { type: 'array', items: { type: 'string', enum: [...EQUIPMENT] } }, primary_muscles: strArr, secondary_muscles: strArr,
    video_url: nullable({ type: 'string', format: 'uri', description: 'https link (YouTube/Vimeo/…). Uploads are app-only.' }),
  }, ['name'])
  // PATCH is partial: the same fields, none required (the prompt's endpoint list and the MCP tools read `required` from here)
  const exercisePatch = obj(exerciseInput.properties as Record<string, Schema>)
  ;(exercisePatch as { description?: string }).description = 'Partial update: send only what changes.'

  const workoutRowInput = obj({
    id: { ...uuid, description: 'Existing row id to keep (PUT …/rows); omit for new rows.' },
    exercise_id: uuid,
    superset_group: nullable({ type: 'string', pattern: '^[A-Z0-9]{1,8}$', description: 'The superset: exactly the same letter on every row in it, one after another ("A" and "A", never "A1" and "A2"). null = on its own.' }),
    prescription,
  }, ['exercise_id', 'prescription'])
  const workoutRow = obj({
    id: uuid, position: { type: 'integer' }, exercise_id: uuid, superset_group: nullable(str()), prescription,
    exercise: nullable(obj({ id: uuid, name: str(), load_type: str(), movement_pattern: str(), deleted: { type: 'boolean' } })),
  })
  const textTranslations = (what: string) => ({ type: 'object', additionalProperties: obj({ name: str(), description: str() }, ['name']), description: `The ${what} in other languages (1.11.0): { "<code>": { "name": "…", "description"?: "…" } } — the own field is the original (Swedish). Send every language at once; an empty name removes that language.` })
  const workoutMeta = {
    name: str(WORKOUT_NAME_MAX), description: nullable(str(WORKOUT_DESCRIPTION_MAX)),
    est_duration_min: nullable({ type: 'integer', minimum: EST_DURATION_MIN, maximum: EST_DURATION_MAX }), tags: strArr,
    translations: textTranslations('workout name and description'),
  }
  const workoutBase = { id: uuid, org_id: uuid, slug: str(), ...workoutMeta, cover: nullable(media), cover_url: coverUrl, created_by: nullable(uuid), created_at: ts, updated_at: ts }
  // The guide of a step: a relative load (zone, % of FTP / max heart rate / 1RM / the top set) in the reader's own numbers (server/coach/guide.ts)
  const range = obj({ min: { type: 'number' }, max: { type: 'number' } }, ['min', 'max'])
  const stepGuide = obj({
    zone: nullable({ type: 'integer', minimum: 1, maximum: 5 }),
    level: nullable({ type: 'string', enum: [...ZONE_LEVELS] }),
    kg: nullable({ type: 'number', description: 'Kilos for a percent_rm / percent_top_set load, rounded to 2.5.' }),
    watts: nullable(range), bpm: nullable(range),
    pace_s_per_km: nullable({ ...range, description: 'Seconds per km; min is the fastest end.' }),
    rpe: nullable(range),
    from: { type: 'object', additionalProperties: true, description: 'Which of the person\'s numbers were used: one_rm_kg { value, source: entered|estimated, lighter_start? (true = lowered 10 % for up to two weeks, because the person asked for a lighter start) }, ftp_w, max_hr_bpm, threshold_pace_s_per_km, top_set_kg { value, source: logged|prescribed }.' },
  })
  ;(stepGuide as { description?: string }).description = 'Read-only. The set\'s relative load in the numbers of the person the key belongs to. null when the load is already absolute, or when the person has not got the ability it needs.'
  // 1.3.0 — the coach script: how the training page runs a workout, computed from its rows (server/coach/script.ts)
  const coachStep = obj({
    index: { type: 'integer', description: '0-based place in the script.' },
    position: { type: 'integer', description: 'The row this step belongs to.' },
    set_number: { type: 'integer' }, set_count: { type: 'integer' },
    group: nullable({ type: 'string', description: 'Superset letter; null for a straight row.' }),
    round: nullable({ type: 'integer', description: 'Round inside the superset (1-based); null for a straight row.' }),
    exercise: obj({ id: uuid, name: str() }),
    set: setTarget,
    work_s: nullable({ type: 'integer', description: 'Seconds of timed work — the set\'s time_s. The app runs a countdown. null = the set is not timed (reps / distance).' }),
    rest_after_s: nullable({ type: 'integer', description: 'Seconds of rest the app counts down after this step (0 = go straight on). null = nothing prescribed: the app can only count up.' }),
    guide: nullable(stepGuide),
  })
  const coachWarning = obj({
    code: { type: 'string', enum: [...COACH_WARNINGS] },
    position: { type: 'integer', description: 'The row the warning is about.' },
    exercise: str(),
    message: { type: 'string', description: 'What is missing and how to fix it.' },
  })
  const coachBlock = obj({
    index: { type: 'integer' }, group: nullable(str()), positions: { type: 'array', items: { type: 'integer' } },
    steps: { type: 'array', items: { type: 'integer' }, description: 'The `index` of the block\'s steps, in order.' },
    format: { anyOf: [{ $ref: '#/components/schemas/WorkoutBlock' }, { type: 'null' }], description: 'null = ordinary sets, one step at a time.' },
    rounds: nullable({ type: 'integer', description: 'null = nobody knows beforehand (an amrap).' }),
    phases: { type: 'array', items: obj({ kind: { type: 'string', enum: ['work', 'rest'] }, seconds: nullable({ type: 'integer' }), round: { type: 'integer' }, steps: { type: 'array', items: { type: 'integer' } } }), description: 'What the block\'s clock plays, in order; seconds null = until the person is done (a round for time).' },
    clock_s: nullable({ type: 'integer', description: 'The whole clock in seconds (for_time: the cap); null = no end.' }),
  })
  const coachPlay = obj({
    positions: { type: 'array', items: { type: 'integer' }, description: 'The rows of the block.' },
    text: { type: 'string', description: 'How the app plays them, e.g. "3 rounds: 3 reps Front squat → straight on → 3 reps Back squat → rest 60 s (round 2: 300 s)".' },
  }, ['positions', 'text'])
  const coachScript = obj({
    plays: { type: 'array', items: coachPlay, description: 'One line per block, in order (1.17.0): the workout in words, exactly as the clocks will run it. Read it after every write — is it what was asked for?' },
    blocks: { type: 'array', items: coachBlock, description: 'Every block in order (1.15.0). One with a `format` is played as a whole and gets ONE result (PUT /sessions/{id}/blocks/{group}/result), not a log per set.' },
    steps: { type: 'array', items: coachStep },
    totals: obj({
      steps: { type: 'integer' }, timed_steps: { type: 'integer' },
      work_s: { type: 'integer', description: 'Sum of all timed work.' }, rest_s: { type: 'integer', description: 'Sum of all prescribed rest.' },
      estimated_s: { type: 'integer', description: 'Rough length of the whole workout.' },
    }),
    warnings: { type: 'array', items: coachWarning, description: 'Empty = every clock the app needs is in the structured fields. Fix each warning and write the rows again.' },
  })
  ;(coachScript as { description?: string }).description = 'Read-only. How the app will run this workout for the person training: every set in order, with the countdown for timed work and the rest after it. Computed from the rows on every read and write — check `warnings` after each write.'
  const workout = obj({ ...workoutBase, rows: { type: 'array', items: workoutRow }, blocks: workoutBlocks, coach: coachScript })
  const workoutSummary = obj({ ...workoutBase, exercise_count: { type: 'integer' } })
  const workoutMetaInput = obj(workoutMeta)
  const workoutInput = obj({ ...workoutMeta, rows: { type: 'array', maxItems: ROWS_MAX, items: workoutRowInput }, blocks: workoutBlocksInput }, ['name'])
  const workoutRowsInput = obj({ rows: { type: 'array', maxItems: ROWS_MAX, items: workoutRowInput }, blocks: workoutBlocksInput }, ['rows'])

  const dayInput = obj({
    id: { ...uuid, description: 'Existing day id to keep (PUT …/days); omit for new days.' },
    workout_id: nullable({ ...uuid, description: 'null = rest day (it is called "Vila" when no label is sent, 1.17.0).' }),
    week_number: { type: 'integer', minimum: 1, maximum: LENGTH_WEEKS_MAX, description: 'weekly mode only.' },
    weekday: { type: 'integer', minimum: 1, maximum: 7, description: 'weekly mode only (1 = Monday … 7 = Sunday).' },
    label: nullable(str(80)), notes: nullable(str(1000)), is_optional: { type: 'boolean', default: false },
    translations: textTranslations('label (as `name`)'),
  })
  const day = obj({
    id: uuid, workout_id: nullable(uuid), sequence_index: nullable({ type: 'integer' }), week_number: nullable({ type: 'integer' }),
    weekday: nullable({ type: 'integer' }), slot: { type: 'integer' }, label: nullable(str()), notes: nullable(str()), is_optional: { type: 'boolean' },
    translations: textTranslations('label (as `name`)'),
    workout: nullable(obj({ id: uuid, name: str(), translations: textTranslations('workout name'), est_duration_min: nullable({ type: 'integer' }), exercise_count: { type: 'integer' }, deleted: { type: 'boolean' }, cover_url: coverUrl })),
  })
  const programMeta = {
    name: str(PROGRAM_NAME_MAX), description: nullable(str(PROGRAM_DESCRIPTION_MAX)),
    schedule_mode: { type: 'string', enum: [...SCHEDULE_MODES], description: 'sequence = ordered days at the athlete\'s pace; weekly = week N × weekday. Never mixed; locked once days/assignments exist.' },
    length_weeks: nullable({ type: 'integer', minimum: LENGTH_WEEKS_MIN, maximum: LENGTH_WEEKS_MAX, description: 'weekly only: how many weeks the program has. Left out = 4, so send it for a longer one. Never with sequence.' }), is_template: { type: 'boolean' },
    category: nullable(str(60)),
    translations: textTranslations('program name and description'),
  }
  const visibility = { type: 'string', enum: ['private', 'public'], description: 'public = listed under GET /explore/programs for every account to follow. Set with PATCH /programs/{id} (needs at least one day).' }
  const programBase = {
    id: uuid, org_id: uuid, slug: str(), ...programMeta, visibility,
    source_program_id: nullable({ ...uuid, description: 'The public program this one is your copy of (set when you followed it); null when built in your space.' }),
    cover: nullable(media), cover_url: coverUrl, created_by: nullable(uuid), created_at: ts, updated_at: ts }
  const program = obj({ ...programBase, days: { type: 'array', items: day } })
  const programSummary = obj({ ...programBase, day_count: { type: 'integer' } })
  const programMetaInput = obj({ ...programMeta, visibility })
  const programInput = obj({ ...programMeta, days: { type: 'array', maxItems: DAYS_MAX, items: dayInput } }, ['name', 'schedule_mode'])
  const programDaysInput = obj({ days: { type: 'array', maxItems: DAYS_MAX, items: dayInput } }, ['days'])

  const schedule = obj({}, undefined)
  ;(schedule as { description?: string }).description = 'Server-computed "today / next" for the assignment (the app\'s own schedule DTO). Deprecated shape derived from the plan since 1.1.0.'
  ;(schedule as { additionalProperties?: boolean }).additionalProperties = true
  const pausedAssignments: Schema = { type: 'array', items: obj({ id: uuid, program_id: uuid, program_name: str() }), description: 'In the answer when a program is begun or resumed (1.17.0): what was paused, because a person follows one program at a time. [] = nothing. Tell the person; POST /assignments/{id}/resume goes back to it.' }
  const assignment = obj({
    id: uuid, org_id: uuid, program_id: uuid, athlete_user_id: uuid, assigned_by: nullable(uuid),
    status: { type: 'string', enum: [...ASSIGNMENT_STATUSES] }, start_date: { type: 'string', format: 'date' },
    paused_at: nullable({ ...ts, description: 'When the pause began; null unless status is paused (1.17.0).' }),
    cursor_sequence_index: { type: 'integer', deprecated: true, description: 'DERIVED since 1.1.0 (the plan queue replaced the cursor): sequence = number of done required plan items; weekly = 0 — derived from the plan; read plan instead.' },
    plan_version: { type: 'integer', description: 'Optimistic-concurrency token of the athlete plan queue (1.1.0).' },
    plan: nullable({ type: 'object', additionalProperties: true, description: 'The athlete plan queue, server-computed (next/upcoming/optional/finished) — additive since 1.1.0.' }),
    notes: nullable(str()), ended_at: nullable(ts), created_at: ts, updated_at: ts,
    program: nullable({ type: 'object', additionalProperties: true }), athlete: obj({ user_id: uuid, display_name: str() }),
    schedule: nullable(schedule), days: { type: 'array', items: day, description: 'Single read only.' },
    paused_assignments: pausedAssignments,
    open_session_id: nullable({ ...uuid, description: 'In the answer of cancel and complete (1.17.0): a session of this program still in progress — ask the person whether to finish or discard it. null = none.' }),
  })
  const assignmentInput = obj({
    program_id: uuid, athlete_user_id: { ...uuid, description: 'Must be a member of the organization.' },
    start_date: { type: 'string', format: 'date', description: 'Left out: today — or the coming Monday when a weekly program has a session in week 1 on a weekday that has already passed (1.17.0).' }, notes: nullable(str(NOTES_MAX)),
  }, ['program_id', 'athlete_user_id'])
  const assignmentPatch = obj({ start_date: { type: 'string', format: 'date', description: 'Moves the planned sessions of a weekly program along (1.17.0).' }, notes: nullable(str(NOTES_MAX)) })

  const S = SESSION_LIMITS
  const actualSet = obj({
    reps: nullable({ type: 'integer', minimum: 0, maximum: S.repsMax }), weight_kg: nullable({ type: 'number', minimum: 0, maximum: S.kgMax }),
    time_s: nullable({ type: 'integer', minimum: 0, maximum: S.timeSMax }), distance_m: nullable({ type: 'integer', minimum: 0, maximum: S.distanceMMax }),
    calories: nullable({ type: 'integer', minimum: 0, maximum: S.caloriesMax }),
    rpe: nullable({ type: 'number', minimum: S.rpeMin, maximum: S.rpeMax, multipleOf: 0.5 }), rir: nullable({ type: 'integer', minimum: 0, maximum: S.rirMax }),
  })
  const setLog = obj({
    id: uuid, exercise_id: uuid, workout_exercise_id: nullable(uuid), position: { type: 'integer' }, set_number: { type: 'integer' },
    outcome: { type: 'string', enum: [...OUTCOMES] }, reps: nullable({ type: 'integer' }), weight_kg: nullable({ type: 'number' }),
    time_s: nullable({ type: 'integer' }), distance_m: nullable({ type: 'integer' }), calories: nullable({ type: 'integer' }), rpe: nullable({ type: 'number' }), rir: nullable({ type: 'integer' }),
    adjustment_note: nullable(str()), prescribed: nullable(setTarget), logged_at: ts,
  })
  const sessionBase = {
    id: uuid, org_id: uuid, athlete_user_id: uuid, assignment_id: nullable(uuid), program_day_id: nullable(uuid), workout_id: nullable(uuid),
    status: { type: 'string', enum: [...SESSION_STATUSES] }, started_at: ts, completed_at: nullable(ts), athlete_notes: nullable(str()),
    rpe_session: nullable({ type: 'number' }), corrects_session_id: nullable(uuid),
    is_test: { type: 'boolean', description: 'A test run (1.12.0): kept in the history, never counted in statistics, the estimated max, the questions after a session or the feed.' },
    workout: { type: 'object', additionalProperties: true, description: 'Snapshot of the workout at start.' },
    day: nullable({ type: 'object', additionalProperties: true }), program: nullable({ type: 'object', additionalProperties: true }),
    summary: obj({ rows_total: { type: 'integer' }, rows_logged: { type: 'integer' }, done: { type: 'integer' }, adjusted: { type: 'integer' }, skipped: { type: 'integer' } }),
    athlete: obj({ user_id: uuid, display_name: str() }), created_at: ts, updated_at: ts,
  }
  const sessionSummary = obj(sessionBase)
  const previousSetList: Schema = { type: 'array', items: obj({ reps: nullable({ type: 'integer' }), weight_kg: nullable({ type: 'number' }), time_s: nullable({ type: 'integer' }), distance_m: nullable({ type: 'integer' }), calories: nullable({ type: 'integer' }) }) }
  const previousSets = obj({
    session_id: uuid, date: { ...ts, description: 'When that session was completed.' },
    sets: previousSetList,
    by_row: { type: 'object', additionalProperties: previousSetList, description: 'Only when the exercise is in several rows (a warm-up row and the main one) (1.17.0): the same sets per row, by today\'s row position.' },
  })
  const rowProgress = obj({ position: { type: 'integer' }, sets_planned: { type: 'integer' }, sets_logged: { type: 'integer' }, outcome: nullable({ type: 'string', enum: [...OUTCOMES] }) })
  // 1.7.0 — the post beside a session and its media
  const sessionPost = obj({ description: nullable(str(POST_LIMITS.descriptionMax)), created_at: ts, updated_at: ts })
  ;(sessionPost as { description?: string }).description = 'The post of a completed session: the text the people who follow you see in their feed.'
  const sessionPostInput = obj({ description: nullable(str(POST_LIMITS.descriptionMax)) }, ['description'])
  const postMedia = obj({
    id: uuid, post_id: { ...uuid, description: 'The post it belongs to (a session\'s post has the session\'s id).' }, exercise_id: nullable({ ...uuid, description: 'Set = attached to that exercise of the session (session posts only).' }),
    kind: { type: 'string', enum: ['image', 'video'] }, mime: str(), size_bytes: { type: 'integer' }, position: { type: 'integer' },
    url: nullable({ type: 'string', format: 'uri', description: 'Signed URL, valid 1 hour, minted at read time.' }),
    poster_url: nullable({ type: 'string', format: 'uri', description: 'Video only: the poster frame (signed, 1 hour).' }),
    width: nullable({ type: 'integer', description: 'The pixel width (an image, or a video\'s poster) read from the file header at upload; null when not known.' }),
    height: nullable({ type: 'integer', description: 'The pixel height, as width.' }),
    created_at: ts,
  })
  const session = obj({ ...sessionBase, row_order: { type: 'array', items: { type: 'integer' }, description: 'The row positions in the order they are performed (1.12.0): the plan\'s order, or the one the person chose during the session (PUT /sessions/{id}/order).' }, block_results: { type: 'object', additionalProperties: { $ref: '#/components/schemas/BlockResult' }, description: 'The score of each block with a format, by its letter (1.15.0).' }, snapshot: { type: 'object', additionalProperties: true, description: 'The immutable prescription snapshot (workout, rows, day, program) and `abilities` — the person\'s abilities frozen when the session started, which the guides of `coach` are computed from.' }, logs: { type: 'array', items: setLog },
    previous: { type: 'object', additionalProperties: previousSets, description: 'A session in progress: per exercise id of the snapshot, the sets the person logged the last time they did that exercise. `{}` for a session that is not in progress; no key for an exercise never logged before.' },
    progress: { type: 'array', items: rowProgress, description: 'Per snapshot row: sets planned / logged and what the row amounts to so far.' },
    coach: coachScript, workout_cover_url: coverUrl,
    post: { anyOf: [sessionPost, { type: 'null' }], description: 'The post (1.7.0): null until the session is completed.' },
    media: { type: 'array', items: postMedia, description: 'The images and videos of the session (1.7.0), in order.' } })
  const sessionCompact = obj({
    id: uuid, status: sessionBase.status, started_at: ts, completed_at: nullable(ts), rpe_session: nullable({ type: 'number' }), athlete_notes: nullable(str()),
    set: { anyOf: [{ $ref: '#/components/schemas/SetLog' }, { type: 'null' }], description: 'The set this call wrote, as stored. null when the call removed a log or wrote no set (complete, abandon).' },
    rest_after_s: nullable({ type: 'integer', description: 'The rest the coach script prescribes after that set (0 = go straight on). In a superset, sets of the round right after it that are already answered (skipped, or done before) are passed, with their rest (1.17.0). null = nothing prescribed, or no set was written.' }),
    summary: sessionBase.summary,
    progress: { type: 'array', items: rowProgress, description: 'Per snapshot row: sets planned / logged and what the row amounts to so far.' },
    sets_left: { type: 'integer', description: 'Planned sets not logged yet (0 for a session that is not in progress).' },
    next: { anyOf: [{ $ref: '#/components/schemas/CoachStep' }, { type: 'null' }], description: 'The next set to do: the first step of the coach script after the set just written that is not logged yet (else the first one not logged at all), with its `guide`. null when every planned set is logged, or the session is not in progress.' },
  })
  ;(sessionCompact as { description?: string }).description = 'The short answer of a live-session write with `?view=compact` (1.4.0). The whole record is GET /sessions/{id}.'
  const sessionImportRow = obj({
    position: { type: 'integer', minimum: 0, description: 'Row position in the workout snapshot (0-based).' },
    outcome: { type: 'string', enum: [...OUTCOMES] },
    sets: { type: 'array', minItems: 1, maxItems: S.setsMax, items: actualSet, description: 'adjusted only: the sets actually performed.' },
    adjustment_note: nullable(str(S.adjustmentNoteMax)),
  }, ['position', 'outcome'])
  const sessionImport = obj({
    workout_id: { ...uuid, description: 'Ad hoc session on a workout (exactly one of workout_id OR assignment_id + (plan_item_id | program_day_id)).' },
    assignment_id: { ...uuid, description: 'Together with plan_item_id (or the legacy program_day_id): an item of the key owner\'s own active assignment plan.' },
    program_day_id: { ...uuid, description: 'Legacy: resolved server-side to the first planned plan item for this day (409 item_not_planned when none). Ignored when plan_item_id is present.' },
    plan_item_id: { ...uuid, description: 'A planned item of the assignment\'s queue (1.1.0).' },
    rows: { type: 'array', items: sessionImportRow, description: 'Verdict per exercise row; rows not listed stay unlogged.' },
    athlete_notes: nullable(str(S.athleteNotesMax)), rpe_session: nullable({ type: 'number', minimum: S.rpeMin, maximum: S.rpeMax, multipleOf: 0.5 }),
    description: nullable({ ...str(POST_LIMITS.descriptionMax), description: 'The post shown to the people who follow you (1.7.0).' }),
  })

  // 1.2.0 — plan queue writes, explore, favourites
  const planItem = { type: 'object', additionalProperties: true, description: 'A plan item: { id, status: planned|done|skipped, source: program|athlete|coach, workout, program_day, scheduled_date, session_id, … }. session_id is null while the session that did it is deleted (1.17.0).' }
  const plan = obj({
    mode: { type: 'string', enum: [...SCHEDULE_MODES] }, phase: str(), plan_version: { type: 'integer' },
    next: nullable(planItem), today: { type: 'array', items: planItem }, upcoming: { type: 'array', items: planItem },
    optional: { type: 'array', items: planItem },
    optional_now: { type: 'array', items: planItem, description: 'The optional (bonus) items to offer now: weekly → those dated in the ISO week (Monday–Sunday) of ?date, plus undated ones; sequence → the same as optional (1.6.0).' },
    finished: { type: 'array', items: planItem },
    done_count: { type: 'integer' }, skipped_count: { type: 'integer' }, total_required: { type: 'integer' }, next_date: nullable({ type: 'string', format: 'date' }),
  })
  const planReorder = obj({ item_ids: { type: 'array', minItems: 1, maxItems: 500, items: uuid, description: 'Every PLANNED item id, in the new order.' }, plan_version: { type: 'integer', minimum: 1, description: 'The plan_version you read; 409 when the plan changed since.' } }, ['item_ids', 'plan_version'])
  const planAdd = obj({ workout_id: { ...uuid, description: 'A workout of your space.' }, after_item_id: nullable({ ...uuid, description: 'Insert after this item; omit to add last. A finished item with the same workout is put back as it was: with its label, note and is_optional (1.17.0).' }) }, ['workout_id'])
  const planSkip = obj({ reason: nullable(str(500)) })
  const planMove = obj({ scheduled_date: { type: 'string', format: 'date' } }, ['scheduled_date'])
  const exploreCreator = obj({
    org_id: { ...uuid, description: "The creator's space id — usable as the creator filter." },
    user_id: nullable({ ...uuid, description: 'The person who made it (1.9.0) — GET /people/{id}.' }),
    name: str(),
    avatar_url: nullable({ type: 'string', description: 'Signed URL (1 h) of their profile picture (1.9.0).' }),
  })
  const ratingSummary = obj({ average: nullable({ type: 'number', minimum: 1, maximum: 5, description: 'One decimal; null before the first review.' }), count: { type: 'integer' } }, ['average', 'count'])
  const exploreSummaryProps = {
    id: uuid, name: str(), description: nullable(str()), translations: textTranslations('program name and description'), category: nullable(str()), schedule_mode: { type: 'string', enum: [...SCHEDULE_MODES] },
    length_weeks: nullable({ type: 'integer' }), day_count: { type: 'integer' }, cover_url: coverUrl, creator: exploreCreator,
    rating: { ...ratingSummary, description: 'Calculated from the reviews (1.9.0).' },
  }
  const exploreCategory = obj({ name: str(), count: { type: 'integer' } }, ['name', 'count'])
  const review = obj({
    id: uuid, rating: { type: 'integer', minimum: 1, maximum: 5 }, body: nullable(str(1000)), created_at: ts, updated_at: ts,
    author: obj({ id: uuid, display_name: str(), avatar_url: nullable({ type: 'string' }) }),
  })
  const programReviews = obj({
    rating: ratingSummary, mine: nullable(review), can_review: { type: 'boolean' },
    reason: nullable({ type: 'string', enum: ['own_program', 'not_followed'], description: 'Why can_review is false.' }),
    items: { type: 'array', items: review, description: 'Newest first.' },
  })
  const reviewInput = obj({ rating: { type: 'integer', minimum: 1, maximum: 5 }, body: nullable({ ...str(1000), description: 'Optional text; empty = none.' }) }, ['rating'])
  const reviewWritten = obj({ review, rating: ratingSummary })
  const reviewRemoved = obj({ removed: { type: 'boolean' }, rating: ratingSummary })
  const exploreProgramSummary = obj(exploreSummaryProps)
  const exploreDay = obj({
    sequence_index: nullable({ type: 'integer' }), week_number: nullable({ type: 'integer' }), weekday: nullable({ type: 'integer' }), slot: { type: 'integer' },
    label: nullable(str()), translations: textTranslations('label (as `name`)'), notes: nullable(str()), is_optional: { type: 'boolean' },
    workout: nullable(obj({
      name: str(), translations: textTranslations('workout name'), est_duration_min: nullable({ type: 'integer' }), cover_url: coverUrl, blocks: workoutBlocks,
      rows: { type: 'array', items: obj({
        position: { type: 'integer' }, superset_group: nullable(str()), prescription,
        exercise: obj({ id: uuid, name: str(), translations: textTranslations('exercise'), description: nullable(str()), video_url: nullable(str()), media: obj({ image_url: nullable(str()), video_url: nullable(str()) }) }),
      }) },
    })),
  })
  const exploreProgram = obj({ ...exploreSummaryProps, days: { type: 'array', items: exploreDay } })
  const ownProgramContent = obj({
    ...exploreSummaryProps, days: { type: 'array', items: exploreDay },
    visibility: { type: 'string', enum: ['private', 'public'] },
    source_program_id: nullable({ ...uuid, description: 'The public program this is your copy of; its rating is the one shown.' }),
    source_creator: nullable({ ...exploreCreator, description: 'Who made the program your copy came from (while it is live).' }),
  })
  const followed = obj({ program_id: { ...uuid, description: 'YOUR copy of the program (in your space) — edit it like any program of yours.' }, assignment_id: { ...uuid, description: 'Your assignment on the copy — its plan is what Idag shows.' }, paused_assignments: pausedAssignments }, ['program_id', 'assignment_id'])
  const favorite = obj({ workout_id: uuid, created_at: ts, workout: workoutSummary })
  const favoriteMark = obj({ workout_id: uuid, favorite: { type: 'boolean' } }, ['workout_id', 'favorite'])
  const programFavorite = obj({ program_id: uuid, created_at: ts, own: { type: 'boolean', description: 'true = a program in your own space (read it with GET /programs/{id}); false = somebody else\'s public one (GET /explore/programs/{id}).' }, program: exploreProgramSummary })
  const programFavoriteMark = obj({ program_id: uuid, favorite: { type: 'boolean' } }, ['program_id', 'favorite'])

  // 1.4.0 — the live session, abilities, onboarding
  const sessionStart = obj({
    workout_id: { ...uuid, description: 'An ad hoc session on a workout of your space.' },
    assignment_id: { ...uuid, description: 'Together with plan_item_id: a planned item of your own active assignment.' },
    plan_item_id: { ...uuid, description: 'The planned item to train — `plan.next.id` of the assignment, or any other planned item.' },
  })
  ;(sessionStart as { description?: string }).description = 'Exactly one of { workout_id } OR { assignment_id, plan_item_id }.'
  const loggedSet = obj({ ...(actualSet.properties as Record<string, Schema>), skipped: { type: 'boolean', description: 'true = the set was not done.' } })
  ;(loggedSet as { description?: string }).description = 'What differed from the plan. `{}` (or no body) = done as prescribed. A value you send replaces the prescribed one; the rest are copied from the plan.'
  const sessionNotes = obj({
    athlete_notes: nullable({ ...str(S.athleteNotesMax), description: 'The secret note — only the person sees it.' }),
    rpe_session: nullable({ type: 'number', minimum: S.rpeMin, maximum: S.rpeMax, multipleOf: 0.5, description: 'How hard the session felt, 1–10.' }),
    is_test: { type: 'boolean', description: 'true marks the session as a test run (1.12.0): it stays in the history but never counts in statistics, abilities or the feed. false counts it again.' },
  })
  const sessionComplete = obj({
    athlete_notes: nullable({ ...str(S.athleteNotesMax), description: 'The secret note — only the person sees it.' }),
    rpe_session: nullable({ type: 'number', minimum: S.rpeMin, maximum: S.rpeMax, multipleOf: 0.5 }),
    description: nullable({ ...str(POST_LIMITS.descriptionMax), description: 'The post shown to the people who follow you (1.7.0). Left out: empty (a correction keeps the original\'s).' }),
  })
  const skipRestInput = obj({ block: { type: 'boolean', description: 'true = every row of the superset / circuit the row is in.' } })
  ;(skipRestInput as { description?: string }).description = 'No body (or {}) = only this row.'
  const sessionOrder = obj({ order: nullable({ type: 'array', items: { type: 'integer', minimum: 0 }, description: 'Every row position of the snapshot exactly once.' }) }, ['order'])
  const sessionSwap = obj({ exercise_id: nullable({ ...uuid, description: 'An exercise of the shared list (search_exercises); null = the planned exercise again.' }) }, ['exercise_id'])
  const currentSession: Schema = { anyOf: [{ $ref: '#/components/schemas/Session' }, { type: 'null' }], description: 'The session in progress; null when nothing is started.' }

  const day0 = { type: 'string', format: 'date' }
  const metricValue = (metric: (typeof PERSON_METRICS)[number]): Schema => obj({
    value: { type: 'number', minimum: METRIC_SPECS[metric].min, maximum: METRIC_SPECS[metric].max, description: `${METRIC_SPECS[metric].unit} — ${METRIC_SPECS[metric].used_for}.` },
    source: { type: 'string', enum: [...ABILITY_SOURCES] }, measured_on: nullable(day0), note: nullable(str(ABILITY_NOTE_MAX)), updated_at: ts,
  })
  const oneRm = { type: 'number', minimum: METRIC_SPECS.one_rm_kg.min, maximum: METRIC_SPECS.one_rm_kg.max }
  const heavySet = obj({
    weight_kg: oneRm, reps: { type: 'integer', minimum: 1, maximum: ONE_RM_REPS_MAX },
    formula: { type: 'string', enum: [...ONE_RM_FORMULAS], default: SYSTEM_FORMULA },
  }, ['weight_kg', 'reps'])
  const abilityExercise = obj({
    exercise: obj({ id: uuid, name: str() }),
    entered: nullable(obj({ one_rm_kg: oneRm, source: { type: 'string', enum: [...ABILITY_SOURCES] }, basis: nullable({ ...heavySet, description: 'from_set only: the set the max was worked out from.' }), measured_on: nullable(day0), note: nullable(str()), updated_at: ts })),
    estimated: nullable(obj({
      one_rm_kg: { type: 'number' }, formula: { type: 'string', enum: [SYSTEM_FORMULA] },
      from: obj({ weight_kg: { type: 'number' }, reps: { type: 'integer' }, session_id: uuid, date: ts }),
      alternatives: obj(Object.fromEntries(ONE_RM_FORMULAS.filter((f) => f !== SYSTEM_FORMULA).map((f) => [f, { type: 'number' }]))),
    })),
    effective_one_rm_kg: { type: 'number', description: 'entered ?? estimated: a number to show. Kilos are worked out from in_use_one_rm_kg.' },
    in_use_one_rm_kg: nullable({ type: 'number', description: 'The max percent_rm loads become kilos with. null = none saved yet: those sets have no kilos until the person approves one.' }),
    suggestion: nullable(obj({ one_rm_kg: { type: 'number' }, reason: { type: 'string', enum: ['logged_more', 'no_max_yet'] } })),
  })
  ;(abilityExercise.properties as Record<string, Schema>).estimated.description = `What the logs say: the best set of the last ${LEARN_WINDOW_DAYS} days through the system formula, with the other formulas for the same set. null without a usable logged set.`
  ;(abilityExercise.properties as Record<string, Schema>).suggestion.description = 'Set when the logs point to a higher max than the entered one (logged_more), or when none is saved yet (no_max_yet). The system never changes or saves a max itself: tell the person, then PUT the value.'
  const zoneRow = obj({
    zone: { type: 'integer', minimum: 1, maximum: 5 }, level: { type: 'string', enum: [...ZONE_LEVELS] },
    bpm: nullable(range), watts: nullable(range), pace_s_per_km: nullable({ ...range, description: 'Seconds per km; min is the fastest end.' }), rpe: range,
    own: { ...obj({ bpm: { type: 'boolean' }, watts: { type: 'boolean' }, pace_s_per_km: { type: 'boolean' } }), description: 'true = the person set this range by hand (PUT /abilities/zones/{zone}); false = worked out from the abilities (1.14.0).' },
  })
  const abilities = obj({
    metrics: { ...obj(Object.fromEntries(PERSON_METRICS.map((m) => [m, nullable(metricValue(m))]))), description: 'Every person-level ability; null when not set.' },
    exercises: { type: 'array', items: abilityExercise, description: 'Every exercise with an entered max or an estimate from the logs, by name.' },
    zones: { type: 'array', items: zoneRow, description: 'The person\'s own zone table (5 rows). bpm / watts / pace are null without the ability they need; rpe is always there.' },
  })
  const abilityHistoryEntry = obj({
    metric: { type: 'string', enum: [...ABILITY_METRICS] }, exercise_id: nullable(uuid), exercise_name: nullable(str()),
    value: nullable({ type: 'number', description: 'The value set; null = removed at recorded_at. Unit per metric as in GET /abilities.' }),
    source: nullable({ type: 'string', enum: [...ABILITY_SOURCES] }), basis: nullable({ ...heavySet, description: 'from_set only: the set the max was worked out from.' }),
    measured_on: nullable(day0), note: nullable(str()), recorded_at: { ...ts, description: 'When the change was made.' },
  })
  // ── the ability catalog, tests and the questions after a session (1.12.0) ──
  const catalogText = obj({ name: str(), instructions: str() })
  const currentValue = obj({
    value: nullable({ type: 'number', description: 'The value of an ability without sides.' }),
    left: nullable({ type: 'number' }), right: nullable({ type: 'number' }),
    measured_on: nullable(day0), retest_due_on: nullable({ ...day0, description: 'When to test again (measured_on + retest_weeks).' }),
  })
  const catalogEntry = obj({
    key: str(), category: { type: 'string', enum: ['strength', 'endurance', 'explosiveness', 'mobility', 'balance', 'coordination', 'body'] },
    kind: { type: 'string', enum: ['intensity', 'guide', 'body'], description: 'intensity: sets the intensity of a workout (zones, %1RM). guide: a test that tells what to train. body: body weight.' },
    storage: { type: 'string', enum: ['ability', 'test'], description: 'ability: one current value (GET /abilities). test: every result kept (GET /abilities/tests).' },
    unit: str(), better: { type: 'string', enum: ['higher', 'lower'] }, sided: { type: 'boolean', description: 'Tested on each side (left / right); a requirement compares with the weaker side.' },
    per_exercise: { type: 'boolean', description: 'one_rm_kg: one value per exercise — read them from GET /abilities.' },
    is_standard: { type: 'boolean', description: 'One of the standard tests everybody is offered (about 30 minutes in all).' },
    min: { type: 'number' }, max: { type: 'number' }, decimals: { type: 'integer' }, retest_weeks: nullable({ type: 'integer' }), video_url: nullable(str()),
    texts: { type: 'object', additionalProperties: catalogText, description: '{ "<language>": { name, instructions } }. Swedish (sv) is the original; pick the reader\'s language, else en, else sv.' },
    own: { type: 'boolean', description: 'A test this account added.' },
    current: nullable({ ...currentValue, description: 'null when never measured — never read it as zero.' }),
  })
  const abilityCatalog = obj({ abilities: { type: 'array', items: catalogEntry } })
  const testResult = obj({ id: uuid, ability_key: str(), side: nullable({ type: 'string', enum: ['left', 'right'] }), value: { type: 'number' }, tested_on: day0, note: nullable(str()), created_at: ts })
  const testInput = obj({
    ability: { type: 'string', description: 'The key of a catalog entry (GET /abilities/catalog), e.g. vertical_jump_cm.' },
    value: { type: 'number', description: 'The result, in the entry\'s unit and range — for a test without sides.' },
    left: { type: 'number', description: 'A sided test: the left side.' }, right: { type: 'number', description: 'A sided test: the right side.' },
    exercise_id: { ...uuid, description: 'one_rm_kg only: the exercise.' },
    tested_on: nullable({ ...day0, description: 'The day of the test; default today.' }), note: nullable(str(280)),
  }, ['ability'])
  const testRecorded = obj({ results: { type: 'array', items: testResult, description: 'Empty for an ability stored as one value (max HR, FTP, a lift\'s max): that value was set instead.' }, entry: nullable(catalogEntry) })
  const ownTestInput = obj({
    name: str(120), instructions: str(2000), category: { type: 'string', enum: ['strength', 'endurance', 'explosiveness', 'mobility', 'balance', 'coordination'] },
    unit: str(20), better: { type: 'string', enum: ['higher', 'lower'] }, sided: { type: 'boolean' }, min: { type: 'number' }, max: { type: 'number' }, decimals: { type: 'integer', enum: [0, 1, 2] },
  }, ['name', 'category', 'unit', 'better', 'min', 'max'])
  const answerEnum = ['update', 'keep', 'correct', 'heavy_day', 'lower', 'pain', 'lighter_start', 'skip']
  const abilityQuestion = obj({
    session_id: uuid, exercise: obj({ id: uuid, name: str() }),
    kind: { type: 'string', enum: ['over', 'under', 'first_max'], description: 'over: the session points to a higher max. first_max: no max saved yet. under: clearly lighter than the plan.' },
    logged: obj({ weight_kg: { type: 'number' }, reps: { type: 'integer' }, set_number: { type: 'integer' }, position: { type: 'integer' } }),
    planned: nullable(obj({ weight_kg: { type: 'number' }, reps: nullable({ type: 'integer' }) })),
    estimate_kg: nullable({ type: 'number' }), current_kg: nullable({ type: 'number', description: 'The approved max in use now.' }),
    suggested_kg: nullable({ type: 'number', description: 'What update / lower saves unless another value is sent.' }),
    streak: { type: 'integer', description: 'under: sessions in a row under the plan.' },
    options: { type: 'array', items: { type: 'string', enum: answerEnum }, description: 'The answers that may be given, the default first.' },
    message: { type: 'string', description: 'The question in one English sentence, to put to the person in their own words.' },
  })
  const abilityQuestions = obj({ questions: { type: 'array', items: abilityQuestion } })
  const answerInput = obj({ answer: { type: 'string', enum: answerEnum }, value: { type: 'number', description: 'update / lower: the max in kg (default suggested_kg).' } }, ['answer'])
  const answerResult = obj({ answer: { type: 'string', enum: answerEnum }, one_rm_kg: nullable({ type: 'number', description: 'The max saved (update / lower).' }), advice: nullable({ type: 'string', enum: ['see_care'], description: 'pain: tell the person to rest the movement and see a physiotherapist or doctor if it stays. The ability is never changed.' }) })
  // ── requirement profiles (1.12.0) ──
  const trMap: Schema = { type: 'object', additionalProperties: obj({ name: str(), description: str() }), description: '{ "<language>": { name, description? } } — sv is the name itself.' }
  const levelEnum: Schema = { type: 'string', enum: ['starter', 'recreational', 'competitive', 'elite'] }
  const profileSummary = obj({
    id: uuid, kind: { type: 'string', enum: ['system', 'user'], description: 'system = made by the app (read-only, copy it to change it); user = your own.' }, own: { type: 'boolean' },
    name: str(), description: nullable(str()), translations: trMap,
    status: { type: 'string', enum: ['draft', 'approved'], description: 'draft = the targets are not reviewed yet — say so to the person.' },
    copied_from: nullable(uuid), levels: { type: 'array', items: levelEnum },
    level_names: { type: 'object', additionalProperties: str(), description: 'The profile\'s own names of its levels, { "<level>": "<name>" } — a climbing grade band ("V0–V2"). A missing level uses the app\'s word (Start / Motion / Tävling / Elit). Writable on your own profile (≤ 24 characters each).' },
    items: { type: 'integer' }, updated_at: ts,
  })
  const profileItemProps = {
    ability_key: { type: 'string', description: 'A catalog key (GET /abilities/catalog).' },
    per_body_weight: { type: 'boolean', description: 'one_rm_kg only: target_value is × body weight (1.5 = one and a half times).' },
    level: levelEnum, target_value: nullable({ type: 'number', description: 'In the ability\'s unit (or × body weight).' }),
    weight: { type: 'integer', minimum: 1, maximum: 5, description: 'How much it matters for the sport.' },
    source: { type: 'string', enum: ['research', 'coach', 'ai'] }, source_note: nullable(str(500)),
    sex: { type: 'string', enum: ['any', 'female', 'male'] }, age_min: nullable({ type: 'integer' }), age_max: nullable({ type: 'integer' }),
    status: { type: 'string', enum: ['draft', 'approved'] },
  }
  const profileItem = obj({ id: uuid, exercise: nullable(obj({ id: uuid, name: str(), translations: trMap })), ...profileItemProps })
  const profileFull = obj({ ...(profileSummary.properties as Record<string, Schema>), items_list: { type: 'array', items: profileItem } })
  const profileItemInput = obj({ ...profileItemProps, exercise_id: { ...uuid, description: 'one_rm_kg only: the lift.' } }, ['ability_key', 'level', 'target_value'])
  const levelNames: Schema = { type: 'object', additionalProperties: str(24), description: '{ "<level>": "<name>" } — your own names of the levels, e.g. climbing grades { "starter": "V0–V2" }.' }
  const profileInput = obj({ name: str(120), description: nullable(str(2000)), translations: trMap, level_names: levelNames, items: { type: 'array', maxItems: 60, items: profileItemInput } }, ['name'])
  const profilePatch = obj({ name: str(120), description: nullable(str(2000)), translations: trMap, level_names: levelNames, status: { type: 'string', enum: ['draft', 'approved'] } })
  const profileItemsInput = obj({ items: { type: 'array', maxItems: 60, items: profileItemInput } }, ['items'])
  const gapItem = obj({
    ...(profileItem.properties as Record<string, Schema>), unit: str(), better: { type: 'string', enum: ['higher', 'lower'] }, sided: { type: 'boolean' },
    value: nullable({ type: 'number', description: 'The approved value compared (the weaker side; × body weight when asked). null = not tested — never zero.' }),
    measured_on: nullable(day0),
    status_vs_target: { type: 'string', enum: ['met', 'gap', 'not_tested', 'no_target'] },
    shortfall: nullable({ type: 'number', description: '0 = met; 0.25 = 25 % short of the target.' }), weighted: nullable({ type: 'number' }),
  })
  const profileGapSchema = obj({
    profile: profileSummary, level: levelEnum, items: { type: 'array', items: gapItem },
    focus: { type: 'array', items: uuid, description: 'The three biggest weighted gaps (item ids), biggest first — what to train first.' },
    met_share: nullable({ type: 'number', description: 'Weighted share of the tested items that meet the target (0–1).' }),
    tested: { type: 'integer' }, not_tested: { type: 'integer', description: 'Offer the test (record_test) — never count these as zero.' },
    note: { type: 'string', enum: ['physical_prerequisites_not_skill'], description: 'Always tell the person: the profile measures physical prerequisites, not skill.' },
  })
  const ownRange = (unit: string, lo: number, hi: number): Schema => nullable({ ...obj({ min: { type: 'number', minimum: lo, maximum: hi }, max: { type: 'number', minimum: lo, maximum: hi } }, ['min', 'max']), description: `${unit}, ${lo}–${hi}, min ≤ max. null = back to the worked-out range.` })
  const ownZoneInput = obj({
    bpm: ownRange('Beats per minute', ZONE_MEASURE_BOUNDS.bpm.min, ZONE_MEASURE_BOUNDS.bpm.max),
    watts: ownRange('Watts', ZONE_MEASURE_BOUNDS.watts.min, ZONE_MEASURE_BOUNDS.watts.max),
    pace_s_per_km: ownRange('Seconds per km (min = the fast end)', ZONE_MEASURE_BOUNDS.pace_s_per_km.min, ZONE_MEASURE_BOUNDS.pace_s_per_km.max),
  })
  const abilityMetricInput = obj({
    value: { type: 'number', description: `In the metric's own unit and range: ${PERSON_METRICS.map((m) => `${m} ${METRIC_SPECS[m].min}–${METRIC_SPECS[m].max} ${METRIC_SPECS[m].unit}`).join('; ')}.` },
    measured_on: nullable({ ...day0, description: 'When it was measured.' }), note: nullable(str(ABILITY_NOTE_MAX)),
  }, ['value'])
  const abilityExerciseMaxInput = obj({
    one_rm_kg: { ...oneRm, description: 'The max itself.' },
    from_set: { ...heavySet, description: `A heavy set of 1–${ONE_RM_REPS_MAX} reps — the server works the max out (${SYSTEM_FORMULA} unless formula says otherwise) and keeps the set as basis.` },
    measured_on: nullable(day0), note: nullable(str(ABILITY_NOTE_MAX)),
  })
  ;(abilityExerciseMaxInput as { description?: string }).description = 'Exactly ONE of one_rm_kg | from_set.'
  const onboardingQuestion = obj({
    id: str(), ask: obj({ sv: str(), en: str() }), why: str(), applies_if: nullable(str()), answered: { type: 'boolean' },
    current: { description: 'What the system already has for this question; null when nothing.' },
    save: nullable(obj({ method: { type: 'string', enum: ['PUT'] }, path: { type: 'string', description: 'Relative to the API base.' }, body_example: { type: 'object', additionalProperties: true } })),
    tips: strArr,
  })
  const onboarding = obj({
    complete: { type: 'boolean', description: 'At least one ability is entered.' }, intro: { type: 'string', description: 'How to run the conversation.' },
    questions: { type: 'array', items: onboardingQuestion }, then: { ...strArr, description: 'What to do after the questions.' },
  })

  const member = obj({ user_id: uuid, role: { type: 'string', enum: [...MEMBER_ROLES] }, display_name: str(), email: nullable(str()), created_at: ts })
  const me = obj({
    organization: obj({ id: uuid, name: str(), slug: str() }), user_id: uuid, role: { type: 'string', enum: [...MEMBER_ROLES] },
    auth: { type: 'string', enum: ['api', 'jwt', 'service'] },
    key: nullable(obj({ id: uuid, label: str(), token_prefix: str(), scopes: { type: 'array', items: { type: 'string', enum: [...SCOPE_ORDER] } } })),
  })
  const deleted = obj({ id: uuid, deleted: { type: 'boolean', enum: [true] } }, ['id', 'deleted'])
  const pagination = obj({ limit: { type: 'integer' }, offset: { type: 'integer' }, has_more: { type: 'boolean' } }, ['limit', 'offset', 'has_more'])
  const errorEnvelope = obj({
    error: { type: 'string', enum: Object.keys(ERROR_CODE_STATUS), description: 'Same value as `code`.' },
    code: { type: 'string', enum: Object.keys(ERROR_CODE_STATUS) },
    message: str(), details: { type: 'object', additionalProperties: true, description: '`reason` carries the engine\'s specific code when applicable.' },
    hint: { type: 'string', description: 'What to do instead (1.12.0): which endpoint to call or which value to send — specific to details.reason when there is one.' },
    request_id: uuid,
  }, ['error', 'code', 'message', 'request_id'])

  // 1.7.0 — people, follows, notifications, your profile
  const followStatus = (description: string): Schema => ({ type: 'string', enum: ['none', 'pending', 'accepted'], description })
  const person = obj({
    id: uuid, display_name: str(),
    avatar_url: nullable({ type: 'string', format: 'uri', description: 'The profile picture (signed, 1 hour); null without one.' }),
    bio: nullable(str(PROFILE_LIMITS.bioMax)),
  })
  const kg = { type: 'number' }
  const liftFrom = obj({ weight_kg: kg, reps: { type: 'integer' }, date: ts })
  const profileContent = obj({
    stats: { ...nullable(obj({
      followers: { type: 'integer' }, following: { type: 'integer' }, sessions_completed: { type: 'integer' }, sessions_last_30_days: { type: 'integer' },
      total_time_s: { type: 'integer', description: 'Σ training time of every completed session, seconds (pauses cut out, as duration_s of a post).' },
      total_kg: { type: 'integer', description: 'Σ reps × kg of every set done.' },
    })), description: 'null when they do not share statistics with you (1.12.0).' } as Schema,
    best_lifts: { type: 'array', description: 'Best estimated 1RM per exercise from the logged sets of the last 90 days (Epley), heaviest first.', items: obj({ exercise: obj({ id: uuid, name: str() }), one_rm_kg: kg, from: liftFrom }) },
    abilities: {
      anyOf: [obj({
        metrics: { type: 'object', additionalProperties: { anyOf: [obj({ value: { type: 'number' }, measured_on: nullable({ type: 'string', format: 'date' }) }), { type: 'null' }] }, description: 'max_hr_bpm, ftp_w, threshold_pace_s_per_km, vo2max, body_weight_kg — null when not set.' },
        exercises: { type: 'array', items: obj({
          exercise: obj({ id: uuid, name: str() }), effective_one_rm_kg: kg,
          entered: nullable(obj({ one_rm_kg: kg, source: { type: 'string', enum: ['entered', 'from_set'] }, basis: nullable(obj({ weight_kg: kg, reps: { type: 'integer' }, formula: str() })), measured_on: nullable({ type: 'string', format: 'date' }) })),
          estimated: nullable(obj({ one_rm_kg: kg, from: liftFrom })),
        }) },
      }), { type: 'null' }],
      description: 'Their abilities (current values, never notes); null without a space or when they do not share abilities with you. body_weight_kg is null unless they share it.',
    },
    sessions_shared: { type: 'boolean', description: 'true when you may read their sessions in detail: GET /people/{id}/sessions (1.12.0).' },
  })
  const personResult = obj({ ...(person.properties as Record<string, Schema>), following: followStatus('Whether you follow them: none, pending (you asked) or accepted.') })
  const personProfile = obj({
    person, is_self: { type: 'boolean' },
    following: followStatus('You → them.'),
    follows_you: followStatus('Them → you: pending = a request waiting for your answer.'),
    can_see: { type: 'boolean', description: 'true when they accepted you as a follower (or it is you) — you may see their posts.' },
    content: { anyOf: [profileContent, { type: 'null' }], description: 'What they share with you (1.12.0): with followers when can_see, otherwise only what they made public; null when nothing is shared with you. Their posts: GET /people/{id}/posts.' },
  })
  const lvl: Schema = { type: 'string', enum: ['private', 'followers', 'public'] }
  const sharingSchema: Schema = { ...obj({ body_weight: lvl, abilities: lvl, stats: lvl, sessions: lvl }), description: 'What you share, item by item (1.12.0): private = only you, followers = the people you accepted, public = anybody signed in. The person\'s AI reads it the same way. Defaults: body_weight private, abilities followers, stats followers, sessions private.' }
  const ownProfile = obj({
    id: uuid, display_name: str(PROFILE_LIMITS.displayNameMax), email: nullable(str()), locale: { type: 'string', pattern: '^[a-z]{2,3}$', description: 'UI language code — e.g. sv, en or fi; a code the app has no texts for shows English, then Swedish.' }, is_active: { type: 'boolean' },
    bio: nullable(str(PROFILE_LIMITS.bioMax)),
    avatar_url: nullable({ type: 'string', format: 'uri', description: 'Signed, 1 hour.' }),
    sharing: sharingSchema,
    created_at: ts, updated_at: ts,
  })
  const ownProfilePatch = obj({ display_name: str(PROFILE_LIMITS.displayNameMax), locale: { type: 'string', pattern: '^[a-z]{2,3}$', description: 'UI language code — e.g. sv, en or fi; a code the app has no texts for shows English, then Swedish.' }, bio: nullable(str(PROFILE_LIMITS.bioMax)), sharing: { ...sharingSchema, description: 'Change what you share: give only the items to change.' } })
  const follow = obj({ person, status: { type: 'string', enum: ['pending', 'accepted'] }, created_at: ts, accepted_at: nullable(ts) })
  const followState = obj({ user_id: uuid, following: followStatus('You → them, after the call.') })
  const followerState = obj({ user_id: uuid, follows_you: followStatus('Them → you, after the call.') })
  const notification = obj({
    id: uuid, kind: { type: 'string', enum: [...NOTIFICATION_KINDS] }, actor: person,
    post_id: nullable({ ...uuid, description: 'like / comment: the post — read it with GET /posts/{id}.' }), comment_id: nullable(uuid),
    comment_body: nullable({ ...str(COMMENT_LIMITS.bodyMax), description: 'comment: what was written.' }),
    post: nullable({ ...obj({ kind: { type: 'string', enum: ['session', 'free'] }, workout_name: nullable(str()), completed_at: nullable(ts), excerpt: nullable(str()), images: { type: 'integer', minimum: 0 }, videos: { type: 'integer', minimum: 0 } }), description: 'like / comment: which of your posts — a session post by the workout as logged and when it was finished, a free post by the start of its text (excerpt), or by its images / videos counts when it has no text; null when the post is gone.' }),
    created_at: ts, read_at: nullable(ts),
  })
  // the feed (1.7.0 social, part 4)
  const post = obj({
    id: { ...uuid, description: 'The post id — for a session post the id of its completed session.' },
    kind: { type: 'string', enum: ['session', 'free'], description: 'session = beside a completed session; free = text and/or images/videos without a workout (not training).' },
    session_id: nullable({ ...uuid, description: 'The session of a session post; null for a free post.' }),
    author: person, is_own: { type: 'boolean', description: 'You wrote it (a session post: PUT /sessions/{id}/post; a free post: PATCH / DELETE /posts/{id}).' },
    workout: nullable(obj({ name: str() })), program: nullable(obj({ name: str() })),
    description: nullable(str(POST_LIMITS.descriptionMax)),
    completed_at: nullable({ ...ts, description: 'Session posts: when the session was finished; null for a free post.' }),
    published_at: nullable({ ...ts, description: 'When it was shared (the feed\'s order); null for your free post\'s draft.' }),
    created_at: ts, updated_at: ts,
    stats: nullable(obj({ duration_s: nullable({ type: 'integer', description: 'Training time in seconds: start to finish with every pause (over 30 min without a logged set) cut out. A corrected session has the original\'s.' }), sets: { type: 'integer', description: 'Sets done (not skipped).' }, kg_lifted: { type: 'integer', description: 'Σ reps × kg.' } })),
    media: { type: 'array', items: postMedia },
    exercise_names: { type: 'object', additionalProperties: { type: 'string' }, description: 'exercise id → name, for media on an exercise.' },
    likes: obj({ count: { type: 'integer' }, liked_by_me: { type: 'boolean' } }),
    comments: obj({ count: { type: 'integer' } }),
  })
  ;(post as { description?: string }).description = 'A post as the people who follow its author see it: a completed session (with its stats) or a free post (no stats) — never the secret athlete_notes.'
  const freePostInput = obj({
    description: nullable({ ...str(POST_LIMITS.descriptionMax), description: 'The text (required unless draft).' }),
    draft: { type: 'boolean', description: 'true = create it unshared, add images/videos, then POST /posts/{id}/publish.' },
  })
  const freePostPatch: Schema = {
    ...obj({
      description: nullable({ ...str(POST_LIMITS.descriptionMax), description: 'The new text (left out: unchanged).' }),
      media: { type: 'array', items: uuid, maxItems: POST_MEDIA_MAX, uniqueItems: true, description: 'The images/videos after the change, in order: ids of this post\'s media and/or of media uploaded onto one of your unshared drafts (left out: unchanged).' },
    }),
    minProperties: 1,
  }
  const freePostPublish = obj({ description: nullable({ ...str(POST_LIMITS.descriptionMax), description: 'The final text (left out: keeps what the draft has).' }) })
  const postPage = obj({ posts: { type: 'array', items: post }, next_cursor: nullable({ type: 'string', description: `Pass as ?cursor= for the next ${FEED_PAGE_SIZE}; null at the end.` }) })
  const likeState = obj({ post_id: uuid, liked: { type: 'boolean' }, likes: { type: 'integer' } })
  const comment = obj({ id: uuid, post_id: uuid, author: person, body: str(COMMENT_LIMITS.bodyMax), created_at: ts, can_delete: { type: 'boolean', description: 'You wrote it, or you wrote the post.' } })
  const commentInput = obj({ body: { type: 'string', minLength: 1, maxLength: COMMENT_LIMITS.bodyMax } }, ['body'])
  const notifications = obj({
    requests: { type: 'array', items: obj({ person, requested_at: ts }), description: 'Pending follow requests to you.' },
    items: { type: 'array', items: notification },
    unread: { type: 'integer' },
  })
  const unreadCountSchema = obj({ unread: { type: 'integer' } })
  const markedRead = obj({ marked: { type: 'integer' }, unread: { type: 'integer' } })

  return {
    Load: load, SetTarget: setTarget, Prescription: prescription,
    Exercise: exercise, ExerciseInput: exerciseInput, ExercisePatch: exercisePatch,
    ExerciseTranslationInput: exerciseTranslation, ExerciseNames: exerciseNames, ExerciseCompact: exerciseCompact,
    CoachStep: coachStep, CoachWarning: coachWarning, CoachPlay: coachPlay, CoachScript: coachScript,
    WorkoutRow: workoutRow, WorkoutRowInput: workoutRowInput, Workout: workout, WorkoutSummary: workoutSummary, WorkoutBlock: workoutBlock, BlockResult: blockResult,
    WorkoutInput: workoutInput, WorkoutMetaInput: workoutMetaInput, WorkoutRowsInput: workoutRowsInput,
    ProgramDay: day, ProgramDayInput: dayInput, Program: program, ProgramSummary: programSummary,
    ProgramInput: programInput, ProgramMetaInput: programMetaInput, ProgramDaysInput: programDaysInput,
    Assignment: assignment, AssignmentInput: assignmentInput, AssignmentPatch: assignmentPatch,
    ActualSet: actualSet, SetLog: setLog, SessionSummary: sessionSummary, Session: session, SessionImportRow: sessionImportRow, SessionImport: sessionImport,
    CurrentSession: currentSession, SessionCompact: sessionCompact, SessionStart: sessionStart, LoggedSet: loggedSet, SessionComplete: sessionComplete, SessionNotes: sessionNotes, SkipRest: skipRestInput, SessionOrder: sessionOrder, SessionSwap: sessionSwap,
    SessionPost: sessionPost, SessionPostInput: sessionPostInput, PostMedia: postMedia,
    Abilities: abilities, AbilityHistoryEntry: abilityHistoryEntry, AbilityCatalog: abilityCatalog, RequirementProfile: profileSummary, RequirementProfileFull: profileFull, RequirementProfileInput: profileInput, RequirementProfilePatch: profilePatch, RequirementProfileItems: profileItemsInput, RequirementProfileGap: profileGapSchema, TestResult: testResult, TestInput: testInput, TestRecorded: testRecorded, OwnTestInput: ownTestInput, CatalogEntry: catalogEntry, AbilityQuestions: abilityQuestions, AnswerInput: answerInput, AnswerResult: answerResult, AbilityMetricInput: abilityMetricInput, OwnZoneInput: ownZoneInput, AbilityExerciseMaxInput: abilityExerciseMaxInput, Onboarding: onboarding,
    Plan: plan, PlanReorder: planReorder, PlanAdd: planAdd, PlanSkip: planSkip, PlanMove: planMove,
    ExploreProgramSummary: exploreProgramSummary, ExploreProgram: exploreProgram, Followed: followed,
    ExploreCategory: exploreCategory, ProgramReviews: programReviews, ReviewInput: reviewInput, ReviewWritten: reviewWritten, ReviewRemoved: reviewRemoved, OwnProgramContent: ownProgramContent,
    Favorite: favorite, FavoriteMark: favoriteMark, ProgramFavorite: programFavorite, ProgramFavoriteMark: programFavoriteMark,
    Person: person, PersonResult: personResult, PersonProfile: personProfile, OwnProfile: ownProfile, OwnProfilePatch: ownProfilePatch,
    Follow: follow, FollowState: followState, FollowerState: followerState, Notification: notification, Notifications: notifications, UnreadCount: unreadCountSchema, MarkedRead: markedRead,
    Post: post, PostPage: postPage, FreePostInput: freePostInput, FreePostPatch: freePostPatch, FreePostPublish: freePostPublish, LikeState: likeState, Comment: comment, CommentInput: commentInput,
    Member: member, Me: me, Deleted: deleted, Pagination: pagination, ErrorEnvelope: errorEnvelope,
    OpenApiDocument: { type: 'object', additionalProperties: true },
    PromptText: { type: 'string', description: 'text/plain' },
  }
}

// ── The document ─────────────────────────────────────────────────────────────────────────────
export function buildOpenApiDocument(baseUrl: string): Record<string, unknown> {
  const schemas = buildComponentSchemas()
  const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
  const errorResponses: Record<string, unknown> = {}
  for (const status of new Set(Object.values(ERROR_CODE_STATUS))) {
    errorResponses[String(status)] = { description: `Error (${status})`, content: { 'application/json': { schema: ref('ErrorEnvelope') } } }
  }

  const paths: Record<string, Record<string, unknown>> = {}
  for (const r of V1_ROUTES) {
    const oaPath = honoPathToOpenApi(r.path)
    const parameters: unknown[] = []
    for (const m of r.path.matchAll(/:([A-Za-z0-9_]+)/g)) parameters.push({ ...ID, name: m[1], ...(r.params?.[m[1]] ?? {}) })
    for (const q of r.query ?? []) parameters.push({ name: q.name, in: 'query', required: false, schema: q.schema, description: q.description })
    const isWrite = r.method !== 'get'
    if (isWrite) {
      parameters.push({ name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string', maxLength: 200 }, description: 'Optional. Same key + same body replays the stored response; same key + different body → 409 idempotency_conflict.' })
    }
    const okStatus = r.response.status ?? 200
    const dataSchema = r.response.list
      ? { type: 'object', properties: { data: { type: 'array', items: r.response.compact ? { anyOf: [ref(r.response.schema), ref(r.response.compact)] } : ref(r.response.schema) }, pagination: ref('Pagination') }, required: ['data', 'pagination'] }
      : r.response.schema === 'PromptText' || r.response.schema === 'OpenApiDocument'
        ? ref(r.response.schema)
        : { type: 'object', properties: { data: r.response.compact ? { anyOf: [ref(r.response.schema), ref(r.response.compact)] } : ref(r.response.schema) }, required: ['data'] }
    const content = r.response.schema === 'PromptText' ? { 'text/plain': { schema: dataSchema } } : { 'application/json': { schema: dataSchema } }
    const op: Record<string, unknown> = {
      operationId: `${r.method}${r.path.replace(/[^A-Za-z0-9]+/g, '_').replace(/_+$/, '')}`,
      summary: r.summary,
      ...(r.description ? { description: r.description } : {}),
      tags: [r.path.split('/').filter(Boolean)[0] ?? 'root'],
      ...(parameters.length ? { parameters } : {}),
      ...(r.request ? { requestBody: { required: !r.bodyOptional, content: { 'application/json': { schema: ref(r.request) } } } } : {}),
      ...(r.rawBody ? { requestBody: { required: true, content: Object.fromEntries((r.rawBody === 'image' ? ['image/jpeg', 'image/png', 'image/webp'] : ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm']).map((t) => [t, { schema: { type: 'string', format: 'binary' } }])) } } : {}),
      responses: { [String(okStatus)]: { description: 'OK', content }, ...errorResponses },
      [VENDOR_EXT]: { scope: scopeOf(r), ...(r.coachOnly ? { roles: ['owner', 'coach'] } : {}) },
    }
    ;(paths[oaPath] ??= {})[r.method] = op
  }

  const doc: Record<string, unknown> = {
    openapi: '3.1.0',
    info: {
      title: 'Finsk Sisu — training API',
      version: V1_VERSION,
      description: 'The open API over the same engines the app uses — everything the app can do, a key can do: exercises → workouts (structured prescriptions) → programs (sequence | weekly, private | public) → follow (assignments + plan queue) → sessions (logged set by set, or imported), plus everybody\'s public programs under /explore and the person\'s own abilities (1RM, FTP, max heart rate, pace) under /abilities — which turn relative loads into their own numbers. A key belongs to ONE account and acts as that person in their own space. The same surface is an MCP server at /mcp (docs/EXTERNAL-API.md §3.6).',
    },
    servers: [{ url: `${baseUrl}/api/v1` }],
    security: [{ bearerAuth: [] }],
    tags: ['me', 'openapi.json', 'prompt', ...SCOPE_RESOURCES, 'explore', 'favorites', 'abilities', 'onboarding', 'profile', 'people', 'followers', 'following', 'notifications'].map((t) => ({ name: t })),
    paths,
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', description: 'Authorization: Bearer fs_live_… (or a signed-in session JWT with ?org_id=).' } },
      schemas,
    },
    [VENDOR_EXT]: {
      scopes: SCOPE_ORDER,
      error_descriptions: ERROR_CODE_DESCRIPTIONS,
      invariants: [
        'Every set log references an exercise_id — never free text only.',
        'Exercises are ONE shared list for every account (org_id is always null): names are unique, everybody reads and uses them, only the account that added one may change it.',
        'Prescriptions are structured (sets/reps/load/tempo/rest/RPE) and validated by the same schema as the app.',
        'A program has exactly one schedule mode (sequence | weekly), locked once it has days or assignments.',
        'A person follows ONE program at a time: beginning or resuming one pauses the active one. A program has at most one open (active|paused) assignment per person; "next workout" is computed by the server.',
        'A completed session is immutable; corrections are new sessions, deletes are soft.',
        'A workout says the relative thing (zone, % of 1RM, % of FTP); the account holds the personal thing (abilities). The server resolves one into the other per person (coach.steps[].guide) and freezes it into a session when it starts.',
      ],
    },
  }
  applyLifecycleToDocument(doc as { paths?: Record<string, Record<string, unknown>> })
  return doc
}

function scopeOf(r: V1RouteEntry): string {
  const segment = r.path.split('/').filter(Boolean)[0] ?? ''
  if (segment === 'me' || segment === 'openapi.json' || segment === 'prompt') return 'any'
  return `${RESOURCE_BY_SEGMENT[segment] ?? segment}:${r.method === 'get' ? 'read' : 'write'}`
}

// ── The document in parts (1.12.0) ───────────────────────────────────────────────────────────
/**
 * The whole document is ~340 000 characters — more than one MCP tool answer (140 000) and more
 * than an AI should read to find one endpoint. So it can be read in parts: a small index (every
 * tag with its endpoints and a one-line summary), then one tag or one path at a time — each part
 * a valid OpenAPI document with only the schemas its endpoints use.
 */
export const OPENAPI_VIEWS = ['full', 'index'] as const
const SUMMARY_LINE_MAX = 140

/** The tag of a route: its first path segment (the same rule the document uses). */
export function tagOf(path: string): string {
  return path.split('/').filter(Boolean)[0] ?? 'root'
}

/** The first sentence of a summary, at most SUMMARY_LINE_MAX characters. */
export function oneLine(summary: string): string {
  const first = summary.split(/(?<=\.)\s/)[0].trim()
  return first.length > SUMMARY_LINE_MAX ? `${first.slice(0, SUMMARY_LINE_MAX - 1).trimEnd()}…` : first
}

export interface OpenApiIndex {
  version: string
  how_to_read: string
  tags: Array<{ name: string; endpoints: Array<{ method: string; path: string; summary: string }> }>
}

export function buildOpenApiIndex(): OpenApiIndex {
  const tags = new Map<string, OpenApiIndex['tags'][number]['endpoints']>()
  for (const r of V1_ROUTES) {
    const list = tags.get(tagOf(r.path)) ?? []
    list.push({ method: r.method.toUpperCase(), path: honoPathToOpenApi(r.path), summary: oneLine(r.summary) })
    tags.set(tagOf(r.path), list)
  }
  return {
    version: V1_VERSION,
    how_to_read: 'GET /openapi.json?tag=<name> = the endpoints of one tag with their parameters, bodies and schemas; ?path=<path> = one path. Both are valid OpenAPI documents. Without parameters: the whole document (large).',
    tags: [...tags].map(([name, endpoints]) => ({ name, endpoints })),
  }
}

/** Every `#/components/schemas/<name>` the value refers to. */
function refsIn(value: unknown, out: Set<string>): void {
  if (Array.isArray(value)) {
    for (const v of value) refsIn(v, out)
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === '$ref' && typeof v === 'string' && v.startsWith('#/components/schemas/')) out.add(v.slice('#/components/schemas/'.length))
      else refsIn(v, out)
    }
  }
}

/** `/sessions/:id`, `/sessions/{id}/` or `sessions/{id}` → `/sessions/{id}`. */
export function normalizeDocPath(raw: string): string {
  const p = honoPathToOpenApi(raw.trim()).replace(/\/+$/, '')
  return p.startsWith('/') ? p : `/${p}`
}

export type OpenApiPartResult =
  | { ok: true; document: Record<string, unknown> }
  | { ok: false; error: 'invalid_tag' | 'invalid_path'; message: string }

/**
 * One part of the full document: the paths of `tag` and/or the one `path` (both = the path, if it
 * is in the tag), with only the component schemas those paths reach. Pure.
 */
export function openApiPart(full: Record<string, unknown>, filter: { tag?: string; path?: string }): OpenApiPartResult {
  const paths = full.paths as Record<string, Record<string, { tags?: string[] }>>
  let keep = Object.keys(paths)
  if (filter.tag !== undefined) {
    const tag = filter.tag.trim().toLowerCase()
    keep = keep.filter((p) => tagOf(p) === tag)
    if (keep.length === 0) {
      const known = [...new Set(Object.keys(paths).map(tagOf))]
      return { ok: false, error: 'invalid_tag', message: `Unknown tag "${filter.tag}". Tags: ${known.join(', ')}.` }
    }
  }
  if (filter.path !== undefined) {
    const wanted = normalizeDocPath(filter.path)
    keep = keep.filter((p) => p === wanted)
    if (keep.length === 0) {
      return { ok: false, error: 'invalid_path', message: `No endpoint at "${filter.path}"${filter.tag !== undefined ? ` in tag ${filter.tag}` : ''}. Paths are written like /sessions/{id}/complete.` }
    }
  }
  const partPaths = Object.fromEntries(keep.map((p) => [p, paths[p]]))
  const components = full.components as { schemas: Record<string, unknown>; [k: string]: unknown }
  const needed = new Set<string>()
  refsIn(partPaths, needed)
  const queue = [...needed]
  while (queue.length > 0) {
    const name = queue.pop() as string
    const found = new Set<string>()
    refsIn(components.schemas[name], found)
    for (const n of found) if (!needed.has(n)) {
      needed.add(n)
      queue.push(n)
    }
  }
  const usedTags = new Set(keep.map(tagOf))
  return {
    ok: true,
    document: {
      ...full,
      tags: ((full.tags as Array<{ name: string }>) ?? []).filter((t) => usedTags.has(t.name)),
      paths: partPaths,
      components: { ...components, schemas: Object.fromEntries(Object.entries(components.schemas).filter(([n]) => needed.has(n))) },
    },
  }
}
