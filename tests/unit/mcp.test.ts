import { describe, it, expect } from 'vitest'
import { handleMcpMessage, LEGACY_VERSIONS, MODERN_VERSION, RPC, SERVER_INFO, SUPPORTED_VERSIONS, type McpHandlers, type McpHeaders } from '../../server/mcp/protocol'
import { describeTools, mcpTools, portableSchema, ToolInputError } from '../../server/mcp/tools'
import { V1_ROUTES, V1_VERSION } from '../../server/api-v1/openapi'
import { mcpUrlKey, requestCredential } from '../../server/middleware/auth'

const NO_HEADERS: McpHeaders = { protocolVersion: null, method: null, name: null }
const META = { 'io.modelcontextprotocol/protocolVersion': MODERN_VERSION, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} }

function handlers(calls: Array<{ name: string; args: Record<string, unknown> }> = []): McpHandlers {
  return {
    instructions: async () => 'the prompt',
    tools: describeTools,
    callTool: async (name, args) => {
      calls.push({ name, args })
      if (name === 'whoami') return { text: '{"data":{"user_id":"u"}}', isError: false }
      if (name === 'broken') return { text: '{"code":"validation_error"}', isError: true }
      return null
    },
  }
}

const send = (msg: unknown, headers: Partial<McpHeaders> = {}, h = handlers()) => handleMcpMessage(typeof msg === 'string' ? msg : JSON.stringify(msg), { ...NO_HEADERS, ...headers }, h)
type Body = { jsonrpc: string; id?: string | number; result?: Record<string, unknown>; error?: { code: number; message: string; data?: { supported: string[]; requested: string } } }

/**
 * The MCP wire protocol (spec 2026-11-23 §4.7): tools only, stateless, both protocol eras on one
 * endpoint. Pure — the HTTP side is tests/integration/mcp.test.ts.
 */
describe('mcp protocol — the legacy era (initialize handshake)', () => {
  it('initialize echoes a version this server speaks, with the tools capability, who it is and the instructions', async () => {
    for (const version of LEGACY_VERSIONS) {
      const r = await send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: version, capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } } })
      expect(r.status).toBe(200)
      expect(r.body).toEqual({ jsonrpc: '2.0', id: 1, result: { protocolVersion: version, capabilities: { tools: {} }, serverInfo: SERVER_INFO, instructions: 'the prompt' } })
    }
    expect(SERVER_INFO.version).toBe(V1_VERSION)
  })

  it('initialize with a version it does not speak answers its newest legacy version (the client decides)', async () => {
    for (const version of ['2024-11-05', MODERN_VERSION, undefined]) {
      const r = await send({ jsonrpc: '2.0', id: 'a', method: 'initialize', params: { protocolVersion: version } })
      expect((r.body as Body).result!.protocolVersion).toBe('2025-11-25')
    }
  })

  it('a notification is accepted with 202 and no body; so is a client response', async () => {
    expect(await send({ jsonrpc: '2.0', method: 'notifications/initialized' })).toEqual({ status: 202, body: null })
    expect(await send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } })).toEqual({ status: 202, body: null })
    expect(await send({ jsonrpc: '2.0', id: 9, result: {} })).toEqual({ status: 202, body: null })
  })

  it('ping answers an empty result', async () => {
    expect(await send({ jsonrpc: '2.0', id: 2, method: 'ping' })).toEqual({ status: 200, body: { jsonrpc: '2.0', id: 2, result: {} } })
  })

  it('tools/list and tools/call answer without resultType; an unknown method is a JSON-RPC error in a 200', async () => {
    const list = await send({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, { protocolVersion: '2025-06-18' })
    expect(Object.keys((list.body as Body).result!)).toEqual(['tools'])
    const call = await send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'whoami', arguments: {} } })
    expect(call.body).toEqual({ jsonrpc: '2.0', id: 4, result: { content: [{ type: 'text', text: '{"data":{"user_id":"u"}}' }], isError: false } })
    const unknown = await send({ jsonrpc: '2.0', id: 5, method: 'resources/list' })
    expect(unknown).toEqual({ status: 200, body: { jsonrpc: '2.0', id: 5, error: { code: RPC.methodNotFound, message: 'Method not found: resources/list' } } })
  })

  it('an MCP-Protocol-Version header this server does not speak is 400 with the versions it does', async () => {
    const r = await send({ jsonrpc: '2.0', id: 6, method: 'tools/list' }, { protocolVersion: '1900-01-01' })
    expect(r.status).toBe(400)
    expect((r.body as Body).error).toEqual({ code: RPC.unsupportedVersion, message: 'Unsupported protocol version', data: { supported: SUPPORTED_VERSIONS, requested: '1900-01-01' } })
  })
})

