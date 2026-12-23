import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'

/** What the phone keeps of a session in progress, so a reload or a dead battery loses nothing. */
export type StoredPart = 'clock' | 'rested' | 'extras' | 'wod' | 'finish'
const PARTS: StoredPart[] = ['clock', 'rested', 'extras', 'wod', 'finish']
const keyFor = (part: StoredPart, sessionId: string) => `fs.coach.${part}.${sessionId}`

/** null when nothing is kept, or it cannot be read. */
export function readStored(part: StoredPart, sessionId: string): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(keyFor(part, sessionId))
    const v = raw ? (JSON.parse(raw) as unknown) : null
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch { return null }
}

/** null or an empty object is not kept. */
export function writeStored(part: StoredPart, sessionId: string, value: object | null): void {
  try {
    if (value && Object.keys(value).length > 0) localStorage.setItem(keyFor(part, sessionId), JSON.stringify(value))
    else localStorage.removeItem(keyFor(part, sessionId))
  } catch { /* private mode */ }
}

/** The session is finished, thrown away or started over: nothing of it is kept. */
export function forgetSession(sessionId: string): void {
  for (const part of PARTS) writeStored(part, sessionId, null)
}

/** State that is kept per session. */
export function useStored<T extends object>(part: StoredPart, sessionId: string, read: (kept: Record<string, unknown>) => T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => read(readStored(part, sessionId) ?? {}))
  useEffect(() => writeStored(part, sessionId, value), [part, sessionId, value])
  return [value, setValue]
}
