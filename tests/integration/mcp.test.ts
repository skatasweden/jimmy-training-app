import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { SELF } from 'cloudflare:test'
import { admin, api, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'
import { V1_VERSION } from '../../server/api-v1/openapi'

const MCP = 'http://app.local/api/v1/mcp'
const MODERN = '2026-07-28'
const META = { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} }

interface Rpc<T = Record<string, unknown>> { jsonrpc: '2.0'; id?: number | string; result?: T; error?: { code: number; message: string; data?: unknown } }
interface ToolResult { content: Array<{ type: string; text: string }>; isError: boolean; resultType?: string }
interface Tool { name: string; title: string; description: string; inputSchema: { type: string; properties: Record<string, unknown>; required?: string[] }; annotations: { readOnlyHint: boolean } }

/** One JSON-RPC message, as an MCP client sends it: a POST with the key in the header. */
async function rpc(key: string | null, message: unknown, headers: Record<string, string> = {}, url = MCP): Promise<Response> {
  const h: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers }
  if (key) h.Authorization = `Bearer ${key}`
  return SELF.fetch(url, { method: 'POST', headers: h, body: typeof message === 'string' ? message : JSON.stringify(message) })
}

let nextId = 1
/** tools/call in the legacy era → the parsed API answer the tool returned. */
async function call<T = unknown>(key: string, name: string, args: Record<string, unknown> = {}): Promise<{ isError: boolean; body: T; raw: string }> {
  const res = await rpc(key, { jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } })
  expect(res.status, name).toBe(200)
  const { result, error } = (await res.json()) as Rpc<ToolResult>
  expect(error, `${name}: ${JSON.stringify(error)}`).toBeUndefined()
  const text = result!.content[0]!.text
  let body: unknown = text
  try { body = JSON.parse(text) } catch { /* plain text */ }
  return { isError: result!.isError, body: body as T, raw: text }
}

/**
 * The MCP endpoint (spec 2026-11-23 §4.7) with real JSON-RPC messages through the real Worker
 * entry: the handshake, the tool list, tool calls that become /api/v1 requests, the key in the
 * header and in the URL, and the answers an MCP client depends on (status codes, no OAuth).
 */
