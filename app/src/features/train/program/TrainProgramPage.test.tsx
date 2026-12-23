import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../../../locales'
import type { Assignment, Plan, PlanItem } from '@/hooks/useAssignments'

let currentAssignment: Assignment | undefined
let assignmentError = false
let currentPlan: Plan | undefined
const openSessions: unknown[] = []
let mine: Assignment[] = []
const order: unknown[] = []
const starts: unknown[] = []
let startImpl: (p: unknown) => Promise<unknown> = async (p) => { starts.push(p); return { id: 's-new' } }

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'athlete' }) }))
vi.mock('@/hooks/useAssignments', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useAssignments')>()
  return {
    ...mod,
    useAssignment: () => ({ data: currentAssignment, isLoading: false, isError: assignmentError }),
    useMyAssignments: () => ({ data: mine, isLoading: false, isError: false }),
    useAssignmentTransition: () => ({ isPending: false, mutateAsync: async (p: unknown) => { order.push(p); return currentAssignment } }),
  }
})
vi.mock('@/hooks/usePlan', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/usePlan')>()
  return {
    ...mod,
    usePlan: () => ({ data: currentPlan, isLoading: false, isError: false }),
    useReorderPlan: () => ({ isPending: false, mutateAsync: async () => ({}) }),
    useSkipPlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
    useCompletePlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
    useRemovePlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
    useMovePlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
    useAddPlanItem: () => ({ isPending: false, mutateAsync: async () => ({}) }),
  }
})
vi.mock('@/hooks/useSessions', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useSessions')>()
  return {
    ...mod,
    useMySessions: () => ({ data: openSessions, isLoading: false, isError: false }),
    useStartSession: () => ({ isPending: false, mutateAsync: (p: unknown) => startImpl(p) }),
    useSession: () => ({ data: undefined }),
    useEndSession: () => ({ isPending: false, mutateAsync: async (p: unknown) => { order.push(p) } }),
  }
})

import { TrainProgramPage } from './TrainProgramPage'

const item = (id: string, position: number, over: Partial<PlanItem> = {}): PlanItem => ({
  id, position, status: 'planned', source: 'program', program_day_id: null,
  workout: { id: `w-${id}`, name: `Pass ${id.toUpperCase()}`, est_duration_min: 45, exercise_count: 3, deleted: false, cover_url: null },
  label: null, notes: null, is_optional: false, scheduled_date: null, scheduled_date_overridden: false,
  skip_note: null, session_id: null, status_changed_at: null, ...over,
})

const mkPlan = (over: Partial<Plan> = {}): Plan => ({
  mode: 'sequence', phase: 'active', plan_version: 5,
  next: item('a', 1),
  today: [item('a', 1)],
  upcoming: [item('b', 2)],
  optional: [],
  optional_now: [],
  finished: [],
  done_count: 0, skipped_count: 0, total_required: 2, next_date: null, ...over,
})

const mkAssignment = (over: Partial<Assignment> = {}): Assignment => ({
  id: 'a1', org_id: 'o1', program_id: 'p1', athlete_user_id: 'u1', assigned_by: null, status: 'active',
  start_date: '2026-08-01', notes: null, ended_at: null, created_at: '', updated_at: '',
  program: { id: 'p1', name: 'Grund', slug: 'grund', schedule_mode: 'sequence', length_weeks: null, deleted: false, cover_url: null },
  athlete: { user_id: 'u1', display_name: 'Alva' },
  plan_version: 5, plan: null, ...over,
})

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/o/o1/train/program/a1']}>
      <Routes>
        <Route path="/o/o1/train/program/:assignmentId" element={<TrainProgramPage />} />
        <Route path="/o/o1/train/session/:id" element={<p>SESSION</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('TrainProgramPage (plan queue, task 12)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    assignmentError = false
    currentAssignment = undefined
    currentPlan = undefined
    openSessions.length = 0; order.length = 0; mine = []
    starts.length = 0
    startImpl = async (p) => { starts.push(p); return { id: 's-new' } }
  })

  it('renders the grouped queue from usePlan: Nästa + Kommande sections with the item names', () => {
    const plan = mkPlan()
    currentAssignment = mkAssignment({ plan })
    currentPlan = plan
    renderPage()
    expect(screen.getByRole('heading', { name: 'Grund' })).toBeTruthy()
    expect(screen.getByText('Nästa')).toBeTruthy()
    expect(screen.getByText('Pass A')).toBeTruthy()
    expect(screen.getByText('Kommande')).toBeTruthy()
    expect(screen.getByText('Pass B')).toBeTruthy()
  })

  it('canEdit is false when the assignment is paused — no "Ändra" even with items to reorder', () => {
    const plan = mkPlan({ upcoming: [item('b', 2), item('c', 3)] })
    currentAssignment = mkAssignment({ status: 'paused', plan })
    currentPlan = plan
    renderPage()
    expect(screen.getByText('Kommande')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Ändra' })).toBeNull()
  })

  it('starting the next item from PlanList posts the session and navigates to it', async () => {
    const plan = mkPlan()
    currentAssignment = mkAssignment({ plan })
    currentPlan = plan
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /Pass A/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Starta nu' }))
    await waitFor(() => expect(starts).toEqual([{ assignment_id: 'a1', plan_item_id: 'a' }]))
    await waitFor(() => expect(screen.getByText('SESSION')).toBeTruthy())
  })

  it('a query error renders the not-found empty state', () => {
    assignmentError = true
    currentAssignment = undefined
    renderPage()
    expect(screen.getByText('Programmet hittades inte.')).toBeTruthy()
  })

  it('Återuppta while another program is active asks once before the switch', async () => {
    currentAssignment = mkAssignment({ status: 'paused', plan: mkPlan() })
    currentPlan = mkPlan()
    mine = [mkAssignment({ status: 'paused' }), mkAssignment({ id: 'a2', program_id: 'p2', program: { id: 'p2', name: 'Friåkaren', slug: 'f', schedule_mode: 'sequence', length_weeks: null, deleted: false, cover_url: null } })]
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Återuppta' }))
    expect(order).toEqual([])
    const ask = within(screen.getByTestId('switch-program'))
    expect(ask.getByText('Du följer redan Friåkaren. Den pausas, och du kan återuppta den när du vill.')).toBeTruthy()
    fireEvent.click(ask.getByRole('button', { name: 'Byt program' }))
    await waitFor(() => expect(order).toEqual([{ assignmentId: 'a1', transition: 'resume' }]))
  })

  it('Avsluta program with a session in progress: one question, the session is saved or thrown away first', async () => {
    currentAssignment = mkAssignment({ plan: mkPlan() })
    currentPlan = mkPlan()
    openSessions.push({ id: 's1', assignment_id: 'a1' })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Avsluta program' }))
    expect(screen.getByText(/Du har ett pass igång i programmet/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Avsluta program' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Spara passet och sluta' }))
    await waitFor(() => expect(order).toEqual([{ sessionId: 's1', how: 'finish' }, { assignmentId: 'a1', transition: 'complete' }]))
  })

  it('Avsluta program without a session: the question as before', async () => {
    currentAssignment = mkAssignment({ plan: mkPlan() })
    currentPlan = mkPlan()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Avsluta program' }))
    expect(screen.getByText('Avsluta Grund? Programmet markeras som klart.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Avsluta program' }))
    await waitFor(() => expect(order).toEqual([{ assignmentId: 'a1', transition: 'complete' }]))
  })
})
