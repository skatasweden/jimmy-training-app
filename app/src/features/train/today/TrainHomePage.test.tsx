import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../../../locales'
import { ApiError } from '@/lib/api-client'
import type { Assignment, Plan, PlanItem } from '@/hooks/useAssignments'
import type { SessionListItem } from '@/hooks/useSessions'

const mine: Assignment[] = []
const started: unknown[] = []
const finished: unknown[] = []
const skippedCalls: unknown[] = []
const openSessions: SessionListItem[] = []
let startImpl: (p: unknown) => Promise<{ id: string }> = async (p) => { started.push(p); return { id: 's-new' } }
let doneImpl: (p: unknown) => Promise<Assignment> = async (p) => { finished.push(p); return mine[0] }
let selfAssignImpl: (p: unknown) => Promise<Assignment> = async () => mine[0]

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'athlete' }) }))
vi.mock('@/hooks/useAssignments', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useAssignments')>()
  return {
    ...mod,
    useMyAssignments: () => ({ data: mine, isLoading: false, isError: false }),
    useSelfAssign: () => ({ isPending: false, mutateAsync: (p: unknown) => selfAssignImpl(p) }),
  }
})
vi.mock('@/hooks/usePlan', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/usePlan')>()
  return {
    ...mod,
    useSkipPlanItem: () => ({ isPending: false, mutateAsync: async (p: unknown) => { skippedCalls.push(p); return mine[0] } }),
    useCompletePlanItem: () => ({ isPending: false, mutateAsync: (p: unknown) => doneImpl(p) }),
    useReorderPlan: () => ({ isPending: false, mutateAsync: async () => mine[0] }),
    useRemovePlanItem: () => ({ isPending: false, mutateAsync: async () => mine[0] }),
    useMovePlanItem: () => ({ isPending: false, mutateAsync: async () => mine[0] }),
    useAddPlanItem: () => ({ isPending: false, mutateAsync: async () => mine[0] }),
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
vi.mock('@/hooks/useFavorites', () => ({ useMyFavorites: () => ({ data: [{ workout_id: 'wf', created_at: '', workout: { id: 'wf', name: 'TRX-favorit' } }] }) }))
vi.mock('@/hooks/useWorkouts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useWorkouts')>()
  return {
    ...mod,
    useWorkouts: () => ({ data: [{ id: 'w9', name: 'Extra pass' }], isLoading: false, isError: false }),
    useWorkout: (_org: string, id: string | undefined) => ({
      data: id ? {
        rows: [{ id: 'r1', position: 0, exercise_id: 'e1', superset_group: null, exercise: { id: 'e1', name: 'Knäböj' }, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 5, load: { kind: 'kg', value: 80 } }] } }],
        coach: { steps: [], totals: { steps: 2, timed_steps: 0, work_s: 0, rest_s: 120, estimated_s: 200 }, warnings: [] },
      } : undefined,
    }),
  }
})

import { TrainHomePage } from './TrainHomePage'

