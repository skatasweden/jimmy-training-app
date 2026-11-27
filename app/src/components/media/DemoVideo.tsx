/**
 * An exercise's demo clip, played like a clip in the feed: the full width of its box in its own
 * shape (the demo clips are 4:5), looped and muted, no control strip — a tap pauses or plays it.
 * The exercise image is its poster. Used wherever an exercise shows its video (the session
 * player's Teknik sheet, the exercise page, the builder's picker, a public program).
 */
export function DemoVideo({ src, poster, className = '', testId = 'demo-video' }: { src: string; poster?: string | null; className?: string; testId?: string }) {
  return (
    <video
      src={src}
      poster={poster ?? undefined}
      autoPlay
      muted
      loop
      playsInline
      preload="metadata"
      onClick={(ev) => {
        const v = ev.currentTarget
        if (v.paused) void v.play().catch(() => {})
        else v.pause()
      }}
      className={`block w-full rounded bg-ink [touch-action:manipulation] ${className}`}
      data-testid={testId}
    />
  )
}
