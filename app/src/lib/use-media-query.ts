import { useCallback, useSyncExternalStore } from 'react'

/** The studio's breakpoints (spec 2026-12-18 §4.2): `lg` opens the studio, `xl` fits both side panes. */
export const DESKTOP = '(min-width: 1024px)'
export const WIDE = '(min-width: 1280px)'

const hasMatchMedia = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'

/**
 * Does the media query match right now — and re-render when that changes. Without `matchMedia`
 * (jsdom, a server render) it is false: the phone, so a page that switches layouts on it falls
 * back to the phone layout.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    if (!hasMatchMedia()) return () => {}
    const list = window.matchMedia(query)
    if (list.addEventListener) {
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    }
    list.addListener(onChange)
    return () => list.removeListener(onChange)
  }, [query])
  const read = () => (hasMatchMedia() ? window.matchMedia(query).matches : false)
  return useSyncExternalStore(subscribe, read, () => false)
}

/** ≥ 1024px: the builders open as the studio. */
export const useIsDesktop = () => useMediaQuery(DESKTOP)
/** ≥ 1280px: both side panes of the studio fit. */
export const useIsWide = () => useMediaQuery(WIDE)
