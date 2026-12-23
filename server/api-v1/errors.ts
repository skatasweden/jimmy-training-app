/**
 * /api/v1 stable error contract (spec D8, docs/EXTERNAL-API.md §3.3).
 *
 * ONE envelope — `{ error, code, message, hint, details?, request_id }` (`error` doubles as the code so
 * the body reads like the in-app `{ error }` bodies) — and a FROZEN code → HTTP status table.
 * Engine results (`{ ok: false, status, error }`) are normalised through mapEngineError(): the
 * engine's own code survives as `details.reason` so an integrator can branch on it, while the
 * top-level code set stays small and additive-only. Messages are English by decision: the
 * consumer is an integrator's AI/script, not the Swedish UI. Internal prose never leaks (G8).
 */
import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

export const INTERNAL_ERROR_MESSAGE = 'An internal error occurred while processing the request.'

/** Frozen code → HTTP status map. Additive-only: removing or re-numbering is a breaking change. */
export const ERROR_CODE_STATUS = {
  validation_error: 400,
  invalid_api_key: 401,
  unauthorized: 401,
  scope_denied: 403,
  role_denied: 403,
  membership_revoked: 403,
  endpoint_not_allowed: 403,
  org_mismatch: 403,
  forbidden: 403,
  not_found: 404,
  idempotency_conflict: 409,
  resource_conflict: 409,
  endpoint_retired: 410,
  payload_too_large: 413,
  internal_error: 500,
} as const

export type ApiErrorCode = keyof typeof ERROR_CODE_STATUS

/** One-line meaning per code — rendered into the prompt AND the OpenAPI doc. Typed against
 *  ApiErrorCode: adding a code without a description is a compile error. */
export const ERROR_CODE_DESCRIPTIONS: Record<ApiErrorCode, string> = {
  validation_error: 'The request body or query is malformed or violates a domain rule; `details.reason` carries the specific engine code (e.g. invalid_prescription, mode_locked).',
  invalid_api_key: 'The bearer token is not a valid, active API key (unknown, revoked or expired — deliberately one answer).',
  unauthorized: 'No usable credential was presented.',
  scope_denied: 'The key is valid but lacks the scope for this resource/verb — see GET /me.',
  role_denied: 'The key owner\'s role in the organization does not allow this action (e.g. an athlete key on a coach-only write).',
  membership_revoked: 'The key owner is no longer a member of the organization the key is bound to.',
  endpoint_not_allowed: 'API keys may only call /api/v1/* endpoints.',
  org_mismatch: 'The request names an organization other than the one the key is bound to.',
  forbidden: 'The caller may not perform this action.',
  not_found: 'The object does not exist in your organization (missing and another organization\'s objects are indistinguishable).',
  idempotency_conflict: 'The Idempotency-Key was already used with a different request body, or that request is still in flight.',
  resource_conflict: 'The write conflicts with current state; `details.reason` says how (e.g. program_in_use, session_in_progress, one_open_assignment).',
  endpoint_retired: 'This endpoint has been retired — see the Sunset/Link headers and GET /openapi.json.',
  payload_too_large: 'The request body exceeds the allowed size.',
  internal_error: 'An unexpected server error; safe to retry with the same Idempotency-Key.',
}

/**
 * 1.12.0 — what to do instead. `message` says what is wrong; `hint` says what the caller can do
 * about it, in words an AI can act on (which endpoint to call, which value to send). Every error
 * body carries one: the hint for `details.reason` when there is one, else the hint for the code.
 * Typed against ApiErrorCode: a new code without a hint is a compile error.
 */
