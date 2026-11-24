import { describe, expect, it } from 'vitest'

/**
 * The phone frame (app/DESIGN_SYSTEM.md "The phone frame"): the sideways lock in globals.css only
 * covers the document. An element with `overflow-y-auto` / `overflow-y-scroll` is a scroller of its
 * own, and CSS turns its unset `overflow-x` into `auto` — so on a phone the whole layer can be
 * dragged sideways (the session player, 2026-11-24). Every such element states its x-axis.
 */
const sources = import.meta.glob(['./**/*.tsx', '!./**/*.test.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>

describe('the phone frame', () => {
  it('every own scroller says what happens sideways', () => {
    const offenders: string[] = []
    for (const [file, src] of Object.entries(sources)) {
      for (const m of src.matchAll(/["'`]([^"'`]*\boverflow-y-(?:auto|scroll)\b[^"'`]*)["'`]/g)) {
        if (!/\boverflow-x-(?:hidden|clip|auto|scroll)\b/.test(m[1])) offenders.push(`${file}: ${m[1].slice(0, 80)}`)
      }
    }
    expect(Object.keys(sources).length).toBeGreaterThan(50)
    expect(offenders).toEqual([])
  })
})
