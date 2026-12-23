import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CoachBlock, CoachStep, SnapshotRow } from '@/hooks/useSessions'
import { useExerciseName } from '@/hooks/useExerciseName'
import { formatClock, formatNumber } from '@/lib/coach'
import { effortParts, fmtSetLoad, fmtTarget } from '@/lib/prescription'
import { formatTitle, stepsInHand } from '@/lib/wod'
import { setForVariant, useVariant } from '@/lib/variant'
import type { WodClock } from './coach/useWodClock'
import type { WodView } from './coach/wodTimeline'
import { CheckIcon, ChevronDownIcon, MoreIcon, NextIcon, PauseIcon, PlayIcon, SoundOffIcon, SoundOnIcon } from './icons'

export interface WodActions {
  togglePause: () => void
  roundDone: () => void
  undoRound: () => void
  startNow: () => void
  /** End the clock and write the result. */
  finish: () => void
  menu: () => void
}

/** "Varv 2 av 5", "Omgång 2 av 3 · 4 varv" — where in the block the person is. '' when there is nothing to count. */
function whereLine(block: CoachBlock, v: WodView, t: ReturnType<typeof useTranslation>['t']): string {
  if (block.format?.format === 'amrap') {
    const done = t('workouts:wod.rounds', { count: v.roundsDone })
    return v.windows > 1 ? `${t('sessions:wod.windowOf', { n: v.window, total: v.windows })} · ${done}` : done
  }
  return (v.rounds ?? 1) > 1 ? t('sessions:coach.roundOf', { n: v.round, total: v.rounds }) : ''
}

/** What the big number is: "Gör dig redo", "Vila", "På tid" … */
function stageWord(block: CoachBlock, rows: SnapshotRow[], v: WodView, paused: boolean, t: ReturnType<typeof useTranslation>['t']): string {
  if (paused) return t('sessions:coach.paused')
  if (v.stage === 'lead') return t('sessions:wod.getReady')
  if (v.stage === 'rest') return t('sessions:coach.rest')
  return formatTitle(block.format!, rows, t as never)
}

/**
 * The clock of a block, full screen, readable from the floor: green while you work, sand while you
 * rest or count in. The time is as big as the phone allows, under it the movements of the round in
 * hand (they scroll if they are many), and one button for a wet thumb — "Varv klart", or "Klar"
 * when there is nothing more to count. An EMOM turns by itself and needs no button.
 */
