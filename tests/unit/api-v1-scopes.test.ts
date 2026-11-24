import { describe, it, expect } from 'vitest'
import { ALL_SCOPES, checkV1Scope, hasScope, hasWriteCapability, requiresCoachRole, SCOPE_ORDER, SCOPE_RESOURCES } from '../../server/api-v1/scopes'

/** Slice 8 D4 — the ONE scope gate, enforced centrally in the auth middleware. */
describe('api-v1 scopes', () => {
  it('ALL_SCOPES = wildcards + <resource>:<read|write> over the frozen list, in SCOPE_ORDER', () => {
    expect(ALL_SCOPES.size).toBe(2 + SCOPE_RESOURCES.length * 2)
    expect(SCOPE_ORDER).toHaveLength(ALL_SCOPES.size)
    for (const s of SCOPE_ORDER) expect(ALL_SCOPES.has(s)).toBe(true)
  })

  it('hasScope / hasWriteCapability', () => {
    expect(hasScope(['read'], 'exercises', 'read')).toBe(true)
    expect(hasScope(['read'], 'exercises', 'write')).toBe(false)
    expect(hasScope(['exercises:write'], 'exercises', 'write')).toBe(true)
    expect(hasScope(['exercises:write'], 'workouts', 'write')).toBe(false)
    expect(hasWriteCapability(['read'])).toBe(false)
    expect(hasWriteCapability(['read', 'sessions:write'])).toBe(true)
    expect(hasWriteCapability(['write'])).toBe(true)
    expect(requiresCoachRole(['read', 'sessions:write'])).toBe(false)
    expect(requiresCoachRole(['sessions:write', 'exercises:write'])).toBe(true)
    expect(requiresCoachRole(['write'])).toBe(true)
  })

  it('contract segments are open to any valid key; bare root: GET open, write denied', () => {
    for (const p of ['/api/v1/me', '/api/v1/openapi.json', '/api/v1/prompt']) {
      expect(checkV1Scope(['sessions:read'], 'GET', p).ok).toBe(true)
    }
    expect(checkV1Scope(['sessions:read'], 'GET', '/api/v1').ok).toBe(true)
    expect(checkV1Scope(['write'], 'POST', '/api/v1/').ok).toBe(false)
  })

  it('read key: GET passes, POST/PATCH/PUT/DELETE denied', () => {
    expect(checkV1Scope(['read'], 'GET', '/api/v1/exercises').ok).toBe(true)
    for (const m of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      expect(checkV1Scope(['read'], m, '/api/v1/exercises/abc').ok).toBe(false)
    }
  })

  it('granular scopes confine to ONE resource, for reads and writes', () => {
    expect(checkV1Scope(['exercises:read'], 'GET', '/api/v1/exercises').ok).toBe(true)
    expect(checkV1Scope(['exercises:read'], 'GET', '/api/v1/workouts').ok).toBe(false)
    expect(checkV1Scope(['workouts:write'], 'POST', '/api/v1/workouts').ok).toBe(true)
    expect(checkV1Scope(['workouts:write'], 'GET', '/api/v1/workouts').ok).toBe(false)
    expect(checkV1Scope(['workouts:write'], 'POST', '/api/v1/programs').ok).toBe(false)
    const denied = checkV1Scope(['members:read'], 'POST', '/api/v1/sessions')
    expect(denied.ok).toBe(false)
    if (!denied.ok) expect(denied.message).toContain('sessions:write')
  })

  it('a duplicate slash resolves to the real resource (no fail-open via an empty segment)', () => {
    expect(checkV1Scope(['read'], 'POST', '/api/v1//exercises').ok).toBe(false)
    expect(checkV1Scope(['exercises:write'], 'POST', '/api/v1//exercises').ok).toBe(true)
  })

  it('unknown segments pass only on the wildcard (fail closed)', () => {
    expect(checkV1Scope(['read'], 'GET', '/api/v1/reports').ok).toBe(true)
    expect(checkV1Scope(['exercises:read'], 'GET', '/api/v1/reports').ok).toBe(false)
    expect(checkV1Scope(['read'], 'POST', '/api/v1/reports').ok).toBe(false)
  })

  it('1.4.0: abilities and onboarding ride on the sessions scope (the scope list is frozen)', () => {
    expect(checkV1Scope(['sessions:read'], 'GET', '/api/v1/abilities').ok).toBe(true)
    expect(checkV1Scope(['sessions:read'], 'GET', '/api/v1/onboarding').ok).toBe(true)
    expect(checkV1Scope(['sessions:read'], 'PUT', '/api/v1/abilities/metrics/ftp_w').ok).toBe(false)
    expect(checkV1Scope(['sessions:write'], 'PUT', '/api/v1/abilities/metrics/ftp_w').ok).toBe(true)
    expect(checkV1Scope(['workouts:read', 'workouts:write'], 'GET', '/api/v1/abilities').ok).toBe(false)
  })
})
