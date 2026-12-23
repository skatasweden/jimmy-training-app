import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../../../locales'
import { ApiError } from '@/lib/api-client'
import type { ProgramSummary } from '@/hooks/usePrograms'
import type { ExploreFilters, ExploreProgramSummary } from '@/hooks/useExplore'

const programs: ProgramSummary[] = []
const publicPrograms: ExploreProgramSummary[] = []
const exploreCalls: ExploreFilters[] = []
const followed: unknown[] = []
const transitions: unknown[] = []
const publicFollowed: string[] = []
let assignments: Array<{ id: string; program_id: string; status: string; program?: { id: string; name: string } }> = []
let openSessions: Array<{ id: string; assignment_id: string | null }> = []
let openMedia: unknown[] = []
const ended: unknown[] = []
/** What happened, in order: the session is ended before the program is stopped. */
const order: string[] = []
let transitionImpl: (input: { transition: string }) => Promise<unknown> = async () => ({ id: 'a9' })
const favoritePrograms: Array<{ program_id: string }> = []
const starred: unknown[] = []

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Fia', is_personal: true }, role: 'owner' }) }))
vi.mock('@/hooks/useProfile', () => ({ useProfile: () => ({ data: { id: 'u1', display_name: 'Fia', avatar_url: null } }) }))
vi.mock('@/hooks/usePrograms', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/usePrograms')>()
  return { ...mod, usePrograms: () => ({ data: programs, isLoading: false, isError: false }) }
})
vi.mock('@/hooks/useAssignments', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useAssignments')>()
  return {
    ...mod,
    useMyAssignments: () => ({ data: assignments, isLoading: false, isError: false }),
    useSelfAssign: () => ({ isPending: false, mutateAsync: async (input: unknown) => { followed.push(input); return { id: 'a-new' } } }),
    useAssignmentTransition: () => ({ isPending: false, mutateAsync: async (input: { transition: string }) => { transitions.push(input); order.push(input.transition); return transitionImpl(input) } }),
  }
})
vi.mock('@/hooks/useExplore', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useExplore')>()
  return {
    ...mod,
    useExplorePrograms: (f: ExploreFilters) => {
      exploreCalls.push(f)
      const q = f.q?.trim().toLowerCase()
      return { data: publicPrograms.filter((p) => !q || p.name.toLowerCase().includes(q)), isLoading: false, isError: false }
    },
    useExploreCategories: () => ({ data: [{ name: 'Skidor', count: 2 }, { name: 'Simning', count: 1 }] }),
    useFollowProgram: () => ({ isPending: false, mutateAsync: async (id: string) => { publicFollowed.push(id); return { org_id: 'o1', program_id: 'copy', assignment_id: 'a1' } } }),
  }
})

vi.mock('@/hooks/useSessions', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useSessions')>()
  return {
    ...mod,
    useMySessions: () => ({ data: openSessions, isLoading: false, isError: false }),
    useSession: () => ({ data: { media: openMedia } }),
    useEndSession: () => ({ isPending: false, mutateAsync: async (p: { how: string }) => { ended.push(p); order.push(p.how) } }),
  }
})
vi.mock('@/hooks/useFavorites', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useFavorites')>()
  return {
    ...mod,
    useFavoritePrograms: () => ({ data: favoritePrograms }),
    useToggleFavoriteProgram: () => ({ isPending: false, mutateAsync: async (p: unknown) => { starred.push(p) } }),
  }
})

import { TrainProgramsPage } from './TrainProgramsPage'

