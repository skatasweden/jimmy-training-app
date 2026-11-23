import { describe, it, expect } from 'vitest'
import { buildIntegrationPrompt } from '../../server/api-v1/prompt'
import { V1_VERSION } from '../../server/api-v1/openapi'
import { LOAD_KINDS } from '../../server/workout/prescription'
import { ZONES } from '../../server/ability/zones'
import { METRIC_SPECS, PERSON_METRICS } from '../../server/ability/metrics'
import { ONE_RM_FORMULAS } from '../../server/ability/formulas'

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
    expect(numbers.length).toBe(14)
  })

  it('as MCP instructions it opens with how the tools map onto the API and does not point at itself', () => {
    const mcp = buildIntegrationPrompt({ ...input, via: 'mcp' })
    expect(mcp.startsWith('You are connected to Finsk Sisu, a training app, as an MCP server.')).toBe(true)
    expect(mcp).toContain('api_request')
    expect(mcp).not.toContain('is also an MCP server')
    expect(mcp).not.toContain('Authorization: Bearer')
    expect(text).toContain('https://finsksisu.app/api/v1/mcp')
  })
})
