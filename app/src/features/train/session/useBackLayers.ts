import { useCallback, useEffect, useRef } from 'react'

/** How many layers of the page the history entry we stand on has under it. */
const levelNow = (): number => (window.history.state as { layer?: number } | null)?.layer ?? 0

/**
 * "Back" on the phone — the swipe from the edge, Android's button — closes what lies over the page
 * instead of leaving the page (Erik, 2026-12-23: a set was open, he swiped back and stood on Idag, not
 * among the exercises). Every open layer has a step of its own in the browser's history: `layers` = how
 * each of them is closed, the lowest first. Closed on the page (X, "Spara"), its step is taken out again.
 *
 * The step holds the router's own state, so for the router it is the same page. One layer that takes
 * the place of another shares its step.
 *
 * Answers `leave`: for going to another page from a layer, with no step of this one left behind.
 */
export function useBackLayers(layers: Array<() => void>): (go: () => void) => void {
  const open = useRef(layers)
  open.current = layers
  /** We took a step back ourselves: the `popstate` it gives closes nothing. */
  const own = useRef(false)
  const left = useRef(false)

  const sync = useCallback(() => {
    if (own.current || left.current) return
    const { history } = window
    const at = levelNow()
    const want = open.current.length
    if (at > want) {
      own.current = true
      history.go(want - at)
    // iPhones and Chrome skip a step nobody touched the screen for: a layer the clock opened gets its step with the first tap
    } else if (navigator.userActivation?.isActive !== false) {
      for (let n = at + 1; n <= want; n++) history.pushState({ ...history.state, layer: n }, '')
    }
  }, [])
  useEffect(sync, [sync, layers.length])

  useEffect(() => {
    const onPop = () => {
      if (left.current) return
      if (own.current) { own.current = false; sync(); return }
      const at = levelNow()
      if (at > open.current.length) sync() // forward, to a layer that is closed
      else for (const close of open.current.slice(at).reverse()) close()
    }
    window.addEventListener('popstate', onPop)
    document.addEventListener('click', sync)
    return () => {
      window.removeEventListener('popstate', onPop)
      document.removeEventListener('click', sync)
    }
  }, [sync])

  return useCallback((go) => {
    const at = levelNow()
    if (at === 0) { go(); return }
    left.current = true
    window.addEventListener('popstate', () => go(), { once: true })
    window.history.go(-at)
  }, [])
}
