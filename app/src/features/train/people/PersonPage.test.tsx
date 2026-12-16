import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from '../../../locales'
import type { Post, PersonProfile, ProfileContent } from '@/hooks/useSocial'

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Fia', slug: 'u-x', is_personal: true }, role: 'owner' }) }))
const state: { data: PersonProfile | undefined; isLoading: boolean; isError: boolean; error: unknown } = { data: undefined, isLoading: false, isError: false, error: null }
const calls: Array<[string, string]> = []
const mutation = (name: string) => ({ mutate: (id: string) => calls.push([name, id]), isPending: false, error: null })
vi.mock('@/hooks/useSocial', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useSocial')>('@/hooks/useSocial')
  return {
    ...actual,
    usePerson: () => state,
    useFollow: () => mutation('follow'),
    useUnfollow: () => mutation('unfollow'),
    useAcceptFollower: () => mutation('accept'),
    useDeclineFollower: () => mutation('decline'),
    useRemoveFollower: () => mutation('remove'),
    usePersonPosts: () => posts,
  }
})
const posts: { data: { pages: Array<{ posts: Post[]; next_cursor: string | null }> } | undefined; isLoading: boolean; isError: boolean; error: unknown; hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => void } = {
  data: { pages: [{ posts: [], next_cursor: null }] }, isLoading: false, isError: false, error: null, hasNextPage: false, isFetchingNextPage: false, fetchNextPage: () => {},
}

import { PersonPage } from './PersonPage'

const person = { id: 'p1', display_name: 'Testa Två', avatar_url: null, bio: 'Längdskidor i Falun' }
const content = (stats: Partial<ProfileContent['stats']>, over: Partial<ProfileContent> = {}): ProfileContent => ({
  stats: { followers: 0, following: 0, sessions_completed: 0, sessions_last_30_days: 0, total_time_s: 0, total_kg: 0, ...stats },
  best_lifts: [], abilities: null, sessions_shared: false, ...over,
})
const profile = (over: Partial<PersonProfile>): PersonProfile => ({
  person, is_self: false, following: 'none', follows_you: 'none', can_see: false, content: null, ...over,
})

