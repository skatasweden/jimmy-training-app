/**
 * The short answer of a live-session write (`?view=compact` on /api/v1, what the MCP tools ask
 * for): the set just written, where the session stands, and the next set to do — instead of the
 * whole record. Pure, built from the SessionDto the engine already answered: nothing is decided
 * here, the full record stays the one source (GET /sessions/{id}).
 *
 * Why it exists: a person logging from a chat ticks sets off one call at a time, and the whole
 * record (snapshot + every log + the whole coach script) is 20–30 000 characters per call — an
 * ordinary workout of 24 sets filled a conversation before it was done.
 */
import type { CoachStep } from '../coach/script.js'
import type { RowProgress, SessionDto, SessionSummary, SetLogDto } from './shared.js'
import type { SessionStatus } from './validate.js'

export const SESSION_VIEWS = ['full', 'compact'] as const
export type SessionView = (typeof SESSION_VIEWS)[number]

/** `?view=` — missing → full. */
export function parseSessionView(raw: string | undefined): SessionView | null {
  if (raw === undefined || raw === '') return 'full'
  return (SESSION_VIEWS as readonly string[]).includes(raw) ? (raw as SessionView) : null
}

export interface SessionCompactDto {
  id: string
  status: SessionStatus
  started_at: string
  completed_at: string | null
  rpe_session: number | null
  athlete_notes: string | null
  /** The set this call wrote, as stored. null when the call removed a log or wrote no set (complete, abandon). */
  set: SetLogDto | null
  /** The rest the coach script prescribes after that set, seconds (0 = go straight on). null = nothing prescribed, or no set was written. */
  rest_after_s: number | null
  summary: SessionSummary
  /** Per row: sets planned / logged and what the row amounts to so far. */
  progress: RowProgress[]
  /** Planned sets not logged yet (0 for a session that is not in progress). */
  sets_left: number
  /**
   * The next set to do: the first step of the coach script after the set just written that is not
   * logged yet (else the first one not logged at all) — with its `guide`, the person's own
   * numbers. null when every planned set is logged, or the session is not in progress.
   */
  next: CoachStep | null
}

/**
 * The rest before what comes after a set: the script's, and in a superset the longest one of the
 * sets of the round right after it that are already answered — a round whose last exercise was
 * skipped still rests as the round does. The app's restBeforeNext (coach/flow.ts) is the same rule.
 */
function restAfterSet(steps: readonly CoachStep[], at: CoachStep, logged: ReadonlySet<string>): number | null {
  let rest = at.rest_after_s
  for (const s of steps.slice(at.index + 1)) {
    if (at.group === null || s.group !== at.group || s.round !== at.round || !logged.has(`${s.position}:${s.set_number}`)) break
    if (s.rest_after_s === null ? !rest : s.rest_after_s > (rest ?? 0)) rest = s.rest_after_s
  }
  return rest
}

export function toCompactSession(session: SessionDto, written?: { position: number; setNumber: number }): SessionCompactDto {
  const logged = new Set(session.logs.map((l) => `${l.position}:${l.set_number}`))
  const open = session.status === 'in_progress' ? session.coach.steps.filter((s) => !logged.has(`${s.position}:${s.set_number}`)) : []
  const at = written ? session.coach.steps.find((s) => s.position === written.position && s.set_number === written.setNumber) : undefined
  const set = written ? session.logs.find((l) => l.position === written.position && l.set_number === written.setNumber) ?? null : null
  return {
    id: session.id,
    status: session.status,
    started_at: session.started_at,
    completed_at: session.completed_at,
    rpe_session: session.rpe_session,
    athlete_notes: session.athlete_notes,
    set,
    rest_after_s: set && at ? restAfterSet(session.coach.steps, at, logged) : null,
    summary: session.summary,
    progress: session.progress,
    sets_left: open.length,
    next: (at ? open.find((s) => s.index > at.index) : undefined) ?? open[0] ?? null,
  }
}
