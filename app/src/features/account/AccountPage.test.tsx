import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../locales'
import { ApiError } from '@/lib/api-client'

vi.mock('@/lib/auth', () => {
  const value = { user: { id: 'me1', email: 'fia@x.se' }, loading: false, signOut: vi.fn() }
  return { useAuth: () => value, useOptionalAuth: () => value }
})
vi.mock('@/hooks/useOrganizations', () => ({ useMySpace: () => ({ id: 's1' }) }))
vi.mock('@/lib/password-change', () => ({ changePassword: vi.fn(), requestReauthCode: vi.fn() }))
const profile: { data: Record<string, unknown> } = { data: {} }
const update = { mutateAsync: vi.fn(async () => ({})), isPending: false }
const upload = { mutateAsync: vi.fn(async (_f: File): Promise<unknown> => ({})), isPending: false }
vi.mock('@/hooks/useProfile', () => ({
  useProfile: () => profile,
  useUpdateProfile: () => update,
  useUploadAvatar: () => upload,
  useRemoveAvatar: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUserEvents: () => ({ data: [], isLoading: false }),
  downloadGdprExport: vi.fn(),
}))

import { AccountPage } from './AccountPage'

const renderPage = () => render(<MemoryRouter><AccountPage /></MemoryRouter>)

describe('AccountPage — the profile card (spec 2026-11-26 social §5.2)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    profile.data = { id: 'me1', display_name: 'Fia', email: 'fia@x.se', locale: 'sv', bio: null, avatar_url: null }
    update.mutateAsync.mockClear()
    upload.mutateAsync.mockReset()
  })

  it('"Sparat." shows beside the Spara button, not under the name field, and goes away on the next edit', async () => {
    renderPage()
    const save = screen.getByRole('button', { name: 'Spara' })
    await act(async () => { fireEvent.click(save) })
    expect(update.mutateAsync).toHaveBeenCalledWith({ display_name: 'Fia', bio: '' })
    const msg = screen.getByTestId('profile-save-message')
    expect(msg.textContent).toBe('Sparat.')
    expect(msg.parentElement).toBe(save.parentElement)
    fireEvent.change(screen.getByLabelText('Om dig'), { target: { value: 'Längdskidor' } })
    expect(screen.queryByTestId('profile-save-message')).toBeNull()
  })

  it('a file the server cannot read as a picture (415) says what to choose instead', async () => {
    upload.mutateAsync.mockRejectedValue(new ApiError(415, 'unsupported_media_type'))
    renderPage()
    const field = within(screen.getByTestId('avatar-field'))
    const input = screen.getByTestId('avatar-field').querySelector('input[type="file"]') as HTMLInputElement
    await act(async () => { fireEvent.change(input, { target: { files: [new File(['nope'], 'fake.jpg', { type: 'image/jpeg' })] } }) })
    expect(field.getByRole('alert').textContent).toBe('Bilden gick inte att läsa. Välj en JPG, PNG eller WebP.')
  })

  it('the picture sits beside its buttons with or without a picture', () => {
    const { unmount } = renderPage()
    const row = () => screen.getByTestId('avatar-field').children[1] as HTMLElement
    expect(row().className).toContain('flex items-center')
    expect(row().className).not.toContain('flex-wrap')
    unmount()
    profile.data = { ...profile.data, avatar_url: 'https://x/a.jpg' }
    renderPage()
    expect(within(row()).getByRole('button', { name: 'Ta bort bilden' })).toBeTruthy()
    expect(row().className).not.toContain('flex-wrap')
  })
})
