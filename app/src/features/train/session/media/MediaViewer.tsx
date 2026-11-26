import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { SessionMedia } from '@/hooks/useSessions'
import { breakAfterSlash } from '@/lib/text'
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from '../icons'

/**
 * A session's images and videos full screen (Erik 2026-11-26: "it should cover the whole screen").
 * Opened by tapping a slide in the gallery (feed, profile, Historik) or a thumbnail in the picker.
 * Every item is shown WHOLE on black, whatever its shape (contain): a tall phone video fills the
 * height of a phone, a wide one its width. Swipe between them (snap row, like the gallery); a mouse
 * gets prev/next arrows, the keyboard ← → and Esc.
 *
 * The video in view plays (with its native controls); a video swiped away pauses. A refused
 * autoplay (iOS after a swipe) leaves the controls to start it.
 *
 * Above everything (z 100, over the sheets at 70/80), portalled to <body> so no parent's overflow or
 * transform can clip it, and the page under it does not scroll while it is open.
 *
 * Drag to close (spec social §8.1): drag an item down — or up — and it follows the finger while the
 * black fades; let go past CLOSE_DISTANCE or with a quick flick and it leaves the screen and closes,
 * otherwise it springs back. The first LOCK_SLOP px decide the gesture: mostly sideways = the swipe
 * between items (the browser's own scroll — `touch-action: pan-x` keeps it from ever panning
 * vertically), mostly vertical = the close drag; never both at once. Once it is the close drag the item
 * follows the finger freely (both ways, like iOS Photos); only the vertical distance decides whether it
 * closes. The counter and the X fade out within the first CHROME_FADE_DISTANCE px, much faster than
 * the black, so their white text never lies over the page showing through. Touch only: a mouse has
 * Esc and the X, and a mouse drag on a video is its scrubber. A drag that starts on a video's controls
 * band is left to the controls, so scrubbing never closes the viewer: the bottom of the element
 * (where Chrome draws them) everywhere, plus a thinner band at the bottom of the picture on iOS only
 * (in case Safari draws its inline controls there; not confirmed on a device). Under
 * `prefers-reduced-motion` nothing animates: the viewer closes at once, or the item is simply back
 * in place.
 */
