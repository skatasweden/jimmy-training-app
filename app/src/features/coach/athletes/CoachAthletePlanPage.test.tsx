import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../../../locales'
import type { Assignment, Plan, PlanItem } from '@/hooks/useAssignments'

const skipped: unknown[] = []
let assignmentAthleteUserId = 'u1'
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'coach' }) }))
vi.mock('@/hooks/useMembers', () => ({ useMembers: () => ({ data: [{ user_id: 'u1', display_name: 'Alva', email: 'a@x.se', role: 'athlete' }], isLoading: false }) }))
vi.mock('@/hooks/usePlan', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/usePlan')>()
  return {
    ...mod,
    usePlan: () => ({ data: plan(), isLoading: false, isError: false }),
    useSkipPlanItem: () => ({ isPending: false, mutateAsync: async (p: unknown) => { skipped.push(p); return {} } }),
    useCompletePlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
    useReorderPlan: () => ({ isPending: false, mutateAsync: async () => ({}) }),
    useRemovePlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
    useMovePlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
    useAddPlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
  }
})
vi.mock('@/hooks/useAssignments', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useAssignments')>()
  return { ...mod, useAssignment: () => ({ data: asg(), isLoading: false, isError: false }) }
})

import { CoachAthletePlanPage } from './CoachAthletePlanPage'

const item = (id: string, position: number, over: Partial<PlanItem> = {}): PlanItem => ({
  id, position, status: 'planned', source: 'program', program_day_id: null,
  workout: { id: `w-${id}`, name: `Pass ${id.toUpperCase()}`, est_duration_min: null, exercise_count: 2, deleted: false, cover_url: null },
  label: null, notes: null, is_optional: false, scheduled_date: null, scheduled_date_overridden: false,
  skip_note: null, session_id: null, status_changed_at: null, ...over,
})
const plan = (): Plan => ({
  mode: 'sequence', phase: 'active', plan_version: 1, next: item('a', 1), today: [item('a', 1)],
  upcoming: [item('b', 2)], optional: [], finished: [item('z', 0, { status: 'done', session_id: 's1', status_changed_at: '2026-08-20T10:00:00Z' })],
  done_count: 1, skipped_count: 0, total_required: 3, next_date: null,
})
const asg = (): Assignment => ({
  id: 'a1', org_id: 'o1', program_id: 'p1', athlete_user_id: assignmentAthleteUserId, assigned_by: 'c', status: 'active',
  start_date: '2026-08-19', plan_version: 1, notes: null, ended_at: null, created_at: '', updated_at: '',
  program: { id: 'p1', name: 'Friåkaren', slug: 'f', schedule_mode: 'sequence', length_weeks: null, deleted: false, cover_url: null },
  athlete: { user_id: assignmentAthleteUserId, display_name: 'Alva' }, plan: plan(),
})

describe('CoachAthletePlanPage', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); skipped.length = 0; assignmentAthleteUserId = 'u1' })

  it('renders the athlete + program header, the shared PlanList, done links to the COACH session page, and the coach can skip', async () => {
    render(
      <MemoryRouter initialEntries={['/o/o1/coach/athletes/u1/plan/a1']}>
        <Routes><Route path="/o/o1/coach/athletes/:userId/plan/:assignmentId" element={<CoachAthletePlanPage />} /></Routes>
      </MemoryRouter>,
    )
    expect(screen.getByText('Alva')).toBeTruthy()
    expect(screen.getByText('Friåkaren')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Klara \(1\)/ }))
    expect(screen.getByTestId('finished-z').querySelector('a')?.getAttribute('href')).toBe('/o/o1/coach/athletes/u1/sessions/s1')
    fireEvent.click(screen.getByRole('button', { name: /Pass B/ }))
    const panel = screen.getByTestId('plan-item-panel')
    fireEvent.click(within(panel).getByRole('button', { name: 'Hoppa över' }))
    const sp = screen.getByTestId('skip-panel')
    fireEvent.click(within(sp).getByRole('button', { name: 'Hoppa över' }))
    await screen.findByText('Kommande')
    expect(skipped).toEqual([{ itemId: 'b', reason: null }])
  })

  it('assignment belongs to a DIFFERENT athlete than the route :userId → notFound only, no plan content leaks', () => {
    assignmentAthleteUserId = 'u2'
    render(
      <MemoryRouter initialEntries={['/o/o1/coach/athletes/u1/plan/a1']}>
        <Routes><Route path="/o/o1/coach/athletes/:userId/plan/:assignmentId" element={<CoachAthletePlanPage />} /></Routes>
      </MemoryRouter>,
    )
    expect(screen.getByText('Programmet hittades inte.')).toBeTruthy()
    expect(screen.queryByText('Pass A')).toBeNull()
    expect(screen.queryByText('Friåkaren')).toBeNull()
    expect(screen.queryByText('Kommande')).toBeNull()
    expect(screen.queryByRole('button', { name: /Klara/ })).toBeNull()
    expect(screen.queryByTestId('finished-z')).toBeNull()
  })
})