describe('mcp protocol — the modern era (2026-07-28, no handshake)', () => {
  const modern = { protocolVersion: MODERN_VERSION }

  it('server/discover: versions, capabilities, instructions, server info; private to the caller', async () => {
    const r = await send({ jsonrpc: '2.0', id: 'd1', method: 'server/discover', params: { _meta: META } }, { ...modern, method: 'server/discover' })
    expect(r.status).toBe(200)
    expect((r.body as Body).result).toEqual({
      resultType: 'complete', supportedVersions: SUPPORTED_VERSIONS, capabilities: { tools: {} }, instructions: 'the prompt',
      ttlMs: 300000, cacheScope: 'private', _meta: { 'io.modelcontextprotocol/serverInfo': SERVER_INFO },
    })
    expect(SUPPORTED_VERSIONS[0]).toBe(MODERN_VERSION)
  })

  it('tools/list and tools/call carry resultType complete', async () => {
    const list = await send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: META } }, modern)
    expect((list.body as Body).result).toMatchObject({ resultType: 'complete', cacheScope: 'public' })
    const calls: Array<{ name: string; args: Record<string, unknown> }> = []
    const call = await send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'whoami', arguments: { a: 1 }, _meta: META } }, { ...modern, method: 'tools/call', name: 'whoami' }, handlers(calls))
    expect((call.body as Body).result).toEqual({ resultType: 'complete', content: [{ type: 'text', text: '{"data":{"user_id":"u"}}' }], isError: false })
    expect(calls).toEqual([{ name: 'whoami', args: { a: 1 } }])
  })

  it('the era is read from the body too: the _meta version alone is enough (no mirrored headers needed)', async () => {
    const r = await send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: META } })
    expect((r.body as Body).result!.resultType).toBe('complete')
  })

  it('a modern request without the _meta version is 400 invalid params; another version is 400 with the supported list', async () => {
    const missing = await send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, modern)
    expect(missing.status).toBe(400)
    expect((missing.body as Body).error!.code).toBe(RPC.invalidParams)
    const discover = await send({ jsonrpc: '2.0', id: 1, method: 'server/discover' })
    expect(discover.status).toBe(400)
    const other = await send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { ...META, 'io.modelcontextprotocol/protocolVersion': '2027-01-01' } } })
    expect(other.status).toBe(400)
    expect((other.body as Body).error).toMatchObject({ code: RPC.unsupportedVersion, data: { requested: '2027-01-01', supported: SUPPORTED_VERSIONS } })
  })

  it('a mirrored header that disagrees with the body is 400 header mismatch', async () => {
    const version = await send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: META } }, { protocolVersion: '2025-11-25' })
    const method = await send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: META } }, { ...modern, method: 'tools/call' })
    const name = await send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'whoami', _meta: META } }, { ...modern, name: 'other' })
    for (const r of [version, method, name]) {
      expect(r.status).toBe(400)
      expect((r.body as Body).error!.code).toBe(RPC.headerMismatch)
    }
    const encoded = await send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'whoami', _meta: META } }, { ...modern, name: `=?base64?${btoa('whoami')}?=` })
    expect(encoded.status).toBe(200)
  })

  it('an unknown method is 404 method not found — ping and initialize-less legacy methods included', async () => {
    const r = await send({ jsonrpc: '2.0', id: 1, method: 'ping', params: { _meta: META } }, modern)
    expect(r).toEqual({ status: 404, body: { jsonrpc: '2.0', id: 1, error: { code: RPC.methodNotFound, message: 'Method not found: ping' } } })
  })
})