export function MediaViewer({ media, start, exerciseNames = {}, onClose }: {
  media: SessionMedia[]
  start: number
  exerciseNames?: Record<string, string>
  onClose: () => void
}) {
  const { t } = useTranslation('sessions')
  const row = useRef<HTMLUListElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const chrome = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(Math.max(0, Math.min(media.length - 1, start)))

  // Open at the tapped item, before the first paint (no visible jump from item 1).
  useLayoutEffect(() => {
    const el = row.current
    if (el && el.clientWidth > 0) el.scrollLeft = index * el.clientWidth
    // Only on open: later moves come from the user's swipe or goTo().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // No scrolling of the page behind; focus on Stäng; focus back where it was on close.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    close.current?.focus()
    return () => {
      document.body.style.overflow = overflow
      before?.focus?.()
    }
  }, [])

  // Play the video in view, pause the rest.
  useEffect(() => {
    row.current?.querySelectorAll('video').forEach((v) => {
      if (Number(v.dataset.index) === index) v.play()?.catch(() => undefined)
      else v.pause()
    })
  }, [index])

  useDragToClose(root, row, chrome, onClose)

  const goTo = (i: number) => {
    const el = row.current
    const next = Math.max(0, Math.min(media.length - 1, i))
    // jsdom has no scrollTo on elements; the scroll event then moves the index as a swipe would.
    if (el && typeof el.scrollTo === 'function') el.scrollTo({ left: next * el.clientWidth, behavior: 'smooth' })
    else setIndex(next)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft') goTo(index - 1)
      else if (e.key === 'ArrowRight') goTo(index + 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const onScroll = () => {
    const el = row.current
    if (!el || el.clientWidth === 0) return
    const next = Math.round(el.scrollLeft / el.clientWidth)
    if (next !== index) setIndex(next)
  }

  const current = media[index]
  const caption = current?.exercise_id ? exerciseNames[current.exercise_id] : undefined

  return createPortal(
    <div ref={root} role="dialog" aria-modal="true" aria-label={t('media.viewer.label')} className="fixed inset-0 z-[100] bg-black text-paper" data-testid="media-viewer">
      <ul ref={row} onScroll={onScroll} data-testid="viewer-row" className="m-0 flex h-full list-none snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-contain p-0 [scrollbar-width:none] [touch-action:pan-x_pinch-zoom]">
        {media.map((m, i) => (
          <li key={m.id} className="flex h-full w-full shrink-0 snap-center items-center justify-center" data-testid="viewer-item" data-kind={m.kind}>
            {m.kind === 'image'
              ? (m.url ? <img src={m.url} alt="" className="h-full w-full object-contain" decoding="async" /> : null)
              : (m.url ? (
                  <video
                    src={m.url} poster={m.poster_url ?? undefined} controls playsInline preload="metadata" data-index={i}
                    className="h-full w-full object-contain"
                  />
                ) : null)}
          </li>
        ))}
      </ul>

      {/* The buttons and the counter fade with the background while an item is dragged. */}
      <div ref={chrome} data-testid="viewer-chrome">
      {/* Top row over the media: where you are, and Stäng. A soft shade so white text reads on a white photo. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between bg-gradient-to-b from-black/55 to-transparent px-4 pb-8 pt-[max(12px,env(safe-area-inset-top))]">
        {/* The exercise name sits up here, never at the bottom: a video's native controls live there. */}
        <div className="min-w-0 pr-3" aria-live="polite">
          {media.length > 1 ? <p className="m-0 text-[0.95rem] font-medium tabular-nums">{t('media.viewer.counter', { n: index + 1, total: media.length })}</p> : null}
          {caption ? <p className="m-0 truncate text-[0.9rem] text-paper/80" data-testid="viewer-caption">{breakAfterSlash(caption)}</p> : null}
        </div>
        <button
          ref={close} type="button" onClick={onClose} aria-label={t('media.viewer.close')}
          className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full bg-black/45 text-paper transition-colors hover:bg-black/70 active:scale-95 [touch-action:manipulation]"
        >
          <CloseIcon size={22} />
        </button>
      </div>

      {media.length > 1 ? (
        <div className="pointer-events-none absolute inset-y-0 left-0 right-0 hidden items-center justify-between px-4 [@media(hover:hover)_and_(pointer:fine)]:flex">
          <ViewerArrow side="prev" hidden={index === 0} label={t('media.prev')} onClick={() => goTo(index - 1)} />
          <ViewerArrow side="next" hidden={index >= media.length - 1} label={t('media.next')} onClick={() => goTo(index + 1)} />
        </div>
      ) : null}
      </div>
    </div>,
    document.body,
  )
}

/** Past this far (px, either way) a let-go closes the viewer. */
export const CLOSE_DISTANCE = 100
/** A let-go this fast (px/ms) in the drag's own direction closes it from a shorter drag. */
export const FLICK_SPEED = 0.5
/** A flick still has to be a drag, not a twitch of the thumb. */
const FLICK_MIN = 24
/** The movement (px) that decides between the sideways swipe and the close drag. */
export const LOCK_SLOP = 10
/** How tall (px) the band of a video's native controls at the bottom of the element is taken to be. */
export const CONTROLS_BAND = 88
/** iOS only: the band (px) at the bottom of the picture that is also left to the controls. */
export const PICTURE_CONTROLS_BAND = 56
/** The drag (px) at which the background has faded as far as it goes. */
const FADE_DISTANCE = 320
/** The drag (px) at which the counter and the X are gone — well before the page shows through. */
export const CHROME_FADE_DISTANCE = 60
const SPRING_MS = 280
const EXIT_MS = 200

/** Which gesture the first movement makes: none yet, the sideways swipe, or the close drag. */
export function lockAxis(dx: number, dy: number): 'x' | 'y' | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < LOCK_SLOP) return null
  return Math.abs(dy) > Math.abs(dx) ? 'y' : 'x'
}

/** Does letting go of a close drag at `dy` px, moving at `vy` px/ms, close the viewer? */
export function releaseCloses(dy: number, vy: number): boolean {
  if (Math.abs(dy) >= CLOSE_DISTANCE) return true
  return Math.abs(dy) >= FLICK_MIN && Math.abs(vy) >= FLICK_SPEED && Math.sign(vy) === Math.sign(dy)
}

/**
 * Is `y` on a video's native controls? Chrome draws them at the bottom of the element. On iOS they
 * may sit at the bottom of the picture instead — with `object-contain` the picture is centred in the
 * element — so there a thinner band above the picture's bottom counts too. Elsewhere the picture is
 * all drag surface: a wide film on a tall phone keeps its whole picture for the close drag.
 */
export function inVideoControls(
  y: number,
  box: { top: number; bottom: number; width: number; height: number },
  videoWidth: number,
  videoHeight: number,
  ios = false,
): boolean {
  const inBand = (bottom: number, band: number) => y <= bottom && y >= bottom - band
  if (inBand(box.bottom, CONTROLS_BAND)) return true
  if (ios && videoWidth > 0 && videoHeight > 0 && box.width > 0 && box.height > 0) {
    const shown = videoHeight * Math.min(box.width / videoWidth, box.height / videoHeight)
    return inBand(box.top + (box.height + shown) / 2, PICTURE_CONTROLS_BAND)
  }
  return false
}

/** iPhone / iPad — an iPad asks for the desktop site and says "Macintosh", but has touch points. */
const isIOS = () => {
  if (typeof navigator === 'undefined') return false
  return /iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
}

