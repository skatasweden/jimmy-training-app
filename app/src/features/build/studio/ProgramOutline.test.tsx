import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import i18n from '../../../locales'
import type { Program, ProgramDay } from '@/hooks/usePrograms'
import type { WorkoutSummary } from '@/hooks/useWorkouts'
import { draftFromDay, type DayDraft } from '@/lib/program-days'
import type { ProgramEditor } from '../programs/useProgramEditor'

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Mitt' }, role: 'owner' }) }))
const library: WorkoutSummary[] = [
  { id: 'w1', org_id: 'o1', slug: 'a', name: 'Pass A', description: null, est_duration_min: 45, tags: [], exercise_count: 6, cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '' },
  { id: 'w2', org_id: 'o1', slug: 'b', name: 'Pass B', description: null, est_duration_min: null, tags: [], exercise_count: 2, cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '' },
]
vi.mock('@/hooks/useWorkouts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useWorkouts')>()
  return { ...mod, useWorkouts: () => ({ data: library, isLoading: false, isError: false }) }
})

import { StudioScope } from './StudioContext'
import { ProgramOutline } from './ProgramOutline'
import type { DayTarget } from './program-target'

const day = (id: string, workout: WorkoutSummary | null, cell: [number, number] | null = null, label: string | null = null): ProgramDay => ({
  id, workout_id: workout?.id ?? null, sequence_index: cell ? null : 1, week_number: cell?.[0] ?? null, weekday: cell?.[1] ?? null, slot: 1, label, notes: null, is_optional: false,
  workout: workout ? { id: workout.id, name: workout.name, est_duration_min: workout.est_duration_min, exercise_count: workout.exercise_count, deleted: false, cover_url: null } : null,
})

const spy = { drafts: [] as DayDraft[], log: [] as string[], selected: [] as string[], targets: [] as DayTarget[], dupWeeks: [] as number[], weeks: 0 }

function Harness({ mode, initial, weeks = 2 }: { mode: 'sequence' | 'weekly'; initial: DayDraft[]; weeks?: number }) {
  const [drafts, setDrafts] = useState(initial)
  const [length, setLength] = useState(weeks)
  const [sel, setSel] = useState<string | null>(initial[0]?.key ?? null)
  spy.drafts = drafts
  spy.weeks = length
  const editor = {
    program: { visibility: 'private' } as Program,
    values: { schedule_mode: mode },
    drafts,
    dayErrors: {},
    lengthWeeks: length,
    onDrafts: (next: DayDraft[], opts?: { structural?: boolean }) => { spy.log.push(opts?.structural ? 'structural' : 'typed'); setDrafts(next) },
    onLengthWeeks: (n: number) => setLength(n),
  } as unknown as ProgramEditor
  return (
    <StudioScope>
      <ProgramOutline
        editor={editor}
        view="days"
        onView={() => {}}
        selectedKey={sel}
        onSelect={(k) => { spy.selected.push(k); setSel(k) }}
        target={null}
        onTarget={(t) => spy.targets.push(t)}
        openWeeks={new Set([1])}
        onToggleWeek={() => {}}
        onDuplicateWeek={(w) => spy.dupWeeks.push(w)}
      />
    </StudioScope>
  )
}

const titles = () => screen.getAllByTestId(/^outline-day-title-\d+$/).map((b) => b.getAttribute('title'))

describe('ProgramOutline', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    Object.assign(spy, { drafts: [], log: [], selected: [], targets: [], dupWeeks: [] })
  })

  it('sequence: the facts, the days with live meta; a click selects; Duplicera dagen copies right after and selects the copy', () => {
    render(<Harness mode="sequence" initial={[day('d1', library[0]!), day('d2', library[1]!), day('d3', null, null, 'Vila')].map(draftFromDay)} />)
    expect(within(screen.getByTestId('program-facts')).getByText('3 dagar')).toBeTruthy()
    expect(titles()).toEqual(['Pass A', 'Pass B', 'Vila'])
    expect(screen.getByTestId('outline-day-0').textContent).toContain('6 övningar · 45 min')
    fireEvent.click(screen.getByTestId('outline-day-title-1'))
    expect(spy.selected).toEqual(['d2'])
    fireEvent.click(screen.getByRole('button', { name: 'Duplicera dagen · Pass B' }))
    expect(titles()).toEqual(['Pass A', 'Pass B', 'Pass B', 'Vila'])
    expect(spy.log).toEqual(['structural'])
    expect(spy.drafts[2]!.id).toBeUndefined()
    expect(spy.selected.at(-1)).toBe(spy.drafts[2]!.key)
  })

  it('sequence: + Dag targets after the selected day; + Vilodag adds a rest day after it; ⋯ removes', () => {
    render(<Harness mode="sequence" initial={[day('d1', library[0]!), day('d2', library[1]!)].map(draftFromDay)} />)
    fireEvent.click(screen.getByTestId('outline-add-day'))
    expect(spy.targets).toEqual([{ kind: 'after', key: 'd1' }])
    fireEvent.click(screen.getByTestId('outline-add-rest'))
    expect(titles()).toEqual(['Pass A', 'Vila', 'Pass B'])
    fireEvent.click(screen.getByRole('button', { name: 'Fler val för Pass B' }))
    fireEvent.click(within(screen.getByTestId('outline-day-menu')).getByRole('button', { name: 'Ta bort dagen' }))
    expect(titles()).toEqual(['Pass A', 'Vila'])
    expect(spy.log).toEqual(['structural', 'structural'])
  })

  it('weekly: weeks → weekdays → days; + on a cell makes it the target; the week\'s copy button opens Duplicera veckan', () => {
    render(<Harness mode="weekly" initial={[day('d1', library[0]!, [1, 1]), day('d2', library[1]!, [1, 3]), day('d3', null, [1, 7], 'Vila')].map(draftFromDay)} />)
    expect(within(screen.getByTestId('program-facts')).getByText('2 veckor')).toBeTruthy()
    expect(within(screen.getByTestId('program-facts')).getByText('2 pass')).toBeTruthy()
    expect(within(screen.getByTestId('outline-cell-1-3')).getByRole('button', { name: 'Pass B' })).toBeTruthy()
    fireEvent.click(within(screen.getByTestId('outline-cell-1-3')).getByRole('button', { name: 'Pass B' }))
    expect(spy.selected).toEqual(['d2'])
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till i vecka 1, Onsdag' }))
    expect(spy.targets).toEqual([{ kind: 'cell', cell: { week_number: 1, weekday: 3 } }])
    // week 2 is folded (not open) and empty: its copy button is disabled
    expect(screen.queryByTestId('outline-cell-2-1')).toBeNull()
    expect((screen.getByTestId('outline-dup-week-2') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByTestId('outline-dup-week-1'))
    expect(spy.dupWeeks).toEqual([1])
    // the week stepper: the last week is empty → it can go; + adds one
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till vecka' }))
    expect(spy.weeks).toBe(3)
  })
})
