import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SessionMedia } from '@/hooks/useSessions'
import { breakAfterSlash } from '@/lib/text'
import { ChevronLeftIcon, ChevronRightIcon, PlayIcon } from '../icons'
import { MediaViewer } from './MediaViewer'

/**
 * The images and videos of a session as a swipeable row, one at a time (the record in Historik).
 * An image fills a square frame (the feed post shape); a video shows its poster with OUR play
 * button. A media item that sits on an exercise carries that exercise's name under it. Dots show
 * where you are when there are several.
 *
 * Tapping a slide — an image, or a video's play button — opens it full screen (MediaViewer: the
 * whole item on black, whatever its shape; the video plays there). The gallery itself never plays
 * a video inline, so it never shows native controls (Chromium sized those to the part of a slide
 * that was in view when they were created — a 16–20px sliver for a slide outside the scroller).
 *
 * Every slide loads at once (≤ 10 per session): `loading="lazy"` kept the first image, the one in
 * view, waiting ~2 s behind the posters. The frame is paper while an image loads, ink while a
 * video's poster does. A video fills the square like an image does (object-cover, so a 16:9 clip
 * sits evenly next to the photos); the full-screen viewer shows the whole frame (contain).
 *
 * In the feed (`flush`) the frame takes the first item's shape, as Instagram does: a landscape photo
 * shows wide (down to 1.91:1), a portrait one tall (up to 4:5); every slide of the post shares that
 * frame. Without a known pixel size (older uploads) the frame is the square. A later slide whose
 * shape is far from the frame's (`fitsWhole` — a tall phone photo after a wide one) is NOT cut to a
 * strip: it shows whole (contain) on the frame's paper (ink for a video), so its subject is never
 * lost. Close shapes still fill the frame (cover), as before.
 *
 * In the feed a double tap on a slide likes the post (`onDoubleTap`, as Instagram's do): a tap then
 * waits DOUBLE_TAP_MS for a second one before it opens the viewer, so the two never both happen.
 * Without `onDoubleTap` (Historik) a tap opens the viewer at once.
 *
 * The phone swipes. A mouse cannot (the row hides its scrollbar and a plain wheel scrolls the
 * page), so the dots are buttons, and where the pointer can hover there are prev/next arrows on
 * the frame.
 */
/** Instagram's limits: no wider than 1.91:1, no taller than 4:5. */
const FRAME_MIN = 4 / 5
const FRAME_MAX = 1.91

/** width / height of the feed frame for a post whose first item is `m`; 1 (square) when unknown. */
export function frameRatio(m: Pick<SessionMedia, 'width' | 'height'>): number {
  if (!m.width || !m.height) return 1
  const r = m.width / m.height
  return Math.round(Math.min(FRAME_MAX, Math.max(FRAME_MIN, r)) * 1000) / 1000
}

/** How long a first tap waits for a second before it counts as a single tap (opens the viewer). */
export const DOUBLE_TAP_MS = 280

/** Past this many times wider or taller than the frame, cover would cut away too much of a slide. */
const CONTAIN_PAST = 1.5

/** Should slide `m` show whole (contain) in a frame of `frame` (width / height)? False when its size is unknown. */
export function fitsWhole(m: Pick<SessionMedia, 'width' | 'height'>, frame: number): boolean {
  if (!m.width || !m.height) return false
  const r = m.width / m.height
  return Math.max(r / frame, frame / r) > CONTAIN_PAST
}

