import { useTranslation } from 'react-i18next'
import type { PlanItem } from '@/hooks/useAssignments'
import { formatShortDate, itemMeta, itemName } from '@/lib/schedule'
import { Badge } from '@/components/ui/Badge'
import { CoverImage } from '@/components/media/CoverImage'
import { useContentName } from '@/hooks/useContentName'

/** One queue item's row content (shared by the list rows, the sortable rows and the NÄSTA card meta). */
export function PlanItemRow({ item }: { item: PlanItem }) {
  const { t, i18n } = useTranslation('assignments')
  const names = useContentName()
  const meta = itemMeta(item, t)
  return (
    <div className="flex items-start gap-3 text-left">
      {item.workout ? <CoverImage variant="thumb" url={item.workout.cover_url} name={names.workout(item.workout)} /> : null}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[1.05rem] leading-[1.3] text-ink">{itemName(item, t, names)}</span>
          {!item.workout ? <Badge variant="faint">{t('day.rest')}</Badge> : null}
          {item.is_optional ? <Badge variant="faint">{t('day.optional')}</Badge> : null}
        </div>
        {item.scheduled_date ? (
          <p className="mt-1 font-mono text-[0.78rem] uppercase tracking-[0.04em] text-faint">{formatShortDate(item.scheduled_date, i18n.language)}</p>
        ) : null}
        {meta ? <p className="mt-1 font-mono text-[0.8rem] tracking-[0.02em] text-faint">{meta}</p> : null}
        {item.notes ? <p className="mt-2 text-[0.9rem] leading-[1.55] text-muted whitespace-pre-line">{item.notes}</p> : null}
      </div>
    </div>
  )
}
