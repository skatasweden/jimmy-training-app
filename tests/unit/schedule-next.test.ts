import { describe, it, expect } from 'vitest'
import {
  addDays, cellOfDate, computeSchedule, dateOfCell, daysBetween, defaultStartDate, isValidIsoDate, isoWeekday, mondayOf, pauseShiftDays, todayIso,
} from '../../server/program-schedule/next'
import type { ProgramDayDto } from '../../server/program/shared'

/** server/program-schedule/next.ts — THE next-workout engine (slice 6), pure. */

function seqDay(i: number, extra: Partial<ProgramDayDto> = {}): ProgramDayDto {
  return { id: `d${i}`, workout_id: extra.workout_id === undefined ? `w${i}` : extra.workout_id, sequence_index: i, week_number: null, weekday: null, slot: 1, label: null, notes: null, is_optional: false, translations: {}, workout: null, ...extra }
}
function weekDay(week: number, weekday: number, slot = 1, extra: Partial<ProgramDayDto> = {}): ProgramDayDto {
  return { id: `w${week}-${weekday}-${slot}`, workout_id: 'wx', sequence_index: null, week_number: week, weekday, slot, label: null, notes: null, is_optional: false, translations: {}, workout: null, ...extra }
}

describe('date helpers', () => {
  it('validates ISO dates strictly', () => {
    expect(isValidIsoDate('2026-08-19')).toBe(true)
    expect(isValidIsoDate('2026-02-29')).toBe(false) // not a leap year
    expect(isValidIsoDate('2024-02-29')).toBe(true)
    expect(isValidIsoDate('2026-13-01')).toBe(false)
    expect(isValidIsoDate('1999-12-31')).toBe(false)
    expect(isValidIsoDate('2026-8-19')).toBe(false)
    expect(isValidIsoDate('2026-08-19T00:00:00Z')).toBe(false)
    expect(isValidIsoDate(20260819)).toBe(false)
    expect(isValidIsoDate(null)).toBe(false)
  })
  it('ISO weekday: Monday = 1 … Sunday = 7', () => {
    expect(isoWeekday('2026-08-17')).toBe(1) // Monday
    expect(isoWeekday('2026-08-19')).toBe(3)
    expect(isoWeekday('2026-08-23')).toBe(7) // Sunday
  })
  it('mondayOf / addDays / daysBetween across month + year boundaries', () => {
    expect(mondayOf('2026-08-19')).toBe('2026-08-17')
    expect(mondayOf('2026-08-17')).toBe('2026-08-17')
    expect(mondayOf('2026-08-23')).toBe('2026-08-17')
    expect(mondayOf('2027-01-01')).toBe('2026-12-28') // Friday → previous Monday, previous year
    expect(addDays('2026-08-30', 3)).toBe('2026-09-02')
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31')
    expect(daysBetween('2026-08-17', '2026-08-31')).toBe(14)
    expect(daysBetween('2026-08-31', '2026-08-17')).toBe(-14)
  })
  it('todayIso is the UTC day', () => {
    expect(todayIso(new Date(Date.UTC(2026, 7, 19, 23, 59)))).toBe('2026-08-19')
    expect(todayIso(new Date(Date.UTC(2026, 7, 20, 0, 0)))).toBe('2026-08-20')
  })
  it('cellOfDate / dateOfCell anchor week 1 on the Monday of the start week (D8)', () => {
    // start on a Wednesday: week 1 = Mon 17 … Sun 23
    expect(cellOfDate('2026-08-19', '2026-08-19')).toEqual({ week: 1, weekday: 3 })
    expect(cellOfDate('2026-08-19', '2026-08-17')).toEqual({ week: 1, weekday: 1 }) // Monday before the start is still week 1
    expect(cellOfDate('2026-08-19', '2026-08-23')).toEqual({ week: 1, weekday: 7 })
    expect(cellOfDate('2026-08-19', '2026-08-24')).toEqual({ week: 2, weekday: 1 })
    expect(cellOfDate('2026-08-19', '2026-08-16')).toEqual({ week: 0, weekday: 7 }) // before the start week
    expect(cellOfDate('2026-08-19', '2026-08-09')).toEqual({ week: -1, weekday: 7 })
    expect(dateOfCell('2026-08-19', 1, 3)).toBe('2026-08-19')
    expect(dateOfCell('2026-08-19', 2, 4)).toBe('2026-08-27')
    expect(dateOfCell('2026-12-31', 2, 1)).toBe('2027-01-04') // year boundary
  })
})

