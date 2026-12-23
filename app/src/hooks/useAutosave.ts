import { useCallback, useEffect, useRef, useState } from 'react'

export type AutosaveStatus = 'saved' | 'saving' | 'invalid' | 'error' | 'offline'

export interface AutosaveController<T> {
  status: AutosaveStatus
  /** Debounced save of the current draft — call on every text edit. */
  schedule: () => void
  /** Save now — structural changes (add/remove/reorder/pick) and field blur. */
  flush: () => Promise<void>
  /** Re-run a failed save (the chip's "Försök igen"). */
  retry: () => void
  /**
   * Re-seed the dedupe fingerprint after adopting server state into the draft (new row ids, a
   * version saved somewhere else) so the adoption itself never triggers a redundant write. Called
   * from inside `save` it wins over the payload that was sent.
   */
  reseed: (payload: T) => void
  /** Nothing here is unsaved, invalid or on its way: the draft may be replaced by what the server has. */
  isClean: () => boolean
}

/** Combine two engines' statuses into the one the chip shows — worst state wins. */
export function combineStatus(a: AutosaveStatus, b: AutosaveStatus): AutosaveStatus {
  for (const s of ['error', 'offline', 'invalid', 'saving'] as const) {
    if (a === s || b === s) return s
  }
  return 'saved'
}

/**
 * THE autosave engine for the coach editors (spec
 * docs/superpowers/specs/2026-08-28-editor-drilldown-autosave-design.md §3.2). One in-flight save
 * at a time; changes arriving mid-save coalesce into exactly one follow-up; identical payloads are
 * never re-written (fingerprint dedupe, seeded from `initial`); an invalid draft (`serialize` →
 * null) is never written. Unmount and beforeunload/visibility-hidden flush the dirty draft — that
 * is what makes drill-down navigation lossless.
 */
export function useAutosave<T>(opts: {
  /** Current draft → API payload, or null while the draft is invalid. */
  serialize: () => T | null
  save: (payload: T) => Promise<void>
  /** Debounce for schedule(); flush() ignores it. */
  delayMs?: number
  /** The server state at mount — seeds dedupe so an untouched form never writes. */
  initial?: T
}): AutosaveController<T> {
  const delayMs = opts.delayMs ?? 1000
  const [status, setStatus] = useState<AutosaveStatus>('saved')
  const serializeRef = useRef(opts.serialize)
  serializeRef.current = opts.serialize
  const saveRef = useRef(opts.save)
  saveRef.current = opts.save
  const dirtyRef = useRef(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const inFlightRef = useRef<Promise<void> | null>(null)
  const queuedRef = useRef(false)
  const lastSavedRef = useRef<string | null>(opts.initial === undefined ? null : JSON.stringify(opts.initial))

  const run = useCallback((): Promise<void> => {
    if (inFlightRef.current) {
      queuedRef.current = true
      return inFlightRef.current
    }
    const payload = serializeRef.current()
    if (payload === null) {
      setStatus('invalid')
      return Promise.resolve()
    }
    const fingerprint = JSON.stringify(payload)
    if (fingerprint === lastSavedRef.current) {
      dirtyRef.current = false
      setStatus('saved')
      return Promise.resolve()
    }
    setStatus('saving')
    // Clean from here: an edit made while the save runs marks the draft dirty again.
    dirtyRef.current = false
    const before = lastSavedRef.current
    const p = (async () => {
      try {
        lastSavedRef.current = fingerprint
        await saveRef.current(payload)
        inFlightRef.current = null
        if (queuedRef.current) {
          queuedRef.current = false
          await run()
        } else if (!dirtyRef.current) setStatus('saved')
        // else: schedule() has already said "saving" or "invalid" about the newer draft
      } catch {
        // The draft is dirty again so blur/unmount/retry try again; details are not surfaced (G8).
        lastSavedRef.current = before
        dirtyRef.current = true
        inFlightRef.current = null
        queuedRef.current = false
        setStatus(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error')
      }
    })()
    inFlightRef.current = p
    return p
  }, [])

  const schedule = useCallback(() => {
    dirtyRef.current = true
    if (timerRef.current) clearTimeout(timerRef.current)
    if (serializeRef.current() === null) {
      timerRef.current = null
      setStatus('invalid')
      return
    }
    setStatus('saving')
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      void run()
    }, delayMs)
  }, [delayMs, run])

  const flush = useCallback((): Promise<void> => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    // Always run: the fingerprint dedupe in run() makes an unchanged flush a no-op.
    return run()
  }, [run])

  useEffect(() => {
    const exit = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      if (dirtyRef.current) void run()
    }
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current || inFlightRef.current) {
        exit()
        e.preventDefault()
      }
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') exit()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      document.removeEventListener('visibilitychange', onVisibility)
      // In-app navigation unmounts the editor but keeps the page alive — the write completes.
      exit()
    }
  }, [run])

  return {
    status,
    schedule,
    flush,
    retry: () => { void flush() },
    reseed: (payload) => { lastSavedRef.current = JSON.stringify(payload) },
    isClean: () => !dirtyRef.current && !inFlightRef.current && serializeRef.current() !== null,
  }
}
