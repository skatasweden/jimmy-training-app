/**
 * The right date and a reasonable time for a session that stood open (2026-12-17, the owner's
 * list §10 scenario 10). Pure.
 *
 * A session can be left open — started on Monday and finished from the phone on Wednesday, or
 * started in the evening and trained the next morning. Its record should say when the training
 * happened, not when a button was tapped:
 *
 *   start    a first logged set more than STALE_S after the start → the session started when
 *            that set began (its logged time minus its own work time).
 *   finish   nothing logged for more than STALE_S → the session finished at its last logged set
 *            (or, with nothing logged, at its start).
 *
 * The training time itself is counted with the pauses cut out (server/social/stats.ts
 * trainingSeconds), so a session finished this way also gets a reasonable length.
 */
export const STALE_S = 4 * 60 * 60

/** A logged set's moment. A `skipped` set is not training — skipping the rest at the finish must not date the session to now. */
export interface LogMoment { logged_at: string; time_s: number | null; outcome?: string | null }

export function finishTimes(startedAt: string, logs: LogMoment[], now: Date): { started_at: string | null; completed_at: string | null } {
  const start = Date.parse(startedAt)
  if (!Number.isFinite(start)) return { started_at: null, completed_at: null }
  const moments = logs.filter((l) => l.outcome !== 'skipped').map((l) => ({ at: Date.parse(l.logged_at), work: Math.max(0, l.time_s ?? 0) })).filter((m) => Number.isFinite(m.at)).sort((a, b) => a.at - b.at)
  const staleMs = STALE_S * 1000
  let startedOut: number | null = null
  const first = moments[0]
  if (first && first.at - start > staleMs) startedOut = Math.max(start, first.at - first.work * 1000)
  const last = moments.length > 0 ? moments[moments.length - 1].at : start
  const completedOut = now.getTime() - last > staleMs ? last : null
  return {
    started_at: startedOut === null ? null : new Date(startedOut).toISOString(),
    completed_at: completedOut === null ? null : new Date(completedOut).toISOString(),
  }
}
