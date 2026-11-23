import { describe, it, expect } from 'vitest'
import { buildOpenApiDocument, honoPathToOpenApi, V1_ROUTES, V1_VERSION } from '../../server/api-v1/openapi'
import { createApiV1Routes, mountedV1Routes } from '../../server/api-v1/routes'
import { SCOPE_RESOURCES } from '../../server/api-v1/scopes'
import { ERROR_CODE_STATUS } from '../../server/api-v1/errors'
import { fakeSupabase } from '../helpers/fake-supabase'

/**
 * Slice 8 D16 — ONE inventory. V1_ROUTES ↔ the OpenAPI paths ↔ the Hono routes the facade mounts
 * must agree in every direction, so a route can never be added, renamed or dropped in one place only.
 */
describe('api-v1 OpenAPI ↔ V1_ROUTES ↔ mounted routes parity', () => {
  const doc = buildOpenApiDocument('https://finsksisu.app') as { paths: Record<string, Record<string, unknown>>; components: { schemas: Record<string, unknown> }; info: { version: string } }
  const app = createApiV1Routes({ supabase: fakeSupabase({}), config: { supabaseUrl: 'http://127.0.0.1:54621', supabaseServiceKey: 'x', publicAppUrl: 'http://x', resendApiKey: '', isLocal: true } })
  const key = (m: string, p: string) => `${m.toLowerCase()} ${p}`

  it('every V1_ROUTES entry is unique', () => {
    const keys = V1_ROUTES.map((r) => key(r.method, r.path))
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('the document has exactly the V1_ROUTES operations', () => {
    const inDoc = new Set<string>()
    for (const [p, item] of Object.entries(doc.paths)) for (const m of Object.keys(item)) inDoc.add(key(m, p))
    const inRoutes = new Set(V1_ROUTES.map((r) => key(r.method, honoPathToOpenApi(r.path))))
    expect([...inDoc].sort()).toEqual([...inRoutes].sort())
  })

  it('the facade mounts exactly the V1_ROUTES operations (no more, no less)', () => {
    const mounted = new Set(mountedV1Routes(app).map((r) => key(r.method, r.path)))
    const inRoutes = new Set(V1_ROUTES.map((r) => key(r.method, r.path)))
    expect([...mounted].sort()).toEqual([...inRoutes].sort())
  })

  it('every referenced request/response schema exists; every scope resource has routes', () => {
    const schemas = doc.components.schemas
    for (const r of V1_ROUTES) {
      expect(schemas[r.response.schema], `${r.method} ${r.path} response ${r.response.schema}`).toBeDefined()
      if (r.request) expect(schemas[r.request], `${r.method} ${r.path} request ${r.request}`).toBeDefined()
      expect(r.summary.length).toBeGreaterThan(5)
    }
    for (const res of SCOPE_RESOURCES) expect(V1_ROUTES.some((r) => r.path.split('/')[1] === res), res).toBe(true)
    expect(doc.info.version).toBe(V1_VERSION)
  })

  it('error envelope enum = the frozen code table; every error status has a response entry', () => {
    const envelope = doc.components.schemas.ErrorEnvelope as { properties: { code: { enum: string[] } } }
    expect(envelope.properties.code.enum.sort()).toEqual(Object.keys(ERROR_CODE_STATUS).sort())
    const op = doc.paths['/exercises'].post as { responses: Record<string, unknown> }
    for (const status of new Set(Object.values(ERROR_CODE_STATUS))) expect(op.responses[String(status)]).toBeDefined()
    expect(op.responses['201']).toBeDefined()
  })

  it('1.4.0: path params that are not ids carry their own schema; the live session and abilities are on the sessions scope', () => {
    type Param = { name: string; in: string; schema: { type: string; format?: string; enum?: string[] } }
    type Op = { parameters: Param[]; 'x-finsksisu': { scope: string } }
    const logSet = doc.paths['/sessions/{id}/rows/{position}/sets/{setNumber}'].put as Op
    const path = Object.fromEntries(logSet.parameters.filter((p) => p.in === 'path').map((p) => [p.name, p.schema]))
    expect(path.id).toMatchObject({ type: 'string', format: 'uuid' })
    expect(path.position).toMatchObject({ type: 'integer' })
    expect(path.setNumber).toMatchObject({ type: 'integer' })
    const metric = doc.paths['/abilities/metrics/{metric}'].put as Op
    expect(metric.parameters.find((p) => p.name === 'metric')!.schema.enum).toEqual(['max_hr_bpm', 'ftp_w', 'threshold_pace_s_per_km', 'vo2max', 'body_weight_kg'])
    expect(metric['x-finsksisu'].scope).toBe('sessions:write')
    expect((doc.paths['/abilities'].get as Op)['x-finsksisu'].scope).toBe('sessions:read')
    expect((doc.paths['/onboarding'].get as Op)['x-finsksisu'].scope).toBe('sessions:read')
    expect(V1_VERSION).toBe('1.4.0')
  })
})
