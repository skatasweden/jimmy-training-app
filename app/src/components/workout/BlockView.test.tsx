import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import i18n from '../../locales'
import type { WorkoutBlock } from '@/hooks/useWorkouts'
import { BlockView, type BlockViewRow } from './BlockView'

vi.mock('@/hooks/useExerciseName', () => ({ useExerciseName: () => (e: { name: string } | null | undefined) => e?.name ?? '' }))

const format: WorkoutBlock = {
  format: 'for_time', goal: 'under 10 min per varv', goal_translations: { en: 'under 10 min per round', fi: 'alle 10 min per kierros' },
  versions: [{ level: 'scaled', text: 'Ringrodd.', text_translations: { en: 'Ring rows.' } }],
}
const rows: BlockViewRow[] = [{
  position: 0, superset_group: 'A', exercise: { name: 'Hantelryck' },
  prescription: { sets: [{ reps: 10, load: { kind: 'free', text: 'valfri vikt', text_translations: { en: 'any weight', fi: 'vapaa paino' } } }], notes: 'Varannan arm.', notes_translations: { fi: 'Vuorokäsin.' } },
}]
const exercise = (position: number, name: string, prescription: BlockViewRow['prescription']): BlockViewRow => ({ position, superset_group: 'A', exercise: { name }, prescription })
const shown = () => screen.getByTestId('block-view').textContent ?? ''
const language = (code: string) => act(async () => { await i18n.changeLanguage(code) })

describe('BlockView — every text in the language the app is shown in', () => {
  afterEach(async () => { cleanup(); await i18n.changeLanguage('sv') })

  it('goal, version, note and load follow the language: chosen → English → the original', async () => {
    await language('sv')
    render(<BlockView format={format} rows={rows} />)
    for (const text of ['under 10 min per varv', 'Ringrodd.', 'Varannan arm.', 'valfri vikt']) expect(shown()).toContain(text)
    await language('fi')
    for (const text of ['alle 10 min per kierros', 'Ring rows.', 'Vuorokäsin.', 'vapaa paino']) expect(shown()).toContain(text)
    await language('en')
    for (const text of ['under 10 min per round', 'Ring rows.', 'Varannan arm.', 'any weight']) expect(shown()).toContain(text)
  })
})

describe('BlockView — what each exercise asks, and an ordinary superset as one group', () => {
  afterEach(cleanup)
  const eights = (over = {}) => ({ sets: [1, 2, 3].map(() => ({ reps: 8, load: { kind: 'kg' as const, value: 60 }, ...over })) })

  it('a block with a clock says RPE, RIR and tempo after the load', () => {
    render(<BlockView format={{ format: 'emom', every_s: 60 }} rows={[exercise(0, 'Knäböj', { ...eights({ rpe: 8 }), tempo: '3-1-1-0' })]} />)
    expect(screen.getByTestId('block-line').textContent).toBe('8 Knäböj · 60 kg · RPE 8 · tempo 3-1-1-0')
  })

  it('a superset: the rounds, the exercises in order, straight on between them and the rests after each round', () => {
    const back = eights()
    render(<BlockView format={null} last rows={[exercise(0, 'Frontböj', { ...eights(), rest_s: 0 }), exercise(1, 'Knäböj', { ...back, sets: back.sets.map((s, i) => (i === 1 ? { ...s, rest_s: 300 } : s)), rest_s: 60, notes: 'Djupt.' })]} under={(r) => <p>{`under ${r.position}`}</p>}><p>resultat</p></BlockView>)
    expect(shown()).toBe('Superset · 3 varvresultat8 Frontböj · 60 kgunder 0direkt till8 Knäböj · 60 kgDjupt.under 1vila 60/300 s efter varvet')
    expect(screen.getAllByTestId('block-rest').map((e) => e.textContent)).toEqual(['direkt till', 'vila 60/300 s efter varvet'])
  })

  it('a real rest between the exercises, and one that is only done in the first rounds', () => {
    render(<BlockView format={null} rows={[exercise(0, 'Frontböj', { ...eights(), rest_s: 30 }), exercise(1, 'Knäböj', { sets: eights().sets.slice(0, 2), rest_s: 90 })]} />)
    expect(screen.getAllByTestId('block-line').map((e) => e.textContent)).toEqual(['8 Frontböj · 60 kg', '8 Knäböj · 60 kg · varv 1–2'])
    expect(screen.getAllByTestId('block-rest').map((e) => e.textContent)).toEqual(['vila 30 s', 'vila 90 s efter varvet'])
  })
})
