/** Segmented control for ≤4 options instead of a native `<select>`: hairline frame, ink fill on the active segment. Four long options wrap onto a second line on a narrow screen instead of leaving it. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  disabled,
  render,
}: {
  options: readonly T[]
  value: T
  onChange: (v: T) => void
  label: string
  disabled?: boolean
  render: (v: T) => string
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full flex-wrap rounded border border-line p-[2px]">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          onClick={() => onChange(o)}
          disabled={disabled}
          aria-pressed={value === o}
          className={`rounded-sm px-3 py-1 text-[0.85rem] font-medium transition-colors duration-[250ms] cursor-pointer disabled:cursor-not-allowed [touch-action:manipulation] ${
            value === o ? 'bg-ink text-paper' : 'text-muted hover:text-ink'
          }`}
        >
          {render(o)}
        </button>
      ))}
    </div>
  )
}
