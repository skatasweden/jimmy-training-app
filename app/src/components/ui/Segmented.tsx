/**
 * Segmented control for ≤4 options instead of a native `<select>`: hairline frame, ink fill on the active segment. Four long options wrap onto a second line on a narrow screen instead of leaving it.
 * `size="lg"` is the phone's: full width, equal segments, 48px tall (DESIGN_SYSTEM: 48px minimum for anything tappable on the phone).
 * `tone="soft"` wears the soft cards' shapes instead of the hairline: a white pill track with the card's shadow and
 * round segments (the requirement profile's levels, Erik 2026-12-17 — so it matches the cards under it);
 * `tone="inset"` is the same inside a white card: a soft paper track.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  disabled,
  render,
  size = 'md',
  tone = 'line',
}: {
  options: readonly T[]
  value: T
  onChange: (v: T) => void
  label: string
  disabled?: boolean
  render: (v: T) => string
  size?: 'md' | 'lg'
  tone?: 'line' | 'soft' | 'inset'
}) {
  const lg = size === 'lg'
  const soft = tone !== 'line'
  const track = tone === 'soft' ? 'rounded-full bg-surface p-1 shadow-card' : tone === 'inset' ? 'rounded-full bg-paper-2 p-1' : 'rounded border border-line p-[2px]'
  const segment = soft ? 'rounded-full whitespace-nowrap' : 'rounded-sm'
  const lgPad = soft ? 'px-1' : 'px-2'
  return (
    <div role="group" aria-label={label} className={`${lg ? 'flex w-full' : 'inline-flex max-w-full'} flex-wrap ${track}`}>
      {options.map((o) => (
        <button
          key={o}
          type="button"
          onClick={() => onChange(o)}
          disabled={disabled}
          aria-pressed={value === o}
          className={`${segment} ${lg ? `min-h-[48px] min-w-0 flex-1 ${lgPad} text-[0.95rem]` : 'px-3 py-1 text-[0.85rem]'} font-medium transition-colors duration-[250ms] cursor-pointer disabled:cursor-not-allowed [touch-action:manipulation] ${
            value === o ? 'bg-ink text-paper' : 'text-muted hover:text-ink'
          }`}
        >
          {render(o)}
        </button>
      ))}
    </div>
  )
}
