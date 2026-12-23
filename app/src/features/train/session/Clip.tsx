import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { useExerciseMediaUrls } from '@/hooks/useExercises'

/** true = something lies over the page (a set's module, the full clock, a sheet): its clips stand still. */
export const ClipsCovered = createContext(false)

const lessMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/**
 * The demo clip of an exercise in its own shape (4:5), looped and without sound. A session holds one
 * per exercise and they are all on the page at once, so a clip plays only while it can be seen: in the
 * window, and with nothing over the page. A tap stops it, another starts it (not in a button, where
 * the tap belongs to the button). An exercise with a picture only shows the picture; one with neither
 * renders `none` — never an empty box.
 */
export function ExerciseClip({ orgId, exerciseId, className = '', tappable = true, none = null }: {
  orgId: string
  exerciseId: string
  className?: string
  tappable?: boolean
  none?: React.ReactNode
}) {
  const { data } = useExerciseMediaUrls(orgId, exerciseId)
  const shape = `block aspect-[4/5] w-full bg-paper-2 object-cover ${className}`
  if (data?.video) return <Clip src={data.video} poster={data.image} className={shape} tappable={tappable} />
  if (data?.image) return <img src={data.image} alt="" decoding="async" className={shape} data-testid="exercise-image" />
  return none
}

function Clip({ src, poster, className, tappable }: { src: string; poster: string | null; className: string; tappable: boolean }) {
  const covered = useContext(ClipsCovered)
  const video = useRef<HTMLVideoElement>(null)
  /** Stopped by the person: it stays so when it comes back into view. */
  const stopped = useRef(lessMotion())
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined')

  useEffect(() => {
    if (!video.current || typeof IntersectionObserver === 'undefined') return
    const watch = new IntersectionObserver(([entry]) => setSeen(entry.isIntersecting), { threshold: 0.25 })
    watch.observe(video.current)
    return () => watch.disconnect()
  }, [])
  useEffect(() => {
    const v = video.current
    if (!v) return
    if (seen && !covered && !stopped.current) void v.play()?.catch(() => {})
    else v.pause()
  }, [seen, covered, src])

  const toggle = () => {
    const v = video.current
    if (!v) return
    stopped.current = !v.paused
    if (v.paused) void v.play()?.catch(() => {})
    else v.pause()
  }
  return (
    <video
      ref={video} src={src} poster={poster ?? undefined} muted loop playsInline preload="metadata"
      onClick={tappable ? toggle : undefined} className={`${className} [touch-action:manipulation]`} data-testid="exercise-video"
    />
  )
}
