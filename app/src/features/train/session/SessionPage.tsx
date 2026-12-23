import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
import { breakAfterSlash } from '@/lib/text'
import {
  SESSION_LIMITS, useAdjustSession, useBlockResult, useCompleteSession, useDiscardSession, useLogSet, useRestartSession, useSession,
  type ActualSetInput, type BlockResult, type CoachBlock, type CoachStep, type PreviousSets, type Session, type SetLogInput, type SnapshotRow,
} from '@/hooks/useSessions'
import { buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Sheet } from '@/components/ui/Sheet'
import { SessionRecord } from '@/features/sessions/SessionRecord'
import { FavoriteStar } from '@/features/train/favorites/FavoriteStar'
import { primeCues, setSoundOn, soundOn } from './coach/cues'
import { goEndingWith, goInHand, keyOf, lacksCount, nextOpen, restAfter, restBeforeNext, roundEndedBy, roundsOf, sameBlock, withAdded } from './coach/flow'
import { forgetSession, useStored } from './coach/stored'
import { LATE_MS, useCoachClock, useWakeLock } from './coach/useCoachClock'
import { useWodClock } from './coach/useWodClock'
import { resultOfRun } from './coach/wodTimeline'
import { CoachDock, CoachScreen, type ClockActions, type ClockScene } from './CoachClockView'
import { DANGER_SMALL, PRIMARY, QUIET, QUIET_SMALL } from '@/components/soft/soft'
import { roundSize } from './ask'
import { ClipsCovered, ExerciseClip } from './Clip'
import { ExerciseCard } from './ExerciseCard'
import { BlockSheet, ExerciseFilm, ExerciseSheet, MENU_ITEM, type MenuAction } from './ExerciseLayers'
import { FinishSheet, finishInput, type FinishDraft } from './FinishSheet'
import { IntervalCard, IntervalResult, intervalText, isIntervals } from './IntervalCard'
import { LIST_MIN, ListCard } from './ListCard'
import type { Rests } from './RestRow'
import { editKey, readValues, startValues, type SetSlot, type SetValues } from './SetFields'
import { SetModule, type LoggedSet, type ModuleSet } from './SetModule'
import { SupersetCard } from './SupersetCard'
import { WodCard } from './WodCard'
import { WodDock, WodScreen, type WodActions } from './WodClockView'
import { WodResultSheet } from './WodResultSheet'
import { UNDO_MS } from './media/SessionMediaPicker'
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, CloseIcon, MoreIcon, NextIcon, SoundOffIcon, SoundOnIcon } from './icons'
import { createTapGuard } from './coach/tapGuard'
import { STALE_MS, isStale, lastActivity } from './stale'
import { useBackLayers } from './useBackLayers'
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

type Overlay =
  | null | { kind: 'finish' } | { kind: 'menu' } | { kind: 'jump' } | { kind: 'restart' } | { kind: 'stale' }
  /** The film of an exercise that shares its card. */
  | { kind: 'film'; row: SnapshotRow }
  /** The menu of an exercise, of a card with several. */
  | { kind: 'exercise'; row: SnapshotRow } | { kind: 'card'; index: number } | { kind: 'swap'; row: SnapshotRow }
  | { kind: 'intervals'; row: SnapshotRow }
  | { kind: 'result'; group: string; /** On the way to the finish sheet. */ finishing?: boolean }
type Toast = { id: number; text: string; undo: (() => void) | null }

/** One card of the page. `blocks` = the blocks it holds, by their place in the order. */
type Card = { kind: 'exercise' | 'intervals' | 'superset' | 'wod' | 'list'; blocks: number[]; rows: SnapshotRow[]; wod: CoachBlock | null }

/** The sets the person added to a row, by their number. */
type Extras = Record<number, number[]>
const readExtras = (kept: Record<string, unknown>): Extras => Object.fromEntries(Object.entries(kept).filter(([, n]) => Array.isArray(n))) as Extras

/** A set that ran out while nobody looked is ticked when they are back within this; after longer it was left, not done. */
const TICK_LATE_MS = 10 * 60_000

const groupOf = (r: SnapshotRow) => blockLetter(r.superset_group)

