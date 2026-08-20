import { describe, it, expect, vi, beforeEach } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../../../locales'
import { ApiError } from '@/lib/api-client'
import type { Assignment } from '@/hooks/useAssignments'
import type { ProgramDay } from '@/hooks/usePrograms'
import type { SessionListItem } from '@/hooks/useSessions'

const mine: Assignment[] = []
const advanced: unknown[] = []
const started: unknown[] = []
const openSessions: SessionListItem[] = []
let startImpl: (p: unknown) => Promise<{ id: string }> = async (p) => { started.push(p); return { id: 's-new' } }
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'athlete' }) }))
vi.mock('@/hooks/useAssignments', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useAssignments')>()
  return {
    ...mod,
    useMyAssignments: () => ({ data: mine, isLoading: false, isError: false }),
    useAdvanceAssignment: () => ({ isPending: false, mutateAsync: async (p: unknown) => { advanced.push(p); return mine[0] } }),
  }
})
vi.mock('@/hooks/useSessions', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useSessions')>()
  return {
    ...mod,
    useMySessions: () => ({ data: openSessions, isLoading: false, isError: false }),
    useStartSession: () => ({ isPending: false, mutateAsync: (p: unknown) => startImpl(p) }),
    useAbandonSession: () => ({ isPending: false, mutateAsync: async () => undefined }),
  }
})

import { TrainHomePage } from './TrainHomePage'

