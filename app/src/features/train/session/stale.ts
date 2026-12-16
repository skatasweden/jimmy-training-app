import type { Session } from '@/hooks/useSessions'

/**
 * A session that stood open (the owner's list §10 scenario 10): nothing has happened in it for
 * more than STALE_MS. The player then asks what to do, and finishing it dates it by its last set —
 * the server does the dating (server/session/times.ts, the same four hours).
 */
export const STALE_MS = 4 * 60 * 60 * 1000

/** When something last happened in the session: its last trained set (a skipped one is not training), else its start (ms). */
export function lastActivity(s: Pick<Session, 'started_at' | 'logs'>): number {
  const times = s.logs.filter((l) => l.outcome !== 'skipped').map((l) => Date.parse(l.logged_at)).filter((n) => Number.isFinite(n))
  return Math.max(Date.parse(s.started_at), ...times)
}

export function isStale(s: Pick<Session, 'started_at' | 'logs'>, now = Date.now()): boolean {
  return now - lastActivity(s) > STALE_MS
}
