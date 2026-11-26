/**
 * A person's round picture (DESIGN_SYSTEM.md "The phone": circles are for people). Their photo when
 * they have one (drawn over the initial, which shows while it loads); otherwise their initial in
 * Bricolage on the one green — never a grey hole.
 * Decorative by default: the name next to it says who it is.
 */
export function Avatar({ name, url, size = 44, label }: { name: string; url: string | null | undefined; size?: number; label?: string }) {
  const initial = (name.trim()[0] ?? '?').toUpperCase()
  const a11y = label ? { role: 'img' as const, 'aria-label': label } : { 'aria-hidden': true as const }
  return (
    <span
      {...a11y}
      data-testid="avatar"
      className="relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-accent font-display font-semibold leading-none text-paper"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
    >
      {initial}
      {/* over the initial, so the circle never shows an empty green while the photo loads */}
      {url ? <img src={url} alt="" className="absolute inset-0 h-full w-full object-cover" loading="lazy" decoding="async" /> : null}
    </span>
  )
}
