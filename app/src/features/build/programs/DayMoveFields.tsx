import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WEEKDAYS, type DayDraft } from '@/lib/program-days'
import { NumberInput } from '@/components/ui/NumberInput'
import { Pills } from '@/components/ui/Pills'

type Cell = { week_number: number; weekday: number }
const WEEKDAY_KEYS = WEEKDAYS.map(String) as unknown as readonly ('1' | '2' | '3' | '4' | '5' | '6' | '7')[]

/**
 * Where a weekly day sits: the week (a number, committed on blur, 1..lengthWeeks) and the weekday
 * (pills). A move puts the day in the LAST slot of the new cell. Shared by the phone's day sheet
 * and the studio's day panel. Keyed by the day by its callers, so the week text starts fresh.
 */
export function DayMoveFields({ draft, lengthWeeks, onMoveToCell }: { draft: DayDraft; lengthWeeks: number; onMoveToCell: (c: Cell) => void }) {
  const { t } = useTranslation('programs')
  const [weekText, setWeekText] = useState(String(draft.week_number ?? 1))
  const week = draft.week_number ?? 1
  const weekday = draft.weekday ?? 1

  function commitWeek(raw: string) {
    const n = Math.round(Number(raw.trim()))
    if (!Number.isFinite(n) || n < 1 || n > lengthWeeks) {
      setWeekText(String(week))
      return
    }
    setWeekText(String(n))
    if (n !== week) onMoveToCell({ week_number: n, weekday })
  }

  return (
    <div className="grid gap-5 md:grid-cols-[120px_1fr]">
      <div className="block">
        <label htmlFor={`day-${draft.key}-week`} className="mb-2 block text-[0.95rem] font-medium text-ink">{t('programs:days.week')}</label>
        <NumberInput id={`day-${draft.key}-week`} mode="numeric" maxLength={2} value={weekText} onChange={(e) => setWeekText(e.target.value)} onBlur={(e) => commitWeek(e.target.value)} />
      </div>
      <div className="block">
        <span className="mb-2 block text-[0.95rem] font-medium text-ink">{t('programs:days.weekday')}</span>
        <Pills
          options={WEEKDAY_KEYS}
          value={String(weekday) as (typeof WEEKDAY_KEYS)[number]}
          onChange={(v) => { if (v) onMoveToCell({ week_number: week, weekday: Number(v) }) }}
          label={t('programs:days.weekday')}
          render={(v) => t(`programs:weekdayShort.${v}`)}
        />
      </div>
    </div>
  )
}
