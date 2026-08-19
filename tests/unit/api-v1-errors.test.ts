import { describe, it, expect } from 'vitest'
import { ERROR_CODE_DESCRIPTIONS, ERROR_CODE_STATUS, errorBody, INTERNAL_ERROR_MESSAGE, mapEngineError } from '../../server/api-v1/errors'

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
