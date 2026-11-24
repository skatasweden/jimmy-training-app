import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../../../locales'
import type { ProgramSummary } from '@/hooks/usePrograms'
import type { ExploreProgramSummary } from '@/hooks/useExplore'

const programs: ProgramSummary[] = []
const publicPrograms: ExploreProgramSummary[] = []
const followed: unknown[] = []
const transitions: unknown[] = []
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Fia', is_personal: true }, role: 'owner' }) }))
vi.mock('@/hooks/usePrograms', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/usePrograms')>()
  return { ...mod, usePrograms: () => ({ data: programs, isLoading: false, isError: false }) }
})
vi.mock('@/hooks/useAssignments', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useAssignments')>()
  return {
    ...mod,
    useMyAssignments: () => ({ data: [{ id: 'a9', program_id: 'p2', status: 'active' }], isLoading: false, isError: false }),
    useSelfAssign: () => ({ isPending: false, mutateAsync: async (input: unknown) => { followed.push(input); return { id: 'new' } } }),
    useAssignmentTransition: () => ({ isPending: false, mutateAsync: async (input: unknown) => { transitions.push(input); return { id: 'a9' } } }),
  }
})
const publicFollowed: string[] = []
vi.mock('@/hooks/useExplore', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useExplore')>()
  return {
    ...mod,
    useExplorePrograms: () => ({ data: publicPrograms, isLoading: false, isError: false }),
    useFollowProgram: () => ({ isPending: false, mutateAsync: async (id: string) => { publicFollowed.push(id); return { org_id: 'o1', program_id: 'copy', assignment_id: 'a1' } } }),
  }
})

import { TrainProgramsPage } from './TrainProgramsPage'

const pr = (over: Partial<ProgramSummary>): ProgramSummary => ({
  id: 'p1', org_id: 'o1', slug: 'grund', name: 'Grund', description: 'Basprogram.', category: null, schedule_mode: 'sequence', length_weeks: null, is_template: false, visibility: 'private', day_count: 4,
  cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '', ...over,
})
const pub = (over: Partial<ExploreProgramSummary>): ExploreProgramSummary => ({
  id: 'x1', name: 'Friåkaren', description: null, category: 'Skidor', schedule_mode: 'sequence', length_weeks: null, day_count: 8, cover_url: null, creator: { org_id: 'o7', name: 'Jimmy' }, ...over,
})

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/o/o1/train/programs']}>
      <Routes>
        <Route path="/o/o1/train/programs" element={<TrainProgramsPage />} />
        <Route path="/o/o1/train" element={<p>IDAG</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('TrainProgramsPage — a feed: my programs as circles, public programs as posts', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); programs.length = 0; publicPrograms.length = 0; followed.length = 0; transitions.length = 0; publicFollowed.length = 0 })

  it('my programs are circles; the one I follow is ringed; tapping one opens a sheet with its big actions', async () => {
    programs.push(pr({ cover: { mime: 'image/jpeg', size_bytes: 10 }, cover_url: 'https://x/grund.jpg' }), pr({ id: 'p2', name: 'Veckor', description: null, schedule_mode: 'weekly', length_weeks: 6 }))
    renderPage()
    const circles = screen.getAllByTestId('program-circle')
    expect(circles.map((c) => c.getAttribute('data-following'))).toEqual(['false', 'true'])
    expect(circles[0]!.querySelector('img')?.getAttribute('src')).toBe('https://x/grund.jpg')
    expect(circles[1]!.getAttribute('aria-label')).toBe('Veckor, du följer')

    // followed: open the program, or stop following (cancels the assignment, the program stays)
    fireEvent.click(circles[1]!)
    let sheet = within(screen.getByTestId('my-program-sheet'))
    expect(sheet.getByRole('link', { name: 'Öppna programmet' }).getAttribute('href')).toBe('/o/o1/train/program/a9')
    fireEvent.click(sheet.getByRole('button', { name: 'Sluta följa' }))
    await waitFor(() => expect(transitions).toEqual([{ assignmentId: 'a9', transition: 'cancel' }]))
    await waitFor(() => expect(screen.queryByTestId('my-program-sheet')).toBeNull())

    // not followed: follow → Idag
    fireEvent.click(circles[0]!)
    sheet = within(screen.getByTestId('my-program-sheet'))
    fireEvent.click(sheet.getByRole('button', { name: 'Följ program' }))
    await waitFor(() => expect(followed).toHaveLength(1))
    expect(followed[0]).toEqual({ program_id: 'p1', start_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
    await waitFor(() => expect(screen.getByText('IDAG')).toBeTruthy())
  })

  it('public programs are posts: maker + Följ, a poster with the name when there is no cover, the cover opens the program; mine and the ones I copied are not posts', async () => {
    programs.push(pr({ id: 'p7', name: 'Kopian', source_program_id: 'x3' }))
    publicPrograms.push(pub({}), pub({ id: 'x2', name: 'Min egen', creator: { org_id: 'o1', name: 'Fia' } }), pub({ id: 'x3', name: 'Redan följd' }), pub({ id: 'x4', name: 'Med bild', cover_url: 'https://x/bild.jpg' }))
    renderPage()
    const posts = screen.getAllByTestId('found-program-row')
    expect(posts).toHaveLength(2)
    const first = within(posts[0]!)
    expect(first.getByText('Jimmy')).toBeTruthy()
    expect(first.getByRole('link', { name: 'Öppna Friåkaren' }).getAttribute('href')).toBe('/utforska/x1')
    expect(first.getByTestId('program-poster').textContent).toBe('Friåkaren') // typographic poster
    expect(within(posts[1]!).getByTestId('program-poster').querySelector('img')?.getAttribute('src')).toBe('https://x/bild.jpg')

    fireEvent.click(first.getByRole('button', { name: 'Följ' }))
    await waitFor(() => expect(publicFollowed).toEqual(['x1']))
    await waitFor(() => expect(screen.getByText('IDAG')).toBeTruthy())
  })

  it('no programs of my own yet: one sentence pointing at the feed below', () => {
    renderPage()
    expect(screen.getByText('Du har inga program än. Följ ett här nedanför.')).toBeTruthy()
    expect(screen.queryByTestId('my-programs-row')).toBeNull()
  })

  it('an empty feed says why: nothing public, only my own programs public, or no search hits', () => {
    renderPage()
    expect(screen.getByText('Inga publika program ännu.')).toBeTruthy()
  })

  it('only my own programs are public: the empty feed says others see them here', () => {
    programs.push(pr({ visibility: 'public' }), pr({ id: 'p2', name: 'Veckor', visibility: 'public' }))
    publicPrograms.push(pub({ id: 'p1', creator: { org_id: 'o1', name: 'Fia' } }), pub({ id: 'p2', creator: { org_id: 'o1', name: 'Fia' } }))
    renderPage()
    expect(screen.queryByText('Inga publika program ännu.')).toBeNull()
    expect(screen.getByText('Inga andra har publicerat program ännu. Dina 2 publika program syns här för alla andra.')).toBeTruthy()
  })

  it('a search with no hits says so, not that nothing is public', () => {
    publicPrograms.push(pub({ id: 'p1', creator: { org_id: 'o1', name: 'Fia' } }))
    renderPage()
    fireEvent.change(screen.getByPlaceholderText('Sök program …'), { target: { value: 'zzz' } })
    expect(screen.getByText('Inga program matchar sökningen.')).toBeTruthy()
  })
})