const day = (over: Partial<ProgramDay> = {}): ProgramDay => ({
  id: 'd3', workout_id: 'w1', sequence_index: 3, week_number: null, weekday: null, slot: 1, label: null, notes: 'Lätt idag.', is_optional: false,
  workout: { id: 'w1', name: 'Pass A', est_duration_min: 45, exercise_count: 3, deleted: false, cover_url: null }, ...over,
})
const asg = (over: Partial<Assignment>): Assignment => ({
  id: 'a1', org_id: 'o1', program_id: 'p1', athlete_user_id: 'u1', assigned_by: 'c', status: 'active', start_date: '2026-08-19', cursor_sequence_index: 2, notes: 'Kör lugnt.', ended_at: null,
  created_at: '', updated_at: '', program: { id: 'p1', name: 'Grund', slug: 'grund', schedule_mode: 'sequence', length_weeks: null, deleted: false, cover_url: null }, athlete: { user_id: 'u1', display_name: 'Alva' },
  schedule: { mode: 'sequence', phase: 'active', next: day(), next_date: null, today: [day()], progress: { done: 2, total: 12 }, week: null, weekday: null, cursor: 2 }, ...over,
})
const openSession = (): SessionListItem => ({
  id: 's-open', org_id: 'o1', athlete_user_id: 'u1', assignment_id: 'a1', program_day_id: 'd3', workout_id: 'w1', status: 'in_progress', started_at: '2026-08-19T10:00:00Z', completed_at: null,
  athlete_notes: null, rpe_session: null, corrects_session_id: null, workout: { id: 'w1', name: 'Pass A', slug: 'pass-a', description: null, est_duration_min: 45 }, day: null,
  program: { id: 'p1', name: 'Grund', schedule_mode: 'sequence' }, summary: { rows_total: 3, rows_logged: 1, done: 1, adjusted: 0, skipped: 0 }, athlete: { user_id: 'u1', display_name: 'Alva' }, created_at: '', updated_at: '',
})

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/o/o1/train']}>
      <Routes>
        <Route path="/o/o1/train" element={<TrainHomePage />} />
        <Route path="/o/o1/train/session/:id" element={<p>session page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('TrainHomePage (slice 6 + 7)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    mine.length = 0; advanced.length = 0; started.length = 0; openSessions.length = 0
    startImpl = async (p) => { started.push(p); return { id: 's-new' } }
  })

  it('no open assignment: the calm sentence + a link to the programs (never a coach page)', () => {
    renderPage()
    expect(screen.getByText('Jimmy har inte tilldelat ett program än.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Hitta program' }).getAttribute('href')).toBe('/o/o1/train/programs')
  })

  it('sequence workout day: program name, "Dag 3 av 12", the next-day card, Jimmy\'s note, ONE primary "Starta passet" → POST start → the session page; the secondary advance still exists', async () => {
    mine.push(asg({}))
    renderPage()
    expect(screen.getByRole('link', { name: 'Grund' })).toBeTruthy()
    expect(screen.getByText('Dag 3 av 12')).toBeTruthy()
    expect(screen.getByText('Pass A')).toBeTruthy()
    expect(screen.getByText('3 övningar · 45 min')).toBeTruthy()
    expect(screen.getByText('Lätt idag.')).toBeTruthy()
    expect(screen.getByText('Kör lugnt.')).toBeTruthy()
    const start = screen.getAllByRole('button', { name: 'Starta passet' })
    expect(start).toHaveLength(1)
    const secondary = screen.getByRole('button', { name: 'Markera som klar utan att logga' })
    fireEvent.click(secondary)
    await waitFor(() => expect(advanced).toEqual([{ assignmentId: 'a1', programDayId: 'd3' }]))
    fireEvent.click(start[0])
    await waitFor(() => expect(started).toEqual([{ assignment_id: 'a1', program_day_id: 'd3' }]))
    await waitFor(() => expect(screen.getByText('session page')).toBeTruthy())
  })

  it('a 409 session_in_progress on start navigates to the open session instead of showing an error', async () => {
    mine.push(asg({}))
    startImpl = async () => { throw new ApiError(409, 'session_in_progress', { error: 'session_in_progress', session_id: 's-open' }) }
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Starta passet' }))
    await waitFor(() => expect(screen.getByText('session page')).toBeTruthy())
  })

  it('an in-progress session: the resume card comes first ("Fortsätt passet" → session page) and every start button is hidden', () => {
    mine.push(asg({}))
    openSessions.push(openSession())
    renderPage()
    expect(screen.getByText('Pågående pass')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Fortsätt passet' }).getAttribute('href')).toBe('/o/o1/train/session/s-open')
    expect(screen.getByText(/1\/3/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Starta passet' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Markera som klar utan att logga' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Avbryt passet' })).toBeTruthy()
  })

  it('a rest marker gets "Vila — klar" (advance, no start); a paused assignment shows the paused sentence and no action', async () => {
    mine.push(asg({ schedule: { mode: 'sequence', phase: 'active', next: day({ id: 'r', workout_id: null, workout: null, label: 'Vila', notes: null }), next_date: null, today: [], progress: { done: 3, total: 12 }, week: null, weekday: null, cursor: 3 } }))
    mine.push(asg({ id: 'a2', status: 'paused', program: { id: 'p2', name: 'Veckor', slug: 'v', schedule_mode: 'weekly', length_weeks: 6, deleted: false, cover_url: null } }))
    renderPage()
    const rest = screen.getByRole('button', { name: 'Vila — klar' })
    expect(screen.queryByRole('button', { name: 'Starta passet' })).toBeNull()
    fireEvent.click(rest)
    await waitFor(() => expect(advanced).toEqual([{ assignmentId: 'a1', programDayId: 'r' }]))
    expect(screen.getByText('Pausat — återuppta när du är redo.')).toBeTruthy()
  })

  it('weekly: today\'s cell renders as cards with "Starta passet" only (nothing to advance); an empty cell says rest + next date', () => {
    const wd = day({ id: 'w', sequence_index: null, week_number: 2, weekday: 4, notes: null })
    mine.push(asg({ program: { id: 'p2', name: 'Veckor', slug: 'v', schedule_mode: 'weekly', length_weeks: 6, deleted: false, cover_url: null }, schedule: { mode: 'weekly', phase: 'active', next: wd, next_date: '2026-08-27', today: [wd], progress: { done: 2, total: 6 }, week: 2, weekday: 4, cursor: null } }))
    renderPage()
    expect(screen.getByText('Vecka 2 av 6')).toBeTruthy()
    expect(screen.getByText('Pass A')).toBeTruthy()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Starta passet' })).toBeTruthy()
    cleanup()
    mine.length = 0
    mine.push(asg({ program: { id: 'p2', name: 'Veckor', slug: 'v', schedule_mode: 'weekly', length_weeks: 6, deleted: false, cover_url: null }, schedule: { mode: 'weekly', phase: 'active', next: wd, next_date: '2026-08-27', today: [], progress: { done: 2, total: 6 }, week: 2, weekday: 2, cursor: null } }))
    renderPage()
    expect(screen.getByText(/Vilodag idag\. Nästa: /)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Starta passet' })).toBeNull()
  })
})
