import { describe, it, expect, beforeEach } from 'vitest'
import i18n from '../locales'
import type { Plan, PlanItem } from '@/hooks/useAssignments'
import { formatShortDate, isOpen, itemMeta, itemName, progressLabel } from './schedule'

const N = { workout: (w: { name: string } | null | undefined) => w?.name ?? '', day: (d: { label: string | null } | null | undefined) => d?.label ?? null }

const item = (over: Partial<PlanItem> = {}): PlanItem => ({
  id: 'i1', position: 1, status: 'planned', source: 'program', program_day_id: null,
  workout: { id: 'w1', name: 'Pass A', est_duration_min: 45, exercise_count: 3, deleted: false, cover_url: null },
  label: null, notes: null, is_optional: false, scheduled_date: null, scheduled_date_overridden: false,
  skip_note: null, session_id: null, status_changed_at: null, ...over,
})
const plan = (over: Partial<Plan> = {}): Plan => ({
  mode: 'sequence', phase: 'active', plan_version: 1, next: item(), today: [item()], upcoming: [], optional: [], optional_now: [], finished: [],
  done_count: 2, skipped_count: 0, total_required: 12, next_date: null, ...over,
})

describe('schedule presentation helpers (plan queue)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv') })
  const t = i18n.getFixedT('sv', ['assignments'])

  it('progressLabel: active shows done/total, ended/upcoming their sentences, empty when nothing required', () => {
    expect(progressLabel(plan(), t, 'sv')).toBe('2 av 12 klara')
    expect(progressLabel(plan({ phase: 'ended' }), t, 'sv')).toBe('Klart')
    expect(progressLabel(plan({ phase: 'upcoming', next_date: '2026-09-01' }), t, 'sv')).toBe(`Börjar ${formatShortDate('2026-09-01', 'sv')}`)
    expect(progressLabel(plan({ total_required: 0 }), t, 'sv')).toBe('')
    expect(progressLabel(null, t, 'sv')).toBe('')
  })
  it('itemName / itemMeta: label wins, then workout name, then "Vila"; meta only for workouts', () => {
    expect(itemName(item(), t, N)).toBe('Pass A')
    expect(itemName(item({ label: 'Ben — tungt' }), t, N)).toBe('Ben — tungt')
    expect(itemName(item({ workout: null }), t, N)).toBe('Vila')
    expect(itemMeta(item(), t)).toBe('3 övningar · 45 min')
    expect(itemMeta(item({ workout: { id: 'w', name: 'x', est_duration_min: null, exercise_count: 1, deleted: false, cover_url: null } }), t)).toBe('1 övning')
    expect(itemMeta(item({ workout: null }), t)).toBe('')
  })
  it('isOpen', () => {
    expect(isOpen({ status: 'active' })).toBe(true)
    expect(isOpen({ status: 'paused' })).toBe(true)
    expect(isOpen({ status: 'completed' })).toBe(false)
  })
  it('formatShortDate renders a local calendar day without timezone drift', () => {
    expect(formatShortDate('2026-08-20', 'sv')).toMatch(/20 aug/)
    expect(formatShortDate('2026-01-01', 'en')).toMatch(/Jan 1|1 Jan/)
  })
})
