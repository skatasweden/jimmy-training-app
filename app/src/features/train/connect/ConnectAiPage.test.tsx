import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { ConnectLink } from '@/hooks/useApiKeys'

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Fia', slug: 'u-x', is_personal: true }, role: 'owner' }) }))

const RAW = 'fs_live_SECRETSECRETSECRET'
const NEW = 'fs_live_NEWNEWNEWNEWNEW'
const link = (key: string): ConnectLink => ({ key, record: { id: 'k1', org_id: 'o1', user_id: 'u1', label: 'Koppla din AI', kind: 'connect_link', token_prefix: key.slice(0, 14), scopes: ['read', 'write'], expires_at: null, last_used_at: null, revoked_at: null, created_at: '' } })
const state: { data: ConnectLink | null | undefined } = { data: undefined }
const create = vi.fn()
const remove = vi.fn()
vi.mock('@/hooks/useApiKeys', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useApiKeys')>('@/hooks/useApiKeys')
  return {
    ...actual,
    useConnectLink: () => ({ data: state.data, isLoading: false, isError: false, isSuccess: state.data !== undefined, error: null }),
    useCreateConnectLink: () => ({ mutateAsync: create, isPending: false }),
    useDeleteConnectLink: () => ({ mutateAsync: remove, isPending: false }),
  }
})
const copy = vi.fn(async (_text: string) => true)
vi.mock('@/lib/clipboard', () => ({ copyToClipboard: (text: string) => copy(text) }))

import { ConnectAiPage, COPIED_MS, SHOW_NEW_LINK_MS } from './ConnectAiPage'

const url = (key: string) => `${window.location.origin}/api/v1/mcp/${key}`
const renderPage = () => render(<MemoryRouter><ConnectAiPage /></MemoryRouter>)
const button = (name: string) => screen.getByRole('button', { name })

describe('ConnectAiPage — "Koppla din AI"', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    state.data = undefined
    create.mockReset(); remove.mockReset(); copy.mockClear()
    create.mockImplementation(async () => { state.data = link(NEW); return state.data })
    remove.mockImplementation(async () => { state.data = null; return { id: 'k1', revoked_at: 'now' } })
  })
  afterEach(() => { vi.useRealTimers() })

  it('no link: the heading and ONE big button, nothing else — and never the words API, MCP, token or nyckel', () => {
    state.data = null
    renderPage()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Koppla din AI')
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Skapa länk'])
    expect(screen.queryByTestId('connect-howto')).toBeNull() // no video yet → no empty box
    expect(document.body.textContent).not.toMatch(/\bAPI\b|MCP|token|nyckel/i)
  })

  it('a link: hidden behind dots, Kopiera länk, Skapa ny · Radera and the one warning line', () => {
    state.data = link(RAW)
    renderPage()
    expect(screen.getByTestId('connect-link').textContent).toBe('••••••••••••')
    expect(document.body.textContent).not.toContain(RAW)
    expect(button('Kopiera länk')).toBeTruthy()
    expect(button('Skapa ny')).toBeTruthy()
    expect(button('Radera')).toBeTruthy()
    expect(screen.getByText('Dela inte länken. Den ger full tillgång till ditt konto.')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/\bAPI\b|MCP|token|nyckel/i)
  })

  it('copy copies the whole ready-made address and says "Kopierad" for two seconds', async () => {
    vi.useFakeTimers()
    state.data = link(RAW)
    renderPage()
    await act(async () => { fireEvent.click(button('Kopiera länk')) })
    expect(copy).toHaveBeenCalledWith(url(RAW))
    expect(screen.getByTestId('connect-copy').textContent).toBe('Kopierad')
    act(() => { vi.advanceTimersByTime(COPIED_MS) })
    expect(screen.getByTestId('connect-copy').textContent).toBe('Kopiera länk')
  })

  it('create: one tap makes the link, shows it briefly, then hides it', async () => {
    vi.useFakeTimers()
    state.data = null
    const view = renderPage()
    await act(async () => { fireEvent.click(button('Skapa länk')) })
    expect(create).toHaveBeenCalledTimes(1)
    view.rerender(<MemoryRouter><ConnectAiPage /></MemoryRouter>)
    expect(screen.getByTestId('connect-link').textContent).toBe(url(NEW))
    act(() => { vi.advanceTimersByTime(SHOW_NEW_LINK_MS) })
    expect(screen.getByTestId('connect-link').textContent).toBe('••••••••••••')
  })

  it('Skapa ny asks first; Avbryt keeps the link, yes replaces it', async () => {
    state.data = link(RAW)
    renderPage()
    fireEvent.click(button('Skapa ny'))
    expect(screen.getByText('Den gamla länken slutar fungera. Skapa ny?')).toBeTruthy()
    expect(create).not.toHaveBeenCalled()
    fireEvent.click(button('Avbryt'))
    expect(screen.queryByTestId('connect-confirm')).toBeNull()
    fireEvent.click(button('Skapa ny'))
    await act(async () => { fireEvent.click(button('Ja, skapa ny')) })
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('Radera asks once, then the link is gone', async () => {
    state.data = link(RAW)
    const view = renderPage()
    fireEvent.click(button('Radera'))
    expect(screen.getByText('Radera länken? Den slutar fungera direkt.')).toBeTruthy()
    expect(remove).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(button('Ja, radera')) })
    expect(remove).toHaveBeenCalledTimes(1)
    view.rerender(<MemoryRouter><ConnectAiPage /></MemoryRouter>)
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Skapa länk'])
  })

  it('a failed copy says so', async () => {
    copy.mockImplementationOnce(async () => false)
    state.data = link(RAW)
    renderPage()
    await act(async () => { fireEvent.click(button('Kopiera länk')) })
    expect(screen.getByRole('alert').textContent).toBe('Kunde inte kopiera. Försök igen.')
  })

  it('in Finnish and English too', async () => {
    state.data = link(RAW)
    await i18n.changeLanguage('fi')
    const view = renderPage()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Yhdistä tekoälysi')
    expect(button('Kopioi linkki')).toBeTruthy()
    view.unmount()
    await i18n.changeLanguage('en')
    renderPage()
    expect(button('Copy link')).toBeTruthy()
  })
})