describe('mcp protocol — both eras', () => {
  it('a body that is not JSON, a batch and a non-JSON-RPC object are 400', async () => {
    expect(((await send('{nope')).body as Body).error!.code).toBe(RPC.parseError)
    const batch = await send([{ jsonrpc: '2.0', id: 1, method: 'ping' }])
    expect(batch.status).toBe(400)
    expect((batch.body as Body).error!.code).toBe(RPC.invalidRequest)
    expect((await send({ id: 1, method: 'ping' })).status).toBe(400)
    expect((await send({ jsonrpc: '2.0', id: null, method: 'ping' })).status).toBe(400)
  })

  it('tools/call: an unknown tool and malformed arguments are protocol errors; a failed call is a result with isError', async () => {
    const unknown = await send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'nope' } })
    expect((unknown.body as Body).error).toEqual({ code: RPC.invalidParams, message: 'Unknown tool: nope' })
    const noName = await send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {} })
    expect((noName.body as Body).error!.code).toBe(RPC.invalidParams)
    const badArgs = await send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'whoami', arguments: [1] } })
    expect((badArgs.body as Body).error!.code).toBe(RPC.invalidParams)
    const failed = await send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'broken' } })
    expect((failed.body as Body).result).toEqual({ content: [{ type: 'text', text: '{"code":"validation_error"}' }], isError: true })
  })
})

