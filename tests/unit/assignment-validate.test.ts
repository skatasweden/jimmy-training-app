import { describe, it, expect } from 'vitest'
import {
  CREATE_FIELDS, isTerminal, normalizeCreate, normalizePatch, OPEN_STATUSES, parseDateParam, parseStatusFilter, SELF_CREATE_FIELDS, TRANSITION_TABLE, TRANSITIONS, WRITABLE_FIELDS,
} from '../../server/assignment/validate'
import { OBJECT_REGISTRY, pickAllowed } from '../../server/middleware/org-access'

const PROG = '11111111-1111-4111-8111-111111111111'
const USER = '22222222-2222-4222-8222-222222222222'

/** server/assignment/validate.ts — create/patch normalisers + the status machine table (slice 6). */
describe('assignment validate', () => {
  it('allow-lists are positive and small (G5); the registry knows the owner column (G6)', () => {
    expect([...WRITABLE_FIELDS]).toEqual(['start_date', 'notes'])
    expect([...CREATE_FIELDS]).toEqual(['program_id', 'athlete_user_id', 'start_date', 'notes'])
    expect([...SELF_CREATE_FIELDS]).toEqual(['program_id', 'start_date'])
    expect(pickAllowed({ status: 'completed', cursor_sequence_index: 4, notes: 'x', org_id: 'y' }, WRITABLE_FIELDS)).toEqual({ notes: 'x' })
    expect(OBJECT_REGISTRY.assignment).toEqual({ table: 'program_assignments', orgColumn: 'org_id', ownerColumn: 'athlete_user_id' })
  })

  it('normalizeCreate (coach): program + athlete uuids required, date + notes optional and validated', () => {
    expect(normalizeCreate({ program_id: PROG, athlete_user_id: USER }, false)).toEqual({ ok: true, value: { program_id: PROG, athlete_user_id: USER, start_date: null, notes: null } })
    expect(normalizeCreate({ program_id: PROG, athlete_user_id: USER, start_date: '2026-08-19', notes: '  hej ' }, false)).toEqual({ ok: true, value: { program_id: PROG, athlete_user_id: USER, start_date: '2026-08-19', notes: 'hej' } })
    expect(normalizeCreate({ athlete_user_id: USER }, false)).toEqual({ ok: false, error: 'invalid_program' })
    expect(normalizeCreate({ program_id: 'x', athlete_user_id: USER }, false)).toEqual({ ok: false, error: 'invalid_program' })
    expect(normalizeCreate({ program_id: PROG }, false)).toEqual({ ok: false, error: 'invalid_athlete' })
    expect(normalizeCreate({ program_id: PROG, athlete_user_id: USER, start_date: '2026-13-01' }, false)).toEqual({ ok: false, error: 'invalid_start_date' })
    expect(normalizeCreate({ program_id: PROG, athlete_user_id: USER, notes: 'x'.repeat(1001) }, false)).toEqual({ ok: false, error: 'invalid_notes' })
    expect(normalizeCreate({ program_id: PROG, athlete_user_id: USER, notes: 42 }, false)).toEqual({ ok: false, error: 'invalid_notes' })
    expect(normalizeCreate({ program_id: PROG, athlete_user_id: USER, notes: '   ' }, false).ok && (normalizeCreate({ program_id: PROG, athlete_user_id: USER, notes: '   ' }, false) as { value: { notes: null } }).value.notes).toBeNull()
  })

  it('normalizeCreate (self): athlete is resolved by the engine, notes never accepted', () => {
    expect(normalizeCreate({ program_id: PROG, start_date: '2026-08-19' }, true)).toEqual({ ok: true, value: { program_id: PROG, athlete_user_id: null, start_date: '2026-08-19', notes: null } })
    expect(normalizeCreate({ program_id: PROG, notes: 'x'.repeat(5000) }, true).ok).toBe(true)
  })

  it('normalizePatch: start_date / notes; empty → no_valid_fields; notes null clears', () => {
    expect(normalizePatch({ start_date: '2026-09-01' })).toEqual({ ok: true, value: { start_date: '2026-09-01' } })
    expect(normalizePatch({ notes: null })).toEqual({ ok: true, value: { notes: null } })
    expect(normalizePatch({ notes: ' a ' })).toEqual({ ok: true, value: { notes: 'a' } })
    expect(normalizePatch({})).toEqual({ ok: false, error: 'no_valid_fields' })
    expect(normalizePatch({ start_date: null })).toEqual({ ok: false, error: 'invalid_start_date' })
  })

  it('query params: date + status filter', () => {
    expect(parseDateParam(undefined)).toEqual({ ok: true, value: null })
    expect(parseDateParam('')).toEqual({ ok: true, value: null })
    expect(parseDateParam('2026-08-19')).toEqual({ ok: true, value: '2026-08-19' })
    expect(parseDateParam('idag')).toEqual({ ok: false, error: 'invalid_date' })
    expect(parseStatusFilter(undefined)).toEqual({ ok: true, value: null })
    expect(parseStatusFilter('open')).toEqual({ ok: true, value: ['active', 'paused'] })
    expect(parseStatusFilter('completed')).toEqual({ ok: true, value: ['completed'] })
    expect(parseStatusFilter('done')).toEqual({ ok: false, error: 'invalid_status_filter' })
  })

  it('the status machine table (D2): four moves, terminal states are final', () => {
    expect([...TRANSITIONS]).toEqual(['pause', 'resume', 'complete', 'cancel'])
    expect(TRANSITION_TABLE.pause).toEqual({ from: ['active'], to: 'paused' })
    expect(TRANSITION_TABLE.resume).toEqual({ from: ['paused'], to: 'active' })
    expect(TRANSITION_TABLE.complete).toEqual({ from: ['active', 'paused'], to: 'completed' })
    expect(TRANSITION_TABLE.cancel).toEqual({ from: ['active', 'paused'], to: 'cancelled' })
    for (const t of TRANSITIONS) {
      expect(TRANSITION_TABLE[t].from).not.toContain('completed')
      expect(TRANSITION_TABLE[t].from).not.toContain('cancelled')
    }
    expect(isTerminal('completed')).toBe(true)
    expect(isTerminal('cancelled')).toBe(true)
    expect(isTerminal('paused')).toBe(false)
    expect([...OPEN_STATUSES]).toEqual(['active', 'paused'])
  })
})
