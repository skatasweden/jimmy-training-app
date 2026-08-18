/**
 * Toggle chips — the replacement for a native `<select>` / multi-select when there are MORE than
 * four options (`Segmented` covers ≤4). Hairline chips on paper; the active chip is an ink fill.
 * Single-select (`value: T | null`, tapping the active chip clears when `allowEmpty`) or
 * multi-select (`values: T[]`). Wraps freely; ≥36px tall for fingers.
 */
const chipBase =
  'inline-flex items-center rounded border px-[0.85em] py-[0.45em] text-[0.85rem] font-medium leading-none transition-colors duration-[250ms] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 [touch-action:manipulation] min-h-[36px]'
const chipOn = 'bg-ink text-paper border-ink'
const chipOff = 'bg-transparent text-muted border-line hover:text-ink hover:border-ink'

export function ChipGroup<T extends string>({
  options,
  value,
  onChange,
  label,
  render,
  disabled,
  allowEmpty = true,
}: {
  options: readonly T[]
  value: T | null
  onChange: (v: T | null) => void
  label: string
  render: (v: T) => string
  disabled?: boolean
  allowEmpty?: boolean
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = value === o
        return (
          <button
            key={o}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onChange(on ? (allowEmpty ? null : o) : o)}
            className={`${chipBase} ${on ? chipOn : chipOff}`}
          >
            {render(o)}
          </button>
        )
      })}
    </div>
  )
}

export function ChipMultiGroup<T extends string>({
  options,
  values,
  onChange,
  label,
  render,
  disabled,
}: {
  options: readonly T[]
  values: readonly T[]
  onChange: (v: T[]) => void
  label: string
  render: (v: T) => string
  disabled?: boolean
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = values.includes(o)
        return (
          <button
            key={o}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onChange(on ? values.filter((v) => v !== o) : [...values, o])}
            className={`${chipBase} ${on ? chipOn : chipOff}`}
          >
            {render(o)}
          </button>
        )
      })}
    </div>
  )
}
