import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import i18n from '../../locales'
import { PullIndicator } from './PullIndicator'
import { PULL_LOCK, PULL_MAX, PULL_TRIGGER, isPull, pullBelongsElsewhere, pullOffset, usePullToRefresh } from './usePullToRefresh'

describe('pull to refresh — the numbers (pure)', () => {
  it('the indicator follows the finger at half its speed, never past the max, never upwards', () => {
    expect(pullOffset(0)).toBe(0)
    expect(pullOffset(-40)).toBe(0)
    expect(pullOffset(100)).toBe(50)
    expect(pullOffset(PULL_TRIGGER * 2)).toBe(PULL_TRIGGER)
    expect(pullOffset(10_000)).toBe(PULL_MAX)
  })

  it('a pull goes down and is clearly vertical: a sideways swipe (the tabs) or a scroll up is never one', () => {
    expect(isPull(0, 40)).toBe(true)
    expect(isPull(15, 40)).toBe(true)
    expect(isPull(30, 40)).toBe(false)
    expect(isPull(80, 20)).toBe(false)
    expect(isPull(0, -40)).toBe(false)
    expect(isPull(0, 0)).toBe(false)
  })
})

describe('pull to refresh — gestures that belong to something else', () => {
  afterEach(() => { document.body.innerHTML = '' })

  function mount(html: string) {
    const root = document.createElement('div')
    root.innerHTML = html
    document.body.appendChild(root)
    return root
  }

  it('plain page content (and the top row) belongs to the page', () => {
    const root = mount('<header><span id="h">Finsk Sisu</span></header><main><p id="t">text</p></main>')
    expect(pullBelongsElsewhere(root.querySelector('#t'), root)).toBe(false)
    expect(pullBelongsElsewhere(root.querySelector('#h'), root)).toBe(false)
  })

  it('a text field keeps its own gesture', () => {
    const root = mount('<main><input id="i" /><textarea id="a"></textarea></main>')
    for (const id of ['i', 'a']) expect(pullBelongsElsewhere(root.querySelector(`#${id}`), root)).toBe(true)
  })

  it('a full-screen layer (the session player, the bottom bar) is not the page: a pull there is its own', () => {
    const root = mount('<main><div style="position:fixed;inset:0"><p id="t">Knäböj</p></div></main>')
    expect(pullBelongsElsewhere(root.querySelector('#t'), root)).toBe(true)
  })

  it('a list that scrolls by itself and is not at its top keeps the gesture (it scrolls back up first)', () => {
    const root = mount('<main><div id="list" style="overflow-y:auto"><p id="t">row</p></div></main>')
    const list = root.querySelector('#list')!
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 900 })
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 300 })
    list.scrollTop = 120
    expect(pullBelongsElsewhere(root.querySelector('#t'), root)).toBe(true)
    list.scrollTop = 0
    expect(pullBelongsElsewhere(root.querySelector('#t'), root)).toBe(false)
  })

  it('while a sheet, the viewer or the coach clock is open (any aria-modal dialog), nothing refreshes', () => {
    const root = mount('<main><p id="t">text</p></main>')
    const dialog = document.createElement('div')
    dialog.setAttribute('aria-modal', 'true')
    document.body.appendChild(dialog)
    expect(pullBelongsElsewhere(root.querySelector('#t'), root)).toBe(true)
  })
})

