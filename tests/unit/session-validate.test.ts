import { describe, it, expect } from 'vitest'
import {
  COMPLETE_FIELDS, normalizeComplete, normalizeStart, normalizeVerdict, OUTCOMES, parseLimit, parseOffset, parsePosition, parseStatusFilter,
  SESSION_LIMITS, SESSION_STATUSES, START_FIELDS, VERDICT_FIELDS,
} from '../../server/session/validate'
import { OBJECT_REGISTRY, pickAllowed } from '../../server/middleware/org-access'

const A = '11111111-1111-4111-8111-111111111111'
const D = '22222222-2222-4222-8222-222222222222'
const W = '33333333-3333-4333-8333-333333333333'

/** server/session/validate.ts — start / verdict / complete normalisers + list filters (slice 7). */
describe('session validate', () => {
  it('allow-lists are positive and small (G5); the registry knows the owner column (G6)', () => {
    expect([...START_FIELDS]).toEqual(['assignment_id', 'plan_item_id', 'workout_id'])
    expect([...VERDICT_FIELDS]).toEqual(['outcome', 'sets', 'adjustment_note'])
    expect([...COMPLETE_FIELDS]).toEqual(['athlete_notes', 'rpe_session', 'description'])
    expect(pickAllowed({ athlete_user_id: 'x', status: 'completed', prescription_snapshot: {}, workout_id: W, org_id: 'y' }, START_FIELDS)).toEqual({ workout_id: W })
    expect(pickAllowed({ status: 'completed', completed_at: 'now', athlete_notes: 'a', rpe_session: 7 }, COMPLETE_FIELDS)).toEqual({ athlete_notes: 'a', rpe_session: 7 })
    expect(OBJECT_REGISTRY.session).toEqual({ table: 'workout_sessions', orgColumn: 'org_id', ownerColumn: 'athlete_user_id' })
    expect([...SESSION_STATUSES]).toEqual(['in_progress', 'completed', 'abandoned'])
    expect([...OUTCOMES]).toEqual(['done', 'adjusted', 'skipped'])
  })

  it('normalizeStart: exactly one shape — {assignment_id, plan_item_id} or {workout_id}', () => {
    expect(normalizeStart({ assignment_id: A, plan_item_id: D })).toEqual({ ok: true, value: { kind: 'plan_item', assignment_id: A, plan_item_id: D } })
    expect(normalizeStart({ workout_id: W })).toEqual({ ok: true, value: { kind: 'adhoc', workout_id: W } })
    expect(normalizeStart({})).toEqual({ ok: false, error: 'invalid_body' })
    expect(normalizeStart({ assignment_id: A, plan_item_id: D, workout_id: W })).toEqual({ ok: false, error: 'invalid_body' })
    expect(normalizeStart({ assignment_id: A })).toEqual({ ok: false, error: 'invalid_plan_item' })
    expect(normalizeStart({ plan_item_id: D })).toEqual({ ok: false, error: 'invalid_assignment' })
    expect(normalizeStart({ assignment_id: 'nope', plan_item_id: D })).toEqual({ ok: false, error: 'invalid_assignment' })
    expect(normalizeStart({ workout_id: 42 })).toEqual({ ok: false, error: 'invalid_workout' })
  })

  it('normalizeVerdict: outcome from the closed list; adjusted needs 1..50 sets of finite numbers in range; note ≤ 280', () => {
    expect(normalizeVerdict({ outcome: 'done' })).toEqual({ ok: true, value: { outcome: 'done', sets: null, adjustment_note: null } })
    expect(normalizeVerdict({ outcome: 'skipped', adjustment_note: '  ont i knät ' })).toEqual({ ok: true, value: { outcome: 'skipped', sets: null, adjustment_note: 'ont i knät' } })
    // done ignores sets
    expect(normalizeVerdict({ outcome: 'done', sets: [{ reps: 3 }] })).toEqual({ ok: true, value: { outcome: 'done', sets: null, adjustment_note: null } })
    const adj = normalizeVerdict({ outcome: 'adjusted', sets: [{ reps: 8, weight_kg: 82.5 }, { reps: 6, weight_kg: 82.555, rpe: 8.5, rir: 1 }] })
    expect(adj).toEqual({
      ok: true,
      value: {
        outcome: 'adjusted',
        adjustment_note: null,
        sets: [
          { reps: 8, weight_kg: 82.5, time_s: null, distance_m: null, calories: null, rpe: null, rir: null },
          { reps: 6, weight_kg: 82.56, time_s: null, distance_m: null, calories: null, rpe: 8.5, rir: 1 },
        ],
      },
    })
    expect(normalizeVerdict({ outcome: 'partial' })).toEqual({ ok: false, error: 'invalid_outcome' })
    expect(normalizeVerdict({ outcome: 'adjusted' })).toEqual({ ok: false, error: 'invalid_sets' })
    expect(normalizeVerdict({ outcome: 'adjusted', sets: [] })).toEqual({ ok: false, error: 'invalid_sets' })
    expect(normalizeVerdict({ outcome: 'adjusted', sets: Array.from({ length: SESSION_LIMITS.setsMax + 1 }, () => ({ reps: 1 })) })).toEqual({ ok: false, error: 'invalid_sets' })
    expect(normalizeVerdict({ outcome: 'adjusted', sets: [{ reps: '8' }] })).toEqual({ ok: false, error: 'invalid_sets' })
    expect(normalizeVerdict({ outcome: 'adjusted', sets: [{ reps: 8.5 }] })).toEqual({ ok: false, error: 'invalid_sets' })
    expect(normalizeVerdict({ outcome: 'adjusted', sets: [{ reps: 1000 }] })).toEqual({ ok: false, error: 'invalid_sets' })
    expect(normalizeVerdict({ outcome: 'adjusted', sets: [{ weight_kg: 1001 }] })).toEqual({ ok: false, error: 'invalid_sets' })
    expect(normalizeVerdict({ outcome: 'adjusted', sets: [{ rpe: 8.3 }] })).toEqual({ ok: false, error: 'invalid_sets' })
    expect(normalizeVerdict({ outcome: 'adjusted', sets: [{ rpe: 0.5 }] })).toEqual({ ok: false, error: 'invalid_sets' })
    expect(normalizeVerdict({ outcome: 'adjusted', sets: [{ rir: 11 }] })).toEqual({ ok: false, error: 'invalid_sets' })
    expect(normalizeVerdict({ outcome: 'adjusted', sets: ['x'] })).toEqual({ ok: false, error: 'invalid_sets' })
    expect(normalizeVerdict({ outcome: 'done', adjustment_note: 'x'.repeat(281) })).toEqual({ ok: false, error: 'invalid_note' })
    expect(normalizeVerdict({ outcome: 'done', adjustment_note: 7 })).toEqual({ ok: false, error: 'invalid_note' })
  })

  it('normalizeComplete: empty body ok; notes ≤ 1000; RPE 1–10 in 0.5 steps', () => {
    expect(normalizeComplete({})).toEqual({ ok: true, value: { athlete_notes: null, rpe_session: null, description: null } })
    expect(normalizeComplete({ athlete_notes: ' tungt ', rpe_session: 7.5 })).toEqual({ ok: true, value: { athlete_notes: 'tungt', rpe_session: 7.5, description: null } })
    // the post's text (social 2026-11-26): ≤ 2000, trimmed, empty → null
    expect(normalizeComplete({ description: ' Bra pass ' })).toMatchObject({ ok: true, value: { description: 'Bra pass' } })
    expect(normalizeComplete({ description: '   ' })).toMatchObject({ ok: true, value: { description: null } })
    expect(normalizeComplete({ description: 'x'.repeat(2001) })).toEqual({ ok: false, error: 'invalid_description' })
    expect(normalizeComplete({ description: 5 })).toEqual({ ok: false, error: 'invalid_description' })
    expect(normalizeComplete({ athlete_notes: 'x'.repeat(1001) })).toEqual({ ok: false, error: 'invalid_notes' })
    expect(normalizeComplete({ rpe_session: 11 })).toEqual({ ok: false, error: 'invalid_rpe' })
    expect(normalizeComplete({ rpe_session: 0 })).toEqual({ ok: false, error: 'invalid_rpe' })
    expect(normalizeComplete({ rpe_session: 7.3 })).toEqual({ ok: false, error: 'invalid_rpe' })
    expect(normalizeComplete({ rpe_session: '7' })).toEqual({ ok: false, error: 'invalid_rpe' })
  })

  it('list filters + position param', () => {
    expect(parseStatusFilter(undefined)).toEqual({ ok: true, value: null })
    expect(parseStatusFilter('completed')).toEqual({ ok: true, value: 'completed' })
    expect(parseStatusFilter('open')).toEqual({ ok: false, error: 'invalid_status_filter' })
    expect(parseLimit(undefined)).toEqual({ ok: true, value: SESSION_LIMITS.listLimitDefault })
    expect(parseLimit('10')).toEqual({ ok: true, value: 10 })
    expect(parseLimit('0')).toEqual({ ok: false, error: 'invalid_limit' })
    expect(parseLimit('101')).toEqual({ ok: false, error: 'invalid_limit' })
    expect(parseLimit('abc')).toEqual({ ok: false, error: 'invalid_limit' })
    expect([undefined, '', '0', '200'].map((v) => parseOffset(v))).toEqual([0, 0, 0, 200].map((value) => ({ ok: true, value })))
    for (const v of ['-1', '1.5', 'abc', '10000000']) expect(parseOffset(v)).toEqual({ ok: false, error: 'invalid_offset' })
    expect(parsePosition('0')).toBe(0)
    expect(parsePosition('12')).toBe(12)
    expect(parsePosition('-1')).toBeNull()
    expect(parsePosition('1.5')).toBeNull()
    expect(parsePosition(undefined)).toBeNull()
  })
})
