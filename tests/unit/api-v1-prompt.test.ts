import { describe, it, expect } from 'vitest'
import { buildIntegrationPrompt, buildMcpInstructions, MCP_INSTRUCTIONS_MAX_CHARS } from '../../server/api-v1/prompt'
import { honoPathToOpenApi, V1_ROUTES, V1_VERSION } from '../../server/api-v1/openapi'
import { mcpTools } from '../../server/mcp/tools'
import { LOAD_KINDS } from '../../server/workout/prescription'
import { ZONES } from '../../server/ability/zones'
import { METRIC_SPECS, PERSON_METRICS } from '../../server/ability/metrics'
import { ONE_RM_FORMULAS } from '../../server/ability/formulas'
import { normalizeRows } from '../../server/workout/validate'
import { buildCoachScript, type CoachRow } from '../../server/coach/script'

/**
 * The integration prompt is generated from the engines' constants (spec 2026-11-23 §4.6): the
 * rules an AI needs to write for everybody and let the server resolve per person.
 */
describe('the integration prompt', () => {
  const input = { baseUrl: 'https://finsksisu.app', orgId: '11111111-1111-4111-8111-111111111111', orgName: 'Erik' }
  const text = buildIntegrationPrompt(input)

  it('carries the version, the space and every load kind', () => {
    expect(text).toContain(`version ${V1_VERSION}`)
    expect(text).toContain(input.orgId)
    expect(text).toContain(LOAD_KINDS.join('|'))
  })

  it('rule: write for everybody, resolve per person — with the zone table the server converts with', () => {
    expect(text).toContain('Write for everybody, resolve per person')
    for (const z of ZONES) expect(text).toContain(`| ${z.zone} | \`${z.level}\` | ${z.name.sv} | ${z.percent_max_hr.min}–${z.percent_max_hr.max} | ${z.percent_ftp.min}–${z.percent_ftp.max} | ${z.rpe.min}–${z.rpe.max} |`)
    expect(text).toContain('coach.steps[].guide')
    expect(text).toContain('intensity_missing')
  })

  it('the continuous-work pattern: 5 min easy then 30 s hard = sets with rest_s 0 and zone loads', () => {
    expect(text).toContain('"rest_s": 0')
    expect(text).toContain('{ "time_s": 300, "load": { "kind": "zone", "level": "easy" } }')
    expect(text).toContain('{ "time_s": 30, "load": { "kind": "zone", "level": "hard" } }')
  })

  it('supersets: the two examples in the guide are accepted as written and played as the guide says', () => {
    const examples = [...text.matchAll(/^ +(\{ "rows": \[.*"superset_group".*\] \})\n +→ `(.+)`$/gm)]
    expect(examples).toHaveLength(2)
    for (const [, body, plays] of examples) {
      const names: string[] = []
      const rows = (JSON.parse(body!) as { rows: Array<{ exercise_id: string }> }).rows.map((r) => {
        names.push(r.exercise_id.replace(/[<>]/g, ''))
        return { ...r, exercise_id: `00000000-0000-4000-8000-00000000000${names.length}` }
      })
      const v = normalizeRows(rows)
      expect(v).toMatchObject({ ok: true })
      if (!v.ok) continue
      const script = buildCoachScript(v.value.map((r, i): CoachRow => ({ ...r, position: i, exercise: { name: names[i]!, load_type: 'weight' } })))
      expect(script.warnings).toEqual([])
      expect(script.plays.map((p) => p.text)).toEqual([plays])
    }
    expect(text).toContain('coach.plays')
  })

  it('1.17.0: one program at a time, starting over, favourite programs, a rest day', () => {
    for (const needle of ['paused_assignments', 'open_session_id', 'POST /sessions/{id}/restart', 'PUT /favorites/programs/{id}', 'length_weeks']) expect(text).toContain(needle)
    expect(text).not.toContain('You cannot edit or delete a logged session')
  })

  it('abilities: every metric with unit and range, the formulas, onboarding first, suggestions', () => {
    for (const m of PERSON_METRICS) expect(text).toContain(`\`${m}\` (${METRIC_SPECS[m].unit}, ${METRIC_SPECS[m].min}–${METRIC_SPECS[m].max})`)
    expect(text).toContain(ONE_RM_FORMULAS.join('|'))
    expect(text).toContain('start with `GET /onboarding`')
    expect(text).toContain('at least 2.5 % above the entered max')
    expect(text).toContain('PUT /abilities/exercises/{exercise_id}')
  })

  it('the live session: start, log a set, complete', () => {
    for (const needle of ['POST /sessions/start', 'PUT /sessions/{id}/rows/{position}/sets/{set_number}', 'POST /sessions/{id}/complete', 'GET /sessions/current', 'session_in_progress']) expect(text).toContain(needle)
  })

  it('the rules are numbered without a gap', () => {
    const numbers = [...text.matchAll(/^(\d+)\. \*\*/gm)].map((m) => Number(m[1]))
    expect(numbers).toEqual(numbers.map((_, i) => i + 1))
    expect(numbers.length).toBe(15)
  })

  it('every endpoint of the inventory is listed, with the fields of its body', () => {
    for (const r of V1_ROUTES) expect(text, `${r.method} ${r.path}`).toContain(`- \`${r.method.toUpperCase()} ${honoPathToOpenApi(r.path)}\` — `)
    expect(text).toContain('`PATCH /workouts/{id}` — Update workout meta (partial; rows via PUT …/rows). Body: name, description, est_duration_min, tags, translations.')
    expect(text).toContain('`POST /assignments/{id}/plan/reorder`')
    expect(text).toContain('Body: item_ids*, plan_version*.')
    expect(text).toContain('`PUT /abilities/metrics/{metric}`')
  })

  it('via mcp: the same rules for a reader with tools — how tools map onto the API, no key to send, no pointer at itself', () => {
    const mcp = buildIntegrationPrompt({ ...input, via: 'mcp' })
    expect(mcp.startsWith('You are connected to Finsk Sisu, a training app, as an MCP server.')).toBe(true)
    expect(mcp).toContain('api_request')
    expect(mcp).not.toContain('is also an MCP server')
    expect(mcp).not.toContain('Authorization: Bearer')
    // the whole OpenAPI document is larger than a tool result can carry: the opening points at the endpoint list instead
    expect(mcp.split('## How the app works')[0]).not.toContain('openapi.json')
    expect(mcp).toContain('## Every endpoint')
    // a partial update requires nothing; a route that takes no body says its body is optional
    expect(mcp).toMatch(/`PATCH \/exercises\/\{id\}`[^\n]*Body: name, name_en,/)
    expect(mcp).toMatch(/`POST \/exercises`[^\n]*Body: name\*, name_en,/)
    expect(mcp).toMatch(/`PUT \/sessions\/\{id\}\/rows\/\{position\}\/sets\/\{setNumber\}`[^\n]*Query: view\. Body \(optional\): /)
    expect(text).toContain('https://finsksisu.app/api/v1/mcp')
  })

  it('the MCP server instructions fit the 4 096 characters a client shows, name only tools that exist, and point at get_guide', () => {
    const short = buildMcpInstructions({ orgName: 'Erik' })
    expect(short.length).toBeLessThanOrEqual(MCP_INSTRUCTIONS_MAX_CHARS)
    expect(MCP_INSTRUCTIONS_MAX_CHARS).toBeLessThan(4096)
    expect(short).toContain('("Erik")')
    expect(short).toContain('Call `get_guide` once')
    expect(short).toContain('"very_easy" | "easy" | "moderate" | "hard" | "max"')
    // a superset can be written from the instructions alone
    for (const needle of ['superset', 'rest_s 0', '`coach.plays`']) expect(short).toContain(needle)
    const tools = new Set(mcpTools().map((t) => t.name))
    const named = [...short.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1]!).filter((n) => !n.includes('.'))
    expect(named.length).toBeGreaterThan(10)
    for (const n of named) expect(tools.has(n), n).toBe(true)
  })
})