describe('mcp tools — a facade over V1_ROUTES', () => {
  const tools = mcpTools()
  const byName = (name: string) => tools.find((t) => t.name === name)!

  it('every tool has a unique header-safe name, a title, a description, the hints and an object schema', () => {
    expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length)
    for (const t of tools) {
      expect(t.name).toMatch(/^[a-z][a-z0-9_]{1,63}$/)
      expect(t.title.length).toBeGreaterThan(3)
      expect(t.description.length).toBeGreaterThan(40)
      expect(t.inputSchema.type).toBe('object')
      expect(t.annotations).toMatchObject({ title: t.title, openWorldHint: false })
      for (const key of ['readOnlyHint', 'destructiveHint', 'idempotentHint'] as const) expect(typeof t.annotations[key]).toBe('boolean')
    }
    expect(tools.at(-1)!.name).toBe('api_request')
  })

  it('every curated tool turns into a request of the inventory — same method, same path', () => {
    const sample: Record<string, unknown> = {
      metric: 'ftp_w', exercise_id: 'E', result_id: 'R', profile_id: 'RP', workout_id: 'W', program_id: 'P', assignment_id: 'A', session_id: 'S', position: 0, set_number: 1, user_id: 'U', post_id: 'PO', comment_id: 'C', lang: 'fi', zone: 2, group: 'A',
    }
    for (const t of tools.filter((x) => x.name !== 'api_request')) {
      const call = t.toCall(sample)
      const hit = V1_ROUTES.some((r) => r.method.toUpperCase() === call.method && new RegExp(`^${r.path.replace(/:[A-Za-z0-9_]+/g, '[^/]+')}$`).test(call.path))
      expect(hit, `${t.name} → ${call.method} ${call.path}`).toBe(true)
      expect(t.annotations.readOnlyHint, t.name).toBe(call.method === 'GET')
    }
  })

  it('the spec\'s tool set is there', () => {
    for (const name of [
      'whoami', 'get_guide', 'get_onboarding', 'get_abilities', 'set_ability', 'set_exercise_max', 'search_exercises', 'add_exercise',
      'list_workouts', 'get_workout', 'create_workout', 'replace_workout_rows', 'list_programs', 'get_program', 'create_program',
      'replace_program_days', 'set_program_visibility', 'explore_programs', 'follow_program', 'list_assignments', 'get_plan',
      'list_sessions', 'get_session', 'import_session', 'start_session', 'log_set', 'complete_session', 'api_request',
    ]) expect(byName(name), name).toBeDefined()
  })

  it('the people and profile tools (1.7.0 social part 3) mirror their v1 routes', () => {
    for (const name of ['search_people', 'get_person', 'follow_person', 'unfollow_person', 'list_notifications', 'mark_notifications_read', 'accept_follow_request', 'decline_follow_request', 'list_followers', 'list_following', 'remove_follower', 'get_profile', 'update_profile']) expect(byName(name), name).toBeDefined()
    expect(byName('remove_follower').toCall({ user_id: 'U' })).toMatchObject({ method: 'DELETE', path: '/followers/U' })
    expect(byName('list_followers').toCall({ status: 'pending' })).toMatchObject({ method: 'GET', path: '/followers', query: { status: 'pending' } })
    expect(byName('update_profile').toCall({ bio: 'Skidåkare' })).toMatchObject({ method: 'PATCH', path: '/profile', body: { bio: 'Skidåkare' } })
    expect(Object.keys(byName('update_profile').inputSchema.properties as object)).toEqual(expect.arrayContaining(['display_name', 'locale', 'bio']))
    expect(byName('mark_notifications_read').toCall({})).toMatchObject({ method: 'POST', path: '/notifications/read' })
  })

  it('the feed tools (1.7.0 social part 4) mirror their v1 routes', () => {
    for (const name of ['get_feed', 'get_person_posts', 'get_post', 'like_post', 'unlike_post', 'list_likes', 'list_comments', 'comment_on_post', 'delete_comment']) expect(byName(name), name).toBeDefined()
    const comment = byName('comment_on_post')
    expect(comment.inputSchema.required).toEqual(expect.arrayContaining(['post_id', 'body']))
    expect(byName('delete_comment').toCall({ post_id: 'P', comment_id: 'C' })).toMatchObject({ method: 'DELETE', path: '/posts/P/comments/C' })
    expect(byName('get_feed').toCall({ cursor: 'abc' })).toMatchObject({ method: 'GET', path: '/feed', query: { cursor: 'abc' } })
  })

  it('the free-post tools (1.7.0, a post without a workout) create, change and delete through the v1 routes', () => {
    const create = byName('create_post')
    expect(create.inputSchema.required).toEqual(['description'])
    // text only — the draft / media flow is the app's (and the raw API's)
    expect(Object.keys(create.inputSchema.properties as object).sort()).toEqual(['description', 'idempotency_key'])
    expect(create.toCall({ description: 'Hej', idempotency_key: 'k1' })).toEqual({ method: 'POST', path: '/posts', query: {}, body: { description: 'Hej' }, idempotencyKey: 'k1' })
    expect(byName('edit_post').toCall({ post_id: 'P', description: 'Ny' })).toMatchObject({ method: 'PATCH', path: '/posts/P', body: { description: 'Ny' } })
    // the text and/or the media it keeps, in order (one left out is deleted)
    expect(byName('edit_post').inputSchema.required).toEqual(['post_id'])
    expect(Object.keys(byName('edit_post').inputSchema.properties as object)).toEqual(expect.arrayContaining(['description', 'media']))
    expect(byName('edit_post').toCall({ post_id: 'P', media: ['M2', 'M1'] })).toMatchObject({ method: 'PATCH', path: '/posts/P', body: { media: ['M2', 'M1'] } })
    expect(byName('delete_post').toCall({ post_id: 'P' })).toMatchObject({ method: 'DELETE', path: '/posts/P' })
    expect(byName('delete_post').annotations?.destructiveHint).toBe(true)
  })

  it('path arguments are required and named for what they are; query and body arguments come from the route', () => {
    const logSet = byName('log_set')
    expect(logSet.inputSchema.required).toEqual(['session_id', 'position', 'set_number'])
    const props = logSet.inputSchema.properties as Record<string, { type?: unknown }>
    expect(props.position!.type).toBe('integer')
    expect(Object.keys(props)).toEqual(expect.arrayContaining(['reps', 'weight_kg', 'time_s', 'distance_m', 'rpe', 'rir', 'skipped', 'idempotency_key']))
    expect(logSet.toCall({ session_id: 'S', position: 2, set_number: 3, weight_kg: 100, reps: 4, idempotency_key: 'k1' }))
      .toEqual({ method: 'PUT', path: '/sessions/S/rows/2/sets/3', query: { view: 'compact' }, body: { weight_kg: 100, reps: 4 }, idempotencyKey: 'k1' })
    // the live-session writes ask for the short answer themselves — it is not an argument
    expect(props.view).toBeUndefined()
    for (const name of ['remove_set_log', 'complete_session', 'abandon_session']) expect(byName(name).toCall({ session_id: 'S', position: 0, set_number: 1 }).query, name).toEqual({ view: 'compact' })
    expect(byName('start_session').toCall({ workout_id: 'W' }).query).toEqual({})
    expect(byName('correct_session').toCall({ session_id: 'S' })).toMatchObject({ method: 'POST', path: '/sessions/S/correct', query: {} })
    expect(logSet.toCall({ session_id: 'S', position: 0, set_number: 1 }).body).toEqual({}) // done as prescribed

    const search = byName('search_exercises')
    expect(search.toCall({ q: 'knäböj', limit: 5 })).toEqual({ method: 'GET', path: '/exercises', query: { q: 'knäböj', limit: '5' } })
    expect(byName('list_sessions').inputSchema.properties).not.toHaveProperty('athlete_user_id')
    expect(byName('whoami').inputSchema).toEqual({ type: 'object', properties: {}, additionalProperties: false })
    expect(byName('get_guide').inputSchema).toEqual({ type: 'object', properties: {}, additionalProperties: false }) // `via` is fixed, not an argument
    expect(byName('get_guide').toCall({ via: 'http' })).toEqual({ method: 'GET', path: '/prompt', query: { via: 'mcp' } })
    expect(byName('set_program_visibility').toCall({ program_id: 'P', visibility: 'public', name: 'ignored' })).toEqual({ method: 'PATCH', path: '/programs/P', query: {}, body: { visibility: 'public' } })
    expect(byName('create_workout').inputSchema.required).toEqual(['name'])
  })

  it('input schemas use one type per schema: "T or null" is anyOf, never a type array (same contract, readable by every client)', () => {
    expect(portableSchema({ type: ['string', 'null'], maxLength: 80, description: 'A label.' })).toEqual({ anyOf: [{ type: 'string', maxLength: 80 }, { type: 'null' }], description: 'A label.' })
    expect(portableSchema({ type: 'object', properties: { a: { type: 'array', items: { type: ['integer', 'null'], minimum: 0 } } }, required: ['a'] }))
      .toEqual({ type: 'object', properties: { a: { type: 'array', items: { anyOf: [{ type: 'integer', minimum: 0 }, { type: 'null' }] } } }, required: ['a'] })
    const typeArrays: string[] = []
    const walk = (node: unknown, at: string) => {
      if (Array.isArray(node)) return node.forEach((n, i) => walk(n, `${at}[${i}]`))
      if (!node || typeof node !== 'object') return
      if (Array.isArray((node as { type?: unknown }).type)) typeArrays.push(at)
      for (const [k, v] of Object.entries(node)) walk(v, `${at}.${k}`)
    }
    for (const t of tools) walk(t.inputSchema, t.name)
    expect(typeArrays).toEqual([])
    // a nullable field is still nullable: the session notes
    const notes = (byName('complete_session').inputSchema.properties as Record<string, { anyOf?: Array<{ type: string }> }>).athlete_notes!
    expect(notes.anyOf!.map((b) => b.type)).toEqual(['string', 'null'])
  })

  it('a missing path argument is a tool input error', () => {
    expect(() => byName('get_workout').toCall({})).toThrow(ToolInputError)
    expect(() => byName('log_set').toCall({ session_id: 'S', position: 1.5, set_number: 1 })).toThrow(ToolInputError)
  })

  it('api_request: any method and path under /api/v1, with query and body', () => {
    const api = byName('api_request')
    expect(api.toCall({ method: 'post', path: '/assignments/A/cancel' })).toEqual({ method: 'POST', path: '/assignments/A/cancel', query: {} })
    expect(api.toCall({ method: 'GET', path: '/workouts', query: { limit: 20, q: 'ben' }, body: { ignored: true } })).toEqual({ method: 'GET', path: '/workouts', query: { limit: '20', q: 'ben' } })
    expect(api.toCall({ method: 'PATCH', path: '/workouts/W', body: { name: 'Ben B' } }).body).toEqual({ name: 'Ben B' })
    expect(() => api.toCall({ method: 'TRACE', path: '/me' })).toThrow(ToolInputError)
    expect(() => api.toCall({ method: 'GET', path: 'me' })).toThrow(ToolInputError)
    expect(() => api.toCall({ method: 'GET', path: '/me', query: 'x=1' })).toThrow(ToolInputError)
  })
})