export function SessionMediaGallery({ media, exerciseNames, flush = false, onDoubleTap }: {
  media: SessionMedia[]
  exerciseNames: Record<string, string>
  /** Inside a feed card: edge to edge, square corners (the card rounds them), no outer margin. */
  flush?: boolean
  /** A double tap on a slide (the feed: like the post). A single tap then waits to open the viewer. */
  onDoubleTap?: () => void
}) {
  const { t } = useTranslation('sessions')
  const row = useRef<HTMLUListElement>(null)
  const [index, setIndex] = useState(0)
  const [open, setOpen] = useState<number | null>(null)
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (pending.current) clearTimeout(pending.current) }, [])

  /** A tap on slide `i`: the viewer, or — when a second tap follows quickly — the double tap. */
  const tap = (i: number) => {
    if (!onDoubleTap) { setOpen(i); return }
    if (pending.current) {
      clearTimeout(pending.current)
      pending.current = null
      onDoubleTap()
      return
    }
    pending.current = setTimeout(() => { pending.current = null; setOpen(i) }, DOUBLE_TAP_MS)
  }
  if (media.length === 0) return null
  const ratio = flush ? frameRatio(media[0]!) : 1
  const frame = ratio === 1 ? 'aspect-square' : ''
  const frameStyle = ratio === 1 ? undefined : { aspectRatio: String(ratio) }

  const onScroll = () => {
    const el = row.current
    if (!el || el.clientWidth === 0) return
    const next = Math.round(el.scrollLeft / el.clientWidth)
    if (next !== index) setIndex(next)
  }

  const goTo = (i: number) => {
    const el = row.current
    if (!el) return
    const next = Math.max(0, Math.min(media.length - 1, i))
    // jsdom has no scrollTo on elements; the scroll event then moves the index as a swipe would.
    if (typeof el.scrollTo === 'function') el.scrollTo({ left: next * el.clientWidth, behavior: 'smooth' })
    else setIndex(next)
  }

  return (
    <section className={flush ? '' : 'mt-5 max-w-[560px]'} aria-label={t('media.title')} data-testid="media-gallery">
      <div className="relative">
        <ul ref={row} onScroll={onScroll} className={`m-0 flex list-none snap-x snap-mandatory gap-0 overflow-x-auto overflow-y-hidden overscroll-x-contain p-0 [scrollbar-width:none] ${flush ? '' : 'rounded-control'}`}>
          {media.map((m, i) => {
            const fit = flush && fitsWhole(m, ratio) ? 'object-contain' : 'object-cover'
            return (
            <li key={m.id} className="w-full shrink-0 snap-center" data-testid="gallery-item" data-kind={m.kind}>
              <div className={`relative ${frame} w-full overflow-hidden ${m.kind === 'video' ? 'bg-ink' : 'bg-paper-2'}`} style={frameStyle} data-testid="gallery-frame">
                {m.kind === 'image'
                  ? (m.url ? (
                      <button
                        type="button" onClick={() => tap(i)} aria-label={t('media.viewer.openImage')} data-testid="gallery-open"
                        className="block h-full w-full cursor-zoom-in [touch-action:manipulation]"
                      >
                        <img src={m.url} alt="" className={`h-full w-full ${fit}`} decoding="async" data-fit={fit} />
                      </button>
                    ) : null)
                  : (m.url ? (
                      <>
                        <video
                          src={m.url} poster={m.poster_url ?? undefined} playsInline preload="metadata" tabIndex={-1}
                          className={`h-full w-full ${fit}`} data-fit={fit}
                        />
                        <button
                          type="button" onClick={() => tap(i)} aria-label={t('media.play')} data-testid="gallery-play"
                          className="absolute inset-0 flex items-center justify-center [touch-action:manipulation]"
                        >
                          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-ink/60 text-paper shadow-card transition-transform duration-150 active:scale-95">
                            <PlayIcon size={30} className="translate-x-[2px]" />
                          </span>
                        </button>
                      </>
                    ) : null)}
              </div>
              {m.exercise_id && exerciseNames[m.exercise_id] ? (
                <p className={`mt-2 text-[0.85rem] text-muted ${flush ? 'px-4' : 'px-1'}`}>{breakAfterSlash(exerciseNames[m.exercise_id]!)}</p>
              ) : null}
            </li>
            )
          })}
        </ul>
        {media.length > 1 ? (
          // Over the square frame only (not the caption under it), so the arrows sit at its middle.
          <div className={`pointer-events-none absolute inset-x-0 top-0 hidden ${frame} items-center justify-between px-3 [@media(hover:hover)_and_(pointer:fine)]:flex`} style={frameStyle}>
            <GalleryArrow side="prev" hidden={index === 0} label={t('media.prev')} onClick={() => goTo(index - 1)} />
            <GalleryArrow side="next" hidden={index >= media.length - 1} label={t('media.next')} onClick={() => goTo(index + 1)} />
          </div>
        ) : null}
      </div>
      {media.length > 1 ? (
        <div className="mt-1 flex justify-center" data-testid="gallery-dots">
          {media.map((m, i) => (
            <button
              key={m.id} type="button" onClick={() => goTo(i)}
              aria-label={t('media.showN', { n: i + 1, total: media.length })} aria-current={i === index ? 'true' : undefined}
              className="group flex h-6 w-4 items-center justify-center [touch-action:manipulation]"
            >
              <span className={`h-1.5 w-1.5 rounded-full transition-colors ${i === index ? 'bg-ink' : 'bg-paper-3 group-hover:bg-muted'}`} />
            </button>
          ))}
        </div>
      ) : null}
      {open !== null ? <MediaViewer media={media} start={open} exerciseNames={exerciseNames} onClose={() => setOpen(null)} /> : null}
    </section>
  )
}

/** A prev/next arrow on the frame — only where the pointer can hover (a mouse); the phone swipes. */
function GalleryArrow({ side, hidden, label, onClick }: { side: 'prev' | 'next'; hidden: boolean; label: string; onClick: () => void }) {
  if (hidden) return <span />
  const Icon = side === 'prev' ? ChevronLeftIcon : ChevronRightIcon
  return (
    <button
      type="button" onClick={onClick} aria-label={label} data-testid={`gallery-${side}`}
      className={`pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full border border-line bg-paper/90 text-ink shadow-card transition-colors hover:border-ink ${side === 'next' ? 'ml-auto' : ''}`}
    >
      <Icon size={20} />
    </button>
  )
}
