import { useEffect, useRef, useState, type RefObject } from 'react'

/**
 * Pull to refresh on the phone (2026-11-27, Erik: "he pulled the feed down with his finger so it
 * would load new things, but nothing came — the way you do on social media"). At the top of any
 * page below `lg`, pull down and let go: everything on the screen is asked for again. A round chip
 * slides out from under the top row while you pull, turns green when letting go will refresh, and
 * spins until the answers are in.
 *
 * Only the page's own gesture: never while a dialog is open (a sheet, the viewer, the coach clock),
 * never from a text field, never inside a full-screen layer (the session player, which keeps its
 * session while you train) and never inside a list that scrolls by itself and is not at its top.
 * A gesture is decided once, after `PULL_LOCK` px: down and clearly vertical is a pull; sideways is
 * the tab swipe's (`useTabSwipe`), up is a scroll. The listeners are passive — the page's own
 * scroll is never blocked; the browser's own pull (Chrome reloading the page) is switched off by
 * `overscroll-behavior-y` in `globals.css`, so the two never both happen.
 *
 * The decisions are pure (`pullOffset`, `isPull`, `pullBelongsElsewhere`) so they are tested on
 * their own; the hook wires the touches and moves the chip without re-rendering the page.
 */

/** Travel (px) after which the gesture is decided: a pull, or something else. */
export const PULL_LOCK = 10
/** How far the chip must come down (px) before letting go refreshes. */
export const PULL_TRIGGER = 64
/** The chip never comes further down than this. */
export const PULL_MAX = 96
/** The chip moves at half the finger's speed — a pull feels heavy, not loose. */
const RESISTANCE = 0.5
/** "Clearly vertical": the sideways travel is at most half the downward travel. */
const MAX_SLOPE = 0.5
/** The spinner shows at least this long, so a fast answer still reads as "it refreshed". */
const MIN_SPIN_MS = 600
/** The phone is everything below Tailwind's `lg`. */
const DESKTOP_QUERY = '(min-width: 1024px)'

/** Finger travel downwards → how far the chip has come. Pure. */
export function pullOffset(dy: number): number {
  return dy <= 0 ? 0 : Math.min(PULL_MAX, dy * RESISTANCE)
}

/** Is this travel a pull: downwards, and clearly more vertical than sideways? Pure. */
export function isPull(dx: number, dy: number): boolean {
  return dy > 0 && Math.abs(dx) <= dy * MAX_SLOPE
}

const FIELD = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'

/** Does this element scroll up and down by itself right now (a list, a layer)? */
function scrollsVertically(el: Element): boolean {
  const { overflowY } = getComputedStyle(el)
  return (overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight
}

/**
 * A pull belongs to something else when a dialog is open, when it starts in a text field, inside a
 * full-screen layer (`position: fixed` — the player, the bottom bar), or inside a list between the
 * target and `root` that scrolls by itself and is not at its top (it scrolls back up first).
 */
export function pullBelongsElsewhere(target: EventTarget | null, root: Element): boolean {
  if (document.querySelector('[aria-modal="true"]')) return true
  if (!(target instanceof Element)) return true
  if (target.closest(FIELD)) return true
  for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
    if (getComputedStyle(el).position === 'fixed') return true
    if (scrollsVertically(el) && el.scrollTop > 0) return true
  }
  return false
}

const matches = (query: string) => typeof window.matchMedia === 'function' && window.matchMedia(query).matches

export type PullState = 'idle' | 'pulling' | 'ready' | 'refreshing'

/**
 * Wires the pull. `root` is the element whose touches count (the whole shell); `onRefresh` asks for
 * everything again and resolves when the answers are in. Returns the ref for the chip
 * (`PullIndicator`) and whether a refresh is running.
 */
export function usePullToRefresh(root: RefObject<HTMLElement | null>, onRefresh: () => Promise<unknown>) {
  const indicator = useRef<HTMLDivElement>(null)
  const [refreshing, setRefreshing] = useState(false)
  const latest = useRef(onRefresh)
  latest.current = onRefresh

  useEffect(() => {
    const el = root.current
    if (!el) return
    let start: { x: number; y: number } | null = null
    let pulling = false
    let offset = 0
    let busy = false
    let alive = true

    /** Move the chip: where it is, and what it says (data-state drives its look). */
    const paint = (y: number, state: PullState, dragging: boolean) => {
      const chip = indicator.current
      if (!chip) return
      chip.style.transition = dragging ? 'none' : ''
      chip.style.transform = `translate3d(0, ${y}px, 0)`
      chip.style.setProperty('--pull-turn', `${Math.round((Math.min(y, PULL_TRIGGER) / PULL_TRIGGER) * 270)}deg`)
      chip.dataset.state = state
    }
    const reset = () => { start = null; pulling = false; offset = 0 }

    const refresh = async () => {
      busy = true
      setRefreshing(true)
      paint(PULL_TRIGGER, 'refreshing', false)
      await Promise.allSettled([latest.current(), new Promise((r) => setTimeout(r, MIN_SPIN_MS))])
      busy = false
      if (!alive) return
      setRefreshing(false)
      paint(0, 'idle', false)
    }

    const onStart = (e: TouchEvent) => {
      reset()
      if (busy || e.touches.length !== 1 || matches(DESKTOP_QUERY) || window.scrollY > 0 || pullBelongsElsewhere(e.target, el)) return
      const touch = e.touches[0]!
      start = { x: touch.clientX, y: touch.clientY }
    }
    const onMove = (e: TouchEvent) => {
      if (!start) return
      const touch = e.touches[0]
      if (e.touches.length !== 1 || !touch) {
        if (pulling) paint(0, 'idle', false)
        reset()
        return
      }
      const dx = touch.clientX - start.x
      const dy = touch.clientY - start.y
      if (!pulling) {
        if (Math.hypot(dx, dy) < PULL_LOCK) return
        // decided once: anything but a pull from the very top is somebody else's gesture
        if (!isPull(dx, dy) || window.scrollY > 0) { reset(); return }
        pulling = true
      }
      offset = pullOffset(dy)
      paint(offset, offset >= PULL_TRIGGER ? 'ready' : 'pulling', true)
    }
    const onEnd = () => {
      const go = pulling && offset >= PULL_TRIGGER
      const shown = pulling
      reset()
      if (go) void refresh()
      else if (shown) paint(0, 'idle', false)
    }
    const onCancel = () => {
      if (pulling) paint(0, 'idle', false)
      reset()
    }

    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: true })
    el.addEventListener('touchend', onEnd, { passive: true })
    el.addEventListener('touchcancel', onCancel, { passive: true })
    return () => {
      alive = false
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onCancel)
    }
  }, [root])

  return { indicator, refreshing }
}
