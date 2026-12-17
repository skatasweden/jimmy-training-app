import { describe, it, expect, afterEach } from 'vitest'
import { bottomTabs } from './nav-tree'
import { SWIPE_EDGE_GUTTER, SWIPE_OWN_ATTR, SWIPE_MIN_DISTANCE, gestureBelongsElsewhere, swipePages, tabSwipeDestination, type SwipeGesture } from './useTabSwipe'

const t = (k: string) => k
const tabs = bottomTabs(t, 's1')
const W = 390
/** A swipe of `dx` / `dy` starting in the middle of a 390px-wide phone. */
const swipe = (dx: number, dy = 0, startX = 195): SwipeGesture => ({ startX, startY: 400, endX: startX + dx, endY: 400 + dy, viewportWidth: W })

describe('tab swipe — which gestures navigate, and where to (spec §8.2)', () => {
  it('moves between exactly the four bottom-bar pages, in bottomTabs() order (Konto is a menu, not a page)', () => {
    expect(swipePages(tabs).map((p) => p.key)).toEqual(['today', 'programs', 'favorites', 'feed'])
  })

  it('a swipe to the left goes to the next tab, which slides in from the right; to the right goes back', () => {
    expect(tabSwipeDestination(tabs, '/o/s1/train', swipe(-100))).toEqual({ to: '/o/s1/train/programs', from: 'right' })
    expect(tabSwipeDestination(tabs, '/o/s1/train/programs', swipe(-100))).toEqual({ to: '/o/s1/train/favorites', from: 'right' })
    expect(tabSwipeDestination(tabs, '/o/s1/train/favorites', swipe(-100))).toEqual({ to: '/o/s1/train/feed', from: 'right' })
    expect(tabSwipeDestination(tabs, '/o/s1/train/feed', swipe(100))).toEqual({ to: '/o/s1/train/favorites', from: 'left' })
    expect(tabSwipeDestination(tabs, '/o/s1/train/programs', swipe(100))).toEqual({ to: '/o/s1/train', from: 'left' })
    // a trailing slash is still the page
    expect(tabSwipeDestination(tabs, '/o/s1/train/programs/', swipe(-100))).toEqual({ to: '/o/s1/train/favorites', from: 'right' })
  })

  it('no wrapping: Idag is the first page and Flöde the last (Konto never opens by a swipe)', () => {
    expect(tabSwipeDestination(tabs, '/o/s1/train', swipe(100))).toBeNull()
    expect(tabSwipeDestination(tabs, '/o/s1/train/feed', swipe(-100))).toBeNull()
  })

  it('only on the four pages themselves — never on a sub-page or outside the bar', () => {
    for (const path of [
      '/o/s1/train/programs/p1',
      '/o/s1/train/people/u2',
      '/o/s1/train/posts/x',
      '/o/s1/train/notifications',
      '/o/s1/train/session/abc',
      '/o/s1/train/history',
      '/o/s1/train/abilities',
      '/konto',
      '/o/s1/train/build/programs',
    ]) {
      expect(tabSwipeDestination(tabs, path, swipe(-100))).toBeNull()
      expect(tabSwipeDestination(tabs, path, swipe(100))).toBeNull()
    }
  })

  it('it must be deliberate: at least the minimum distance, and clearly more horizontal than vertical', () => {
    expect(tabSwipeDestination(tabs, '/o/s1/train', swipe(-(SWIPE_MIN_DISTANCE - 1)))).toBeNull()
    expect(tabSwipeDestination(tabs, '/o/s1/train', swipe(-SWIPE_MIN_DISTANCE))).not.toBeNull()
    // scrolling down the page with a sideways drift never changes tab
    expect(tabSwipeDestination(tabs, '/o/s1/train', swipe(-80, 300))).toBeNull()
    expect(tabSwipeDestination(tabs, '/o/s1/train', swipe(-100, 60))).toBeNull()
    expect(tabSwipeDestination(tabs, '/o/s1/train', swipe(-100, -45))).not.toBeNull()
    expect(tabSwipeDestination(tabs, '/o/s1/train', swipe(0, 0))).toBeNull()
  })

  it('a gesture starting at a screen edge is the system back swipe, not ours', () => {
    expect(tabSwipeDestination(tabs, '/o/s1/train/programs', swipe(150, 0, SWIPE_EDGE_GUTTER - 1))).toBeNull()
    expect(tabSwipeDestination(tabs, '/o/s1/train/programs', swipe(-150, 0, W - SWIPE_EDGE_GUTTER + 1))).toBeNull()
    expect(tabSwipeDestination(tabs, '/o/s1/train/programs', swipe(150, 0, SWIPE_EDGE_GUTTER + 1))).not.toBeNull()
  })

  it('no space yet: only Konto in the bar, nothing to swipe to', () => {
    expect(tabSwipeDestination(bottomTabs(t, null), '/konto', swipe(-100))).toBeNull()
  })
})

describe('tab swipe — gestures that belong to something else', () => {
  afterEach(() => { document.body.innerHTML = '' })

  function mount(html: string) {
    const root = document.createElement('div')
    root.innerHTML = html
    document.body.appendChild(root)
    return root
  }

  /** jsdom has no layout: give an element the widths of a row that overflows (or not). */
  function widths(el: Element, scrollWidth: number, clientWidth: number) {
    Object.defineProperty(el, 'scrollWidth', { configurable: true, value: scrollWidth })
    Object.defineProperty(el, 'clientWidth', { configurable: true, value: clientWidth })
  }

  it('plain page content belongs to the page', () => {
    const root = mount('<main><p id="t">text</p></main>')
    expect(gestureBelongsElsewhere(root.querySelector('#t'), root)).toBe(false)
  })

  it('a text field keeps its own gesture', () => {
    const root = mount('<main><input id="i" /><textarea id="a"></textarea><div contenteditable="true"><span id="c">x</span></div></main>')
    for (const id of ['i', 'a', 'c']) expect(gestureBelongsElsewhere(root.querySelector(`#${id}`), root)).toBe(true)
  })

  it('a row that scrolls sideways (the gallery, Kommande, the program circles) keeps its gesture; one that fits does not', () => {
    const root = mount('<main><ul id="row" style="overflow-x:auto"><li><span id="t">card</span></li></ul></main>')
    const row = root.querySelector('#row')!
    widths(row, 900, 390)
    expect(gestureBelongsElsewhere(root.querySelector('#t'), root)).toBe(true)
    widths(row, 390, 390)
    expect(gestureBelongsElsewhere(root.querySelector('#t'), root)).toBe(false)
  })

  it('the marker is one attribute', () => { expect(SWIPE_OWN_ATTR).toBe('data-swipe-own') })

  it('a marked row (Kommande, the program circles) keeps its gesture even when it fits today', () => {
    const root = mount('<main><ul id="row" data-swipe-own="" style="overflow-x:auto"><li><span id="t">circle</span></li></ul><p id="p">text</p></main>')
    widths(root.querySelector('#row')!, 375, 375)
    expect(gestureBelongsElsewhere(root.querySelector('#t'), root)).toBe(true)
    expect(gestureBelongsElsewhere(root.querySelector('#p'), root)).toBe(false)
  })

  it('while a sheet, the viewer or the coach clock is open (any aria-modal dialog), nothing on the page swipes', () => {
    const root = mount('<main><p id="t">text</p></main>')
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    document.body.appendChild(dialog)
    expect(gestureBelongsElsewhere(root.querySelector('#t'), root)).toBe(true)
  })
})
