import { useCallback, useEffect, useRef, useState } from 'react'
import type { ActualSetInput } from '@/hooks/useSessions'
import { cueGo, cueRest, cueTick } from './cues'
import { readStored, writeStored } from './stored'

/**
 * The ONE clock of a session. It is either idle, counting timed work down, or resting (counting
 * down a prescribed rest, or up when nothing is prescribed). Times are wall-clock end points, not
 * a ticking counter, so a locked phone or a reload shows the right time when it comes back; the
 * state is kept in localStorage per session for the same reason.
 *
 * `step` is the address of the set the clock belongs to ("position:set", flow.ts keyOf): the set
 * being worked, or the set the rest comes after. Never its place in the list: that changes when the
 * person (or an AI) reorders the session while the clock runs.
 */
export type ClockState =
  | { mode: 'idle' }
  /** `values`: what was set on the steppers before the start (kilos on a timed carry); null = the clock started it by itself. */
  | { mode: 'work'; step: string; total: number; startedAt: number; endsAt: number; pausedLeft: number | null; values: ActualSetInput | null }
  | { mode: 'rest'; step: string; total: number | null; startedAt: number; endsAt: number | null; pausedLeft: number | null }

export interface CoachClock {
  state: ClockState
  /** Whole seconds left (count-down) or passed (count-up rest). */
  seconds: number
  /** 0 → 1 through a count-down; 0 for a count-up. */
  progress: number
  paused: boolean
  startWork: (step: string, seconds: number, values?: ActualSetInput) => void
  /** `from`: when the set before it ended, if that was not now (a phone that was locked). */
  startRest: (step: string, seconds: number | null, from?: number) => void
  pause: () => void
  resume: () => void
  /** Add (or take away) seconds of a running count-down. */
  add: (seconds: number) => void
  /** End timed work now: fires onWorkEnd with the seconds actually worked. */
  finishWork: () => void
  /**
   * Stop timed work without ticking it off (the person goes to another exercise, or back): answers
   * the step and the whole seconds worked so far, for the player to save — 40 of 60 s. null when
   * no work is running.
   */
  interrupt: () => { step: string; worked: number; values: ActualSetInput | null } | null
  stop: () => void
}

const IDLE: ClockState = { mode: 'idle' }

/** A clock that ran out while the phone was locked ends when somebody looks again: this long after, it is no longer "now" and nothing may start by itself. */
export const LATE_MS = 5_000

function load(sessionId: string): ClockState {
  const s = readStored('clock', sessionId) as ClockState | null
  return s && (s.mode === 'work' || s.mode === 'rest') && typeof s.step === 'string' ? s : IDLE
}

/** `endedAt` = when the clock ran out — maybe long ago; the player decides what still counts. */
export interface ClockHandlers {
  onWorkEnd: (step: string, workedSeconds: number, values: ActualSetInput | null, endedAt: number) => void
  onRestEnd: (step: string, endedAt: number) => void
}

