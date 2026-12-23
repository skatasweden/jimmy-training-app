import { describe, it, expect } from 'vitest'
import { computePlan } from '../../server/assignment-plan/next'
import type { PlanItemDto } from '../../server/assignment-plan/shared'

const item = (over: Partial<PlanItemDto>): PlanItemDto => ({
  id: crypto.randomUUID(), position: 1, status: 'planned', source: 'program',
  program_day_id: null, workout: { id: 'w1', name: 'Pass A', est_duration_min: 45, exercise_count: 3, deleted: false, cover_url: null },
  label: null, notes: null, is_optional: false,
  scheduled_date: null, scheduled_date_overridden: false,
  skip_note: null, session_id: null, status_changed_at: null, ...over,
})

describe('computePlan — sequence', () => {
  it('next = first planned required by position; optional never next; done/skipped grouped into finished (newest first)', () => {
    const items = [
      item({ id: 'a', position: 1, status: 'done', status_changed_at: '2026-08-20T10:00:00Z' }),
      item({ id: 'b', position: 2, status: 'skipped', skip_note: 'Sjuk', status_changed_at: '2026-08-21T10:00:00Z' }),
      item({ id: 'opt', position: 3, is_optional: true }),
      item({ id: 'c', position: 4 }),
      item({ id: 'd', position: 5 }),
    ]
    const p = computePlan('sequence', 7, items, '2026-08-24')
    expect(p.plan_version).toBe(7)
    expect(p.phase).toBe('active')
    expect(p.next?.id).toBe('c')
    expect(p.today.map((i) => i.id)).toEqual(['c'])
    expect(p.upcoming.map((i) => i.id)).toEqual(['d'])
    expect(p.optional.map((i) => i.id)).toEqual(['opt'])
    expect(p.optional_now.map((i) => i.id)).toEqual(['opt'])
    expect(p.finished.map((i) => i.id)).toEqual(['b', 'a'])
    expect(p.done_count).toBe(1)
    expect(p.skipped_count).toBe(1)
    expect(p.total_required).toBe(4)
    expect(p.next_date).toBeNull()
  })

  it('ended exactly when no planned required item is left; optional planned items do not hold it open', () => {
    const p = computePlan('sequence', 1, [
      item({ id: 'a', position: 1, status: 'done', status_changed_at: '2026-08-20T10:00:00Z' }),
      item({ id: 'opt', position: 2, is_optional: true }),
    ], '2026-08-24')
    expect(p.phase).toBe('ended')
    expect(p.next).toBeNull()
    expect(p.optional).toHaveLength(1)
  })

  it('zero items → ended with total_required 0 (the client renders noPlan on that)', () => {
    const p = computePlan('sequence', 1, [], '2026-08-24')
    expect(p.phase).toBe('ended')
    expect(p.total_required).toBe(0)
  })
})

describe('computePlan — weekly', () => {
  const wk = (id: string, pos: number, date: string, over: Partial<PlanItemDto> = {}) =>
    item({ id, position: pos, scheduled_date: date, ...over })

  it('next = first planned required with date ≤ today (a past unplayed item stays next — no auto-skip)', () => {
    const p = computePlan('weekly', 1, [
      wk('mon', 1, '2026-08-17'),
      wk('thu', 2, '2026-08-20'),
      wk('nextmon', 3, '2026-08-24'),
    ], '2026-08-21')
    expect(p.phase).toBe('active')
    expect(p.next?.id).toBe('mon') // överdue, still next
    expect(p.next_date).toBe('2026-08-17')
    expect(p.upcoming.map((i) => i.id)).toEqual(['thu', 'nextmon'])
  })

  it('before the first date: phase upcoming, next = the earliest future item; today lists items dated today', () => {
    const p = computePlan('weekly', 1, [wk('a', 1, '2026-09-01'), wk('b', 2, '2026-09-03')], '2026-08-24')
    expect(p.phase).toBe('upcoming')
    expect(p.next?.id).toBe('a')
    expect(p.next_date).toBe('2026-09-01')
    const t = computePlan('weekly', 1, [wk('a', 1, '2026-08-24')], '2026-08-24')
    expect(t.today.map((i) => i.id)).toEqual(['a'])
    expect(t.phase).toBe('active')
  })

  // 2026-12-23: a rest day never stands in the way of a workout
  it('an old untapped rest day is passed over: today\'s workout is next, the rest day stays in upcoming (reorder needs every planned id)', () => {
    const items = [
      wk('monDone', 1, '2026-12-07', { status: 'done', status_changed_at: '2026-12-07T10:00:00Z' }),
      wk('tueRest', 2, '2026-12-08', { workout: null, label: 'Vila' }),
      wk('wed', 3, '2026-12-09'),
      wk('fri', 4, '2026-12-11'),
    ]
    const wed = computePlan('weekly', 1, items, '2026-12-09')
    expect(wed.next?.id).toBe('wed')
    expect(wed.next_date).toBe('2026-12-09')
    expect(wed.today.map((i) => i.id)).toEqual(['wed'])
    expect(wed.upcoming.map((i) => i.id)).toEqual(['tueRest', 'fri'])
    // Wednesday done too: the next workout, not Tuesday's rest
    const thu = computePlan('weekly', 1, items.map((i) => (i.id === 'wed' ? { ...i, status: 'done' as const, status_changed_at: '2026-12-09T10:00:00Z' } : i)), '2026-12-10')
    expect(thu.next?.id).toBe('fri')
    expect(thu.phase).toBe('active')
  })

  it('today\'s own rest day is next on its day, but a missed workout still comes first', () => {
    const rest = wk('tueRest', 2, '2026-12-08', { workout: null, label: 'Vila' })
    expect(computePlan('weekly', 1, [rest, wk('wed', 3, '2026-12-09')], '2026-12-08').next?.id).toBe('tueRest')
    expect(computePlan('weekly', 1, [wk('mon', 1, '2026-12-07'), rest, wk('wed', 3, '2026-12-09')], '2026-12-08').next?.id).toBe('mon')
    expect(computePlan('weekly', 1, [wk('mon', 1, '2026-12-07'), rest, wk('wed', 3, '2026-12-09')], '2026-12-09').next?.id).toBe('mon')
  })

  it('an old rest day is next only when nothing else is left', () => {
    const p = computePlan('weekly', 1, [wk('rest', 1, '2026-12-08', { workout: null, label: 'Vila' })], '2026-12-10')
    expect(p.next?.id).toBe('rest')
    expect(p.phase).toBe('active')
  })

  it('optional_now = the planned bonus items dated in the ISO week of date (Mon–Sun) plus undated ones; optional keeps them all', () => {
    const p = computePlan('weekly', 1, [
      wk('req', 1, '2026-11-23'),
      wk('lastSun', 2, '2026-11-22', { is_optional: true }),
      wk('mon', 3, '2026-11-23', { is_optional: true }),
      wk('sun', 4, '2026-11-29', { is_optional: true }),
      wk('nextMon', 5, '2026-11-30', { is_optional: true }),
      wk('doneSat', 6, '2026-11-28', { is_optional: true, status: 'done', status_changed_at: '2026-11-28T10:00:00Z' }),
      item({ id: 'added', position: 7, is_optional: true }),
    ], '2026-11-26')
    expect(p.optional.map((i) => i.id)).toEqual(['lastSun', 'mon', 'sun', 'nextMon', 'added'])
    expect(p.optional_now.map((i) => i.id)).toEqual(['mon', 'sun', 'added'])
  })
})