describe('the key in the MCP URL', () => {
  it('only /api/v1/mcp/<one segment> carries a key', () => {
    expect(mcpUrlKey('/api/v1/mcp/fs_live_abc-DEF_1')).toBe('fs_live_abc-DEF_1')
    expect(mcpUrlKey('/api/v1/mcp/fs_live_abc-DEF_1/')).toBe('fs_live_abc-DEF_1') // pasted with a slash at the end
    for (const p of ['/api/v1/mcp', '/api/v1/mcp/', '/api/v1/mcp//', '/api/v1/mcp/a/b', '/api/v1/mcp/a/b/', '/api/v1/mcp/a//', '/api/v1/mcpx/fs_live_a', '/api/v1/workouts/fs_live_a', '/api/mcp/fs_live_a']) expect(mcpUrlKey(p), p).toBeNull()
  })

  it('the URL key wins on that path; everywhere else it is the bearer header or nothing', () => {
    expect(requestCredential('/api/v1/mcp/fs_live_a', 'Bearer other')).toEqual({ token: 'fs_live_a', viaUrl: true })
    expect(requestCredential('/api/v1/mcp', 'Bearer fs_live_b')).toEqual({ token: 'fs_live_b', viaUrl: false })
    expect(requestCredential('/api/v1/mcp', undefined)).toBeNull()
    expect(requestCredential('/api/v1/me', 'Basic abc')).toBeNull()
    expect(requestCredential('/api/v1/me', 'Bearer   ')).toBeNull()
  })
})