export const ERROR_CODE_HINTS: Record<ApiErrorCode, string> = {
  validation_error: 'Fix the request as the message says. The parameters and the body schema of every route: GET /openapi.json?path=<the path> (MCP: get_api_description with path).',
  invalid_api_key: 'Send Authorization: Bearer fs_live_… with an active key. A revoked or expired key cannot be revived — create a new one in the app (Konto → API).',
  unauthorized: 'Send Authorization: Bearer fs_live_… (an API key) or a signed-in session token.',
  scope_denied: 'GET /me lists what this key may do. Create a key with the missing scope in the app (Konto → API), or do only what this key allows.',
  role_denied: 'Only the owner of an object may change it. Read it and make your own instead (e.g. POST /workouts, POST /exercises, POST /workouts/{id}/duplicate).',
  membership_revoked: 'The key no longer belongs to a member of its space. Create a new key in the app.',
  endpoint_not_allowed: 'Call /api/v1/* with an API key; other paths are for the app itself.',
  org_mismatch: 'Leave org_id out: an API key always acts in its own space.',
  forbidden: 'This is not allowed for this caller. GET /me shows who you are and what the key may do.',
  not_found: 'Check the id: list the objects first (e.g. GET /workouts, GET /programs, GET /exercises?view=compact) and use an id from that answer. Another account\'s private objects are never visible.',
  idempotency_conflict: 'Use a new Idempotency-Key for a different request; to repeat the same request, send the same body again (or wait if it is still in flight).',
  resource_conflict: 'Read the current state (GET the object) and change the request to fit it; details.reason says what is in the way.',
  endpoint_retired: 'Use the successor named in the Link header; GET /openapi.json?view=index lists every live endpoint.',
  payload_too_large: 'Send less: a smaller file or fewer rows per request.',
  internal_error: 'Retry the same request (with the same Idempotency-Key for a write). If it keeps failing, report request_id.',
}

