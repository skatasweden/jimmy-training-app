import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import i18n from '../../../locales'
import { ApiError } from '@/lib/api-client'
import { localToday, type Assignment, type Plan, type PlanItem } from '@/hooks/useAssignments'
import type { SessionListItem } from '@/hooks/useSessions'

const mine: Assignment[] = []
const started: unknown[] = []
const ended: unknown[] = []
const finished: unknown[] = []
const skippedCalls: unknown[] = []
const openSessions: SessionListItem[] = []
const transitions: unknown[] = []
const restarted: unknown[] = []
/** What GET /assignments/:id answers for the program a session just finished (router state). */
let trained: { data?: Assignment; isFetching: boolean } = { isFetching: false }
let openMedia: unknown[] = []
let peekRows: unknown[] | null = null
let startImpl: (p: unknown) => Promise<{ id: string }> = async (p) => { started.push(p); return { id: 's-new' } }
let doneImpl: (p: unknown) => Promise<Assignment> = async (p) => { finished.push(p); return mine[0] }
let selfAssignImpl: (p: unknown) => Promise<Assignment> = async () => mine[0]

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'athlete' }) }))
vi.mock('@/hooks/useAssignments', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useAssignments')>()
  return {
    ...mod,
    useMyAssignments: () => ({ data: mine, isLoading: false, isError: false }),
    useAssignment: (_org: string, id: string | undefined) => (id ? trained : { data: undefined, isFetching: false }),
    useAssignmentTransition: () => ({ isPending: false, mutateAsync: async (p: unknown) => { transitions.push(p); return mine[0] } }),
    useSelfAssign: () => ({ isPending: false, mutateAsync: (p: unknown) => { restarted.push(p); return selfAssignImpl(p) } }),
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
    useSession: () => ({ data: { workout: { name: 'Pass PÅGÅR' }, media: openMedia } }),
    useEndSession: () => ({ isPending: false, mutateAsync: async (p: unknown) => { ended.push(p) } }),
  }
})
const openQuestions: { data: unknown[] } = { data: [] }
vi.mock('@/hooks/useAbilityTests', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/hooks/useAbilityTests')>()), useOpenQuestions: () => openQuestions, useAnswerQuestion: () => ({ mutateAsync: vi.fn(), isPending: false }) }))
const favorites: unknown[] = []
vi.mock('@/hooks/useFavorites', () => ({ useMyFavorites: () => ({ data: favorites }) }))
vi.mock('@/hooks/useWorkouts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useWorkouts')>()
  return {
    ...mod,
    useWorkouts: () => ({ data: [{ id: 'w9', name: 'Extra pass' }], isLoading: false, isError: false }),
    useWorkout: (_org: string, id: string | undefined) => ({
      data: id ? {
        rows: peekRows ?? [{ id: 'r1', position: 0, exercise_id: 'e1', superset_group: null, exercise: { id: 'e1', name: 'Knäböj' }, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }, { reps: 5, load: { kind: 'kg', value: 80 } }] } }],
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
  optional_now: [item('opt', 8, { is_optional: true, notes: null })],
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
  status: 'in_progress', started_at: '2026-08-19T10:00:00Z', completed_at: null, athlete_notes: null, rpe_session: null, corrects_session_id: null, is_test: false,
  workout: { id: 'w-a', name: 'Pass A', slug: 'pass-a', description: null, est_duration_min: 45 }, day: null,
  program: { id: 'p1', name: 'Friåkaren', schedule_mode: 'sequence' }, summary: { rows_total: 3, rows_logged: 1, done: 1, adjusted: 0, skipped: 0 },
  athlete: { user_id: 'u1', display_name: 'Alva' }, created_at: '', updated_at: '',
})

function StateProbe() { return <span data-testid="router-state">{JSON.stringify(useLocation().state)}</span> }

