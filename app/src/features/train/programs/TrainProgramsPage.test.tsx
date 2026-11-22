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
vi.mock('@/hooks/useExplore', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useExplore')>()
  return { ...mod, useExplorePrograms: () => ({ data: publicPrograms, isLoading: false, isError: false }) }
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

describe('TrainProgramsPage — mine + find on one page', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); programs.length = 0; publicPrograms.length = 0; followed.length = 0; transitions.length = 0 })

  it('my programs: an unfollowed one has "Följ program" (self-assign today → Idag); a followed one opens the plan or stops following', async () => {
    programs.push(pr({ cover: { mime: 'image/jpeg', size_bytes: 10 }, cover_url: 'https://x/grund.jpg' }), pr({ id: 'p2', name: 'Veckor', description: null, schedule_mode: 'weekly', length_weeks: 6 }))
    renderPage()
    const rows = screen.getAllByTestId('train-program-row')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]!).getByText('Grund')).toBeTruthy()
    expect(within(rows[0]!).getByTestId('cover-thumb').querySelector('img')?.getAttribute('src')).toBe('https://x/grund.jpg')

    // followed: plan link + stop following (cancels the assignment, the program stays)
    expect(within(rows[1]!).getByRole('link', { name: 'Se hela programmet' }).getAttribute('href')).toBe('/o/o1/train/program/a9')
    fireEvent.click(within(rows[1]!).getByRole('button', { name: 'Sluta följa' }))
    await waitFor(() => expect(transitions).toEqual([{ assignmentId: 'a9', transition: 'cancel' }]))

    // not followed: follow → Idag
    fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Följ program' }))
    await waitFor(() => expect(followed).toHaveLength(1))
    expect(followed[0]).toEqual({ program_id: 'p1', start_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
    await waitFor(() => expect(screen.getByText('IDAG')).toBeTruthy())
  })

  it('find programs: public programs link to their page; my own published ones and the ones I already copied are not listed twice', () => {
    programs.push(pr({ id: 'p7', name: 'Kopian', source_program_id: 'x3' }))
    publicPrograms.push(pub({}), pub({ id: 'x2', name: 'Min egen', creator: { org_id: 'o1', name: 'Fia' } }), pub({ id: 'x3', name: 'Redan följd' }))
    renderPage()
    const found = screen.getAllByTestId('found-program-row')
    expect(found).toHaveLength(1)
    expect(within(found[0]!).getByRole('link').getAttribute('href')).toBe('/utforska/x1')
    expect(within(found[0]!).getByText('Jimmy')).toBeTruthy()
  })
})
