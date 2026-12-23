import { describe, it, expect } from 'vitest'
import { buildOpenApiDocument, buildOpenApiIndex, honoPathToOpenApi, normalizeDocPath, oneLine, openApiPart, tagOf, V1_ROUTES, V1_VERSION } from '../../server/api-v1/openapi'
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
    expect(V1_VERSION).toBe('1.17.0')
  })

  it('1.17.0: starting over and the favourite programs sit on their neighbours\' scopes; plays, pauses and open sessions are described', () => {
    type Op = { 'x-finsksisu': { scope: string } }
    expect((doc.paths['/sessions/{id}/restart'].post as Op)['x-finsksisu'].scope).toBe('sessions:write')
    expect((doc.paths['/favorites/programs'].get as Op)['x-finsksisu'].scope).toBe('workouts:read')
    expect((doc.paths['/favorites/programs/{id}'].put as Op)['x-finsksisu'].scope).toBe('workouts:write')
    expect((doc.paths['/favorites/programs/{id}'].delete as Op)['x-finsksisu'].scope).toBe('workouts:write')
    const props = (name: string) => Object.keys((doc.components.schemas[name] as { properties: object }).properties)
    expect(props('CoachScript')).toContain('plays')
    expect(props('Assignment')).toEqual(expect.arrayContaining(['paused_at', 'paused_assignments', 'open_session_id']))
    expect(props('Followed')).toEqual(['program_id', 'assignment_id', 'paused_assignments'])
    expect(props('ProgramFavorite')).toEqual(['program_id', 'created_at', 'own', 'program'])
    const exercises = (doc.components.schemas.Abilities as { properties: { exercises: { items: { properties: Record<string, { properties?: Record<string, { enum?: string[] }> }> } } } }).properties.exercises.items.properties
    expect(exercises.in_use_one_rm_kg).toBeDefined()
    expect(exercises.suggestion!.properties!.reason!.enum).toEqual(['logged_more', 'no_max_yet'])
  })

  it('a nullable enum allows null: an answer with `guide.level: null` or `progress[].outcome: null` passes its own schema', () => {
    // every "type: [x, 'null']" with an enum, anywhere in the components, lists null
    const offenders: string[] = []
    const walk = (node: unknown, at: string) => {
      if (Array.isArray(node)) { node.forEach((n, i) => walk(n, `${at}[${i}]`)); return }
      if (!node || typeof node !== 'object') return
      const s = node as { type?: unknown; enum?: unknown[] }
      if (Array.isArray(s.type) && s.type.includes('null') && Array.isArray(s.enum) && !s.enum.includes(null)) offenders.push(at)
      for (const [k, v] of Object.entries(node)) walk(v, `${at}.${k}`)
    }
    walk(doc.components.schemas, 'schemas')
    expect(offenders).toEqual([])
    type Props = { properties: Record<string, { type: unknown; enum: unknown[] }> }
    const guide = (doc.components.schemas.CoachStep as { properties: { guide: Props } }).properties.guide
    expect(guide.properties.level).toMatchObject({ type: ['string', 'null'], enum: ['very_easy', 'easy', 'moderate', 'hard', 'max', null] })
    const progress = (doc.components.schemas.Session as { properties: { progress: { items: Props } } }).properties.progress.items
    expect(progress.properties.outcome!.enum).toContain(null)
  })

  it('a route that accepts no body says so; a partial update requires nothing; the compact view is declared', () => {
    type Op = { requestBody?: { required: boolean; content: Record<string, { schema: { $ref: string } }> }; parameters: Array<{ name: string; in: string; schema: { enum?: string[] } }>; responses: Record<string, { content: Record<string, { schema: { properties: { data: unknown } } }> }> }
    const logSet = doc.paths['/sessions/{id}/rows/{position}/sets/{setNumber}'].put as Op
    const complete = doc.paths['/sessions/{id}/complete'].post as Op
    expect([logSet.requestBody?.required, complete.requestBody?.required]).toEqual([false, false])
    expect((doc.paths['/workouts'].post as Op).requestBody?.required).toBe(true)
    expect((doc.paths['/sessions/start'].post as Op).requestBody?.required).toBe(true)

    const patch = doc.paths['/exercises/{id}'].patch as Op
    expect(patch.requestBody?.content['application/json']!.schema.$ref).toBe('#/components/schemas/ExercisePatch')
    const schemas = doc.components.schemas as Record<string, { properties: Record<string, unknown>; required?: string[] }>
    expect(schemas.ExercisePatch!.required).toBeUndefined()
    expect(Object.keys(schemas.ExercisePatch!.properties)).toEqual(Object.keys(schemas.ExerciseInput!.properties))
    expect(schemas.ExerciseInput!.required).toEqual(['name'])

    for (const op of [logSet, doc.paths['/sessions/{id}/rows/{position}/sets/{setNumber}'].delete as Op, complete, doc.paths['/sessions/{id}/abandon'].post as Op]) {
      expect(op.parameters.find((p) => p.name === 'view')?.schema.enum).toEqual(['full', 'compact'])
      expect(op.responses['200']!.content['application/json']!.schema.properties.data).toEqual({ anyOf: [{ $ref: '#/components/schemas/Session' }, { $ref: '#/components/schemas/SessionCompact' }] })
    }
    expect(schemas.SessionCompact).toBeDefined()
  })
})

