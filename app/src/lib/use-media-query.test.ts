import { afterEach, describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { DESKTOP, WIDE, useIsDesktop, useIsWide, useMediaQuery } from './use-media-query'
import { mockViewport, unmockViewport } from '@/test/viewport'

describe('useMediaQuery', () => {
  afterEach(() => unmockViewport())

  it('is false without matchMedia (jsdom, the phone)', () => {
    unmockViewport()
    const { result } = renderHook(() => useMediaQuery(DESKTOP))
    expect(result.current).toBe(false)
  })

  it('follows the width and its changes', () => {
    const vp = mockViewport(1100)
    const { result } = renderHook(() => [useIsDesktop(), useIsWide()])
    expect(result.current).toEqual([true, false])
    act(() => vp.resize(1300))
    expect(result.current).toEqual([true, true])
    act(() => vp.resize(800))
    expect(result.current).toEqual([false, false])
    expect([DESKTOP, WIDE]).toEqual(['(min-width: 1024px)', '(min-width: 1280px)'])
  })
})
