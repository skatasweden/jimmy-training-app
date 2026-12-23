import { useTranslation } from 'react-i18next'
import type { CoachStep } from '@/hooks/useSessions'
import { formatClock, guideChips, levelWord, targetOnly, targetText } from '@/lib/coach'
import { ZoneBars } from '@/components/ui/ZoneBars'
import type { CoachClock } from './coach/useCoachClock'
import { keyOf } from './coach/flow'
import { ChevronDownIcon, CloseIcon, ForwardIcon, MoreIcon, NextIcon, PauseIcon, PlayIcon, SoundOffIcon, SoundOnIcon } from './icons'
import { Ring } from './Ring'
import { useExerciseName } from '@/hooks/useExerciseName'

/** What the clock is about, worked out by the player from the script. */
export interface ClockScene {
  /** The step being worked, or — during a rest — the step that comes next (null when the workout is over). */
  focus: CoachStep | null
  /** During a rest: what that step asks for, as its row says it ("5 × 90 kg"). */
  focusAsk: string
  /** Its name when it is a whole block with a clock ("AMRAP 12 min"); null = the exercise's own name. */
  focusLabel: string | null
  /** The rounds of the superset it is in, added ones included; 0 for a straight exercise. */
  rounds: number
  /** A rest that leads into a round of a superset: what is done there in one go — the names, and each with what it asks for. */
  nextRound: { names: string; asks: Array<{ key: string; name: string; ask: string }> } | null
  /** The steps of the block the clock is in, with which are done — the row of segments. */
  block: Array<{ step: CoachStep; done: boolean; current: boolean }>
  /** During work: the rest that follows (seconds; null = none prescribed), and the step after it. */
  restAfter: number | null
  after: CoachStep | null
  afterLabel: string | null
  /** During a rest: the next set is of the exercise that was just done (so its name need not be repeated). */
  sameExercise: boolean
}

/** "Set 3 av 12 · 30 s · Hårt" — `bare` leaves the load out (the clock already says the level word above the ring). */
function stepLine(step: CoachStep, rounds: number, t: ReturnType<typeof useTranslation>['t'], bare = false): string {
  const where = step.round !== null ? t('sessions:coach.roundOf', { n: step.round, total: rounds }) : t('sessions:coach.setOf', { n: step.set_number, total: step.set_count })
  return `${where} · ${bare ? targetOnly(step.set, t) : targetText(step.set, t)}`
}

/**
 * What the clock's buttons do — the player passes them through its tap guard (a double tap moves
 * one step), so nothing here talks to the clock directly except ±15 s.
 */
export interface ClockActions {
  /** Pause or resume (work or a count-down rest). */
  togglePause: () => void
  /** Rest: skip the rest of it. */
  skip: () => void
  /** Work: end the set now, saved with the time actually done. */
  endSet: () => void
  /** The rest of this exercise is skipped (what is done is kept) and the next one comes up. Always there. */
  next: () => void
  /** The one menu with every other way out. */
  menu: () => void
  /** "Nästa övning", "Hoppa över resten av supersetet", or "Till avslutet" on the last one. */
  nextLabel: string
}

/**
 * The clock, small: a dark bar that floats over the bottom of the session while a rest (or a
 * minimised work clock) runs. The time, what it is, what comes next; pause (work) or skip (rest),
 * +15 s for a rest, and "Nästa" — always. Tapping it opens the full clock.
 */