function renderPage(state?: unknown) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/o/o1/train', state }]}>
      <Routes>
        <Route path="/o/o1/train" element={<><TrainHomePage /><StateProbe /></>} />
        <Route path="/o/o1/train/session/:id" element={<p>session page</p>} />
        <Route path="/o/o1/train/program/:assignmentId" element={<p>program page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('TrainHomePage (plan queue)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    mine.length = 0; started.length = 0; ended.length = 0; finished.length = 0; skippedCalls.length = 0; openSessions.length = 0; transitions.length = 0; restarted.length = 0
    trained = { isFetching: false }; openMedia = []; peekRows = null
    favorites.splice(0, favorites.length, { workout_id: 'wf', created_at: '', workout: { id: 'wf', name: 'TRX-favorit' } })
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

  it('the skip panel starts on Annat (always one reason chosen) and a written comment goes along: "Annat", then "Ont – knät"', async () => {
    mine.push(asg())
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Hoppa över' }))
    let panel = screen.getByTestId('skip-panel')
    expect(within(panel).getByRole('button', { name: 'Annat' }).getAttribute('aria-pressed')).toBe('true')
    expect(within(panel).getByRole('button', { name: 'Sjuk' }).getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(within(panel).getByRole('button', { name: 'Annat' })) // tapping the chosen one keeps it
    expect(within(panel).getByRole('button', { name: 'Annat' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(panel).getByRole('button', { name: 'Hoppa över' }))
    await waitFor(() => expect(skippedCalls).toEqual([{ itemId: 'a', reason: 'Annat' }]))
    fireEvent.click(screen.getByRole('button', { name: 'Hoppa över' }))
    panel = screen.getByTestId('skip-panel')
    fireEvent.click(within(panel).getByRole('button', { name: 'Ont' }))
    fireEvent.change(within(panel).getByTestId('skip-comment'), { target: { value: '  knät ' } })
    fireEvent.click(within(panel).getByRole('button', { name: 'Hoppa över' }))
    await waitFor(() => expect(skippedCalls).toEqual([{ itemId: 'a', reason: 'Annat' }, { itemId: 'a', reason: 'Ont – knät' }]))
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

  it('VALFRITT lists optional_now (this week\'s bonus items), not every bonus item of the plan', () => {
    const now = item('opt', 8, { is_optional: true, notes: null })
    const later = item('later', 9, { is_optional: true, notes: null })
    mine.push(asg({ plan: seqPlan({ optional: [now, later], optional_now: [now] }) }))
    renderPage()
    expect(screen.getByText('Pass OPT')).toBeTruthy()
    expect(screen.queryByText('Pass LATER')).toBeNull()
  })

  it('in-progress session: resume card first, and every start stays available (the switch dialog decides)', () => {
    mine.push(asg())
    openSessions.push(openSession())
    renderPage()
    expect(screen.getByText('Pågående pass')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Starta passet' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Starta nu' }).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: /Gör ett annat/ }))
    expect(within(screen.getByRole('dialog')).getAllByRole('button', { name: 'Starta passet' }).length).toBeGreaterThan(0)
  })

  // the owner's list §10 scenario 9: an old open session is a question, never an error
  it('scenario 9: a 409 session_in_progress asks "Fortsätt, spara eller släng?" — Fortsätt opens the old one and starts nothing', async () => {
    mine.push(asg())
    startImpl = async () => { throw new ApiError(409, 'session_in_progress', { error: 'session_in_progress', session_id: 's-open' }) }
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Starta passet' }))
    const dialog = await screen.findByRole('dialog', { name: 'Du har ett pass igång' })
    expect(within(dialog).getByText('Pass PÅGÅR')).toBeTruthy()
    expect(within(dialog).getByText('Fortsätta, spara eller slänga det?')).toBeTruthy()
    for (const name of [/Fortsätt det/, /Spara det/, /Släng det/]) expect(within(dialog).getByRole('button', { name })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: /Fortsätt det/ }))
    await waitFor(() => expect(screen.getByText('session page')).toBeTruthy())
    expect(ended).toEqual([])
    expect(started).toEqual([])
  })

  it('scenario 9: Släng asks once more, throws the old one away, then starts the new one and opens it', async () => {
    mine.push(asg())
    let calls = 0
    startImpl = async (p) => {
      calls += 1
      if (calls === 1) throw new ApiError(409, 'session_in_progress', { error: 'session_in_progress', session_id: 's-open' })
      started.push(p); return { id: 's-new' }
    }
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Starta passet' }))
    const dialog = await screen.findByRole('dialog', { name: 'Du har ett pass igång' })
    fireEvent.click(within(dialog).getByRole('button', { name: /Släng det/ }))
    expect(ended).toEqual([]) // only asked so far
    fireEvent.click(within(screen.getByTestId('switch-discard-confirm')).getByRole('button', { name: 'Släng' }))
    await waitFor(() => expect(screen.getByText('session page')).toBeTruthy())
    expect(ended).toEqual([{ sessionId: 's-open', how: 'discard' }])
    expect(started).toEqual([{ assignment_id: 'a1', plan_item_id: expect.any(String) }])
  })

  it('Avbryt in the switch dialog changes nothing: no session ended, none started, still on Idag', async () => {
    mine.push(asg())
    startImpl = async () => { throw new ApiError(409, 'session_in_progress', { error: 'session_in_progress', session_id: 's-open' }) }
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Starta passet' }))
    const dialog = await screen.findByRole('dialog', { name: 'Du har ett pass igång' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Avbryt' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Du har ett pass igång' })).toBeNull())
    expect(ended).toEqual([])
    expect(screen.queryByText('session page')).toBeNull()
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

  it('weekly: the card shows the date; an overdue next shows the quiet from-sentence', () => {
    const wk = item('m', 1, { scheduled_date: '2026-08-17', notes: null })
    mine.push(asg({ program: { id: 'p2', name: 'Veckor', slug: 'v', schedule_mode: 'weekly', length_weeks: 2, deleted: false, cover_url: null }, plan: seqPlan({ mode: 'weekly', next: wk, today: [], upcoming: [item('t', 2, { scheduled_date: '2026-08-27', notes: null })], next_date: '2026-08-17' }) }))
    renderPage()
    expect(screen.getByText(/från/)).toBeTruthy()
    expect(screen.queryByText(/17 aug.*från/)).toBeNull() // the date is not printed twice
  })

  it('ended-but-still-active plan (transient state before refetch) shows the calm ended sentence, never silent', () => {
    mine.push(asg({ plan: seqPlan({ phase: 'ended', next: null, today: [], upcoming: [], done_count: 7 }) }))
    renderPage()
    expect(screen.getByText('Programmet är klart. Bra jobbat!')).toBeTruthy()
  })

  // ── one program at a time (spec 2026-12-23 §E) ──────────────────────────────────────────────
  const program = (id: string, name: string): Assignment['program'] => ({ id, name, slug: id, schedule_mode: 'sequence', length_weeks: null, deleted: false, cover_url: null })

  it('shows the active program only: a paused one beside it is not on Idag', () => {
    mine.push(asg({ id: 'a2', program_id: 'p2', status: 'paused', program: program('p2', 'Grund') }), asg())
    renderPage()
    expect(screen.getAllByTestId('assignment-card')).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'Friåkaren' })).toBeTruthy()
    expect(screen.queryByText('Grund')).toBeNull()
    expect(screen.queryByTestId('paused-card')).toBeNull()
  })

  it('nothing active but something paused: one quiet card with the program paused last and Återuppta, without a question', async () => {
    mine.push(
      asg({ id: 'a2', program_id: 'p2', status: 'paused', paused_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-22T10:00:00Z', program: program('p2', 'Grund') }),
      asg({ id: 'a3', program_id: 'p3', status: 'paused', paused_at: '2026-12-20T10:00:00Z', updated_at: '2026-12-20T10:00:00Z', program: program('p3', 'Höstkraft') }),
    )
    renderPage()
    const card = within(screen.getByTestId('paused-card'))
    expect(card.getByRole('link', { name: 'Höstkraft' }).getAttribute('href')).toBe('/o/o1/train/program/a3')
    expect(card.getByText('Pausat · 1 av 7 klara')).toBeTruthy()
    expect(screen.queryByText('Grund')).toBeNull()
    expect(screen.queryByText('Inget program än. Följ ett för att komma igång.')).toBeNull()
    fireEvent.click(card.getByRole('button', { name: 'Återuppta' }))
    await waitFor(() => expect(transitions).toEqual([{ assignmentId: 'a3', transition: 'resume' }]))
    expect(screen.queryByTestId('switch-program')).toBeNull()
  })

  // ── bugs 22 / 32: the last workout trained in the player ─────────────────────────────────────
  const completed = () => asg({ status: 'completed', ended_at: '2026-12-23T10:00:00Z', plan: seqPlan({ phase: 'ended', next: null, today: [], upcoming: [], done_count: 7 }) })

  it('coming from the session that finished the program: "Du är igenom …", and the router state is used up', async () => {
    trained = { data: completed(), isFetching: false }
    renderPage({ finishedAssignmentId: 'a1' })
    expect(screen.getByText('Du är igenom Friåkaren. Bra jobbat!')).toBeTruthy()
    expect(screen.queryByText('Inget program än. Följ ett för att komma igång.')).toBeNull()
    await waitFor(() => expect(screen.getByTestId('router-state').textContent).toBe('null'))
    expect(screen.getByText('Du är igenom Friåkaren. Bra jobbat!')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Börja om' }))
    await waitFor(() => expect(restarted).toEqual([{ program_id: 'p1' }]))
    await waitFor(() => expect(screen.queryByTestId('completion-card')).toBeNull())
  })

  it('coming from an ordinary session: no celebration; while the program is read, "Inget program än" waits', () => {
    trained = { isFetching: true }
    const { unmount } = renderPage({ finishedAssignmentId: 'a1' })
    expect(screen.queryByText('Inget program än. Följ ett för att komma igång.')).toBeNull()
    expect(screen.queryByTestId('completion-card')).toBeNull()
    unmount()
    mine.push(asg())
    trained = { data: asg(), isFetching: false }
    renderPage({ finishedAssignmentId: 'a1' })
    expect(screen.queryByTestId('completion-card')).toBeNull()
    expect(screen.getByTestId('assignment-card')).toBeTruthy()
  })

  it('Börja om while another program is active asks before the switch', async () => {
    mine.push(asg({ id: 'a2', program_id: 'p2', program: program('p2', 'Grund') }))
    trained = { data: completed(), isFetching: false }
    renderPage({ finishedAssignmentId: 'a1' })
    fireEvent.click(screen.getByRole('button', { name: 'Börja om' }))
    const sheet = within(screen.getByTestId('switch-program'))
    expect(sheet.getByText('Du följer redan Grund. Den pausas, och du kan återuppta den när du vill.')).toBeTruthy()
    expect(restarted).toEqual([])
    fireEvent.click(sheet.getByRole('button', { name: 'Byt program' }))
    await waitFor(() => expect(restarted).toEqual([{ program_id: 'p1' }]))
  })

  // ── bug 27: the green card throws the session away the way the player does ───────────────────
  it('Släng passet on the resume card says what happens, asks once and discards (restorable)', async () => {
    mine.push(asg())
    openSessions.push(openSession())
    openMedia = [{ id: 'm1' }]
    renderPage()
    const card = within(screen.getByTestId('resume-card'))
    fireEvent.click(card.getByRole('button', { name: 'Släng passet' }))
    expect(card.getByText(/Du kan återställa det bland raderade pass\./)).toBeTruthy()
    expect(card.getByText(/Bilderna och filmerna du lagt till tas bort\./)).toBeTruthy()
    expect(ended).toEqual([])
    fireEvent.click(card.getByRole('button', { name: 'Avbryt' }))
    expect(card.queryByText(/Du kan återställa det/)).toBeNull()
    fireEvent.click(card.getByRole('button', { name: 'Släng passet' }))
    fireEvent.click(card.getByRole('button', { name: 'Släng' }))
    await waitFor(() => expect(ended).toEqual([{ sessionId: 's-open', how: 'discard' }]))
  })

  // ── bug 53 ───────────────────────────────────────────────────────────────────────────────────
  it('the preview shows that exercises are a superset (A1, A2); a letter on one row alone is no superset', () => {
    const row = (id: string, name: string, superset_group: string | null) => ({ id, position: 0, exercise_id: id, superset_group, exercise: { id, name }, prescription: { sets: [{ reps: 6 }] } })
    peekRows = [row('r1', 'Frontböj', 'A'), row('r2', 'Knäböj', 'a'), row('r3', 'Rodd', 'B'), row('r4', 'Plankan', null)]
    mine.push(asg())
    renderPage()
    const peek = within(screen.getByTestId('workout-peek'))
    expect(peek.getAllByRole('listitem').map((li) => li.firstElementChild?.textContent)).toEqual(['A1Frontböj', 'A2Knäböj', 'Rodd', 'Plankan'])
  })

  // ── bug 24 ───────────────────────────────────────────────────────────────────────────────────
  it('Gör ett annat: the plan\'s next workout started from Favoriter counts in the plan', async () => {
    favorites.splice(0, favorites.length, { workout_id: 'w-a', created_at: '', workout: { id: 'w-a', name: 'Pass A' } })
    mine.push(asg())
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /Gör ett annat/ }))
    fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: 'Starta passet' })[0])
    await waitFor(() => expect(started).toEqual([{ assignment_id: 'a1', plan_item_id: 'a' }]))
  })

  // ── bug 21 ───────────────────────────────────────────────────────────────────────────────────
  it('weekly: rest days that have passed are not among the small cards, and today\'s workout comes first when Nästa is an older one', () => {
    const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return localToday(d) }
    const at = (id: string, position: number, n: number, over: Partial<PlanItem> = {}) => item(id, position, { scheduled_date: day(n), notes: null, ...over })
    mine.push(asg({
      program: { ...program('p2', 'Veckor')!, schedule_mode: 'weekly', length_weeks: 2 },
      plan: seqPlan({
        mode: 'weekly', next: at('a', 1, -3), today: [at('d', 4, 0)], optional: [], optional_now: [],
        upcoming: [at('b', 2, -2, { workout: null, label: 'Gammal vila' }), at('c', 3, -1), at('d', 4, 0), at('e', 5, 1, { workout: null, label: 'Vila i morgon' }), at('f', 6, 2)],
      }),
    }))
    renderPage()
    const cards = screen.getAllByTestId('upcoming-row')
    expect(cards.map((c) => within(c).getByText(/Pass|vila|Vila/).textContent)).toEqual(['Pass D', 'Pass C', 'Vila i morgon', 'Pass F'])
    expect(within(cards[0]).getByText('Idag')).toBeTruthy()
  })
})