describe('/api/v1/mcp — Claude as a connector', () => {
  let erik: TestUser
  let space: string
  let key: string, keyId: string, readKey: string
  let exerciseId: string
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    erik = await createTestUser('mcp-erik', 'Erik')
    space = (await (await api('POST', '/api/user/personal-org', erik.token)).json() as { org: { id: string } }).org.id
    const mint = async (scopes: string[]) => (await (await api('POST', `/api/api-keys/${space}`, erik.token, { label: scopes.join(' '), scopes })).json()) as { key: string; record: { id: string } }
    const full = await mint(['read', 'write'])
    key = full.key
    keyId = full.record.id
    readKey = (await mint(['read'])).key
  })
  afterAll(async () => {
    await deleteOrg(space)
    await deleteTestUser(erik.id)
  })

  // ── the handshake (legacy era — what a client that starts with initialize gets) ──
  it('initialize → the negotiated version, the tools capability, who the server is and the integration prompt as instructions', async () => {
    const res = await rpc(key, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '0.1.0' } } })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/json')
    expect(res.headers.get('mcp-session-id')).toBeNull() // stateless: no session is minted
    const { id, result } = (await res.json()) as Rpc<{ protocolVersion: string; capabilities: unknown; serverInfo: { name: string; version: string }; instructions: string }>
    expect(id).toBe(1)
    expect(result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'finsksisu', version: V1_VERSION } })
    // the short form of the integration prompt — a client may cut instructions at 4 096 characters
    expect(result!.instructions.length).toBeLessThan(4096)
    expect(result!.instructions).toContain('("Erik")') // the caller's own space
    expect(result!.instructions).toContain('Write for everybody, resolve per person')
    expect(result!.instructions).toContain('get_guide')
    expect(result!.instructions).not.toContain(key)
  })

  it('a notification is 202 with an empty body', async () => {
    const res = await rpc(key, { jsonrpc: '2.0', method: 'notifications/initialized' })
    expect(res.status).toBe(202)
    expect(await res.text()).toBe('')
  })

  it('ping → {}; an unknown method → JSON-RPC method not found; a broken body → parse error', async () => {
    expect(await (await rpc(key, { jsonrpc: '2.0', id: 2, method: 'ping' })).json()).toEqual({ jsonrpc: '2.0', id: 2, result: {} })
    const unknown = await rpc(key, { jsonrpc: '2.0', id: 3, method: 'resources/list' })
    expect(unknown.status).toBe(200)
    expect(await unknown.json()).toEqual({ jsonrpc: '2.0', id: 3, error: { code: -32601, message: 'Method not found: resources/list' } })
    const broken = await rpc(key, '{"jsonrpc":')
    expect(broken.status).toBe(400)
    expect(((await broken.json()) as Rpc).error!.code).toBe(-32700)
  })

  it('GET and DELETE are 405 (no stream to open, no session to end)', async () => {
    for (const method of ['GET', 'DELETE']) {
      const res = await SELF.fetch(MCP, { method, headers: { Authorization: `Bearer ${key}`, Accept: 'text/event-stream' } })
      expect(res.status, method).toBe(405)
      expect(res.headers.get('allow')).toBe('POST')
    }
  })

  // ── tools ──
  it('tools/list → the curated tools plus api_request, each with a JSON Schema object for its input', async () => {
    const res = await rpc(key, { jsonrpc: '2.0', id: 4, method: 'tools/list' }, { 'MCP-Protocol-Version': '2025-06-18' })
    const { result } = (await res.json()) as Rpc<{ tools: Tool[] }>
    const names = result!.tools.map((t) => t.name)
    for (const n of ['whoami', 'get_guide', 'get_onboarding', 'get_abilities', 'set_ability', 'create_workout', 'start_session', 'log_set', 'complete_session', 'api_request']) expect(names, n).toContain(n)
    for (const t of result!.tools) expect(t.inputSchema.type, t.name).toBe('object')
    const setAbility = result!.tools.find((t) => t.name === 'set_ability')!
    expect(setAbility.inputSchema.required).toEqual(['metric', 'value'])
    expect(setAbility.annotations.readOnlyHint).toBe(false)
  })

  it('tools/call — a read tool: whoami is GET /me for the key owner', async () => {
    const me = await call<{ data: { user_id: string; role: string; organization: { id: string }; auth: string } }>(key, 'whoami')
    expect(me.isError).toBe(false)
    expect(me.body.data).toMatchObject({ user_id: erik.id, role: 'owner', organization: { id: space }, auth: 'api' })
  })

  it('tools/call — a write tool: set_ability writes the ability and answers the person\'s zones', async () => {
    const res = await call<{ data: { metrics: { ftp_w: { value: number } | null }; zones: Array<{ watts: { min: number; max: number } | null }> } }>(key, 'set_ability', { metric: 'ftp_w', value: 250 })
    expect(res.isError).toBe(false)
    expect(res.body.data.metrics.ftp_w?.value).toBe(250)
    expect(res.body.data.zones[3]!.watts).toEqual({ min: 228, max: 263 })
    // the app sees it at once — the same row, the same engine
    const inApp = (await (await api('GET', `/api/abilities/${space}`, erik.token)).json()) as { metrics: { ftp_w: { value: number } } }
    expect(inApp.metrics.ftp_w.value).toBe(250)
  })

  it('tools/call — the generic tool: api_request reaches any /api/v1 route, with query and body', async () => {
    const created = await call<{ data: { id: string; name: string } }>(key, 'api_request', { method: 'POST', path: '/exercises', body: { name: `Löpning ${stamp}`, movement_pattern: 'locomotion', load_type: 'time' } })
    expect(created.isError).toBe(false)
    exerciseId = created.body.data.id
    const found = await call<{ data: Array<{ id: string }>; pagination: { limit: number } }>(key, 'api_request', { method: 'GET', path: '/exercises', query: { q: stamp, limit: 5 } })
    expect(found.body.data.map((e) => e.id)).toEqual([exerciseId])
    expect(found.body.pagination.limit).toBe(5)
    const prompt = await call<string>(key, 'api_request', { method: 'GET', path: '/prompt' })
    expect(prompt.raw).toContain('Authorization: Bearer fs_live_...') // text/plain passes through as text
  })

  it('get_guide is the full integration prompt, worded for a reader with tools, with every endpoint in it', async () => {
    const guide = await call<string>(key, 'get_guide')
    expect(guide.isError).toBe(false)
    expect(guide.raw.startsWith('You are connected to Finsk Sisu, a training app, as an MCP server.')).toBe(true)
    for (const needle of [space, 'Write for everybody, resolve per person', '## Every endpoint', '`POST /sessions/start`', '`DELETE /favorites/{id}`']) expect(guide.raw).toContain(needle)
    expect(guide.raw).not.toContain('Authorization: Bearer')
  })

  it('an answer too large for one tool result is refused with how to ask for less (the whole OpenAPI document)', async () => {
    const res = await call<string>(key, 'api_request', { method: 'GET', path: '/openapi.json' })
    expect(res.isError).toBe(true)
    expect(res.raw).toContain('too large for one tool result')
  })

  it('1.12.0 — get_api_description reads the API description in parts, each small enough for one answer', async () => {
    const index = await call<{ tags: Array<{ name: string; endpoints: unknown[] }> }>(key, 'get_api_description', { view: 'index' })
    expect(index.isError).toBe(false)
    expect(index.body.tags.map((t) => t.name)).toContain('sessions')
    const part = await call<{ paths: Record<string, unknown> }>(key, 'get_api_description', { tag: 'sessions' })
    expect(part.isError).toBe(false)
    expect(Object.keys(part.body.paths).every((p) => p.startsWith('/sessions'))).toBe(true)
    const one = await call<{ paths: Record<string, unknown> }>(key, 'get_api_description', { path: '/sessions/{id}/complete' })
    expect(Object.keys(one.body.paths)).toEqual(['/sessions/{id}/complete'])
    const bad = await call<{ code: string; details: { reason: string }; hint: string }>(key, 'get_api_description', { tag: 'nope' })
    expect(bad).toMatchObject({ isError: true, body: { code: 'validation_error', details: { reason: 'invalid_tag' } } })
    expect(bad.body.hint).toContain('view=index')
  })

  it('1.12.0 — search_exercises in the compact view: id, name, type and equipment only', async () => {
    const res = await call<{ data: Array<Record<string, unknown>> }>(key, 'search_exercises', { view: 'compact', limit: 200 })
    expect(res.isError).toBe(false)
    expect(res.body.data.length).toBeGreaterThan(0)
    for (const ex of res.body.data) expect(Object.keys(ex).sort()).toEqual(['equipment', 'id', 'load_type', 'movement_pattern', 'name'])
  })

  it('api_request cannot leave /api/v1 and cannot call the MCP endpoint itself', async () => {
    // percent-escapes are read the way the router reads them: "/%6Dcp" is "/mcp"; a path that does not decode is refused
    for (const path of ['/../user/profile', '/mcp', `/mcp/${key}`, '/../../api/health', '/%6Dcp', '/%6dc%70/x', '/%2e%2e/user/profile', '/%zz']) {
      const res = await call<string>(key, 'api_request', { method: 'GET', path })
      expect(res.isError, path).toBe(true)
      expect(res.raw).toContain('must stay under /api/v1')
    }
  })

  it('a tool call fails as the API fails: the error envelope comes back with isError, and the model can act on it', async () => {
    const bad = await call<{ code: string; details: { reason: string } }>(key, 'set_ability', { metric: 'ftp_w', value: 9000 })
    expect(bad.isError).toBe(true)
    expect(bad.body).toMatchObject({ code: 'validation_error', details: { reason: 'invalid_value' } })
    const missing = await call<string>(key, 'get_workout', {})
    expect(missing.isError).toBe(true)
    expect(missing.raw.startsWith('Missing argument: workout_id. Give it: ')).toBe(true)
    const gone = await call<{ code: string; hint: string }>(key, 'get_workout', { workout_id: crypto.randomUUID() })
    expect(gone).toMatchObject({ isError: true, body: { code: 'not_found' } })
    // 1.12.0 — every error also says what to do instead
    expect(gone.body.hint).toContain('GET /workouts')
    expect((bad.body as { hint?: string }).hint).toBeTruthy()
    // an unknown tool is a protocol error, not a tool result
    const res = await rpc(key, { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'nope', arguments: {} } })
    expect(((await res.json()) as Rpc).error).toEqual({ code: -32602, message: 'Unknown tool: nope' })
  })

  it('scopes are enforced on the request a tool becomes: a read-only key lists and reads, and its writes are scope_denied', async () => {
    const list = (await (await rpc(readKey, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).json()) as Rpc<{ tools: Tool[] }>
    expect(list.result!.tools.length).toBeGreaterThan(20)
    expect((await call(readKey, 'get_abilities')).isError).toBe(false)
    const denied = await call<{ code: string }>(readKey, 'set_ability', { metric: 'ftp_w', value: 260 })
    expect(denied).toMatchObject({ isError: true, body: { code: 'scope_denied' } })
    const viaGeneric = await call<{ code: string }>(readKey, 'api_request', { method: 'DELETE', path: `/exercises/${exerciseId}` })
    expect(viaGeneric).toMatchObject({ isError: true, body: { code: 'scope_denied' } })
  })

  it('the phone flow: build an interval workout, start it, log the sets as the person reports them, finish', async () => {
    const piece = (time_s: number, level: string) => ({ time_s, load: { kind: 'zone', level } })
    const workout = await call<{ data: { id: string; coach: { warnings: unknown[]; steps: Array<{ work_s: number; rest_after_s: number | null; guide: { level: string; watts: { min: number; max: number } | null } | null }> } } }>(key, 'create_workout', {
      name: `5 lätt / 30 hårt ${stamp}`,
      rows: [{ exercise_id: exerciseId, prescription: { rest_s: 0, sets: [piece(300, 'easy'), piece(30, 'hard'), piece(300, 'easy'), piece(30, 'hard')] } }],
    })
    expect(workout.isError).toBe(false)
    expect(workout.body.data.coach.warnings).toEqual([])
    // 5 min easy → 30 s hard, straight on, in the person's own watts (FTP 250 from the test above)
    expect(workout.body.data.coach.steps.map((s) => [s.work_s, s.rest_after_s, s.guide?.level])).toEqual([[300, 0, 'easy'], [30, 0, 'hard'], [300, 0, 'easy'], [30, null, 'hard']])
    expect(workout.body.data.coach.steps[1]!.guide?.watts).toEqual({ min: 228, max: 263 })

    const started = await call<{ data: { id: string; status: string } }>(key, 'start_session', { workout_id: workout.body.data.id, idempotency_key: `mcp-start-${stamp}` })
    expect(started.body.data.status).toBe('in_progress')
    const sessionId = started.body.data.id
    // a repeated call with the same idempotency_key replays the first answer instead of refusing a second start
    const replay = await call<{ data: { id: string } }>(key, 'start_session', { workout_id: workout.body.data.id, idempotency_key: `mcp-start-${stamp}` })
    expect(replay).toMatchObject({ isError: false, body: { data: { id: sessionId } } })
    expect((await call<{ data: { id: string } | null }>(key, 'get_current_session')).body.data?.id).toBe(sessionId)

    // logging answers the short form: the set, where the session stands and the next set — never the whole record
    type Short = { data: { status: string; set: { set_number: number; time_s: number | null } | null; rest_after_s: number | null; sets_left: number; next: { position: number; set_number: number; guide: { level: string; watts: unknown } | null } | null; rpe_session: number | null; logs?: unknown; snapshot?: unknown; coach?: unknown } }
    const first = await call<Short>(key, 'log_set', { session_id: sessionId, position: 0, set_number: 1 })
    expect(first.body.data).toMatchObject({ status: 'in_progress', set: { set_number: 1, time_s: 300 }, rest_after_s: 0, sets_left: 3, next: { position: 0, set_number: 2, guide: { level: 'hard', watts: { min: 228, max: 263 } } } })
    expect([first.body.data.logs, first.body.data.snapshot, first.body.data.coach]).toEqual([undefined, undefined, undefined])
    expect(first.raw.length).toBeLessThan(3000) // the whole session is about 10 000 characters here, and grows with every set
    expect(started.raw.length).toBeGreaterThan(first.raw.length * 2)
    const second = await call<Short>(key, 'log_set', { session_id: sessionId, position: 0, set_number: 2, time_s: 25 })
    expect(second.body.data).toMatchObject({ set: { set_number: 2, time_s: 25 }, sets_left: 2, next: { set_number: 3 } })
    // four sets reported at once (an AI client runs the calls in parallel): every one is stored
    const many = await Promise.all([1, 2, 3, 4].map((n) => call<Short>(key, 'log_set', { session_id: sessionId, position: 0, set_number: n })))
    expect(many.map((r) => r.isError)).toEqual([false, false, false, false])
    const removed = await call<Short>(key, 'remove_set_log', { session_id: sessionId, position: 0, set_number: 4 })
    expect(removed.body.data).toMatchObject({ set: null, sets_left: 1, next: { set_number: 4 } })
    const whole = await call<{ data: { logs: Array<{ set_number: number; time_s: number | null }> } }>(key, 'get_session', { session_id: sessionId })
    expect(whole.body.data.logs.map((l) => [l.set_number, l.time_s])).toEqual([[1, 300], [2, 30], [3, 300]])

    const done = await call<Short>(key, 'complete_session', { session_id: sessionId, rpe_session: 8 })
    expect(done.body.data).toMatchObject({ status: 'completed', rpe_session: 8, next: null, sets_left: 0 })
    expect(done.raw.length).toBeLessThan(3000)
    expect((await call<{ data: unknown }>(key, 'get_current_session')).body.data).toBeNull()
    const history = await call<{ data: Array<{ id: string }> }>(key, 'list_sessions', { status: 'completed' })
    expect(history.body.data.map((s) => s.id)).toContain(sessionId)
  })

  // ── 1.17.0: an AI builds a superset from the tool's own text ──
  it('a superset through MCP: rest_s 0 / 60 / 0 / 300 is played as written, and the answer says so in words', async () => {
    const add = async (name: string) => (await call<{ data: { id: string } }>(key, 'add_exercise', { name: `${name} ${stamp}`, movement_pattern: 'squat' })).body.data.id
    const front = await add('Front squat')
    const back = await add('Back squat')
    const load = { kind: 'percent_rm', value: 80 }
    const set = { reps: 3, load }
    interface Coach { plays: Array<{ positions: number[]; text: string }>; warnings: Array<{ code: string }>; steps: Array<{ position: number; set_number: number; rest_after_s: number | null }> }
    interface W { data: { id: string; rows: Array<{ id: string; superset_group: string | null }>; coach: Coach } }

    // the free rests: straight on to the back squat, 60 s after round 1, 5 min after round 2
    const free = await call<W>(key, 'create_workout', {
      name: `Superset ${stamp}`,
      rows: [
        { exercise_id: front, superset_group: 'A', prescription: { sets: [set, set, set], rest_s: 0 } },
        { exercise_id: back, superset_group: 'A', prescription: { sets: [{ ...set, rest_s: 60 }, { ...set, rest_s: 300 }, set], rest_s: 60 } },
      ],
    })
    expect(free.isError, free.raw).toBe(false)
    const w = free.body.data
    expect(w.coach.warnings).toEqual([])
    expect(w.coach.plays).toEqual([{ positions: [0, 1], text: `3 rounds: 3 reps Front squat ${stamp} → straight on → 3 reps Back squat ${stamp} → rest 60 s (round 2: 300 s)` }])
    expect(w.coach.steps.map((s) => [s.position, s.set_number, s.rest_after_s])).toEqual([[0, 1, 0], [1, 1, 60], [0, 2, 0], [1, 2, 300], [0, 3, 0], [1, 3, null]])

    // read back by another tool: the same words
    const read = await call<W>(key, 'get_workout', { workout_id: w.id })
    expect(read.body.data.coach.plays).toEqual(w.coach.plays)

    // the ordinary mistake (A1 / A2 instead of one letter) is told in the answer, and the same tool family mends it
    const wrong = await call<W>(key, 'replace_workout_rows', { workout_id: w.id, rows: [front, back].map((exercise_id, i) => ({ exercise_id, superset_group: `A${i + 1}`, prescription: { sets: [set, set, set], rest_s: 60 } })) })
    expect(wrong.body.data.coach.warnings.map((x) => x.code)).toContain('superset_alone')
    const right = await call<W>(key, 'replace_workout_rows', { workout_id: w.id, rows: [front, back].map((exercise_id, i) => ({ exercise_id, superset_group: 'A', prescription: { sets: [set, set, set], rest_s: i === 0 ? 0 : 60 } })) })
    expect(right.body.data.coach.warnings).toEqual([])
    expect(right.body.data.coach.plays[0]!.text).toBe(`3 rounds: 3 reps Front squat ${stamp} → straight on → 3 reps Back squat ${stamp} → rest 60 s`)
  })

  it('a row that is refused says where and what belongs there', async () => {
    const res = await call<{ code: string; message: string; hint: string; details: { reason: string } }>(key, 'create_workout', { name: 'Fel', rows: [{ exercise_id: exerciseId ?? crypto.randomUUID(), superset_group: 'A-1', prescription: { sets: [{ reps: 5 }], rest_s: 60 } }] })
    expect(res.isError).toBe(true)
    expect(res.body.details.reason).toBe('invalid_superset_group')
    expect(res.body.message).toContain('rows[0].superset_group')
    expect(res.body.hint).toContain('same')
  })

  it('restart_session and the favourite programs, by tool; a rest day needs no label', async () => {
    const w = (await call<{ data: { id: string } }>(key, 'create_workout', { name: `Omstart ${stamp}`, rows: [{ exercise_id: (await call<{ data: { id: string } }>(key, 'add_exercise', { name: `Omstart ${stamp}`, movement_pattern: 'squat' })).body.data.id, prescription: { sets: [{ reps: 5, load: { kind: 'bodyweight' } }], rest_s: 60 } }] })).body.data.id
    const old = (await call<{ data: { id: string } }>(key, 'start_session', { workout_id: w })).body.data.id
    await call(key, 'log_set', { session_id: old, position: 0, set_number: 1 })
    const fresh = await call<{ data: { id: string; status: string; logs: unknown[] } }>(key, 'restart_session', { session_id: old })
    expect(fresh.isError, fresh.raw).toBe(false)
    expect(fresh.body.data).toMatchObject({ status: 'in_progress', logs: [] })
    expect(fresh.body.data.id).not.toBe(old)
    await call(key, 'discard_session', { session_id: fresh.body.data.id })

    const program = await call<{ data: { id: string; days: Array<{ workout_id: string | null; label: string | null; translations: Record<string, unknown> }> } }>(key, 'create_program', { name: `Vila ${stamp}`, schedule_mode: 'sequence', days: [{ workout_id: w }, { workout_id: null }] })
    expect(program.isError, program.raw).toBe(false)
    expect(program.body.data.days[1]).toMatchObject({ workout_id: null, label: 'Vila' })
    const id = program.body.data.id
    expect((await call<{ data: unknown }>(key, 'favorite_program', { program_id: id })).body.data).toEqual({ program_id: id, favorite: true })
    expect((await call<{ data: Array<{ program_id: string; own: boolean }> }>(key, 'list_favorite_programs')).body.data.map((f) => [f.program_id, f.own])).toEqual([[id, true]])
    expect((await call<{ data: unknown }>(key, 'unfavorite_program', { program_id: id })).body.data).toEqual({ program_id: id, favorite: false })
  })

  it('every write a tool makes is audited as the /api/v1 request it was — never as the MCP endpoint, never with the key', async () => {
    const { data: rows } = await admin.from('api_key_audit').select('method, path, status').eq('api_key_id', keyId)
    const paths = (rows ?? []).map((r) => `${r.method} ${r.path}`)
    expect(paths).toContain('PUT /api/v1/abilities/metrics/ftp_w')
    expect(paths).toContain('POST /api/v1/sessions/start')
    expect(paths.some((p) => p.includes('/mcp') || p.includes('fs_live_'))).toBe(false)
  })

  // ── the modern era (2026-07-28: no handshake, every request carries its version) ──
  it('server/discover → the supported versions, capabilities, instructions and server info', async () => {
    const res = await rpc(key, { jsonrpc: '2.0', id: 'd1', method: 'server/discover', params: { _meta: META } }, { 'MCP-Protocol-Version': MODERN, 'Mcp-Method': 'server/discover' })
    expect(res.status).toBe(200)
    const { result } = (await res.json()) as Rpc<{ resultType: string; supportedVersions: string[]; capabilities: unknown; instructions: string; _meta: Record<string, { name: string }> }>
    expect(result).toMatchObject({ resultType: 'complete', capabilities: { tools: {} } })
    expect(result!.supportedVersions).toEqual([MODERN, '2025-11-25', '2025-06-18', '2025-03-26'])
    expect(result!._meta['io.modelcontextprotocol/serverInfo']!.name).toBe('finsksisu')
    expect(result!.instructions).toContain('get_guide')
  })

  it('modern tools/list and tools/call carry resultType; an unknown method is 404 and a header that disagrees with the body 400', async () => {
    const h = { 'MCP-Protocol-Version': MODERN }
    const list = (await (await rpc(key, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: META } }, { ...h, 'Mcp-Method': 'tools/list' })).json()) as Rpc<{ resultType: string; tools: Tool[] }>
    expect(list.result!.resultType).toBe('complete')
    expect(list.result!.tools.at(-1)!.name).toBe('api_request')
    const called = (await (await rpc(key, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'whoami', arguments: {}, _meta: META } }, { ...h, 'Mcp-Method': 'tools/call', 'Mcp-Name': 'whoami' })).json()) as Rpc<ToolResult>
    expect(called.result).toMatchObject({ resultType: 'complete', isError: false })
    expect(JSON.parse(called.result!.content[0]!.text).data.user_id).toBe(erik.id)

    const ping = await rpc(key, { jsonrpc: '2.0', id: 3, method: 'ping', params: { _meta: META } }, h)
    expect(ping.status).toBe(404)
    expect(((await ping.json()) as Rpc).error!.code).toBe(-32601)
    const mismatch = await rpc(key, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'whoami', _meta: META } }, { ...h, 'Mcp-Name': 'get_abilities' })
    expect(mismatch.status).toBe(400)
    expect(((await mismatch.json()) as Rpc).error!.code).toBe(-32020)
    const version = await rpc(key, { jsonrpc: '2.0', id: 5, method: 'tools/list' }, { 'MCP-Protocol-Version': '2030-01-01' })
    expect(version.status).toBe(400)
    expect(((await version.json()) as Rpc).error).toMatchObject({ code: -32022, data: { requested: '2030-01-01' } })
  })

  // ── the credential ──
  it('the key in the URL: /api/v1/mcp/<key> is the same endpoint for a client that can only take a URL', async () => {
    const url = `${MCP}/${key}`
    const init = await rpc(null, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } } }, {}, url)
    expect(init.status).toBe(200)
    expect(((await init.json()) as Rpc<{ protocolVersion: string }>).result!.protocolVersion).toBe('2025-11-25')
    expect((await rpc(null, { jsonrpc: '2.0', method: 'notifications/initialized' }, {}, url)).status).toBe(202)
    const me = (await (await rpc(null, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'whoami', arguments: {} } }, {}, url)).json()) as Rpc<ToolResult>
    expect(JSON.parse(me.result!.content[0]!.text).data.user_id).toBe(erik.id)
    expect((await SELF.fetch(url, { method: 'GET' })).status).toBe(405)
    // the address pasted with a slash at the end is the same address
    const slash = await rpc(null, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'whoami', arguments: {} } }, {}, `${url}/`)
    expect(slash.status).toBe(200)
    expect(JSON.parse(((await slash.json()) as Rpc<ToolResult>).result!.content[0]!.text).data.user_id).toBe(erik.id)
    expect((await SELF.fetch(`${url}/`, { method: 'GET' })).status).toBe(405)
  })

  it('a wrong key: in the header it is the one 401 invalid_api_key; in the URL it is a plain 404 — never a 401 that would start an OAuth sign-in', async () => {
    const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } }
    const header = await rpc('fs_live_not-a-real-key', init)
    expect(header.status).toBe(401)
    expect(((await header.json()) as { code: string }).code).toBe('invalid_api_key')
    expect(header.headers.get('www-authenticate')).toBeNull()

    for (const bad of ['fs_live_not-a-real-key', 'something-else', erik.token]) {
      const res = await rpc(null, init, {}, `${MCP}/${bad}`)
      expect(res.status, bad.slice(0, 12)).toBe(404)
      expect(res.headers.get('content-type')).toContain('application/json')
      expect(((await res.json()) as { code: string }).code).toBe('not_found')
    }
    // anything else below the endpoint without a header is a 404 too — a wrong key with a slash, or more path after the key
    for (const path of [`${MCP}/fs_live_not-a-real-key/`, `${MCP}/${key}/extra`, `${MCP}/x/y`, `${MCP}/`]) {
      const res = await rpc(null, init, {}, path)
      expect(res.status, path.slice(MCP.length, MCP.length + 14)).toBe(404)
      expect(res.headers.get('www-authenticate')).toBeNull()
    }
    // no credential at all: the same uniform 401 as the rest of /api
    const none = await rpc(null, init)
    expect(none.status).toBe(401)
    expect(await none.json()).toEqual({ error: 'unauthorized' })
  })

  it('the key in a URL works on the MCP endpoint ONLY, and only an API key speaks MCP', async () => {
    expect((await SELF.fetch(`http://app.local/api/v1/me/${key}`)).status).toBe(401)
    expect((await SELF.fetch(`http://app.local/api/abilities/${space}/${key}`)).status).toBe(401)
    // a signed-in session (JWT) is not a credential for the MCP endpoint
    const jwt = await rpc(erik.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' })
    expect(jwt.status).toBe(403)
    expect(((await jwt.json()) as { code: string }).code).toBe('forbidden')
  })

  it('a revoked key stops working on both forms', async () => {
    const minted = (await (await api('POST', `/api/api-keys/${space}`, erik.token, { label: 'to revoke', scopes: ['read'] })).json()) as { key: string; record: { id: string } }
    expect((await rpc(null, { jsonrpc: '2.0', id: 1, method: 'ping' }, {}, `${MCP}/${minted.key}`)).status).toBe(200)
    expect((await api('DELETE', `/api/api-keys/${space}/${minted.record.id}`, erik.token)).status).toBeLessThan(300)
    expect((await rpc(null, { jsonrpc: '2.0', id: 2, method: 'ping' }, {}, `${MCP}/${minted.key}`)).status).toBe(404)
    expect((await rpc(minted.key, { jsonrpc: '2.0', id: 3, method: 'ping' })).status).toBe(401)
  })

  it('OAuth discovery probes get a plain JSON 404 — there is no OAuth server here', async () => {
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/api/v1/mcp', `/.well-known/oauth-protected-resource/api/v1/mcp/${key}`, '/.well-known/oauth-authorization-server', '/.well-known/openid-configuration']) {
      const res = await SELF.fetch(`http://app.local${path}`)
      expect(res.status, path).toBe(404)
      expect(res.headers.get('content-type'), path).toContain('application/json')
      expect(await res.json()).toEqual({ error: 'not_found' })
    }
  })
})
