/**
 * The ONE image primitive for covers (slice 3b, spec D8). `thumb` = a 3:2 tile for list rows —
 * the image, or a quiet paper-3 placeholder with the first letter of the name so lists stay
 * uniform before any upload. `card` = full-width 3:2 on top of a feed card, placeholder like
 * `thumb` so the feed stays uniform. `hero` = full-width 3:2 under a page title — renders NOTHING
 * without an image (never a placeholder hero). Decorative: alt="" (the name is always adjacent text).
 */
export function CoverImage({ url, name, variant, className = '' }: { url: string | null | undefined; name: string; variant: 'thumb' | 'card' | 'hero'; className?: string }) {
  if (variant === 'hero') {
    if (!url) return null
    return (
      <div className={`aspect-[3/2] w-full overflow-hidden rounded border border-line bg-paper-3 ${className}`} data-testid="cover-hero">
        <img src={url} alt="" className="h-full w-full object-cover" decoding="async" />
      </div>
    )
  }
  const initial = (name.trim()[0] ?? '·').toUpperCase()
  if (variant === 'card') {
    return (
      <div className={`aspect-[3/2] w-full overflow-hidden rounded border border-line bg-paper-3 ${className}`} data-testid="cover-card" aria-hidden="true">
        {url ? (
          <img src={url} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" />
        ) : (
          <span className="flex h-full w-full items-center justify-center font-display text-[3rem] leading-none text-faint">{initial}</span>
        )}
      </div>
    )
  }
  return (
    <div className={`aspect-[3/2] w-[72px] shrink-0 overflow-hidden rounded border border-line bg-paper-3 md:w-[96px] ${className}`} data-testid="cover-thumb" aria-hidden="true">
      {url ? (
        <img src={url} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" />
      ) : (
        <span className="flex h-full w-full items-center justify-center font-display text-[1.5rem] leading-none text-faint">{initial}</span>
      )}
    </div>
  )
}
