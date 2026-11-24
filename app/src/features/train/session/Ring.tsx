import type { ReactNode } from 'react'

/**
 * The clock ring: a quiet full circle with the part that has passed drawn over it, starting at
 * twelve o'clock. Colours come from `currentColor` (track at low opacity), so the ring takes the
 * colour of the phase it sits on. `children` is the face in the middle. `fit` is a CSS length the
 * ring may shrink to on a short screen (the drawing scales with it); without it the ring is `size` px.
 */
export function Ring({ size, stroke, progress, children, className = '', fit }: { size: number; stroke: number; progress: number; children?: ReactNode; className?: string; fit?: string }) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const shown = Math.min(1, Math.max(0, progress))
  return (
    <div className={`relative shrink-0 ${className}`} style={{ width: fit ?? size, height: fit ?? size }}>
      <svg viewBox={`0 0 ${size} ${size}`} className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeOpacity={0.16} strokeWidth={stroke} />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - shown)} style={{ transition: 'stroke-dashoffset 0.25s linear' }}
        />
      </svg>
      {children ? <div className="absolute inset-0 flex flex-col items-center justify-center">{children}</div> : null}
    </div>
  )
}
