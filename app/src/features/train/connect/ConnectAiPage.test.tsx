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

import { ConnectAiPage, COPIED_MS, SHOW_NEW_LINK_MS } from './ConnectAiPage'

const url = (key: string) => `${window.location.origin}/api/v1/mcp/${key}`
const renderPage = () => render(<MemoryRouter><ConnectAiPage /></MemoryRouter>)

describe('ConnectAiPage — "Koppla din AI", one link per AI', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    state.data = undefined
    create.mockReset(); remove.mockReset(); copy.mockClear()
    create.mockImplementation(async (label: string) => { const l = link(NEW, 'k2', label || 'Koppla din AI'); state.data = [l, ...(state.data ?? [])]; return l })
    remove.mockImplementation(async (id: string) => { state.data = (state.data ?? []).filter((l) => l.record.id !== id); return { id, revoked_at: 'now' } })
  })
  afterEach(() => { vi.useRealTimers() })

  it('no link: the heading, an optional name and ONE big button — never the words API, MCP, token or nyckel', () => {
    state.data = []
    renderPage()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Koppla din AI')
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Skapa länk'])
    expect(screen.getByLabelText('Vad heter din AI? (frivilligt)')).toBeTruthy()
    expect(screen.queryByTestId('connect-howto')).toBeNull()
    expect(document.body.textContent).not.toMatch(/\bAPI\b|MCP|token|nyckel/i)
  })

  it('every link is its own card: its name, hidden behind dots, Kopiera länk and Radera — and the warning line', () => {
    state.data = [link(RAW, 'k1', 'Claude'), link(NEW, 'k2', 'ChatGPT')]
    renderPage()
    const cards = screen.getAllByTestId('connect-card')
    expect(cards.map((c) => within(c).getByText(/Claude|ChatGPT/).textContent)).toEqual(['Claude', 'ChatGPT'])
    for (const c of cards) expect(within(c).getByTestId('connect-link').textContent).toBe('••••••••••••')
    expect(document.body.textContent).not.toContain(RAW)
    expect(screen.getByText('Dela inte länken. Den ger full tillgång till ditt konto.')).toBeTruthy()
  })

  it('Kopiera länk copies the whole address of that card and says Kopierad for a moment', async () => {
    vi.useFakeTimers()
    state.data = [link(RAW, 'k1', 'Claude'), link(NEW, 'k2', 'ChatGPT')]
    renderPage()
    const second = screen.getAllByTestId('connect-card')[1]!
    await act(async () => { fireEvent.click(within(second).getByRole('button', { name: 'Kopiera länk' })) })
    expect(copy).toHaveBeenCalledWith(url(NEW))
    expect(within(second).getByTestId('connect-copy').textContent).toBe('Kopierad')
    await act(async () => { vi.advanceTimersByTime(COPIED_MS) })
    expect(within(second).getByTestId('connect-copy').textContent).toBe('Kopiera länk')
  })

  it('Skapa länk with a name makes a new link beside the others, readable for a moment', async () => {
    vi.useFakeTimers()
    state.data = [link(RAW, 'k1', 'Claude')]
    const { rerender } = renderPage()
    fireEvent.change(screen.getByLabelText('Vad heter din AI? (frivilligt)'), { target: { value: 'ChatGPT' } })
    await act(async () => { fireEvent.click(screen.getByTestId('connect-create')) })
    expect(create).toHaveBeenCalledWith('ChatGPT')
    rerender(<MemoryRouter><ConnectAiPage /></MemoryRouter>)
    const cards = screen.getAllByTestId('connect-card')
    expect(cards).toHaveLength(2)
    expect(within(cards[0]!).getByTestId('connect-link').textContent).toBe(url(NEW))
    await act(async () => { vi.advanceTimersByTime(SHOW_NEW_LINK_MS) })
    expect(within(screen.getAllByTestId('connect-card')[0]!).getByTestId('connect-link').textContent).toBe('••••••••••••')
  })

  it('Radera asks once and deletes only that link', async () => {
    state.data = [link(RAW, 'k1', 'Claude'), link(NEW, 'k2', 'ChatGPT')]
    renderPage()
    const first = screen.getAllByTestId('connect-card')[0]!
    fireEvent.click(within(first).getByRole('button', { name: 'Radera' }))
    expect(within(first).getByText('Radera länken? Den slutar fungera direkt.')).toBeTruthy()
    await act(async () => { fireEvent.click(within(first).getByTestId('connect-yes')) })
    expect(remove).toHaveBeenCalledWith('k1')
  })
})
