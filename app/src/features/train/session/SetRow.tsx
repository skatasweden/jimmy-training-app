import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckIcon, ChevronRightIcon, ClockIcon } from './icons'

/** What a row says, in parts that are never split over two lines ("3 × 60 kg" + "3 × 80 kg"). */
export interface RowPart { key: string; name?: string; text: string }

/**
 * One line of a card in the session: a set, a round, a result. Nothing to press on it but the line
 * itself, which opens the set alone (SetModule). Logged, it is green with what was done.
 */
export function SetRow({ label, repeats = false, parts, state, onOpen, testId = 'set-row' }: {
  label: string
  /** The row above has the same label (a round in two parts): it is said once. */
  repeats?: boolean
  parts: RowPart[]
  state: 'open' | 'running' | 'done' | 'skipped'
  onOpen: () => void
  testId?: string
}) {
  const { t } = useTranslation('sessions')
  const done = state === 'done'
  return (
    <button
      type="button" onClick={onOpen} aria-haspopup="dialog" data-testid={testId} data-logged={done || state === 'skipped'} data-state={state}
      className={`flex min-h-[60px] w-full items-center gap-3 rounded-control py-2 pl-4 pr-3 text-left transition-transform duration-150 active:scale-[0.985] [touch-action:manipulation] ${done ? 'bg-accent-tint' : 'bg-paper'}`}
    >
      <span className={`min-w-[2.75rem] shrink-0 text-[0.95rem] tabular-nums text-muted ${repeats ? 'opacity-0' : ''}`}>{label}</span>
      <span className={`min-w-0 flex-1 font-display leading-[1.25] tabular-nums ${parts.length > 1 ? 'text-[1.08rem]' : 'text-[1.22rem]'} ${done ? 'font-semibold text-ink' : 'font-medium text-muted'}`}>
        {state === 'skipped' ? <span className="font-body text-[0.95rem] font-normal text-muted">{t('coach.skipped')}</span> : parts.map((p, i) => (
          <Fragment key={p.key}>
            {i > 0 && !p.name ? ' + ' : ''}
            <span className={p.name ? 'block' : ''}>{p.name ? <span className="font-body text-[0.95rem] font-normal">{p.name} </span> : null}<span className={p.text.length <= 20 ? 'whitespace-nowrap' : ''}>{p.text}</span></span>
          </Fragment>
        ))}
      </span>
      <span className={`flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full ${done ? 'bg-accent text-paper' : state === 'running' ? 'bg-accent-tint text-accent' : 'text-faint'}`}>
        {done ? <><CheckIcon size={20} className="animate-pop" /><span className="sr-only">{t('view.logged')}</span></> : state === 'running' ? <ClockIcon size={20} /> : <ChevronRightIcon size={20} />}
      </span>
    </button>
  )
}

/** The rows of a card, under everything else in it. */
export const ROWS = 'm-0 grid list-none gap-1.5 px-3 pb-3.5 pt-3'
