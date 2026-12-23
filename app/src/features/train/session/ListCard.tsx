import { useTranslation } from 'react-i18next'
import type { SnapshotRow } from '@/hooks/useSessions'
import { useExerciseImages } from '@/hooks/useExercises'
import { askText, loggedText } from '@/lib/coach'
import { breakAfterSlash } from '@/lib/text'
import { setForVariant, useVariant } from '@/lib/variant'
import { useExerciseName } from '@/hooks/useExerciseName'
import { QUIET } from '@/components/soft/soft'
import { ASK, CardHead, NAME, SESSION_CARD } from './CardHead'
import { CheckIcon, ChevronRightIcon, ClockIcon } from './icons'
import { RestRow, type Rests } from './RestRow'
import type { SetSlot } from './SetFields'

/** From how many exercises of one set each in a row they are one list instead of a card each. */
export const LIST_MIN = 4

/** Many small things after each other, one set of each — a warm-up: one card, a line per exercise, and one button for all of them. */
export function ListCard({ cardRef, orgId, title, items, breaks, clockStep, onOpen, onAll, onMenu }: {
  cardRef?: (el: HTMLLIElement | null) => void
  orgId: string
  title: string
  items: Array<{ row: SnapshotRow; slot: SetSlot }>
  /** The rests after them, when the plan gives any. */
  breaks: Rests
  clockStep: string | null
  onOpen: (key: string) => void
  /** Everything that is left was done as it is written. */
  onAll: () => void
  onMenu: () => void
}) {
  const exName = useExerciseName()
  const { t, i18n } = useTranslation(['sessions', 'workouts'])
  const variant = useVariant()
  const images = useExerciseImages(orgId).data
  const answered = items.filter((x) => x.slot.log).length
  const complete = answered === items.length && items.some((x) => x.slot.log!.outcome !== 'skipped')
  return (
    <li ref={cardRef} className={SESSION_CARD} data-testid="list-card" data-complete={complete}>
      <CardHead title={title} done={complete} onMenu={onMenu} count={t('sessions:view.count', { done: answered, total: items.length })} />
      <p className={`px-5 ${ASK}`}>{t('sessions:view.exercises', { count: items.length })}</p>
      <ul className="m-0 list-none divide-y divide-line-soft px-5 pb-1 pt-2">
        {items.map(({ row, slot }) => {
          const done = !!slot.log && slot.log.outcome !== 'skipped'
          const kg = !slot.log ? slot.step?.guide?.kg : null
          const amount = slot.log?.outcome === 'skipped' ? t('sessions:coach.skipped')
            : (done && loggedText(slot.log!, t, i18n.language)) || (kg ? askText({ ...setForVariant(slot.planned!, variant), load: { kind: 'kg', value: kg } }, t) : askText(slot.planned ? setForVariant(slot.planned, variant) : null, t))
          return (
            <li key={slot.key}>
              <button type="button" onClick={() => onOpen(slot.key)} aria-haspopup="dialog" className="-mx-2 flex min-h-[60px] w-[calc(100%+1rem)] items-center gap-3 rounded-control px-2 py-2 text-left active:bg-paper [touch-action:manipulation]" data-testid="set-row" data-logged={!!slot.log}>
                {images?.[row.exercise_id] ? <img src={images[row.exercise_id]} alt="" loading="lazy" decoding="async" className="h-[55px] w-[44px] shrink-0 rounded-chip bg-paper-2 object-cover" /> : null}
                <span className="min-w-0 flex-1">
                  <span className={`block ${NAME} font-display text-[1.12rem] font-medium leading-[1.2] ${slot.log ? 'text-muted' : 'text-ink'}`}>{breakAfterSlash(exName(row.exercise))}</span>
                  {row.swapped_from ? <span className="block text-[0.85rem] text-muted" data-testid="swapped-from">{t('sessions:player.swappedFrom', { name: exName(row.swapped_from) })}</span> : null}
                  <span className="mt-0.5 block text-[0.95rem] leading-[1.3] tabular-nums text-muted">{amount}</span>
                </span>
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${done ? 'bg-accent text-paper' : slot.key === clockStep ? 'text-accent' : 'text-faint'}`}>
                  {done ? <><CheckIcon size={17} className="animate-pop" /><span className="sr-only">{t('sessions:view.logged')}</span></> : slot.key === clockStep ? <ClockIcon size={18} /> : <ChevronRightIcon size={18} />}
                </span>
              </button>
              {slot.step && breaks.after(slot.step) ? <div className="-mx-3 pb-2"><RestRow step={slot.step} rests={breaks} /></div> : null}
            </li>
          )
        })}
      </ul>
      {answered < items.length ? <div className="px-5 pb-5 pt-2"><button type="button" onClick={onAll} className={`${QUIET} w-full`}>{t('sessions:view.listAll')}</button></div> : <div className="h-3" />}
    </li>
  )
}
