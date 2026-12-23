import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { chained, formatClock, formatDuration, setKey } from '@/lib/coach'
import { supersetLabels } from '@/lib/prescription'
import { blockLetter, formatTitle } from '@/lib/wod'
import { sessionTitle } from '@/lib/session'
import {
  useAdjustSession, useBlockResult, useCompleteSession, useDiscardSession, useLogSet, useSession,
  type ActualSetInput, type BlockResult, type CoachBlock, type CoachStep, type Session, type SetLogInput, type SnapshotRow,
} from '@/hooks/useSessions'
import { buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Sheet } from '@/components/ui/Sheet'
import { SessionRecord } from '@/features/sessions/SessionRecord'
import { FavoriteStar } from '@/features/train/favorites/FavoriteStar'
import { primeCues, setSoundOn, soundOn } from './coach/cues'
import { useCoachClock, useWakeLock } from './coach/useCoachClock'
import { useWodClock } from './coach/useWodClock'
import { resultOfRun } from './coach/wodTimeline'
import { CoachDock, CoachScreen, type ClockActions, type ClockScene } from './CoachClockView'
import { DANGER_SMALL, PRIMARY, QUIET, QUIET_SMALL } from '@/components/soft/soft'
import { ExerciseCard, type SetSlot } from './ExerciseCard'
import { ExerciseDetail } from './ExerciseDetail'
import { FinishSheet } from './FinishSheet'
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
  return <Player orgId={orgId} session={q.data} />
}

type Overlay = null | { kind: 'finish' } | { kind: 'menu' } | { kind: 'technique'; row: SnapshotRow } | { kind: 'swap'; row: SnapshotRow } | { kind: 'result'; group: string } | { kind: 'stale' }
type Toast = { id: number; text: string; undo: (() => void) | null }

/** A soft row of the session menu: 56px, the whole width. */
const MENU_ITEM = 'flex min-h-[56px] w-full items-center justify-between gap-2 rounded-full bg-paper-2 px-5 text-left text-[0.95rem] font-medium text-ink active:bg-paper-3 disabled:opacity-40 [touch-action:manipulation]'

/** Extra sets added to a row but not ticked yet — kept per session so a reload keeps them. */
const extrasKey = (sessionId: string) => `fs.coach.extras.${sessionId}`
function loadExtras(sessionId: string): Record<number, number> {
  try {
    const raw = localStorage.getItem(extrasKey(sessionId))
    const v = raw ? (JSON.parse(raw) as unknown) : null
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<number, number>) : {}
  } catch { return {} }
}

const groupOf = (r: SnapshotRow) => blockLetter(r.superset_group)