/** 1.12.0 — the API description in parts, and the compact exercise list, as tools. */
describe('mcp tools — 1.12.0', () => {
  const tool = (name: string) => mcpTools().find((t) => t.name === name)!
  it('get_api_description is GET /openapi.json with view, tag and path', () => {
    const t = tool('get_api_description')
    expect(Object.keys((t.inputSchema as { properties: object }).properties).sort()).toEqual(['path', 'tag', 'view'])
    expect(t.toCall({ view: 'index' })).toEqual({ method: 'GET', path: '/openapi.json', query: { view: 'index' } })
    expect(t.toCall({ tag: 'sessions' })).toMatchObject({ query: { tag: 'sessions' } })
  })
  it('search_exercises takes view, lang and has_video, and sends nothing extra by default', () => {
    const t = tool('search_exercises')
    const props = Object.keys((t.inputSchema as { properties: object }).properties)
    for (const p of ['view', 'lang', 'has_video']) expect(props).toContain(p)
    expect(t.toCall({})).toEqual({ method: 'GET', path: '/exercises', query: {} })
    expect(t.toCall({ view: 'compact', lang: 'en', has_video: 'false' })).toMatchObject({ query: { view: 'compact', lang: 'en', has_video: 'false' } })
  })
  it('a missing argument says what to give', () => {
    expect(() => tool('get_workout').toCall({})).toThrow(/^Missing argument: workout_id\. Give it: The workout\./)
  })
})

