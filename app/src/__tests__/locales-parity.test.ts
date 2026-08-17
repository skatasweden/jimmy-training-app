import { describe, it, expect } from 'vitest'
import { resources } from '../locales'
import { SUPPORTED_LANGUAGE_CODES } from '../locales/languages'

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
  const namespaces = Object.keys(resources.sv) as Array<keyof typeof resources.sv>

  it('every supported language has every namespace', () => {
    for (const lng of SUPPORTED_LANGUAGE_CODES) {
      expect(Object.keys(resources[lng]).sort()).toEqual([...namespaces].sort())
    }
  })

  for (const ns of namespaces) {
    it(`namespace "${ns}" has identical keys in sv and en`, () => {
      const sv = flatten(resources.sv[ns]).sort()
      const en = flatten(resources.en[ns]).sort()
      expect(en).toEqual(sv)
    })
  }

  it('no empty translations', () => {
    for (const lng of SUPPORTED_LANGUAGE_CODES) {
      for (const ns of namespaces) {
        const walk = (o: unknown, p: string) => {
          if (typeof o === 'string') expect(o.trim(), `${lng}:${ns}:${p}`).not.toBe('')
          else if (o && typeof o === 'object')
            for (const [k, v] of Object.entries(o)) walk(v, p ? `${p}.${k}` : k)
        }
        walk(resources[lng][ns], '')
      }
    }
  })
})
