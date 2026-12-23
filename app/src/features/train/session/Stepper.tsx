import type { CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '@/lib/coach'
import { parseNum } from '@/lib/session'
import { MinusIcon, PlusIcon } from './icons'

/**
 * One value of a set: minus on the left edge, plus on the right, and between them a big number you
 * can type — a row that holds at any phone width. The number is a text field with the right keypad
 * (`decimal` for kilos, `numeric` otherwise), far above 16px so the phone never zooms; the buttons are
 * large so a sweaty thumb hits them. A value nobody has given yet (kilos against "80 % of 1RM" when
 * the max is unknown) is a faint dash, not a hole.
 *
 * `big`: the value has a white card of its own with its name on top (a set with one or two values).
 * Without it the name stands under the number, for several values in one card.
 */
export function Stepper({ label, value, onChange, step, max, decimal = false, big = false, name = label }: {
  label: string
  value: string
  onChange: (next: string) => void
  step: number
  max: number
  decimal?: boolean
  big?: boolean
  /** What a screen reader calls it, when `label` alone could be one of two. */
  name?: string
}) {
  const { t, i18n } = useTranslation('sessions')
  function nudge(dir: 1 | -1) {
    const current = parseNum(value) ?? 0
    // land on the step grid: 61 kg + → 62,5, then 65
    const next = dir === 1 ? Math.floor(current / step + 1e-9) * step + step : Math.ceil(current / step - 1e-9) * step - step
    onChange(formatNumber(Math.min(max, Math.max(0, next)), i18n.language))
  }
  const round = `flex shrink-0 items-center justify-center rounded-full text-ink transition-transform duration-150 active:scale-90 active:bg-paper-3 [touch-action:manipulation] ${big ? 'h-[68px] w-[68px] bg-paper' : 'h-[56px] w-[56px] bg-paper-2'}`
  /** As large as the screen has room for: "122,5" is wider than "5". */
  const fit: CSSProperties | undefined = big ? { fontSize: `min(3.7rem, calc((min(100vw, 35rem) - 13.75rem) / ${(Math.max(2, value.length) * 0.58).toFixed(2)}))` } : undefined
  const field = (
    <label className={`flex min-w-0 flex-1 cursor-text flex-col items-center rounded-control focus-within:bg-accent-tint ${big ? 'py-2' : 'py-1'}`}>
      <input
        type="text"
        inputMode={decimal ? 'decimal' : 'numeric'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={(e) => e.target.select()}
        aria-label={name}
        placeholder="–"
        enterKeyHint="done"
        style={fit}
        className={`w-full min-w-0 bg-transparent text-center font-display leading-none tabular-nums text-ink outline-none placeholder:text-faint ${big ? 'h-[60px] font-semibold tracking-[-0.03em]' : 'h-[40px] text-[2.1rem] font-medium'}`}
      />
      {big ? null : <span className="text-[0.88rem] leading-none text-muted">{label}</span>}
    </label>
  )
  const row = (
    <div className="flex items-center gap-2">
      <button type="button" onClick={() => nudge(-1)} className={round} aria-label={t('coach.less', { what: name })}><MinusIcon size={big ? 28 : 24} /></button>
      {field}
      <button type="button" onClick={() => nudge(1)} className={round} aria-label={t('coach.more', { what: name })}><PlusIcon size={big ? 28 : 24} /></button>
    </div>
  )
  if (!big) return row
  return (
    <div className="rounded-card bg-surface px-3 pb-4 pt-3.5 shadow-card">
      <p className="mb-1.5 text-center text-[0.95rem] text-muted" aria-hidden="true">{label}</p>
      {row}
    </div>
  )
}
