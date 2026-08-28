import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../../../locales'
import type { ProgramSummary } from '@/hooks/usePrograms'

const programs: ProgramSummary[] = []
const followed: unknown[] = []
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'athlete' }) }))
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
  }
})

import { TrainProgramsPage } from './TrainProgramsPage'

const pr = (over: Partial<ProgramSummary>): ProgramSummary => ({
  id: 'p1', org_id: 'o1', slug: 'grund', name: 'Grund', description: 'Basprogram.', category: null, schedule_mode: 'sequence', length_weeks: null, is_template: false, visibility: 'private', day_count: 4,
  cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '', ...over,
})

describe('TrainProgramsPage (slice 6)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); programs.length = 0; followed.length = 0 })

  it('lists programs; "Följ program" self-assigns with today\'s date and lands on Idag; an already-followed one says "Följer"', async () => {
    programs.push(pr({ cover: { mime: 'image/jpeg', size_bytes: 10 }, cover_url: 'https://x/grund.jpg' }), pr({ id: 'p2', name: 'Veckor', description: null, schedule_mode: 'weekly', length_weeks: 6 }))
    render(
      <MemoryRouter initialEntries={['/o/o1/train/programs']}>
        <Routes>
          <Route path="/o/o1/train/programs" element={<TrainProgramsPage />} />
          <Route path="/o/o1/train" element={<p>IDAG</p>} />
        </Routes>
      </MemoryRouter>,
    )
    // Mobile card + desktop row both render (CSS hides one per breakpoint), so texts appear twice.
    expect(screen.getAllByText('Grund').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Basprogram.').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Följer').length).toBeGreaterThan(0)
    // slice 3b: cover thumb (image for Grund, initial placeholder for Veckor)
    const rows = screen.getAllByTestId('train-program-row')
    expect(within(rows[0]).getByTestId('cover-card').querySelector('img')?.getAttribute('src')).toBe('https://x/grund.jpg')
    expect(within(rows[1]).getByTestId('cover-card').textContent).toBe('V')
    const buttons = screen.getAllByRole('button', { name: 'Följ program' })
    expect(buttons).toHaveLength(2) // the unfollowed program's button, once per layout
    fireEvent.click(buttons[0])
    await waitFor(() => expect(followed).toHaveLength(1))
    expect(followed[0]).toEqual({ program_id: 'p1', start_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
    await waitFor(() => expect(screen.getByText('IDAG')).toBeTruthy())
  })
})
