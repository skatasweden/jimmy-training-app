import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import i18n from '../../../locales'

const active = { orgId: 'o1', org: { id: 'o1', name: 'Fia', slug: 'u-x', is_personal: true }, role: 'owner' as const }
const mintMutate = vi.fn()
const revokeMutate = vi.fn()
const keysState: { data: unknown[]; isLoading: boolean; isError: boolean } = { data: [], isLoading: false, isError: false }
const promptState = { data: 'You are an integration assistant. Base URL: http://x/api/v1', isLoading: false, isError: false }

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => active }))
const copy = vi.fn().mockResolvedValue(true)
vi.mock('@/lib/clipboard', () => ({ copyToClipboard: (text: string) => copy(text) }))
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

import { ApiKeysPage, connectorUrl, promptWithKey } from './ApiKeysPage'

const record = {
  id: 'k1', org_id: 'o1', user_id: 'u-owner', label: 'Claude', token_prefix: 'fs_live_abc123', scopes: ['read', 'write'],
  expires_at: null, last_used_at: null, revoked_at: null, created_at: '2026-08-19T10:00:00Z', created_by_name: 'Jimmy',
}

describe('ApiKeysPage — one key + one prompt', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    keysState.data = []
    mintMutate.mockReset()
    revokeMutate.mockReset()
    copy.mockClear()
    mintMutate.mockResolvedValue({ key: 'fs_live_SECRETSECRETSECRET', record })
    revokeMutate.mockResolvedValue({ id: 'k1', revoked_at: '2026-08-19T11:00:00Z' })
  })

  it('renders the Swedish page: title, a name-only form (no scope or expiry choices), empty list, the prompt with a copy button', () => {
    render(<ApiKeysPage />)
    expect(screen.getByRole('heading', { name: 'API' })).toBeTruthy()
    expect((screen.getByLabelText('Namn') as HTMLInputElement).value).toBe('Claude')
    expect(screen.queryByRole('button', { name: 'Full åtkomst' })).toBeNull()
    expect(screen.queryByText('Går ut')).toBeNull()
    expect(screen.getByText('Inga nycklar ännu. Skapa en ovan.')).toBeTruthy()
    expect(screen.getByTestId('prompt-text').textContent).toContain('Base URL')
    expect(screen.getByRole('button', { name: 'Kopiera instruktionen' })).toBeTruthy()
  })

  it('mint: a name is required; the key always has full access; shown once, with one button that copies instructions + key', async () => {
    render(<ApiKeysPage />)
    fireEvent.change(screen.getByLabelText('Namn'), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Skapa nyckel' }))
    expect(screen.getByRole('alert').textContent).toBe('Ge nyckeln ett namn.')
    expect(mintMutate).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Namn'), { target: { value: '  Claude ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Skapa nyckel' }))
    await waitFor(() => expect(mintMutate).toHaveBeenCalledWith({ label: 'Claude', scopes: ['read', 'write'] }))
    await waitFor(() => expect(screen.getByTestId('minted-key').textContent).toBe('fs_live_SECRETSECRETSECRET'))
    fireEvent.click(screen.getByRole('button', { name: 'Kopiera instruktion + nyckel' }))
    expect(copy).toHaveBeenCalledWith(promptWithKey(promptState.data, 'fs_live_SECRETSECRETSECRET'))
    expect(copy.mock.calls[0]![0]).toContain('Base URL')
    expect(copy.mock.calls[0]![0]).toContain('fs_live_SECRETSECRETSECRET')
    fireEvent.click(screen.getByRole('button', { name: 'Kopiera nyckeln' }))
    expect(copy).toHaveBeenLastCalledWith('fs_live_SECRETSECRETSECRET')
    fireEvent.click(screen.getByRole('button', { name: 'Klar' }))
    expect(screen.queryByTestId('minted-key')).toBeNull()
  })

  it('the connector (MCP): three steps and where the key goes; right after a key is made the whole address is there to copy', async () => {
    render(<ApiKeysPage />)
    expect(screen.getByRole('heading', { name: 'Koppla Claude till appen' })).toBeTruthy()
    const origin = window.location.origin
    // no key in hand: the address shows the place of the key, and there is nothing to copy
    expect(screen.getByTestId('connector-url').textContent).toBe(`${origin}/api/v1/mcp/<din-nyckel>`)
    expect(screen.queryByRole('button', { name: 'Kopiera adressen' })).toBeNull()
    expect(screen.getByText(/Skapa en nyckel här ovanför/)).toBeTruthy()
    const steps = screen.getByTestId('connector-steps').querySelectorAll('li')
    expect(steps).toHaveLength(3)
    expect(steps[0]!.textContent).toContain('Add custom connector')
    expect(steps[1]!.textContent).toContain('No sign-in')
    expect(screen.getByText(/Adressen innehåller nyckeln/)).toBeTruthy()
    // the header form names the endpoint without a key in it
    expect(screen.getByTestId('connector-claude-code').textContent).toBe(`claude mcp add --transport http finsksisu ${origin}/api/v1/mcp --header "Authorization: Bearer <din-nyckel>"`)

    fireEvent.click(screen.getByRole('button', { name: 'Skapa nyckel' }))
    await waitFor(() => expect(screen.getByTestId('connector-url').textContent).toBe(`${origin}/api/v1/mcp/fs_live_SECRETSECRETSECRET`))
    expect(connectorUrl('fs_live_SECRETSECRETSECRET')).toBe(`${origin}/api/v1/mcp/fs_live_SECRETSECRETSECRET`)
    fireEvent.click(screen.getByRole('button', { name: 'Kopiera adressen' }))
    expect(copy).toHaveBeenLastCalledWith(`${origin}/api/v1/mcp/fs_live_SECRETSECRETSECRET`)
    expect(screen.getByTestId('connector-claude-code').textContent).toContain('Bearer fs_live_SECRETSECRETSECRET')
    // the key is shown once: when the panel is closed the address is the placeholder again
    fireEvent.click(screen.getByRole('button', { name: 'Klar' }))
    expect(screen.getByTestId('connector-url').textContent).toBe(`${origin}/api/v1/mcp/<din-nyckel>`)
  })

  it('list: prefix (never a hash); revoke is an inline confirm → DELETE; a revoked key has no button', async () => {
    keysState.data = [record, { ...record, id: 'k2', label: 'Gammal', revoked_at: '2026-08-01T00:00:00Z' }]
    render(<ApiKeysPage />)
    expect(screen.getAllByText('fs_live_abc123…')).toHaveLength(2)
    expect(screen.getByText('Återkallad')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Återkalla' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Återkalla' }))
    expect(screen.getByText('Återkalla nyckeln ”Claude”? Den slutar fungera direkt.')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Återkalla' })[0]!)
    await waitFor(() => expect(revokeMutate).toHaveBeenCalledWith('k1'))
  })
})
