import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import i18n from '../../locales'
import { ApiError } from '@/lib/api-client'

const program = {
  id: 'p1',
  name: 'Vinterblock',
  description: 'Bas inför säsongen.',
  category: 'Skidor',
  schedule_mode: 'sequence',
  length_weeks: null,
  day_count: 2,
  cover_url: null,
  creator: { org_id: 'o1', user_id: 'u1', name: 'Finsk Sisu', avatar_url: null },
  rating: { average: 4.5, count: 2 },
  days: [
    {
      sequence_index: 1, week_number: null, weekday: null, slot: 1, label: null, notes: null, is_optional: false,
      workout: {
        name: 'Underkropp', est_duration_min: 40, cover_url: null,
        rows: [{ position: 0, superset_group: null, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 100 } }] }, exercise: { name: 'Frontböj', description: 'Upprätt.', video_url: null, media: { image_url: null, video_url: null } } }],
      },
    },
    { sequence_index: 2, week_number: null, weekday: null, slot: 1, label: 'Vila', notes: null, is_optional: false, workout: null },
  ],
}
const followMutate = vi.fn()
let reviews: unknown = { rating: { average: 4.5, count: 2 }, mine: null, can_review: false, reason: 'not_followed', items: [], has_more: false }
let assignments: Array<{ id: string; program_id: string }> = []
vi.mock('@/hooks/useExplore', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useExploreProgram: () => ({ data: program, isLoading: false, isError: false }),
  useFollowProgram: () => ({ mutateAsync: followMutate, isPending: false }),
  useProgramReviews: () => ({ data: reviews, isError: false }),
  useSaveReview: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRemoveReview: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/hooks/usePrograms', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePrograms: () => ({ data: [{ id: 'p9', source_program_id: 'p1' }], isLoading: false }),
}))
vi.mock('@/hooks/useAssignments', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMyAssignments: () => ({ data: assignments, isLoading: false }),
  useSelfAssign: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAssignmentTransition: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/hooks/useOrganizations', () => ({
  useMySpace: () => ({ id: 'po1', name: 'Fia', slug: 'u-x', role: 'owner', is_personal: true, created_at: '' }),
}))
vi.mock('@/lib/auth', () => ({ spaceLanding: (id: string) => `/o/${id}/train` }))

import { ExploreProgramPage } from './ExploreProgramPage'

function Probe() { const l = useLocation(); return <div data-testid="loc">{l.pathname}</div> }

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/utforska/p1']}>
      <Probe />
      <Routes>
        <Route path="/utforska/:programId" element={<ExploreProgramPage />} />
        <Route path="/o/:orgId/*" element={<div>org page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('ExploreProgramPage', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv'); followMutate.mockReset(); assignments = []
    reviews = { rating: { average: 4.5, count: 2 }, mine: null, can_review: false, reason: 'not_followed', items: [], has_more: false }
  })

  it('renders the closure, the rating and follows (copy into my space) without leaving the page', async () => {
    followMutate.mockResolvedValue({ org_id: 'po1', program_id: 'p9', assignment_id: 'a1' })
    renderPage()
    const main = within(screen.getByRole('main'))
    expect(main.getByRole('heading', { level: 1, name: 'Vinterblock' })).toBeTruthy()
    expect(main.getByTestId('rating-link').textContent).toContain('4,5')
    fireEvent.click(main.getByRole('button', { name: /Underkropp/ }))
    expect(main.getByText('Frontböj')).toBeTruthy()
    // "Vila" appears as the rest day's name AND its badge.
    expect(main.getAllByText('Vila').length).toBeGreaterThan(0)
    fireEvent.click(main.getByTestId('follow-button'))
    expect(followMutate).toHaveBeenCalledWith('p1')
    expect(screen.getByTestId('loc').textContent).toBe('/utforska/p1')
  })

  it('a 409 already_assigned says so and stays', async () => {
    followMutate.mockRejectedValue(new ApiError(409, 'already_assigned'))
    renderPage()
    const main = within(screen.getByRole('main'))
    fireEvent.click(main.getByTestId('follow-button'))
    await waitFor(() => expect(main.getByText('Du följer redan det här programmet.')).toBeTruthy())
    expect(screen.getByTestId('loc').textContent).toBe('/utforska/p1')
  })

  it('following it through my copy: Följer, and the reviews let me write one', () => {
    assignments = [{ id: 'a1', program_id: 'p9' }]
    reviews = { rating: { average: 4.5, count: 2 }, mine: null, can_review: true, reason: null, items: [
      { id: 'r1', rating: 5, body: 'Grymt block.', created_at: '2026-11-20T10:00:00Z', updated_at: '2026-11-20T10:00:00Z', author: { id: 'u5', display_name: 'Ola', avatar_url: null } },
    ], has_more: false }
    renderPage()
    const main = within(screen.getByRole('main'))
    expect(main.getByTestId('following-button')).toBeTruthy()
    const section = within(main.getByTestId('program-reviews'))
    expect(section.getByText('Grymt block.')).toBeTruthy()
    fireEvent.click(section.getByTestId('write-review'))
    const sheet = within(screen.getByTestId('review-sheet'))
    expect((sheet.getByTestId('save-review') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(sheet.getByTestId('star-4'))
    expect(sheet.getByText('Bra')).toBeTruthy()
    expect((sheet.getByTestId('save-review') as HTMLButtonElement).disabled).toBe(false)
  })

  it('a link to #recensioner scrolls to the reviews once they have loaded', () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    render(
      <MemoryRouter initialEntries={['/utforska/p1#recensioner']}>
        <Routes><Route path="/utforska/:programId" element={<ExploreProgramPage />} /></Routes>
      </MemoryRouter>,
    )
    expect(scroll).toHaveBeenCalledTimes(1)
    expect((scroll.mock.contexts[0] as HTMLElement).id).toBe('recensioner')
  })

  it('not following: the reviews say to follow first', () => {
    renderPage()
    expect(screen.getByText('Följ programmet för att kunna betygsätta det.')).toBeTruthy()
  })
})
