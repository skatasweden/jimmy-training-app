import { describe, it, expect } from 'vitest'
import { parseSessionView, toCompactSession } from '../../server/session/compact'
import { toSessionDto, type SessionRowRecord, type SetLogRecord } from '../../server/session/shared'

const kg = (reps: number, value: number) => ({ reps, load: { kind: 'kg', value } })
const snapRow = (position: number, exercise_id: string, sets: unknown[], rest_s: number) => ({
  position, workout_exercise_id: `we${position}`, exercise_id, exercise: { id: exercise_id, name: exercise_id, load_type: 'weight', movement_pattern: 'other' }, superset_group: null, prescription: { sets, rest_s },
})
const record = (status: SessionRowRecord['status']): SessionRowRecord => ({
  id: 's1', org_id: 'o', athlete_user_id: 'u', assignment_id: null, program_day_id: null, plan_item_id: null, workout_id: 'w', status,
  prescription_snapshot: { workout: { id: 'w', name: 'W' }, rows: [snapRow(0, 'squat', [kg(5, 80), kg(5, 85)], 120), snapRow(1, 'bench', [kg(5, 60)], 90)], day: null, program: null },
  started_at: '2026-11-23T10:00:00Z', completed_at: status === 'completed' ? '2026-11-23T11:00:00Z' : null, athlete_notes: null, rpe_session: null, corrects_session_id: null, deleted_at: null, created_at: '', updated_at: '',
})
const log = (position: number, set_number: number): SetLogRecord => ({
  id: `l${position}${set_number}`, session_id: 's1', exercise_id: position === 0 ? 'squat' : 'bench', workout_exercise_id: null, position, set_number, outcome: 'done',
  reps: 5, weight_kg: 80, time_s: null, distance_m: null, rpe: null, rir: null, adjustment_note: null, prescribed: null, logged_at: '',
})
const session = (status: SessionRowRecord['status'], logs: SetLogRecord[]) => toSessionDto(record(status), { displayName: 'A', logs })

/** server/session/compact.ts — the short answer of a live-session write (`?view=compact`). */
describe('compact session view', () => {
  it('?view= is full by default, compact when asked, and nothing else', () => {
    expect([parseSessionView(undefined), parseSessionView(''), parseSessionView('full'), parseSessionView('compact'), parseSessionView('tiny')]).toEqual(['full', 'full', 'full', 'compact', null])
  })

  it('a logged set answers the set as stored, the rest after it, the progress and the next set to do', () => {
    const c = toCompactSession(session('in_progress', [log(0, 1)]), { position: 0, setNumber: 1 })
    expect(c).toMatchObject({ id: 's1', status: 'in_progress', rest_after_s: 120, sets_left: 2, set: { position: 0, set_number: 1, weight_kg: 80 } })
    expect(c.next).toMatchObject({ position: 0, set_number: 2, exercise: { id: 'squat' }, set: kg(5, 85) })
    expect(c.progress).toEqual([{ position: 0, sets_planned: 2, sets_logged: 1, outcome: 'adjusted' }, { position: 1, sets_planned: 1, sets_logged: 0, outcome: null }])
    expect(c.summary).toMatchObject({ rows_total: 2, rows_logged: 1 })
    // the short form carries neither the snapshot, the logs nor the whole script
    expect(Object.keys(c).sort()).toEqual(['athlete_notes', 'completed_at', 'id', 'next', 'progress', 'rest_after_s', 'rpe_session', 'set', 'sets_left', 'started_at', 'status', 'summary'])
  })

  it('next goes on from the set just written, wraps to the first open set, and is null when everything is logged', () => {
    // set 2 logged first: the next one is the bench set after it, not squat set 1
    expect(toCompactSession(session('in_progress', [log(0, 2)]), { position: 0, setNumber: 2 }).next).toMatchObject({ position: 1, set_number: 1 })
    // the last step logged while an earlier one is open: back to it
    expect(toCompactSession(session('in_progress', [log(0, 2), log(1, 1)]), { position: 1, setNumber: 1 }).next).toMatchObject({ position: 0, set_number: 1 })
    const all = toCompactSession(session('in_progress', [log(0, 1), log(0, 2), log(1, 1)]), { position: 1, setNumber: 1 })
    expect([all.next, all.sets_left, all.rest_after_s]).toEqual([null, 0, null]) // the last step has no rest
  })

  it('a superset whose last exercise was skipped still rests after the round; the rest stops at the first set not answered', () => {
    const superset = (sets: number[], logs: Array<[number, number, string?]>, written: [number, number]) => {
      const rows = [snapRow(0, 'front', Array.from({ length: sets[0] }, () => kg(3, 80)), 0), snapRow(1, 'back', Array.from({ length: sets[1] }, () => kg(3, 100)), 60)].map((r) => ({ ...r, superset_group: 'A' }))
      const r = { ...record('in_progress'), prescription_snapshot: { workout: { id: 'w', name: 'W' }, rows, day: null, program: null } }
      const c = toCompactSession(toSessionDto(r, { displayName: 'A', logs: logs.map(([p, n, outcome = 'done']) => ({ ...log(p, n), outcome: outcome as SetLogRecord['outcome'] })) }), { position: written[0], setNumber: written[1] })
      return [c.rest_after_s, c.next ? `${c.next.position}:${c.next.set_number}` : null]
    }
    const skipped: Array<[number, number, string]> = [[1, 2, 'skipped'], [1, 3, 'skipped'], [1, 4, 'skipped']]
    expect(superset([4, 4], [[0, 1], [1, 1], [0, 2]], [0, 2])).toEqual([0, '1:2']) // straight on to the back squat
    expect(superset([4, 4], [[0, 1], [1, 1], [0, 2], ...skipped], [0, 2])).toEqual([60, '0:3'])
    expect(superset([4, 4], [[0, 1], [1, 1], [0, 2], [0, 3], ...skipped], [0, 3])).toEqual([60, '0:4'])
    expect(superset([4, 4], [[0, 1], [1, 1], [0, 2], [0, 3], [0, 4], ...skipped], [0, 4])).toEqual([null, null]) // the workout is over
    expect(superset([4, 4], [[0, 1], [1, 1]], [1, 1])).toEqual([60, '0:2'])
  })

  it('a removed log, an extra set and a finished session', () => {
    // un-logged: no set to show, the next one is the first open step
    const removed = toCompactSession(session('in_progress', [log(0, 2)]))
    expect([removed.set, removed.rest_after_s]).toEqual([null, null])
    expect(removed.next).toMatchObject({ position: 0, set_number: 1 })
    // an extra set is not a step of the script: it is answered, and the next one is the first open step
    const extra = toCompactSession(session('in_progress', [log(0, 1), log(0, 3)]), { position: 0, setNumber: 3 })
    expect(extra.set).toMatchObject({ set_number: 3 })
    expect(extra.rest_after_s).toBeNull()
    expect(extra.next).toMatchObject({ position: 0, set_number: 2 })
    const done = toCompactSession(session('completed', [log(0, 1)]))
    expect(done).toMatchObject({ status: 'completed', completed_at: '2026-11-23T11:00:00Z', next: null, sets_left: 0, set: null })
  })
})