/** Hints for the common engine codes (`details.reason`) — more precise than the code's own hint. */
export const REASON_HINTS: Readonly<Record<string, string>> = {
  invalid_body: 'Send a JSON object (Content-Type: application/json). The body\'s fields: GET /openapi.json?path=<the path>.',
  empty_body: 'Send a JSON object with at least one field to change.',
  no_valid_fields: 'Send at least one field this route can change — GET /openapi.json?path=<the path> lists them.',
  invalid_name: 'Give `name` as 1–120 characters.',
  invalid_description: 'Give `description` as text of at most 4000 characters, or null.',
  invalid_exercise: 'Use an exercise id from GET /exercises?view=compact&q=<name> (MCP: search_exercises). If the exercise does not exist, add it with POST /exercises (get-or-create by name).',
  invalid_workout: 'Use a workout id from GET /workouts (MCP: list_workouts), or create one with POST /workouts.',
  invalid_program: 'Use a program id from GET /programs (MCP: list_programs).',
  invalid_assignment: 'Use an assignment id from GET /assignments (MCP: list_assignments).',
  invalid_athlete: 'athlete_user_id is the key owner\'s own user_id — GET /me (MCP: whoami).',
  invalid_row_id: 'Keep the id of an existing row from GET /workouts/{id}, or leave id out for a new row.',
  invalid_day_id: 'Keep the id of an existing day from GET /programs/{id}, or leave id out for a new day.',
  invalid_rows: 'Send `rows` as an array of { exercise_id, prescription } — the WorkoutRowInput schema: GET /openapi.json?tag=workouts.',
  invalid_day: 'Give every day a workout_id. For a rest day send { "workout_id": null } (a label is optional).',
  invalid_day_shape: 'This program is a sequence: its days have no week_number or weekday — their order in the list is the order they are done in.',
  invalid_week: 'week_number goes from 1 to the program\'s length_weeks (4 when it was never sent): send length_weeks first, or in the same create call, when the program is longer.',
  invalid_weekday: 'weekday is 1 (Monday) to 7 (Sunday), on every day of a weekly program.',
  invalid_length_weeks: 'length_weeks is 1–52 and only for schedule_mode weekly. Leave it out for a sequence.',
  invalid_days: 'Send `days` as an array of program days — the ProgramDayInput schema: GET /openapi.json?tag=programs.',
  invalid_prescription: 'A prescription is { sets: [...], rest_s }: each set has exactly one of reps | reps_range | time_s | distance_m | calories (or max alone) and an optional load { kind, value }. Schema: GET /openapi.json?tag=workouts; worked examples: GET /prompt (MCP: get_guide).',
  invalid_sets: 'Each set needs exactly one of reps | reps_range | time_s | distance_m | calories (a logged extra set: what was done). See the Prescription / ActualSet schemas: GET /openapi.json?tag=workouts or ?tag=sessions.',
  invalid_set_target: 'Give exactly one target per set: reps, reps_range, time_s, distance_m or calories. max (reps | calories | distance_m) goes alone, beside time_s, or max: reps beside reps ("5+").',
  invalid_women: 'women holds the second number of a pair, only for a value the set itself has: { "load": { "kind": "kg", "value": 60 }, "women": { "kg": 42.5 } }.',
  invalid_once: 'once is start (a buy-in) or end (a finisher), on a row inside a block with a format.',
  invalid_superset_group: 'superset_group is 1–8 letters or digits and exactly the same on every row of the superset: "A" and "A", never "A1" and "A2". null = the row is on its own.',
  invalid_blocks: 'blocks is keyed by superset letter: { "A": { "format": "for_time" | "amrap" | "emom", … } }. The WorkoutBlock schema: GET /openapi.json?tag=workouts; worked examples: GET /prompt (MCP: get_guide).',
  invalid_block_result: 'for_time → { "time_s": 754 } or { "capped": true, "rounds": 4, "reps": 11 }; amrap → { "rounds": 7, "reps": 12 }; emom → { "rounds": 10 }. The BlockResult schema: GET /openapi.json?tag=sessions.',
  no_block_format: 'This block is ordinary sets: log them one by one (PUT /sessions/{id}/rows/{position}/sets/{setNumber}). Only a block with a format (coach.blocks[].format) has a result.',
  invalid_load: 'A load is { kind, value }: kind one of the Load schema\'s kinds (prefer percent_rm, zone with level easy|moderate|hard, percent_ftp). GET /openapi.json?tag=workouts.',
  invalid_rest: 'rest_s is whole seconds (0 or more).',
  invalid_rpe: 'RPE is a number from 1 to 10.',
  invalid_tempo: 'Write tempo as up to 12 digits, X or -, e.g. "31X1".',
  invalid_movement_pattern: 'Use one of the movement_pattern values listed in GET /openapi.json?path=/exercises.',
  invalid_text_translations: 'notes_translations (on the prescription) and load.text_translations are { "en": "…", "fi": "…" }: languages other than Swedish, beside the Swedish original in notes / load.text, no longer than it may be.',
  invalid_load_type: 'Use one of the load_type values listed in GET /openapi.json?path=/exercises.',
  invalid_equipment: 'Use equipment values from the list in GET /openapi.json?path=/exercises.',
  invalid_video_url: 'video_url must be an https:// link of at most 500 characters, or null.',
  invalid_kind: 'kind is image or video.',
  invalid_view: 'view is full or compact.',
  invalid_has_video: 'has_video is true or false.',
  invalid_language: 'Use a two- or three-letter language code, e.g. en or fi.',
  original_language: 'Swedish (sv) is the original: change the object\'s own name with PATCH instead of a translation.',
  invalid_date: 'Write the day as YYYY-MM-DD (the person\'s local day).',
  invalid_start_date: 'Write start_date as YYYY-MM-DD.',
  invalid_measured_on: 'Write measured_on as YYYY-MM-DD, not in the future.',
  invalid_from: 'Write from as an ISO 8601 time, e.g. 2026-12-01T00:00:00Z.',
  invalid_to: 'Write to as an ISO 8601 time, e.g. 2026-12-31T23:59:59Z.',
  invalid_status_filter: 'Use the status values listed for this route in GET /openapi.json?path=<the path>.',
  invalid_metric: 'metric is one of max_hr_bpm, ftp_w, threshold_pace_s_per_km, vo2max, body_weight_kg.',
  invalid_value: 'Send the value as a number inside the range given in the message.',
  invalid_from_set: 'from_set is { weight_kg, reps } with 1–12 reps.',
  invalid_visibility: 'visibility is public or private.',
  invalid_tag: 'Use a tag from GET /openapi.json?view=index (MCP: get_api_description with view index).',
  invalid_path: 'Use a path from GET /openapi.json?view=index, written as there, e.g. /sessions/{id}/complete.',
  mode_locked: 'schedule_mode cannot change once the program has days or assignments. Create a new program with the other mode (POST /programs) instead.',
  empty_program: 'Give the program at least one day first (PUT /programs/{id}/days), then publish it.',
  program_in_use: 'Somebody is following the program: stop the open assignments first (POST /assignments/{id}/cancel), or make it private instead of deleting it.',
  already_assigned: 'The person already follows this program: GET /assignments?status=open shows the assignment. A paused one goes on with POST /assignments/{id}/resume; to begin again from day 1, stop it first (POST /assignments/{id}/cancel).',
  one_open_assignment: 'The person already follows this program: GET /assignments?status=open shows the assignment. A paused one goes on with POST /assignments/{id}/resume; to begin again from day 1, stop it first (POST /assignments/{id}/cancel).',
  not_active: 'This program is paused or ended (GET /assignments/{id} shows which). A paused one goes on with POST /assignments/{id}/resume, which pauses the active one; then try again.',
  session_in_progress: 'Only one session can be open. details.session_id is the open one: finish it (POST /sessions/{id}/complete) or abandon it (POST /sessions/{id}/abandon), then start again. GET /sessions/current shows it.',
  not_in_progress: 'The session is no longer open. Read it (GET /sessions/{id}); a finished session is changed with POST /sessions/{id}/correct.',
  is_correction: 'This session corrects a finished one. Throw it away (POST /sessions/{id}/discard) and correct the finished session again (POST /sessions/{id}/correct).',
  session_replaced: 'A finished correction took this session\'s place and holds the training now. If the correction was deleted, restore that one (GET /sessions/deleted lists it).',
  session_not_completed: 'Finish the session first (POST /sessions/{id}/complete).',
  plan_changed: 'The plan changed since you read it: GET /assignments/{id}/plan again and retry with its plan_version.',
  exercise_exists: 'That name is taken: use the existing exercise (GET /exercises?q=<name>), or choose another name.',
  exercise_in_use: 'Workouts use this exercise: replace it in their rows first (PUT /workouts/{id}/rows), or keep it.',
  not_your_exercise: 'Only the account that added an exercise may change it. Add or correct a translation instead (PUT /exercises/{id}/translations/{lang}), or add your own exercise under another name.',
  cannot_follow_self: 'This is your own program or profile — no need to follow it.',
  rest_day: 'That plan item is a rest day: there is nothing to start. Take the next item (GET /assignments/{id}/plan → next).',
  payload_too_large: 'Send less: a smaller file or fewer rows per request.',
  unsupported_media_type: 'Send the raw bytes of a JPEG/PNG/WebP image or an MP4/MOV/WebM video.',
}

