/**
 * /api/v1 stable error contract (spec D8, docs/EXTERNAL-API.md §3.3).
 *
 * ONE envelope — `{ error, code, message, details?, request_id }` (`error` doubles as the code so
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

export interface ApiErrorBody {
  error: ApiErrorCode
  code: ApiErrorCode
  message: string
  details?: Record<string, unknown>
  request_id: string
}

export function errorBody(code: ApiErrorCode, message: string, details?: Record<string, unknown>): ApiErrorBody {
  const body: ApiErrorBody = {
    error: code,
    code,
    message: code === 'internal_error' ? INTERNAL_ERROR_MESSAGE : message,
    request_id: crypto.randomUUID(),
  }
  if (details && Object.keys(details).length > 0) body.details = details
  return body
}

export function apiError(c: Context, code: ApiErrorCode, message: string, details?: Record<string, unknown>): Response {
  return c.json(errorBody(code, message, details), ERROR_CODE_STATUS[code] as ContentfulStatusCode)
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
