import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from '../../locales'
import { qk } from '@/lib/query-keys'
import type { Post, PostComment } from '@/hooks/useSocial'
import { ApiError } from '@/lib/api-client'

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Fia', slug: 'u-x', is_personal: true }, role: 'owner' }) }))
const requests: Array<{ method: string; url: string; body: unknown }> = []
let answer: (method: string, url: string) => unknown = () => ({})
vi.mock('@/lib/api-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-client')>('@/lib/api-client')
  return {
    ...actual,
    apiJson: async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET'
      requests.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : undefined })
      return answer(method, url)
    },
    uploadWithProgress: async (url: string) => {
      requests.push({ method: 'UPLOAD', url, body: undefined })
      return { id: 'm9', post_id: 'f1', exercise_id: null, kind: 'image', mime: 'image/jpeg', size_bytes: 1, position: 9, url: 'https://signed/m9', poster_url: null, created_at: '' }
    },
  }
})
vi.mock('@/lib/image-compress', () => ({ compressImage: async (f: File) => f }))

import { PostCard, spanText } from './PostCard'

const bo = { id: 'u-bo', display_name: 'Bo', avatar_url: null, bio: null }
const post = (over: Partial<Post> = {}): Post => ({
  id: 's1', kind: 'session', session_id: 's1', author: bo, is_own: false, workout: { name: 'Styrka A' }, program: { name: 'Höstkraft' }, description: 'Tunga ben idag',
  completed_at: new Date(Date.now() - 2 * 3600_000).toISOString(), published_at: new Date(Date.now() - 2 * 3600_000).toISOString(), created_at: '', updated_at: '',
  stats: { duration_s: 3120, sets: 18, kg_lifted: 4320 }, media: [], exercise_names: {},
  likes: { count: 2, liked_by_me: false }, comments: { count: 0 }, ...over,
})

function renderCard(p: Post) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  qc.setQueryData(qk.post(p.id), p)
  const Live = () => {
    const data = qc.getQueryData<Post>(qk.post(p.id)) ?? p
    return <PostCard post={data} />
  }
  const view = render(<QueryClientProvider client={qc}><MemoryRouter><Live /></MemoryRouter></QueryClientProvider>)
  return { qc, rerender: () => view.rerender(<QueryClientProvider client={qc}><MemoryRouter><Live /></MemoryRouter></QueryClientProvider>) }
}

