import { describe, it, expect } from 'vitest'
import { API_KEY_PREFIX, generateApiKey, hashToken, isApiKeyToken, TOKEN_PREFIX_LENGTH } from '../../server/api-keys/generate'
import { normalizeScopes } from '../../server/api-keys/mint'
import { fingerprintRequest } from '../../server/api-v1/idempotency'

/** Slice 8 D1/D5/D13 — key format, scope normalisation, request fingerprint. */
describe('api keys', () => {
  it('generateApiKey: prefix + 43 base64url chars, sha256 hex hash, list prefix; never two alike', async () => {
    const a = await generateApiKey()
    const b = await generateApiKey()
    expect(a.raw.startsWith(API_KEY_PREFIX)).toBe(true)
    expect(a.raw).toHaveLength(API_KEY_PREFIX.length + 43)
    expect(a.raw.slice(API_KEY_PREFIX.length)).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(a.hash).toBe(await hashToken(a.raw))
    expect(a.prefix).toBe(a.raw.slice(0, TOKEN_PREFIX_LENGTH))
    expect(a.raw).not.toBe(b.raw)
    expect(isApiKeyToken(a.raw)).toBe(true)
    expect(isApiKeyToken('eyJhbGciOi')).toBe(false)
  })
  it('normalizeScopes: default read, rejects unknown/empty, de-dupes, stable order', () => {
    expect(normalizeScopes(undefined)).toEqual({ ok: true, value: ['read'] })
    expect(normalizeScopes([])).toEqual({ ok: false, error: 'invalid_scopes' })
    expect(normalizeScopes(['read', 'nope'])).toEqual({ ok: false, error: 'invalid_scopes' })
    expect(normalizeScopes(['sessions:read', 'exercises:write', 'sessions:read', 'read'])).toEqual({ ok: true, value: ['read', 'exercises:write', 'sessions:read'] })
  })
  it('fingerprintRequest: same method/path/body → same; different body → different', async () => {
    const a = await fingerprintRequest('POST', '/api/v1/exercises', { name: 'x' })
    expect(a).toBe(await fingerprintRequest('post', '/api/v1/exercises', { name: 'x' }))
    expect(a).not.toBe(await fingerprintRequest('POST', '/api/v1/exercises', { name: 'y' }))
    expect(a).not.toBe(await fingerprintRequest('POST', '/api/v1/workouts', { name: 'x' }))
  })
})
