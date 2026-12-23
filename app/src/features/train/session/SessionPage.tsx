import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { onlineManager } from '@tanstack/react-query'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { chained, comingText, formatClock, formatDuration, setFields, setKey, startingValues } from '@/lib/coach'
import { playedRests } from '@/lib/superset'
import { blockLetter, formatTitle } from '@/lib/wod'
import { useVariant } from '@/lib/variant'
import { sessionTitle } from '@/lib/session'
import {
  useAdjustSession, useBlockResult, useCompleteSession, useDiscardSession, useLogSet, useRestartSession, useSession,
  type ActualSetInput, type BlockResult, type CoachBlock, type CoachStep, type PreviousSets, type Session, type SetLogInput, type SnapshotRow,
} from '@/hooks/useSessions'
import { buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Sheet } from '@/components/ui/Sheet'
import { SessionRecord } from '@/features/sessions/SessionRecord'
import { FavoriteStar } from '@/features/train/favorites/FavoriteStar'
import { primeCues, setSoundOn, soundOn } from './coach/cues'
import { goEndingWith, goInHand, keyOf, lacksCount, nextOpen, restBeforeNext, roundEndedBy, roundsOf, sameBlock, withAdded } from './coach/flow'
import { forgetSession, useStored } from './coach/stored'
import { LATE_MS, useCoachClock, useWakeLock } from './coach/useCoachClock'
import { useWodClock } from './coach/useWodClock'
import { resultOfRun } from './coach/wodTimeline'
import { CoachDock, CoachScreen, type ClockActions, type ClockScene } from './CoachClockView'
import { DANGER_SMALL, PRIMARY, QUIET, QUIET_SMALL } from '@/components/soft/soft'
import { ExerciseCard } from './ExerciseCard'
import { ExerciseDetail } from './ExerciseDetail'
import { FinishSheet, finishInput, type FinishDraft } from './FinishSheet'
import { editKey, readValues, type SetSlot, type SetValues } from './SetFields'
import { SupersetCard, type LoggedSet } from './SupersetCard'
import { WodCard } from './WodCard'
import { WodDock, WodScreen, type WodActions } from './WodClockView'
import { WodResultSheet } from './WodResultSheet'
import { SessionMediaPicker, UNDO_MS } from './media/SessionMediaPicker'
import { ChevronLeftIcon, CloseIcon, MoreIcon, NextIcon, SoundOffIcon, SoundOnIcon } from './icons'
import { createTapGuard } from './coach/tapGuard'
import { STALE_MS, isStale, lastActivity } from './stale'
import { ExercisePicker } from '@/features/build/workouts/ExercisePicker'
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
  // keyed: another session (started over) is another player, with nothing left of the first
  return <Player key={q.data.id} orgId={orgId} session={q.data} />
}

type Overlay = null | { kind: 'finish' } | { kind: 'menu' } | { kind: 'technique'; row: SnapshotRow } | { kind: 'swap'; row: SnapshotRow } | { kind: 'result'; group: string; /** On the way to the finish sheet. */ finishing?: boolean } | { kind: 'restart' } | { kind: 'stale' }
type Toast = { id: number; text: string; undo: (() => void) | null }

/** A soft row of the session menu: 56px, the whole width. */
const MENU_ITEM = 'flex min-h-[56px] w-full items-center justify-between gap-2 rounded-full bg-paper-2 px-5 text-left text-[0.95rem] font-medium text-ink active:bg-paper-3 disabled:opacity-40 [touch-action:manipulation]'

/** The sets the person added to a row, by their number. */
type Extras = Record<number, number[]>
const readExtras = (kept: Record<string, unknown>): Extras => Object.fromEntries(Object.entries(kept).filter(([, n]) => Array.isArray(n))) as Extras

/** A set that ran out while nobody looked is ticked when they are back within this; after longer it was left, not done. */
const TICK_LATE_MS = 10 * 60_000

const groupOf = (r: SnapshotRow) => blockLetter(r.superset_group)

/**
 * The player: the session as the coach script the server computed (`session.coach`), one set at a
 * time. It takes over the whole screen — the app's menus are for between sessions.
 *
 * The set in hand is the one the clock names: what comes after the last one ticked (coach/flow.ts
 * nextOpen — first what is left of the same exercise or superset, so one begun out of order is
 * finished before the page goes on), unless the athlete tapped another one. Ticking a set writes it
 * at once and starts the rest the script gives it; a timed set runs on the clock, which ticks it off
 * when it runs out; timed sets hand over to each other without a tap, so an interval workout plays by
 * itself. When the last set is ticked the finish sheet opens.
 *
 * You never get stuck (2026-12-17, the owner's list §10 — every state and its ways out are in
 * docs/SESSION-PLAYER-STATES.md): "Nästa" is always on screen — on the bar at the bottom, on the
 * dock and on the full clock — and every other way out is in ONE menu (pause / resume, skip the
 * rest, end the set now, the previous exercise, do this one later, swap it, end the session).
 * Nästa in the middle of an exercise saves what was done (a running interval with the time
 * actually done, 40 of 60 s) and marks the rest skipped — never done — on the server
 * (`skip-rest`). Instead of asking first, these show "Ångra" for a few seconds. Every action that
 * moves the session on goes through one tap guard, so a double tap moves one step.
 *
 * An ordinary superset is one card too (SupersetCard): its sets that are done in one go are ticked
 * with one tap, one write each in the order they were done, and rest once, after the last one.
 *
 * A block with a FORMAT (for time, AMRAP, EMOM — `coach.blocks[].format`) is one card with one
 * clock (WodCard, useWodClock) and one result instead of sets to tick; it counts as one thing done.
 * "Nästa" while its clock runs ends the clock and asks for the result. The two clocks never run
 * together: starting one pauses or settles the other.
 */
