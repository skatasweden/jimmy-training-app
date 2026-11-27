/**
 * Segmented control for ≤4 options instead of a native `<select>`: hairline frame, ink fill on the active segment. Four long options wrap onto a second line on a narrow screen instead of leaving it.
 * `size="lg"` is the phone's: full width, equal segments, 48px tall (DESIGN_SYSTEM: 48px minimum for anything tappable on the phone).
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  disabled,
  render,
  size = 'md',
}: {
  options: readonly T[]
  value: T
  onChange: (v: T) => void
  label: string
  disabled?: boolean
  render: (v: T) => string
  size?: 'md' | 'lg'
}) {
  const lg = size === 'lg'
  return (
    <div role="group" aria-label={label} className={`${lg ? 'flex w-full' : 'inline-flex max-w-full'} flex-wrap rounded border border-line p-[2px]`}>
      {options.map((o) => (
        <button
          key={o}
          type="button"
          onClick={() => onChange(o)}
          disabled={disabled}
          aria-pressed={value === o}
          className={`rounded-sm ${lg ? 'min-h-[48px] min-w-0 flex-1 px-2 text-[0.95rem]' : 'px-3 py-1 text-[0.85rem]'} font-medium transition-colors duration-[250ms] cursor-pointer disabled:cursor-not-allowed [touch-action:manipulation] ${
            value === o ? 'bg-ink text-paper' : 'text-muted hover:text-ink'
          }`}
        >
          {render(o)}
        </button>
      ))}
    </div>
  )
}
