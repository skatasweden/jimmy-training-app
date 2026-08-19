import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import i18n from '../../../locales'

const active = { orgId: 'o1', org: { id: 'o1', name: 'Skidklubben', slug: 'skidklubben', join_mode: 'open' as const }, role: 'owner' as 'owner' | 'coach' | 'athlete' }
const mintMutate = vi.fn()
const revokeMutate = vi.fn()
const keysState: { data: unknown[]; isLoading: boolean; isError: boolean } = { data: [], isLoading: false, isError: false }
const promptState = { data: 'You are an integration assistant. Base URL: http://x/api/v1', isLoading: false, isError: false }

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => active }))
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ user: { id: 'u-owner' } }) }))
vi.mock('@/lib/clipboard', () => ({ copyToClipboard: vi.fn().mockResolvedValue(true) }))
vi.mock('@/hooks/useApiKeys', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useApiKeys')>('@/hooks/useApiKeys')
  return {
    ...actual,
    useApiKeys: () => keysState,
    useMintApiKey: () => ({ mutateAsync: mintMutate, isPending: false }),
    useRevokeApiKey: () => ({ mutateAsync: revokeMutate, isPending: false }),
    useApiPrompt: () => promptState,
  }
})

import { ApiKeysPage } from './ApiKeysPage'

const record = {
  id: 'k1', org_id: 'o1', user_id: 'u-owner', label: 'Claude', token_prefix: 'fs_live_abc123', scopes: ['read', 'write'],
  expires_at: null, last_used_at: null, revoked_at: null, created_at: '2026-08-19T10:00:00Z', created_by_name: 'Jimmy',
}

describe('ApiKeysPage — one key + one prompt (slice 8)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    active.role = 'owner'
    keysState.data = []
    mintMutate.mockReset()
    revokeMutate.mockReset()
    mintMutate.mockResolvedValue({ key: 'fs_live_SECRETSECRETSECRET', record })
    revokeMutate.mockResolvedValue({ id: 'k1', revoked_at: '2026-08-19T11:00:00Z' })
  })

  it('renders the Swedish page: title, mint form with presets, empty list, the prompt with a copy button', () => {
    render(<ApiKeysPage />)
    expect(screen.getByRole('heading', { name: 'API-nycklar' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Full åtkomst' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('Inga nycklar ännu. Skapa en ovan.')).toBeTruthy()
    expect(screen.getByTestId('prompt-text').textContent).toContain('Base URL')
    expect(screen.getByRole('button', { name: 'Kopiera prompten' })).toBeTruthy()
  })

  it('mint: label required; full access → POST { scopes: [read, write] }; the raw key is shown once with Kopiera', async () => {
    render(<ApiKeysPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Skapa nyckel' }))
    expect(screen.getByRole('alert').textContent).toBe('Ge nyckeln ett namn.')
    expect(mintMutate).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Namn'), { target: { value: '  Claude ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Skapa nyckel' }))
    await waitFor(() => expect(mintMutate).toHaveBeenCalledWith({ label: 'Claude', scopes: ['read', 'write'], expires_at: null }))
    await waitFor(() => expect(screen.getByTestId('minted-key').textContent).toBe('fs_live_SECRETSECRETSECRET'))
    expect(screen.getByRole('button', { name: 'Kopiera nyckeln' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Klar' }))
    expect(screen.queryByTestId('minted-key')).toBeNull()
  })

  it('custom scopes: per-resource checkboxes → granular scope list; an expiry sends expires_at', async () => {
    render(<ApiKeysPage />)
    fireEvent.change(screen.getByLabelText('Namn'), { target: { value: 'Sheets' } })
    fireEvent.click(screen.getByRole('button', { name: 'Anpassad' }))
    fireEvent.click(screen.getByRole('button', { name: 'Skapa nyckel' }))
    expect(screen.getByRole('alert').textContent).toBe('Välj minst en behörighet.')
    fireEvent.click(screen.getByLabelText('Övningar Läsa'))
    fireEvent.click(screen.getByLabelText('Pass Skriva'))
    fireEvent.click(screen.getByRole('button', { name: '30 dagar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Skapa nyckel' }))
    await waitFor(() => expect(mintMutate).toHaveBeenCalled())
    const input = mintMutate.mock.calls[0][0] as { scopes: string[]; expires_at: string | null }
    expect(input.scopes).toEqual(['exercises:read', 'workouts:write'])
    expect(input.expires_at).not.toBeNull()
  })

  it('an athlete sees no "Full åtkomst" preset and no write column (the server refuses anyway)', () => {
    active.role = 'athlete'
    render(<ApiKeysPage />)
    expect(screen.queryByRole('button', { name: 'Full åtkomst' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Anpassad' }))
    expect(screen.queryByLabelText('Övningar Skriva')).toBeNull()
    expect(screen.getByLabelText('Övningar Läsa')).toBeTruthy()
  })

  it('list: prefix (never a hash), scope badges, creator; revoke is an inline confirm → DELETE', async () => {
    keysState.data = [record, { ...record, id: 'k2', label: 'Gammal', revoked_at: '2026-08-01T00:00:00Z', scopes: ['sessions:read'] }]
    render(<ApiKeysPage />)
    expect(screen.getAllByText('fs_live_abc123…')).toHaveLength(2)
    expect(screen.getByText('Läsa allt')).toBeTruthy()
    expect(screen.getByText('Loggade pass · Läsa')).toBeTruthy()
    expect(screen.getByText('Återkallad')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Återkalla' })).toHaveLength(1) // the revoked row has no button
    fireEvent.click(screen.getByRole('button', { name: 'Återkalla' }))
    expect(screen.getByText('Återkalla nyckeln ”Claude”? Den slutar fungera direkt.')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Återkalla' })[0])
    await waitFor(() => expect(revokeMutate).toHaveBeenCalledWith('k1'))
  })
})