export function CoachDock({ clock, scene, onExpand, actions }: { clock: CoachClock; scene: ClockScene; onExpand: () => void; actions: ClockActions }) {
  const exName = useExerciseName()
  const { t } = useTranslation(['sessions', 'workouts'])
  const s = clock.state
  if (s.mode === 'idle') return null
  const work = s.mode === 'work'
  const countUp = s.endsAt === null
  return (
    <div className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-50 mx-auto max-w-[536px] animate-rise" data-testid="coach-dock" data-mode={s.mode}>
      <div className="flex items-center gap-2 rounded-card bg-ink p-2 pl-3 text-paper shadow-dock">
        <button type="button" onClick={onExpand} className="flex min-w-0 flex-1 items-center gap-3 text-left [touch-action:manipulation]" aria-label={t('sessions:coach.expand')}>
          <Ring size={52} stroke={5} progress={countUp ? 0 : clock.progress} className={work ? 'text-[#9cc9ab]' : 'text-rest'} />
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline gap-2">
              <span className="font-display text-[1.9rem] font-medium leading-none tabular-nums" role="timer">{formatClock(clock.seconds)}</span>
              <span className="text-[0.9rem] text-paper/70">{clock.paused ? t('sessions:coach.paused') : work ? levelWord(scene.focus?.guide, t) ?? t('sessions:coach.work') : t('sessions:coach.rest')}</span>
            </span>
            {/* two lines before anything is cut: "5 × 80 …" for "5 × 80 % av 1RM" reads as kilos */}
            <span className="mt-1 line-clamp-2 text-[0.85rem] leading-[1.3] text-paper/70">
              {work
                ? exName(scene.focus?.exercise)
                : scene.focus ? scene.focusLabel ? `${t('sessions:coach.then')}: ${scene.focusLabel}` : scene.nextRound ? `${t('sessions:coach.then')}: ${t('sessions:coach.roundOf', { n: scene.focus.round, total: scene.rounds })} · ${scene.nextRound.names}` : `${t('sessions:coach.then')}: ${scene.sameExercise && scene.focus.round === null ? t('sessions:coach.setN', { n: scene.focus.set_number }) : exName(scene.focus.exercise)} · ${scene.focusAsk}` : t('sessions:coach.last')}
            </span>
          </span>
        </button>
        {/* below 360px there is no room for it beside the time and "Vila" — +15 s is one tap away on the full clock */}
        {!work && !countUp ? (
          <button type="button" onClick={() => clock.add(15)} className="hidden h-12 shrink-0 items-center rounded-full bg-paper/10 px-2 text-[0.9rem] font-medium tabular-nums active:bg-paper/20 min-[360px]:flex [touch-action:manipulation]">{t('sessions:coach.plus15')}</button>
        ) : null}
        {work ? (
          <button type="button" onClick={actions.togglePause} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-paper/10 active:bg-paper/20 [touch-action:manipulation]" aria-label={clock.paused ? t('sessions:coach.resume') : t('sessions:coach.pause')}>
            {clock.paused ? <PlayIcon size={20} /> : <PauseIcon size={20} />}
          </button>
        ) : (
          <button type="button" onClick={actions.skip} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-paper text-ink active:scale-95 [touch-action:manipulation]" aria-label={countUp ? t('sessions:coach.closeRest') : t('sessions:coach.skipRest')}>
            {countUp ? <CloseIcon size={20} /> : <ForwardIcon size={20} />}
          </button>
        )}
        <button type="button" onClick={actions.next} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-paper/10 active:bg-paper/20 [touch-action:manipulation]" aria-label={actions.nextLabel} data-testid="dock-next">
          <NextIcon size={20} />
        </button>
      </div>
    </div>
  )
}

/** The space between the parts of the full-screen clock: 24px on a tall phone, less on a short one — the ring, the gaps and the time all give way before anything leaves the screen. */
const GAP = 'mt-[min(1.5rem,2.8dvh)]'

/**
 * The clock, full screen — what you look at across the room. The whole screen is the phase:
 * green while you work, warm sand while you rest. One big ring with the time, the exercise and
 * what this bout asks for, a segment per bout of the block, and "Sedan" — what the clock hands
 * over to: the next bout's ask when it is the same exercise (also across rows: warm-up →
 * intervals → cool-down of one run), the exercise's name when it is another one. Work can be paused or ended early; a rest can be shortened, lengthened or skipped.
 * "Nästa övning" sits under the buttons in every phase, the menu (every other way out) top right.
 *
 * A zone set says how hard instead of "Kör": the phase word is its level word ("Lätt", "Hårt")
 * with the zone bars, and the person's own targets sit under it as chips. During a rest the chips
 * of the set that comes next sit under its line.
 */
