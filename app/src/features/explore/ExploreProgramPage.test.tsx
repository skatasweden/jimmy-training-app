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
  creator: { org_id: 'o1', name: 'Finsk Sisu' },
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
vi.mock('@/hooks/useExplore', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useExploreProgram: () => ({ data: program, isLoading: false, isError: false }),
  useFollowProgram: () => ({ mutateAsync: followMutate, isPending: false }),
}))
vi.mock('@/hooks/useOrganizations', () => ({
  useOrganizations: () => ({ data: [{ id: 'po1', name: 'Fia', slug: 'u-x', role: 'owner', is_personal: true, created_at: '' }], isLoading: false }),
}))
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1', email: 'f@x.se' }, loading: false, signOut: vi.fn() }), roleLanding: () => '/' }))
vi.mock('@/lib/org-context', () => ({ useOptionalActiveOrg: () => null }))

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
  beforeEach(async () => { await i18n.changeLanguage('sv'); followMutate.mockReset() })

  it('renders the closure and follows into the personal Idag', async () => {
    followMutate.mockResolvedValue({ org_id: 'po1', program_id: 'p9', assignment_id: 'a1' })
    renderPage()
    const main = within(screen.getByRole('main'))
    expect(main.getByText('Vinterblock')).toBeTruthy()
    fireEvent.click(main.getByRole('button', { name: /Underkropp/ }))
    expect(main.getByText('Frontböj')).toBeTruthy()
    // "Vila" appears as the rest day's name AND its badge.
    expect(main.getAllByText('Vila').length).toBeGreaterThan(0)
    fireEvent.click(main.getByRole('button', { name: 'Följ programmet' }))
    expect(followMutate).toHaveBeenCalledWith('p1')
    await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe('/o/po1/train'))
  })

  it('a 409 already_assigned shows the message + the link to the personal Idag and stays', async () => {
    followMutate.mockRejectedValue(new ApiError(409, 'already_assigned'))
    renderPage()
    const main = within(screen.getByRole('main'))
    fireEvent.click(main.getByRole('button', { name: 'Följ programmet' }))
    await waitFor(() => expect(main.getByText('Du följer redan det här programmet.')).toBeTruthy())
    expect(main.getByRole('link', { name: 'Till Idag' }).getAttribute('href')).toBe('/o/po1/train')
    expect(screen.getByTestId('loc').textContent).toBe('/utforska/p1')
  })
})
