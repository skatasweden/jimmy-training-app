import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { chained, formatClock, formatDuration, setKey } from '@/lib/coach'
import { supersetLabels } from '@/lib/prescription'
import { sessionTitle } from '@/lib/session'
import {
  useAbandonSession, useCompleteSession, useLogSet, useRecordVerdict, useSession,
  type ActualSetInput, type CoachStep, type Session, type SetLogInput, type SnapshotRow,
} from '@/hooks/useSessions'
import { buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Sheet } from '@/components/ui/Sheet'
import { SessionRecord } from '@/features/sessions/SessionRecord'
import { FavoriteStar } from '@/features/train/favorites/FavoriteStar'
import { primeCues, setSoundOn, soundOn } from './coach/cues'
import { useCoachClock, useWakeLock } from './coach/useCoachClock'
import { CoachDock, CoachScreen, type ClockScene } from './CoachClockView'
import { PRIMARY, QUIET } from '@/components/soft/soft'
import { ExerciseCard, type SetSlot } from './ExerciseCard'
import { ExerciseDetail } from './ExerciseDetail'
import { FinishSheet } from './FinishSheet'
import { SessionMediaPicker } from './media/SessionMediaPicker'
import { CloseIcon, MoreIcon, SoundOffIcon, SoundOnIcon } from './icons'
import { useExerciseName } from '@/hooks/useExerciseName'
import { useContentName } from '@/hooks/useContentName'

/**
 * `/train/session/:sessionId` — one URL, two states: a session in progress is the player, any
 * other session is its read-only record.
 */
export function SessionPage() {
  const { sessionId = '' } = useParams<{ sessionId: string }>()
  const { t } = useTranslation(['sessions', 'common'])
  const names = useContentName()
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const q = useSession(orgId, sessionId)

  if (q.isLoading) return <p className="mt-6 text-[0.9rem] text-muted">{t('common:loading')}</p>
  if (!q.data) {
    return (
      <div className="mt-6">
        <EmptyState text={t('sessions:session.notFound')} action={<Link to={href('/train')} className={buttonClass({ variant: 'ghost' })}>{t('common:nav.today')}</Link>} />
      </div>
    )
  }
  if (q.data.status !== 'in_progress') {
    return (
      <div className="mt-4">
        <Link to={href('/train/history')} className="link-arrow inline-flex min-h-[44px] items-center">{t('sessions:history.title')}</Link>
        <div className="mt-4"><SessionRecord session={q.data} /></div>
      </div>
    )
  }
  return <Player orgId={orgId} session={q.data} />
}

type Overlay = null | { kind: 'finish' } | { kind: 'menu' } | { kind: 'technique'; row: SnapshotRow }

/**
 * The player: the session as the coach script the server computed (`session.coach`), one set at a
 * time. It takes over the whole screen — the app's menus are for between sessions.
 *
 * The set in hand is the first one not yet ticked, in script order (so a superset alternates by
 * itself), unless the athlete tapped another one. Ticking a set writes it at once and starts the
 * rest the script gives it; a timed set runs on the clock, which ticks it off when it runs out;
 * timed sets hand over to each other without a tap, so an interval workout plays by itself. When
 * the last set is ticked the finish sheet opens.
 */
