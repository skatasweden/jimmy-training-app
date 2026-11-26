/**
 * The feed's icons — drawn on the same 24px grid as the shell icons
 * (components/shell/icons.tsx). Decorative: the button around each carries the words.
 */
type IconProps = { size?: number; className?: string }

const STROKE = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
const SOLID = { ...STROKE, fill: 'currentColor' } as const
/** The paper colour, for a detail inside a solid shape (as in components/shell/icons.tsx). */
const PAPER = '#f6f5f1'

/**
 * Like ("pepp"): a flame — from the gym, not a social app's heart (app/DESIGN_SYSTEM.md "Icons").
 * Outlined with its inner flame; solid with the inner flame cut out in paper when you liked it.
 */
export function FlameIcon({ size = 24, filled = false, inner, className }: IconProps & { filled?: boolean; /** The inner flame's colour when solid (default paper). */ inner?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className} data-icon="flame" data-filled={filled ? 'true' : undefined}>
      <path {...(filled ? SOLID : STROKE)} d="M12 2.9c.9 3.3-.9 5.2-2.6 7C8 11.4 6.2 13.2 6.2 15.6a5.8 5.8 0 0 0 11.6 0c0-2.4-1-4.2-2.2-5.5-.3 1.3-1 2.2-2 2.6.3-3.4-.4-6.9-1.6-9.8Z" />
      <path {...STROKE} stroke={filled ? (inner ?? PAPER) : 'currentColor'} d="M12 21.2a2.4 2.4 0 0 1-2.4-2.4c0-1.5 1.2-2.4 2.4-3.7 1.2 1.3 2.4 2.2 2.4 3.7a2.4 2.4 0 0 1-2.4 2.4Z" />
    </svg>
  )
}

/** Comments: a square note-bubble with two lines of text — the 3px world, not a round chat bubble. */
export function CommentIcon({ size = 24, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className} data-icon="note">
      <path {...STROKE} d="M5.5 4.25h13a1.75 1.75 0 0 1 1.75 1.75v8.5a1.75 1.75 0 0 1-1.75 1.75h-7.6L6.6 19.9v-3.65H5.5A1.75 1.75 0 0 1 3.75 14.5V6A1.75 1.75 0 0 1 5.5 4.25Z" />
      <path {...STROKE} d="M7.75 8.6h8.5M7.75 12h5.2" />
    </svg>
  )
}

/** More (own post): three dots. */
export function MoreIcon({ size = 24, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <circle cx="5.5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="18.5" cy="12" r="1.7" />
    </svg>
  )
}

/** Send a comment: a paper plane. */
export function SendIcon({ size = 20, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d="M20.5 3.5 10 14M20.5 3.5 14 20.5l-4-6.5-6.5-4 17-6.5Z" />
    </svg>
  )
}

/** New post: a plus. */
export function PlusIcon({ size = 20, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true" className={className}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}
