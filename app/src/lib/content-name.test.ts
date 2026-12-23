import { describe, it, expect } from 'vitest'
import { pickDescription, pickName, pickText } from './content-name'
import { cleanTranslationInput } from '@/components/language/TranslationFields'
import { languageNameIn } from '@/locales/languages'
import { categoryName } from '@/hooks/usePrograms'
import { tagName } from '@/hooks/useWorkouts'

const tr = { fi: { name: 'Jalat', description: 'Kuvaus' }, en: { name: 'Legs' } }

describe('names in the chosen language', () => {
  it('chosen language → English → the original; Swedish is always the original', () => {
    expect(pickName('Ben', tr, undefined, 'fi')).toBe('Jalat')
    expect(pickName('Ben', tr, undefined, 'de')).toBe('Legs')
    expect(pickName('Ben', {}, undefined, 'fi')).toBe('Ben')
    expect(pickName('Ben', tr, undefined, 'sv')).toBe('Ben')
    expect(pickName('Ben', undefined, { sv: 'Ben', fi: 'Jalat (lista)' }, 'fi')).toBe('Jalat (lista)')
    expect(pickDescription('Text', tr, 'fi')).toBe('Kuvaus')
    expect(pickDescription('Text', tr, 'en')).toBe('Text')
    expect(pickDescription(null, tr, 'fi')).toBeNull()
    expect(pickText('tungt', { en: 'heavy', fi: 'raskas' }, 'fi')).toBe('raskas')
    expect(pickText('tungt', { en: 'heavy' }, 'fi')).toBe('heavy')
    expect(pickText('tungt', { en: 'heavy' }, 'sv')).toBe('tungt')
    expect(pickText('tungt', undefined, 'en')).toBe('tungt')
  })

  it('the editor sends only languages with a name, trimmed', () => {
    expect(cleanTranslationInput({ en: { name: ' Legs ', description: ' ' }, fi: { name: '', description: 'x' } })).toEqual({ en: { name: 'Legs' } })
  })

  it('labels name the language in the language the app is shown in', () => {
    expect(languageNameIn('fi', 'sv')).toBe('finska')
    expect(languageNameIn('fi', 'en')).toBe('Finnish')
  })

  it('common categories and tags are translated; any other is shown as written', () => {
    const t = (k: string, o?: Record<string, unknown>) => (k === 'categories.skidor' ? 'Skiing' : k === 'tags.styrka' ? 'Strength' : String(o?.defaultValue))
    expect(categoryName('Skidor', t)).toBe('Skiing')
    expect(categoryName('Klättring', t)).toBe('Klättring')
    expect(tagName('styrka', t)).toBe('Strength')
    expect(tagName('a.b', t)).toBe('a.b')
  })
})
