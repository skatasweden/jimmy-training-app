import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { Abilities, ExerciseAbility } from '@/hooks/useAbilities'
import { localDay } from '@/lib/day'

vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => ({ orgId: 'o1', org: { id: 'o1', name: 'Fia', slug: 'u-x', is_personal: true }, role: 'owner' }) }))
const state: { data: Abilities | undefined; isLoading: boolean; isError: boolean; error: unknown } = { data: undefined, isLoading: false, isError: false, error: null }
const setMetric = vi.fn()
const setMax = vi.fn()
const deleteMax = vi.fn()
vi.mock('@/hooks/useAbilities', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/useAbilities')>('@/hooks/useAbilities')
  return {
    ...actual,
    useAbilities: () => state,
    useSetMetric: () => ({ mutateAsync: setMetric, isPending: false }),
    useSetExerciseMax: () => ({ mutateAsync: setMax, isPending: false }),
    useDeleteExerciseMax: () => ({ mutateAsync: deleteMax, isPending: false }),
  }
})
vi.mock('@/hooks/useAbilityTests', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/hooks/useAbilityTests')>()), useAbilityCatalog: () => ({ data: [], isLoading: false, isError: false, error: null }) }))
vi.mock('@/hooks/useExercises', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useExercises')>()
  const ex = (id: string, name: string) => ({ id, org_id: null, slug: id, name, name_en: null, description: null, movement_pattern: 'push_h', primary_muscles: [], secondary_muscles: [], equipment: [], load_type: 'weight', video_url: null, media: { image: null, video: null }, code: null, created_by: null, created_at: '', updated_at: '' })
  return { ...mod, useExerciseMediaUrls: () => ({ data: undefined }), useExercises: () => ({ data: [ex('e1', 'Knäböj'), ex('e3', 'Bänkpress')], isLoading: false, isError: false }) }
})

import { TrainAbilitiesPage } from './TrainAbilitiesPage'

const value = (v: number) => ({ value: v, source: 'entered' as const, measured_on: null, note: null, updated_at: '2026-11-20T08:00:00Z' })
const day = (iso: string) => new Intl.DateTimeFormat('sv', { day: 'numeric', month: 'short' }).format(new Date(iso))
const zones = (withNumbers: boolean): Abilities['zones'] => [1, 2, 3, 4, 5].map((z) => ({
  zone: z, level: (['very_easy', 'easy', 'moderate', 'hard', 'max'] as const)[z - 1]!,
  bpm: withNumbers ? { min: 100 + z * 10, max: 110 + z * 10 } : null, watts: null, pace_s_per_km: null, rpe: { min: z * 2 - 1, max: z * 2 }, own: { bpm: false, watts: false, pace_s_per_km: false },
}))
const squat: ExerciseAbility = { exercise: { id: 'e1', name: 'Knäböj' }, entered: { one_rm_kg: 120, source: 'entered', basis: null, measured_on: null, note: null, updated_at: '2026-11-20T08:00:00Z' }, estimated: null, effective_one_rm_kg: 120, in_use_one_rm_kg: 120, suggestion: null }
const deadlift: ExerciseAbility = { exercise: { id: 'e2', name: 'Marklyft' }, entered: null, estimated: { one_rm_kg: 116.5, formula: 'epley', from: { weight_kg: 100, reps: 5, session_id: 's1', date: '2026-11-12T10:00:00Z' }, alternatives: { brzycki: 112.5, lombardi: 117.5, oconner: 112.5 } }, effective_one_rm_kg: 116.5, in_use_one_rm_kg: null, suggestion: null }
const full = (): Abilities => ({
  metrics: { max_hr_bpm: value(190), ftp_w: null, threshold_pace_s_per_km: value(250), vo2max: null, body_weight_kg: value(78.5) },
  exercises: [squat, deadlift],
  zones: zones(true),
})

