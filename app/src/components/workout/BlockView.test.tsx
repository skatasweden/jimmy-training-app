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
