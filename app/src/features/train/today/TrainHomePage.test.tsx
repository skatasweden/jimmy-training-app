import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { Assignment } from '@/hooks/useAssignments'
import type { ProgramDay } from '@/hooks/usePrograms'

const mine: Assignment[] = []
const advanced: unknown[] = []
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'athlete' }) }))
vi.mock('@/hooks/useAssignments', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useAssignments')>()
  return {
    ...mod,
    useMyAssignments: () => ({ data: mine, isLoading: false, isError: false }),
    useAdvanceAssignment: () => ({ isPending: false, mutateAsync: async (p: unknown) => { advanced.push(p); return mine[0] } }),
  }
})

import { TrainHomePage } from './TrainHomePage'

const day = (over: Partial<ProgramDay> = {}): ProgramDay => ({
  id: 'd3', workout_id: 'w1', sequence_index: 3, week_number: null, weekday: null, slot: 1, label: null, notes: 'Lätt idag.', is_optional: false,
  workout: { id: 'w1', name: 'Pass A', est_duration_min: 45, exercise_count: 3, deleted: false }, ...over,
})
const asg = (over: Partial<Assignment>): Assignment => ({
  id: 'a1', org_id: 'o1', program_id: 'p1', athlete_user_id: 'u1', assigned_by: 'c', status: 'active', start_date: '2026-08-19', cursor_sequence_index: 2, notes: 'Kör lugnt.', ended_at: null,
  created_at: '', updated_at: '', program: { id: 'p1', name: 'Grund', slug: 'grund', schedule_mode: 'sequence', length_weeks: null, deleted: false }, athlete: { user_id: 'u1', display_name: 'Alva' },
  schedule: { mode: 'sequence', phase: 'active', next: day(), next_date: null, today: [day()], progress: { done: 2, total: 12 }, week: null, weekday: null, cursor: 2 }, ...over,
})

function renderPage() {
  return render(<MemoryRouter initialEntries={['/o/o1/train']}><TrainHomePage /></MemoryRouter>)
}

describe('TrainHomePage (slice 6)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); mine.length = 0; advanced.length = 0 })

  it('no open assignment: the calm sentence + a link to the programs (never a coach page)', () => {
    renderPage()
    expect(screen.getByText('Jimmy har inte tilldelat ett program än.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Hitta program' }).getAttribute('href')).toBe('/o/o1/train/programs')
  })

  it('sequence: program name, "Dag 3 av 12", the next-day card (name · meta · note), Jimmy\'s note, ONE primary "Markera som klar" → advance {assignmentId, programDayId}', async () => {
    mine.push(asg({}))
    renderPage()
    expect(screen.getByRole('link', { name: 'Grund' })).toBeTruthy()
    expect(screen.getByText('Dag 3 av 12')).toBeTruthy()
    expect(screen.getByText('Pass A')).toBeTruthy()
    expect(screen.getByText('3 övningar · 45 min')).toBeTruthy()
    expect(screen.getByText('Lätt idag.')).toBeTruthy()
    expect(screen.getByText('Kör lugnt.')).toBeTruthy()
    const btn = screen.getAllByRole('button', { name: 'Markera som klar' })
    expect(btn).toHaveLength(1)
    fireEvent.click(btn[0])
    await waitFor(() => expect(advanced).toEqual([{ assignmentId: 'a1', programDayId: 'd3' }]))
    expect(screen.getByRole('link', { name: 'Se hela programmet' }).getAttribute('href')).toBe('/o/o1/train/program/a1')
  })

  it('a rest marker gets "Vila — klar"; a paused assignment shows the paused sentence and no action', () => {
    mine.push(asg({ schedule: { mode: 'sequence', phase: 'active', next: day({ id: 'r', workout_id: null, workout: null, label: 'Vila', notes: null }), next_date: null, today: [], progress: { done: 3, total: 12 }, week: null, weekday: null, cursor: 3 } }))
    mine.push(asg({ id: 'a2', status: 'paused', program: { id: 'p2', name: 'Veckor', slug: 'v', schedule_mode: 'weekly', length_weeks: 6, deleted: false } }))
    renderPage()
    expect(screen.getByRole('button', { name: 'Vila — klar' })).toBeTruthy()
    expect(screen.getByText('Pausat — återuppta när du är redo.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Markera som klar' })).toBeNull()
  })

  it('weekly: today\'s cell renders as cards without an advance button; an empty cell says rest + next date', () => {
    const wd = day({ id: 'w', sequence_index: null, week_number: 2, weekday: 4, notes: null })
    mine.push(asg({ program: { id: 'p2', name: 'Veckor', slug: 'v', schedule_mode: 'weekly', length_weeks: 6, deleted: false }, schedule: { mode: 'weekly', phase: 'active', next: wd, next_date: '2026-08-27', today: [wd], progress: { done: 2, total: 6 }, week: 2, weekday: 4, cursor: null } }))
    renderPage()
    expect(screen.getByText('Vecka 2 av 6')).toBeTruthy()
    expect(screen.getByText('Pass A')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    mine.length = 0
    mine.push(asg({ program: { id: 'p2', name: 'Veckor', slug: 'v', schedule_mode: 'weekly', length_weeks: 6, deleted: false }, schedule: { mode: 'weekly', phase: 'active', next: wd, next_date: '2026-08-27', today: [], progress: { done: 2, total: 6 }, week: 2, weekday: 2, cursor: null } }))
    renderPage()
    expect(screen.getByText(/Vilodag idag\. Nästa: /)).toBeTruthy()
  })
})
