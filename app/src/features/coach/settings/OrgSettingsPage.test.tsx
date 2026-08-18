import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import i18n from '../../../locales'

const active = { orgId: 'o1', org: { id: 'o1', name: 'Skidklubben', slug: 'skidklubben', join_mode: 'invite' as 'invite' | 'open' }, role: 'owner' as 'owner' | 'coach' | 'athlete' }
const updateMutate = vi.fn()
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => active }))
vi.mock('@/hooks/useOrganizations', () => ({
  useUpdateOrganization: () => ({ mutateAsync: updateMutate, isPending: false }),
}))

import { OrgSettingsPage } from './OrgSettingsPage'

describe('OrgSettingsPage — join_mode toggle (slice 2)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    active.role = 'owner'
    active.org.join_mode = 'invite'
    updateMutate.mockReset()
    updateMutate.mockResolvedValue({ ...active.org, join_mode: 'open' })
  })

  it('shows "Vem kan gå med" with the current mode pressed', () => {
    render(<OrgSettingsPage />)
    expect(screen.getByRole('group', { name: 'Vem kan gå med' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Endast inbjudna' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Öppen för alla med konto' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('the owner switches to open → PATCH { join_mode: "open" } immediately (no separate save)', async () => {
    render(<OrgSettingsPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Öppen för alla med konto' }))
    await waitFor(() => expect(updateMutate).toHaveBeenCalledWith({ join_mode: 'open' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Öppen för alla med konto' }).getAttribute('aria-pressed')).toBe('true'))
  })

  it('a coach sees the mode read-only (buttons disabled) — the server gates it anyway (G4)', () => {
    active.role = 'coach'
    render(<OrgSettingsPage />)
    expect((screen.getByRole('button', { name: 'Öppen för alla med konto' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Öppen för alla med konto' }))
    expect(updateMutate).not.toHaveBeenCalled()
  })

  it('renaming still sends only the name', async () => {
    render(<OrgSettingsPage />)
    fireEvent.change(screen.getByLabelText('Namn'), { target: { value: 'Sisu Ski' } })
    fireEvent.click(screen.getByRole('button', { name: 'Spara' }))
    await waitFor(() => expect(updateMutate).toHaveBeenCalledWith({ name: 'Sisu Ski' }))
  })
})