export function CoachScreen({ clock, scene, sound, onToggleSound, onCollapse, actions }: {
  clock: CoachClock
  scene: ClockScene
  sound: boolean
  onToggleSound: () => void
  onCollapse: () => void
  actions: ClockActions
}) {
  const exName = useExerciseName()
  const { t, i18n } = useTranslation(['sessions', 'workouts'])
  const s = clock.state
  if (s.mode === 'idle') return null
  const work = s.mode === 'work'
  const countUp = s.endsAt === null
  const level = work ? levelWord(scene.focus?.guide, t) : null
  const zone = work ? scene.focus?.guide?.zone ?? null : null
  const chips = guideChips(scene.focus, t, i18n.language)
  const chip = `rounded-chip px-2.5 py-1.5 text-[0.9rem] font-medium leading-none ${work ? 'bg-paper/15' : 'bg-rest-ink/10'}`
  const chipRow = chips.length > 0 ? (
    <div className="mt-3 flex max-w-full flex-wrap justify-center gap-1.5 tabular-nums" data-testid="clock-targets">
      {chips.map((c) => <span key={c} className={chip}>{c}</span>)}
    </div>
  ) : null
  const last3 = !countUp && !clock.paused && clock.seconds <= 3 && clock.seconds > 0
  const soft = work ? 'bg-paper/15 active:bg-paper/25' : 'bg-rest-ink/10 active:bg-rest-ink/20'
  const round = `flex h-12 w-12 items-center justify-center rounded-full ${soft} [touch-action:manipulation]`

  return (
    <div
      className={`fixed inset-0 z-[60] flex flex-col px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-[calc(0.75rem+env(safe-area-inset-top))] transition-colors duration-500 ${work ? 'bg-accent text-paper' : 'bg-rest text-rest-ink'}`}
      role="dialog" aria-modal="true" aria-label={work ? t('sessions:coach.work') : t('sessions:coach.rest')} data-testid="coach-screen" data-mode={s.mode}
    >
      <div className="mx-auto flex w-full max-w-[520px] items-center justify-between">
        <button type="button" onClick={onCollapse} className={round} aria-label={t('sessions:coach.minimize')}><ChevronDownIcon /></button>
        <div className="flex items-center gap-2">
          <button type="button" onClick={onToggleSound} className={round} aria-label={sound ? t('sessions:coach.soundOn') : t('sessions:coach.soundOff')} aria-pressed={sound}>
            {sound ? <SoundOnIcon size={22} /> : <SoundOffIcon size={22} />}
          </button>
          <button type="button" onClick={actions.menu} className={round} aria-label={t('sessions:coach.menu')} data-testid="clock-menu"><MoreIcon size={22} /></button>
        </div>
      </div>

      <div className="mx-auto flex min-h-0 w-full max-w-[520px] flex-1 flex-col items-center justify-center text-center">
        <p className="flex items-center justify-center gap-2.5 font-display text-[1.6rem] font-semibold leading-none" data-testid="clock-phase">
          {zone && !clock.paused ? <ZoneBars zone={zone} size={22} /> : null}
          {clock.paused ? t('sessions:coach.paused') : work ? level ?? t('sessions:coach.work') : t('sessions:coach.rest')}
        </p>
        {work ? chipRow : null}
        <Ring size={264} stroke={14} fit="min(264px, 32dvh)" progress={countUp ? 0 : clock.progress} className={`${work && chipRow ? 'mt-4' : GAP} ${last3 ? 'motion-safe:animate-beat' : ''}`}>
          <span className="font-display text-[clamp(3rem,10dvh,5rem)] font-medium leading-none tabular-nums" role="timer" aria-live="off">{formatClock(clock.seconds)}</span>
        </Ring>
        {scene.focus ? (
          <div className={`${GAP} min-w-0 max-w-full`}>
            {!work ? <p className="text-[0.95rem] opacity-70">{t('sessions:coach.then')}</p> : null}
            <p className="truncate font-display text-[1.7rem] font-semibold leading-[1.15]">{scene.focusLabel ?? (scene.nextRound ? t('sessions:coach.roundOf', { n: scene.focus.round, total: scene.rounds }) : exName(scene.focus.exercise))}</p>
            {/* the load is left out only while the level word is on screen above the ring — paused, the line says it */}
            {scene.focusLabel ? null : scene.nextRound ? (
              // a line per exercise: the name gives way, never the numbers (only a load written as words may be too long to keep)
              <div className={`mt-1 tabular-nums opacity-80 ${scene.nextRound.asks.length > 3 ? 'text-[0.9rem] leading-[1.25]' : 'text-[1.05rem] leading-[1.35]'}`} data-testid="clock-round">
                {scene.nextRound.asks.map((a) => (
                  <p key={a.key} className="flex justify-center gap-1.5">
                    <span className="min-w-0 truncate">{a.name}</span><span className={a.ask.length <= 24 ? 'shrink-0' : 'min-w-0 truncate'}>{a.ask}</span>
                  </p>
                ))}
              </div>
            ) : <p className="mt-1 text-[1.05rem] tabular-nums opacity-80">{stepLine(scene.focus, scene.rounds, t, !!level && !clock.paused)}</p>}
            {/* a round of several exercises says each one's kilos in its lines above */}
            {!work && !scene.nextRound ? chipRow : null}
          </div>
        ) : <p className={`${GAP} text-[1.05rem] opacity-80`}>{t('sessions:coach.last')}</p>}

        {scene.block.length > 1 ? (
          <div className={`${GAP} flex w-full max-w-[320px] gap-1.5 [@media(max-height:600px)]:hidden`} aria-hidden="true">
            {scene.block.map((b) => (
              <span key={keyOf(b.step)} className={`h-2 flex-1 rounded-full ${b.done ? 'bg-current' : b.current ? 'bg-current opacity-60' : 'bg-current opacity-20'}`} />
            ))}
          </div>
        ) : null}

        {work ? (
          <p className="mt-[min(1.25rem,2.4dvh)] text-[1rem] opacity-80">
            {scene.after
              ? `${t('sessions:coach.then')}: ${scene.restAfter ? t('sessions:coach.thenRest', { time: formatClock(scene.restAfter) }) : scene.focus && scene.after.exercise.id === scene.focus.exercise.id ? targetText(scene.after.set, t) : scene.afterLabel ?? exName(scene.after.exercise)}`
              : t('sessions:coach.last')}
          </p>
        ) : null}
      </div>

      <div className="mx-auto flex w-full max-w-[520px] items-center justify-center gap-3">
        {work ? (
          <>
            <button type="button" onClick={actions.togglePause} className="flex h-[72px] w-[72px] items-center justify-center rounded-full bg-paper text-accent transition-transform active:scale-95 [touch-action:manipulation]" aria-label={clock.paused ? t('sessions:coach.resume') : t('sessions:coach.pause')}>
              {clock.paused ? <PlayIcon size={30} /> : <PauseIcon size={30} />}
            </button>
            <button type="button" onClick={actions.endSet} className={`flex h-14 items-center rounded-full px-6 text-[1rem] font-medium ${soft} [touch-action:manipulation]`}>{t('sessions:coach.finishEarly')}</button>
          </>
        ) : (
          <>
            {/* three in a row at 320px: the side pills are tighter and the icon steps aside, so "Hoppa över" is never cut */}
            {!countUp ? <button type="button" onClick={() => clock.add(-15)} className={`flex h-14 shrink-0 items-center whitespace-nowrap rounded-full px-3 text-[1rem] font-medium tabular-nums min-[360px]:px-5 ${soft} [touch-action:manipulation]`}>{t('sessions:coach.minus15')}</button> : null}
            <button type="button" onClick={actions.skip} className="flex h-[60px] min-w-0 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-rest-ink px-2 text-[1.05rem] font-semibold text-rest transition-transform active:scale-[0.98] min-[360px]:px-4 [touch-action:manipulation]">
              <ForwardIcon size={20} className={`shrink-0 ${countUp ? '' : 'hidden min-[360px]:block'}`} />{countUp ? t('sessions:coach.ready') : t('sessions:coach.skipSet')}
            </button>
            {!countUp ? <button type="button" onClick={() => clock.add(15)} className={`flex h-14 shrink-0 items-center whitespace-nowrap rounded-full px-3 text-[1rem] font-medium tabular-nums min-[360px]:px-5 ${soft} [touch-action:manipulation]`}>{t('sessions:coach.plus15')}</button> : null}
          </>
        )}
      </div>
      {/* "Nästa" is always on the clock: the rest of this exercise is skipped, what is done is kept */}
      <div className="mx-auto mt-2 flex w-full max-w-[520px] justify-center">
        <button type="button" onClick={actions.next} className="flex min-h-[48px] min-w-0 max-w-full items-center gap-2 rounded-full px-4 text-[1rem] font-medium underline decoration-current/40 underline-offset-4 [touch-action:manipulation]" data-testid="clock-next">
          <span className="min-w-0 leading-[1.2]">{actions.nextLabel}</span><NextIcon size={18} className="shrink-0" />
        </button>
      </div>
    </div>
  )
}
