import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../../../locales'
import { ApiError } from '@/lib/api-client'
import type { WorkoutSummary } from '@/hooks/useWorkouts'
import type { FavoriteItem, FavoriteProgram } from '@/hooks/useFavorites'
import type { Assignment } from '@/hooks/useAssignments'

const workouts: WorkoutSummary[] = []
const favorites: FavoriteItem[] = []
const favoritePrograms: FavoriteProgram[] = []
let mine: Array<Partial<Assignment>> = []
const toggles: unknown[] = []
const starts: unknown[] = []
const ended: unknown[] = []
const openSessions: unknown[] = []
let startImpl: (p: unknown) => Promise<unknown> = async (p) => { starts.push(p); return { id: 's-new' } }

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Skidklubben' }, role: 'athlete' }) }))
vi.mock('@/hooks/useWorkouts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useWorkouts')>()
  return { ...mod, useWorkouts: () => ({ data: workouts, isLoading: false, isError: false }) }
})
vi.mock('@/hooks/useFavorites', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useFavorites')>()
  return {
    ...mod,
    useMyFavorites: () => ({ data: favorites, isLoading: false, isError: false }),
    useToggleFavorite: () => ({ isPending: false, mutateAsync: async (p: unknown) => { toggles.push(p); return { favorite: true } } }),
    useFavoritePrograms: () => ({ data: favoritePrograms, isLoading: false, isError: false }),
    useToggleFavoriteProgram: () => ({ isPending: false, mutateAsync: async (p: unknown) => { toggles.push(p) } }),
  }
})
vi.mock('@/hooks/useAssignments', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useAssignments')>()
  return { ...mod, useMyAssignments: () => ({ data: mine, isLoading: false, isError: false }) }
})
vi.mock('@/hooks/useSessions', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useSessions')>()
  return {
    ...mod,
    useMySessions: () => ({ data: openSessions, isLoading: false, isError: false }),
    useStartSession: () => ({ isPending: false, mutateAsync: (p: unknown) => startImpl(p) }),
    useSession: () => ({ data: { workout: { name: 'Pass PÅGÅR' } } }),
    useEndSession: () => ({ isPending: false, mutateAsync: async (p: unknown) => { ended.push(p) } }),
  }
})

import { FavoritesPage } from './FavoritesPage'