function Player({ orgId, session: s }: { orgId: string; session: Session }) {
  const exName = useExerciseName()
  const { t, i18n } = useTranslation(['sessions', 'workouts', 'common'])
  const names = useContentName()
  const href = useOrgHref()
  const navigate = useNavigate()
  const logSet = useLogSet(orgId, s.id)
  const adjust = useAdjustSession(orgId, s.id)
  const blockResult = useBlockResult(orgId, s.id)
  const complete = useCompleteSession(orgId, s.id)
  const discard = useDiscardSession(orgId)
  const restart = useRestartSession(orgId)
  const [picked, setPicked] = useState<string | null>(null)
  /** What is typed for a set and not logged yet, by editKey: the cards show it, and the clock logs it when it starts or ends the set by itself. */
  const [typed, setTyped] = useState<Record<string, SetValues>>({})
  const [extras, setExtras] = useStored<Extras>('extras', s.id, readExtras)
  /** What is written in the finish sheet so far. */
  const [draft, setDraft] = useStored<FinishDraft>('finish', s.id, (kept) => kept)
  const [expanded, setExpanded] = useState(false)
  const [wodExpanded, setWodExpanded] = useState(true)
  const [stale] = useState(() => isStale(s))
  const [overlay, setOverlay] = useState<Overlay>(() => (stale ? { kind: 'stale' } : null))
  const [error, setError] = useState<string | null>(null)
  const [sound, setSound] = useState(soundOn)
  const [toast, setToast] = useState<Toast | null>(null)
  const cards = useRef<Record<number, HTMLLIElement | null>>({})
  const guard = useMemo(() => createTapGuard(), [])
  /**
   * "Släng passet" or "Starta om passet" was said yes to and waits for the sets still being sent. Until
   * it goes out itself, "Avbryt" takes it back, and so does closing its sheet or leaving the page.
   */
  const throwing = useRef<symbol | null>(null)
  const keep = () => { throwing.current = null }
  useEffect(() => keep, [overlay])

  useEffect(() => {
    if (!toast) return
    const id = window.setTimeout(() => setToast((cur) => (cur?.id === toast.id ? null : cur)), UNDO_MS)
    return () => window.clearTimeout(id)
  }, [toast])
  const show = (text: string, undo: (() => void) | null = null) => setToast({ id: Date.now() + Math.random(), text, undo })

  const variant = useVariant()
  const steps = s.coach.steps
  const rows = s.snapshot.rows
  // The rows in the order they are performed — the plan's, or the person's own (server: row_order).
  const orderedRows = useMemo(() => {
    const order = s.row_order && s.row_order.length > 0 ? s.row_order : rows.map((r) => r.position)
    const listed = order.map((p) => rows.find((r) => r.position === p)).filter((r): r is SnapshotRow => !!r)
    return [...listed, ...rows.filter((r) => !order.includes(r.position))]
  }, [rows, s.row_order])
  /** Blocks in performing order: a straight row alone, a superset's rows together. */
  const blocks = useMemo(() => {
    const out: number[][] = []
    const byGroup = new Map<string, number[]>()
    for (const r of orderedRows) {
      const g = groupOf(r)
      const existing = g ? byGroup.get(g) : undefined
      if (existing) existing.push(r.position)
      else {
        const block = [r.position]
        if (g) byGroup.set(g, block)
        out.push(block)
      }
    }
    return out
  }, [orderedRows])
  const blockIndexOf = (position: number) => blocks.findIndex((b) => b.includes(position))
  const rowAt = (position: number) => rows.find((r) => r.position === position) ?? null

  // The blocks with one clock around them, by letter — and the results they already have.
  const formatted = useMemo(() => (s.coach.blocks ?? []).filter((b) => b.format && b.group), [s.coach.blocks])
  const wodAt = (bi: number): CoachBlock | null => formatted.find((b) => b.positions.includes(blocks[bi]?.[0] ?? -1)) ?? null
  const wodOf = (st: CoachStep): CoachBlock | null => (st.group ? formatted.find((b) => b.group === st.group) ?? null : null)
  const resultOf = (b: CoachBlock): BlockResult | null => s.block_results?.[b.group!] ?? null

  const logged = useMemo(() => new Map(s.logs.map((l) => [setKey(l.position, l.set_number), l])), [s.logs])
  const isLogged = (st: CoachStep) => {
    const wod = wodOf(st)
    return (!!wod && !!resultOf(wod)) || logged.has(keyOf(st))
  }
  const isOpen = (st: CoachStep) => !isLogged(st)
  /** Ticked and done, not skipped. */
  const isDone = (key: string) => { const l = logged.get(key); return !!l && l.outcome !== 'skipped' }
  const allDone = steps.length > 0 && steps.every(isLogged)
  // the header counts sets — a block with a clock is one of them, not the fifteen it is made of
  const straight = steps.filter((st) => !wodOf(st))
  const totalSets = straight.length + formatted.length
  const doneSets = straight.filter(isLogged).length + formatted.filter((b) => b.steps.every((i) => isLogged(steps[i]))).length

  /** The sets beyond the plan, ticked or still waiting. */
  const added = useMemo(() => orderedRows.filter((r) => !formatted.some((b) => b.positions.includes(r.position))).flatMap((r) => {
    const planned = r.prescription.sets?.length ?? 0
    const numbers = [...(extras[r.position] ?? []), ...s.logs.filter((l) => l.position === r.position).map((l) => l.set_number)]
    return [...new Set(numbers.filter((n) => n > planned))].sort((a, b) => a - b).map((set_number) => ({ position: r.position, set_number }))
  }), [orderedRows, formatted, extras, s.logs])
  /** Every set of the session in performing order: the script's, and the added ones after their block. */
  const plan = useMemo(() => withAdded(steps, added, rows), [steps, added, rows])
  const stepAt = (key: string | null): CoachStep | null => (key ? plan.find((st) => keyOf(st) === key) ?? null : null)
  /** What comes once `done` is ticked (`ticked`: the sets written with it, which the logs do not hold yet). */
  const nextAfter = (done: CoachStep, ticked: CoachStep[] = [done]) => nextOpen(plan, done, (st) => isOpen(st) && !ticked.includes(st))

  const slotOf = (row: SnapshotRow, n: number): SetSlot => {
    const key = setKey(row.position, n)
    return { key, position: row.position, setNumber: n, planned: row.prescription.sets?.[n - 1] ?? null, log: logged.get(key) ?? null, step: stepAt(key) }
  }
  const slotsOf = (row: SnapshotRow): SetSlot[] =>
    [...(row.prescription.sets ?? []).map((_, i) => i + 1), ...added.filter((a) => a.position === row.position).map((a) => a.set_number)].map((n) => slotOf(row, n))
  /** What is typed for a set right now; null = nobody has touched its steppers. */
  const typedOf = (step: CoachStep): ActualSetInput | null => {
    const row = rowAt(step.position)
    const slot = row && slotOf(row, step.set_number)
    const values = slot && typed[editKey(row, slot, variant)]
    return values ? readValues(row, slot, values) : null
  }
  /** What was done the last time — in this very row, when the exercise is in the workout twice. */
  const previousOf = (row: SnapshotRow): PreviousSets | null => {
    const last = s.previous?.[row.exercise_id]
    return last ? { ...last, sets: last.by_row?.[String(row.position)] ?? last.sets } : null
  }
  /** "As many as possible" sets that are done but have no number yet. */
  const uncounted = plan.filter((st) => !wodOf(st) && isDone(keyOf(st)) && lacksCount(st, logged.get(keyOf(st))))

  const clock = useCoachClock(s.id, {
    onWorkEnd: (key, worked, values, endedAt) => {
      const step = stepAt(key)
      if (!step) return
      if (Date.now() - endedAt > TICK_LATE_MS) { setExpanded(false); setPicked(key); return }
      const input = workInput(step, worked, values)
      write(step.position, step.set_number, input)
      if (proceed([step], endedAt)) return
      // "30 s max reps": the clock knows the time, only the person knows how many — ask while they rest,
      // also for the ones before it that ran straight on, the first one first
      const ask = uncounted.find((st) => keyOf(st) === picked) ?? goEndingWith(plan, step).find((st) => (st === step ? lacksCount(st, input) : uncounted.includes(st)))
      if (ask) { setExpanded(false); setPicked(keyOf(ask)) }
    },
    onRestEnd: (key, endedAt) => { if (Date.now() - endedAt > LATE_MS) setExpanded(false); else handOver(key) },
  }, stale)
  const cs = clock.state
  /** The set ticked last: where the session goes on from. */
  const [last, setLast] = useState<string | null>(() => (cs.mode === 'rest' ? cs.step : null))
  const wod = useWodClock(s.id, formatted, (group) => {
    setWodExpanded(false)
    setOverlay((o) => (o?.kind === 'stale' ? o : { kind: 'result', group }))
  })
  const wodTicking = !!wod.block && !wod.paused
  useWakeLock()

  /** The set in hand when the person has not tapped another: the one that runs, else what comes after the last one ticked. */
  const following = cs.mode === 'work' ? stepAt(cs.step)
    : wodTicking ? steps.find((st) => wod.block!.positions.includes(st.position)) ?? null
    : nextOpen(plan, stepAt(cs.mode === 'rest' ? cs.step : last), isOpen)
  const activeKey = picked ?? (following ? keyOf(following) : null)
  const activePosition = activeKey ? Number(activeKey.split(':')[0]) : null

  // The player owns the screen: nothing behind it scrolls.
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])

  // The card in hand comes into view by itself — in a superset, the round in hand.
  const firstPaint = useRef(true)
  useEffect(() => {
    if (firstPaint.current) { firstPaint.current = false; return }
    if (activePosition === null) return
    const card = cards.current[activePosition]
    ;(card?.querySelector('[data-hand]') ?? card)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [activeKey, activePosition])

  function write(position: number, setNumber: number, input: SetLogInput | null) {
    setError(null)
    // the promise, not a callback of mutate(): that one is only called for the latest tick
    logSet.mutateAsync({ position, setNumber, input }).catch(() => setError(t('sessions:errors.generic')))
  }
  function sendAdjust(change: Parameters<typeof adjust.mutateAsync>[0]) {
    adjust.mutateAsync(change).catch(() => setError(t('sessions:errors.generic')))
  }

  /**
   * What a set run on the clock is logged with: the time worked and what is on its steppers — typed
   * while it ran or before, else what was there when it was started. One nobody has touched, started
   * by the clock itself: the kilos are the ones its editor shows (the set before it, when that asked
   * for the same), never the reps — nobody counted.
   */
  function workInput(step: CoachStep, worked: number, values: ActualSetInput | null): SetLogInput {
    const said = typedOf(step) ?? values
    if (said) return { ...said, time_s: worked }
    const row = rowAt(step.position)
    if (!row || !setFields(row, step.set).includes('weight_kg')) return { time_s: worked }
    const kg = startingValues(row, step.set_number, s.logs, step.guide?.kg ?? null, variant).weight_kg
    if (typeof kg === 'number') return { weight_kg: kg, confirmed: true, time_s: worked }
    return row.swapped_from ? { weight_kg: null, time_s: worked } : { time_s: worked }
  }

  /**
   * A running work clock is stopped and what was done is saved with the time actually worked —
   * 40 of 60 s — before the player goes anywhere else. Answers the saved step (null: nothing ran,
   * or not a whole second of it).
   */
  function settleWork(): { step: CoachStep; worked: number } | null {
    const r = clock.interrupt()
    if (!r) return null
    const step = stepAt(r.step)
    if (!step || r.worked < 1) return null
    write(step.position, step.set_number, workInput(step, r.worked, r.values))
    return { step, worked: r.worked }
  }
  const savedText = (saved: { step: CoachStep; worked: number } | null) => saved
    ? t('sessions:player.toastSaved', { done: formatClock(saved.worked), total: formatClock(saved.step.work_s ?? saved.worked) })
    : null

  function startWork(step: CoachStep, seconds: number, values?: ActualSetInput) {
    primeCues()
    settleWork() // another set's clock may still run: it is saved with the time done (a no-op when none runs)
    wod.pause()
    setPicked(null)
    setExpanded(true)
    clock.startWork(keyOf(step), seconds, values)
  }

  /** Timed work goes on into timed work without a tap; anything else waits for the athlete, a block with its own clock too. */
  const startsItself = (done: CoachStep, next: CoachStep) => chained(done, next) && !wodOf(next)
  /** The clock starts the next set by itself. What is being written for a set that is done stays in hand, with the clock small beside it. */
  function startNext(next: CoachStep) {
    const writing = picked !== null && isDone(picked) ? picked : null
    const said = typedOf(next)
    startWork(next, said?.time_s || (next.work_s ?? 0), said ?? undefined)
    if (writing) { setPicked(writing); setExpanded(false) }
  }

  /**
   * Sets were just ticked, in one go: after the last of them it rests as the script says, or goes
   * straight on, or — nothing left — to the finish. `endedAt`: when it was done, if that was not now.
   * Answers whether the next set started by itself.
   */
  function proceed(ticked: CoachStep[], endedAt = Date.now()): boolean {
    const done = ticked[ticked.length - 1]
    const next = nextAfter(done, ticked)
    setLast(keyOf(done))
    if (!next) {
      clock.stop()
      setExpanded(false)
      setOverlay({ kind: 'finish' })
      return false
    }
    if (wodTicking) return false // a set ticked while a block's clock runs: that clock is the one on screen
    const rest = restBeforeNext(plan, done, (st) => isOpen(st) && !ticked.includes(st), rows)
    if (rest !== 0) { clock.startRest(keyOf(done), rest, endedAt); return false }
    if (startsItself(done, next) && Date.now() - endedAt <= LATE_MS) { startNext(next); return true }
    clock.stop()
    setExpanded(false)
    return false
  }

  /** Tick sets done in one go. Another set's clock that still runs is saved first, with the time done. */
  function tick(sets: Array<{ step: CoachStep; values: ActualSetInput }>) {
    const running = cs.mode === 'work' && !sets.some((x) => keyOf(x.step) === cs.step) ? settleWork() : null
    for (const { step, values } of sets) write(step.position, step.set_number, values)
    setPicked(null)
    proceed([...(running ? [running.step] : []), ...sets.map((x) => x.step)])
  }

  /** A rest is over (or skipped): after timed work the next timed set starts by itself — not over another set the person has taken in hand. */
  function handOver(key: string) {
    const done = stepAt(key)
    const next = done ? nextAfter(done) : null
    const busy = picked !== null && !isDone(picked) && (!next || picked !== keyOf(next))
    if (done && next && !busy && startsItself(done, next)) startNext(next)
    else { clock.stop(); setExpanded(false) }
  }

  const onLog = guard((sets: LoggedSet[]) => {
    primeCues()
    // a skipped set done after all rests like a new one
    const fresh = sets.flatMap(({ slot, values }) => (slot.step && (!slot.log || slot.log.outcome === 'skipped') ? [{ step: slot.step, values }] : []))
    if (fresh.length > 0) { tick(fresh); return }
    // a set that was already done is only corrected: no clock is touched
    const { slot, values } = sets[0]
    write(slot.position, slot.setNumber, values)
    setTyped(({ [editKey(rowAt(slot.position)!, slot, variant)]: _saved, ...others }) => others)
    const at = uncounted.findIndex((st) => keyOf(st) === slot.key)
    const more = at === -1 ? undefined : uncounted[at + 1] // its number is written: the next one that lacks its own
    setPicked(more ? keyOf(more) : null)
  })

  /**
   * Sets were just skipped: the finish when nothing is left. When it was the set in hand of a superset
   * and its round is over with it, the round rests as it would have after that set — from when the
   * last set that was done ended, when that one's own rest is still running.
   */
  function afterSkip(gone: CoachStep[]) {
    const left = (st: CoachStep) => isOpen(st) && !gone.includes(st)
    if (cs.mode === 'idle') setLast(keyOf(gone[gone.length - 1]))
    if (!plan.some(left)) {
      clock.stop()
      setExpanded(false)
      setOverlay({ kind: 'finish' })
      return
    }
    if (cs.mode === 'work' || wodTicking || !following || !gone.includes(following)) return
    const done = roundEndedBy(plan, following, left, (st) => isDone(keyOf(st)))
    const rest = done && restBeforeNext(plan, done, left, rows)
    if (done && rest) clock.startRest(keyOf(done), rest, cs.mode === 'rest' && cs.step === keyOf(done) ? cs.startedAt : undefined)
  }

  const onSkip = guard((slots: SetSlot[]) => {
    setPicked(null)
    for (const slot of slots) {
      if (slot.planned) write(slot.position, slot.setNumber, { skipped: true })
      else setExtras((e) => ({ ...e, [slot.position]: (e[slot.position] ?? []).filter((n) => n !== slot.setNumber) }))
    }
    const gone = slots.flatMap((slot) => slot.step ?? [])
    if (gone.length > 0) afterSkip(gone)
  })

  /** One more set of an exercise — of every exercise of a superset: one more round. It waits for its turn: in hand at once only when nothing is left before it. */
  function onAddSet(...to: SnapshotRow[]) {
    const next = to.map((row) => ({ position: row.position, n: Math.max(0, ...slotsOf(row).map((x) => x.setNumber)) + 1 }))
    setExtras((e) => ({ ...e, ...Object.fromEntries(next.map(({ position, n }) => [position, [...(e[position] ?? []), n]])) }))
    if (!plan.some((st) => isOpen(st) && to.some((r) => r.position === st.position))) setPicked(setKey(next[0].position, next[0].n))
  }

  // ── where the person is, and the ways out ────────────────────────────────────────────────
  const resting = cs.mode === 'rest' ? stepAt(cs.step) : null
  /** Resting after a finished exercise: the set the clock names, not begun yet. undefined = no rest, or something is left of the exercise. */
  const coming = resting && !plan.some((st) => isOpen(st) && sameBlock(st, resting)) ? nextAfter(resting) : undefined
  /** The exercise the person is on: the one being worked, the one resting between its sets, else the one in hand. */
  const currentPosition = ((): number | null => {
    if (wod.block && (wodTicking || (activePosition !== null && wod.block.positions.includes(activePosition)))) return wod.block.positions[0]
    if (cs.mode === 'work') return stepAt(cs.step)?.position ?? activePosition
    if (cs.mode === 'rest' && resting) return coming === undefined ? resting.position : coming?.position ?? resting.position
    return activePosition ?? orderedRows.at(-1)?.position ?? null
  })()
  const currentBlock = currentPosition === null ? -1 : blockIndexOf(currentPosition)
  const openOutside = plan.some((st) => isOpen(st) && blockIndexOf(st.position) !== currentBlock)
  /** Several exercises that share a letter, without a clock around them. */
  const isSuperset = (bi: number) => (blocks[bi]?.length ?? 0) > 1 && !wodAt(bi)
  /** "Nästa" would skip sets of a superset: the button says so. */
  const skipsSuperset = !coming && isSuperset(currentBlock) && plan.some((st) => isOpen(st) && blockIndexOf(st.position) === currentBlock)
  const nextLabel = skipsSuperset ? t('sessions:player.skipSuperset') : coming || openOutside ? t('sessions:player.next') : t('sessions:player.toFinish')
  const canBack = currentBlock > 0
  const canLater = currentBlock >= 0 && openOutside
  const nameOfBlock = (bi: number) => (blocks[bi] ?? []).map((p) => exName(rowAt(p)?.exercise)).join(' + ')

  /** The first open set outside block `bi` — after it in the order, else before it. */
  const openOutsideBlock = (bi: number, exclude: Set<string>) => {
    const open = (st: CoachStep) => isOpen(st) && !exclude.has(keyOf(st)) && blockIndexOf(st.position) !== bi
    return plan.find((st) => open(st) && blockIndexOf(st.position) > bi) ?? plan.find(open) ?? null
  }

  /**
   * Skip what is left of block `bi` (what is logged stays; the server marks the rest skipped) and
   * take the next exercise in hand — or the finish, after the last one. "Ångra" un-logs the
   * skipped sets. `aside`: a block the person is not on — the clock is not touched and they go back
   * to where they were.
   */
  function skipBlock(bi: number, saved: { step: CoachStep; worked: number } | null, aside = false) {
    const block = blocks[bi] ?? []
    const exclude = new Set(saved ? [keyOf(saved.step)] : [])
    const open = steps.filter((st) => block.includes(st.position) && isOpen(st) && !exclude.has(keyOf(st)))
    for (const st of open) exclude.add(keyOf(st))
    const target = openOutsideBlock(bi, exclude)
    const stay = aside && target !== null
    if (!stay) { clock.stop(); setExpanded(false) }
    setExtras((e) => Object.fromEntries(Object.entries(e).filter(([p]) => !block.includes(Number(p)))))
    const parts = [savedText(saved)]
    if (open.length > 0) {
      sendAdjust({ kind: 'skip-rest', position: block[0], block: block.length > 1 })
      parts.push(t('sessions:player.toastSkipped', { name: nameOfBlock(bi) }))
    }
    const text = parts.filter(Boolean).join(' · ')
    if (text) {
      show(text, open.length > 0 ? () => {
        for (const st of open) write(st.position, st.set_number, null)
        if (!stay) setPicked(keyOf(open[0]))
      } : null)
    }
    setPicked(target && !stay ? keyOf(target) : null)
    if (!target) setOverlay({ kind: 'finish' })
  }

  const goNext = guard(() => {
    setOverlay(null)
    if (currentPosition === null) { setOverlay({ kind: 'finish' }); return }
    // in the middle of a block with a clock: the clock ends and the result sheet comes up — it leads on
    if (wod.block && wod.block.positions.includes(currentPosition)) { wod.finish(); return }
    // resting after a finished exercise: on to the one that comes — it has not begun, so nothing is skipped
    if (coming) { clock.stop(); setExpanded(false); setPicked(keyOf(coming)); return }
    const saved = settleWork()
    skipBlock(currentBlock, saved)
  })

  const goBack = guard(() => {
    setOverlay(null)
    if (!canBack) return
    const saved = settleWork()
    clock.stop()
    wod.pause()
    setExpanded(false)
    setWodExpanded(false)
    const prev = plan.filter((st) => blockIndexOf(st.position) === currentBlock - 1)
    const target = prev.find(isOpen) ?? prev.at(-1)
    setPicked(target ? keyOf(target) : null)
    const text = savedText(saved)
    if (text) show(text)
  })

  /** "Gör övningen senare": the block moves last in the session's order (nothing is skipped). */
  const doLater = guard(() => {
    setOverlay(null)
    if (!canLater) return
    const saved = settleWork()
    clock.stop()
    wod.pause()
    setExpanded(false)
    setWodExpanded(false)
    const before = blocks.flat()
    const order = [...blocks.filter((_, i) => i !== currentBlock).flat(), ...blocks[currentBlock]]
    sendAdjust({ kind: 'order', order })
    const target = plan.find((st) => isOpen(st) && st !== saved?.step && blockIndexOf(st.position) !== currentBlock) ?? null
    setPicked(target ? keyOf(target) : null)
    setLast(null)
    show([savedText(saved), t('sessions:player.toastLater', { name: nameOfBlock(currentBlock) })].filter(Boolean).join(' · '), () => sendAdjust({ kind: 'order', order: before }))
  })

  function onSwap(row: SnapshotRow, exerciseId: string, name: string) {
    setOverlay(null)
    const previous = row.swapped_from ? row.exercise_id : null
    sendAdjust({ kind: 'swap', position: row.position, exerciseId })
    show(t('sessions:player.toastSwapped', { name }), () => sendAdjust({ kind: 'swap', position: row.position, exerciseId: previous }))
  }

  const onSkipExercise = guard((row: SnapshotRow) => {
    const bi = blockIndexOf(row.position)
    const on = cs.mode === 'idle' ? (wodTicking ? wod.block!.positions[0] : null) : stepAt(cs.step)?.position ?? null
    if (on !== null && blockIndexOf(on) !== bi) skipBlock(bi, null, true)
    else skipBlock(bi, settleWork())
  })

  /** One exercise of a superset is skipped for the rest of the session; the others go on. A running set of it is saved with its time first. */
  const onSkipRow = guard((row: SnapshotRow) => {
    const saved = cs.mode === 'work' && stepAt(cs.step)?.position === row.position ? settleWork() : null
    const gone = plan.filter((st) => st.position === row.position && isOpen(st) && st !== saved?.step)
    const planned = gone.filter((st) => st.set_number <= row.prescription.sets.length)
    setPicked(null)
    setExtras(({ [row.position]: _gone, ...others }) => others)
    if (planned.length > 0) {
      sendAdjust({ kind: 'skip-rest', position: row.position, block: false })
      show([savedText(saved), t('sessions:player.toastSkipped', { name: exName(row.exercise) })].filter(Boolean).join(' · '), () => {
        for (const st of planned) write(st.position, st.set_number, null)
      })
    }
    if (saved) proceed([...gone, saved.step])
    else if (gone.length > 0) afterSkip(gone)
  })

  // ── a block with one clock around it ─────────────────────────────────────────────────────
  const onStartWod = guard((b: CoachBlock) => {
    primeCues()
    settleWork()
    clock.stop()
    setExpanded(false)
    setPicked(setKey(b.positions[0], 1))
    setWodExpanded(true)
    wod.start(b.group!)
  })
  function onReopenWod(b: CoachBlock) {
    primeCues()
    settleWork()
    clock.stop()
    setOverlay(null)
    setWodExpanded(true)
    wod.reopen(b.group!)
  }
  /** The result is written: the sets it stands for come from the server, and the next exercise comes up. */
  function onSaveResult(b: CoachBlock, input: BlockResult, finishing = false) {
    setError(null)
    const first = !resultOf(b)
    blockResult.mutate({ group: b.group!, positions: b.positions, input }, {
      onSuccess: () => wod.clear(b.group!),
      // back to the block, with its time still there to save again
      onError: () => { setError(t('sessions:wod.saveFailed')); setOverlay(null); setPicked(setKey(b.positions[0], 1)) },
    })
    setOverlay(null)
    if (finishing) { openFinish(b); return }
    if (!first) return
    const target = openOutsideBlock(blockIndexOf(b.positions[0]), new Set())
    if (!target) { setPicked(null); setOverlay({ kind: 'finish' }); return }
    setPicked(keyOf(target))
  }
  const onSkipWod = guard((b: CoachBlock, finishing = false) => {
    setOverlay(null)
    wod.clear(b.group!)
    skipBlock(blockIndexOf(b.positions[0]), null)
    if (finishing) openFinish(b)
  })
  const wodActions: WodActions = {
    togglePause: guard(() => {
      if (!wod.paused) { wod.pause(); return }
      settleWork()
      clock.stop()
      wod.resume()
    }),
    roundDone: guard(() => wod.markRound()),
    undoRound: () => wod.undoRound(),
    startNow: guard(() => wod.startNow()),
    finish: guard(() => wod.finish()),
    menu: () => setOverlay({ kind: 'menu' }),
  }

  const actions: ClockActions = {
    togglePause: guard(() => { if (clock.paused) clock.resume(); else clock.pause() }),
    skip: guard(() => { if (clock.state.mode === 'rest') handOver(clock.state.step) }),
    endSet: guard(() => clock.finishWork()),
    next: goNext,
    menu: () => setOverlay({ kind: 'menu' }),
    nextLabel,
  }

  /**
   * "Avsluta passet": the clock waits while the sheet is open (closing it cuts nothing short). A block
   * whose clock was started but whose result is not written asks for it first. `written` = the block
   * that was just answered.
   */
  function openFinish(written?: CoachBlock) {
    clock.pause()
    const waiting = formatted.find((b) => b !== written && wod.runOf(b.group) && !resultOf(b))
    if (!waiting) { setOverlay({ kind: 'finish' }); return }
    if (wod.block?.group === waiting.group) wod.finish()
    setOverlay({ kind: 'result', group: waiting.group!, finishing: true })
  }

  async function onComplete(input: ReturnType<typeof finishInput>) {
    setError(null)
    keep()
    // the set that was running goes first, with the time done; the session is finished after it
    settleWork()
    clock.stop()
    setExpanded(false)
    try {
      await complete.mutateAsync(input)
      forgetSession(s.id)
      // Idag says so when that was the last workout of a program — not when an old session was corrected
      navigate(href('/train'), s.assignment_id && !s.corrects_session_id ? { state: { finishedAssignmentId: s.assignment_id } } : undefined)
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'generic'
      // the finish sheet stays, with what is written in it
      setOverlay((o) => (o?.kind === 'finish' ? o : null))
      setError(t(`sessions:errors.${['not_in_progress', 'invalid_transition'].includes(code) ? code : 'generic'}`))
    }
  }

  /** "Fortsätt senare": the session stays open; a running set is saved with the time done so far. */
  function onLater() {
    settleWork()
    clock.stop()
    wod.pause()
    navigate(href('/train'))
  }

  /**
   * Yes to throwing the session away: answers whether that yes still holds. null = refused, there is no
   * signal — it would go out by itself long after, over everything done since.
   */
  function startThrowing(): (() => boolean) | null {
    setError(null)
    if (!onlineManager.isOnline()) { setOverlay(null); setError(t('common:error.network')); return null }
    const yes = Symbol('yes')
    throwing.current = yes
    return () => throwing.current === yes
  }

  /** "Släng passet" (asked first): abandoned and deleted — it can be restored from history. */
  async function onDiscard() {
    const wanted = startThrowing()
    if (!wanted) return
    try {
      await discard.mutateAsync({ sessionId: s.id, wanted })
      clock.stop()
      forgetSession(s.id)
      navigate(href('/train'))
    } catch { if (wanted()) { setOverlay(null); setError(t('sessions:errors.generic')) } }
  }

  /** "Starta om passet" (asked first): this session is thrown away and the same workout starts again. */
  async function onRestart() {
    const wanted = startThrowing()
    if (!wanted) return
    clock.pause()
    wod.pause()
    try {
      const fresh = await restart.mutateAsync({ sessionId: s.id, wanted })
      clock.stop()
      forgetSession(s.id)
      navigate(href(`/train/session/${fresh.id}`), { replace: true })
    } catch { if (wanted()) { setOverlay(null); setError(t('sessions:errors.generic')) } }
  }

  function toggleSound() {
    const next = !sound
    setSoundOn(next)
    setSound(next)
    if (next) primeCues()
  }

  const onPick = (key: string) => setPicked(key === activeKey && picked ? null : key)
  const onType = (key: string, values: SetValues) => setTyped((all) => ({ ...all, [key]: values }))

  // What the clock is about right now.
  const anchor = cs.mode === 'idle' ? null : stepAt(cs.step)
  /** A block with a clock is announced by its kind ("AMRAP 12 min"), not by its first movement. */
  const labelFor = (st: CoachStep | null): string | null => {
    const b = st ? wodOf(st) : null
    return b ? formatTitle(b.format!, rows.filter((r) => b.positions.includes(r.position)), t as never) : null
  }
  let scene: ClockScene = { focus: null, focusLabel: null, rounds: 0, nextRound: null, block: [], restAfter: null, after: null, afterLabel: null, sameExercise: false }
  if (cs.mode !== 'idle' && anchor) {
    const after = nextAfter(anchor)
    const focus = cs.mode === 'work' ? anchor : after
    const of = focus ?? anchor
    /** A rest that leads into a round of a superset: what is done in one go there. */
    const go = cs.mode === 'rest' && after?.round && !wodOf(after) && !(sameBlock(after, anchor) && after.round === anchor.round) ? goInHand(plan, after, isOpen) : []
    scene = {
      focus,
      focusLabel: labelFor(focus),
      rounds: wodOf(of) ? 0 : roundsOf(plan, of),
      nextRound: go.length > 0 ? {
        names: go.map((st) => exName(st.exercise)).join(' + '),
        asks: go.map((st) => ({ key: keyOf(st), name: exName(st.exercise), ask: comingText(rowAt(st.position)!, st, s.logs, variant, t) })),
      } : null,
      afterLabel: cs.mode === 'work' ? labelFor(after) : null,
      block: wodOf(of) ? [] : plan.filter((st) => sameBlock(st, of)).map((st) => ({ step: st, done: isLogged(st), current: st === of })),
      restAfter: cs.mode === 'work' ? restBeforeNext(plan, anchor, (st) => isOpen(st) && st !== anchor, rows) : null,
      after: cs.mode === 'work' ? after : null,
      sameExercise: cs.mode === 'rest' && !!after && after.position === anchor.position,
    }
  }
  const clockOn = cs.mode !== 'idle' && !!anchor
  const wodOn = !clockOn && !!wod.block && wod.view?.stage !== 'done'
  /** The session's cards: one per exercise, one for a whole block with a clock, one for a superset. */
  const cardList = blocks.map((positions, bi) => ({ rows: positions.map((p) => rowAt(p)!), wod: wodAt(bi) }))
  const rests = new Map(playedRests(orderedRows, s.snapshot.blocks).map((r, i) => [orderedRows[i].position, r]))
  // the length the workout's maker gave it, else the script's estimate — the same number Idag shows
  const minutes = s.workout.est_duration_min ?? (s.coach.totals.estimated_s > 0 ? Math.max(1, Math.round(s.coach.totals.estimated_s / 60)) : null)
  // an exercise of a block with a clock is swapped from its own sheet, one of a superset from its line — the menu only knows the block
  const currentRow = currentPosition === null || (blocks[currentBlock]?.length ?? 0) > 1 || wodAt(currentBlock) ? null : rowAt(currentPosition)
  const countDownRest = cs.mode === 'rest' && cs.endsAt !== null

  return (
    <div className="fixed inset-0 z-[45] overflow-y-auto overflow-x-hidden overscroll-contain bg-paper" data-testid="player">
      <header className="sticky top-0 z-10 bg-paper/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[560px] items-center gap-2 px-3 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))]">
          <Link to={href('/train')} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-ink active:bg-paper-2 [touch-action:manipulation]" aria-label={t('sessions:coach.leave')}><CloseIcon /></Link>
          <div className="min-w-0 flex-1 text-center">
            <h1 className="truncate font-display text-[1.1rem] font-semibold leading-[1.2] tracking-[-0.01em]">{sessionTitle(s, t, names)}</h1>
            <p className="text-[0.8rem] tabular-nums text-muted"><Elapsed since={s.started_at} /> · {t('sessions:coach.setsProgress', { done: doneSets, total: totalSets })}</p>
          </div>
          <button type="button" onClick={() => setOverlay({ kind: 'menu' })} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-ink active:bg-paper-2 [touch-action:manipulation]" aria-label={t('sessions:coach.menu')}><MoreIcon /></button>
        </div>
        <div className="h-1 bg-paper-3" role="progressbar" aria-valuemin={0} aria-valuemax={totalSets} aria-valuenow={doneSets}>
          <div className="h-full rounded-r-full bg-accent transition-[width] duration-500 ease-out" style={{ width: `${totalSets ? (doneSets / totalSets) * 100 : 0}%` }} />
        </div>
      </header>

      <main className="mx-auto max-w-[560px] px-4 pb-40 pt-4">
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
              {s.snapshot.workout.description ? <p className="mt-2 text-[0.95rem] leading-[1.55] text-muted whitespace-pre-line">{names.description(s.snapshot.workout.description, s.snapshot.workout.translations)}</p> : null}
            </div>
            {s.workout_id ? <FavoriteStar orgId={orgId} workoutId={s.workout_id} onError={() => setError(t('sessions:errors.generic'))} /> : null}
          </div>
        </section>

        {/* follows along under the header: what failed may be a card far down the page */}
        {error && overlay?.kind !== 'finish' ? <div className="sticky top-[76px] z-20 mb-3 rounded-control bg-paper"><p role="alert" className="rounded-control bg-danger/10 px-4 py-3 text-[0.95rem] text-danger">{error}</p></div> : null}

        <ul className="m-0 list-none space-y-3 p-0">
          {cardList.map(({ rows: cardRows, wod: b }, i) => b ? (
              <WodCard
                key={`block-${b.group}`} cardRef={(el) => { for (const p of b.positions) cards.current[p] = el }}
                block={b} rows={rows.filter((r) => b.positions.includes(r.position))} result={resultOf(b)} run={wod.runOf(b.group)} live={wod.block?.group === b.group}
                skipped={b.steps.every((n) => logged.get(setKey(steps[n].position, steps[n].set_number))?.outcome === 'skipped')}
                open={activePosition !== null && b.positions.includes(activePosition)}
                onPick={() => { const key = setKey(b.positions[0], 1); setPicked(picked && b.positions.includes(Number(picked.split(':')[0])) ? null : key) }}
                onStart={() => onStartWod(b)} onShowClock={() => setWodExpanded(true)} onWrite={() => setOverlay({ kind: 'result', group: b.group! })} onReopen={() => onReopenWod(b)}
                onRemove={() => { wod.clear(b.group!); setPicked(setKey(b.positions[0], 1)); blockResult.mutate({ group: b.group!, positions: b.positions, input: null }, { onError: () => setError(t('sessions:errors.generic')) }) }}
                onSkip={() => onSkipWod(b)} onTechnique={(r) => setOverlay({ kind: 'technique', row: r })}
              />
          ) : cardRows.length > 1 ? (
              <SupersetCard
                key={`superset-${cardRows[0].position}`} cardRef={(el) => { for (const r of cardRows) cards.current[r.position] = el }}
                number={i + 1} rows={cardRows} logs={s.logs} typed={typed} onType={onType} previousOf={previousOf} activeKey={activeKey} open={activePosition !== null && blocks[i].includes(activePosition)}
                moreAfter={plan.some((st) => isOpen(st) && !blocks[i].includes(st.position))}
                slots={plan.filter((st) => blocks[i].includes(st.position)).map((step) => ({ ...slotOf(rowAt(step.position)!, step.set_number), step }))}
                clockStep={cs.mode === 'work' ? cs.step : null} onShowClock={() => setExpanded(true)}
                onPick={onPick} onLog={onLog} onSkip={onSkip}
                onUnlog={(slot) => write(slot.position, slot.setNumber, null)}
                onStartClock={(slot, seconds, values) => { if (slot.step) startWork(slot.step, seconds, values) }}
                onAddRound={() => onAddSet(...cardRows)} onSkipExercise={onSkipRow}
                onSwap={(row) => setOverlay({ kind: 'swap', row })} onTechnique={(row) => setOverlay({ kind: 'technique', row })}
              />
          ) : cardRows.map((row) => (
              <ExerciseCard
                key={row.position} cardRef={(el) => { cards.current[row.position] = el }}
                number={i + 1} row={row} slots={slotsOf(row)} moreAfter={plan.some((st) => isOpen(st) && st.position !== row.position)} rests={rests.get(row.position) ?? []} logs={s.logs} typed={typed} onType={onType} previous={previousOf(row)} activeKey={activeKey} open={activePosition === row.position}
                clockStep={cs.mode === 'work' ? cs.step : null} onShowClock={() => setExpanded(true)}
                onPick={onPick} onLog={(slot, values) => onLog([{ slot, values }])} onSkip={(slot) => onSkip([slot])}
                onUnlog={(slot) => write(slot.position, slot.setNumber, null)}
                onStartClock={(slot, seconds, values) => { if (slot.step) startWork(slot.step, seconds, values) }}
                onAddSet={() => onAddSet(row)}
                onSkipExercise={() => onSkipExercise(row)}
                onTechnique={() => setOverlay({ kind: 'technique', row })}
              />
          )))}
        </ul>

        <div className="mt-6">
          <button type="button" onClick={() => openFinish()} className={allDone ? PRIMARY : 'flex min-h-[56px] w-full items-center justify-center rounded-full bg-paper-2 px-6 text-[1.05rem] font-medium text-ink active:bg-paper-3 [touch-action:manipulation]'}>{t('sessions:player.end')}</button>
        </div>
      </main>

      {/* "Nästa" is always on screen: on this bar while no clock runs, on the dock and the full clock while one does */}
      {!clockOn && !wodOn ? (
        <div className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-50 mx-auto max-w-[536px]" data-testid="player-bar">
          <div className="flex items-center gap-2 rounded-card bg-ink p-2 text-paper shadow-dock">
            <button type="button" onClick={goBack} disabled={!canBack} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-paper/10 active:bg-paper/20 disabled:opacity-30 [touch-action:manipulation]" aria-label={t('sessions:player.back')}><ChevronLeftIcon size={22} /></button>
            <button type="button" onClick={goNext} className={`flex h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-paper font-semibold text-ink active:scale-[0.98] [touch-action:manipulation] ${skipsSuperset ? 'px-3 text-[0.88rem] leading-[1.15]' : 'px-4 text-[1rem]'}`} data-testid="player-next">
              {/* the long one ("Hoppa över resten av supersetet") takes two lines, and at 320px the arrow's place */}
              <span className={skipsSuperset ? 'line-clamp-2' : 'truncate'}>{nextLabel}</span><NextIcon size={20} className={skipsSuperset ? 'hidden shrink-0 min-[360px]:block' : 'shrink-0'} />
            </button>
            <button type="button" onClick={() => setOverlay({ kind: 'menu' })} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-paper/10 active:bg-paper/20 [touch-action:manipulation]" aria-label={t('sessions:coach.menu')}><MoreIcon size={22} /></button>
          </div>
        </div>
      ) : null}
      {clockOn && !expanded ? <CoachDock clock={clock} scene={scene} onExpand={() => setExpanded(true)} actions={actions} /> : null}
      {clockOn && expanded ? <CoachScreen clock={clock} scene={scene} sound={sound} onToggleSound={toggleSound} onCollapse={() => setExpanded(false)} actions={actions} /> : null}

      {wodOn && !wodExpanded ? <WodDock clock={wod} rows={rows.filter((r) => wod.block!.positions.includes(r.position))} onExpand={() => setWodExpanded(true)} actions={wodActions} /> : null}
      {wodOn && wodExpanded ? <WodScreen clock={wod} steps={steps} rows={rows.filter((r) => wod.block!.positions.includes(r.position))} sound={sound} onToggleSound={toggleSound} onCollapse={() => setWodExpanded(false)} actions={wodActions} /> : null}

      {toast ? (
        <div className={`fixed inset-x-3 z-[65] mx-auto max-w-[536px] animate-rise ${(clockOn && expanded) || (wodOn && wodExpanded) ? 'top-[calc(4.5rem+env(safe-area-inset-top))]' : 'bottom-[calc(5.5rem+env(safe-area-inset-bottom))]'}`} role="status" data-testid="player-toast">
          <div className="flex items-center gap-3 rounded-card bg-ink px-4 py-2 text-paper shadow-dock">
            <p className="min-w-0 flex-1 text-[0.92rem] leading-[1.35]">{toast.text}</p>
            {toast.undo ? <button type="button" onClick={() => { toast.undo?.(); setToast(null) }} className="min-h-[44px] shrink-0 whitespace-nowrap px-2 text-[0.95rem] font-semibold underline underline-offset-4 [touch-action:manipulation]">{t('sessions:player.undo')}</button> : null}
          </div>
        </div>
      ) : null}

      {overlay?.kind === 'finish' ? (
        <FinishSheet
          orgId={orgId} session={s} allDone={allDone} pending={complete.isPending} discarding={discard.isPending} error={error}
          draft={draft} onDraft={(change) => setDraft((d) => ({ ...d, ...change }))}
          uncounted={uncounted.length} onCount={() => { setOverlay(null); setPicked(keyOf(uncounted[0])) }}
          onClose={() => setOverlay(null)} onComplete={(input) => void onComplete(input)} onLater={onLater} onDiscard={() => void onDiscard()} onKeep={keep}
        />
      ) : null}
      {overlay?.kind === 'result' ? (() => {
        const b = formatted.find((x) => x.group === overlay.group)
        if (!b) return null
        const run = wod.runOf(b.group)
        const result = resultOf(b)
        return (
          <WodResultSheet
            key={b.group} block={b} steps={steps} rows={rows.filter((r) => b.positions.includes(r.position))}
            initial={result ?? (run ? resultOfRun(b, run, Date.now()) : {})} editing={!!result} pending={blockResult.isPending}
            onSave={(input) => onSaveResult(b, input, overlay.finishing)} onSkip={() => onSkipWod(b, overlay.finishing)} onClose={() => setOverlay(null)}
          />
        )
      })() : null}
      {overlay?.kind === 'stale' ? (
        <StaleSheet
          session={s} locale={i18n.language} pending={complete.isPending || discard.isPending}
          // a block's time that was never saved is asked for first, on the way to the finish sheet
          onSave={() => { if (formatted.some((b) => wod.runOf(b.group) && !resultOf(b))) openFinish(); else void onComplete(finishInput(s, draft)) }}
          onResume={() => setOverlay(null)} onDiscard={() => void onDiscard()} onKeep={keep}
        />
      ) : null}
      {overlay?.kind === 'technique' ? (
        <Sheet label={exName(overlay.row.exercise)} closeLabel={t('sessions:actions.close')} onClose={() => setOverlay(null)}>
          <div className="pt-4"><ExerciseDetail orgId={orgId} exerciseId={overlay.row.exercise_id} /></div>
          {formatted.some((b) => b.positions.includes(overlay.row.position) && !resultOf(b)) ? (
            <button type="button" onClick={() => setOverlay({ kind: 'swap', row: overlay.row })} className={`${QUIET} mt-4 w-full`}>{t('sessions:player.swap')}</button>
          ) : null}
          <div className="mt-6 border-t border-line-soft pt-5" data-testid="exercise-media">
            <p className="mb-1 text-[0.95rem] font-medium text-ink">{t('sessions:media.addToExercise')}</p>
            <p className="mb-3 text-[0.85rem] text-muted">{t('sessions:media.addToExerciseHint')}</p>
            <SessionMediaPicker orgId={orgId} session={s} exerciseId={overlay.row.exercise_id} />
          </div>
        </Sheet>
      ) : null}
      {overlay?.kind === 'swap' ? (
        <Sheet label={t('sessions:player.swapTitle', { name: exName(overlay.row.exercise) })} closeLabel={t('sessions:actions.close')} onClose={() => setOverlay(null)}>
          <div className="space-y-3 pt-4" data-testid="swap-sheet">
            {overlay.row.swapped_from ? (
              <button type="button" onClick={() => onSwap(overlay.row, overlay.row.swapped_from!.id, exName(overlay.row.swapped_from))} className={MENU_ITEM}>{t('sessions:player.swapBack', { name: exName(overlay.row.swapped_from) })}</button>
            ) : null}
            <ExercisePicker orgId={orgId} autoFocus={false} onClose={() => setOverlay(null)} onPick={(ex) => onSwap(overlay.row, ex.id, exName(ex))} />
          </div>
        </Sheet>
      ) : null}
      {overlay?.kind === 'restart' ? (
        <Sheet label={t('sessions:player.restart')} closeLabel={t('sessions:actions.close')} onClose={() => setOverlay(null)}>
          <div className="pt-4" data-testid="restart-sheet">
            <p className="text-[0.95rem] leading-[1.5] text-ink">{t('sessions:player.restartConfirm')}{s.media.length > 0 ? ` ${t('sessions:actions.abandonMedia')}` : ''}</p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setOverlay(null)} className={QUIET_SMALL}>{t('common:actions.cancel')}</button>
              <button type="button" onClick={() => void onRestart()} disabled={restart.isPending} className={DANGER_SMALL}>{t('sessions:player.restartYes')}</button>
            </div>
          </div>
        </Sheet>
      ) : null}
      {overlay?.kind === 'menu' ? (
        <Sheet label={sessionTitle(s, t, names)} closeLabel={t('sessions:actions.close')} onClose={() => setOverlay(null)}>
          <div className="space-y-2 pt-4" data-testid="session-menu">
            {wodOn ? (
              <>
                <button type="button" onClick={() => { setOverlay(null); wodActions.finish() }} className={MENU_ITEM}>{t('sessions:wod.endNow')}</button>
                <button type="button" onClick={() => { setOverlay(null); wodActions.togglePause() }} className={MENU_ITEM}>{wod.paused ? t('sessions:player.resumeClock') : t('sessions:player.pauseClock')}</button>
              </>
            ) : null}
            {cs.mode === 'work' ? (
              <button type="button" onClick={() => { setOverlay(null); actions.endSet() }} className={MENU_ITEM}>{t('sessions:player.endSet')}</button>
            ) : null}
            {cs.mode === 'work' || countDownRest ? (
              <button type="button" onClick={() => { setOverlay(null); actions.togglePause() }} className={MENU_ITEM}>{clock.paused ? t('sessions:player.resumeClock') : t('sessions:player.pauseClock')}</button>
            ) : null}
            {cs.mode === 'rest' ? (
              <button type="button" onClick={() => { setOverlay(null); actions.skip() }} className={MENU_ITEM}>{t('sessions:coach.skipRest')}</button>
            ) : null}
            <button type="button" onClick={goNext} className={MENU_ITEM}><span>{nextLabel}</span><NextIcon size={20} /></button>
            <button type="button" onClick={goBack} disabled={!canBack} className={MENU_ITEM}><span>{t('sessions:player.back')}</span><ChevronLeftIcon size={20} /></button>
            <button type="button" onClick={doLater} disabled={!canLater} className={MENU_ITEM}>{t('sessions:player.laterExercise')}</button>
            {currentRow ? (
              <button type="button" onClick={() => setOverlay({ kind: 'swap', row: currentRow })} className={MENU_ITEM}>{t('sessions:player.swap')}</button>
            ) : null}
            <button type="button" onClick={toggleSound} aria-pressed={sound} className={MENU_ITEM}>
              <span>{t('sessions:coach.sound')}</span>
              <span className="flex items-center gap-2 text-muted">{sound ? t('sessions:coach.on') : t('sessions:coach.off')}{sound ? <SoundOnIcon size={20} /> : <SoundOffIcon size={20} />}</span>
            </button>
            {/* a correction starts from what was logged: there is nothing to start over */}
            {!s.corrects_session_id ? <button type="button" onClick={() => setOverlay({ kind: 'restart' })} className={MENU_ITEM}>{t('sessions:player.restart')}</button> : null}
            <button type="button" onClick={() => openFinish()} className={MENU_ITEM}>{t('sessions:player.end')}</button>
          </div>
        </Sheet>
      ) : null}
    </div>
  )
}