/** 1.17.0 — an AI builds a superset from the tool's own text, and the new tools. */
describe('mcp tools — 1.17.0', () => {
  const tool = (name: string) => mcpTools().find((t) => t.name === name)!

  it('no tool schema points at something the client does not have: every $ref is written out', () => {
    for (const t of mcpTools()) expect(JSON.stringify(t.inputSchema), t.name).not.toContain('$ref')
    for (const name of ['create_workout', 'replace_workout_rows']) {
      const blocks = (tool(name).inputSchema.properties as Record<string, { additionalProperties: { anyOf: Array<{ type: string; properties?: object }> } }>).blocks!
      const [block, none] = blocks.additionalProperties.anyOf
      expect(Object.keys(block!.properties!)).toEqual(expect.arrayContaining(['format', 'time_cap_s', 'duration_s', 'every_s', 'windows', 'rest_s']))
      expect(none).toEqual({ type: 'null' }) // { "A": null } = an ordinary superset again
    }
  })

  it('create_workout and replace_workout_rows show a superset, free rests and how to check the result — in a short text', () => {
    for (const name of ['create_workout', 'replace_workout_rows']) {
      const text = tool(name).description
      for (const needle of ['superset_group', '"rest_s": 0', '"rest_s": 60', '"rest_s": 300', 'coach.plays', 'coach.warnings']) expect(text, `${name}: ${needle}`).toContain(needle)
      expect(text.length, name).toBeLessThan(2000)
    }
    type Props = Record<string, { items: { properties: Record<string, { description?: string; anyOf?: unknown; properties?: Record<string, { description?: string }> }> } }>
    const row = (tool('create_workout').inputSchema.properties as Props).rows!.items.properties
    expect(row.superset_group!.description).toContain('exactly the same')
    expect(row.prescription!.properties!.rest_s!.description).toContain('straight on')
  })

  it('restart_session and the favourite programs are the v1 routes', () => {
    expect(tool('restart_session').toCall({ session_id: 'S', idempotency_key: 'k' })).toEqual({ method: 'POST', path: '/sessions/S/restart', query: {}, idempotencyKey: 'k' })
    expect(tool('restart_session').annotations.destructiveHint).toBe(true)
    expect(tool('list_favorite_programs').toCall({ limit: 10 })).toEqual({ method: 'GET', path: '/favorites/programs', query: { limit: '10' } })
    expect(tool('favorite_program').toCall({ program_id: 'P' })).toEqual({ method: 'PUT', path: '/favorites/programs/P', query: {} })
    expect(tool('unfavorite_program').toCall({ program_id: 'P' })).toEqual({ method: 'DELETE', path: '/favorites/programs/P', query: {} })
  })

  it('the texts say what really happens', () => {
    expect(tool('replace_program_days').description).toContain('their own copy') // a follower of a public program never gets the change
    expect(tool('remove_exercise_max').description).not.toContain('is used instead')
    expect(tool('restore_session').description).toContain('in progress')
    expect(tool('follow_program').description).toContain('paused_assignments')
    expect(tool('start_session').description).toContain('plan_item_id')
  })
})
