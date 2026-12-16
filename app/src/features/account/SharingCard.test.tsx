import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import i18n from '../../locales'

const update = vi.fn()
const sharing = { body_weight: 'private', abilities: 'followers', stats: 'followers', sessions: 'private' }
vi.mock('@/hooks/useProfile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useProfile')>()),
  useProfile: () => ({ data: { display_name: 'Fia', sharing } }),
  useUpdateProfile: () => ({ mutateAsync: update, isPending: false }),
}))

import { SharingCard } from './SharingCard'

describe('SharingCard — "Vad du delar"', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); update.mockReset().mockResolvedValue({}) })

  it('four rows, each Bara jag / Följare / Alla with the current level pressed; says the AI can read it too', () => {
    render(<SharingCard />)
    expect(screen.getByRole('heading', { name: 'Vad du delar' })).toBeTruthy()
    expect(screen.getByText(/låta sin AI läsa det/)).toBeTruthy()
    for (const [label, level] of [['Kroppsvikt', 'Bara jag'], ['Förmågor', 'Följare'], ['Statistik', 'Följare'], ['Pass', 'Bara jag']] as const) {
      const group = within(screen.getByRole('group', { name: label }))
      expect(group.getAllByRole('button').map((b) => b.textContent)).toEqual(['Bara jag', 'Följare', 'Alla'])
      expect(group.getByRole('button', { name: level }).getAttribute('aria-pressed')).toBe('true')
    }
  })

  it('a tap saves that one item at once; the level already chosen sends nothing', async () => {
    render(<SharingCard />)
    fireEvent.click(within(screen.getByRole('group', { name: 'Pass' })).getByRole('button', { name: 'Alla' }))
    await waitFor(() => expect(update).toHaveBeenCalledWith({ sharing: { sessions: 'public' } }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Förmågor' })).getByRole('button', { name: 'Följare' }))
    expect(update).toHaveBeenCalledTimes(1)
  })
})