const pr = (over: Partial<ProgramSummary>): ProgramSummary => ({
  id: 'p1', org_id: 'o1', slug: 'grund', name: 'Grund', description: 'Basprogram.', category: null, schedule_mode: 'sequence', length_weeks: null, is_template: false, visibility: 'private', day_count: 4,
  cover: null, cover_url: null, created_by: null, created_at: '', updated_at: '', ...over,
})
const jimmy = { org_id: 'o7', user_id: 'u7', name: 'Jimmy', avatar_url: null }
const fia = { org_id: 'o1', user_id: 'u1', name: 'Fia', avatar_url: null }
const pub = (over: Partial<ExploreProgramSummary>): ExploreProgramSummary => ({
  id: 'x1', name: 'Friåkaren', description: null, category: 'Skidor', schedule_mode: 'sequence', length_weeks: null, day_count: 8, cover_url: null,
  creator: jimmy, rating: { average: null, count: 0 }, ...over,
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

describe('TrainProgramsPage — every program as a post, Alla · Vänner · Mina, filter', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    programs.length = 0; publicPrograms.length = 0; exploreCalls.length = 0; followed.length = 0; transitions.length = 0; publicFollowed.length = 0
    assignments = []; openSessions = []; openMedia = []; ended.length = 0; order.length = 0; favoritePrograms.length = 0; starred.length = 0
    transitionImpl = async () => ({ id: 'a9' })
  })

  it('Alla shows every public program — my own too — with maker, rating, Visa innehåll and Följ; no circles row', () => {
    publicPrograms.push(pub({ rating: { average: 4.6, count: 12 } }), pub({ id: 'x2', name: 'Min egen', creator: fia }))
    renderPage()
    expect(screen.queryByTestId('program-circle')).toBeNull()
    const posts = screen.getAllByTestId('program-post')
    expect(posts).toHaveLength(2)
    const first = within(posts[0]!)
    expect(first.getByRole('link', { name: /Jimmy/ }).getAttribute('href')).toBe('/o/o1/train/people/u7')
    expect(first.getByTestId('post-rating').getAttribute('href')).toBe('/utforska/x1#recensioner')
    expect(first.getByTestId('post-rating').textContent).toContain('4,6')
    expect(first.getByTestId('post-rating').textContent).toContain('12 betyg')
    expect(first.getByTestId('show-content').getAttribute('href')).toBe('/utforska/x1')
    expect(first.getByTestId('follow-button')).toBeTruthy()
    expect(within(posts[1]!).getByTestId('post-badge').textContent).toBe('Ditt')
    expect(within(posts[1]!).getByText('Inga betyg än')).toBeTruthy()
  })

  it('Följ on somebody else\'s program copies it and stays on the page', async () => {
    publicPrograms.push(pub({}))
    renderPage()
    fireEvent.click(screen.getByTestId('follow-button'))
    await waitFor(() => expect(publicFollowed).toEqual(['x1']))
    expect(screen.queryByText('IDAG')).toBeNull()
  })

  it('Följ on my own published program starts it on the original (no copy)', async () => {
    publicPrograms.push(pub({ id: 'x2', name: 'Min egen', creator: fia }))
    renderPage()
    fireEvent.click(screen.getByTestId('follow-button'))
    await waitFor(() => expect(followed).toEqual([{ program_id: 'x2' }])) // no start date: the server picks it (bug 20)
    expect(publicFollowed).toEqual([])
  })

  it('a program I follow through my copy says Följer; it opens the plan or stops following', async () => {
    programs.push(pr({ id: 'p7', name: 'Friåkaren', source_program_id: 'x1' }))
    assignments = [{ id: 'a9', program_id: 'p7', status: 'active' }]
    publicPrograms.push(pub({}))
    renderPage()
    fireEvent.click(screen.getByTestId('following-button'))
    const sheet = within(screen.getByTestId('following-sheet'))
    expect(sheet.getByRole('link', { name: 'Öppna programmet' }).getAttribute('href')).toBe('/o/o1/train/program/a9')
    fireEvent.click(sheet.getByRole('button', { name: 'Sluta följa' }))
    // bug 18: asked once, with what is lost and the other way out
    expect(transitions).toEqual([])
    const ask = within(screen.getByTestId('stop-program'))
    expect(ask.getByText(/Din plats i programmet försvinner\. Följer du det igen börjar du från början\./)).toBeTruthy()
    fireEvent.click(ask.getByRole('button', { name: 'Avbryt' }))
    expect(screen.queryByTestId('stop-program')).toBeNull()
    fireEvent.click(sheet.getByRole('button', { name: 'Sluta följa' }))
    fireEvent.click(within(screen.getByTestId('stop-program')).getByRole('button', { name: 'Sluta följa' }))
    await waitFor(() => expect(transitions).toEqual([{ assignmentId: 'a9', transition: 'cancel' }]))
    expect(ended).toEqual([])
  })

  const following = () => {
    programs.push(pr({ id: 'p7', name: 'Friåkaren', source_program_id: 'x1' }))
    assignments = [{ id: 'a9', program_id: 'p7', status: 'active' }]
    publicPrograms.push(pub({}))
  }

  it('the following sheet offers Pausa beside Sluta följa; a pause asks nothing and leaves an open session alone', async () => {
    following()
    openSessions = [{ id: 's1', assignment_id: 'a9' }]
    renderPage()
    fireEvent.click(screen.getByTestId('following-button'))
    fireEvent.click(within(screen.getByTestId('following-sheet')).getByRole('button', { name: 'Pausa' }))
    await waitFor(() => expect(transitions).toEqual([{ assignmentId: 'a9', transition: 'pause' }]))
    expect(ended).toEqual([])
    await waitFor(() => expect(screen.queryByTestId('following-sheet')).toBeNull())
  })

  it('Sluta följa with a session in progress: the SAME question also asks what to do with it, then the program is stopped', async () => {
    following()
    openSessions = [{ id: 's1', assignment_id: 'a9' }]
    openMedia = [{ id: 'm1' }]
    renderPage()
    fireEvent.click(screen.getByTestId('following-button'))
    fireEvent.click(within(screen.getByTestId('following-sheet')).getByRole('button', { name: 'Sluta följa' }))
    const ask = within(screen.getByTestId('stop-program'))
    expect(ask.getByText(/Du har ett pass igång i programmet/)).toBeTruthy()
    expect(ask.getByText(/bilderna och filmerna/)).toBeTruthy()
    expect(ask.queryByRole('button', { name: 'Sluta följa' })).toBeNull()
    fireEvent.click(ask.getByRole('button', { name: 'Släng passet och sluta' }))
    await waitFor(() => expect(order).toEqual(['discard', 'cancel']))
    expect(ended).toEqual([{ sessionId: 's1', how: 'discard' }])
  })

  it('saving the session may finish the program by itself: then there is nothing left to stop, and no error', async () => {
    following()
    openSessions = [{ id: 's1', assignment_id: 'a9' }]
    transitionImpl = async () => { throw new ApiError(409, 'invalid_transition') }
    renderPage()
    fireEvent.click(screen.getByTestId('following-button'))
    fireEvent.click(within(screen.getByTestId('following-sheet')).getByRole('button', { name: 'Sluta följa' }))
    fireEvent.click(within(screen.getByTestId('stop-program')).getByRole('button', { name: 'Spara passet och sluta' }))
    await waitFor(() => expect(order).toEqual(['finish', 'cancel']))
    await waitFor(() => expect(screen.queryByTestId('following-sheet')).toBeNull())
  })

  it('a session in progress outside the program is not asked about', () => {
    following()
    openSessions = [{ id: 's1', assignment_id: null }]
    renderPage()
    fireEvent.click(screen.getByTestId('following-button'))
    fireEvent.click(within(screen.getByTestId('following-sheet')).getByRole('button', { name: 'Sluta följa' }))
    expect(within(screen.getByTestId('stop-program')).queryByText(/Du har ett pass igång/)).toBeNull()
  })

  it('Följ while another program is active asks once: Avbryt changes nothing, Byt program follows', async () => {
    assignments = [{ id: 'a5', program_id: 'p5', status: 'active', program: { id: 'p5', name: 'Grund' } }]
    publicPrograms.push(pub({}))
    renderPage()
    fireEvent.click(screen.getByTestId('follow-button'))
    let ask = within(screen.getByTestId('switch-program'))
    expect(ask.getByText('Du följer redan Grund. Den pausas, och du kan återuppta den när du vill.')).toBeTruthy()
    fireEvent.click(ask.getByRole('button', { name: 'Avbryt' }))
    expect(screen.queryByTestId('switch-program')).toBeNull()
    expect(publicFollowed).toEqual([])
    fireEvent.click(screen.getByTestId('follow-button'))
    ask = within(screen.getByTestId('switch-program'))
    fireEvent.click(ask.getByRole('button', { name: 'Byt program' }))
    await waitFor(() => expect(publicFollowed).toEqual(['x1']))
    expect(screen.queryByTestId('switch-program')).toBeNull()
  })

  it('a paused program says Pausat and Återuppta: it goes on where it was (never a new copy), and its plan can be opened', async () => {
    programs.push(pr({ id: 'p7', name: 'Friåkaren', source_program_id: 'x1' }))
    assignments = [{ id: 'a9', program_id: 'p7', status: 'paused' }]
    publicPrograms.push(pub({}))
    renderPage()
    const post = within(screen.getByTestId('program-post'))
    expect(post.queryByTestId('following-button')).toBeNull()
    const line = within(post.getByTestId('paused-line'))
    expect(line.getByText('Pausat')).toBeTruthy()
    expect(line.getByRole('link', { name: 'Öppna programmet' }).getAttribute('href')).toBe('/o/o1/train/program/a9')
    fireEvent.click(post.getByRole('button', { name: 'Återuppta Friåkaren' }))
    await waitFor(() => expect(transitions).toEqual([{ assignmentId: 'a9', transition: 'resume' }]))
    expect(publicFollowed).toEqual([])
  })

  it('Mina puts the program you follow and the paused ones first', () => {
    programs.push(pr({ id: 'p1', name: 'Alfa' }), pr({ id: 'p2', name: 'Beta' }), pr({ id: 'p3', name: 'Gamma' }))
    assignments = [{ id: 'a2', program_id: 'p2', status: 'paused' }, { id: 'a3', program_id: 'p3', status: 'active' }]
    renderPage()
    fireEvent.click(screen.getByTestId('view-mine'))
    expect(screen.getAllByTestId('program-post').map((p) => within(p).getByTestId('show-content').getAttribute('href')!.split('/').pop())).toEqual(['p3', 'p2', 'p1'])
  })

  it('every program has the star: off saves it, on takes it away', async () => {
    favoritePrograms.push({ program_id: 'x2' })
    publicPrograms.push(pub({}), pub({ id: 'x2', name: 'Grund' }))
    renderPage()
    const [first, second] = screen.getAllByTestId('program-post')
    fireEvent.click(within(first!).getByRole('button', { name: 'Spara som favorit' }))
    fireEvent.click(within(second!).getByRole('button', { name: 'Ta bort favorit' }))
    await waitFor(() => expect(starred).toEqual([{ programId: 'x1', on: true }, { programId: 'x2', on: false }]))
  })

  it('Mina lists every program of my space — private, published and copies — each opening its content in my space', () => {
    programs.push(
      pr({ id: 'p1', name: 'Hemligt' }),
      pr({ id: 'p2', name: 'Publicerat', visibility: 'public' }),
      pr({ id: 'p7', name: 'Friåkaren', source_program_id: 'x1' }),
    )
    publicPrograms.push(pub({ rating: { average: 5, count: 1 } }), pub({ id: 'p2', name: 'Publicerat', creator: fia }))
    renderPage()
    fireEvent.click(screen.getByTestId('view-mine'))
    const posts = screen.getAllByTestId('program-post')
    expect(posts.map((p) => within(p).getByTestId('post-badge').textContent)).toEqual(['Privat', 'Publik', 'Kopia'])
    expect(within(posts[0]!).getByTestId('show-content').getAttribute('href')).toBe('/o/o1/train/programs/p1')
    expect(within(posts[0]!).queryByTestId('post-rating')).toBeNull() // a private program has no rating
    // the copy shows who made the original and the original's rating
    expect(within(posts[2]!).getByText('Jimmy')).toBeTruthy()
    expect(within(posts[2]!).getByTestId('post-rating').textContent).toContain('5,0')
  })

  it('Vänner asks the server for the friends scope; empty, it points to Flöde', () => {
    renderPage()
    fireEvent.click(screen.getByTestId('view-friends'))
    expect(exploreCalls.at(-1)).toMatchObject({ scope: 'friends' })
    expect(screen.getByText(/Ingen du följer har publicerat/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Hitta personer' }).getAttribute('href')).toBe('/o/o1/train/feed')
  })

  it('Filter: sort by best rating and a category; the choices show as removable chips and a count on the button', () => {
    publicPrograms.push(pub({}))
    renderPage()
    fireEvent.click(screen.getByTestId('filter-button'))
    const sheet = within(screen.getByTestId('filter-sheet'))
    fireEvent.click(sheet.getByTestId('sort-rating'))
    fireEvent.click(sheet.getByRole('radio', { name: /Skidor/ }))
    expect(exploreCalls.at(-1)).toMatchObject({ sort: 'rating', category: 'Skidor', scope: 'all' })
    fireEvent.click(sheet.getByTestId('filter-done'))
    expect(screen.queryByTestId('filter-sheet')).toBeNull()
    expect(screen.getByTestId('filter-button').getAttribute('aria-label')).toBe('Filter, 2 valda')
    const chips = within(screen.getByTestId('active-filters'))
    fireEvent.click(chips.getByRole('button', { name: 'Ta bort filtret Skidor' }))
    expect(exploreCalls.at(-1)).toMatchObject({ sort: 'rating', category: '' })
  })

  it('an empty list says why: nothing public yet, or no search hits', () => {
    renderPage()
    expect(screen.getByText('Inga publika program ännu.')).toBeTruthy()
    fireEvent.change(screen.getByPlaceholderText('Sök program …'), { target: { value: 'zzz' } })
    expect(screen.getByText('Inga program matchar.')).toBeTruthy()
  })
})