/** The hint for an error: the reason's when known, else the code's. */
export function hintFor(code: ApiErrorCode, reason?: unknown): string {
  return (typeof reason === 'string' && REASON_HINTS[reason]) || ERROR_CODE_HINTS[code]
}

export interface ApiErrorBody {
  error: ApiErrorCode
  code: ApiErrorCode
  message: string
  /** 1.12.0 — what to do instead (see ERROR_CODE_HINTS / REASON_HINTS). */
  hint: string
  details?: Record<string, unknown>
  request_id: string
}

export function errorBody(code: ApiErrorCode, message: string, details?: Record<string, unknown>, hint?: string): ApiErrorBody {
  const body: ApiErrorBody = {
    error: code,
    code,
    message: code === 'internal_error' ? INTERNAL_ERROR_MESSAGE : message,
    hint: hint ?? hintFor(code, details?.reason),
    request_id: crypto.randomUUID(),
  }
  if (details && Object.keys(details).length > 0) body.details = details
  return body
}

export function apiError(c: Context, code: ApiErrorCode, message: string, details?: Record<string, unknown>, hint?: string): Response {
  return c.json(errorBody(code, message, details, hint), ERROR_CODE_STATUS[code] as ContentfulStatusCode)
}

/** The shape every engine returns on failure (`{ ok: false, status, error }`). */
export interface EngineFailure {
  status: number
  error: string
  /** What is wrong and what to do instead, in plain words — used as the message when present. */
  message?: string
}

/** Engine status + code → v1 code + human message, the engine code preserved as details.reason. */
export function mapEngineError(failure: EngineFailure): { code: ApiErrorCode; message: string; details: Record<string, unknown> } {
  const reason = failure.error
  const details = { reason }
  switch (failure.status) {
    case 400:
      return { code: 'validation_error', message: failure.message ?? `Validation failed: ${reason}`, details }
    case 403:
      return { code: 'role_denied', message: 'Your role does not allow this action', details }
    case 404:
      return { code: 'not_found', message: 'Not found in your organization', details }
    case 409:
      return { code: 'resource_conflict', message: failure.message ?? `Conflict: ${reason}`, details }
    case 413:
      return { code: 'payload_too_large', message: 'Payload too large', details }
    case 415:
      // 1.7.0 media uploads: bytes that are not a JPEG/PNG/WebP image or an MP4/MOV/WebM video.
      return { code: 'validation_error', message: 'Not a supported image or video file', details }
    default:
      return { code: 'internal_error', message: INTERNAL_ERROR_MESSAGE, details: {} }
  }
}

export function engineError(c: Context, failure: EngineFailure): Response {
  const m = mapEngineError(failure)
  return apiError(c, m.code, m.message, m.details)
}