describe('computeSchedule — sequence', () => {
  const program = { schedule_mode: 'sequence' as const, length_weeks: null, days: [seqDay(1), seqDay(2), seqDay(3, { workout_id: null, label: 'Vila' }), seqDay(4)] }

  it('cursor 0 → next is day 1, nothing done', () => {
    const s = computeSchedule(program, { start_date: '2026-08-19', cursor_sequence_index: 0 }, '2026-08-19')
    expect(s.mode).toBe('sequence')
    expect(s.phase).toBe('active')
    expect(s.next?.id).toBe('d1')
    expect(s.today.map((d) => d.id)).toEqual(['d1'])
    expect(s.progress).toEqual({ done: 0, total: 4 })
    expect(s.cursor).toBe(0)
    expect(s.next_date).toBeNull()
    expect(s.week).toBeNull()
  })
  it('cursor 2 → next is the rest marker (day 3), two done', () => {
    const s = computeSchedule(program, { start_date: '2026-08-19', cursor_sequence_index: 2 }, '2026-08-19')
    expect(s.next?.id).toBe('d3')
    expect(s.next?.workout_id).toBeNull()
    expect(s.progress).toEqual({ done: 2, total: 4 })
  })
  it('cursor at the last index → ended, no next', () => {
    const s = computeSchedule(program, { start_date: '2026-08-19', cursor_sequence_index: 4 }, '2026-08-19')
    expect(s.phase).toBe('ended')
    expect(s.next).toBeNull()
    expect(s.today).toEqual([])
    expect(s.progress).toEqual({ done: 4, total: 4 })
  })
  it('a cursor past the (re-planned, shorter) list is ended; gaps in indexes are skipped forward', () => {
    const gappy = { ...program, days: [seqDay(1), seqDay(5), seqDay(9)] }
    expect(computeSchedule(gappy, { start_date: '2026-08-19', cursor_sequence_index: 2 }, '2026-08-19').next?.id).toBe('d5')
    expect(computeSchedule(gappy, { start_date: '2026-08-19', cursor_sequence_index: 20 }, '2026-08-19').phase).toBe('ended')
    expect(computeSchedule(gappy, { start_date: '2026-08-19', cursor_sequence_index: 20 }, '2026-08-19').progress).toEqual({ done: 3, total: 3 })
  })
  it('an empty program is ended with 0/0 (assign-first-plan-later, D6)', () => {
    const s = computeSchedule({ ...program, days: [] }, { start_date: '2026-08-19', cursor_sequence_index: 0 }, '2026-08-19')
    expect(s.phase).toBe('ended')
    expect(s.progress).toEqual({ done: 0, total: 0 })
  })
  it('ignores days array order — sorts by sequence_index', () => {
    const shuffled = { ...program, days: [seqDay(4), seqDay(2), seqDay(1), seqDay(3)] }
    expect(computeSchedule(shuffled, { start_date: '2026-08-19', cursor_sequence_index: 1 }, '2026-08-19').next?.id).toBe('d2')
  })
})

