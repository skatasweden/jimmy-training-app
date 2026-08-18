import { describe, it, expect } from 'vitest'
import { slugify } from '../../server/organization/slug'

describe('slugify', () => {
  it('lowercases, folds å/ä/ö, collapses separators, trims dashes', () => {
    expect(slugify('Finsk Sisu')).toBe('finsk-sisu')
    expect(slugify('  Åre  Skidklubb ÖST!! ')).toBe('are-skidklubb-ost')
    expect(slugify('Ängby—Träning (2026)')).toBe('angby-traning-2026')
  })
  it('never returns empty and caps at 40 chars without a trailing dash', () => {
    expect(slugify('!!!')).toBe('org')
    const long = slugify('a'.repeat(39) + ' bcdef')
    expect(long.length).toBeLessThanOrEqual(40)
    expect(long.endsWith('-')).toBe(false)
  })
})
