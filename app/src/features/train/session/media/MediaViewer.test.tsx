import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import '../../../../locales'
import type { SessionMedia } from '@/hooks/useSessions'
import { CHROME_FADE_DISTANCE, CLOSE_DISTANCE, inVideoControls, lockAxis, MediaViewer, releaseCloses } from './MediaViewer'

const item = (over: Partial<SessionMedia> = {}): SessionMedia => ({
  id: 'm1', post_id: 's1', exercise_id: null, kind: 'image', mime: 'image/jpeg', size_bytes: 1, position: 0,
  url: 'https://signed/a', poster_url: null, created_at: '', ...over,
})
const media = [item(), item({ id: 'm2', url: 'https://signed/b' })]

// The clock the drag reads its speed from; each test moves it by hand.
let now = 0
beforeEach(() => {
  now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  // jsdom cannot play media; the viewer plays the video in view.
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  // jsdom has no matchMedia; a test that adds one takes it away again.
  delete (window as { matchMedia?: unknown }).matchMedia
})

const setup = (list = media) => {
  const onClose = vi.fn()
  render(<MediaViewer media={list} start={0} onClose={onClose} />)
  return { onClose, row: screen.getByTestId('viewer-row'), viewer: screen.getByTestId('media-viewer') }
}

/** A one-finger drag through `points` ([x, y], one every `stepMs`), let go at the last one. */
const drag = (target: Element, points: [number, number][], stepMs = 16) => {
  const [[x0, y0], ...rest] = points
  fireEvent.touchStart(target, { touches: [{ clientX: x0, clientY: y0 }] })
  for (const [x, y] of rest) {
    now += stepMs
    fireEvent.touchMove(target, { touches: [{ clientX: x, clientY: y }] })
  }
}
const letGo = (target: Element) => fireEvent.touchEnd(target, { touches: [] })

describe('the gesture rules', () => {
  it('the first movement decides: nothing under the slop, then the bigger axis wins', () => {
    expect(lockAxis(3, 6)).toBeNull()
    expect(lockAxis(4, 14)).toBe('y')
    expect(lockAxis(-4, -14)).toBe('y')
    expect(lockAxis(14, 9)).toBe('x')
  })
  it('a let-go closes past the distance, or on a flick in the drag\'s own direction', () => {
    expect(releaseCloses(CLOSE_DISTANCE, 0)).toBe(true)
    expect(releaseCloses(-CLOSE_DISTANCE - 5, 0)).toBe(true)
    expect(releaseCloses(60, 0.1)).toBe(false)
    expect(releaseCloses(40, 0.8)).toBe(true)
    expect(releaseCloses(-40, -0.8)).toBe(true)
    expect(releaseCloses(40, -0.8)).toBe(false) // moving back towards the start
    expect(releaseCloses(10, 2)).toBe(false) // a twitch, not a drag
  })
  it('a video\'s controls band: the bottom of the element everywhere, the bottom of the picture on iOS only', () => {
    const box = { top: 0, bottom: 800, width: 400, height: 800 }
    expect(inVideoControls(780, box, 0, 0)).toBe(true)
    expect(inVideoControls(780, box, 1920, 1080)).toBe(true)
    expect(inVideoControls(400, box, 0, 0)).toBe(false)
    // A 16:9 film in a tall element: the picture is 225 px tall, centred → 287.5 to 512.5.
    // Chrome draws its controls at the element's bottom, so the whole picture is drag surface.
    expect(inVideoControls(500, box, 1920, 1080)).toBe(false)
    expect(inVideoControls(471, box, 1920, 1080)).toBe(false)
    // On iOS a thinner band above the picture's bottom is left to the controls too.
    expect(inVideoControls(500, box, 1920, 1080, true)).toBe(true)
    expect(inVideoControls(440, box, 1920, 1080, true)).toBe(false)
    expect(inVideoControls(300, box, 1920, 1080, true)).toBe(false)
  })
})