function Player({ orgId, session: s }: { orgId: string; session: Session }) {
  const exName = useExerciseName()
  const { t } = useTranslation(['sessions', 'workouts', 'common'])
  const names = useContentName()
  const href = useOrgHref()
  const navigate = useNavigate()
  const logSet = useLogSet(orgId, s.id)
  const verdict = useRecordVerdict(orgId, s.id)
  const complete = useCompleteSession(orgId, s.id)
  const abandon = useAbandonSession(orgId)
  const [picked, setPicked] = useState<string | null>(null)
  /** Extra sets added to a row but not ticked yet. */
  const [extras, setExtras] = useState<Record<number, number>>({})
  const [expanded, setExpanded] = useState(false)
  const [overlay, setOverlay] = useState<Overlay>(null)
  const [confirmAbandon, setConfirmAbandon] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sound, setSound] = useState(soundOn)
  /** What the athlete set on the steppers before starting a clock (kilos on a timed carry, say). */
  const clockValues = useRef<Record<number, ActualSetInput>>({})
  const cards = useRef<Record<number, HTMLLIElement | null>>({})

  const steps = s.coach.steps
  const rows = s.snapshot.rows
  const labels = supersetLabels(rows.map((r) => r.superset_group))
  const logged = useMemo(() => new Map(s.logs.map((l) => [setKey(l.position, l.set_number), l])), [s.logs])
  const isLogged = (st: CoachStep) => logged.has(setKey(st.position, st.set_number))
  const firstOpen = steps.find((st) => !isLogged(st)) ?? null
  const activeKey = picked ?? (firstOpen ? setKey(firstOpen.position, firstOpen.set_number) : null)
  const doneSteps = steps.filter(isLogged).length
  const allDone = steps.length > 0 && doneSteps === steps.length

  const slotsOf = (row: SnapshotRow): SetSlot[] => {
    const planned = row.prescription.sets ?? []
    const highest = Math.max(0, ...s.logs.filter((l) => l.position === row.position).map((l) => l.set_number))
    const count = Math.max(planned.length, highest) + (extras[row.position] ?? 0)
    return Array.from({ length: count }, (_, i) => {
      const n = i + 1
      const key = setKey(row.position, n)
      return { key, position: row.position, setNumber: n, planned: planned[i] ?? null, log: logged.get(key) ?? null, step: steps.find((st) => st.position === row.position && st.set_number === n) ?? null }
    })
  }
  const activePosition = activeKey ? Number(activeKey.split(':')[0]) : null

  /** The next set to do once `done` is ticked: the first open one after it, else the first open one at all. */
  const nextOpenAfter = (done: CoachStep): CoachStep | null => {
    const open = (st: CoachStep) => st.index !== done.index && !isLogged(st)
    return steps.slice(done.index + 1).find(open) ?? steps.find(open) ?? null
  }

  const clock = useCoachClock(s.id, {
    onWorkEnd: (index, worked) => {
      const step = steps[index]
      if (!step) return
      write(step.position, step.set_number, { ...(clockValues.current[index] ?? {}), time_s: worked })
      proceed(step)
    },
    onRestEnd: (index) => handOver(index),
  })
  useWakeLock()

  // The player owns the screen: nothing behind it scrolls.
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])

  // The card in hand comes into view by itself (a superset jumps between two cards).
  const firstPaint = useRef(true)
  useEffect(() => {
    if (firstPaint.current) { firstPaint.current = false; return }
    if (activePosition === null) return
    cards.current[activePosition]?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [activeKey, activePosition])

  function write(position: number, setNumber: number, input: SetLogInput | null) {
    setError(null)
    logSet.mutate({ position, setNumber, input }, { onError: () => setError(t('sessions:errors.generic')) })
  }

  function startWork(step: CoachStep, seconds: number, values?: ActualSetInput) {
    primeCues()
    if (values) clockValues.current[step.index] = values
    setPicked(null)
    setExpanded(true)
    clock.startWork(step.index, seconds)
  }

  /** A set was just ticked: rest as the script says, or go straight on. */
  function proceed(done: CoachStep) {
    const next = nextOpenAfter(done)
    if (!next) {
      clock.stop()
      setExpanded(false)
      setOverlay({ kind: 'finish' })
      return
    }
    if (done.rest_after_s === 0) {
      if (chained(done, next)) startWork(next, next.work_s ?? 0)
      else { clock.stop(); setExpanded(false) }
      return
    }
    clock.startRest(done.index, done.rest_after_s)
  }

  /** A rest is over (or skipped): after timed work the next timed set starts by itself, anything else waits for the athlete. */
  function handOver(index: number) {
    const done = steps[index]
    const next = done ? nextOpenAfter(done) : null
    if (done && next && chained(done, next)) startWork(next, next.work_s ?? 0)
    else { clock.stop(); setExpanded(false) }
  }

  function onLog(slot: SetSlot, values: ActualSetInput) {
    primeCues()
    const fresh = !slot.log
    write(slot.position, slot.setNumber, values)
    setPicked(null)
    if (!fresh) return
    if (slot.step) { proceed(slot.step); return }
    // an extra set: it is no longer waiting, and it rests like the row's other sets
    setExtras((e) => ({ ...e, [slot.position]: Math.max(0, (e[slot.position] ?? 0) - 1) }))
    const row = rows.find((r) => r.position === slot.position)
    const anchor = [...steps].reverse().find((st) => st.position === slot.position)
    if (anchor && firstOpen) clock.startRest(anchor.index, row?.prescription.rest_s ?? null)
  }

  function onSkip(slot: SetSlot) {
    setPicked(null)
    if (!slot.planned && !slot.log) {
      setExtras((e) => ({ ...e, [slot.position]: Math.max(0, (e[slot.position] ?? 0) - 1) }))
      return
    }
    write(slot.position, slot.setNumber, { skipped: true })
    if (slot.step && !nextOpenAfter(slot.step)) setOverlay({ kind: 'finish' })
  }

  function onAddSet(row: SnapshotRow) {
    const next = slotsOf(row).length + 1
    setExtras((e) => ({ ...e, [row.position]: (e[row.position] ?? 0) + 1 }))
    setPicked(setKey(row.position, next))
  }

  async function onSkipExercise(row: SnapshotRow) {
    setError(null)
    setPicked(null)
    try { await verdict.mutateAsync({ position: row.position, verdict: { outcome: 'skipped' } }) } catch { setError(t('sessions:errors.generic')) }
  }

  async function onComplete(input: { rpe_session: number | null; athlete_notes: string | null; description?: string | null }) {
    setError(null)
    try {
      await complete.mutateAsync(input)
      clock.stop()
      navigate(href('/train'))
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'generic'
      setOverlay(null)
      setError(t(`sessions:errors.${['not_in_progress', 'invalid_transition'].includes(code) ? code : 'generic'}`))
    }
  }

  async function onAbandon() {
    setError(null)
    try {
      await abandon.mutateAsync(s.id)
      clock.stop()
      navigate(href('/train'))
    } catch { setOverlay(null); setError(t('sessions:errors.generic')) }
  }

  function toggleSound() {
    const next = !sound
    setSoundOn(next)
    setSound(next)
    if (next) primeCues()
  }

  // What the clock is about right now.
  const cs = clock.state
  const anchor = cs.mode === 'idle' ? null : steps[cs.step] ?? null
  let scene: ClockScene = { focus: null, block: [], restAfter: null, after: null, sameExercise: false }
  if (cs.mode !== 'idle' && anchor) {
    const after = nextOpenAfter(anchor)
    const focus = cs.mode === 'work' ? anchor : after
    const of = focus ?? anchor
    scene = {
      focus,
      block: steps.filter((st) => st.position === of.position || (of.group !== null && st.group === of.group)).map((st) => ({ step: st, done: isLogged(st), current: st.index === of.index })),
      restAfter: cs.mode === 'work' ? anchor.rest_after_s : null,
      after: cs.mode === 'work' ? after : null,
      sameExercise: cs.mode === 'rest' && !!after && after.position === anchor.position,
    }
  }
  const clockOn = cs.mode !== 'idle' && !!anchor
  // the length the workout's maker gave it, else the script's estimate — the same number Idag shows
  const minutes = s.workout.est_duration_min ?? (s.coach.totals.estimated_s > 0 ? Math.max(1, Math.round(s.coach.totals.estimated_s / 60)) : null)
  const skipRest = () => { if (cs.mode === 'rest') handOver(cs.step) }

  return (
    <div className="fixed inset-0 z-[45] overflow-y-auto overflow-x-hidden overscroll-contain bg-paper" data-testid="player">
      <header className="sticky top-0 z-10 bg-paper/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[560px] items-center gap-2 px-3 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))]">
          <Link to={href('/train')} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-ink active:bg-paper-2 [touch-action:manipulation]" aria-label={t('sessions:coach.leave')}><CloseIcon /></Link>
          <div className="min-w-0 flex-1 text-center">
            <h1 className="truncate font-display text-[1.1rem] font-semibold leading-[1.2] tracking-[-0.01em]">{sessionTitle(s, t, names)}</h1>
            <p className="text-[0.8rem] tabular-nums text-muted"><Elapsed since={s.started_at} /> · {t('sessions:coach.setsProgress', { done: doneSteps, total: steps.length })}</p>
          </div>
          <button type="button" onClick={() => { setConfirmAbandon(false); setOverlay({ kind: 'menu' }) }} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-ink active:bg-paper-2 [touch-action:manipulation]" aria-label={t('sessions:coach.menu')}><MoreIcon /></button>
        </div>
        <div className="h-1 bg-paper-3" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={doneSteps}>
          <div className="h-full rounded-r-full bg-accent transition-[width] duration-500 ease-out" style={{ width: `${steps.length ? (doneSteps / steps.length) * 100 : 0}%` }} />
        </div>
      </header>

      <main className={`mx-auto max-w-[560px] px-4 pt-4 ${clockOn ? 'pb-40' : 'pb-[calc(2rem+env(safe-area-inset-bottom))]'}`}>
        <section className="mb-4 px-1">
          {s.workout_cover_url ? (
            <div className="mb-4 aspect-[16/9] w-full overflow-hidden rounded-card bg-paper-3 shadow-card" data-testid="cover-hero">
              <img src={s.workout_cover_url} alt="" className="h-full w-full object-cover" decoding="async" />
            </div>
          ) : null}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[0.9rem] text-muted">
                {[s.program ? names.program(s.program) : null, s.day?.label && s.day.label !== s.workout.name ? names.workout(s.workout) : null, minutes ? t('sessions:coach.about', { time: formatDuration(minutes * 60, t) }) : null].filter(Boolean).join(' · ')}
              </p>
              {s.snapshot.day?.notes ? <p className="mt-2 text-[0.95rem] leading-[1.55] text-ink whitespace-pre-line">{s.snapshot.day.notes}</p> : null}
              {s.snapshot.workout.description ? <p className="mt-2 text-[0.95rem] leading-[1.55] text-muted whitespace-pre-line">{s.snapshot.workout.description}</p> : null}
            </div>
            {s.workout_id ? <FavoriteStar orgId={orgId} workoutId={s.workout_id} onError={() => setError(t('sessions:errors.generic'))} /> : null}
          </div>
        </section>

        {error ? <p role="alert" className="mb-3 rounded-control bg-danger/10 px-4 py-3 text-[0.95rem] text-danger">{error}</p> : null}

        <ul className="m-0 list-none space-y-3 p-0">
          {rows.map((row, i) => (
              <ExerciseCard
                key={row.position} cardRef={(el) => { cards.current[row.position] = el }}
                number={i + 1} row={row} label={labels[i]} slots={slotsOf(row)} logs={s.logs} previous={s.previous?.[row.exercise_id] ?? null} activeKey={activeKey} open={activePosition === row.position}
                clockStep={cs.mode === 'work' ? cs.step : null} onShowClock={() => setExpanded(true)}
                onPick={(key) => setPicked(key === activeKey && picked ? null : key)}
                onLog={onLog} onSkip={onSkip}
                onUnlog={(slot) => write(slot.position, slot.setNumber, null)}
                onStartClock={(slot, seconds, values) => { if (slot.step) startWork(slot.step, seconds, values); else onLog(slot, values) }}
                onAddSet={() => onAddSet(row)}
                onSkipExercise={() => void onSkipExercise(row)}
                onTechnique={() => setOverlay({ kind: 'technique', row })}
              />
          ))}
        </ul>

        <div className="mt-6">
          <button type="button" onClick={() => setOverlay({ kind: 'finish' })} className={allDone ? PRIMARY : 'flex min-h-[56px] w-full items-center justify-center rounded-full bg-paper-2 px-6 text-[1.05rem] font-medium text-ink active:bg-paper-3 [touch-action:manipulation]'}>{t('sessions:actions.complete')}</button>
        </div>
      </main>

      {clockOn && !expanded ? <CoachDock clock={clock} scene={scene} onExpand={() => setExpanded(true)} onSkip={skipRest} /> : null}
      {clockOn && expanded ? <CoachScreen clock={clock} scene={scene} sound={sound} onToggleSound={toggleSound} onCollapse={() => setExpanded(false)} onSkip={skipRest} /> : null}

      {overlay?.kind === 'finish' ? <FinishSheet orgId={orgId} session={s} allDone={allDone} pending={complete.isPending} onClose={() => setOverlay(null)} onComplete={(input) => void onComplete(input)} /> : null}
      {overlay?.kind === 'technique' ? (
        <Sheet label={exName(overlay.row.exercise)} closeLabel={t('sessions:actions.close')} onClose={() => setOverlay(null)}>
          <div className="pt-4"><ExerciseDetail orgId={orgId} exerciseId={overlay.row.exercise_id} /></div>
          <div className="mt-6 border-t border-line-soft pt-5" data-testid="exercise-media">
            <p className="mb-1 text-[0.95rem] font-medium text-ink">{t('sessions:media.addToExercise')}</p>
            <p className="mb-3 text-[0.85rem] text-muted">{t('sessions:media.addToExerciseHint')}</p>
            <SessionMediaPicker orgId={orgId} session={s} exerciseId={overlay.row.exercise_id} />
          </div>
        </Sheet>
      ) : null}
      {overlay?.kind === 'menu' ? (
        <Sheet label={sessionTitle(s, t, names)} closeLabel={t('sessions:actions.close')} onClose={() => setOverlay(null)}>
          <div className="space-y-2 pt-4" data-testid="session-menu">
            <button type="button" onClick={toggleSound} aria-pressed={sound} className="flex min-h-[56px] w-full items-center justify-between gap-2 rounded-full bg-paper-2 px-5 text-[0.95rem] font-medium text-ink active:bg-paper-3 [touch-action:manipulation]">
              <span>{t('sessions:coach.sound')}</span>
              <span className="flex items-center gap-2 text-muted">{sound ? t('sessions:coach.on') : t('sessions:coach.off')}{sound ? <SoundOnIcon size={20} /> : <SoundOffIcon size={20} />}</span>
            </button>
            {!confirmAbandon ? (
              <button type="button" onClick={() => setConfirmAbandon(true)} className="flex min-h-[56px] w-full items-center justify-center rounded-full bg-paper-2 px-5 text-[0.95rem] font-medium text-danger active:bg-paper-3 [touch-action:manipulation]">{t('sessions:actions.abandon')}</button>
            ) : (
              <div className="rounded-control bg-danger/10 p-4">
                <p className="text-[0.95rem] text-ink">{t('sessions:actions.abandonConfirm')}</p>
                {(s.media?.length ?? 0) > 0 ? <p className="mt-1 text-[0.95rem] text-ink" data-testid="abandon-media-note">{t('sessions:actions.abandonMedia')}</p> : null}
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => setConfirmAbandon(false)} className={QUIET}>{t('common:actions.cancel')}</button>
                  <button type="button" onClick={() => void onAbandon()} disabled={abandon.isPending} className="flex min-h-[48px] items-center justify-center rounded-full bg-danger px-5 text-[0.95rem] font-semibold text-paper disabled:opacity-50 [touch-action:manipulation]">{t('sessions:actions.abandon')}</button>
                </div>
              </div>
            )}
          </div>
        </Sheet>
      ) : null}
    </div>
  )
}

/** Time since the session started, ticking once a second on its own so the player does not re-render for it. */
function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  return <span role="timer">{formatClock((now - new Date(since).getTime()) / 1000)}</span>
}
