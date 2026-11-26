import { StrictMode } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from '../../locales'

const requests: Array<{ method: string; url: string; body: unknown }> = []
const uploads: Array<{ url: string; method: string }> = []
const unloadSends: Array<{ path: string; method: string }> = []
let draftAnswer: () => unknown = () => ({ id: 'd1', kind: 'free', published_at: null })
let uploadGate: Promise<void> = Promise.resolve()
vi.mock('@/lib/api-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-client')>('@/lib/api-client')
  return {
    ...actual,
    sendWhileUnloading: (path: string, method: string) => { unloadSends.push({ path, method }) },
    apiJson: async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET'
      const body = init.body ? JSON.parse(String(init.body)) : undefined
      requests.push({ method, url, body })
      if (method === 'POST' && url === '/api/social/posts') return body?.draft ? draftAnswer() : { id: 'p1', kind: 'free', published_at: 'now' }
      if (url.endsWith('/publish')) return { id: 'd1', kind: 'free', published_at: 'now' }
      return undefined
    },
    uploadWithProgress: async (url: string, _body: Blob, opts: { method?: string } = {}) => {
      uploads.push({ url, method: opts.method ?? 'POST' })
      await uploadGate
      requests.push({ method: 'UPLOADED', url, body: undefined })
      return { id: `m${uploads.length}`, post_id: 'd1', exercise_id: null, kind: 'image', mime: 'image/jpeg', size_bytes: 1, position: uploads.length - 1, url: 'https://signed/x', poster_url: null, created_at: '' }
    },
  }
})
vi.mock('@/lib/image-compress', () => ({ compressImage: async (f: File) => f }))

import { PostComposer } from './PostComposer'

function renderComposer() {
  const onClose = vi.fn()
  const onShared = vi.fn()
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  // StrictMode, as app/src/main.tsx renders the app: in dev every effect is set up, cleaned up and
  // set up again right after mounting — the composer must still take files after that.
  const view = render(<StrictMode><QueryClientProvider client={qc}><PostComposer onClose={onClose} onShared={onShared} /></QueryClientProvider></StrictMode>)
  return { onClose, onShared, view }
}

const photo = () => new File([new Uint8Array([0xff, 0xd8, 0xff])], 'bild.jpg', { type: 'image/jpeg' })