describe('pull to refresh — the gesture on the page', () => {
  let resolve: () => void
  const onRefresh = vi.fn(() => new Promise<void>((r) => { resolve = r }))

  function Page() {
    const root = useRef<HTMLDivElement>(null)
    const pull = usePullToRefresh(root, onRefresh)
    return (
      <div ref={root}>
        <PullIndicator ref={pull.indicator} refreshing={pull.refreshing} />
        <p data-testid="content">Flöde</p>
      </div>
    )
  }

  beforeEach(async () => {
    await i18n.changeLanguage('sv')
    onRefresh.mockClear()
    vi.useFakeTimers()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 })
  })

  /** A finger from (200, 100) straight down by `dy` (and sideways by `dx`), then lifted. */
  function pull(dy: number, dx = 0) {
    const el = screen.getByTestId('content')
    fireEvent.touchStart(el, { touches: [{ clientX: 200, clientY: 100 }] })
    fireEvent.touchMove(el, { touches: [{ clientX: 200 + dx / 2, clientY: 100 + dy / 2 }] })
    fireEvent.touchMove(el, { touches: [{ clientX: 200 + dx, clientY: 100 + dy }] })
    fireEvent.touchEnd(el, { changedTouches: [{ clientX: 200 + dx, clientY: 100 + dy }] })
  }

  it('pulling down from the top far enough and letting go refreshes; the indicator spins and says so until the answers are in', async () => {
    render(<Page />)
    pull(PULL_TRIGGER * 2 + 20)
    expect(onRefresh).toHaveBeenCalledTimes(1)
    const indicator = screen.getByTestId('pull-indicator')
    expect(indicator.getAttribute('data-state')).toBe('refreshing')
    expect(screen.getByRole('status').textContent).toBe('Uppdaterar …')
    // a second pull while it refreshes does not ask again
    pull(PULL_TRIGGER * 2 + 20)
    expect(onRefresh).toHaveBeenCalledTimes(1)
    await act(async () => { resolve(); await vi.advanceTimersByTimeAsync(1000) })
    expect(indicator.getAttribute('data-state')).toBe('idle')
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('the indicator follows the finger while it pulls and says when letting go will refresh', () => {
    render(<Page />)
    const el = screen.getByTestId('content')
    const indicator = screen.getByTestId('pull-indicator')
    fireEvent.touchStart(el, { touches: [{ clientX: 200, clientY: 100 }] })
    fireEvent.touchMove(el, { touches: [{ clientX: 200, clientY: 100 + PULL_LOCK + 2 }] })
    fireEvent.touchMove(el, { touches: [{ clientX: 200, clientY: 160 }] })
    expect(indicator.getAttribute('data-state')).toBe('pulling')
    fireEvent.touchMove(el, { touches: [{ clientX: 200, clientY: 100 + PULL_TRIGGER * 2 + 4 }] })
    expect(indicator.getAttribute('data-state')).toBe('ready')
    // back up again: no longer ready, and letting go there does nothing
    fireEvent.touchMove(el, { touches: [{ clientX: 200, clientY: 140 }] })
    expect(indicator.getAttribute('data-state')).toBe('pulling')
    fireEvent.touchEnd(el, { changedTouches: [{ clientX: 200, clientY: 140 }] })
    expect(onRefresh).not.toHaveBeenCalled()
    expect(indicator.getAttribute('data-state')).toBe('idle')
  })

  it('a short pull, a sideways swipe or a pull on a page that is scrolled down does not refresh', () => {
    render(<Page />)
    pull(PULL_TRIGGER)
    pull(40, 200)
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 300 })
    pull(PULL_TRIGGER * 3)
    expect(onRefresh).not.toHaveBeenCalled()
  })

  it('a second finger (a pinch) is not a pull', () => {
    render(<Page />)
    const el = screen.getByTestId('content')
    fireEvent.touchStart(el, { touches: [{ clientX: 200, clientY: 100 }] })
    fireEvent.touchMove(el, { touches: [{ clientX: 200, clientY: 300 }, { clientX: 100, clientY: 100 }] })
    fireEvent.touchEnd(el, { changedTouches: [{ clientX: 200, clientY: 300 }] })
    expect(onRefresh).not.toHaveBeenCalled()
  })

  it('never on the computer (lg and up): a mouse has no pull, and the page is not the phone', () => {
    const original = window.matchMedia
    window.matchMedia = ((q: string) => ({ matches: q.includes('min-width: 1024px'), media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia
    try {
      render(<Page />)
      pull(PULL_TRIGGER * 3)
      expect(onRefresh).not.toHaveBeenCalled()
    } finally {
      window.matchMedia = original
    }
  })

  it('has an English translation', async () => {
    await i18n.changeLanguage('en')
    render(<Page />)
    pull(PULL_TRIGGER * 3)
    expect(screen.getByRole('status').textContent).toBe('Updating …')
  })
})