const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * The close drag. Native listeners (not React's) because the move that locks the gesture must be
 * able to `preventDefault()` — React's touch listeners are passive. Styles are written straight to
 * the DOM, so a drag never re-renders the viewer.
 */
function useDragToClose(
  root: RefObject<HTMLDivElement | null>,
  row: RefObject<HTMLUListElement | null>,
  chrome: RefObject<HTMLDivElement | null>,
  onClose: () => void,
) {
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose })

  useEffect(() => {
    const el = row.current
    if (!el) return
    type Drag = { x0: number; y0: number; axis: 'x' | 'y' | null; off: boolean; dx: number; dy: number; lastY: number; lastT: number; vy: number }
    let drag: Drag | null = null
    let leaving = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const ios = isIOS()

    /** The item at (dx, dy) from its place; the black and the chrome fade with the vertical distance. */
    const paint = (dx: number, dy: number, transition = '') => {
      const moved = dx !== 0 || dy !== 0
      const fade = Math.min(1, Math.abs(dy) / FADE_DISTANCE)
      const chromeFade = Math.min(1, Math.abs(dy) / CHROME_FADE_DISTANCE)
      for (const node of [el, root.current, chrome.current]) if (node) node.style.transition = transition
      el.style.transform = moved ? `translate3d(${dx}px, ${dy}px, 0)` : ''
      if (root.current) root.current.style.backgroundColor = moved ? `rgba(0, 0, 0, ${1 - 0.8 * fade})` : ''
      if (chrome.current) chrome.current.style.opacity = moved ? String(1 - chromeFade) : ''
    }

    const settle = (dx: number, dy: number, vy: number) => {
      const reduce = reducedMotion()
      if (releaseCloses(dy, vy)) {
        leaving = true
        if (reduce) { closeRef.current(); return }
        const away = Math.sign(dy || vy) * (window.innerHeight || 800)
        paint(dx, away, `transform ${EXIT_MS}ms ease-in, background-color ${EXIT_MS}ms linear, opacity ${EXIT_MS}ms linear`)
        timer = setTimeout(() => closeRef.current(), EXIT_MS)
        return
      }
      if (reduce) { paint(0, 0); return }
      // A short overshoot back into place — the spring.
      paint(0, 0, `transform ${SPRING_MS}ms cubic-bezier(0.2, 0.9, 0.3, 1.2), background-color ${SPRING_MS}ms ease-out, opacity ${SPRING_MS}ms ease-out`)
      timer = setTimeout(() => { for (const node of [el, root.current, chrome.current]) if (node) node.style.transition = '' }, SPRING_MS)
    }

    const onStart = (e: TouchEvent) => {
      if (leaving) return
      if (e.touches.length !== 1) {
        // A second finger (a pinch) ends any close drag in progress.
        if (drag?.axis === 'y') settle(0, 0, 0)
        drag = null
        return
      }
      const t = e.touches[0]
      if (!t) return
      const video = e.target instanceof Element ? e.target.closest('video') : null
      const off = !!video && inVideoControls(t.clientY, video.getBoundingClientRect(), video.videoWidth, video.videoHeight, ios)
      clearTimeout(timer)
      drag = { x0: t.clientX, y0: t.clientY, axis: null, off, dx: 0, dy: 0, lastY: t.clientY, lastT: performance.now(), vy: 0 }
    }

    const onMove = (e: TouchEvent) => {
      if (!drag || drag.off || leaving) return
      const t = e.touches[0]
      if (!t) return
      if (drag.axis === null) drag.axis = lockAxis(t.clientX - drag.x0, t.clientY - drag.y0)
      if (drag.axis !== 'y') return
      e.preventDefault()
      const now = performance.now()
      if (now > drag.lastT) drag.vy = (t.clientY - drag.lastY) / (now - drag.lastT)
      drag.lastY = t.clientY
      drag.lastT = now
      // The item follows the finger freely; only the vertical part decides the close.
      drag.dx = t.clientX - drag.x0
      drag.dy = t.clientY - drag.y0
      paint(drag.dx, drag.dy)
    }

    const onEnd = () => {
      const d = drag
      drag = null
      if (!d || d.axis !== 'y' || leaving) return
      // A finger that stopped before letting go is no flick.
      const vy = performance.now() - d.lastT > 100 ? 0 : d.vy
      settle(d.dx, d.dy, vy)
    }

    const onCancel = () => {
      if (drag?.axis === 'y') settle(0, 0, 0)
      drag = null
    }

    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onCancel)
    return () => {
      clearTimeout(timer)
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onCancel)
    }
  }, [root, row, chrome])
}

function ViewerArrow({ side, hidden, label, onClick }: { side: 'prev' | 'next'; hidden: boolean; label: string; onClick: () => void }) {
  if (hidden) return <span />
  const Icon = side === 'prev' ? ChevronLeftIcon : ChevronRightIcon
  return (
    <button
      type="button" onClick={onClick} aria-label={label} data-testid={`viewer-${side}`}
      className={`pointer-events-auto flex h-12 w-12 items-center justify-center rounded-full bg-black/45 text-paper transition-colors hover:bg-black/70 ${side === 'next' ? 'ml-auto' : ''}`}
    >
      <Icon size={24} />
    </button>
  )
}