describe('computeSchedule — weekly', () => {
  // 3 weeks: Mon + Thu (2 slots) each week, plus a Sunday rest marker in week 3
  const days = [
    weekDay(1, 1), weekDay(1, 4, 1), weekDay(1, 4, 2),
    weekDay(2, 1), weekDay(2, 4),
    weekDay(3, 1), weekDay(3, 4), weekDay(3, 7, 1, { workout_id: null, label: 'Vila' }),
  ]
  const program = { schedule_mode: 'weekly' as const, length_weeks: 3, days }
  const start = '2026-08-19' // Wednesday → week 1 = 2026-08-17 … 2026-08-23

  it('today on a planned cell → today lists that cell (by slot), next = its first day with the calendar date', () => {
    const s = computeSchedule(program, { start_date: start, cursor_sequence_index: 0 }, '2026-08-20') // Thu week 1
    expect(s.mode).toBe('weekly')
    expect(s.phase).toBe('active')
    expect(s.week).toBe(1)
    expect(s.weekday).toBe(4)
    expect(s.today.map((d) => d.id)).toEqual(['w1-4-1', 'w1-4-2'])
    expect(s.next?.id).toBe('w1-4-1')
    expect(s.next_date).toBe('2026-08-20')
    expect(s.progress).toEqual({ done: 1, total: 3 })
    expect(s.cursor).toBeNull()
  })
  it('today on an empty cell → today empty, next = the next planned cell (may be next week)', () => {
    const s = computeSchedule(program, { start_date: start, cursor_sequence_index: 0 }, '2026-08-21') // Fri week 1
    expect(s.today).toEqual([])
    expect(s.next?.id).toBe('w2-1-1')
    expect(s.next_date).toBe('2026-08-24')
    expect(s.phase).toBe('active')
  })
  it('the Monday of the start week is week 1 even though it is before start_date (nothing hidden)', () => {
    const s = computeSchedule(program, { start_date: start, cursor_sequence_index: 0 }, '2026-08-17')
    expect(s.week).toBe(1)
    expect(s.today.map((d) => d.id)).toEqual(['w1-1-1'])
  })
  it('before the start week → upcoming, next = the first planned day', () => {
    const s = computeSchedule(program, { start_date: start, cursor_sequence_index: 0 }, '2026-08-10')
    expect(s.phase).toBe('upcoming')
    expect(s.week).toBe(0)
    expect(s.today).toEqual([])
    expect(s.next?.id).toBe('w1-1-1')
    expect(s.next_date).toBe('2026-08-17')
    expect(s.progress).toEqual({ done: 0, total: 3 })
  })
  it('after the last planned day → ended (even inside the last week); after length_weeks → ended, week > length', () => {
    const lastSunday = computeSchedule(program, { start_date: start, cursor_sequence_index: 0 }, '2026-09-06') // Sun week 3 = the rest marker
    expect(lastSunday.phase).toBe('active')
    expect(lastSunday.next?.id).toBe('w3-7-1')
    const after = computeSchedule(program, { start_date: start, cursor_sequence_index: 0 }, '2026-09-08') // Tue week 4
    expect(after.phase).toBe('ended')
    expect(after.week).toBe(4)
    expect(after.next).toBeNull()
    expect(after.today).toEqual([])
    expect(after.progress).toEqual({ done: 3, total: 3 })
    // inside the last week but past every planned cell of a sparser program
    const sparse = { ...program, days: [weekDay(1, 1), weekDay(3, 1)] }
    const midLast = computeSchedule(sparse, { start_date: start, cursor_sequence_index: 0 }, '2026-09-02') // Wed week 3
    expect(midLast.phase).toBe('ended')
    expect(midLast.next).toBeNull()
  })
  it('days planned beyond length_weeks are ignored; a length of 0/NULL is ended', () => {
    const over = { ...program, length_weeks: 1 }
    const s = computeSchedule(over, { start_date: start, cursor_sequence_index: 0 }, '2026-08-21')
    expect(s.phase).toBe('ended')
    expect(computeSchedule({ ...program, length_weeks: null }, { start_date: start, cursor_sequence_index: 0 }, start).phase).toBe('ended')
  })
  it('a start_date on a Monday makes week 1 begin exactly there; year boundary math holds', () => {
    const s = computeSchedule(program, { start_date: '2026-12-28', cursor_sequence_index: 0 }, '2027-01-07') // Thu week 2
    expect(s.week).toBe(2)
    expect(s.weekday).toBe(4)
    expect(s.today.map((d) => d.id)).toEqual(['w2-4-1'])
    expect(s.next_date).toBe('2027-01-07')
  })
})

