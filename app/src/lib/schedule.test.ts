import { describe, it, expect, beforeEach } from 'vitest'
import i18n from '../locales'
import type { ProgramDay } from '@/hooks/usePrograms'
import type { Schedule } from '@/hooks/useAssignments'
import { dayMeta, dayName, formatShortDate, isDayDone, isOpen, progressLabel } from './schedule'

const day = (over: Partial<ProgramDay> = {}): ProgramDay => ({
  id: 'd1', workout_id: 'w1', sequence_index: 1, week_number: null, weekday: null, slot: 1, label: null, notes: null, is_optional: false,
  workout: { id: 'w1', name: 'Pass A', est_duration_min: 45, exercise_count: 3, deleted: false, cover_url: null }, ...over,
})
const sched = (over: Partial<Schedule> = {}): Schedule => ({ mode: 'sequence', phase: 'active', next: day(), next_date: null, today: [day()], progress: { done: 2, total: 12 }, week: null, weekday: null, cursor: 2, ...over })

describe('schedule presentation helpers (slice 6)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })
  const t = i18n.getFixedT('sv', ['assignments'])

  it('progressLabel: sequence shows the CURRENT day (done + 1), weekly the week, ended/upcoming their sentences', () => {
    expect(progressLabel(sched(), t)).toBe('Dag 3 av 12')
    expect(progressLabel(sched({ mode: 'weekly', progress: { done: 2, total: 6 } }), t)).toBe('Vecka 2 av 6')
    expect(progressLabel(sched({ phase: 'ended' }), t)).toBe('Klart')
    expect(progressLabel(sched({ mode: 'weekly', phase: 'upcoming', next_date: '2026-09-01' }), t)).toBe('Börjar 2026-09-01')
    expect(progressLabel(null, t)).toBe('')
  })
  it('dayName / dayMeta: label wins, then workout name, then "Vila"; meta only for workouts', () => {
    expect(dayName(day(), t)).toBe('Pass A')
    expect(dayName(day({ label: 'Ben — tungt' }), t)).toBe('Ben — tungt')
    expect(dayName(day({ workout_id: null, workout: null }), t)).toBe('Vila')
    expect(dayMeta(day(), t)).toBe('3 övningar · 45 min')
    expect(dayMeta(day({ workout: { id: 'w', name: 'x', est_duration_min: null, exercise_count: 1, deleted: false, cover_url: null } }), t)).toBe('1 övning')
    expect(dayMeta(day({ workout_id: null, workout: null }), t)).toBe('')
  })
  it('isOpen / isDayDone', () => {
    expect(isOpen({ status: 'active' })).toBe(true)
    expect(isOpen({ status: 'paused' })).toBe(true)
    expect(isOpen({ status: 'completed' })).toBe(false)
    expect(isDayDone(day({ sequence_index: 2 }), sched({ cursor: 2 }))).toBe(true)
    expect(isDayDone(day({ sequence_index: 3 }), sched({ cursor: 2 }))).toBe(false)
    expect(isDayDone(day({ sequence_index: 1 }), sched({ mode: 'weekly', cursor: null }))).toBe(false)
  })
  it('formatShortDate renders a local calendar day without timezone drift', () => {
    expect(formatShortDate('2026-08-20', 'sv')).toMatch(/20 aug/)
    expect(formatShortDate('2026-01-01', 'en')).toMatch(/Jan 1|1 Jan/)
  })
})
