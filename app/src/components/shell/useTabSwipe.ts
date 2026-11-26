import { useEffect, useLayoutEffect, useRef } from 'react'
import { matchPath, useLocation, useNavigate } from 'react-router-dom'
import type { NavLeaf } from './nav-tree'

/**
 * Swipe between the bottom-bar pages on the phone (spec
 * `docs/superpowers/specs/2026-11-26-social-feed-design.md` §8.2): Idag ⇄ Program ⇄ Favoriter ⇄
 * Flöde. The order is `bottomTabs()` — the tabs that navigate (Konto is a menu, so Flöde is the
 * end). Only on those four pages themselves, never on a sub-page, never while a sheet or the viewer
 * is open, never from something that scrolls sideways itself or from a text field. The new page
 * slides in from the side it came from; nothing moves under `prefers-reduced-motion`.
 *
 * The decision is pure (`tabSwipeDestination`, `gestureBelongsElsewhere`) so it is tested on its
 * own; the hook only wires touch events and the slide.
 */

/** Horizontal distance a finger must travel before the page changes. */
export const SWIPE_MIN_DISTANCE = 60
/** "Clearly more horizontal than vertical": the vertical travel may be at most half the horizontal (≈ 27°). */
export const SWIPE_MAX_SLOPE = 0.5
/** A gesture starting this close to a screen edge is the system's (iOS back swipe), not ours. */
export const SWIPE_EDGE_GUTTER = 24
/** The phone is everything below Tailwind's `lg`. */
const DESKTOP_QUERY = '(min-width: 1024px)'

export interface SwipeGesture {
  startX: number
  startY: number
  endX: number
  endY: number
  /** Width of the screen, for the edge gutter. */
  viewportWidth: number
}

export interface SwipeDestination {
  to: string
  /** The side the new page slides in from. */
  from: 'left' | 'right'
}

/** The bottom-bar pages a swipe moves between, in bar order — the tabs that navigate (not Konto's menu). */
export function swipePages(tabs: NavLeaf[]): NavLeaf[] {
  return tabs.filter((tab) => !tab.menu)
}

/**
 * Where a finished gesture on `pathname` goes, or null when it stays. Only an exact bottom-bar
 * page counts (a program, a profile, a post are sub-pages); the swipe must be long enough, clearly
 * horizontal and not start in an edge gutter; there is no wrapping past Idag or Flöde.
 * A swipe to the left (finger moves left) goes to the next tab, which slides in from the right.
 */
export function tabSwipeDestination(tabs: NavLeaf[], pathname: string, g: SwipeGesture): SwipeDestination | null {
  const pages = swipePages(tabs)
  const index = pages.findIndex((page) => matchPath({ path: page.to, end: true }, pathname) !== null)
  if (index === -1) return null
  const dx = g.endX - g.startX
  const dy = g.endY - g.startY
  if (Math.abs(dx) < SWIPE_MIN_DISTANCE) return null
  if (Math.abs(dy) > Math.abs(dx) * SWIPE_MAX_SLOPE) return null
  if (g.startX < SWIPE_EDGE_GUTTER || g.startX > g.viewportWidth - SWIPE_EDGE_GUTTER) return null
  const next = dx < 0 ? index + 1 : index - 1
  const page = pages[next]
  if (!page) return null
  return { to: page.to, from: dx < 0 ? 'right' : 'left' }
}

const FIELD = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'

/**
 * The attribute a sideways row puts on itself to keep every gesture that starts on it, whether it
 * overflows today or not (the Kommande row, the program circles). A row that grows a card or a
 * program then never changes behaviour under the finger.
 */
export const SWIPE_OWN_ATTR = 'data-swipe-own'

/** Does this element scroll sideways right now (anything else with `overflow-x: auto`, e.g. the gallery with more than one item)? */
function scrollsSideways(el: Element): boolean {
  const { overflowX } = getComputedStyle(el)
  return (overflowX === 'auto' || overflowX === 'scroll') && el.scrollWidth > el.clientWidth
}

/**
 * A gesture belongs to something else when a dialog (a sheet, the viewer, the coach clock) is
 * open, when it starts in a text field, inside a row marked `data-swipe-own` (always, even when it
 * fits), or inside an element between the target and `root` that scrolls sideways. A gallery with a
 * single item does not scroll and is not marked, so a feed of one-photo posts still swipes.
 */
export function gestureBelongsElsewhere(target: EventTarget | null, root: Element): boolean {
  if (document.querySelector('[aria-modal="true"]')) return true
  if (!(target instanceof Element)) return true
  if (target.closest(FIELD)) return true
  const own = target.closest(`[${SWIPE_OWN_ATTR}]`)
  if (own && root.contains(own)) return true
  for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
    if (scrollsSideways(el)) return true
  }
  return false
}

const matches = (query: string) => typeof window.matchMedia === 'function' && window.matchMedia(query).matches

/**
 * Wires the swipe. `root` is the element whose touches count (the whole shell); `page` is the
 * element that slides in after a swipe (the page under the top row). Both are refs the caller
 * attaches.
 */
export function useTabSwipe(tabs: NavLeaf[]) {
  const root = useRef<HTMLDivElement>(null)
  const page = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const latest = useRef({ tabs, pathname, navigate })
  latest.current = { tabs, pathname, navigate }
  const slideFrom = useRef<SwipeDestination['from'] | null>(null)

  useEffect(() => {
    const el = root.current
    if (!el) return
    let start: { x: number; y: number } | null = null
    const onStart = (e: TouchEvent) => {
      start = null
      if (e.touches.length !== 1 || matches(DESKTOP_QUERY) || gestureBelongsElsewhere(e.target, el)) return
      const touch = e.touches[0]!
      start = { x: touch.clientX, y: touch.clientY }
    }
    // a second finger (a pinch) makes it something else
    const onMove = (e: TouchEvent) => { if (e.touches.length > 1) start = null }
    const onEnd = (e: TouchEvent) => {
      const from = start
      start = null
      const touch = e.changedTouches[0]
      if (!from || !touch) return
      const { tabs: t, pathname: p, navigate: go } = latest.current
      const dest = tabSwipeDestination(t, p, { startX: from.x, startY: from.y, endX: touch.clientX, endY: touch.clientY, viewportWidth: window.innerWidth })
      if (!dest) return
      slideFrom.current = dest.from
      go(dest.to)
    }
    const onCancel = () => { start = null }
    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: true })
    el.addEventListener('touchend', onEnd, { passive: true })
    el.addEventListener('touchcancel', onCancel, { passive: true })
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onCancel)
    }
  }, [])

  // The new page slides in from the side it came from: short, the product's ease-out. A tap on a
  // tab (no swipe) changes nothing here.
  useLayoutEffect(() => {
    const from = slideFrom.current
    slideFrom.current = null
    const el = page.current
    if (!from || !el || typeof el.animate !== 'function' || matches('(prefers-reduced-motion: reduce)')) return
    const offset = from === 'right' ? '24%' : '-24%'
    el.animate(
      [{ transform: `translateX(${offset})`, opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }],
      { duration: 260, easing: 'cubic-bezier(0.2, 0.6, 0.2, 1)' },
    )
  }, [pathname])

  return { root, page }
}