const item = (id: string, position: number, over: Partial<PlanItem> = {}): PlanItem => ({
  id, position, status: 'planned', source: 'program', program_day_id: null,
  workout: { id: `w-${id}`, name: `Pass ${id.toUpperCase()}`, est_duration_min: 45, exercise_count: 3, deleted: false, cover_url: null },
  label: null, notes: 'Lätt idag.', is_optional: false, scheduled_date: null, scheduled_date_overridden: false,
  skip_note: null, session_id: null, status_changed_at: null, ...over,
})
const seqPlan = (over: Partial<Plan> = {}): Plan => ({
  mode: 'sequence', phase: 'active', plan_version: 2,
  next: item('a', 2), today: [item('a', 2)],
  upcoming: [item('b', 3), item('c', 4), item('d', 5), item('e', 6), item('f', 7)],
  optional: [item('opt', 8, { is_optional: true, notes: null })],
  finished: [item('z', 1, { status: 'done', status_changed_at: '2026-08-20T10:00:00Z' })],
  done_count: 1, skipped_count: 0, total_required: 7, next_date: null, ...over,
})
const asg = (over: Partial<Assignment> = {}): Assignment => ({
  id: 'a1', org_id: 'o1', program_id: 'p1', athlete_user_id: 'u1', assigned_by: 'c', status: 'active',
  start_date: '2026-08-19', plan_version: 2, notes: 'Kör lugnt.', ended_at: null, created_at: '', updated_at: '',
  program: { id: 'p1', name: 'Friåkaren', slug: 'friakaren', schedule_mode: 'sequence', length_weeks: null, deleted: false, cover_url: null },
  athlete: { user_id: 'u1', display_name: 'Alva' }, plan: seqPlan(), ...over,
})
const openSession = (): SessionListItem => ({
  id: 's-open', org_id: 'o1', athlete_user_id: 'u1', assignment_id: 'a1', program_day_id: null, plan_item_id: 'a', workout_id: 'w-a',
  status: 'in_progress', started_at: '2026-08-19T10:00:00Z', completed_at: null, athlete_notes: null, rpe_session: null, corrects_session_id: null,
  workout: { id: 'w-a', name: 'Pass A', slug: 'pass-a', description: null, est_duration_min: 45 }, day: null,
  program: { id: 'p1', name: 'Friåkaren', schedule_mode: 'sequence' }, summary: { rows_total: 3, rows_logged: 1, done: 1, adjusted: 0, skipped: 0 },
  athlete: { user_id: 'u1', display_name: 'Alva' }, created_at: '', updated_at: '',
})

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/o/o1/train']}>
      <Routes>
        <Route path="/o/o1/train" element={<TrainHomePage />} />
        <Route path="/o/o1/train/session/:id" element={<p>session page</p>} />
        <Route path="/o/o1/train/program/:assignmentId" element={<p>program page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('TrainHomePage (plan queue)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    mine.length = 0; started.length = 0; finished.length = 0; skippedCalls.length = 0; openSessions.length = 0
    startImpl = async (p) => { started.push(p); return { id: 's-new' } }
    doneImpl = async (p) => { finished.push(p); return mine[0] }
    selfAssignImpl = async () => mine[0]
  })

  it('no open assignment: calm sentence + link (never a coach page)', () => {
    renderPage()
    expect(screen.getByText('Inget program än. Följ ett för att komma igång.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Hitta program' }).getAttribute('href')).toBe('/o/o1/train/programs')
  })

  it('NÄSTA card: name, "1 av 7 klara", ONE primary Starta passet → POST {assignment_id, plan_item_id} → session page; two quiet actions', async () => {
    mine.push(asg())
    renderPage()
    expect(screen.getByRole('link', { name: 'Friåkaren' })).toBeTruthy()
    expect(screen.getByText('1 av 7 klara')).toBeTruthy()
    expect(screen.getByText('Pass A')).toBeTruthy()
    expect(screen.getByText('Kör lugnt.')).toBeTruthy()
    const start = screen.getAllByRole('button', { name: 'Starta passet' })
    expect(start).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Hoppa över' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Gör ett annat/ })).toBeTruthy()
    fireEvent.click(start[0])
    await waitFor(() => expect(started).toEqual([{ assignment_id: 'a1', plan_item_id: 'a' }]))
    await waitFor(() => expect(screen.getByText('session page')).toBeTruthy())
  })

  it('Hoppa över expands the inline reason panel (no overlay) and skips with the chip text', async () => {
    mine.push(asg())
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Hoppa över' }))
    const panel = screen.getByTestId('skip-panel')
    fireEvent.click(within(panel).getByRole('button', { name: 'Sjuk' }))
    fireEvent.click(within(panel).getByRole('button', { name: 'Hoppa över' }))
    await waitFor(() => expect(skippedCalls).toEqual([{ itemId: 'a', reason: 'Sjuk' }]))
  })

  it('Gör ett annat ▸ opens the ONE sheet: Favoriter → ad hoc start; a plan row starts THAT item', async () => {
    mine.push(asg())
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /Gör ett annat/ }))
    const sheet = screen.getByRole('dialog')
    fireEvent.click(within(sheet).getAllByRole('button', { name: 'Starta passet' })[0]) // TRX favourite
    await waitFor(() => expect(started).toEqual([{ workout_id: 'wf' }]))
  })

  it('KOMMANDE shows 4 rows + "Visa alla (5)" to the program page; a row opens the item panel with Gjort utanför appen', async () => {
    mine.push(asg())
    renderPage()
    expect(screen.getAllByTestId('upcoming-row')).toHaveLength(4)
    expect(screen.getByRole('link', { name: 'Visa alla (5)' }).getAttribute('href')).toBe('/o/o1/train/program/a1')
    fireEvent.click(screen.getByRole('button', { name: /Pass B/ }))
    fireEvent.click(within(screen.getByTestId('plan-item-panel')).getByRole('button', { name: 'Gjort utanför appen' }))
    await waitFor(() => expect(finished).toEqual([{ itemId: 'b' }]))
  })

  it('rest marker next: card says Vila with ONE button Klar → done; VALFRITT strip starts optional items', async () => {
    mine.push(asg({ plan: seqPlan({ next: item('r', 2, { workout: null, label: 'Vila', notes: null }), today: [], upcoming: [] }) }))
    renderPage()
    const rest = screen.getByRole('button', { name: 'Klar' })
    expect(screen.queryByRole('button', { name: 'Starta passet' })).toBeNull()
    fireEvent.click(rest)
    await waitFor(() => expect(finished).toEqual([{ itemId: 'r' }]))
    expect(screen.getByText('Valfritt när som helst')).toBeTruthy()
    expect(screen.getByText('Pass OPT')).toBeTruthy()
  })

  it('in-progress session: resume card first, EVERY start hidden (card, sheet rows, panels) — skip stays available', () => {
    mine.push(asg())
    openSessions.push(openSession())
    renderPage()
    expect(screen.getByText('Pågående pass')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Starta passet' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Starta nu' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Hoppa över' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Gör ett annat/ }))
    const sheet = screen.getByRole('dialog')
    expect(within(sheet).queryByRole('button', { name: 'Starta passet' })).toBeNull()
    expect(within(sheet).getAllByRole('button', { name: 'Lägg in i planen' }).length).toBeGreaterThan(0)
  })

  it('a 409 session_in_progress on start navigates to the open session', async () => {
    mine.push(asg())
    startImpl = async () => { throw new ApiError(409, 'session_in_progress', { error: 'session_in_progress', session_id: 's-open' }) }
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Starta passet' }))
    await waitFor(() => expect(screen.getByText('session page')).toBeTruthy())
  })

  it('completion celebration: when a mutation returns status completed, the card becomes "Du är igenom …" with Börja om + Hitta ett nytt program, and survives a /mine refetch that drops the assignment', async () => {
    mine.push(asg())
    doneImpl = async () => {
      mine.length = 0 // simulate the completing mutation's own invalidation refetching /mine and dropping the now-completed assignment
      return asg({ status: 'completed', ended_at: '2026-08-24T10:00:00Z', plan: seqPlan({ phase: 'ended', next: null, today: [], upcoming: [], done_count: 7 }) })
    }
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /Pass B/ }))
    fireEvent.click(within(screen.getByTestId('plan-item-panel')).getByRole('button', { name: 'Gjort utanför appen' }))
    await waitFor(() => expect(screen.getByText('Du är igenom Friåkaren. Bra jobbat!')).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Börja om' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Hitta ett nytt program' })).toBeTruthy()
    expect(screen.queryByTestId('assignment-card')).toBeNull()
    expect(screen.queryByText('Inget program än. Följ ett för att komma igång.')).toBeNull()
  })

  it('a failed Börja om leaves the calm sentence visible on the celebration card (not silent)', async () => {
    mine.push(asg())
    doneImpl = async () => asg({ status: 'completed', ended_at: '2026-08-24T10:00:00Z', plan: seqPlan({ phase: 'ended', next: null, today: [], upcoming: [], done_count: 7 }) })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /Pass B/ }))
    fireEvent.click(within(screen.getByTestId('plan-item-panel')).getByRole('button', { name: 'Gjort utanför appen' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Börja om' })).toBeTruthy())
    selfAssignImpl = async () => { throw new ApiError(500, 'generic', { error: 'generic' }) }
    fireEvent.click(screen.getByRole('button', { name: 'Börja om' }))
    await waitFor(() => expect(within(screen.getByTestId('completion-card')).getByText('Något gick fel. Försök igen.')).toBeTruthy())
  })

  it('weekly: the card shows the date; an overdue next shows the quiet from-sentence; paused shows the paused sentence', () => {
    const wk = item('m', 1, { scheduled_date: '2026-08-17', notes: null })
    mine.push(asg({ program: { id: 'p2', name: 'Veckor', slug: 'v', schedule_mode: 'weekly', length_weeks: 2, deleted: false, cover_url: null }, plan: seqPlan({ mode: 'weekly', next: wk, today: [], upcoming: [item('t', 2, { scheduled_date: '2026-08-27', notes: null })], next_date: '2026-08-17' }) }))
    mine.push(asg({ id: 'a2', status: 'paused' }))
    renderPage()
    expect(screen.getByText(/från/)).toBeTruthy()
    expect(screen.queryByText(/17 aug.*från/)).toBeNull() // the date is not printed twice
    expect(screen.getByText('Pausat — återuppta när du är redo.')).toBeTruthy()
  })

  it('ended-but-still-active plan (transient state before refetch) shows the calm ended sentence, never silent', () => {
    mine.push(asg({ plan: seqPlan({ phase: 'ended', next: null, today: [], upcoming: [], done_count: 7 }) }))
    renderPage()
    expect(screen.getByText('Programmet är klart. Bra jobbat!')).toBeTruthy()
  })
})
