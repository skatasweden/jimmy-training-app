import { describe, it, expect, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { Sheet } from './Sheet'

/** A fake visual viewport: what the on-screen keyboard leaves of the page. */
function fakeViewport(height: number) {
  const listeners: Array<() => void> = []
  const vv = {
    height, offsetTop: 0, scale: 1,
    addEventListener: (_: string, fn: () => void) => { listeners.push(fn) },
    removeEventListener: () => undefined,
  }
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv })
  return { vv, fire: () => act(() => listeners.forEach((fn) => fn())) }
}

describe('Sheet — the on-screen keyboard', () => {
  afterEach(() => { Object.defineProperty(window, 'visualViewport', { configurable: true, value: undefined }) })

  it('sits on the bottom while the keyboard is closed, and is lifted above it (and capped) when it opens', () => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
    const { vv, fire } = fakeViewport(800)
    render(<Sheet label="Slutför passet" closeLabel="Stäng" onClose={() => undefined}><p>body</p></Sheet>)
    const dialog = screen.getByRole('dialog')
    expect(dialog.style.bottom).toBe('')
    vv.height = 450
    fire()
    expect(dialog.style.bottom).toBe('350px')
    expect(dialog.style.maxHeight).toBe(`${Math.round(450 * 0.88)}px`)
    vv.height = 800
    fire()
    expect(dialog.style.bottom).toBe('')
  })
})