/** 1.12.0 — the document in parts: an index, one tag, one path; each small and self-contained. */
describe('api-v1 OpenAPI in parts', () => {
  const doc = buildOpenApiDocument('https://finsksisu.app')
  const PART_MAX = 140_000 // TOOL_RESULT_MAX_CHARS (server/mcp/routes.ts) — one MCP answer

  function danglingRefs(part: Record<string, unknown>): string[] {
    const schemas = (part.components as { schemas: Record<string, unknown> }).schemas
    return [...JSON.stringify(part).matchAll(/"#\/components\/schemas\/([A-Za-z0-9_]+)"/g)].map((m) => m[1]!).filter((n) => !(n in schemas))
  }

  it('the whole document is larger than one MCP answer — which is why the parts exist', () => {
    expect(JSON.stringify(doc).length).toBeGreaterThan(PART_MAX)
  })

  it('the index lists every route once, with a one-line summary, and is small', () => {
    const index = buildOpenApiIndex()
    const listed = index.tags.flatMap((t) => t.endpoints.map((e) => `${e.method.toLowerCase()} ${e.path}`))
    expect(listed.sort()).toEqual(V1_ROUTES.map((r) => `${r.method} ${honoPathToOpenApi(r.path)}`).sort())
    for (const e of index.tags.flatMap((t) => t.endpoints)) expect(e.summary.length).toBeLessThanOrEqual(140)
    expect(JSON.stringify(index).length).toBeLessThan(PART_MAX / 4)
  })

  it('every tag part holds only its own paths, resolves every $ref and fits in one MCP answer', () => {
    const tags = [...new Set(Object.keys(doc.paths as object).map(tagOf))]
    for (const tag of tags) {
      const part = openApiPart(doc, { tag })
      expect(part.ok, tag).toBe(true)
      if (!part.ok) continue
      expect(Object.keys(part.document.paths as object).every((p) => tagOf(p) === tag), tag).toBe(true)
      expect(danglingRefs(part.document), tag).toEqual([])
      expect(JSON.stringify(part.document).length, tag).toBeLessThan(PART_MAX)
    }
  })

  it('a path part takes the path as written in the document or as a route (:id), and only that path', () => {
    for (const raw of ['/sessions/{id}/complete', '/sessions/:id/complete', 'sessions/{id}/complete/']) {
      const part = openApiPart(doc, { path: raw })
      expect(part.ok, raw).toBe(true)
      if (part.ok) expect(Object.keys(part.document.paths as object)).toEqual(['/sessions/{id}/complete'])
    }
    expect(normalizeDocPath('/exercises/:id/media/:kind')).toBe('/exercises/{id}/media/{kind}')
  })

  it('an unknown tag or path is refused with what exists', () => {
    const tag = openApiPart(doc, { tag: 'nope' })
    expect(tag).toMatchObject({ ok: false, error: 'invalid_tag' })
    if (!tag.ok) expect(tag.message).toContain('sessions')
    expect(openApiPart(doc, { path: '/nope' })).toMatchObject({ ok: false, error: 'invalid_path' })
    expect(openApiPart(doc, { tag: 'workouts', path: '/sessions/{id}' })).toMatchObject({ ok: false, error: 'invalid_path' })
  })

  it('oneLine keeps the first sentence and caps it', () => {
    expect(oneLine('Read one exercise. More words.')).toBe('Read one exercise.')
    expect(oneLine('x'.repeat(300)).length).toBe(140)
  })
})
