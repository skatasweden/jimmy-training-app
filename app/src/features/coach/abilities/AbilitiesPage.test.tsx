import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../locales'
import type { Abilities, ExerciseAbility } from '@/hooks/useAbilities'
import { localDay } from '@/lib/day'

const active = { orgId: 'o1', org: { id: 'o1', name: 'Fia', slug: 'u-x', is_personal: true }, role: 'owner' as const }
vi.mock('@/lib/org-context', () => ({ useActiveOrg: () => active }))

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
vi.mock('@/hooks/useExercises', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/hooks/useExercises')>()
  const ex = (id: string, name: string) => ({ id, org_id: null, slug: id, name, name_en: null, description: null, movement_pattern: 'push_h', primary_muscles: [], secondary_muscles: [], equipment: [], load_type: 'weight', video_url: null, media: { image: null, video: null }, code: null, created_by: null, created_at: '', updated_at: '' })
  return { ...mod, useExerciseMediaUrls: () => ({ data: undefined }), useExercises: () => ({ data: [ex('e1', 'Knäböj'), ex('e3', 'Bänkpress')], isLoading: false, isError: false }) }
})

import { AbilitiesPage, parsePace } from './AbilitiesPage'

const value = (v: number) => ({ value: v, source: 'entered' as const, measured_on: null, note: null, updated_at: '2026-11-20T08:00:00Z' })
const squat: ExerciseAbility = {
  exercise: { id: 'e1', name: 'Knäböj' },
  entered: { one_rm_kg: 120, source: 'entered', basis: null, measured_on: null, note: null, updated_at: '2026-11-20T08:00:00Z' },
  estimated: { one_rm_kg: 116.5, formula: 'epley', from: { weight_kg: 100, reps: 5, session_id: 's1', date: '2026-11-12T10:00:00Z' }, alternatives: { brzycki: 112.5, lombardi: 117.5, oconner: 112.5 } },
  effective_one_rm_kg: 120,
  in_use_one_rm_kg: 120,
  suggestion: null,
}
const rdl: ExerciseAbility = {
  exercise: { id: 'e2', name: 'Rumänska marklyft' },
  entered: { one_rm_kg: 88, source: 'from_set', basis: { weight_kg: 80, reps: 3, formula: 'epley' }, measured_on: null, note: null, updated_at: '2026-11-20T08:00:00Z' },
  estimated: { one_rm_kg: 95, formula: 'epley', from: { weight_kg: 75, reps: 8, session_id: 's1', date: '2026-11-12T10:00:00Z' }, alternatives: { brzycki: 93, lombardi: 92.5, oconner: 90 } },
  effective_one_rm_kg: 88,
  in_use_one_rm_kg: 88,
  suggestion: { one_rm_kg: 95, reason: 'logged_more' },
}
/** Only the logs know this lift: nothing is approved, so nothing is in use. */
const bench: ExerciseAbility = {
  exercise: { id: 'e4', name: 'Militärpress' },
  entered: null,
  estimated: { one_rm_kg: 58.5, formula: 'epley', from: { weight_kg: 50, reps: 5, session_id: 's1', date: '2026-11-12T10:00:00Z' }, alternatives: { brzycki: 56.5, lombardi: 58.5, oconner: 56.5 } },
  effective_one_rm_kg: 58.5,
  in_use_one_rm_kg: null,
  suggestion: { one_rm_kg: 58.5, reason: 'no_max_yet' },
}
/** Max HR 190, FTP 250, threshold pace 4:10, 78 kg — and the zone table the server makes of them. */
const full = (): Abilities => ({
  metrics: { max_hr_bpm: value(190), ftp_w: value(250), threshold_pace_s_per_km: value(250), vo2max: null, body_weight_kg: value(78) },
  exercises: [squat, rdl],
  zones: [
    { zone: 1, level: 'very_easy', bpm: { min: 95, max: 114 }, watts: { min: 100, max: 138 }, pace_s_per_km: { min: 321, max: 385 }, rpe: { min: 1, max: 2 }, own: { bpm: false, watts: false, pace_s_per_km: false } },
    { zone: 2, level: 'easy', bpm: { min: 114, max: 133 }, watts: { min: 140, max: 188 }, pace_s_per_km: { min: 284, max: 321 }, rpe: { min: 3, max: 4 }, own: { bpm: false, watts: false, pace_s_per_km: false } },
    { zone: 3, level: 'moderate', bpm: { min: 133, max: 152 }, watts: { min: 190, max: 225 }, pace_s_per_km: { min: 263, max: 284 }, rpe: { min: 5, max: 6 }, own: { bpm: false, watts: false, pace_s_per_km: false } },
    { zone: 4, level: 'hard', bpm: { min: 152, max: 171 }, watts: { min: 228, max: 263 }, pace_s_per_km: { min: 245, max: 263 }, rpe: { min: 7, max: 8 }, own: { bpm: false, watts: false, pace_s_per_km: false } },
    { zone: 5, level: 'max', bpm: { min: 171, max: 190 }, watts: { min: 265, max: 325 }, pace_s_per_km: { min: 217, max: 245 }, rpe: { min: 9, max: 10 }, own: { bpm: false, watts: false, pace_s_per_km: false } },
  ],
})
const empty = (): Abilities => ({
  metrics: { max_hr_bpm: null, ftp_w: null, threshold_pace_s_per_km: null, vo2max: null, body_weight_kg: null },
  exercises: [],
  zones: full().zones.map((z) => ({ ...z, bpm: null, watts: null, pace_s_per_km: null })),
})