/**
 * The player: the session as the coach script the server computed (`session.coach`), one set at a
 * time. It takes over the whole screen — the app's menus are for between sessions.
 *
 * The set in hand is the first one not yet ticked, in script order (so a superset alternates by
 * itself), unless the athlete tapped another one. Ticking a set writes it at once and starts the
 * rest the script gives it; a timed set runs on the clock, which ticks it off when it runs out;
 * timed sets hand over to each other without a tap, so an interval workout plays by itself. When
 * the last set is ticked the finish sheet opens.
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
  const [picked, setPicked] = useState<string | null>(null)
  /** Extra sets added to a row but not ticked yet. */
  const [extras, setExtras] = useState<Record<number, number>>(() => loadExtras(s.id))
  const [expanded, setExpanded] = useState(false)
  const [wodExpanded, setWodExpanded] = useState(true)
  const [overlay, setOverlay] = useState<Overlay>(() => (isStale(s) ? { kind: 'stale' } : null))
  const [error, setError] = useState<string | null>(null)
  const [sound, setSound] = useState(soundOn)
  const [toast, setToast] = useState<Toast | null>(null)
  /** What the athlete set on the steppers before starting a clock (kilos on a timed carry, say). */
  const clockValues = useRef<Record<number, ActualSetInput>>({})
  const cards = useRef<Record<number, HTMLLIElement | null>>({})
  const guard = useMemo(() => createTapGuard(), [])

  useEffect(() => {
    try {
      if (Object.values(extras).some((n) => n > 0)) localStorage.setItem(extrasKey(s.id), JSON.stringify(extras))
      else localStorage.removeItem(extrasKey(s.id))
    } catch { /* private mode */ }
  }, [extras, s.id])

  useEffect(() => {
    if (!toast) return
    const id = window.setTimeout(() => setToast((cur) => (cur?.id === toast.id ? null : cur)), UNDO_MS)
    return () => window.clearTimeout(id)
  }, [toast])
  const show = (text: string, undo: (() => void) | null = null) => setToast({ id: Date.now() + Math.random(), text, undo })

  const steps = s.coach.steps
  const rows = s.snapshot.rows
  const labelOf = useMemo(() => {
    const labels = supersetLabels(rows.map((r) => r.superset_group))
    return new Map(rows.map((r, i) => [r.position, labels[i]]))
  }, [rows])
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
    return (!!wod && !!resultOf(wod)) || logged.has(setKey(st.position, st.set_number))
  }
  const firstOpen = steps.find((st) => !isLogged(st)) ?? null
  const activeKey = picked ?? (firstOpen ? setKey(firstOpen.position, firstOpen.set_number) : null)
  const allDone = steps.length > 0 && steps.every(isLogged)
  // the header counts sets — a block with a clock is one of them, not the fifteen it is made of
  const straight = steps.filter((st) => !wodOf(st))
  const totalSets = straight.length + formatted.length
  const doneSets = straight.filter(isLogged).length + formatted.filter((b) => b.steps.every((i) => isLogged(steps[i]))).length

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
      // "30 s max reps": the clock knows the time, only the person knows how many — ask while they rest
      const next = nextOpenAfter(step)
      if (step.set.max && !(next && chained(step, next) && step.rest_after_s === 0)) {
        setExpanded(false)
        setPicked(setKey(step.position, step.set_number))
      }
    },
    onRestEnd: (index) => handOver(index),
  })
  const wod = useWodClock(s.id, formatted, (group) => {
    setWodExpanded(false)
    setOverlay({ kind: 'result', group })
  })
  const wodTicking = !!wod.block && !wod.paused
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

  /**
   * A running work clock is stopped and what was done is saved with the time actually worked —
   * 40 of 60 s — before the player goes anywhere else. Answers the saved step (null: nothing ran,
   * or not a whole second of it).
   */
  function settleWork(): { step: CoachStep; worked: number } | null {
    const r = clock.interrupt()
    if (!r) return null
    const step = steps[r.step]
    if (!step || r.worked < 1) return null
    write(step.position, step.set_number, { ...(clockValues.current[r.step] ?? {}), time_s: r.worked })
    return { step, worked: r.worked }
  }
  const savedText = (saved: { step: CoachStep; worked: number } | null) => saved
    ? t('sessions:player.toastSaved', { done: formatClock(saved.worked), total: formatClock(saved.step.work_s ?? saved.worked) })
    : null

  function startWork(step: CoachStep, seconds: number, values?: ActualSetInput) {
    primeCues()
    settleWork() // another set's clock may still run: it is saved with the time done (a no-op when none runs)
    wod.pause()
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
    if (wodTicking) return // a set ticked while a block's clock runs: that clock is the one on screen
    if (done.rest_after_s === 0) {
      if (chained(done, next) && !wodOf(next)) startWork(next, next.work_s ?? 0)
      else { clock.stop(); setExpanded(false) }
      return
    }
    clock.startRest(done.index, done.rest_after_s)
  }

  /** A rest is over (or skipped): after timed work the next timed set starts by itself, anything else waits for the athlete. */
  function handOver(index: number) {
    const done = steps[index]
    const next = done ? nextOpenAfter(done) : null
    if (done && next && chained(done, next) && !wodOf(next)) startWork(next, next.work_s ?? 0)
    else { clock.stop(); setExpanded(false) }
  }

  const onLog = guard((slot: SetSlot, values: ActualSetInput) => {
    primeCues()
    if (clock.state.mode === 'work' && (!slot.step || clock.state.step !== slot.step.index)) settleWork()
    const fresh = !slot.log || slot.log.outcome === 'skipped' // a skipped set done after all rests like a new one
    write(slot.position, slot.setNumber, values)
    setPicked(null)
    if (!fresh) return
    if (slot.step) { proceed(slot.step); return }
    // an extra set: it is no longer waiting, and it rests like the row's other sets
    setExtras((e) => ({ ...e, [slot.position]: Math.max(0, (e[slot.position] ?? 0) - 1) }))
    const row = rowAt(slot.position)
    const anchor = [...steps].reverse().find((st) => st.position === slot.position)
    if (anchor && firstOpen) clock.startRest(anchor.index, row?.prescription.rest_s ?? null)
  })

  const onSkip = guard((slot: SetSlot) => {
    if (clock.state.mode === 'work') settleWork()
    setPicked(null)
    if (!slot.planned && !slot.log) {
      setExtras((e) => ({ ...e, [slot.position]: Math.max(0, (e[slot.position] ?? 0) - 1) }))
      return
    }
    write(slot.position, slot.setNumber, { skipped: true })
    if (slot.step && !nextOpenAfter(slot.step)) setOverlay({ kind: 'finish' })
  })

  function onAddSet(row: SnapshotRow) {
    const next = slotsOf(row).length + 1
    setExtras((e) => ({ ...e, [row.position]: (e[row.position] ?? 0) + 1 }))
    setPicked(setKey(row.position, next))
  }

  // ── where the person is, and the ways out ────────────────────────────────────────────────
  const cs = clock.state
  /** The exercise the person is on: the one being worked, the one resting between its sets, else the one in hand. */
  const currentPosition = ((): number | null => {
    if (wod.block && (wodTicking || (activePosition !== null && wod.block.positions.includes(activePosition)))) return wod.block.positions[0]
    if (cs.mode === 'work') return steps[cs.step]?.position ?? activePosition
    if (cs.mode === 'rest') {
      const anchor = steps[cs.step]
      if (!anchor) return activePosition
      const bi = blockIndexOf(anchor.position)
      const blockOpen = steps.some((st) => blocks[bi]?.includes(st.position) && !isLogged(st))
      return blockOpen ? anchor.position : nextOpenAfter(anchor)?.position ?? anchor.position
    }
    return activePosition ?? orderedRows.at(-1)?.position ?? null
  })()
  const currentBlock = currentPosition === null ? -1 : blockIndexOf(currentPosition)
  const openOutside = steps.some((st) => !isLogged(st) && blockIndexOf(st.position) !== currentBlock)
  const nextLabel = openOutside ? t('sessions:player.next') : t('sessions:player.toFinish')
  const canBack = currentBlock > 0
  const canLater = currentBlock >= 0 && openOutside
  const nameOfBlock = (bi: number) => (blocks[bi] ?? []).map((p) => exName(rowAt(p)?.exercise)).join(' + ')

  /** The first open set outside block `bi` — after it in the order, else before it. */
  const openOutsideBlock = (bi: number, exclude: Set<string>) => {
    const open = (st: CoachStep) => !isLogged(st) && !exclude.has(setKey(st.position, st.set_number)) && blockIndexOf(st.position) !== bi
    return steps.find((st) => open(st) && blockIndexOf(st.position) > bi) ?? steps.find(open) ?? null
  }

  /**
   * Skip what is left of block `bi` (what is logged stays; the server marks the rest skipped) and
   * take the next exercise in hand — or the finish, after the last one. "Ångra" un-logs the
   * skipped sets.
   */
  function skipBlock(bi: number, saved: { step: CoachStep; worked: number } | null) {
    const block = blocks[bi] ?? []
    const exclude = new Set(saved ? [setKey(saved.step.position, saved.step.set_number)] : [])
    const open = steps.filter((st) => block.includes(st.position) && !isLogged(st) && !exclude.has(setKey(st.position, st.set_number)))
    clock.stop()
    setExpanded(false)
    setExtras((e) => Object.fromEntries(Object.entries(e).filter(([p]) => !block.includes(Number(p)))))
    const parts = [savedText(saved)]
    if (open.length > 0) {
      adjust.mutate({ kind: 'skip-rest', position: block[0], block: block.length > 1 }, { onError: () => setError(t('sessions:errors.generic')) })
      parts.push(t('sessions:player.toastSkipped', { name: nameOfBlock(bi) }))
    }
    const text = parts.filter(Boolean).join(' · ')
    if (text) {
      show(text, open.length > 0 ? () => {
        for (const st of open) write(st.position, st.set_number, null)
        setPicked(setKey(open[0].position, open[0].set_number))
      } : null)
    }
    for (const st of open) exclude.add(setKey(st.position, st.set_number))
    const target = openOutsideBlock(bi, exclude)
    if (!target) { setPicked(null); setOverlay({ kind: 'finish' }); return }
    setPicked(setKey(target.position, target.set_number))
  }

  const goNext = guard(() => {
    setOverlay(null)
    if (currentPosition === null) { setOverlay({ kind: 'finish' }); return }
    // in the middle of a block with a clock: the clock ends and the result sheet comes up — it leads on
    if (wod.block && wod.block.positions.includes(currentPosition)) { wod.finish(); return }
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
    const prev = blocks[currentBlock - 1]
    const open = steps.find((st) => prev.includes(st.position) && !isLogged(st))
    if (open) setPicked(setKey(open.position, open.set_number))
    else {
      const row = rowAt(prev[prev.length - 1])
      const slots = row ? slotsOf(row) : []
      setPicked(slots.at(-1)?.key ?? null)
    }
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
    adjust.mutate({ kind: 'order', order }, { onError: () => setError(t('sessions:errors.generic')) })
    const exclude = new Set(saved ? [setKey(saved.step.position, saved.step.set_number)] : [])
    const target = steps.find((st) => !isLogged(st) && !exclude.has(setKey(st.position, st.set_number)) && blockIndexOf(st.position) !== currentBlock) ?? null
    setPicked(target ? setKey(target.position, target.set_number) : null)
    show([savedText(saved), t('sessions:player.toastLater', { name: nameOfBlock(currentBlock) })].filter(Boolean).join(' · '), () => adjust.mutate({ kind: 'order', order: before }))
  })

  function onSwap(row: SnapshotRow, exerciseId: string, name: string) {
    setOverlay(null)
    const previous = row.swapped_from ? row.exercise_id : null
    adjust.mutate({ kind: 'swap', position: row.position, exerciseId }, { onError: () => setError(t('sessions:errors.generic')) })
    show(t('sessions:player.toastSwapped', { name }), () => adjust.mutate({ kind: 'swap', position: row.position, exerciseId: previous }))
  }

  const onSkipExercise = guard((row: SnapshotRow) => {
    if (clock.state.mode === 'work' && steps[clock.state.step]?.position === row.position) settleWork()
    skipBlock(blockIndexOf(row.position), null)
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
  function onSaveResult(b: CoachBlock, input: BlockResult) {
    setError(null)
    const first = !resultOf(b)
    blockResult.mutate({ group: b.group!, positions: b.positions, input }, {
      onSuccess: () => wod.clear(b.group!),
      // back to the block, with its time still there to save again
      onError: () => { setError(t('sessions:wod.saveFailed')); setOverlay(null); setPicked(setKey(b.positions[0], 1)) },
    })
    setOverlay(null)
    if (!first) return
    const target = openOutsideBlock(blockIndexOf(b.positions[0]), new Set())
    if (!target) { setPicked(null); setOverlay({ kind: 'finish' }); return }
    setPicked(setKey(target.position, target.set_number))
  }
  const onSkipWod = guard((b: CoachBlock) => {
    setOverlay(null)
    wod.clear(b.group!)
    skipBlock(blockIndexOf(b.positions[0]), null)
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

  async function onComplete(input: { rpe_session: number | null; athlete_notes: string | null; description?: string | null }) {
    setError(null)
    try {
      await complete.mutateAsync(input)
      clock.stop()
      wod.clearAll()
      navigate(href('/train'))
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'generic'
      setOverlay(null)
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

  /** "Släng passet" (asked first): abandoned and deleted — it can be restored from history. */
  async function onDiscard() {
    setError(null)
    try {
      await discard.mutateAsync(s.id)
      clock.stop()
      wod.clearAll()
      setExtras({})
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
  const anchor = cs.mode === 'idle' ? null : steps[cs.step] ?? null
  /** A block with a clock is announced by its kind ("AMRAP 12 min"), not by its first movement. */
  const labelFor = (st: CoachStep | null): string | null => {
    const b = st ? wodOf(st) : null
    return b ? formatTitle(b.format!, rows.filter((r) => b.positions.includes(r.position)), t as never) : null
  }
  let scene: ClockScene = { focus: null, focusLabel: null, block: [], restAfter: null, after: null, afterLabel: null, sameExercise: false }
  if (cs.mode !== 'idle' && anchor) {
    const after = nextOpenAfter(anchor)
    const focus = cs.mode === 'work' ? anchor : after
    const of = focus ?? anchor
    scene = {
      focus,
      focusLabel: labelFor(focus),
      afterLabel: cs.mode === 'work' ? labelFor(after) : null,
      block: wodOf(of) ? [] : steps.filter((st) => st.position === of.position || (of.group !== null && st.group === of.group)).map((st) => ({ step: st, done: isLogged(st), current: st.index === of.index })),
      restAfter: cs.mode === 'work' ? anchor.rest_after_s : null,
      after: cs.mode === 'work' ? after : null,
      sameExercise: cs.mode === 'rest' && !!after && after.position === anchor.position,
    }
  }
  const clockOn = cs.mode !== 'idle' && !!anchor
  const wodOn = !clockOn && !!wod.block && wod.view?.stage !== 'done'
  /** The session's cards: one per exercise, one for a whole block with a clock. */
  const cardList = orderedRows.flatMap((row): Array<{ row: SnapshotRow; wod: CoachBlock | null }> => {
    const b = formatted.find((x) => x.positions.includes(row.position)) ?? null
    if (!b) return [{ row, wod: null }]
    return blocks[blockIndexOf(row.position)]?.[0] === row.position ? [{ row, wod: b }] : []
  })
  // the length the workout's maker gave it, else the script's estimate — the same number Idag shows
  const minutes = s.workout.est_duration_min ?? (s.coach.totals.estimated_s > 0 ? Math.max(1, Math.round(s.coach.totals.estimated_s / 60)) : null)
  // a movement of a block with a clock is swapped from its own sheet (tap it) — the menu only knows the block
  const currentRow = currentPosition === null || wodAt(currentBlock) ? null : rowAt(currentPosition)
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
        {error ? <div className="sticky top-[76px] z-20 mb-3 rounded-control bg-paper"><p role="alert" className="rounded-control bg-danger/10 px-4 py-3 text-[0.95rem] text-danger">{error}</p></div> : null}

        <ul className="m-0 list-none space-y-3 p-0">
          {cardList.map(({ row, wod: b }, i) => b ? (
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
          ) : (
              <ExerciseCard
                key={row.position} cardRef={(el) => { cards.current[row.position] = el }}
                number={i + 1} row={row} label={labelOf.get(row.position) ?? null} slots={slotsOf(row)} logs={s.logs} previous={s.previous?.[row.exercise_id] ?? null} activeKey={activeKey} open={activePosition === row.position}
                clockStep={cs.mode === 'work' ? cs.step : null} onShowClock={() => setExpanded(true)}
                onPick={(key) => setPicked(key === activeKey && picked ? null : key)}
                onLog={onLog} onSkip={onSkip}
                onUnlog={(slot) => write(slot.position, slot.setNumber, null)}
                onStartClock={(slot, seconds, values) => { if (slot.step) startWork(slot.step, seconds, values); else onLog(slot, values) }}
                onAddSet={() => onAddSet(row)}
                onSkipExercise={() => onSkipExercise(row)}
                onTechnique={() => setOverlay({ kind: 'technique', row })}
              />
          ))}
        </ul>

        <div className="mt-6">
          <button type="button" onClick={() => setOverlay({ kind: 'finish' })} className={allDone ? PRIMARY : 'flex min-h-[56px] w-full items-center justify-center rounded-full bg-paper-2 px-6 text-[1.05rem] font-medium text-ink active:bg-paper-3 [touch-action:manipulation]'}>{t('sessions:player.end')}</button>
        </div>
      </main>

      {/* "Nästa" is always on screen: on this bar while no clock runs, on the dock and the full clock while one does */}
      {!clockOn && !wodOn ? (
        <div className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-50 mx-auto max-w-[536px]" data-testid="player-bar">
          <div className="flex items-center gap-2 rounded-card bg-ink p-2 text-paper shadow-dock">
            <button type="button" onClick={goBack} disabled={!canBack} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-paper/10 active:bg-paper/20 disabled:opacity-30 [touch-action:manipulation]" aria-label={t('sessions:player.back')}><ChevronLeftIcon size={22} /></button>
            <button type="button" onClick={goNext} className="flex h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-paper px-4 text-[1rem] font-semibold text-ink active:scale-[0.98] [touch-action:manipulation]" data-testid="player-next">
              <span className="truncate">{nextLabel}</span><NextIcon size={20} className="shrink-0" />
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
          orgId={orgId} session={s} allDone={allDone} pending={complete.isPending} discarding={discard.isPending}
          onClose={() => setOverlay(null)} onComplete={(input) => void onComplete(input)} onLater={onLater} onDiscard={() => void onDiscard()}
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
            onSave={(input) => onSaveResult(b, input)} onSkip={() => onSkipWod(b)} onClose={() => setOverlay(null)}
          />
        )
      })() : null}
      {overlay?.kind === 'stale' ? (
        <StaleSheet
          session={s} locale={i18n.language} pending={complete.isPending || discard.isPending}
          onSave={() => void onComplete({ rpe_session: s.rpe_session, athlete_notes: s.athlete_notes })}
          onResume={() => setOverlay(null)} onDiscard={() => void onDiscard()}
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
            <button type="button" onClick={() => setOverlay({ kind: 'finish' })} className={MENU_ITEM}>{t('sessions:player.end')}</button>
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
function StaleSheet({ session: s, locale, pending, onSave, onResume, onDiscard }: { session: Session; locale: string; pending: boolean; onSave: () => void; onResume: () => void; onDiscard: () => void }) {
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
              <button type="button" onClick={() => setConfirm(false)} className={QUIET_SMALL}>{t('common:actions.cancel')}</button>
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