describe('PostCard (spec 2026-11-26 social §5.5)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); requests.length = 0; answer = () => ({}) })

  it('who, when, the workout, the description and the numbers as chips — and the counts', () => {
    renderCard(post())
    const card = within(screen.getByTestId('post-card'))
    expect(card.getByRole('link', { name: 'Bo' }).getAttribute('href')).toBe('/o/o1/train/people/u-bo')
    expect(card.getByText(/Höstkraft/)).toBeTruthy()
    expect(card.getByRole('heading', { name: 'Styrka A' })).toBeTruthy()
    expect(card.getByTestId('post-description').textContent).toBe('Tunga ben idag')
    expect(within(card.getByTestId('post-stats')).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['52 min', '18 set', '4\u00a0320 kg'])
    // the counts are short (one line at 320 px); the button names say it in words
    expect(card.getByTestId('likes-count').textContent).toBe('2')
    expect(card.getByRole('button', { name: 'Gillas av 2' })).toBeTruthy()
    expect(card.getByTestId('comments-button').textContent).toBe('Kommentera')
    // only the author has the ⋯
    expect(card.queryByTestId('post-menu')).toBeNull()
  })

  it('no time chip for a session without timings (0 s), like no 0 set / 0 kg chips', () => {
    renderCard(post({ stats: { duration_s: 0, sets: 3, kg_lifted: 0 } }))
    expect(within(screen.getByTestId('post-stats')).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['3 set'])
  })

  it('closing the comments tells the page (it drops ?comments=1)', () => {
    const onCommentsClose = vi.fn()
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    answer = () => []
    render(<QueryClientProvider client={qc}><MemoryRouter><PostCard post={post()} initialComments onCommentsClose={onCommentsClose} /></MemoryRouter></QueryClientProvider>)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Stäng' }))
    expect(onCommentsClose).toHaveBeenCalledTimes(1)
  })

  it('the heart fills at once and the server count settles it', async () => {
    answer = () => ({ post_id: 's1', liked: true, likes: 3 })
    const { qc, rerender } = renderCard(post())
    const heart = screen.getByRole('button', { name: 'Gilla' })
    expect(heart.getAttribute('aria-pressed')).toBe('false')
    await act(async () => { fireEvent.click(heart) })
    await waitFor(() => expect(qc.getQueryData<Post>(qk.post('s1'))!.likes).toEqual({ count: 3, liked_by_me: true }))
    rerender()
    expect(screen.getByRole('button', { name: 'Gilla' }).getAttribute('aria-pressed')).toBe('true')
    expect(requests).toEqual([{ method: 'POST', url: '/api/social/posts/s1/like', body: undefined }])
  })

  it('a double tap on the media likes the post and pops the flame; a single tap opens the viewer instead', async () => {
    answer = () => ({ post_id: 's1', liked: true, likes: 3 })
    const media = [{ id: 'm1', post_id: 's1', exercise_id: null, kind: 'image' as const, mime: 'image/jpeg', size_bytes: 1, position: 0, url: 'https://signed/m1', poster_url: null, created_at: '', width: 1080, height: 1350 }]
    const { qc } = renderCard(post({ media }))
    const slide = screen.getByTestId('gallery-open')
    await act(async () => { fireEvent.click(slide); fireEvent.click(slide) })
    expect(screen.getByTestId('like-burst')).toBeTruthy()
    await waitFor(() => expect(qc.getQueryData<Post>(qk.post('s1'))!.likes).toEqual({ count: 3, liked_by_me: true }))
    expect(requests).toEqual([{ method: 'POST', url: '/api/social/posts/s1/like', body: undefined }])
    // the double tap never opened the viewer…
    await new Promise((r) => setTimeout(r, 350))
    expect(screen.queryByTestId('media-viewer')).toBeNull()
    // …a single tap does, once the wait for a second tap is over
    fireEvent.click(slide)
    expect(screen.queryByTestId('media-viewer')).toBeNull()
    await waitFor(() => expect(screen.getByTestId('media-viewer')).toBeTruthy())
  })

  it('a double tap only ever likes: on a post you already like it pops the flame and sends nothing', async () => {
    const media = [{ id: 'm1', post_id: 's1', exercise_id: null, kind: 'image' as const, mime: 'image/jpeg', size_bytes: 1, position: 0, url: 'https://signed/m1', poster_url: null, created_at: '' }]
    renderCard(post({ media, likes: { count: 4, liked_by_me: true } }))
    const slide = screen.getByTestId('gallery-open')
    await act(async () => { fireEvent.click(slide); fireEvent.click(slide) })
    expect(screen.getByTestId('like-burst')).toBeTruthy()
    expect(requests).toEqual([])
    expect(screen.getByRole('button', { name: 'Gilla' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('a post without media is liked by a double tap on its text, never by a tap on "Visa mer"', async () => {
    answer = () => ({ post_id: 'f1', liked: true, likes: 1 })
    const long = 'Lång text. '.repeat(40)
    renderCard(post({ id: 'f1', kind: 'free', session_id: null, workout: null, program: null, stats: null, description: long, likes: { count: 0, liked_by_me: false } }))
    const more = screen.getByRole('button', { name: 'Visa mer' })
    await act(async () => { fireEvent.click(more); fireEvent.click(more) })
    expect(requests).toEqual([])
    const text = screen.getByTestId('post-description')
    await act(async () => { fireEvent.click(text); fireEvent.click(text) })
    expect(screen.getByTestId('like-burst')).toBeTruthy()
    expect(requests).toEqual([{ method: 'POST', url: '/api/social/posts/f1/like', body: undefined }])
  })

  it('the like is our own flame and the comments a note-bubble — never a heart', () => {
    renderCard(post())
    expect(screen.getByRole('button', { name: 'Gilla' }).querySelector('[data-icon="flame"]')).toBeTruthy()
    expect(screen.getByTestId('comments-button').querySelector('[data-icon="note"]')).toBeTruthy()
  })

  it('the comments sheet lists the comments, deletes the ones you may, and sends a new one', async () => {
    const list: PostComment[] = [
      { id: 'c1', post_id: 's1', author: bo, body: 'Snyggt!', created_at: new Date().toISOString(), can_delete: true },
      { id: 'c2', post_id: 's1', author: { ...bo, id: 'u-cleo', display_name: 'Cleo' }, body: 'Bra jobbat', created_at: new Date().toISOString(), can_delete: false },
    ]
    answer = (method, url) => {
      if (method === 'GET' && url.endsWith('/comments')) return list
      if (method === 'POST') return { id: 'c3', post_id: 's1', author: bo, body: 'Tack!', created_at: new Date().toISOString(), can_delete: true }
      return undefined
    }
    renderCard(post({ comments: { count: 2 } }))
    expect(screen.getByTestId('comments-button').textContent).toBe('2')
    expect(screen.getByRole('button', { name: '2 kommentarer' })).toBeTruthy()
    fireEvent.click(screen.getByTestId('comments-button'))
    const sheet = within(await screen.findByRole('dialog'))
    await sheet.findByText('Snyggt!')
    expect(sheet.getAllByRole('button', { name: /Ta bort kommentaren/ })).toHaveLength(1)
    fireEvent.change(sheet.getByLabelText('Skriv en kommentar'), { target: { value: '  Tack!  ' } })
    await act(async () => { fireEvent.click(sheet.getByRole('button', { name: 'Skicka' })) })
    expect(requests.find((r) => r.method === 'POST')).toEqual({ method: 'POST', url: '/api/social/posts/s1/comments', body: { body: 'Tack!' } })
    // "Ta bort" asks once more: Avbryt leaves it, "Ja, ta bort" deletes
    fireEvent.click(sheet.getByRole('button', { name: 'Ta bort kommentaren från Bo' }))
    fireEvent.click(sheet.getByRole('button', { name: 'Avbryt' }))
    expect(requests.find((r) => r.method === 'DELETE')).toBeUndefined()
    fireEvent.click(sheet.getByRole('button', { name: 'Ta bort kommentaren från Bo' }))
    await act(async () => { fireEvent.click(sheet.getByRole('button', { name: 'Ja, ta bort' })) })
    expect(requests.find((r) => r.method === 'DELETE')).toMatchObject({ url: '/api/social/posts/s1/comments/c1' })
  })

  it('your own post: ⋯ changes the description through the session\'s post route', async () => {
    answer = () => ({ description: 'Ny text', created_at: '', updated_at: 'x' })
    const { qc } = renderCard(post({ is_own: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Ändra ditt pass' }))
    const sheet = within(screen.getByRole('dialog'))
    expect(sheet.getByRole('link', { name: 'Öppna passet i Historik' }).getAttribute('href')).toBe('/o/o1/train/history/s1')
    fireEvent.change(sheet.getByLabelText('Beskrivning (syns i flödet)'), { target: { value: 'Ny text' } })
    await act(async () => { fireEvent.click(sheet.getByRole('button', { name: 'Spara' })) })
    expect(requests).toEqual([{ method: 'PUT', url: '/api/sessions/o1/s1/post', body: { description: 'Ny text' } }])
    await waitFor(() => expect(qc.getQueryData<Post>(qk.post('s1'))!.description).toBe('Ny text'))
  })

  const freePost = (over: Partial<Post> = {}): Post => post({
    id: 'f1', kind: 'free', session_id: null, workout: null, program: null, stats: null, completed_at: null,
    published_at: new Date(Date.now() - 3 * 60_000).toISOString(), description: 'Ny skidsäsong imorgon!', ...over,
  })

  it('a free post (no session): who and when, the text — no workout name, no chips; the card is named by its author', () => {
    renderCard(freePost())
    const card = within(screen.getByTestId('post-card'))
    expect(card.getByTestId('post-description').textContent).toBe('Ny skidsäsong imorgon!')
    expect(card.queryByTestId('post-stats')).toBeNull()
    expect(card.queryByText('Pass')).toBeNull()
    expect(card.getByRole('heading', { name: 'Inlägg av Bo' }).className).toContain('sr-only')
    expect(screen.getByRole('article', { name: 'Inlägg av Bo' })).toBeTruthy()
    expect(card.getByText('3 min')).toBeTruthy()
  })

  it('your own free post: ⋯ changes the text through the post route, and "Ta bort inlägget" asks once more before it deletes', async () => {
    answer = (method) => (method === 'PATCH' ? freePost({ is_own: true, description: 'Ändrad' }) : undefined)
    const onDeleted = vi.fn()
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    qc.setQueryData(qk.post('f1'), freePost({ is_own: true }))
    const Live = () => <PostCard post={qc.getQueryData<Post>(qk.post('f1'))!} onDeleted={onDeleted} />
    render(<QueryClientProvider client={qc}><MemoryRouter><Live /></MemoryRouter></QueryClientProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Ändra ditt inlägg' }))
    let sheet = within(screen.getByTestId('edit-free-post-sheet'))
    expect(sheet.getByTestId('media-picker')).toBeTruthy()
    expect(sheet.queryByText('Öppna passet i Historik')).toBeNull()
    // the same placeholder as the composer, so an image-only post never opens an unlabelled box
    expect(sheet.getByLabelText('Vad vill du berätta?').getAttribute('placeholder')).toBe('Skriv något till dem som följer dig …')
    fireEvent.change(sheet.getByLabelText('Vad vill du berätta?'), { target: { value: '  Ändrad  ' } })
    await act(async () => { fireEvent.click(sheet.getByRole('button', { name: 'Spara' })) })
    expect(requests).toEqual([{ method: 'PATCH', url: '/api/social/posts/f1', body: { description: 'Ändrad' } }])
    await waitFor(() => expect(qc.getQueryData<Post>(qk.post('f1'))!.description).toBe('Ändrad'))

    fireEvent.click(screen.getByRole('button', { name: 'Ändra ditt inlägg' }))
    sheet = within(screen.getByTestId('edit-free-post-sheet'))
    fireEvent.click(sheet.getByTestId('delete-post'))
    expect(sheet.getByTestId('confirm-delete-post').textContent).toContain('försvinner för gott')
    expect(sheet.getByRole('button', { name: 'Ja, ta bort' }).className).toContain('bg-danger')
    expect(requests.filter((r) => r.method === 'DELETE')).toEqual([])
    await act(async () => { fireEvent.click(sheet.getByRole('button', { name: 'Ja, ta bort' })) })
    expect(requests.filter((r) => r.method === 'DELETE')).toEqual([{ method: 'DELETE', url: '/api/social/posts/f1', body: undefined }])
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1))
  })

  const img = (id: string) => ({ id, post_id: 'f1', exercise_id: null, kind: 'image' as const, mime: 'image/jpeg', size_bytes: 1, position: 0, url: `https://signed/${id}`, poster_url: null, created_at: '' })

  it('your own free post: × on an image waits for Spara like the text — closing without saving brings it back', async () => {
    answer = (method) => (method === 'PATCH' ? freePost({ is_own: true, description: 'Ny text', media: [img('m2')] }) : undefined)
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    qc.setQueryData(qk.post('f1'), freePost({ is_own: true, media: [img('m1'), img('m2')] }))
    const Live = () => <PostCard post={qc.getQueryData<Post>(qk.post('f1'))!} />
    render(<QueryClientProvider client={qc}><MemoryRouter><Live /></MemoryRouter></QueryClientProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Ändra ditt inlägg' }))
    let sheet = within(screen.getByTestId('edit-free-post-sheet'))
    expect(sheet.getAllByTestId('media-thumb')).toHaveLength(2)
    await act(async () => { fireEvent.click(sheet.getAllByRole('button', { name: 'Ta bort bilden' })[0]!) })
    expect(sheet.getAllByTestId('media-thumb')).toHaveLength(1)
    // closed without Spara: nothing was sent, the image is still on the post
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Stäng' })) })
    expect(requests).toEqual([])
    expect(qc.getQueryData<Post>(qk.post('f1'))!.media.map((m) => m.id)).toEqual(['m1', 'm2'])

    fireEvent.click(screen.getByRole('button', { name: 'Ändra ditt inlägg' }))
    sheet = within(screen.getByTestId('edit-free-post-sheet'))
    expect(sheet.getAllByTestId('media-thumb')).toHaveLength(2)
    await act(async () => { fireEvent.click(sheet.getAllByRole('button', { name: 'Ta bort bilden' })[0]!) })
    fireEvent.change(sheet.getByLabelText('Vad vill du berätta?'), { target: { value: 'Ny text' } })
    await act(async () => { fireEvent.click(sheet.getByRole('button', { name: 'Spara' })) })
    // ONE call: the text and the whole media list after the change, all or nothing
    expect(requests).toEqual([{ method: 'PATCH', url: '/api/social/posts/f1', body: { description: 'Ny text', media: ['m2'] } }])
    await waitFor(() => expect(screen.queryByTestId('edit-free-post-sheet')).toBeNull())
    const saved = qc.getQueryData<Post>(qk.post('f1'))!
    expect(saved.description).toBe('Ny text')
    expect(saved.media.map((m) => m.id)).toEqual(['m2'])
  })

  it('your own free post: an image added in the sheet waits on a draft nobody sees — closing throws the draft away, Spara moves it onto the post', async () => {
    const draft = freePost({ id: 'd1', is_own: true, description: null, published_at: null })
    answer = (method) => (method === 'POST' ? draft : undefined)
    const { qc } = renderCard(freePost({ is_own: true }))
    const photo = () => new File([new Uint8Array([0xff, 0xd8, 0xff])], 'bild.jpg', { type: 'image/jpeg' })
    fireEvent.click(screen.getByRole('button', { name: 'Ändra ditt inlägg' }))
    let sheet = within(screen.getByTestId('edit-free-post-sheet'))
    await act(async () => { fireEvent.change(sheet.getByTestId('media-input-library'), { target: { files: [photo()] } }) })
    await waitFor(() => expect(sheet.getAllByTestId('media-thumb')).toHaveLength(1))
    // never on the shared post before Spara
    expect(requests.slice(0, 2)).toEqual([
      { method: 'POST', url: '/api/social/posts', body: { draft: true } },
      { method: 'UPLOAD', url: '/api/social/posts/d1/media?kind=image', body: undefined },
    ])
    expect(qc.getQueryData<Post>(qk.post('f1'))!.media).toEqual([])
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Stäng' })) })
    await waitFor(() => expect(requests.filter((r) => r.method === 'DELETE')).toEqual([{ method: 'DELETE', url: '/api/social/posts/d1', body: undefined }]))
    expect(requests.some((r) => r.url.startsWith('/api/social/posts/f1'))).toBe(false)

    requests.length = 0
    answer = (method) => (method === 'POST' ? draft : method === 'PATCH' ? freePost({ is_own: true, media: [img('m9')] }) : undefined)
    fireEvent.click(screen.getByRole('button', { name: 'Ändra ditt inlägg' }))
    sheet = within(screen.getByTestId('edit-free-post-sheet'))
    await act(async () => { fireEvent.change(sheet.getByTestId('media-input-library'), { target: { files: [photo()] } }) })
    await waitFor(() => expect(sheet.getAllByTestId('media-thumb')).toHaveLength(1))
    await act(async () => { fireEvent.click(sheet.getByRole('button', { name: 'Spara' })) })
    await waitFor(() => expect(screen.queryByTestId('edit-free-post-sheet')).toBeNull())
    expect(requests.find((r) => r.method === 'PATCH')).toEqual({ method: 'PATCH', url: '/api/social/posts/f1', body: { description: 'Ny skidsäsong imorgon!', media: ['m9'] } })
    // the emptied draft goes after Spara; nothing is taken off the post
    await waitFor(() => expect(requests.filter((r) => r.method === 'DELETE')).toEqual([{ method: 'DELETE', url: '/api/social/posts/d1', body: undefined }]))
    expect(qc.getQueryData<Post>(qk.post('f1'))!.media.map((m) => m.id)).toEqual(['m9'])
  })

  it('your own free post: a Spara that failed is the same one call again — nothing was half saved', async () => {
    let fail = true
    answer = (method) => {
      if (method !== 'PATCH') return undefined
      if (fail) { fail = false; throw new ApiError(500, 'update_failed') }
      return freePost({ is_own: true, description: 'Ny text', media: [img('m2')] })
    }
    const { qc } = renderCard(freePost({ is_own: true, media: [img('m1'), img('m2')] }))
    fireEvent.click(screen.getByRole('button', { name: 'Ändra ditt inlägg' }))
    const sheet = within(screen.getByTestId('edit-free-post-sheet'))
    await act(async () => { fireEvent.click(sheet.getAllByRole('button', { name: 'Ta bort bilden' })[0]!) })
    fireEvent.change(sheet.getByLabelText('Vad vill du berätta?'), { target: { value: 'Ny text' } })
    await act(async () => { fireEvent.click(sheet.getByRole('button', { name: 'Spara' })) })
    expect(sheet.getByRole('alert')).toBeTruthy()
    await act(async () => { fireEvent.click(sheet.getByRole('button', { name: 'Spara' })) })
    await waitFor(() => expect(screen.queryByTestId('edit-free-post-sheet')).toBeNull())
    const body = { description: 'Ny text', media: ['m2'] }
    expect(requests).toEqual([{ method: 'PATCH', url: '/api/social/posts/f1', body }, { method: 'PATCH', url: '/api/social/posts/f1', body }])
    expect(qc.getQueryData<Post>(qk.post('f1'))!.media.map((m) => m.id)).toEqual(['m2'])
  })

  it('your own free post: Spara with no text and no image says so and sends nothing', async () => {
    answer = (method) => (method === 'PATCH' ? freePost({ is_own: true, description: null, media: [img('m2')] }) : undefined)
    renderCard(freePost({ is_own: true, media: [img('m1'), img('m2')] }))
    fireEvent.click(screen.getByRole('button', { name: 'Ändra ditt inlägg' }))
    const sheet = within(screen.getByTestId('edit-free-post-sheet'))
    fireEvent.change(sheet.getByLabelText('Vad vill du berätta?'), { target: { value: '' } })
    for (let i = 0; i < 2; i++) await act(async () => { fireEvent.click(sheet.getAllByRole('button', { name: 'Ta bort bilden' })[0]!) })
    await act(async () => { fireEvent.click(sheet.getByRole('button', { name: 'Spara' })) })
    expect(sheet.getByRole('alert').textContent).toBe('Ett inlägg behöver text eller minst en bild eller film.')
    expect(requests).toEqual([])
  })

  it('a session post has no delete — its ⋯ only changes the description', () => {
    renderCard(post({ is_own: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Ändra ditt pass' }))
    expect(screen.queryByTestId('delete-post')).toBeNull()
  })

  it('spanText: seconds, minutes, hours', () => {
    const t = i18n.getFixedT('sv')
    expect(spanText(45, t)).toBe('45 s')
    expect(spanText(3120, t)).toBe('52 min')
    expect(spanText(3600, t)).toBe('1 h')
    expect(spanText(4320, t)).toBe('1 h 12 min')
  })

  it('has an English translation', async () => {
    await i18n.changeLanguage('en')
    renderCard(post({ likes: { count: 1, liked_by_me: false }, comments: { count: 1 } }))
    expect(screen.getByRole('button', { name: 'Like' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '1 like' }).textContent).toBe('1')
    expect(screen.getByRole('button', { name: '1 comment' }).textContent).toBe('1')
    expect(within(screen.getByTestId('post-stats')).getByText('18 sets')).toBeTruthy()
  })
})
