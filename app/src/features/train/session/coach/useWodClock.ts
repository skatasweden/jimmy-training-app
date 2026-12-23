import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CoachBlock } from '@/hooks/useSessions'
import { cueGo, cueRest, cueTick } from './cues'
import { COUNT_IN_S, elapsedOf, wodView, type WodRun, type WodView } from './wodTimeline'

/**
 * The clock of a formatted block in the session player (for time, AMRAP, EMOM). Its own hook beside
 * useCoachClock because it runs a whole block, not one set or one rest: what it shows comes from
 * wodView() and the run it keeps. Runs live in localStorage per session and block — also the ones
 * that have ended but whose result is not saved yet, so a time is never lost to a closed sheet.
 * At most one runs at a time.
 */
export interface WodClock {
  /** The block whose clock is started and not ended (running, counting in or paused). */
  block: CoachBlock | null
  view: WodView | null
  paused: boolean
  /** A run that ended and waits for its result, or the live one. */
  runOf: (group: string | null) => WodRun | null
  start: (group: string) => void
  /** Skip what is left of the count-in. */
  startNow: () => void
  /** "Varv klart": the round in hand is done. The last round of a race ends the clock. */
  markRound: () => void
  undoRound: () => void
  pause: () => void
  resume: () => void
  /** End it by hand: the result sheet comes up. */
  finish: () => void
  /** It was ended by mistake: go on as if the time in between had not passed. */
  reopen: (group: string) => void
  /** The result is saved, or the run is thrown away. */
  clear: (group: string) => void
  clearAll: () => void
}

type Runs = Record<string, WodRun>
const storageKey = (sessionId: string) => `fs.coach.wod.${sessionId}`

function load(sessionId: string): Runs {
  try {
    const raw = localStorage.getItem(storageKey(sessionId))
    const v = raw ? (JSON.parse(raw) as unknown) : null
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Runs) : {}
  } catch { return {} }
}

const without = (runs: Runs, group: string): Runs => Object.fromEntries(Object.entries(runs).filter(([g]) => g !== group))

