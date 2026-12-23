import { useTranslation } from 'react-i18next'
import type { CoachStep } from '@/hooks/useSessions'
import { formatClock } from '@/lib/coach'
import { keyOf } from './coach/flow'
import { ClockIcon, PlayIcon } from './icons'

/** The rests of the session, for the cards: how long after a set, and the one that runs. */
export interface Rests {
  /** Seconds after a set. null = none is written, or nothing comes after it. */
  after: (st: CoachStep) => number | null
  /** The set whose rest the clock is counting down, by its key, and what is left of it. */
  running: string | null
  left: number
  onTap: (st: CoachStep, seconds: number) => void
}

/**
 * The rest after a set, where it is taken: under the set's row. One tap starts it, whether the set is
 * saved or not. While it runs it counts down here too, and a tap shows the clock large. Nothing is
 * drawn when no rest is written.
 */
export function RestRow({ step, rests }: { step: CoachStep | null; rests: Rests }) {
  const { t } = useTranslation('sessions')
  const seconds = step && rests.after(step)
  if (!step || !seconds) return null
  const running = rests.running === keyOf(step)
  const time = formatClock(running ? rests.left : seconds)
  return (
    // 36px to look at, 44px to hit
    <button
      type="button" onClick={() => rests.onTap(step, seconds)} data-testid="rest-row" data-running={running}
      aria-label={running ? `${t('coach.rest')} ${time}, ${t('coach.expand')}` : t('view.startRest', { time })}
      className={`relative mt-1.5 flex h-9 w-full items-center gap-3 rounded-control pl-4 pr-3 text-left text-rest-ink transition-colors duration-150 before:absolute before:inset-x-0 before:-inset-y-1 before:content-[''] [touch-action:manipulation] ${running ? 'bg-rest' : 'active:bg-rest/60'}`}
    >
      <span className="min-w-[3rem] shrink-0 text-[0.95rem]">{t('coach.rest')}</span>
      <span className={`min-w-0 flex-1 font-display tabular-nums leading-none ${running ? 'text-[1.22rem] font-semibold' : 'text-[1.08rem] font-medium'}`}>{time}</span>
      <span className="flex w-[34px] shrink-0 justify-center"><span className={`flex h-7 w-7 items-center justify-center rounded-full ${running ? '' : 'bg-rest'}`}>{running ? <ClockIcon size={20} /> : <PlayIcon size={15} />}</span></span>
    </button>
  )
}