describe('drag an item down or up to close the viewer', () => {
  it('the item follows the finger and the black fades; past 100 px it leaves and closes', () => {
    const { onClose, row, viewer } = setup()
    drag(row, [[200, 300], [202, 320], [204, 360], [205, 430]], 60)
    expect(row.style.transform).toBe('translate3d(5px, 130px, 0)')
    expect(viewer.style.backgroundColor).toMatch(/^rgba\(0, 0, 0, 0\.\d+\)$/)
    expect(Number(screen.getByTestId('viewer-chrome').style.opacity)).toBeLessThan(1)
    now += 200 // held still before letting go: closes on distance, not speed
    letGo(row)
    expect(onClose).not.toHaveBeenCalled() // still on its way off the screen
    act(() => { vi.runAllTimers() })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('once vertical, the item follows the finger both ways; only the vertical distance closes', () => {
    const { onClose, row } = setup()
    drag(row, [[100, 300], [104, 315], [160, 400], [220, 500]], 60)
    expect(row.style.transform).toBe('translate3d(120px, 200px, 0)')
    now += 200
    letGo(row)
    act(() => { vi.runAllTimers() })
    expect(onClose).toHaveBeenCalledTimes(1)
    // A wide sideways wander with little vertical distance springs back.
    cleanup()
    const again = setup()
    drag(again.row, [[100, 300], [102, 315], [200, 330], [260, 340]], 60)
    expect(again.row.style.transform).toBe('translate3d(160px, 40px, 0)')
    now += 200
    letGo(again.row)
    expect(again.row.style.transform).toBe('')
    act(() => { vi.runAllTimers() })
    expect(again.onClose).not.toHaveBeenCalled()
  })
  it('the counter and the X fade out much faster than the black', () => {
    const { row, viewer } = setup()
    const chrome = screen.getByTestId('viewer-chrome')
    drag(row, [[200, 300], [200, 315], [200, 300 + CHROME_FADE_DISTANCE / 2]], 60)
    expect(Number(chrome.style.opacity)).toBeCloseTo(0.5)
    drag(row, [[200, 300], [200, 315], [200, 420]], 60) // 120 px: halfway to a close
    expect(Number(chrome.style.opacity)).toBe(0)
    // The black is still well over half there.
    const alpha = Number(viewer.style.backgroundColor.match(/rgba\(0, 0, 0, ([\d.]+)\)/)![1])
    expect(alpha).toBeGreaterThan(0.6)
  })
  it('upwards closes too', () => {
    const { onClose, row } = setup()
    drag(row, [[200, 500], [200, 470], [200, 380]], 60)
    now += 200
    letGo(row)
    act(() => { vi.runAllTimers() })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('a short slow drag springs back and the viewer stays open', () => {
    const { onClose, row, viewer } = setup()
    drag(row, [[200, 300], [200, 320], [200, 360]], 80)
    now += 200
    letGo(row)
    expect(row.style.transform).toBe('')
    expect(row.style.transition).toContain('transform')
    expect(viewer.style.backgroundColor).toBe('')
    act(() => { vi.runAllTimers() })
    expect(row.style.transition).toBe('')
    expect(onClose).not.toHaveBeenCalled()
  })
  it('a quick flick closes from a short drag', () => {
    const { onClose, row } = setup()
    drag(row, [[200, 300], [200, 315], [200, 345]], 16) // 30 px in 16 ms
    letGo(row)
    act(() => { vi.runAllTimers() })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('a sideways start is the swipe between items: no close drag, however far the finger then goes down', () => {
    const { onClose, row } = setup()
    drag(row, [[200, 300], [230, 305], [240, 500]], 60)
    expect(row.style.transform).toBe('')
    now += 200
    letGo(row)
    act(() => { vi.runAllTimers() })
    expect(onClose).not.toHaveBeenCalled()
  })
  it('a drag that starts on a video\'s controls is left to the controls', () => {
    const { onClose, row } = setup([item({ kind: 'video', mime: 'video/mp4', url: 'https://signed/v' })])
    const video = row.querySelector('video')!
    video.getBoundingClientRect = () => ({ top: 0, bottom: 800, left: 0, right: 400, width: 400, height: 800, x: 0, y: 0, toJSON: () => ({}) })
    drag(video, [[200, 770], [200, 650], [200, 500]], 60)
    expect(row.style.transform).toBe('')
    now += 200
    letGo(video)
    act(() => { vi.runAllTimers() })
    expect(onClose).not.toHaveBeenCalled()
    // Higher up on the same video the drag closes as on a photo.
    drag(video, [[200, 300], [200, 340], [200, 450]], 60)
    now += 200
    letGo(video)
    act(() => { vi.runAllTimers() })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('a second finger ends the close drag and puts the item back', () => {
    const { onClose, row } = setup()
    drag(row, [[200, 300], [200, 330], [200, 420]], 60)
    fireEvent.touchStart(row, { touches: [{ clientX: 200, clientY: 420 }, { clientX: 100, clientY: 200 }] })
    expect(row.style.transform).toBe('')
    letGo(row)
    act(() => { vi.runAllTimers() })
    expect(onClose).not.toHaveBeenCalled()
  })
  it('under prefers-reduced-motion it closes at once, and a short drag is simply back in place', () => {
    window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
    const { onClose, row } = setup()
    drag(row, [[200, 300], [200, 320], [200, 350]], 80)
    now += 200
    letGo(row)
    expect(row.style.transform).toBe('')
    expect(row.style.transition).toBe('')
    expect(onClose).not.toHaveBeenCalled()
    drag(row, [[200, 300], [200, 330], [200, 450]], 60)
    now += 200
    letGo(row)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
