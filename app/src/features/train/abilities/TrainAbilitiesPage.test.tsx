import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { Abilities } from '@/hooks/useAbilities'

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Fia', slug: 'u-x', is_personal: true }, role: 'owner' }) }))
const state: { data: Abilities | undefined; isLoading: boolean; isError: boolean; error: unknown } = { data: undefined, isLoading: false, isError: false, error: null }
vi.mock('@/hooks/useAbilities', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useAbilities')>('@/hooks/useAbilities')
  return { ...actual, useAbilities: () => state }
})

import { TrainAbilitiesPage } from './TrainAbilitiesPage'

const value = (v: number) => ({ value: v, source: 'entered' as const, measured_on: null, note: null, updated_at: '2026-11-20T08:00:00Z' })
const zones = (withNumbers: boolean): Abilities['zones'] => [1, 2, 3, 4, 5].map((z) => ({
  zone: z, level: (['very_easy', 'easy', 'moderate', 'hard', 'max'] as const)[z - 1]!,
  bpm: withNumbers ? { min: 100 + z * 10, max: 110 + z * 10 } : null, watts: null, pace_s_per_km: null, rpe: { min: z * 2 - 1, max: z * 2 },
}))

function renderPage() {
  return render(<MemoryRouter><TrainAbilitiesPage /></MemoryRouter>)
}

describe('TrainAbilitiesPage (the phone shows abilities and never asks for them)', () => {
  beforeEach(async () => { await i18n.changeLanguage('sv'); state.data = undefined; state.isLoading = false; state.isError = false })

  it('shows the metrics, the zones and the max per exercise with where it comes from — read-only', () => {
    state.data = {
      metrics: { max_hr_bpm: value(190), ftp_w: null, threshold_pace_s_per_km: value(250), vo2max: null, body_weight_kg: value(78.5) },
      exercises: [
        { exercise: { id: 'e1', name: 'Knäböj' }, entered: { one_rm_kg: 120, source: 'entered', basis: null, measured_on: null, note: null, updated_at: '' }, estimated: null, effective_one_rm_kg: 120, suggestion: null },
        { exercise: { id: 'e2', name: 'Marklyft' }, entered: null, estimated: { one_rm_kg: 116.5, formula: 'epley', from: { weight_kg: 100, reps: 5, session_id: 's1', date: '2026-11-12T10:00:00Z' }, alternatives: { brzycki: 112.5, lombardi: 117.5, oconner: 112.5 } }, effective_one_rm_kg: 116.5, suggestion: null },
      ],
      zones: zones(true),
    }
    renderPage()
    expect(screen.getByRole('heading', { level: 1, name: 'Förmåga' })).toBeTruthy()
    expect(screen.getByText(/Du ändrar dina värden på datorn/)).toBeTruthy()
    const metrics = within(screen.getByTestId('phone-metrics'))
    expect(metrics.getByText('Maxpuls (slag/min)').nextElementSibling?.textContent).toBe('190')
    expect(metrics.getByText('Tröskeltempo').nextElementSibling?.textContent).toBe('4:10 /km')
    expect(metrics.getByText('FTP (watt)').nextElementSibling?.textContent).toBe('—')
    const strength = within(screen.getByTestId('phone-strength'))
    expect(strength.getByText('Knäböj')).toBeTruthy()
    expect(strength.getByText('120 kg')).toBeTruthy()
    expect(strength.getByText('Angivet')).toBeTruthy()
    expect(strength.getByText(/Ur loggen · 100 kg × 5/)).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Dina zoner' })).toBeTruthy()
    // nothing to type in, nothing to press: editing lives on the desktop
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('empty: the zones and the maxes say where the numbers are filled in', () => {
    state.data = { metrics: { max_hr_bpm: null, ftp_w: null, threshold_pace_s_per_km: null, vo2max: null, body_weight_kg: null }, exercises: [], zones: zones(false) }
    renderPage()
    expect(screen.getByText(/Fyll i maxpuls, FTP eller tröskeltempo på datorn/)).toBeTruthy()
    expect(screen.getByText(/Inga max ännu. Ange dem på datorn/)).toBeTruthy()
  })
})
