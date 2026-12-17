import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import i18n from '../../../locales'
import type { ZoneRow } from '@/hooks/useAbilities'

const save = vi.fn()
const reset = vi.fn()
vi.mock('@/hooks/useAbilities', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useAbilities')>('@/hooks/useAbilities')
  return { ...actual, useSetOwnZone: () => ({ mutateAsync: save, isPending: false }), useResetOwnZone: () => ({ mutateAsync: reset, isPending: false }) }
})

import { EditableZones } from './ZoneSheet'

const LEVELS = ['very_easy', 'easy', 'moderate', 'hard', 'max'] as const
const zones = (own2 = false): ZoneRow[] => LEVELS.map((level, i) => ({
  zone: i + 1, level,
  bpm: i === 1 && own2 ? { min: 135, max: 148 } : { min: 100 + i * 20, max: 120 + i * 20 },
  watts: null, pace_s_per_km: { min: 300 - i * 20, max: 320 - i * 20 }, rpe: { min: i * 2 + 1, max: i * 2 + 2 },
  own: { bpm: i === 1 && own2, watts: false, pace_s_per_km: false },
}))
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement

describe('EditableZones — "Dina zoner" set by hand', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    save.mockReset().mockResolvedValue({}); reset.mockReset().mockResolvedValue({})
  })

  it('a zone is a button; its sheet is filled with what is in use, and Spara with nothing changed sends nothing', async () => {
    render(<EditableZones orgId="o1" zones={zones()} stacked />)
    fireEvent.click(screen.getByRole('button', { name: 'Ändra zon 2' }))
    const sheet = screen.getByTestId('zone-sheet')
    expect(field('Puls (slag/min) från').value).toBe('120')
    expect(field('Puls (slag/min) till').value).toBe('140')
    expect(field('Tempo (min/km) från').value).toBe('4:40')
    expect(field('Watt från').value).toBe('')
    expect(within(sheet).queryByTestId('zone-reset')).toBeNull()
    await act(async () => { fireEvent.submit(sheet) })
    expect(save).not.toHaveBeenCalled()
  })

  it('sends only what changed — a pace as seconds, the ends sorted — and an emptied pair as null', async () => {
    render(<EditableZones orgId="o1" zones={zones()} stacked />)
    fireEvent.click(screen.getByRole('button', { name: 'Ändra zon 2' }))
    fireEvent.change(field('Puls (slag/min) från'), { target: { value: '148' } })
    fireEvent.change(field('Puls (slag/min) till'), { target: { value: '135' } })
    fireEvent.change(field('Tempo (min/km) från'), { target: { value: '' } })
    fireEvent.change(field('Tempo (min/km) till'), { target: { value: '' } })
    fireEvent.change(field('Watt från'), { target: { value: '150' } })
    fireEvent.change(field('Watt till'), { target: { value: '190' } })
    await act(async () => { fireEvent.submit(screen.getByTestId('zone-sheet')) })
    expect(save).toHaveBeenCalledWith({ zone: 2, input: { bpm: { min: 135, max: 148 }, watts: { min: 150, max: 190 }, pace_s_per_km: null } })
  })

  it('a half-filled pair or a number out of range says so and sends nothing', async () => {
    render(<EditableZones orgId="o1" zones={zones()} stacked />)
    fireEvent.click(screen.getByRole('button', { name: 'Ändra zon 3' }))
    fireEvent.change(field('Watt från'), { target: { value: '150' } })
    await act(async () => { fireEvent.submit(screen.getByTestId('zone-sheet')) })
    expect(screen.getByRole('alert').textContent).toBe('Fyll i båda fälten, mellan 1 och 2000.')
    expect(save).not.toHaveBeenCalled()
  })

  it('an own range is marked "egen" in the list, and its sheet can put the whole zone back', async () => {
    render(<EditableZones orgId="o1" zones={zones(true)} stacked />)
    expect(within(screen.getByTestId('zone-edit-2')).getByText('egen')).toBeTruthy()
    expect(within(screen.getByTestId('zone-edit-3')).queryByText('egen')).toBeNull()
    fireEvent.click(screen.getByTestId('zone-edit-2'))
    expect(screen.getByText('Din egen')).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByTestId('zone-reset')) })
    expect(reset).toHaveBeenCalledWith(2)
  })
})
