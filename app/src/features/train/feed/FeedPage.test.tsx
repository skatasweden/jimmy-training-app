import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from '../../../locales'
import type { Notifications, PersonResult, Post } from '@/hooks/useSocial'

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Fia', slug: 'u-x', is_personal: true }, role: 'owner' }) }))
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: 'me1', email: 'fia@x.se' }, loading: false }) }))
vi.mock('@/hooks/useProfile', () => ({ useProfile: () => ({ data: { display_name: 'Fia', avatar_url: null } }) }))
const search: { term: string; data: PersonResult[] | undefined; isFetching: boolean; isError: boolean; error: unknown } = { term: '', data: undefined, isFetching: false, isError: false, error: null }
vi.mock('@/hooks/useSocial', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useSocial')>('@/hooks/useSocial')
  return { ...actual, usePeopleSearch: (term: string) => { search.term = term; return search }, useFeed: () => feed, useNotifications: () => notifications }
})
const notifications: { data: Notifications | undefined } = { data: undefined }
const feed: { data: { pages: Array<{ posts: Post[]; next_cursor: string | null }> } | undefined; isLoading: boolean; isError: boolean; error: unknown; hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => void } = {
  data: { pages: [{ posts: [], next_cursor: null }] }, isLoading: false, isError: false, error: null, hasNextPage: false, isFetchingNextPage: false, fetchNextPage: () => {},
}

import { FeedPage } from './FeedPage'

const renderPage = () => render(<MemoryRouter><FeedPage /></MemoryRouter>)
const typeAndWait = async (input: HTMLInputElement, value: string) => {
  fireEvent.change(input, { target: { value } })
  await act(async () => { vi.advanceTimersByTime(300) })
}

describe('FeedPage (spec 2026-11-26 §5.1, §5.2)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    vi.useRealTimers()
    Object.assign(search, { term: '', data: undefined, isFetching: false, isError: false, error: null })
    notifications.data = undefined
  })

  it('a follow request waiting for your answer sits on top of the feed, with what accepting does and the two answers', () => {
    notifications.data = { requests: [{ person: { id: 'p2', display_name: 'Petter', avatar_url: null, bio: null }, requested_at: new Date().toISOString() }], items: [], unread: 1 }
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><FeedPage /></MemoryRouter></QueryClientProvider>)
    const section = within(screen.getByRole('region', { name: 'Förfrågningar' }))
    expect(section.getByText('vill följa dig', { exact: false })).toBeTruthy()
    expect(section.getByText('De ser din träning först när du tackar ja.')).toBeTruthy()
    expect(section.getByRole('button', { name: 'Acceptera' })).toBeTruthy()
    expect(section.getByRole('button', { name: 'Avböj' })).toBeTruthy()
  })

  it('without a waiting request there is no request section', () => {
    notifications.data = { requests: [], items: [], unread: 0 }
    renderPage()
    expect(screen.queryByRole('region', { name: 'Förfrågningar' })).toBeNull()
  })

  it('shows the title, your own picture as the way to your profile, a people search on top and the empty state', () => {
    renderPage()
    expect(screen.getByRole('heading', { level: 1, name: 'Flöde' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Din profil' }).getAttribute('href')).toBe('/o/o1/train/people/me1')
    const box = screen.getByRole('searchbox', { name: 'Sök personer' }) as HTMLInputElement
    expect(box.placeholder).toBe('Sök på namn')
    expect(screen.getByText(/Sök upp någon du tränar med/)).toBeTruthy()
  })

  it('"Nytt inlägg" in the header opens the composer for a post without a session', () => {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><FeedPage /></MemoryRouter></QueryClientProvider>)
    expect(screen.queryByRole('dialog')).toBeNull()
    const button = screen.getByRole('button', { name: 'Nytt inlägg' })
    expect(button.getAttribute('aria-haspopup')).toBe('dialog')
    fireEvent.click(button)
    const sheet = within(screen.getByRole('dialog', { name: 'Nytt inlägg' }))
    expect(sheet.getByLabelText('Vad vill du berätta?')).toBeTruthy()
    expect(sheet.getByTestId('media-picker')).toBeTruthy()
    fireEvent.click(sheet.getByRole('button', { name: 'Stäng' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('our own clear button (not the native one) appears once something is typed, empties the field and keeps the focus', () => {
    renderPage()
    const box = screen.getByRole('searchbox', { name: 'Sök personer' }) as HTMLInputElement
    expect(screen.queryByRole('button', { name: 'Rensa' })).toBeNull()
    fireEvent.change(box, { target: { value: 'Erik' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rensa' }))
    expect(box.value).toBe('')
    expect(document.activeElement).toBe(box)
    expect(screen.queryByRole('button', { name: 'Rensa' })).toBeNull()
  })

  it('one letter asks for two; a search with hits lists the people as links to their profiles, with where you stand', async () => {
    vi.useFakeTimers()
    search.data = [
      { id: 'p1', display_name: 'Testa Två', avatar_url: null, bio: 'Längdskidor', following: 'none' },
      { id: 'p2', display_name: 'Testa Tre', avatar_url: null, bio: null, following: 'pending' },
      { id: 'p3', display_name: 'Testa Fyra', avatar_url: null, bio: null, following: 'accepted' },
    ]
    renderPage()
    const box = screen.getByRole('searchbox', { name: 'Sök personer' }) as HTMLInputElement
    fireEvent.change(box, { target: { value: 'T' } })
    expect(screen.getByRole('status').textContent).toBe('Skriv minst två bokstäver.')
    expect(screen.queryByTestId('people-results')).toBeNull()
    await typeAndWait(box, 'Testa')
    expect(search.term).toBe('Testa')
    const list = within(screen.getByTestId('people-results'))
    const links = list.getAllByRole('link')
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/o/o1/train/people/p1', '/o/o1/train/people/p2', '/o/o1/train/people/p3'])
    expect(list.getByText('Längdskidor')).toBeTruthy()
    expect(list.getByText('Förfrågan skickad')).toBeTruthy()
    expect(list.getByText('Följer')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('wildcards are not letters: "%%" asks for two letters and is never sent (the server would answer 400)', async () => {
    vi.useFakeTimers()
    search.isError = true
    search.error = new Error('query_too_short')
    renderPage()
    await typeAndWait(screen.getByRole('searchbox', { name: 'Sök personer' }) as HTMLInputElement, '%%')
    expect(search.term).toBe('')
    expect(screen.getByRole('status').textContent).toBe('Skriv minst två bokstäver.')
  })

  it('no hits says so — never silence', async () => {
    vi.useFakeTimers()
    search.data = []
    renderPage()
    await typeAndWait(screen.getByRole('searchbox', { name: 'Sök personer' }) as HTMLInputElement, 'Zzz')
    expect(screen.getByRole('status').textContent).toBe('Ingen hittades. Prova en annan del av namnet.')
  })

  it('has an English translation', async () => {
    await i18n.changeLanguage('en')
    renderPage()
    expect(screen.getByRole('heading', { level: 1, name: 'Feed' })).toBeTruthy()
    expect(screen.getByRole('searchbox', { name: 'Search people' })).toBeTruthy()
  })
})
