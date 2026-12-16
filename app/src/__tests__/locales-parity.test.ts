import { describe, it, expect } from 'vitest'
import { NAMESPACES, resources } from '../locales'
import { LANGUAGES, SUPPORTED_LANGUAGE_CODES } from '../locales/languages'

function flatten(obj: unknown, prefix = ''): string[] {
  if (obj === null || typeof obj !== 'object') return [prefix]
  return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) =>
    flatten(v, prefix ? `${prefix}.${k}` : k),
  )
}

/**
 * Swedish is the source; every language must carry exactly the same keys in every namespace
 * (CLAUDE.md "Language Rules": the English translation lands in the same PR).
 */
describe('locale parity', () => {
  const namespaces = NAMESPACES

  it('languages are discovered from the folders, each named in itself', () => {
    expect(SUPPORTED_LANGUAGE_CODES).toEqual(['sv', 'en', 'fi'])
    expect(LANGUAGES.map((l) => l.name)).toEqual(['Svenska', 'English', 'Suomi'])
  })

  it('every supported language has every namespace', () => {
    for (const lng of SUPPORTED_LANGUAGE_CODES) {
      expect(Object.keys(resources[lng] ?? {}).sort(), lng).toEqual([...namespaces])
    }
  })

  for (const lng of SUPPORTED_LANGUAGE_CODES.filter((l) => l !== 'sv')) {
    for (const ns of namespaces) {
      it(`namespace "${ns}" has identical keys in sv and ${lng}`, () => {
        const sv = flatten(resources.sv![ns]).sort()
        const other = flatten(resources[lng]![ns]).sort()
        expect(other).toEqual(sv)
      })
    }
  }

  it('placeholders survive translation', () => {
    const vars = (s: string) => (s.match(/{{\s*\w+[^}]*}}/g) ?? []).map((v) => v.replace(/\s/g, '')).filter((v, i, a) => a.indexOf(v) === i).sort()
    const strings = (o: unknown, p = ''): Array<[string, string]> =>
      typeof o === 'string' ? [[p, o]] : o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => strings(v, p ? `${p}.${k}` : k)) : []
    for (const lng of SUPPORTED_LANGUAGE_CODES.filter((l) => l !== 'sv')) {
      for (const ns of namespaces) {
        const other = new Map(strings(resources[lng]![ns]))
        for (const [key, sv] of strings(resources.sv![ns])) {
          const base = key.replace(/_(one|other|zero|two|few|many)$/, '')
          const tr = other.get(key)
          if (tr === undefined || base !== key) continue // plural forms may drop {{count}}
          expect(vars(tr), `${lng}:${ns}:${key}`).toEqual(vars(sv))
        }
      }
    }
  })

  it('no empty translations', () => {
    for (const lng of SUPPORTED_LANGUAGE_CODES) {
      for (const ns of namespaces) {
        const walk = (o: unknown, p: string) => {
          if (typeof o === 'string') expect(o.trim(), `${lng}:${ns}:${p}`).not.toBe('')
          else if (o && typeof o === 'object')
            for (const [k, v] of Object.entries(o)) walk(v, p ? `${p}.${k}` : k)
        }
        walk(resources[lng]![ns], '')
      }
    }
  })
})
