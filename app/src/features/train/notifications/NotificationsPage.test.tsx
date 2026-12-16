import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { Notifications } from '@/hooks/useSocial'

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Fia', slug: 'u-x', is_personal: true }, role: 'owner' }) }))
const state: { data: Notifications | undefined; isLoading: boolean; isError: boolean; error: unknown; isFetching: boolean; dataUpdatedAt: number } = { data: undefined, isLoading: false, isError: false, error: null, isFetching: false, dataUpdatedAt: 0 }
const calls: Array<[string, string?]> = []
const mutation = (name: string) => ({
  mutate: (id?: string) => calls.push([name, id]),
  mutateAsync: (id?: string) => { calls.push([name, id]); return Promise.resolve({}) },
  isPending: false,
  error: null,
})
const markRead = mutation('read')
vi.mock('@/hooks/useSocial', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useSocial')>('@/hooks/useSocial')
  return {
    ...actual,
    useNotifications: () => state,
    useMarkNotificationsRead: () => markRead,
    useAcceptFollower: () => mutation('accept'),
    useDeclineFollower: () => mutation('decline'),
  }
})

const sharing = { body_weight: 'private', abilities: 'followers', stats: 'public', sessions: 'private' }
vi.mock('@/hooks/useProfile', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useProfile')>('@/hooks/useProfile')
  return { ...actual, useProfile: () => ({ data: { display_name: 'Fia', avatar_url: null, sharing } }) }
})

import { NotificationsPage } from './NotificationsPage'

const p = (id: string, name: string) => ({ id, display_name: name, avatar_url: null, bio: null })
const recent = new Date(Date.now() - 5 * 60_000).toISOString()