/** `forget`: the session has stood open for hours — what its clock was doing then is over. */
export function useCoachClock(sessionId: string, handlers: ClockHandlers, forget = false): CoachClock {
  const [state, setState] = useState<ClockState>(() => (forget ? IDLE : load(sessionId)))
  const [now, setNow] = useState(() => Date.now())
  const handlersRef = useRef(handlers)
  handlersRef.current = handlers
  const stateRef = useRef(state)
  stateRef.current = state
  /** The last whole second a cue was played for, so each second beeps once. */
  const cuedRef = useRef<number | null>(null)

  useEffect(() => writeStored('clock', sessionId, state.mode === 'idle' ? null : state), [state, sessionId])

  const paused = state.mode !== 'idle' && state.pausedLeft !== null
  const ticking = state.mode !== 'idle' && !paused
  useEffect(() => {
    if (!ticking) return
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), 200)
    return () => window.clearInterval(id)
  }, [ticking])

  let seconds = 0
  let progress = 0
  if (state.mode !== 'idle') {
    if (state.endsAt === null) seconds = Math.max(0, Math.floor((now - state.startedAt) / 1000))
    else {
      const leftMs = state.pausedLeft !== null ? state.pausedLeft : state.endsAt - now
      seconds = Math.max(0, Math.ceil(leftMs / 1000))
      const total = (state.total ?? 0) * 1000
      progress = total > 0 ? Math.min(1, Math.max(0, 1 - leftMs / total)) : 1
    }
  }

  // The turns of a count-down: a beep on 3, 2, 1 and the hand-over at 0.
  useEffect(() => {
    if (state.mode === 'idle' || state.endsAt === null || state.pausedLeft !== null) return
    if (seconds > 0) {
      if (seconds <= 3 && cuedRef.current !== seconds) {
        cuedRef.current = seconds
        cueTick()
      }
      return
    }
    cuedRef.current = null
    const ended = state
    const endedAt = state.endsAt
    const late = Date.now() - endedAt > LATE_MS
    stateRef.current = IDLE // the handlers may start the next clock — never settle this one twice
    setState(IDLE)
    if (ended.mode === 'work') {
      if (!late) cueRest()
      handlersRef.current.onWorkEnd(ended.step, ended.total, ended.values ?? null, endedAt)
    } else {
      if (!late) cueGo()
      handlersRef.current.onRestEnd(ended.step, endedAt)
    }
  }, [seconds, state])

  const startWork = useCallback((step: string, total: number, values?: ActualSetInput) => {
    const t = Date.now()
    cuedRef.current = null
    cueGo()
    setNow(t)
    const next: ClockState = { mode: 'work', step, total, startedAt: t, endsAt: t + total * 1000, pausedLeft: null, values: values ?? null }
    stateRef.current = next
    setState(next)
  }, [])

  const startRest = useCallback((step: string, total: number | null, from = Date.now()) => {
    cuedRef.current = null
    setNow(Date.now())
    const next: ClockState = { mode: 'rest', step, total, startedAt: from, endsAt: total === null ? null : from + total * 1000, pausedLeft: null }
    stateRef.current = next
    setState(next)
  }, [])

  const pause = useCallback(() => {
    setState((s) => (s.mode === 'idle' || s.endsAt === null || s.pausedLeft !== null ? s : { ...s, pausedLeft: Math.max(0, s.endsAt - Date.now()) }))
  }, [])

  const resume = useCallback(() => {
    setState((s) => {
      if (s.mode === 'idle' || s.pausedLeft === null) return s
      return { ...s, endsAt: Date.now() + s.pausedLeft, pausedLeft: null }
    })
  }, [])

  const add = useCallback((delta: number) => {
    setState((s) => {
      if (s.mode === 'idle' || s.endsAt === null) return s
      const total = Math.max(1, (s.total ?? 0) + delta)
      if (s.pausedLeft !== null) return { ...s, total, pausedLeft: Math.max(1000, s.pausedLeft + delta * 1000) }
      return { ...s, total, endsAt: Math.max(Date.now() + 1000, s.endsAt + delta * 1000) }
    })
  }, [])

  const finishWork = useCallback(() => {
    const s = stateRef.current
    if (s.mode !== 'work') return
    const leftMs = s.pausedLeft !== null ? s.pausedLeft : s.endsAt - Date.now()
    const worked = Math.max(1, Math.min(s.total, Math.round(s.total - leftMs / 1000)))
    stateRef.current = IDLE
    setState(IDLE)
    cueRest()
    handlersRef.current.onWorkEnd(s.step, worked, s.values ?? null, Date.now())
  }, [])

  const interrupt = useCallback(() => {
    const s = stateRef.current
    if (s.mode !== 'work') return null
    const leftMs = s.pausedLeft !== null ? s.pausedLeft : s.endsAt - Date.now()
    const worked = Math.max(0, Math.min(s.total, Math.floor(s.total - leftMs / 1000)))
    stateRef.current = IDLE
    setState(IDLE)
    return { step: s.step, worked, values: s.values ?? null }
  }, [])

  const stop = useCallback(() => { stateRef.current = IDLE; setState(IDLE) }, [])

  return { state, seconds, progress, paused, startWork, startRest, pause, resume, add, finishWork, interrupt, stop }
}

/** Keeps the screen on while a session is open (where the browser can); re-asks when the page comes back. */
export function useWakeLock(): void {
  useEffect(() => {
    type Sentinel = { release: () => Promise<void> }
    const wl = (navigator as unknown as { wakeLock?: { request: (type: 'screen') => Promise<Sentinel> } }).wakeLock
    if (!wl) return
    let sentinel: Sentinel | null = null
    let gone = false
    const ask = () => {
      if (document.visibilityState !== 'visible') return
      wl.request('screen').then((s) => { if (gone) void s.release(); else sentinel = s }).catch(() => undefined)
    }
    ask()
    document.addEventListener('visibilitychange', ask)
    return () => {
      gone = true
      document.removeEventListener('visibilitychange', ask)
      void sentinel?.release().catch(() => undefined)
    }
  }, [])
}