describe('PostComposer — a post without a session (spec 2026-11-26 §8.3)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    requests.length = 0
    uploads.length = 0
    unloadSends.length = 0
    draftAnswer = () => ({ id: 'd1', kind: 'free', published_at: null })
    uploadGate = Promise.resolve()
  })

  it('Dela needs text or media; text only writes the post in one call', async () => {
    const { onClose, onShared } = renderComposer()
    const sheet = within(screen.getByRole('dialog', { name: 'Nytt inlägg' }))
    const share = sheet.getByTestId('composer-share') as HTMLButtonElement
    expect(share.textContent).toBe('Dela')
    expect(share.disabled).toBe(true)
    fireEvent.change(sheet.getByLabelText('Vad vill du berätta?'), { target: { value: '   ' } })
    expect(share.disabled).toBe(true)
    fireEvent.change(sheet.getByLabelText('Vad vill du berätta?'), { target: { value: '  Ny säsong!  ' } })
    expect(share.disabled).toBe(false)
    await act(async () => { fireEvent.click(share) })
    expect(requests).toEqual([{ method: 'POST', url: '/api/social/posts', body: { description: 'Ny säsong!' } }])
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(onShared).toHaveBeenCalledTimes(1)
  })

  it('the first image creates a draft, uploads onto it, and Dela shares the draft with its text', async () => {
    const { onClose } = renderComposer()
    const sheet = within(screen.getByRole('dialog'))
    await act(async () => { fireEvent.change(sheet.getByTestId('media-input-library'), { target: { files: [photo(), photo()] } }) })
    await waitFor(() => expect(sheet.getAllByTestId('media-thumb')).toHaveLength(2))
    // ONE draft for both files, both uploaded onto it
    expect(requests.filter((r) => r.method === 'POST' && r.url === '/api/social/posts')).toEqual([{ method: 'POST', url: '/api/social/posts', body: { draft: true } }])
    expect(uploads.map((u) => u.url)).toEqual(['/api/social/posts/d1/media?kind=image', '/api/social/posts/d1/media?kind=image'])
    // media alone is enough
    const share = sheet.getByTestId('composer-share') as HTMLButtonElement
    await waitFor(() => expect(share.disabled).toBe(false))
    await act(async () => { fireEvent.click(share) })
    expect(requests.at(-1)).toEqual({ method: 'POST', url: '/api/social/posts/d1/publish', body: { description: null } })
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('in StrictMode (the dev server) an image can be added right after the composer opens', async () => {
    renderComposer()
    const sheet = within(screen.getByRole('dialog'))
    await act(async () => { fireEvent.change(sheet.getByTestId('media-input-library'), { target: { files: [photo()] } }) })
    await waitFor(() => expect(sheet.getAllByTestId('media-thumb')).toHaveLength(1))
    expect(sheet.queryByRole('alert')).toBeNull()
    expect(uploads.map((u) => u.url)).toEqual(['/api/social/posts/d1/media?kind=image'])
    // the StrictMode double effect threw nothing away: no DELETE
    expect(requests.some((r) => r.method === 'DELETE')).toBe(false)
  })

  it('closing with something written asks once; "Släng" closes and throws the draft away', async () => {
    const { onClose, view } = renderComposer()
    const sheet = within(screen.getByRole('dialog'))
    await act(async () => { fireEvent.change(sheet.getByTestId('media-input-library'), { target: { files: [photo()] } }) })
    await waitFor(() => expect(sheet.getAllByTestId('media-thumb')).toHaveLength(1))
    fireEvent.click(sheet.getByRole('button', { name: 'Stäng' }))
    expect(onClose).not.toHaveBeenCalled()
    expect(sheet.getByTestId('composer-discard').textContent).toContain('Släng inlägget?')
    fireEvent.click(sheet.getByRole('button', { name: 'Fortsätt skriva' }))
    expect(sheet.queryByTestId('composer-discard')).toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(sheet.getByRole('button', { name: 'Släng' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    view.unmount()
    await waitFor(() => expect(requests.at(-1)).toEqual({ method: 'DELETE', url: '/api/social/posts/d1', body: undefined }))
  })

  it('while the question is up, another × / scrim / Escape keeps it — only "Släng" discards', async () => {
    const { onClose } = renderComposer()
    const sheet = within(screen.getByRole('dialog'))
    fireEvent.change(sheet.getByLabelText('Vad vill du berätta?'), { target: { value: 'Hej' } })
    fireEvent.click(sheet.getByRole('button', { name: 'Stäng' }))
    expect(sheet.getByTestId('composer-discard')).toBeTruthy()
    // the safe answer holds the focus
    expect(document.activeElement).toBe(sheet.getByRole('button', { name: 'Fortsätt skriva' }))
    for (const close of screen.getAllByRole('button', { name: 'Stäng' })) fireEvent.click(close)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
    expect(sheet.getByTestId('composer-discard')).toBeTruthy()
    // Släng is the destructive pill, not the quiet one
    expect(sheet.getByRole('button', { name: 'Släng' }).className).toContain('bg-danger')
    fireEvent.click(sheet.getByRole('button', { name: 'Släng' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('discarding while the draft is still being created leaves no draft behind', async () => {
    let createDraft: (v: unknown) => void = () => undefined
    draftAnswer = () => new Promise((r) => { createDraft = r })
    const { view } = renderComposer()
    const sheet = within(screen.getByRole('dialog'))
    await act(async () => { fireEvent.change(sheet.getByTestId('media-input-library'), { target: { files: [photo()] } }) })
    await waitFor(() => expect(requests.some((r) => r.method === 'POST' && r.url === '/api/social/posts')).toBe(true))
    fireEvent.click(sheet.getByRole('button', { name: 'Stäng' }))
    fireEvent.click(sheet.getByRole('button', { name: 'Släng' }))
    view.unmount()
    await act(async () => { createDraft({ id: 'd1', kind: 'free', published_at: null }) })
    await waitFor(() => expect(requests.at(-1)).toEqual({ method: 'DELETE', url: '/api/social/posts/d1', body: undefined }))
    // nothing was uploaded onto the draft once the composer was gone
    expect(uploads).toEqual([])
  })

  it('discarding during an upload deletes the draft only after the upload has settled', async () => {
    let finishUpload: () => void = () => undefined
    uploadGate = new Promise((r) => { finishUpload = r })
    const { view } = renderComposer()
    const sheet = within(screen.getByRole('dialog'))
    await act(async () => { fireEvent.change(sheet.getByTestId('media-input-library'), { target: { files: [photo()] } }) })
    await waitFor(() => expect(uploads).toHaveLength(1))
    fireEvent.click(sheet.getByRole('button', { name: 'Stäng' }))
    fireEvent.click(sheet.getByRole('button', { name: 'Släng' }))
    view.unmount()
    await act(async () => { await Promise.resolve() })
    expect(requests.some((r) => r.method === 'DELETE')).toBe(false)
    await act(async () => { finishUpload() })
    await waitFor(() => expect(requests.at(-1)).toEqual({ method: 'DELETE', url: '/api/social/posts/d1', body: undefined }))
    expect(requests.map((r) => r.method).slice(-2)).toEqual(['UPLOADED', 'DELETE'])
  })

  it('an empty composer closes at once and writes nothing', () => {
    const { onClose, view } = renderComposer()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    view.unmount()
    expect(requests).toEqual([])
  })

  it('leaving the page with something written or added asks first (beforeunload); an empty composer does not', async () => {
    renderComposer()
    const sheet = within(screen.getByRole('dialog'))
    const leave = () => {
      const e = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(e)
      return e.defaultPrevented
    }
    expect(leave()).toBe(false)
    fireEvent.change(sheet.getByLabelText('Vad vill du berätta?'), { target: { value: 'Hej' } })
    expect(leave()).toBe(true)
    fireEvent.change(sheet.getByLabelText('Vad vill du berätta?'), { target: { value: '' } })
    expect(leave()).toBe(false)
    await act(async () => { fireEvent.change(sheet.getByTestId('media-input-library'), { target: { files: [photo()] } }) })
    await waitFor(() => expect(sheet.getAllByTestId('media-thumb')).toHaveLength(1))
    expect(leave()).toBe(true)
  })

  it('when the page itself goes away (reload, tab closed, back out of the app) the draft is deleted with a keepalive request', async () => {
    const { onClose } = renderComposer()
    const sheet = within(screen.getByRole('dialog'))
    // no draft yet: nothing to send
    window.dispatchEvent(new Event('pagehide'))
    expect(unloadSends).toEqual([])
    await act(async () => { fireEvent.change(sheet.getByTestId('media-input-library'), { target: { files: [photo()] } }) })
    await waitFor(() => expect(sheet.getAllByTestId('media-thumb')).toHaveLength(1))
    window.dispatchEvent(new Event('pagehide'))
    expect(unloadSends).toEqual([{ path: '/api/social/posts/d1', method: 'DELETE' }])
    // once only — and back from the back/forward cache, the composer of a deleted draft closes
    window.dispatchEvent(new Event('pagehide'))
    expect(unloadSends).toHaveLength(1)
    const show = new Event('pageshow') as Event & { persisted: boolean }
    Object.defineProperty(show, 'persisted', { value: true })
    window.dispatchEvent(show)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('a shared post is not deleted when the page goes away afterwards', async () => {
    const { view } = renderComposer()
    const sheet = within(screen.getByRole('dialog'))
    await act(async () => { fireEvent.change(sheet.getByTestId('media-input-library'), { target: { files: [photo()] } }) })
    await waitFor(() => expect(sheet.getAllByTestId('media-thumb')).toHaveLength(1))
    await act(async () => { fireEvent.click(sheet.getByTestId('composer-share')) })
    await waitFor(() => expect(requests.some((r) => r.url.endsWith('/publish'))).toBe(true))
    window.dispatchEvent(new Event('pagehide'))
    view.unmount()
    expect(unloadSends).toEqual([])
    expect(requests.filter((r) => r.method === 'DELETE')).toEqual([])
  })

  it('has an English translation', async () => {
    await i18n.changeLanguage('en')
    renderComposer()
    const sheet = within(screen.getByRole('dialog', { name: 'New post' }))
    expect(sheet.getByLabelText('What do you want to share?')).toBeTruthy()
    expect(sheet.getByTestId('composer-share').textContent).toBe('Share')
    await i18n.changeLanguage('sv')
  })
})