describe('NotificationsPage (spec 2026-11-26 social §5.3)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    calls.length = 0
    Object.assign(state, { data: undefined, isLoading: false, isError: false, error: null, isFetching: false, dataUpdatedAt: 0 })
    // jsdom's document never has the focus; a person looking at the page does.
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  })
  afterEach(() => { vi.restoreAllMocks() })

  it('requests on top with Acceptera / Avböj, then the list with a dot on what is new; opening the page reads everything', () => {
    state.data = {
      requests: [{ person: p('a1', 'Alva'), requested_at: recent }],
      items: [
        { id: 'n1', kind: 'follow_accepted', actor: p('b1', 'Bo'), post_id: null, comment_id: null, comment_body: null, post: null, created_at: recent, read_at: null },
        { id: 'n2', kind: 'follow_accepted', actor: p('c1', 'Cleo'), post_id: null, comment_id: null, comment_body: null, post: null, created_at: recent, read_at: recent },
      ],
      unread: 2,
    }
    render(<MemoryRouter><NotificationsPage /></MemoryRouter>)
    expect(screen.getByRole('heading', { level: 1, name: 'Notiser' })).toBeTruthy()
    const req = within(screen.getByTestId('follow-requests'))
    expect(req.getByRole('link', { name: 'Alva' }).getAttribute('href')).toBe('/o/o1/train/people/a1')
    expect(req.getByText(/vill följa dig/)).toBeTruthy()
    fireEvent.click(req.getByRole('button', { name: 'Acceptera' }))
    fireEvent.click(req.getByRole('button', { name: 'Avböj' }))
    const list = within(screen.getByTestId('notification-list'))
    expect(list.getAllByText(/tackade ja/)).toHaveLength(2)
    expect(list.getAllByRole('img', { name: 'Ny' })).toHaveLength(1)
    expect(calls).toEqual([['read', undefined], ['accept', 'a1'], ['decline', 'a1']])
  })

  it('under Acceptera: what the follower will see by the current sharing, and that their AI can read it', () => {
    state.data = { requests: [{ person: p('a1', 'Alva'), requested_at: recent }], items: [], unread: 0 }
    render(<MemoryRouter><NotificationsPage /></MemoryRouter>)
    const note = within(screen.getByTestId('follow-requests')).getByTestId('sharing-note')
    expect(note.textContent).toBe('Om du accepterar ser Alva dina inlägg, dina förmågor och din statistik — och kan låta sin AI läsa det.')
  })

  it('a like opens the post; a comment opens it with the comments and quotes what was written', () => {
    state.data = {
      requests: [],
      items: [
        { id: 'n1', kind: 'like', actor: p('b1', 'Bo'), post_id: 's1', comment_id: null, comment_body: null, post: { kind: 'session', workout_name: 'Styrka A', completed_at: '2026-11-24T10:00:00Z', excerpt: null, images: 0, videos: 0 }, created_at: recent, read_at: recent },
        { id: 'n2', kind: 'comment', actor: p('c1', 'Cleo'), post_id: 's1', comment_id: 'c9', comment_body: 'Starkt jobbat!', post: { kind: 'session', workout_name: 'Styrka B', completed_at: null, excerpt: null, images: 0, videos: 0 }, created_at: recent, read_at: recent },
      ],
      unread: 0,
    }
    render(<MemoryRouter><NotificationsPage /></MemoryRouter>)
    const list = within(screen.getByTestId('notification-list'))
    expect(list.getByRole('link', { name: 'gillade ditt pass' }).getAttribute('href')).toBe('/o/o1/train/posts/s1')
    expect(list.getByRole('link', { name: 'kommenterade ditt pass' }).getAttribute('href')).toBe('/o/o1/train/posts/s1?comments=1')
    expect(list.getByText('”Starkt jobbat!”')).toBeTruthy()
    // which session: the workout's name (and the day it was done, when known), so two likes in a row differ
    expect(list.getByText('Styrka A · 24 nov.')).toBeTruthy()
    expect(list.getByText('Styrka B')).toBeTruthy()
  })

  it('a like or comment on a free post says "ditt inlägg" and names it by the start of its text, or by its media without text', () => {
    state.data = {
      requests: [],
      items: [
        { id: 'n1', kind: 'like', actor: p('b1', 'Bo'), post_id: 'f1', comment_id: null, comment_body: null, post: { kind: 'free', workout_name: null, completed_at: null, excerpt: 'Ny skidsäsong imorgon!', images: 0, videos: 0 }, created_at: recent, read_at: recent },
        { id: 'n2', kind: 'comment', actor: p('c1', 'Cleo'), post_id: 'f2', comment_id: 'c9', comment_body: 'Snygg bild', post: { kind: 'free', workout_name: null, completed_at: null, excerpt: null, images: 1, videos: 0 }, created_at: recent, read_at: recent },
        { id: 'n3', kind: 'like', actor: p('b1', 'Bo'), post_id: 'f3', comment_id: null, comment_body: null, post: { kind: 'free', workout_name: null, completed_at: null, excerpt: null, images: 0, videos: 2 }, created_at: recent, read_at: recent },
        { id: 'n4', kind: 'like', actor: p('b1', 'Bo'), post_id: 'f4', comment_id: null, comment_body: null, post: { kind: 'free', workout_name: null, completed_at: null, excerpt: null, images: 2, videos: 1 }, created_at: recent, read_at: recent },
      ],
      unread: 0,
    }
    render(<MemoryRouter><NotificationsPage /></MemoryRouter>)
    const list = within(screen.getByTestId('notification-list'))
    expect(list.getAllByRole('link', { name: 'gillade ditt inlägg' })[0]!.getAttribute('href')).toBe('/o/o1/train/posts/f1')
    expect(list.getByRole('link', { name: 'kommenterade ditt inlägg' }).getAttribute('href')).toBe('/o/o1/train/posts/f2?comments=1')
    // a text post by its text; a post without text by what it shows (never "Pass")
    expect(list.getAllByTestId('notification-post').map((el) => el.textContent)).toEqual(['Ny skidsäsong imorgon!', 'En bild', '2 filmer', '3 bilder och filmer'])
    expect(list.queryByText('Pass')).toBeNull()
  })

  it('a tab nobody is looking at reads nothing; it reads once it gets the focus again', () => {
    const focus = vi.mocked(document.hasFocus).mockReturnValue(false)
    state.data = {
      requests: [],
      items: [{ id: 'n1', kind: 'follow_accepted', actor: p('b1', 'Bo'), post_id: null, comment_id: null, comment_body: null, post: null, created_at: recent, read_at: null }],
      unread: 1,
    }
    render(<MemoryRouter><NotificationsPage /></MemoryRouter>)
    expect(calls).toEqual([])
    focus.mockReturnValue(true)
    act(() => { window.dispatchEvent(new Event('focus')) })
    expect(calls).toEqual([['read', undefined]])
  })

  it('accepting leaves a confirmation where the request was', async () => {
    state.data = { requests: [{ person: p('a1', 'Alva'), requested_at: recent }], items: [], unread: 0 }
    render(<MemoryRouter><NotificationsPage /></MemoryRouter>)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Acceptera' })) })
    expect(within(screen.getByTestId('accepted-confirmations')).getByText('Alva följer dig nu.')).toBeTruthy()
    expect(calls).toEqual([['accept', 'a1']])
  })

  it('a cached list from an earlier visit marks nothing new and reads nothing until the refetch lands', () => {
    // The cache still says n1 is unread, but it was read on the last visit; the refetch is on its way.
    state.data = {
      requests: [],
      items: [{ id: 'n1', kind: 'follow_accepted', actor: p('b1', 'Bo'), post_id: null, comment_id: null, comment_body: null, post: null, created_at: recent, read_at: null }],
      unread: 1,
    }
    Object.assign(state, { isFetching: true, dataUpdatedAt: Date.now() - 60_000 })
    const view = render(<MemoryRouter><NotificationsPage /></MemoryRouter>)
    expect(calls).toEqual([])
    state.data = {
      requests: [],
      items: [
        { id: 'n2', kind: 'follow_accepted', actor: p('c1', 'Cleo'), post_id: null, comment_id: null, comment_body: null, post: null, created_at: recent, read_at: null },
        { id: 'n1', kind: 'follow_accepted', actor: p('b1', 'Bo'), post_id: null, comment_id: null, comment_body: null, post: null, created_at: recent, read_at: recent },
      ],
      unread: 1,
    }
    Object.assign(state, { isFetching: false, dataUpdatedAt: Date.now() + 1 })
    view.rerender(<MemoryRouter><NotificationsPage /></MemoryRouter>)
    const list = within(screen.getByTestId('notification-list'))
    expect(list.getAllByRole('img', { name: 'Ny' })).toHaveLength(1)
    expect(list.getAllByRole('listitem')[0].getAttribute('data-unread')).toBe('true')
    expect(list.getAllByRole('listitem')[1].getAttribute('data-unread')).toBeNull()
    expect(calls).toEqual([['read', undefined]])
  })

  it('nothing yet: one calm line, and nothing to mark read', () => {
    state.data = { requests: [], items: [], unread: 0 }
    render(<MemoryRouter><NotificationsPage /></MemoryRouter>)
    expect(screen.getByText(/Inga notiser än/)).toBeTruthy()
    expect(calls).toEqual([])
  })

  it('has an English translation', async () => {
    await i18n.changeLanguage('en')
    state.data = { requests: [{ person: p('a1', 'Alva'), requested_at: recent }], items: [], unread: 1 }
    render(<MemoryRouter><NotificationsPage /></MemoryRouter>)
    expect(screen.getByRole('heading', { level: 1, name: 'Notifications' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Accept' })).toBeTruthy()
  })
})
