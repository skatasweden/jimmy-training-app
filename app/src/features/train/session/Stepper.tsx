import { useTranslation } from 'react-i18next'
import { formatNumber } from '@/lib/coach'
import { parseNum } from '@/lib/session'
import { MinusIcon, PlusIcon } from './icons'

/**
 * One value of a set: minus on the left edge, plus on the right, and between them a big number you
 * can type with what it is written under it — a row that holds at any phone width. The number is
 * a text field with the right keypad (`decimal` for kilos, `numeric` otherwise), far above 16px so
 * the phone never zooms; the buttons are 52px so a sweaty thumb hits them. A value nobody has
 * given yet (kilos against "80 % of 1RM" when the max is unknown) is a faint dash, not a hole.
 */
export function Stepper({ label, value, onChange, step, max, decimal = false }: {
  label: string
  value: string
  onChange: (next: string) => void
  step: number
  max: number
  decimal?: boolean
}) {
  const { t, i18n } = useTranslation('sessions')
  function nudge(dir: 1 | -1) {
    const current = parseNum(value) ?? 0
    // land on the step grid: 61 kg + → 62,5, then 65
    const next = dir === 1 ? Math.floor(current / step + 1e-9) * step + step : Math.ceil(current / step - 1e-9) * step - step
    onChange(formatNumber(Math.min(max, Math.max(0, next)), i18n.language))
  }
  const round = 'flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full bg-paper-2 text-ink transition-transform duration-150 active:scale-90 active:bg-paper-3 [touch-action:manipulation]'
  return (
    <div className="flex items-center gap-2">
      <button type="button" onClick={() => nudge(-1)} className={round} aria-label={t('coach.less', { what: label })}><MinusIcon /></button>
      <label className="flex min-w-0 flex-1 cursor-text flex-col items-center rounded-control py-1 focus-within:bg-accent-tint">
        <input
          type="text"
          inputMode={decimal ? 'decimal' : 'numeric'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={(e) => e.target.select()}
          aria-label={label}
          placeholder="–"
          className="h-[40px] w-full min-w-0 bg-transparent text-center font-display text-[2.1rem] font-medium leading-none tabular-nums text-ink outline-none placeholder:text-faint"
        />
        <span className="text-[0.82rem] leading-none text-muted">{label}</span>
      </label>
      <button type="button" onClick={() => nudge(1)} className={round} aria-label={t('coach.more', { what: label })}><PlusIcon /></button>
    </div>
  )
}