export function useWodClock(sessionId: string, blocks: readonly CoachBlock[], onEnd: (group: string) => void): WodClock {
  const [runs, setRuns] = useState<Runs>(() => load(sessionId))
  const [now, setNow] = useState(() => Date.now())
  const runsRef = useRef(runs)
  const onEndRef = useRef(onEnd)
  onEndRef.current = onEnd
  const cued = useRef<string | null>(null)

  const save = useCallback((next: Runs) => {
    runsRef.current = next
    setRuns(next)
    setNow(Date.now())
    try {
      if (Object.keys(next).length > 0) localStorage.setItem(storageKey(sessionId), JSON.stringify(next))
      else localStorage.removeItem(storageKey(sessionId))
    } catch { /* private mode */ }
  }, [sessionId])

  const blockOf = useCallback((group: string | null) => blocks.find((b) => b.format && b.group === group) ?? null, [blocks])
  const live = Object.values(runs).find((r) => r.endedAt === null && blockOf(r.group)) ?? null
  const block = live ? blockOf(live.group) : null
  const paused = live?.pausedAt != null

  useEffect(() => {
    if (!live || paused) return
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), 200)
    return () => window.clearInterval(id)
  }, [live?.group, paused, !live]) // eslint-disable-line react-hooks/exhaustive-deps

  const view = useMemo(() => (block && live ? wodView(block, live, now) : null), [block, live, now])

  // The turns: a beep on 3, 2, 1 and a long one when the clock moves on by itself.
  const turn = view?.turn ?? null
  const lastTurn = useRef<string | null>(turn)
  useEffect(() => {
    const before = lastTurn.current
    lastTurn.current = turn
    if (!live || turn === null) return
    if (turn === 'done') {
      cueRest()
      // the time it stopped at is kept, so a page opened an hour later still says 12:00
      save({ ...runsRef.current, [live.group]: { ...live, endedAt: view!.elapsed } })
      onEndRef.current(live.group)
      return
    }
    if (before === null || before === turn) return // just started by the tap, or just loaded
    if (turn.startsWith('rest')) cueRest()
    else if (turn !== 'lead') cueGo()
  }, [turn]) // eslint-disable-line react-hooks/exhaustive-deps

  const turnIn = view?.turnIn ?? null
  useEffect(() => {
    if (paused || turnIn === null || turnIn < 1 || turnIn > 3) return
    const key = `${turn}:${turnIn}`
    if (cued.current === key) return
    cued.current = key
    cueTick()
  }, [turnIn, turn, paused])

  const patchLive = useCallback((change: (run: WodRun, at: number) => WodRun) => {
    const run = Object.values(runsRef.current).find((r) => r.endedAt === null)
    if (run) save({ ...runsRef.current, [run.group]: change(run, Date.now()) })
  }, [save])

  const stop = useCallback((run: WodRun, at: number): WodRun => ({ ...run, pausedAt: null, endedAt: elapsedOf(run, at) }), [])

  const start = useCallback((group: string) => {
    const at = Date.now()
    cued.current = null
    lastTurn.current = 'lead'
    // another block's clock that was still open is ended where it is — its result can still be written
    const others = Object.fromEntries(Object.entries(without(runsRef.current, group)).map(([g, r]) => [g, r.endedAt === null ? stop(r, at) : r]))
    save({ ...others, [group]: { group, startAt: at + COUNT_IN_S * 1000, pausedAt: null, marks: [], endedAt: null } })
  }, [save, stop])

  const startNow = useCallback(() => patchLive((r, at) => (at < r.startAt ? { ...r, startAt: at, pausedAt: null } : r)), [patchLive])

  const markRound = useCallback(() => {
    const run = Object.values(runsRef.current).find((r) => r.endedAt === null)
    const b = run ? blockOf(run.group) : null
    if (!run || !b || run.pausedAt !== null) return
    const at = elapsedOf(run, Date.now())
    const marks = [...run.marks, at]
    const last = b.format?.format === 'for_time' && marks.length >= (b.rounds ?? 1)
    if (!last) {
      cueTick()
      save({ ...runsRef.current, [run.group]: { ...run, marks } })
      return
    }
    cueRest()
    save({ ...runsRef.current, [run.group]: { ...run, marks, endedAt: at } })
    onEndRef.current(run.group)
  }, [blockOf, save])

  const undoRound = useCallback(() => patchLive((r) => ({ ...r, marks: r.marks.slice(0, -1) })), [patchLive])
  const pause = useCallback(() => patchLive((r, at) => (r.pausedAt === null ? { ...r, pausedAt: at } : r)), [patchLive])
  const resume = useCallback(() => patchLive((r, at) => (r.pausedAt === null ? r : { ...r, startAt: r.startAt + (at - r.pausedAt), pausedAt: null })), [patchLive])

  const finish = useCallback(() => {
    const run = Object.values(runsRef.current).find((r) => r.endedAt === null)
    if (!run) return
    save({ ...runsRef.current, [run.group]: stop(run, Date.now()) })
    onEndRef.current(run.group)
  }, [save, stop])

  const reopen = useCallback((group: string) => {
    const run = runsRef.current[group]
    const b = blockOf(group)
    if (!run || run.endedAt === null || !b) return
    const at = Date.now()
    // the last tap of a race both marked the round and ended it: going on means that round was not done
    const marks = b.format?.format === 'for_time' && run.marks.length >= (b.rounds ?? 1) ? run.marks.slice(0, -1) : run.marks
    cued.current = null
    save({ ...runsRef.current, [group]: { ...run, marks, startAt: at - run.endedAt, pausedAt: null, endedAt: null } })
  }, [blockOf, save])

  const clear = useCallback((group: string) => save(without(runsRef.current, group)), [save])
  const clearAll = useCallback(() => save({}), [save])
  const runOf = useCallback((group: string | null) => (group ? runs[group] ?? null : null), [runs])

  return { block, view, paused, runOf, start, startNow, markRound, undoRound, pause, resume, finish, reopen, clear, clearAll }
}