const wo = (over: Partial<WorkoutSummary>): WorkoutSummary => ({
  id: 'w1', org_id: 'o1', slug: 'ben', name: 'Ben', description: null, est_duration_min: 45, tags: [], exercise_count: 5, cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '', ...over,
})

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/o/o1/train/favorites']}>
      <Routes>
        <Route path="/o/o1/train/favorites" element={<FavoritesPage />} />
        <Route path="/o/o1/train/session/:id" element={<p>SESSION</p>} />
        <Route path="/o/o1/train/programs/:id" element={<p>MY PROGRAM</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('FavoritesPage (slice 7b)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    workouts.length = 0; favorites.length = 0; toggles.length = 0; starts.length = 0; ended.length = 0; openSessions.length = 0; favoritePrograms.length = 0; mine = []
    startImpl = async (p) => { starts.push(p); return { id: 's-new' } }
  })

  it('splits favourites from "Alla pass", renders meta, and the star toggles PUT (on) / DELETE (off)', async () => {
    workouts.push(wo({}), wo({ id: 'w2', slug: 'armar', name: 'Armar', est_duration_min: null, exercise_count: 1 }))
    favorites.push({ workout_id: 'w1', created_at: '', workout: wo({ cover: { mime: 'image/jpeg', size_bytes: 10 }, cover_url: 'https://x/ben.jpg' }) })
    renderPage()
    expect(screen.getByRole('heading', { level: 1, name: 'Favoriter' })).toBeTruthy()
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Favoritpass', 'Favoritprogram', 'Alla pass'])
    const favRows = screen.getAllByTestId('favorite-row')
    expect(favRows).toHaveLength(1)
    expect(within(favRows[0]).getByText('Ben')).toBeTruthy()
    expect(within(favRows[0]).getByText('5 övningar · 45 min')).toBeTruthy()
    // slice 3b: the cover thumb — image when the workout has a cover, the initial placeholder otherwise
    expect(within(favRows[0]).getByTestId('cover-thumb').querySelector('img')?.getAttribute('src')).toBe('https://x/ben.jpg')
    // Favoritpass is the first tab; Alla pass shows every workout of the space
    expect(screen.queryByTestId('workout-row')).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Alla pass' }))
    const allRows = screen.getAllByTestId('workout-row')
    expect(allRows).toHaveLength(2)
    allRows.shift()
    expect(within(allRows[0]).getByText('Armar')).toBeTruthy()
    expect(within(allRows[0]).getByText('1 övning')).toBeTruthy()
    expect(within(allRows[0]).getByTestId('cover-thumb').textContent).toBe('A')
    // stars
    expect(within(favRows[0]).getByRole('button', { name: 'Ta bort favorit' }).getAttribute('aria-pressed')).toBe('true')
    const offStar = within(allRows[0]).getByRole('button', { name: 'Spara som favorit' })
    expect(offStar.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(offStar)
    await waitFor(() => expect(toggles).toContainEqual({ workoutId: 'w2', on: true }))
    fireEvent.click(screen.getByRole('tab', { name: 'Favoritpass' }))
    fireEvent.click(within(screen.getAllByTestId('favorite-row')[0]).getByRole('button', { name: 'Ta bort favorit' }))
    await waitFor(() => expect(toggles).toContainEqual({ workoutId: 'w1', on: false }))
  })

  it('"Starta passet" posts {workout_id} and lands on the session; a 409 session_in_progress asks, and Avsluta finishes the open one and starts this one', async () => {
    workouts.push(wo({}))
    favorites.push({ workout_id: 'w1', created_at: '', workout: wo({}) })
    const { unmount } = renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Starta passet' }))
    await waitFor(() => expect(starts).toEqual([{ workout_id: 'w1' }]))
    await waitFor(() => expect(screen.getByText('SESSION')).toBeTruthy())
    unmount()
    let calls = 0
    startImpl = async (p) => {
      calls += 1
      if (calls === 1) throw new ApiError(409, 'session_in_progress', { error: 'session_in_progress', session_id: 's-open' })
      starts.push(p); return { id: 's-new' }
    }
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Starta passet' }))
    const dialog = await screen.findByRole('dialog', { name: 'Du har ett pass igång' })
    fireEvent.click(within(dialog).getByRole('button', { name: /Spara det/ }))
    await waitFor(() => expect(screen.getByText('SESSION')).toBeTruthy())
    expect(ended).toEqual([{ sessionId: 's-open', how: 'finish' }])
  })

  it('the search narrows the chosen tab by name', () => {
    workouts.push(wo({}), wo({ id: 'w2', slug: 'armar', name: 'Armar' }))
    favorites.push({ workout_id: 'w1', created_at: '', workout: wo({}) })
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Alla pass' }))
    fireEvent.change(screen.getByTestId('favorites-search'), { target: { value: 'arm' } })
    expect(screen.getAllByTestId('workout-row').map((r) => within(r).getByText(/Armar|Ben/).textContent)).toEqual(['Armar'])
    fireEvent.change(screen.getByTestId('favorites-search'), { target: { value: 'zzz' } })
    expect(screen.getByText('Inget pass heter något med ”zzz”.')).toBeTruthy()
  })

  it('no favourites → the empty sentence; an open session → the resume line', () => {
    workouts.push(wo({}))
    openSessions.push({ id: 's-open', status: 'in_progress' })
    renderPage()
    expect(screen.getByText('Inga favoriter än. Tryck på stjärnan på ett pass så hamnar det här.')).toBeTruthy()
    expect(screen.getByText('Du har ett pågående pass.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Fortsätt passet' }).getAttribute('href')).toBe('/o/o1/train/session/s-open')
  })

  it('Favoritprogram: my own open in my space, public ones on their public page; the star takes one away; the search narrows', () => {
    const program = { id: 'p1', name: 'Grund', description: null, category: null, schedule_mode: 'sequence' as const, length_weeks: null, day_count: 4, cover_url: null }
    favoritePrograms.push(
      { program_id: 'p1', created_at: '', own: true, program },
      { program_id: 'x1', created_at: '', own: false, program: { ...program, id: 'x1', name: 'Friåkaren' } },
    )
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Favoritprogram' }))
    const rows = screen.getAllByTestId('favorite-program-row')
    expect(rows.map((r) => within(r).getByRole('link').getAttribute('href'))).toEqual(['/o/o1/train/programs/p1', '/utforska/x1'])
    expect(within(rows[0]).getByText('4 dagar', { exact: false })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Starta passet' })).toBeNull()
    fireEvent.click(within(rows[1]).getByRole('button', { name: 'Ta bort favorit' }))
    expect(toggles).toEqual([{ programId: 'x1', on: false }])
    fireEvent.change(screen.getByPlaceholderText('Sök program …'), { target: { value: 'fri' } })
    expect(screen.getAllByTestId('favorite-program-row')).toHaveLength(1)
    fireEvent.change(screen.getByPlaceholderText('Sök program …'), { target: { value: 'zzz' } })
    expect(screen.getByText('Inga program matchar.')).toBeTruthy()
  })

  it('no favourite programs: says how to get one', () => {
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Favoritprogram' }))
    expect(screen.getByText('Inga favoritprogram än. Tryck på stjärnan på ett program så hamnar det här.')).toBeTruthy()
  })

  it('bug 24: the workout the plan is waiting for starts as the plan item; every other one stays outside the plan', async () => {
    const next = { id: 'i1', workout: { id: 'w1' } }
    mine = [
      { id: 'a0', status: 'paused', plan: { next: { id: 'i0', workout: { id: 'w2' } } } as never },
      { id: 'a1', status: 'active', plan: { next } as never },
    ]
    workouts.push(wo({}), wo({ id: 'w2', slug: 'armar', name: 'Armar' }))
    favorites.push({ workout_id: 'w1', created_at: '', workout: wo({}) })
    const { unmount } = renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Starta passet' }))
    await waitFor(() => expect(starts).toEqual([{ assignment_id: 'a1', plan_item_id: 'i1' }]))
    unmount()
    starts.length = 0
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Alla pass' }))
    fireEvent.click(within(screen.getAllByTestId('workout-row')[1]).getByRole('button', { name: 'Starta passet' }))
    await waitFor(() => expect(starts).toEqual([{ workout_id: 'w2' }]))
  })
})