/**
 * The player: the session as the coach script the server computed (`session.coach`). It takes over the
 * whole screen — the app's menus are for between sessions.
 *
 * Everything is open (Erik, 2026-12-23; docs/superpowers/specs/2026-12-23-session-view-design.md): a
 * card per exercise with its film, what to do and a row per set. Nothing opens, closes or moves by
 * itself. A row is tapped to log that set alone, in a module over the whole page (`picked`, SetModule);
 * saving it writes that set at once, closes the module and leaves the page where it was. The rest the
 * script gives it starts in the dock; it stands under the set's row too, where one tap starts it (RestRow). A timed set runs on the clock, which ticks it off when it runs
 * out; timed sets hand over to each other without a tap, so an interval workout plays by itself. The
 * session is ended from the button at the very bottom, never by itself.
 *
 * "Back" on the phone closes what lies over the page, one layer at a time (useBackLayers); only from the
 * exercises themselves it goes to Idag.
 *
 * Every set can be reached from every state by scrolling. What a clock adds has its ways out on the
 * dock, on the full clock and in the session's menu (docs/SESSION-PLAYER-STATES.md): pause, end the set
 * now, skip the rest, "Nästa övning" — which saves what was done (a running interval with the time
 * actually done, 40 of 60 s) and marks the rest of the exercise skipped on the server (`skip-rest`).
 * What can be done with an exercise (swap it, do it later, skip it, add a set) is in the menu of its
 * card. Instead of asking first, these show "Ångra" for a few seconds. Every action that moves the
 * session on goes through one tap guard, so a double tap moves one step.
 *
 * An ordinary superset is one card with a row per round (SupersetCard): its sets that are done in one
 * go are saved with one tap, one write each in the order they were done, and rest once, after the last
 * one. Many timed sets of one exercise are one card with one button (IntervalCard), many exercises of
 * one set each are one list (ListCard).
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
  /** The set whose module is open, by its key. */
  const [picked, setPicked] = useState<string | null>(null)
  /** What is typed for a set and not logged yet, by editKey: the cards show it, and the clock logs it when it starts or ends the set by itself. */
  const [typed, setTyped] = useState<Record<string, SetValues>>({})
  const [extras, setExtras] = useStored<Extras>('extras', s.id, readExtras)
  /**
   * The set whose rest the person started themselves. It counts as taken: saving that set, or one before
   * it, starts no new one. Over once another clock starts.
   */
  const [rested, setRested] = useStored<{ step?: string }>('rested', s.id, (kept) => (typeof kept.step === 'string' && !isStale(s) ? { step: kept.step } : {}))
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
  /** What comes after the rest that runs. One the person started goes on from its own set: the ones before it may be done and not written down. */
  const nextAfterRest = (done: CoachStep) => (rested.step === keyOf(done) ? nextOpen(plan, done, (st) => isOpen(st) && plan.indexOf(st) > plan.indexOf(done)) : null) ?? nextAfter(done)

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
      if (Date.now() - endedAt > TICK_LATE_MS) { setExpanded(false); return }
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

  /** Where the session is by the script: the set that runs, else what comes after the last one ticked. */
  const following = cs.mode === 'work' ? stepAt(cs.step)
    : wodTicking ? steps.find((st) => wod.block!.positions.includes(st.position)) ?? null
    : nextOpen(plan, stepAt(cs.mode === 'rest' ? cs.step : last), isOpen)

  // The player owns the screen: nothing behind it scrolls.
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])

  /** Only when the person asks to go somewhere ("Hoppa till", "Nästa övning"). */
  const goTo = (position: number) => cards.current[position]?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })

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
    setRested({})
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
   * straight on. `endedAt`: when it was done, if that was not now. Answers whether the next set
   * started by itself.
   */
  function proceed(ticked: CoachStep[], endedAt = Date.now()): boolean {
    const done = ticked[ticked.length - 1]
    const next = nextAfter(done, ticked)
    // the person started the rest themselves and writes the set down afterwards: that rest is the one
    const own = stepAt(rested.step ?? null)
    if (next && own && plan.indexOf(done) <= plan.indexOf(own) && (cs.mode === 'rest' || sameBlock(done, own))) return false
    setLast(keyOf(done))
    setRested({})
    if (!next) {
      clock.stop()
      setExpanded(false)
      return false
    }
    if (wodTicking) return false // a set ticked while a block's clock runs: that clock is the one on screen
    // a list of small things has no rest between them unless the plan says so: no clock over a warm-up
    const written = restBeforeNext(plan, done, (st) => isOpen(st) && !ticked.includes(st), rows)
    const rest = written === null && cardOf(done.position)?.kind === 'list' ? 0 : written
    if (rest !== 0) { clock.startRest(keyOf(done), rest, endedAt); return false }
    if (startsItself(done, next) && Date.now() - endedAt <= LATE_MS) { startNext(next); return true }
    clock.stop()
    setExpanded(false)
    return false
  }

  /** Tick sets done in one go, the ones left out of it marked skipped. Another set's clock that still runs is saved first, with the time done. */
  function tick(sets: Array<{ step: CoachStep; values: SetLogInput }>) {
    const running = cs.mode === 'work' && !sets.some((x) => keyOf(x.step) === cs.step) ? settleWork() : null
    for (const { step, values } of sets) write(step.position, step.set_number, values)
    setPicked(null)
    proceed([...(running ? [running.step] : []), ...sets.map((x) => x.step)])
  }

  /** A rest is over (or skipped): after timed work the next timed set starts by itself — not over another set the person has taken in hand. */
  function handOver(key: string) {
    const done = stepAt(key)
    const next = done ? nextAfterRest(done) : null
    const busy = picked !== null && !isDone(picked) && (!next || picked !== keyOf(next))
    // a rest the person started after a set they have not written down: they go on themselves too
    const alone = rested.step === key && !!done && isOpen(done)
    if (done && next && !busy && !alone && startsItself(done, next)) startNext(next)
    else { clock.stop(); setExpanded(false) }
  }

  /** The rest under a row is tapped: it starts, whatever is written down. The one that runs is shown large. */
  const onRest = guard((step: CoachStep, seconds: number) => {
    const key = keyOf(step)
    if (restingAt === key) { setExpanded(true); return }
    primeCues()
    settleWork()
    wod.pause()
    setExpanded(false)
    setLast(key)
    setRested({ step: key })
    clock.startRest(key, seconds)
  })

  /** A row is tapped. Behind the guard: the second tap of a double tap on "Spara" lands on the page, and must not open what is under it. */
  const onOpen = guard((key: string) => setPicked(key))

  /** The module is saved: `sets` with their numbers, `out` = exercises left out of the round. */
  const onSave = guard((sets: LoggedSet[], out: SetSlot[]) => {
    primeCues()
    const done = sets.filter(({ slot }) => slot.log && slot.log.outcome !== 'skipped')
    // a set that was already done is only corrected: no clock is touched
    for (const { slot, values } of done) {
      const key = editKey(rowAt(slot.position)!, slot, variant)
      if ((sets.length === 1 && out.length === 0) || typed[key]) write(slot.position, slot.setNumber, values)
      setTyped(({ [key]: _saved, ...others }) => others)
    }
    // a skipped set done after all rests like a new one
    const fresh = [
      ...sets.filter((x) => !done.includes(x)),
      ...out.filter((slot) => !slot.log).map((slot): { slot: SetSlot; values: SetLogInput } => ({ slot, values: { skipped: true } })),
    ].flatMap(({ slot, values }) => (slot.step ? [{ step: slot.step, values }] : [])).sort((a, b) => plan.indexOf(a.step) - plan.indexOf(b.step))
    if (fresh.length > 0) { tick(fresh); return }
    const at = uncounted.findIndex((st) => sets.some(({ slot }) => slot.key === keyOf(st)))
    const more = at === -1 ? undefined : uncounted[at + 1] // its number is written: the next one that lacks its own
    setPicked(more ? keyOf(more) : null)
  })

  /** What was done of a list, or of intervals nobody ran the clock for: written as it was planned, with no rest after it. "Ångra" takes back exactly this. */
  function logPlanned(sets: ModuleSet[], left: SetSlot[], text: string) {
    const write1 = (slot: SetSlot, input: SetLogInput | null) => write(slot.position, slot.setNumber, input)
    for (const { row, slot } of sets) write1(slot, readValues(row, slot, startValues(row, slot, s.logs, variant, i18n.language)))
    for (const slot of left) write1(slot, { skipped: true })
    const touched = [...sets.map((x) => x.slot), ...left]
    show(text, () => { for (const slot of touched) write1(slot, null) })
  }

  /**
   * Sets were just skipped. When it was the set the session stood at in a superset and its round is over
   * with it, the round rests as it would have after that set — from when the last set that was done
   * ended, when that one's own rest is still running.
   */
  function afterSkip(gone: CoachStep[]) {
    const left = (st: CoachStep) => isOpen(st) && !gone.includes(st)
    if (cs.mode === 'idle') setLast(keyOf(gone[gone.length - 1]))
    if (!plan.some(left)) {
      clock.stop()
      setExpanded(false)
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

  /** One more set of an exercise — of every exercise of a superset: one more round. It is one more row of the card. */
  function onAddSet(...to: SnapshotRow[]) {
    const next = to.map((row) => ({ position: row.position, n: Math.max(0, ...slotsOf(row).map((x) => x.setNumber)) + 1 }))
    setExtras((e) => ({ ...e, ...Object.fromEntries(next.map(({ position, n }) => [position, [...(e[position] ?? []), n]])) }))
    setOverlay(null)
  }

  // ── where the person is, and the ways out ────────────────────────────────────────────────
  const resting = cs.mode === 'rest' ? stepAt(cs.step) : null
  /** The row whose rest is being counted down: the last set of what was done in one go. */
  const restingAt = resting && cs.mode === 'rest' && cs.endsAt !== null ? keyOf(goInHand(plan, resting, () => true).at(-1)!) : null
  /** A rest the person started: the sets before it may be done and not written down, so nothing is skipped after it. */
  const ownRest = !!resting && rested.step === keyOf(resting)
  /** Resting after a finished exercise: the set the clock names, not begun yet. undefined = no rest, or something is left of the exercise. */
  const coming = resting && !plan.some((st) => isOpen(st) && sameBlock(st, resting)) ? nextAfter(resting) : undefined
  /** The exercise the clock is on: the one being worked, or resting between its sets. null = no clock runs. */
  const currentPosition = ((): number | null => {
    if (wod.block && (wodTicking || cs.mode === 'idle')) return wod.block.positions[0]
    if (cs.mode === 'work') return stepAt(cs.step)?.position ?? null
    if (cs.mode === 'rest' && resting) return coming === undefined ? resting.position : coming?.position ?? resting.position
    return null
  })()
  const currentBlock = currentPosition === null ? -1 : blockIndexOf(currentPosition)
  const openOutside = (bi: number) => plan.some((st) => isOpen(st) && blockIndexOf(st.position) !== bi)
  /** Several exercises that share a letter, without a clock around them. */
  const isSuperset = (bi: number) => (blocks[bi]?.length ?? 0) > 1 && !wodAt(bi)
  /** "Nästa" would skip sets of a superset: the button says so. */
  const skipsSuperset = !coming && !ownRest && isSuperset(currentBlock) && plan.some((st) => isOpen(st) && blockIndexOf(st.position) === currentBlock)
  const nextLabel = skipsSuperset ? t('sessions:player.skipSuperset') : coming || openOutside(currentBlock) ? t('sessions:player.next') : t('sessions:player.toFinish')
  const nameOfBlock = (bi: number) => (blocks[bi] ?? []).map((p) => exName(rowAt(p)?.exercise)).join(' + ')

  /** The first open set outside block `bi` — after it in the order, else before it. */
  const openOutsideBlock = (bi: number, exclude: Set<string>) => {
    const open = (st: CoachStep) => isOpen(st) && !exclude.has(keyOf(st)) && blockIndexOf(st.position) !== bi
    return plan.find((st) => open(st) && blockIndexOf(st.position) > bi) ?? plan.find(open) ?? null
  }

  /**
   * Skip what is left of block `bi` (what is logged stays; the server marks the rest skipped).
   * "Ångra" un-logs the skipped sets. `aside`: a block the clock is not on — it is not touched.
   * Answers where the session goes on (null: nothing is left).
   */
  function skipBlock(bi: number, saved: { step: CoachStep; worked: number } | null, aside = false): CoachStep | null {
    const block = blocks[bi] ?? []
    const exclude = new Set(saved ? [keyOf(saved.step)] : [])
    const open = steps.filter((st) => block.includes(st.position) && isOpen(st) && !exclude.has(keyOf(st)))
    for (const st of open) exclude.add(keyOf(st))
    const target = openOutsideBlock(bi, exclude)
    if (!aside || !target) { clock.stop(); setExpanded(false) }
    setPicked(null)
    setExtras((e) => Object.fromEntries(Object.entries(e).filter(([p]) => !block.includes(Number(p)))))
    const parts = [savedText(saved)]
    if (open.length > 0) {
      sendAdjust({ kind: 'skip-rest', position: block[0], block: block.length > 1 })
      parts.push(t('sessions:player.toastSkipped', { name: nameOfBlock(bi) }))
    }
    const text = parts.filter(Boolean).join(' · ')
    if (text) show(text, open.length > 0 ? () => { for (const st of open) write(st.position, st.set_number, null) } : null)
    return target
  }

  /** "Nästa övning" while a clock runs: on to the next one that is left, or to the finish. */
  const goNext = guard(() => {
    setOverlay(null)
    // in the middle of a block with a clock: the clock ends and the result sheet comes up
    if (wod.block && currentPosition !== null && wod.block.positions.includes(currentPosition)) { wod.finish(); return }
    // resting after a finished exercise: on to the one that comes — it has not begun, so nothing is skipped
    if (coming) { clock.stop(); setExpanded(false); goTo(coming.position); return }
    if (currentPosition === null) return
    if (ownRest) { clock.stop(); setExpanded(false) }
    const target = ownRest ? openOutsideBlock(currentBlock, new Set()) : skipBlock(currentBlock, settleWork())
    if (target) goTo(target.position)
    else setOverlay({ kind: 'finish' })
  })

  /** "Gör övningen senare": the block moves last in the session's order (nothing is skipped). */
  const doLater = guard((bi: number) => {
    setOverlay(null)
    if (!openOutside(bi)) return
    let saved: ReturnType<typeof settleWork> = null
    if (bi === currentBlock) {
      saved = settleWork()
      clock.stop()
      wod.pause()
      setExpanded(false)
      setWodExpanded(false)
      setLast(null)
    }
    const before = blocks.flat()
    sendAdjust({ kind: 'order', order: [...blocks.filter((_, i) => i !== bi).flat(), ...blocks[bi]] })
    show([savedText(saved), t('sessions:player.toastLater', { name: nameOfBlock(bi) })].filter(Boolean).join(' · '), () => sendAdjust({ kind: 'order', order: before }))
  })

  function onSwap(row: SnapshotRow, exerciseId: string, name: string) {
    setOverlay(null)
    const previous = row.swapped_from ? row.exercise_id : null
    sendAdjust({ kind: 'swap', position: row.position, exerciseId })
    show(t('sessions:player.toastSwapped', { name }), () => sendAdjust({ kind: 'swap', position: row.position, exerciseId: previous }))
  }

  /** What is left of the exercise (its whole superset) is skipped, from the menu of its card. */
  const onSkipExercise = guard((row: SnapshotRow) => {
    setOverlay(null)
    const bi = blockIndexOf(row.position)
    const on = cs.mode === 'idle' ? (wodTicking ? wod.block!.positions[0] : null) : stepAt(cs.step)?.position ?? null
    if (on !== null && blockIndexOf(on) !== bi) skipBlock(bi, null, true)
    else skipBlock(bi, settleWork())
  })

  /** One exercise of a superset is skipped for the rest of the session; the others go on. A running set of it is saved with its time first. */
  const onSkipRow = guard((row: SnapshotRow) => {
    setOverlay(null)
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
    setPicked(null)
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
  /** The result is written: the sets it stands for come from the server. */
  function onSaveResult(b: CoachBlock, input: BlockResult, finishing = false) {
    setError(null)
    blockResult.mutate({ group: b.group!, positions: b.positions, input }, {
      onSuccess: () => wod.clear(b.group!),
      // back to the page: the card still has its time, to save again
      onError: () => { setError(t('sessions:wod.saveFailed')); setOverlay(null) },
    })
    setOverlay(null)
    if (finishing) openFinish(b)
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
   * "Klar med passet": the clock waits while the sheet is open (closing it cuts nothing short). A block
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
      leave(() => navigate(href('/train'), s.assignment_id && !s.corrects_session_id ? { state: { finishedAssignmentId: s.assignment_id } } : undefined))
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
    leave(() => navigate(href('/train')))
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
      leave(() => navigate(href('/train')))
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
      leave(() => navigate(href(`/train/session/${fresh.id}`), { replace: true }))
    } catch { if (wanted()) { setOverlay(null); setError(t('sessions:errors.generic')) } }
  }

  function toggleSound() {
    const next = !sound
    setSoundOn(next)
    setSound(next)
    if (next) primeCues()
  }

  const onType = (key: string, values: SetValues) => setTyped((all) => ({ ...all, [key]: values }))

  // What the clock is about right now.
  const anchor = cs.mode === 'idle' ? null : stepAt(cs.step)
  /** A block with a clock is announced by its kind ("AMRAP 12 min"), not by its first movement. */
  const labelFor = (st: CoachStep | null): string | null => {
    const b = st ? wodOf(st) : null
    return b ? formatTitle(b.format!, rows.filter((r) => b.positions.includes(r.position)), t as never) : null
  }
  let scene: ClockScene = { focus: null, focusAsk: '', focusLabel: null, rounds: 0, nextRound: null, block: [], restAfter: null, after: null, afterLabel: null, sameExercise: false }
  if (cs.mode !== 'idle' && anchor) {
    const after = cs.mode === 'rest' ? nextAfterRest(anchor) : nextAfter(anchor)
    const focus = cs.mode === 'work' ? anchor : after
    const of = focus ?? anchor
    /** A rest that leads into a round of a superset: what is done in one go there. */
    const go = cs.mode === 'rest' && after?.round && !wodOf(after) && !(sameBlock(after, anchor) && after.round === anchor.round) ? goInHand(plan, after, isOpen) : []
    scene = {
      focus,
      focusAsk: cs.mode === 'rest' && focus ? comingText(rowAt(focus.position)!, focus, s.logs, variant, t) : '',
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
  const rests = new Map(playedRests(orderedRows, s.snapshot.blocks).map((r, i) => [orderedRows[i].position, r]))
  // the length the workout's maker gave it, else the script's estimate — the same number Idag shows
  const minutes = s.workout.est_duration_min ?? (s.coach.totals.estimated_s > 0 ? Math.max(1, Math.round(s.coach.totals.estimated_s / 60)) : null)
  const countDownRest = cs.mode === 'rest' && cs.endsAt !== null
  /** The rests as the rows show them; after the last set of the session there is none. */
  const breaks: Rests = { after: (st) => (st === plan.at(-1) ? null : restAfter(st, rows)), running: restingAt, left: clock.seconds, onTap: onRest }

  // ── the cards ────────────────────────────────────────────────────────────────────────────
  const cardList = ((): Card[] => {
    const all = blocks.map((positions, bi): Card => {
      const cardRows = positions.map((p) => rowAt(p)!)
      const b = wodAt(bi)
      return { kind: b ? 'wod' : cardRows.length > 1 ? 'superset' : isIntervals(cardRows[0]) && slotsOf(cardRows[0]).length === cardRows[0].prescription.sets.length ? 'intervals' : 'exercise', blocks: [bi], rows: cardRows, wod: b }
    })
    const small = (c: Card | undefined) => c?.kind === 'exercise' && slotsOf(c.rows[0]).length === 1
    const out: Card[] = []
    for (let i = 0; i < all.length;) {
      let end = i
      while (small(all[end])) end++
      if (end - i >= LIST_MIN) { const run = all.slice(i, end); out.push({ kind: 'list', blocks: run.flatMap((c) => c.blocks), rows: run.flatMap((c) => c.rows), wod: null }); i = end }
      else { out.push(all[i]); i++ }
    }
    return out
  })()
  const cardOf = (position: number) => cardList.find((c) => c.rows.some((r) => r.position === position)) ?? null
  const titleOf = (c: Card): string => c.wod ? formatTitle(c.wod.format!, c.rows, t as never)
    : c.kind === 'superset' ? c.rows.map((r) => exName(r.exercise)).join(' + ')
    : c.kind === 'list' ? t(c === cardList[0] && cardList.length > 1 ? 'sessions:view.warmup' : 'sessions:view.list')
    : exName(c.rows[0].exercise)
  const openIn = (c: Card) => plan.filter((st) => isOpen(st) && c.rows.some((r) => r.position === st.position))
  const slotsIn = (c: Card) => plan.filter((st) => c.rows.some((r) => r.position === st.position)).map((step) => ({ ...slotOf(rowAt(step.position)!, step.set_number), step }))
  /** What a card still lacks: "set 3 och 4 saknas", "inget loggat", "inget resultat". null = nothing. */
  const lacks = (c: Card): string | null => {
    const open = openIn(c)
    if (open.length === 0) return null
    if (c.wod) return t('sessions:view.noResult')
    const all = slotsIn(c)
    if (open.length === all.length) return t('sessions:view.nothingLogged')
    if (c.kind === 'list' || c.kind === 'intervals') return t('sessions:view.count', { done: all.length - open.length, total: all.length })
    const numbers = [...new Set(open.map((st) => (c.kind === 'superset' ? st.round! : st.set_number)))]
    const list = new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(numbers.map(String))
    return t(c.kind === 'superset' ? 'sessions:view.roundsMissing' : 'sessions:view.setsMissing', { list })
  }
  const restOf = (c: Card) => plan.some((st) => isOpen(st) && !c.rows.some((r) => r.position === st.position))
  /** A card's own green button ("Starta klockan") waits: the one at the bottom is quiet, so there is one green at a time. */
  const clockWaits = cardList.some((c) => (c.kind === 'wod' || c.kind === 'intervals') && openIn(c).length > 0)

  /** The menu of a card, or of one exercise in it. */
  const actionsFor = (row: SnapshotRow): MenuAction[] => {
    const c = cardOf(row.position)!
    const bi = blockIndexOf(row.position)
    const alone = c.kind === 'exercise' || c.kind === 'intervals' || c.kind === 'list'
    const open = plan.filter((st) => st.position === row.position && isOpen(st))
    const done = c.wod ? !!resultOf(c.wod) : false
    return [
      ...(c.kind === 'exercise' && slotsOf(row).length < SESSION_LIMITS.setsMax ? [{ key: 'add', label: t('sessions:coach.addSet'), run: () => onAddSet(row) }] : []),
      ...(!done ? [{ key: 'swap', label: t('sessions:player.swap'), run: () => setOverlay({ kind: 'swap', row }) }] : []),
      ...(alone && open.length > 0 && openOutside(bi) ? [{ key: 'later', label: t('sessions:player.laterExercise'), run: () => doLater(bi) }] : []),
      ...(!c.wod && open.length > 0 ? [{ key: 'skip', label: t('sessions:coach.skipExercise'), run: () => (alone ? onSkipExercise(row) : onSkipRow(row)) }] : []),
    ]
  }
  const actionsForCard = (c: Card): MenuAction[] => {
    const bi = c.blocks[0]
    const open = openIn(c).length > 0
    const b = c.wod
    if (c.kind === 'list') return []
    return [
      ...(c.kind === 'superset' && roundsOf(plan, slotsIn(c)[0].step) < SESSION_LIMITS.setsMax ? [{ key: 'add', label: t('sessions:coach.addRound'), run: () => onAddSet(...c.rows) }] : []),
      ...(open && openOutside(bi) ? [{ key: 'later', label: t('sessions:view.later'), run: () => doLater(bi) }] : []),
      ...(open ? [{ key: 'skip', label: t(b ? 'sessions:wod.skip' : 'sessions:player.skipSuperset'), run: () => (b ? onSkipWod(b) : onSkipExercise(c.rows[0])) }] : []),
      ...(b && resultOf(b) ? [{ key: 'remove', label: t('sessions:view.removeResult'), run: () => {
        setOverlay(null)
        wod.clear(b.group!)
        blockResult.mutate({ group: b.group!, positions: b.positions, input: null }, { onError: () => setError(t('sessions:errors.generic')) })
      } }] : []),
    ]
  }

  // ── the module of the tapped set ─────────────────────────────────────────────────────────
  const module = ((): { who: string | null; title: string; saveLabel: string; film: boolean; sets: ModuleSet[] } | null => {
    if (!picked) return null
    const [position, n] = picked.split(':').map(Number)
    const row = rowAt(position)
    const c = row && cardOf(position)
    if (!row || !c || c.wod) return null
    const slot = slotOf(row, n)
    if (c.kind === 'superset') {
      const step = stepAt(picked)
      if (!step) return null
      const go = goInHand(plan, step, () => true)
      return {
        who: go.length === 1 ? exName(row.exercise) : t(c.rows.length > 2 ? 'sessions:view.circuit' : 'workouts:superset.title'), film: false,
        title: t('sessions:coach.roundOf', { n: step.round, total: roundsOf(plan, step) }), saveLabel: t('sessions:view.saveRound', { n: step.round }),
        sets: go.map((st) => ({ row: rowAt(st.position)!, slot: slotOf(rowAt(st.position)!, st.set_number) })),
      }
    }
    const total = slotsOf(row).length
    const name = exName(row.exercise)
    const alone = { film: false, title: name, saveLabel: t('sessions:coach.save'), sets: [{ row, slot }] }
    if (c.kind === 'list') return { ...alone, film: true, who: t('sessions:view.listOf', { name: titleOf(c), n: c.rows.indexOf(row) + 1, total: c.rows.length }) }
    if (total === 1) return { ...alone, who: null }
    return { ...alone, who: name, title: slot.planned ? t('sessions:coach.setOf', { n, total }) : t('sessions:coach.extraSetN', { n }), saveLabel: t('sessions:view.saveSet', { n }) }
  })()
  /** Closed without saving: what was typed is forgotten — not for a set the clock runs, which is saved with it. */
  function closeModule() {
    const keys = module?.sets.filter((x) => x.slot.key !== (cs.mode === 'work' ? cs.step : null)).map((x) => editKey(x.row, x.slot, variant)) ?? []
    setTyped((all) => Object.fromEntries(Object.entries(all).filter(([k]) => !keys.includes(k))))
    setPicked(null)
  }
  const layerOpen = !!module || overlay?.kind === 'film' || overlay?.kind === 'intervals'
  /** What lies over the page right now and how each is closed, the lowest first (their z-order below): "back" on the phone takes the top one. */
  const closeOverlay = () => setOverlay(null)
  const sheetOpen = overlay !== null && overlay.kind !== 'film' && overlay.kind !== 'intervals'
  const leave = useBackLayers([
    ...(module ? [closeModule] : []),
    ...(overlay && !sheetOpen ? [closeOverlay] : []),
    ...(clockOn && expanded ? [() => setExpanded(false)] : []),
    ...(wodOn && wodExpanded ? [() => setWodExpanded(false)] : []),
    ...(sheetOpen ? [closeOverlay] : []),
  ])
  const covered = layerOpen || overlay !== null || (clockOn && expanded) || (wodOn && wodExpanded)
  const docked = (clockOn && !expanded) || (wodOn && !wodExpanded)

  return (
    <div className="fixed inset-0 z-[45] overflow-y-auto overflow-x-hidden overscroll-contain bg-paper" data-testid="player">
      <div inert={layerOpen}>
      <header className="sticky top-0 z-10 bg-paper/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[560px] items-center gap-2 px-3 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))]">
          <Link to={href('/train')} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-ink active:bg-paper-2 [touch-action:manipulation]" aria-label={t('sessions:coach.leave')}><CloseIcon /></Link>
          <JumpTitle title={sessionTitle(s, t, names)} label={t('sessions:view.jump')} onJump={cardList.length >= JUMP_MIN ? () => setOverlay({ kind: 'jump' }) : null}>
            <Elapsed since={s.started_at} /> · {t('sessions:coach.setsProgress', { done: doneSets, total: totalSets })}
          </JumpTitle>
          <button type="button" onClick={() => setOverlay({ kind: 'menu' })} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-ink active:bg-paper-2 [touch-action:manipulation]" aria-label={t('sessions:coach.menu')}><MoreIcon /></button>
        </div>
        <div className="h-1 bg-paper-3" role="progressbar" aria-valuemin={0} aria-valuemax={totalSets} aria-valuenow={doneSets}>
          <div className="h-full rounded-r-full bg-accent transition-[width] duration-500 ease-out" style={{ width: `${totalSets ? (doneSets / totalSets) * 100 : 0}%` }} />
        </div>
      </header>

      <main className="mx-auto max-w-[560px] px-4 pb-36 pt-4">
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

        <ClipsCovered.Provider value={covered}>
          <ul className="m-0 list-none space-y-4 p-0">
            {cardList.map((c, index) => {
              const [row] = c.rows
              const card = { cardRef: (el: HTMLLIElement | null) => { for (const r of c.rows) cards.current[r.position] = el }, orgId, clockStep: cs.mode === 'work' ? cs.step : null, onOpen }
              const several = { onFilm: (r: SnapshotRow) => setOverlay({ kind: 'film', row: r }), onMenu: () => setOverlay({ kind: 'card', index }) }
              if (c.wod) {
                const b = c.wod
                return (
                  <WodCard
                    key={`block-${b.group}`} cardRef={card.cardRef} orgId={orgId} {...several} block={b} rows={c.rows} result={resultOf(b)} run={wod.runOf(b.group)} live={wod.block?.group === b.group}
                    skipped={b.steps.every((n) => logged.get(setKey(steps[n].position, steps[n].set_number))?.outcome === 'skipped')}
                    onStart={() => onStartWod(b)} onShowClock={() => setWodExpanded(true)} onWrite={() => setOverlay({ kind: 'result', group: b.group! })} onReopen={() => onReopenWod(b)}
                  />
                )
              }
              if (c.kind === 'superset') return <SupersetCard key={`superset-${row.position}`} {...card} {...several} rows={c.rows} logs={s.logs} last={!restOf(c) && index === cardList.length - 1} slots={slotsIn(c)} breaks={breaks} />
              if (c.kind === 'list') {
                const items = c.rows.map((r) => ({ row: r, slot: slotsOf(r)[0] }))
                const left = items.filter((x) => !x.slot.log)
                return <ListCard key={`list-${row.position}`} {...card} title={titleOf(c)} items={items} breaks={breaks} onAll={guard(() => logPlanned(left, [], t('sessions:view.toastAll', { count: left.length })))} onMenu={several.onMenu} />
              }
              const single = { ...card, row, slots: slotsOf(row), rests: rests.get(row.position) ?? [], previous: previousOf(row), onMenu: () => setOverlay({ kind: 'exercise', row }) }
              if (c.kind === 'exercise') return <ExerciseCard key={row.position} {...single} logs={s.logs} breaks={breaks} />
              const next = openIn(c)[0]
              const { clockStep: _clock, onOpen: _open, ...intervals } = single
              return (
                <IntervalCard
                  key={row.position} {...intervals} running={cs.mode !== 'idle' && anchor?.position === row.position && !!next}
                  onStart={guard(() => { if (next) startWork(next, next.work_s ?? 0) })} onShowClock={() => setExpanded(true)} onResult={() => setOverlay({ kind: 'intervals', row })}
                />
              )
            })}
          </ul>
        </ClipsCovered.Provider>

        <div className="mt-7">
          <button type="button" onClick={guard(() => openFinish())} className={clockWaits ? 'flex min-h-[56px] w-full items-center justify-center gap-2 rounded-full bg-paper-3 px-6 text-[1.05rem] font-semibold text-ink active:bg-line-soft [touch-action:manipulation]' : PRIMARY}><CheckIcon size={22} />{t('sessions:player.end')}</button>
        </div>
      </main>
      </div>

      {module ? (
        <SetModule
          key={module.sets.map((x) => x.slot.key).join()} {...module}
          film={module.film ? <ExerciseClip orgId={orgId} exerciseId={module.sets[0].row.exercise_id} className="mx-auto mt-4 !w-auto max-w-full rounded-card [height:clamp(120px,calc(100dvh-500px),320px)]" /> : null}
          logs={s.logs} typed={typed} onType={onType} clockStep={cs.mode === 'work' ? cs.step : null} onShowClock={() => { setPicked(null); setExpanded(true) }}
          onSave={onSave} onSkip={onSkip} onUnlog={(slots) => { for (const slot of slots) write(slot.position, slot.setNumber, null); setPicked(null) }}
          onStartClock={(slot, seconds, values) => { if (slot.step) startWork(slot.step, seconds, values) }} onClose={closeModule}
        />
      ) : null}
      {overlay?.kind === 'film' ? (
        <ExerciseFilm key={overlay.row.position} orgId={orgId} row={overlay.row} previous={previousOf(overlay.row)} onMenu={() => setOverlay({ kind: 'exercise', row: overlay.row })} onClose={() => setOverlay(null)} />
      ) : null}
      {overlay?.kind === 'intervals' ? (() => {
        const { row } = overlay
        const slots = slotsOf(row)
        const isDoneSlot = (x: SetSlot) => !!x.log && x.log.outcome !== 'skipped'
        return (
          <IntervalResult
            row={row} slots={slots} onClose={() => setOverlay(null)}
            onSave={(n) => {
              setOverlay(null)
              const size = roundSize(row)
              logPlanned(slots.slice(0, n).filter((x) => !isDoneSlot(x)).map((slot) => ({ row, slot })), slots.slice(n).filter((x) => x.log?.outcome !== 'skipped'), t('sessions:view.toastResult', { result: intervalText(n / size, slots.length / size, size, t as never) }))
            }}
            onSkip={() => onSkipExercise(row)}
            onUnlog={() => { setOverlay(null); for (const x of slots) if (x.log) write(x.position, x.setNumber, null) }}
          />
        )
      })() : null}
      {clockOn && !expanded ? <CoachDock clock={clock} scene={scene} onExpand={() => setExpanded(true)} actions={actions} /> : null}
      {clockOn && expanded ? <CoachScreen clock={clock} scene={scene} sound={sound} onToggleSound={toggleSound} onCollapse={() => setExpanded(false)} actions={actions} /> : null}

      {wodOn && !wodExpanded ? <WodDock clock={wod} rows={rows.filter((r) => wod.block!.positions.includes(r.position))} onExpand={() => setWodExpanded(true)} actions={wodActions} /> : null}
      {wodOn && wodExpanded ? <WodScreen clock={wod} steps={steps} rows={rows.filter((r) => wod.block!.positions.includes(r.position))} sound={sound} onToggleSound={toggleSound} onCollapse={() => setWodExpanded(false)} actions={wodActions} /> : null}

      {toast ? (
        <div className={`fixed inset-x-3 z-[65] mx-auto max-w-[536px] animate-rise ${(clockOn && expanded) || (wodOn && wodExpanded) ? 'top-[calc(4.5rem+env(safe-area-inset-top))]' : docked || module ? 'bottom-[calc(6.75rem+env(safe-area-inset-bottom))]' : 'bottom-[calc(0.75rem+env(safe-area-inset-bottom))]'}`} role="status" data-testid="player-toast">
          <div className="flex items-center gap-3 rounded-card bg-ink px-4 py-2 text-paper shadow-dock">
            <p className="min-w-0 flex-1 text-[0.92rem] leading-[1.35]">{toast.text}</p>
            {toast.undo ? <button type="button" onClick={() => { toast.undo?.(); setToast(null) }} className="min-h-[44px] shrink-0 whitespace-nowrap px-2 text-[0.95rem] font-semibold underline underline-offset-4 [touch-action:manipulation]">{t('sessions:player.undo')}</button> : null}
          </div>
        </div>
      ) : null}

      {overlay?.kind === 'finish' ? (
        <FinishSheet
          orgId={orgId} session={s} allDone={allDone} missing={cardList.flatMap((c) => { const what = lacks(c); return what ? [{ key: String(c.rows[0].position), name: titleOf(c), what }] : [] })} pending={complete.isPending} discarding={discard.isPending} error={error}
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
      {overlay?.kind === 'exercise' ? <ExerciseSheet orgId={orgId} session={s} row={overlay.row} actions={actionsFor(overlay.row)} onClose={() => setOverlay(null)} /> : null}
      {overlay?.kind === 'card' && cardList[overlay.index] ? (
        <BlockSheet
          title={cardList[overlay.index].kind === 'superset' ? t(cardList[overlay.index].rows.length > 2 ? 'sessions:view.circuit' : 'workouts:superset.title') : titleOf(cardList[overlay.index])} rows={cardList[overlay.index].rows} actions={actionsForCard(cardList[overlay.index])}
          onExercise={(row) => setOverlay({ kind: 'exercise', row })} onClose={() => setOverlay(null)}
        />
      ) : null}
      {overlay?.kind === 'jump' ? (
        <Sheet label={t('sessions:view.jump')} closeLabel={t('sessions:actions.close')} onClose={() => setOverlay(null)}>
          <ul className="m-0 mt-4 list-none divide-y divide-line-soft overflow-hidden rounded-card bg-surface p-0 shadow-card" data-testid="jump-sheet">
            {cardList.map((c) => {
              const what = lacks(c)
              return (
                <li key={c.rows[0].position}>
                  <button type="button" onClick={() => { setOverlay(null); goTo(c.rows[0].position) }} className="flex min-h-[60px] w-full items-center gap-3 px-5 py-2 text-left active:bg-paper-2 [touch-action:manipulation]">
                    <span className="min-w-0 flex-1 text-[1rem] font-medium leading-[1.3] text-ink">{breakAfterSlash(titleOf(c))}</span>
                    {what ? <span className="max-w-[45%] shrink-0 text-right text-[0.88rem] text-muted">{what === t('sessions:view.nothingLogged') || what === t('sessions:view.noResult') ? null : what}</span> : <CheckIcon size={20} className="shrink-0 text-accent" />}
                    {what ? <ChevronRightIcon size={20} className="shrink-0 text-faint" /> : null}
                  </button>
                </li>
              )
            })}
          </ul>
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
            {currentPosition !== null ? <button type="button" onClick={goNext} className={MENU_ITEM}><span>{nextLabel}</span><NextIcon size={20} /></button> : null}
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

/** From how many cards the session's name opens the list of them. */
const JUMP_MIN = 4

/** The session's name and how far it has come; on a long session it is a button to "Hoppa till". */
function JumpTitle({ title, label, onJump, children }: { title: string; label: string; onJump: (() => void) | null; children: ReactNode }) {
  return (
    <div className="relative min-w-0 flex-1 py-1 text-center">
      <h1 className="flex items-center justify-center gap-1 font-display text-[1.1rem] font-semibold leading-[1.2] tracking-[-0.01em]"><span className="truncate">{title}</span>{onJump ? <ChevronDownIcon size={18} className="shrink-0 text-muted" /> : null}</h1>
      <p className="text-[0.8rem] tabular-nums text-muted">{children}</p>
      {onJump ? <button type="button" onClick={onJump} aria-haspopup="dialog" aria-label={label} className="absolute inset-0 w-full rounded-control active:bg-ink/5 [touch-action:manipulation]" /> : null}
    </div>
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