/**
 * A session that stood open for hours (the owner's list §10 scenario 10) asks first: save it as
 * it stands — dated by its last set, not today (the server does the dating) — go on now, or throw
 * it away (asked once more).
 */
function StaleSheet({ session: s, locale, pending, onSave, onResume, onDiscard, onKeep }: { session: Session; locale: string; pending: boolean; onSave: () => void; onResume: () => void; onDiscard: () => void; onKeep: () => void }) {
  const { t } = useTranslation(['sessions', 'common'])
  const [confirm, setConfirm] = useState(false)
  const day = (ms: number) => new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(ms))
  const short = (ms: number) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(ms))
  return (
    <Sheet label={t('sessions:player.staleTitle')} closeLabel={t('sessions:actions.close')} onClose={onResume}>
      <div className="space-y-3 pt-4" data-testid="stale-sheet">
        <p className="text-[0.95rem] leading-[1.5] text-ink">{t('sessions:player.staleBody', { date: day(Date.parse(s.started_at)) })}</p>
        <button type="button" onClick={onSave} disabled={pending} className={PRIMARY}>{t('sessions:player.staleSave', { date: short(lastActivity(s)) })}</button>
        <button type="button" onClick={onResume} className={`${QUIET} w-full`}>{t('sessions:player.staleResume')}</button>
        {!confirm ? (
          <button type="button" onClick={() => setConfirm(true)} className="block min-h-[44px] w-full text-center text-[0.95rem] text-muted underline decoration-line underline-offset-4 [touch-action:manipulation]">{t('sessions:player.discard')}</button>
        ) : (
          <div className="rounded-control bg-danger/10 p-4">
            <p className="text-[0.95rem] text-ink">{t('sessions:player.discardConfirm')}</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => { onKeep(); setConfirm(false) }} className={QUIET_SMALL}>{t('common:actions.cancel')}</button>
              <button type="button" onClick={onDiscard} disabled={pending} className={DANGER_SMALL}>{t('sessions:player.discardYes')}</button>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  )
}

/** Time since the session started, ticking once a second on its own so the player does not re-render for it. */
function Elapsed({ since }: { since: string }) {
  const { i18n } = useTranslation()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])
  const start = new Date(since).getTime()
  // a session left open for hours says the day it started, not "451:11:29"
  if (now - start > STALE_MS) return <span>{new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short' }).format(start)}</span>
  return <span role="timer">{formatClock((now - start) / 1000)}</span>
}