const renderPage = () => render(<MemoryRouter><TrainAbilitiesPage /></MemoryRouter>)
const sheet = () => within(screen.getByRole('dialog'))
const open = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const type = (label: string, v: string) => fireEvent.change(sheet().getByLabelText(label), { target: { value: v } })
const save = () => fireEvent.click(sheet().getByRole('button', { name: 'Spara' }))

describe('TrainAbilitiesPage — "Förmåga" on the phone: shows the abilities and lets you enter them', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    state.data = full(); state.isLoading = false; state.isError = false
    setMetric.mockReset(); setMax.mockReset(); deleteMax.mockReset()
    setMetric.mockImplementation(async () => state.data)
    setMax.mockImplementation(async () => state.data)
    deleteMax.mockImplementation(async () => state.data)
  })

  it('shows the metrics, the zones and the max per exercise with where it comes from and when', () => {
    renderPage()
    expect(screen.getByRole('heading', { level: 1, name: 'Förmåga' })).toBeTruthy()
    expect(screen.getByText(/Tryck på en rad för att ändra den/)).toBeTruthy()
    const metrics = within(screen.getByTestId('phone-metrics'))
    expect(metrics.getByText('Maxpuls (slag/min)').nextElementSibling?.textContent).toBe('190')
    expect(metrics.getByText('Tröskeltempo').nextElementSibling?.textContent).toBe('4:10 /km')
    expect(metrics.getByText('FTP (watt)').nextElementSibling?.textContent).toBe('—')
    const strength = within(screen.getByTestId('phone-strength'))
    expect(strength.getByText('Knäböj')).toBeTruthy()
    expect(strength.getByText('120 kg')).toBeTruthy()
    expect(strength.getByText(`Angivet · ${day('2026-11-20T08:00:00Z')}`)).toBeTruthy()
    expect(strength.getByText(/Förslag ur loggen, inte sparat · 100 kg × 5/)).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Dina zoner' })).toBeTruthy()
  })

  it('tapping a metric opens its sheet; Spara sends the value and today', async () => {
    renderPage()
    open(/Maxpuls/)
    expect(screen.getByRole('dialog', { name: 'Maxpuls (slag/min)' })).toBeTruthy()
    expect((sheet().getByLabelText('Mätdag') as HTMLInputElement).value).toBe(localDay())
    type('Maxpuls (slag/min)', '185')
    save()
    await waitFor(() => expect(setMetric).toHaveBeenCalledWith({ metric: 'max_hr_bpm', value: 185, measuredOn: localDay() }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('a changed Mätdag is sent; a day after today is refused and nothing is sent', async () => {
    renderPage()
    open(/FTP/)
    type('FTP (watt)', '255')
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1)
    type('Mätdag', localDay(tomorrow))
    save()
    expect(sheet().getByRole('alert').textContent).toBe('Välj en dag som inte är i framtiden.')
    expect(setMetric).not.toHaveBeenCalled()
    type('Mätdag', '2026-11-20')
    save()
    await waitFor(() => expect(setMetric).toHaveBeenCalledWith({ metric: 'ftp_w', value: 255, measuredOn: '2026-11-20' }))
  })

  it('pace is typed as 4:10, 4.10, 4,10 or whole minutes; out of range says what it takes and sends nothing', async () => {
    renderPage()
    open(/Tröskeltempo/)
    expect((sheet().getByLabelText('Tröskeltempo') as HTMLInputElement).value).toBe('4:10')
    // a phone's numeric keypad has no ":" or ",": the decimal one has the locale's separator, which the parser takes
    expect(sheet().getByLabelText('Tröskeltempo').getAttribute('inputmode')).toBe('decimal')
    type('Tröskeltempo', '0:30')
    save()
    expect(sheet().getByRole('alert').textContent).toBe('Skriv minuter och sekunder, som 4,10 — mellan 2:00 och 15:00.')
    expect(setMetric).not.toHaveBeenCalled()
    for (const [typed, seconds] of [['4.10', 250], ['4,10', 250], ['4', 240]] as const) {
      setMetric.mockClear()
      if (!screen.queryByRole('dialog')) open(/Tröskeltempo/)
      type('Tröskeltempo', typed)
      save()
      await waitFor(() => expect(setMetric).toHaveBeenCalledWith({ metric: 'threshold_pace_s_per_km', value: seconds, measuredOn: localDay() }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    }
  })

  it('Ta bort clears a metric; a metric that is not set has nothing to remove', async () => {
    renderPage()
    open(/FTP/)
    expect(sheet().queryByRole('button', { name: 'Ta bort' })).toBeNull()
    fireEvent.click(sheet().getAllByRole('button', { name: 'Stäng' })[0]!)
    open(/Kroppsvikt/)
    fireEvent.click(sheet().getByRole('button', { name: 'Ta bort' }))
    await waitFor(() => expect(setMetric).toHaveBeenCalledWith({ metric: 'body_weight_kg', value: null }))
  })

  it('a sheet opens with the value stored now — also one an AI wrote while the page was open', () => {
    const { rerender } = renderPage()
    state.data = { ...full(), metrics: { ...full().metrics, max_hr_bpm: value(192) } }
    rerender(<MemoryRouter><TrainAbilitiesPage /></MemoryRouter>)
    open(/Maxpuls/)
    expect((sheet().getByLabelText('Maxpuls (slag/min)') as HTMLInputElement).value).toBe('192')
  })

  it('a failed save stays in the sheet and says so', async () => {
    setMetric.mockRejectedValueOnce(new Error('nope'))
    renderPage()
    open(/Maxpuls/)
    type('Maxpuls (slag/min)', '185')
    save()
    await waitFor(() => expect(sheet().getByRole('alert')).toBeTruthy())
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('a max: worked out from a set — keeping the formula it was entered with — typed, and removed', async () => {
    state.data = { ...full(), exercises: [{ ...squat, entered: { ...squat.entered!, source: 'from_set', basis: { weight_kg: 100, reps: 5, formula: 'brzycki' }, one_rm_kg: 112.5 } }, deadlift] }
    renderPage()
    open(/Knäböj/)
    expect(screen.getByRole('dialog', { name: 'Knäböj' })).toBeTruthy()
    expect((sheet().getByLabelText('Vikt (kg)') as HTMLInputElement).value).toBe('100')
    type('Vikt (kg)', '102,5')
    save()
    await waitFor(() => expect(setMax).toHaveBeenCalledWith({ exerciseId: 'e1', input: { from_set: { weight_kg: 102.5, reps: 5, formula: 'brzycki' } }, measuredOn: localDay() }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    open(/Knäböj/)
    fireEvent.click(sheet().getByRole('button', { name: 'Ange max' }))
    type('1RM (kg)', '125')
    save()
    await waitFor(() => expect(setMax).toHaveBeenLastCalledWith({ exerciseId: 'e1', input: { one_rm_kg: 125 }, measuredOn: localDay() }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    open(/Knäböj/)
    fireEvent.click(sheet().getByRole('button', { name: 'Ta bort' }))
    await waitFor(() => expect(deleteMax).toHaveBeenCalledWith('e1'))
  })

  it('a max from a set on an exercise with only an estimate uses Epley; a bad set says what it takes', async () => {
    renderPage()
    open(/Marklyft/)
    expect(sheet().queryByRole('button', { name: 'Ta bort' })).toBeNull()
    fireEvent.click(sheet().getByRole('button', { name: 'Räkna ut från ett set' }))
    type('Vikt (kg)', '110')
    type('Reps (1–12)', '15')
    save()
    expect(sheet().getByRole('alert').textContent).toBe('Skriv vikten i kilo och 1–12 reps.')
    type('Reps (1–12)', '3')
    save()
    await waitFor(() => expect(setMax).toHaveBeenCalledWith({ exerciseId: 'e2', input: { from_set: { weight_kg: 110, reps: 3, formula: 'epley' } }, measuredOn: localDay() }))
  })

  it('Lägg till max: search the shared list, pick, enter, save', async () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till max' }))
    fireEvent.change(sheet().getByRole('searchbox'), { target: { value: 'bänk' } })
    fireEvent.click(sheet().getByRole('button', { name: /Bänkpress/ }))
    expect(screen.getByRole('dialog', { name: 'Bänkpress' })).toBeTruthy()
    type('1RM (kg)', '80')
    save()
    await waitFor(() => expect(setMax).toHaveBeenCalledWith({ exerciseId: 'e3', input: { one_rm_kg: 80 }, measuredOn: localDay() }))
  })

  it('Lägg till max on an exercise already listed opens it with its max', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till max' }))
    fireEvent.click(sheet().getByRole('button', { name: /Knäböj/ }))
    expect((sheet().getByLabelText('1RM (kg)') as HTMLInputElement).value).toBe('120')
    expect(sheet().getByRole('button', { name: 'Ta bort' })).toBeTruthy()
  })

  it('"Använd" on a suggestion writes the number the logs point at, dated the day of that set', async () => {
    state.data = { ...full(), exercises: [{ ...squat, estimated: { ...deadlift.estimated!, one_rm_kg: 126.5 }, suggestion: { one_rm_kg: 126.5, reason: 'logged_more' } }] }
    renderPage()
    const line = within(screen.getByTestId('phone-suggestion'))
    expect(line.getByText(/det pekar på 126,5 kg/)).toBeTruthy()
    fireEvent.click(line.getByRole('button', { name: 'Använd' }))
    await waitFor(() => expect(setMax).toHaveBeenCalledWith({ exerciseId: 'e1', input: { one_rm_kg: 126.5 }, measuredOn: localDay(new Date('2026-11-12T10:00:00Z')) }))
  })

  it('Spara with nothing changed sends nothing — the stored day is not moved to today — and closes', async () => {
    renderPage()
    open(/Maxpuls/)
    save()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    open(/Knäböj/)
    save()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(setMetric).not.toHaveBeenCalled()
    expect(setMax).not.toHaveBeenCalled()
    // only the day changed: that is a change, and it is sent
    open(/Maxpuls/)
    type('Mätdag', '2026-11-20')
    save()
    await waitFor(() => expect(setMetric).toHaveBeenCalledWith({ metric: 'max_hr_bpm', value: 190, measuredOn: '2026-11-20' }))
  })

  it('a closed sheet gives the focus back to the row that opened it', async () => {
    renderPage()
    for (const name of [/Maxpuls/, /Knäböj/]) {
      const row = screen.getByRole('button', { name })
      row.focus()
      fireEvent.click(row)
      fireEvent.click(sheet().getAllByRole('button', { name: 'Stäng' })[0]!)
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(document.activeElement).toBe(row)
    }
    const add = screen.getByRole('button', { name: 'Lägg till max' })
    add.focus()
    fireEvent.click(add)
    fireEvent.click(sheet().getAllByRole('button', { name: 'Stäng' })[0]!)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(add)
  })

  it('everything tappable is at least 48px: the mode switch and "Lägg till max"', () => {
    renderPage()
    expect(screen.getByRole('button', { name: 'Lägg till max' }).className).toContain('min-h-[48px]')
    open(/Knäböj/)
    for (const name of ['Ange max', 'Räkna ut från ett set']) expect(sheet().getByRole('button', { name }).className).toContain('min-h-[48px]')
  })

  it('empty: the zones say where to fill in, and the maxes offer to add one', () => {
    state.data = { metrics: { max_hr_bpm: null, ftp_w: null, threshold_pace_s_per_km: null, vo2max: null, body_weight_kg: null }, exercises: [], zones: zones(false) }
    renderPage()
    expect(screen.getByText(/Fyll i maxpuls, FTP eller tröskeltempo här ovanför/)).toBeTruthy()
    expect(screen.getByText(/Inga max ännu. Lägg till ett/)).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Lägg till max' }).length).toBeGreaterThan(0)
  })
})