export function WodScreen({ clock, steps, rows, sound, onToggleSound, onCollapse, actions }: {
  clock: WodClock
  steps: CoachStep[]
  rows: SnapshotRow[]
  sound: boolean
  onToggleSound: () => void
  onCollapse: () => void
  actions: WodActions
}) {
  const { t } = useTranslation(['sessions', 'workouts'])
  const { block, view: v } = clock
  if (!block || !v || v.stage === 'done') return null
  const format = block.format!
  const work = v.stage === 'work'
  const soft = work ? 'bg-paper/15 active:bg-paper/25' : 'bg-rest-ink/10 active:bg-rest-ink/20'
  const round = `flex h-12 w-12 items-center justify-center rounded-full ${soft} [touch-action:manipulation]`
  const solid = work ? 'bg-paper text-accent' : 'bg-rest-ink text-rest'
  const counts = format.format === 'amrap' || (format.format === 'for_time' && (v.rounds ?? 1) > 1)
  const lastRound = format.format === 'for_time' && v.round >= (v.rounds ?? 1)
  const last3 = !clock.paused && v.turnIn !== null && v.turnIn <= 3 && v.turnIn > 0
  const inHand = stepsInHand(block, steps, rows, v.steps, v.stage === 'lead' ? 0 : v.roundsDone)
  const where = whereLine(block, v, t)

  const main: ReactNode = v.stage === 'lead'
    ? <button type="button" onClick={actions.startNow} className={`h-16 min-w-0 flex-1 rounded-full text-[1.15rem] font-semibold active:scale-[0.98] ${solid} [touch-action:manipulation]`}>{t('sessions:wod.startNow')}</button>
    : work && format.format !== 'emom'
      ? (
        <button type="button" onClick={actions.roundDone} disabled={clock.paused} className={`flex h-16 min-w-0 flex-1 items-center justify-center gap-2 rounded-full text-[1.15rem] font-semibold transition-transform active:scale-[0.98] disabled:opacity-50 ${solid} [touch-action:manipulation]`} data-testid="wod-round-done">
          <CheckIcon size={24} />{counts && !lastRound ? t('sessions:wod.roundDone') : t('sessions:coach.done')}
        </button>
      )
      : null

  return (
    <div
      className={`fixed inset-0 z-[60] flex flex-col overflow-hidden px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-[calc(0.75rem+env(safe-area-inset-top))] transition-colors duration-500 ${work ? 'bg-accent text-paper' : 'bg-rest text-rest-ink'}`}
      role="dialog" aria-modal="true" aria-label={formatTitle(format, rows, t as never)} data-testid="wod-screen" data-stage={v.stage}
    >
      <div className="mx-auto flex w-full max-w-[520px] items-center justify-between">
        <button type="button" onClick={onCollapse} className={round} aria-label={t('sessions:coach.minimize')}><ChevronDownIcon /></button>
        <div className="flex items-center gap-2">
          <button type="button" onClick={onToggleSound} className={round} aria-label={sound ? t('sessions:coach.soundOn') : t('sessions:coach.soundOff')} aria-pressed={sound}>
            {sound ? <SoundOnIcon size={22} /> : <SoundOffIcon size={22} />}
          </button>
          <button type="button" onClick={actions.menu} className={round} aria-label={t('sessions:coach.menu')} data-testid="wod-menu"><MoreIcon size={22} /></button>
        </div>
      </div>

      <div className="mx-auto mt-[min(1rem,2dvh)] w-full max-w-[520px] shrink-0 text-center">
        <p className="font-display text-[1.35rem] font-semibold leading-[1.15]" data-testid="wod-stage">{stageWord(block, rows, v, clock.paused, t)}</p>
        <p className={`mt-1 font-display text-[clamp(4rem,min(24vw,17dvh),8.5rem)] font-medium leading-none tabular-nums ${last3 ? 'motion-safe:animate-beat' : ''}`} role="timer" aria-live="off" data-testid="wod-time">{formatClock(v.seconds)}</p>
        <div className="relative mx-auto mt-3 h-1.5 w-full max-w-[320px] overflow-hidden rounded-full" aria-hidden="true">
          <div className="absolute inset-0 bg-current opacity-20" />
          <div className="relative h-full rounded-full bg-current transition-[width] duration-200 ease-linear" style={{ width: `${v.progress * 100}%` }} />
        </div>
        <div className="mt-2 flex min-h-[44px] flex-wrap items-center justify-center gap-x-3">
          {where ? <span className="text-[1.1rem] font-semibold tabular-nums" data-testid="wod-where">{where}</span> : null}
          {format.format === 'for_time' && format.time_cap_s && work ? <span className="text-[0.95rem] tabular-nums opacity-75">{t('sessions:wod.capLeft', { time: formatClock(v.turnIn ?? 0) })}</span> : null}
          {counts && v.roundsDone > 0 && v.stage !== 'lead' ? <button type="button" onClick={actions.undoRound} className="min-h-[44px] px-1 text-[0.95rem] underline underline-offset-4 opacity-80 [touch-action:manipulation]">{t('sessions:wod.undoRound')}</button> : null}
        </div>
      </div>

      <div className="mx-auto mt-2 min-h-0 w-full max-w-[520px] flex-1 overflow-y-auto overflow-x-hidden overscroll-contain" data-testid="wod-moves">
        {!work ? <p className="mb-1 text-center text-[0.95rem] opacity-70">{t('sessions:coach.then')}</p> : null}
        <Moves steps={inHand} rows={rows} />
        {v.next.length > 0 ? <NextUp steps={v.next.map((i) => steps[i]).filter(Boolean)} /> : null}
      </div>

      <div className="mx-auto mt-3 flex w-full max-w-[520px] items-center justify-center gap-3">
        <button type="button" onClick={actions.togglePause} className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95 ${main ? soft : solid} [touch-action:manipulation]`} aria-label={clock.paused ? t('sessions:coach.resume') : t('sessions:coach.pause')}>
          {clock.paused ? <PlayIcon size={26} /> : <PauseIcon size={26} />}
        </button>
        {main}
      </div>
      {/* the way out is always here: it ends the clock and asks for the result */}
      <div className="mx-auto mt-2 flex w-full max-w-[520px] justify-center">
        <button type="button" onClick={actions.finish} className="flex min-h-[48px] min-w-0 max-w-full items-center gap-2 rounded-full px-4 text-[1rem] font-medium underline underline-offset-4 [touch-action:manipulation]" data-testid="wod-finish">
          <span className="truncate">{t('sessions:wod.endNow')}</span><NextIcon size={18} className="shrink-0" />
        </button>
      </div>
    </div>
  )
}

/** The movements in hand, one big line each: "15 Boxhopp", "10 Thruster · 43 kg", "5 Marklyft · 100 kg · RPE 8". */
function Moves({ steps, rows }: { steps: CoachStep[]; rows: SnapshotRow[] }) {
  const exName = useExerciseName()
  const variant = useVariant()
  const { t, i18n } = useTranslation(['sessions', 'workouts'])
  return (
    <ul className="m-0 flex min-h-full list-none flex-col justify-center gap-2.5 p-0 py-1">
      {steps.map((st) => {
        const set = setForVariant(st.set, variant)
        const load = set.load.kind === 'bodyweight' ? null : fmtSetLoad(set, t as never)
        // a share of the person's max: the kilos to load, not the sum to work out
        const kg = st.guide?.kg != null ? `${formatNumber(st.guide.kg, i18n.language)} kg` : null
        const more = [kg ?? load, ...effortParts({ sets: [set], tempo: rows.find((r) => r.position === st.position)?.prescription.tempo }, t as never)].filter(Boolean).join(' · ')
        return (
          <li key={st.index} className="text-center font-display text-[clamp(1.15rem,5.4vw,1.5rem)] font-semibold leading-[1.2] [overflow-wrap:anywhere]">
            <span className="tabular-nums">{fmtTarget(set, t as never)}</span> {exName(st.exercise)}
            {more ? <span className="font-body text-[0.82em] font-medium tabular-nums opacity-75"> · {more}</span> : null}
          </li>
        )
      })}
    </ul>
  )
}

function NextUp({ steps }: { steps: CoachStep[] }) {
  const exName = useExerciseName()
  const { t } = useTranslation(['sessions', 'workouts'])
  return <p className="pb-1 text-center text-[1rem] opacity-75">{t('sessions:coach.then')}: {steps.map((s) => exName(s.exercise)).join(' + ')}</p>
}

/** The block's clock, small: floats over the bottom of the session while it runs behind the list. Tapping it opens the full clock. */
export function WodDock({ clock, rows, onExpand, actions }: { clock: WodClock; rows: SnapshotRow[]; onExpand: () => void; actions: WodActions }) {
  const { t } = useTranslation(['sessions', 'workouts'])
  const { block, view: v } = clock
  if (!block || !v || v.stage === 'done') return null
  return (
    <div className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-50 mx-auto max-w-[536px] animate-rise" data-testid="wod-dock" data-stage={v.stage}>
      <div className="flex items-center gap-2 rounded-card bg-ink p-2 pl-4 text-paper shadow-dock">
        <button type="button" onClick={onExpand} className="min-w-0 flex-1 text-left [touch-action:manipulation]" aria-label={t('sessions:coach.expand')}>
          <span className="block font-display text-[1.9rem] font-medium leading-none tabular-nums" role="timer">{formatClock(v.seconds)}</span>
          <span className="mt-1 line-clamp-1 text-[0.85rem] leading-[1.3] text-paper/70">{[stageWord(block, rows, v, clock.paused, t), whereLine(block, v, t)].filter(Boolean).join(' · ')}</span>
        </button>
        <button type="button" onClick={actions.togglePause} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-paper/10 active:bg-paper/20 [touch-action:manipulation]" aria-label={clock.paused ? t('sessions:coach.resume') : t('sessions:coach.pause')}>
          {clock.paused ? <PlayIcon size={20} /> : <PauseIcon size={20} />}
        </button>
        <button type="button" onClick={actions.finish} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-paper/10 active:bg-paper/20 [touch-action:manipulation]" aria-label={t('sessions:wod.endNow')} data-testid="wod-dock-finish">
          <NextIcon size={20} />
        </button>
      </div>
    </div>
  )
}