const post = (id: string): Post => ({
  id, kind: 'session', session_id: id, author: person, is_own: false, workout: { name: 'Ben' }, program: null, description: null, completed_at: new Date().toISOString(), published_at: new Date().toISOString(),
  created_at: new Date().toISOString(), updated_at: new Date().toISOString(), stats: { duration_s: 600, sets: 3, kg_lifted: 0 },
  media: [], exercise_names: {}, likes: { count: 0, liked_by_me: false }, comments: { count: 0 },
})

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/o/o1/train/people/p1']}>
        <Routes><Route path="/o/:orgId/train/people/:userId" element={<PersonPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('PersonPage (spec 2026-11-26 social §5.2, §5.3)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); calls.length = 0; Object.assign(state, { data: undefined, isLoading: false, isError: false, error: null }) })

  it('sharing: only what content has shows (no stats → no numbers, no marker); shared sessions get the Pass link', () => {
    state.data = profile({ following: 'accepted', can_see: true, content: { ...content({}), stats: null, sessions_shared: true } })
    renderPage()
    expect(screen.queryByTestId('profile-stats')).toBeNull()
    expect(screen.queryByTestId('profile-abilities')).toBeNull()
    expect(screen.getByTestId('person-sessions-link').getAttribute('href')).toBe('/o/o1/train/people/p1/sessions')
    expect(screen.getByTestId('profile-posts')).toBeTruthy()
  })

  it('not a follower but something is public: it shows, without their posts, with the calm locked line', () => {
    state.data = profile({ can_see: false, content: content({ sessions_completed: 12 }) })
    renderPage()
    expect(within(screen.getByTestId('profile-stats')).getByText('12')).toBeTruthy()
    expect(screen.queryByTestId('person-sessions-link')).toBeNull()
    expect(screen.queryByTestId('profile-posts')).toBeNull()
    expect(screen.getByTestId('profile-locked')).toBeTruthy()
  })

  it('before a request: picture, name, bio, the green Följ — and one calm line instead of their training', () => {
    state.data = profile({})
    renderPage()
    expect(screen.getByRole('heading', { level: 1, name: 'Testa Två' })).toBeTruthy()
    expect(screen.getByText('Längdskidor i Falun')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Följ' }))
    expect(calls).toEqual([['follow', 'p1']])
    expect(within(screen.getByTestId('profile-locked')).getByText(/syns bara för dem som Testa Två har godkänt/)).toBeTruthy()
    expect(screen.queryByTestId('profile-stats')).toBeNull()
  })

  it('a pending request: Förfrågan skickad opens a sheet with the one way back', () => {
    state.data = profile({ following: 'pending' })
    renderPage()
    expect(screen.getByText(/Förfrågan är skickad/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Förfrågan skickad' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ta tillbaka förfrågan' }))
    expect(calls).toEqual([['unfollow', 'p1']])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('accepted: Följer, the stats, and Sluta följa behind the sheet', () => {
    state.data = profile({ following: 'accepted', can_see: true, content: content({ followers: 4, following: 2, sessions_completed: 31, sessions_last_30_days: 9 }) })
    renderPage()
    const stats = within(screen.getByTestId('profile-stats'))
    expect(stats.getByText('Pass').nextElementSibling?.textContent).toBe('31')
    expect(stats.getByText('Senaste 30 dagarna').nextElementSibling?.textContent).toBe('9')
    expect(stats.getByText('Följare').nextElementSibling?.textContent).toBe('4')
    expect(screen.queryByTestId('profile-locked')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Följer/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Sluta följa' }))
    expect(calls).toEqual([['unfollow', 'p1']])
  })

  it('they follow you and you follow them: the same sheet offers Sluta följa AND Ta bort som följare', () => {
    state.data = profile({ following: 'accepted', follows_you: 'accepted', can_see: true, content: content({ followers: 1, following: 1, sessions_completed: 0, sessions_last_30_days: 0 }) })
    renderPage()
    expect(screen.getByText('Följer dig')).toBeTruthy()
    expect(screen.queryByTestId('remove-follower-link')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Följer/ }))
    const sheet = within(screen.getByRole('dialog'))
    // Each action carries its own note, right under its own button.
    const unfollowBtn = sheet.getByRole('button', { name: 'Sluta följa' })
    expect(unfollowBtn.nextElementSibling?.textContent).toMatch(/Du slutar se träningen hos Testa Två/)
    const removeBtn = sheet.getByRole('button', { name: 'Ta bort som följare' })
    expect(removeBtn.nextElementSibling?.textContent).toMatch(/Testa Två slutar se din träning/)
    fireEvent.click(removeBtn)
    expect(calls).toEqual([['remove', 'p1']])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('they follow you, you do not follow them: Följ, and a quiet Ta bort som följare that asks in a sheet first', () => {
    state.data = profile({ follows_you: 'accepted' })
    renderPage()
    fireEvent.click(screen.getByTestId('remove-follower-link'))
    expect(calls).toEqual([])
    const sheet = within(screen.getByRole('dialog'))
    expect(sheet.queryByRole('button', { name: 'Sluta följa' })).toBeNull()
    expect(sheet.getByText(/Testa Två slutar se din träning/)).toBeTruthy()
    fireEvent.click(sheet.getByRole('button', { name: 'Ta bort som följare' }))
    expect(calls).toEqual([['remove', 'p1']])
  })

  it('their request to you sits on top with Acceptera / Avböj', () => {
    state.data = profile({ follows_you: 'pending' })
    renderPage()
    const card = within(screen.getByTestId('incoming-request'))
    expect(card.getByText('Testa Två vill följa dig')).toBeTruthy()
    fireEvent.click(card.getByRole('button', { name: 'Acceptera' }))
    fireEvent.click(card.getByRole('button', { name: 'Avböj' }))
    expect(calls).toEqual([['accept', 'p1'], ['decline', 'p1']])
  })

  it('your own profile: no follow button, a way to change it', () => {
    state.data = profile({ is_self: true, can_see: true, content: content({ followers: 0, following: 0, sessions_completed: 0, sessions_last_30_days: 0 }) })
    renderPage()
    expect(screen.queryByTestId('follow-button')).toBeNull()
    expect(screen.getByRole('link', { name: 'Ändra profil' }).getAttribute('href')).toBe('/konto')
  })

  it('after acceptance: total time and kilos (grouped), one Styrka list with what the logs point to, the abilities and the sessions as post cards', () => {
    const post: Post = {
      id: 's1', kind: 'session', session_id: 's1', author: person, is_own: false, workout: { name: 'Ben' }, program: null, description: 'Tunga ben', completed_at: new Date().toISOString(), published_at: new Date().toISOString(),
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(), stats: { duration_s: 3120, sets: 12, kg_lifted: 4320 },
      media: [], exercise_names: {}, likes: { count: 2, liked_by_me: false }, comments: { count: 1 },
    }
    posts.data = { pages: [{ posts: [post], next_cursor: null }] }
    const estimated = { one_rm_kg: 116.5, from: { weight_kg: 100, reps: 5, date: '2026-11-20T10:00:00Z' } }
    state.data = profile({
      following: 'accepted', can_see: true,
      content: content({ sessions_completed: 31, total_time_s: 38 * 3600, total_kg: 12450 }, {
        best_lifts: [{ exercise: { id: 'e1', name: 'Knäböj' }, ...estimated }, { exercise: { id: 'e2', name: 'Marklyft' }, one_rm_kg: 140, from: { weight_kg: 120, reps: 5, date: '2026-11-21T10:00:00Z' } }],
        abilities: {
          metrics: { max_hr_bpm: { value: 190, measured_on: null } },
          exercises: [
            { exercise: { id: 'e1', name: 'Knäböj' }, effective_one_rm_kg: 105, entered: { one_rm_kg: 105, source: 'entered', basis: null, measured_on: null }, estimated },
            { exercise: { id: 'e2', name: 'Marklyft' }, effective_one_rm_kg: 140, entered: null, estimated: { one_rm_kg: 140, from: { weight_kg: 120, reps: 5, date: '2026-11-21T10:00:00Z' } } },
          ],
        },
      }),
    })
    renderPage()
    const stats = within(screen.getByTestId('profile-stats'))
    expect(stats.getByText('Total tid').nextElementSibling?.textContent).toBe('38h')
    expect(stats.getByText('Totalt lyft').nextElementSibling?.textContent).toBe('12\u00a0450kg')
    expect(screen.queryByTestId('best-lifts')).toBeNull()
    const abilities = within(screen.getByTestId('profile-abilities'))
    expect(abilities.getAllByText('Knäböj')).toHaveLength(1)
    expect(abilities.getByText('105 kg')).toBeTruthy()
    // the entered max wins; the log's estimate is said under it, once
    expect(abilities.getAllByTestId('strength-log-says').map((p) => p.textContent)).toEqual(['Loggen: 116,5 kg · 100 kg × 5'])
    expect(abilities.getByText('140 kg')).toBeTruthy()
    expect(abilities.getByText('190')).toBeTruthy()
    // the list holds session posts and free posts alike: "Inlägg", never "Pass"
    expect(within(screen.getByTestId('profile-posts')).getByRole('heading', { level: 2, name: 'Inlägg' })).toBeTruthy()
    const card = within(screen.getByTestId('post-card'))
    expect(card.getByRole('heading', { name: 'Ben' })).toBeTruthy()
    expect(card.getByText('52 min')).toBeTruthy()
    expect(card.getByText('12 set')).toBeTruthy()
    posts.data = { pages: [{ posts: [], next_cursor: null }] }
  })

  it('a refresh that fails keeps the profile and the posts already on screen', () => {
    state.data = profile({ following: 'accepted', can_see: true, content: content({ sessions_completed: 3 }) })
    state.isError = true
    state.error = new Error('Failed to fetch')
    const before = { ...posts }
    Object.assign(posts, { isError: true, error: new Error('Failed to fetch'), data: { pages: [{ posts: [post('x1')], next_cursor: null }] } })
    try {
      renderPage()
      expect(screen.getByRole('heading', { name: 'Testa Två' })).toBeTruthy()
      expect(screen.getAllByTestId('post-card')).toHaveLength(1)
      expect(screen.queryByRole('alert')).toBeNull()
    } finally {
      Object.assign(posts, before)
    }
  })

  it('has an English translation', async () => {
    await i18n.changeLanguage('en')
    state.data = profile({ following: 'accepted', can_see: true, content: content({ followers: 1, following: 1, sessions_completed: 1, sessions_last_30_days: 1 }) })
    renderPage()
    expect(screen.getByRole('button', { name: /Following/ })).toBeTruthy()
    expect(screen.getByText('Workouts')).toBeTruthy()
  })
})