const renderPage = () => render(<MemoryRouter><AbilitiesPage /></MemoryRouter>)
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement

describe('AbilitiesPage — "Förmåga"', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    state.data = full()
    setMetric.mockReset(); setMax.mockReset(); deleteMax.mockReset()
    setMetric.mockImplementation(async () => state.data)
    setMax.mockImplementation(async () => state.data)
    deleteMax.mockImplementation(async () => state.data)
  })

  it('shows the metrics as a short form, the person\'s own zone table, and one line that an AI can fill it in — linked to the API page', () => {
    renderPage()
    expect(screen.getByRole('heading', { name: 'Förmåga' })).toBeTruthy()
    expect([field('Maxpuls (slag/min)').value, field('FTP (watt)').value, field('Tröskeltempo').value, field('VO2max').value, field('Kroppsvikt (kg)').value]).toEqual(['190', '250', '4:10', '', '78'])
    expect(screen.getByText('Ger zonerna i watt. 3,21 W/kg.')).toBeTruthy()
    const hard = within(screen.getByTestId('zone-row-4'))
    expect(hard.getByText('Hårt')).toBeTruthy()
    expect(hard.getByTestId('zone-bars').getAttribute('data-zone')).toBe('4')
    expect(hard.getAllByRole('cell').map((c) => c.textContent)).toEqual(['152–171', '228–263', '4:05–4:23', '7–8', 'Ändra'])
    expect(screen.getAllByRole('row')).toHaveLength(6)
    // the same five zones as a stacked list for a narrow screen
    expect(within(screen.getByTestId('zone-list')).getAllByRole('listitem')).toHaveLength(5)
    const ai = screen.getByTestId('ai-line')
    expect(ai.textContent).toContain('En AI kan fylla i allt det här åt dig genom API:t.')
    expect(within(ai).getByRole('link', { name: 'Till API-sidan' }).getAttribute('href')).toBe('/o/o1/coach/api')
    // no save button: the chip says where the form stands
    expect(screen.getByText('Sparad ✓')).toBeTruthy()
  })

  it('a metric is saved when its field is left: a number sets it, an empty field clears it, an untouched field writes nothing', async () => {
    renderPage()
    fireEvent.blur(field('Maxpuls (slag/min)'))
    expect(setMetric).not.toHaveBeenCalled()
    fireEvent.change(field('Maxpuls (slag/min)'), { target: { value: '188' } })
    fireEvent.blur(field('Maxpuls (slag/min)'))
    await waitFor(() => expect(setMetric).toHaveBeenCalledWith({ metric: 'max_hr_bpm', value: 188, measuredOn: localDay() }))
    fireEvent.change(field('VO2max'), { target: { value: '52,5' } })
    fireEvent.blur(field('VO2max'))
    await waitFor(() => expect(setMetric).toHaveBeenLastCalledWith({ metric: 'vo2max', value: 52.5, measuredOn: localDay() }))
    fireEvent.change(field('Tröskeltempo'), { target: { value: '4:05' } })
    fireEvent.blur(field('Tröskeltempo'))
    await waitFor(() => expect(setMetric).toHaveBeenLastCalledWith({ metric: 'threshold_pace_s_per_km', value: 245, measuredOn: localDay() }))
    fireEvent.change(field('Kroppsvikt (kg)'), { target: { value: '' } })
    fireEvent.blur(field('Kroppsvikt (kg)'))
    await waitFor(() => expect(setMetric).toHaveBeenLastCalledWith({ metric: 'body_weight_kg', value: null }))
  })

  it('a number written elsewhere (an AI through the API) appears in a field nobody is typing in, and is never written back over', () => {
    const { rerender } = renderPage()
    fireEvent.change(field('VO2max'), { target: { value: '5' } }) // being typed: left alone
    state.data = { ...full(), metrics: { ...full().metrics, ftp_w: value(265) } }
    rerender(<MemoryRouter><AbilitiesPage /></MemoryRouter>)
    expect([field('FTP (watt)').value, field('VO2max').value]).toEqual(['265', '5'])
    expect(screen.getByText('Ger zonerna i watt. 3,4 W/kg.')).toBeTruthy()
    fireEvent.blur(field('FTP (watt)'))
    expect(setMetric).not.toHaveBeenCalled()
  })

  it('a number outside the range is not sent: the field says what it takes and the chip waits; a failed save can be tried again', async () => {
    renderPage()
    fireEvent.change(field('Maxpuls (slag/min)'), { target: { value: '400' } })
    fireEvent.blur(field('Maxpuls (slag/min)'))
    expect(screen.getByRole('alert').textContent).toBe('Mellan 80 och 240.')
    expect(screen.getByText('Väntar – rätta fältet med fel.')).toBeTruthy()
    fireEvent.change(field('Tröskeltempo'), { target: { value: 'snabbt' } })
    fireEvent.blur(field('Tröskeltempo'))
    expect(screen.getAllByRole('alert')[1].textContent).toBe('Skriv som 4:10, mellan 2:00 och 15:00.')
    expect(setMetric).not.toHaveBeenCalled()
    fireEvent.change(field('Maxpuls (slag/min)'), { target: { value: '190' } })
    fireEvent.blur(field('Maxpuls (slag/min)'))
    fireEvent.change(field('Tröskeltempo'), { target: { value: '4:10' } })
    fireEvent.blur(field('Tröskeltempo'))
    expect(screen.queryByRole('alert')).toBeNull()
    setMetric.mockRejectedValueOnce(new Error('down'))
    fireEvent.change(field('FTP (watt)'), { target: { value: '260' } })
    fireEvent.blur(field('FTP (watt)'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Kunde inte spara.'))
    fireEvent.click(screen.getByRole('button', { name: 'Försök igen' }))
    await waitFor(() => expect(setMetric).toHaveBeenCalledTimes(2))
    expect(setMetric).toHaveBeenLastCalledWith({ metric: 'ftp_w', value: 260, measuredOn: localDay() })
    await waitFor(() => expect(screen.getByText('Sparad ✓')).toBeTruthy())
  })

  it('parsePace: minutes and seconds per km', () => {
    expect([parsePace('4:10'), parsePace('4.10'), parsePace(' 5 '), parsePace('12:05'), parsePace('4:75'), parsePace('fast'), parsePace('')]).toEqual([250, 250, 300, 725, null, null, null])
  })

  it('strength rows: what was entered, what the logs say and from which set, and the max in use', () => {
    renderPage()
    const row = within(screen.getByTestId('strength-e1'))
    expect(row.getByText('Knäböj')).toBeTruthy()
    expect(row.getByText('120 kg', { selector: 'span.block.text-\\[1rem\\]' })).toBeTruthy()
    expect(row.getByText('116,5 kg')).toBeTruthy()
    expect(row.getByText(/^100 kg × 5 · 12 nov\.?$/)).toBeTruthy()
    expect(row.getByText('Brzycki 112,5 · Lombardi 117,5 · O\'Conner 112,5')).toBeTruthy()
    expect(row.getByTestId('used-max').textContent).toBe('120 kg')
    expect(row.queryByTestId('suggestion')).toBeNull()
    // a max that came from a set says which set and which formula
    expect(within(screen.getByTestId('strength-e2')).getByText('ur 80 kg × 3 · Epley')).toBeTruthy()
  })

  it('an estimate from the logs is not in use until it is saved: a dash under "Används", and "Använd" to save it', async () => {
    state.data = { ...full(), exercises: [bench] }
    renderPage()
    const row = within(screen.getByTestId('strength-e4'))
    expect(row.getByTestId('used-max').textContent).toBe('—')
    expect(row.getByText('58,5 kg')).toBeTruthy() // under "Loggat"
    fireEvent.click(within(row.getByTestId('suggestion')).getByRole('button', { name: 'Använd' }))
    await waitFor(() => expect(setMax).toHaveBeenCalledWith({ exerciseId: 'e4', input: { one_rm_kg: 58.5 }, measuredOn: localDay(new Date('2026-11-12T10:00:00Z')) }))
  })

  it('"Använd" on a suggestion writes the number the logs point at, dated the day of that set — the page never changes a max by itself', async () => {
    renderPage()
    const suggestion = within(screen.getByTestId('strength-e2')).getByTestId('suggestion')
    expect(suggestion.textContent).toMatch(/^Du lyfte 75 kg × 8 den 12 nov\.? — det pekar på 95 kg\.Använd$/)
    expect(setMax).not.toHaveBeenCalled()
    fireEvent.click(within(suggestion).getByRole('button', { name: 'Använd' }))
    await waitFor(() => expect(setMax).toHaveBeenCalledWith({ exerciseId: 'e2', input: { one_rm_kg: 95 }, measuredOn: localDay(new Date('2026-11-12T10:00:00Z')) }))
  })

  it('"Räkna ut från ett set": kilos, reps and a formula go to the server, which does the sum; a max can be typed, changed and removed', async () => {
    renderPage()
    fireEvent.click(within(screen.getByTestId('strength-e1')).getByRole('button', { name: 'Ändra' }))
    const form = () => within(screen.getByTestId('max-form'))
    expect((form().getByLabelText('1RM (kg)') as HTMLInputElement).value).toBe('120')
    fireEvent.click(form().getByRole('button', { name: 'Räkna ut från ett set' }))
    fireEvent.click(form().getByRole('button', { name: 'Spara' }))
    expect(form().getByRole('alert').textContent).toBe('Skriv vikten i kilo och 1–12 reps.')
    fireEvent.change(form().getByLabelText('Vikt (kg)'), { target: { value: '102,5' } })
    fireEvent.change(form().getByLabelText('Reps (1–12)'), { target: { value: '13' } })
    fireEvent.click(form().getByRole('button', { name: 'Spara' }))
    expect(setMax).not.toHaveBeenCalled()
    expect(form().getByRole('alert').textContent).toBe('Skriv vikten i kilo och 1–12 reps.')
    // the error goes away as soon as a field changes — it no longer says what is in the form
    fireEvent.change(form().getByLabelText('Reps (1–12)'), { target: { value: '5' } })
    expect(form().queryByRole('alert')).toBeNull()
    fireEvent.click(form().getByRole('button', { name: 'Brzycki' }))
    fireEvent.click(form().getByRole('button', { name: 'Spara' }))
    await waitFor(() => expect(setMax).toHaveBeenCalledWith({ exerciseId: 'e1', input: { from_set: { weight_kg: 102.5, reps: 5, formula: 'brzycki' } }, measuredOn: localDay() }))
    await waitFor(() => expect(screen.queryByTestId('max-form')).toBeNull())
    // the max itself
    fireEvent.click(within(screen.getByTestId('strength-e1')).getByRole('button', { name: 'Ändra' }))
    fireEvent.change(form().getByLabelText('1RM (kg)'), { target: { value: '0' } })
    fireEvent.click(form().getByRole('button', { name: 'Spara' }))
    expect(form().getByRole('alert').textContent).toBe('Skriv ett max mellan 1 och 1000 kg.')
    fireEvent.change(form().getByLabelText('1RM (kg)'), { target: { value: '125' } })
    expect(form().queryByRole('alert')).toBeNull()
    fireEvent.click(form().getByRole('button', { name: 'Spara' }))
    await waitFor(() => expect(setMax).toHaveBeenLastCalledWith({ exerciseId: 'e1', input: { one_rm_kg: 125 }, measuredOn: localDay() }))
    // remove the entered max
    await waitFor(() => expect(screen.queryByTestId('max-form')).toBeNull())
    fireEvent.click(within(screen.getByTestId('strength-e1')).getByRole('button', { name: 'Ändra' }))
    fireEvent.click(form().getByRole('button', { name: 'Ta bort' }))
    await waitFor(() => expect(deleteMax).toHaveBeenCalledWith('e1'))
  })

  it('"Lägg till max" picks an exercise from the shared list and opens the same form for it', async () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till max' }))
    fireEvent.click(within(screen.getByTestId('exercise-picker')).getByRole('button', { name: /Bänkpress/ }))
    const fresh = within(screen.getByTestId('new-max'))
    expect(fresh.getByText('Bänkpress')).toBeTruthy()
    fireEvent.change(fresh.getByLabelText('1RM (kg)'), { target: { value: '90' } })
    fireEvent.click(fresh.getByRole('button', { name: 'Spara' }))
    await waitFor(() => expect(setMax).toHaveBeenCalledWith({ exerciseId: 'e3', input: { one_rm_kg: 90 }, measuredOn: localDay() }))
    await waitFor(() => expect(screen.queryByTestId('new-max')).toBeNull())
    // an exercise that already has a row opens that row's form instead of a second one
    fireEvent.click(screen.getByRole('button', { name: 'Lägg till max' }))
    fireEvent.click(within(screen.getByTestId('exercise-picker')).getByRole('button', { name: /Knäböj/ }))
    expect(screen.queryByTestId('new-max')).toBeNull()
    expect(within(screen.getByTestId('strength-e1')).getByTestId('max-form')).toBeTruthy()
  })

  it('an account with nothing entered: empty fields, a zone table with the effort column only, one calm sentence each — nothing looks broken', () => {
    state.data = empty()
    renderPage()
    expect(PERSON_LABELS.map((l) => field(l).value)).toEqual(['', '', '', '', ''])
    expect(within(screen.getByTestId('zone-row-2')).getAllByRole('cell').map((c) => c.textContent)).toEqual(['—', '—', '—', '3–4', 'Ändra'])
    expect(screen.getByText('Fyll i maxpuls, FTP eller tröskeltempo här ovanför, så räknas zonerna om till dina egna tal.')).toBeTruthy()
    expect(screen.getByText('Inga max ännu. Lägg till ett — eller logga några pass, så räknar appen ut dem av det du lyfter.')).toBeTruthy()
    expect(screen.queryByTestId('strength-rows')).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Lägg till max' })).toHaveLength(1)
  })

  it('loading and a failed read are one calm line each', () => {
    state.data = undefined
    state.isLoading = true
    const { unmount } = renderPage()
    expect(screen.getByText('Laddar …')).toBeTruthy()
    unmount()
    state.isLoading = false
    state.isError = true
    renderPage()
    expect(screen.getByText('Något gick fel. Försök igen.')).toBeTruthy()
    state.isError = false
  })
})

const PERSON_LABELS = ['Maxpuls (slag/min)', 'FTP (watt)', 'Tröskeltempo', 'VO2max', 'Kroppsvikt (kg)']