/** 2026-12-23: a program never starts behind, and a pause is a pause. */
describe('defaultStartDate', () => {
  const FRI = '2026-12-25'
  it('weekly: a required workout of week 1 on a weekday that has passed → the coming Monday', () => {
    expect(defaultStartDate('weekly', [weekDay(1, 1), weekDay(1, 5)], FRI)).toBe('2026-12-28')
    expect(defaultStartDate('weekly', [weekDay(1, 6)], '2026-12-27')).toBe('2026-12-28') // Sunday
  })
  it('weekly: nothing required has passed (today counts; rest days, bonus days and later weeks do not) → today', () => {
    expect(defaultStartDate('weekly', [weekDay(1, 5), weekDay(1, 7)], FRI)).toBe(FRI)
    expect(defaultStartDate('weekly', [weekDay(1, 1, 1, { workout_id: null, label: 'Vila' }), weekDay(1, 5)], FRI)).toBe(FRI)
    expect(defaultStartDate('weekly', [weekDay(1, 1, 1, { is_optional: true }), weekDay(1, 5)], FRI)).toBe(FRI)
    expect(defaultStartDate('weekly', [weekDay(2, 1), weekDay(1, 5)], FRI)).toBe(FRI)
    expect(defaultStartDate('weekly', [weekDay(1, 1)], '2026-12-21')).toBe('2026-12-21') // a Monday
    expect(defaultStartDate('weekly', [], FRI)).toBe(FRI)
  })
  it('sequence: always today', () => {
    expect(defaultStartDate('sequence', [seqDay(1)], FRI)).toBe(FRI)
  })
})

describe('pauseShiftDays', () => {
  const START = '2026-12-07'
  it('whole weeks between the Monday of the pause and the Monday of today, never negative', () => {
    expect(pauseShiftDays('2026-12-16T09:00:00+00:00', START, '2027-01-04')).toBe(21)
    expect(pauseShiftDays('2026-12-16T09:00:00+00:00', START, '2026-12-20')).toBe(0) // the same week
    expect(pauseShiftDays('2026-12-20T21:00:00+00:00', START, '2026-12-21')).toBe(7) // Sunday → Monday
    expect(pauseShiftDays('2026-12-21T09:00:00+00:00', START, '2026-12-20')).toBe(0)
  })
  it('counted from the first session not late at the pause: a week already finished is not lost', () => {
    const [friday, sunday] = ['2026-12-11T18:00:00+00:00', '2026-12-13T18:00:00+00:00']
    expect(pauseShiftDays(sunday, START, '2026-12-14', '2026-12-14')).toBe(0)
    expect(pauseShiftDays(friday, START, '2026-12-14', '2026-12-14')).toBe(0)
    expect(pauseShiftDays(friday, START, '2026-12-21', '2026-12-14')).toBe(7)
    expect(pauseShiftDays(friday, START, '2026-12-14', '2026-12-11')).toBe(7) // Friday's own was left
    expect(pauseShiftDays(friday, START, '2026-12-14', null)).toBe(7)
    expect(pauseShiftDays(friday, START, '2026-12-12', '2026-12-14')).toBe(0)
  })
  it('a program that had not begun: only the weeks after its start count', () => {
    const paused = '2026-12-25T09:00:00+00:00'
    expect(pauseShiftDays(paused, '2026-12-28', '2026-12-28')).toBe(0)
    expect(pauseShiftDays(paused, '2026-12-28', '2027-01-05')).toBe(7)
    expect(pauseShiftDays(paused, '2027-01-11', '2027-01-04')).toBe(0)
  })
})
