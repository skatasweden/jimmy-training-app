import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { ConnectLink } from '@/hooks/useApiKeys'

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Fia', slug: 'u-x', is_personal: true }, role: 'owner' }) }))

const RAW = 'fs_live_SECRETSECRETSECRET'
const NEW = 'fs_live_NEWNEWNEWNEWNEW'
const link = (key: string, id = 'k1', label = 'Koppla din AI'): ConnectLink => ({ key, record: { id, org_id: 'o1', user_id: 'u1', label, kind: 'connect_link', token_prefix: key.slice(0, 14), scopes: ['read', 'write'], expires_at: null, last_used_at: null, revoked_at: null, created_at: '2026-12-17T10:00:00Z' } })
const state: { data: ConnectLink[] | undefined } = { data: undefined }
const create = vi.fn()
const remove = vi.fn()
vi.mock('@/hooks/useApiKeys', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useApiKeys')>('@/hooks/useApiKeys')
  return {
    ...actual,
    useConnectLinks: () => ({ data: state.data, isLoading: false, isError: false, isSuccess: state.data !== undefined, error: null }),
    useCreateConnectLink: () => ({ mutateAsync: create, isPending: false }),
    useDeleteConnectLink: () => ({ mutateAsync: remove, isPending: false }),
  }
})
const copy = vi.fn(async (_text: string) => true)
vi.mock('@/lib/clipboard', () => ({ copyToClipboard: (text: string) => copy(text) }))

import { ConnectAiPage, COPIED_MS, HOW_TO_VIDEO_URL } from './ConnectAiPage'

const url = (key: string) => `${window.location.origin}/api/v1/mcp/${key}`
const renderPage = () => render(<MemoryRouter><ConnectAiPage /></MemoryRouter>)

describe('ConnectAiPage — "Koppla din AI": one button on top, earlier links behind a quiet button', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    state.data = undefined
    create.mockReset(); remove.mockReset(); copy.mockClear()
    create.mockImplementation(async () => { const l = link(NEW, 'k2'); state.data = [l, ...(state.data ?? [])]; return l })
    remove.mockImplementation(async (id: string) => { state.data = (state.data ?? []).filter((l) => l.record.id !== id); return { id, revoked_at: 'now' } })
  })
  afterEach(() => { vi.useRealTimers() })

  it('no link: Ny koppling and ONE button — no name field, no earlier list, never API, MCP, token or nyckel', () => {
    state.data = []
    renderPage()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Koppla din AI')
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Ny koppling', 'Så här gör du'])
    expect(within(screen.getByTestId('connect-new')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Skapa länk'])
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(document.body.textContent).not.toMatch(/\bAPI\b|MCP|token|nyckel/i)
  })

  it('earlier links stay hidden behind "Tidigare kopplingar (n)"; opened, each has its day, dots, Kopiera länk and Radera', () => {
    state.data = [link(RAW, 'k1'), link(NEW, 'k2')]
    renderPage()
    expect(screen.queryByTestId('connect-card')).toBeNull()
    expect(document.body.textContent).not.toContain(RAW)
    fireEvent.click(screen.getByRole('button', { name: 'Tidigare kopplingar (2)' }))
    const cards = screen.getAllByTestId('connect-card')
    expect(cards).toHaveLength(2)
    for (const c of cards) {
      expect(within(c).getByTestId('connect-link').textContent).toBe('••••••••••••')
      expect(within(c).getByText(/^Skapad /)).toBeTruthy()
      expect(within(c).getByRole('button', { name: 'Radera' })).toBeTruthy()
    }
    expect(document.body.textContent).not.toContain(RAW)
  })

  it('Skapa länk shows the new link right there with a big Kopiera länk; it is not counted among the earlier ones', async () => {
    vi.useFakeTimers()
    state.data = [link(RAW, 'k1')]
    renderPage()
    await act(async () => { fireEvent.click(screen.getByTestId('connect-create')) })
    expect(create).toHaveBeenCalledWith(undefined)
    expect(screen.getByTestId('connect-fresh').textContent).toBe(url(NEW))
    expect(screen.getByText('Dela inte länken. Den ger full tillgång till ditt konto.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Tidigare koppling (1)' })).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByTestId('connect-copy')) })
    expect(copy).toHaveBeenCalledWith(url(NEW))
    expect(screen.getByTestId('connect-copy').textContent).toBe('Kopierad')
    await act(async () => { vi.advanceTimersByTime(COPIED_MS) })
    expect(screen.getByTestId('connect-copy').textContent).toBe('Kopiera länk')
  })

  it('an earlier link: Kopiera copies its whole address; Radera asks once and deletes only that one', async () => {
    state.data = [link(RAW, 'k1'), link(NEW, 'k2')]
    renderPage()
    fireEvent.click(screen.getByTestId('connect-old-toggle'))
    const second = screen.getAllByTestId('connect-card')[1]!
    await act(async () => { fireEvent.click(within(second).getByRole('button', { name: 'Kopiera länk' })) })
    expect(copy).toHaveBeenCalledWith(url(NEW))
    const first = screen.getAllByTestId('connect-card')[0]!
    fireEvent.click(within(first).getByRole('button', { name: 'Radera' }))
    expect(within(first).getByText('Radera länken? Den slutar fungera direkt.')).toBeTruthy()
    await act(async () => { fireEvent.click(within(first).getByTestId('connect-yes')) })
    expect(remove).toHaveBeenCalledWith('k1')
  })

  it('the film: one 9:16 frame — a cover in the chosen language over the film; the tap plays it in the same frame', async () => {
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    state.data = []
    renderPage()
    const film = screen.getByTestId('connect-howto-video') as HTMLVideoElement
    expect(film.getAttribute('preload')).toBe('none')
    expect(film.controls).toBe(false)
    expect(screen.getByTestId('connect-howto-frame').className).toContain('aspect-[9/16]')
    const play = screen.getByRole('button', { name: 'Spela upp filmen: Så kopplar du Claude till Finsk Sisu' })
    expect(play.textContent).toContain('Så kopplar du Claude till Finsk Sisu')
    fireEvent.click(play)
    expect(playSpy).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('connect-howto-video')).toBe(film)
    expect(film.getAttribute('src')).toBe(HOW_TO_VIDEO_URL)
    expect(film.controls).toBe(true)
    expect(screen.queryByTestId('connect-howto-play')).toBeNull()
    playSpy.mockRestore()
    await act(async () => { await i18n.changeLanguage('en') })
    renderPage()
    expect(screen.getByRole('button', { name: 'Play the film: How to connect Claude to Finsk Sisu' })).toBeTruthy()
  })
})
