import { describe, it, expect } from 'vitest'
import { ERROR_CODE_DESCRIPTIONS, ERROR_CODE_HINTS, ERROR_CODE_STATUS, errorBody, hintFor, INTERNAL_ERROR_MESSAGE, mapEngineError, REASON_HINTS } from '../../server/api-v1/errors'
import { parseStatusFilter } from '../../server/assignment/validate'

/** Slice 8 D8 — one envelope, frozen code table, engine codes preserved as details.reason. */
describe('api-v1 errors', () => {
  it('every code has a description and a status', () => {
    for (const code of Object.keys(ERROR_CODE_STATUS) as Array<keyof typeof ERROR_CODE_STATUS>) {
      expect(ERROR_CODE_DESCRIPTIONS[code].length).toBeGreaterThan(10)
      expect(ERROR_CODE_STATUS[code]).toBeGreaterThanOrEqual(400)
    }
  })
  it('errorBody: error doubles as code, request_id present, internal_error message is forced generic', () => {
    const b = errorBody('validation_error', 'bad', { reason: 'invalid_name' })
    expect(b.error).toBe('validation_error')
    expect(b.code).toBe('validation_error')
    expect(b.details).toEqual({ reason: 'invalid_name' })
    expect(b.request_id).toMatch(/^[0-9a-f-]{36}$/)
    expect(errorBody('internal_error', 'SECRET db cause').message).toBe(INTERNAL_ERROR_MESSAGE)
    expect(errorBody('not_found', 'x').details).toBeUndefined()
  })
  it('mapEngineError maps by status and keeps the engine code as details.reason', () => {
    expect(mapEngineError({ status: 400, error: 'invalid_prescription' })).toMatchObject({ code: 'validation_error', details: { reason: 'invalid_prescription' } })
    expect(mapEngineError({ status: 403, error: 'forbidden' }).code).toBe('role_denied')
    expect(mapEngineError({ status: 404, error: 'not_found' }).code).toBe('not_found')
    expect(mapEngineError({ status: 409, error: 'mode_locked' })).toMatchObject({ code: 'resource_conflict', details: { reason: 'mode_locked' } })
    expect(mapEngineError({ status: 500, error: 'create_failed: pg said X' })).toEqual({ code: 'internal_error', message: INTERNAL_ERROR_MESSAGE, details: {} })
  })
})

/** 1.12.0 — every error says what to do instead (`hint`), additively. */
describe('api-v1 errors — hints', () => {
  it('every code has its own hint, and every error body carries one', () => {
    for (const code of Object.keys(ERROR_CODE_STATUS) as Array<keyof typeof ERROR_CODE_STATUS>) {
      expect(ERROR_CODE_HINTS[code].length, code).toBeGreaterThan(20)
      expect(errorBody(code, 'x').hint).toBe(ERROR_CODE_HINTS[code])
    }
  })
  it('the reason\'s hint wins over the code\'s; an unknown reason falls back to the code\'s; an explicit hint wins over both', () => {
    expect(errorBody('resource_conflict', 'x', { reason: 'session_in_progress' }).hint).toBe(REASON_HINTS.session_in_progress)
    expect(errorBody('validation_error', 'x', { reason: 'invalid_exercise' }).hint).toContain('GET /exercises')
    expect(errorBody('validation_error', 'x', { reason: 'no_such_reason' }).hint).toBe(ERROR_CODE_HINTS.validation_error)
    expect(errorBody('not_found', 'x', undefined, 'do this').hint).toBe('do this')
    expect(hintFor('scope_denied')).toContain('GET /me')
  })
  it('the existing fields stay as they were (additive only)', () => {
    const b = errorBody('validation_error', 'bad', { reason: 'invalid_name' })
    expect(Object.keys(b).sort()).toEqual(['code', 'details', 'error', 'hint', 'message', 'request_id'])
    expect(b.message).toBe('bad')
  })
  it('already_assigned says how to go on with a paused program', () => {
    expect(REASON_HINTS.already_assigned).toContain('/resume')
    for (const reason of ['already_assigned', 'one_open_assignment']) {
      const status = /GET \/assignments\?status=(\S+)/.exec(REASON_HINTS[reason]!)?.[1]
      expect(parseStatusFilter(status), reason).toMatchObject({ ok: true })
    }
    expect(REASON_HINTS.not_active).toContain('POST /assignments/{id}/resume')
  })
  it('the common engine codes all have a hint', () => {
    for (const reason of ['invalid_body', 'invalid_exercise', 'invalid_prescription', 'invalid_load', 'invalid_sets', 'invalid_date', 'invalid_view', 'mode_locked', 'program_in_use', 'already_assigned', 'session_in_progress', 'not_in_progress', 'exercise_exists', 'exercise_in_use', 'not_your_exercise', 'plan_changed', 'invalid_metric', 'invalid_superset_group', 'invalid_day', 'invalid_day_shape', 'invalid_week', 'invalid_weekday', 'invalid_length_weeks', 'is_correction', 'session_replaced']) {
      expect(REASON_HINTS[reason], reason).toBeTruthy()
    }
  })
})
