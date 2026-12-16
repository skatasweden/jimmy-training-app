import { describe, expect, it } from 'vitest'
import { pickExerciseName } from './exercise-name'

const names = { e1: { sv: 'Knäböj', en: 'Back squat', fi: 'Takakyykky' }, e2: { sv: 'Planka', en: 'Plank' }, e3: { sv: 'Hantelrodd' } }

describe('pickExerciseName', () => {
  it('shows the chosen language', () => {
    expect(pickExerciseName(names, { id: 'e1', name: 'Knäböj' }, 'fi')).toBe('Takakyykky')
    expect(pickExerciseName(names, { id: 'e1', name: 'Knäböj' }, 'sv')).toBe('Knäböj')
  })
  it('a missing translation shows English, then Swedish — never empty, never a key', () => {
    expect(pickExerciseName(names, { id: 'e2', name: 'Planka' }, 'fi')).toBe('Plank')
    expect(pickExerciseName(names, { id: 'e3', name: 'Hantelrodd' }, 'fi')).toBe('Hantelrodd')
    expect(pickExerciseName(undefined, { id: 'e3', name: 'Hantelrodd' }, 'fi')).toBe('Hantelrodd')
    expect(pickExerciseName(names, null, 'fi')).toBe('—')
  })
})
