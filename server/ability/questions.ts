/**
 * The questions after a session (the owner's list 2026-12-16 §5): an ability never changes
 * without the person's yes — estimates included; the old value holds until they answer.
 *
 *   over       the session's best set points to a max clearly above the approved one:
 *                < 2.5 %  say nothing
 *                2.5–10 % ask only once it shows in two sessions in a row
 *                > 10 %   ask at once
 *              → "Uppdatera till X" (adjustable) / "Rätta setet" / "Behåll Y"
 *   first_max  no approved max yet, the logs give one → "Spara X som ditt max?" / Rätta / Inte nu
 *   under      lifted clearly less than the PLAN said (compared with the plan, not the max)
 *              → "Bara en tung dag" (default) / "Rätta setet" / "Jag har ont", and only after
 *                LOWER_AFTER sessions in a row under the plan also "Sänk förmågan"; after a long
 *                break "Lättare start" instead of lowering
 *
 * At most one question per exercise and session, and never again once answered (the answer is a
 * row in ability_questions, unique per session + exercise). Skipped sets never raise a question.
 * Test sessions and deleted sessions raise none. Calculated on read; the same engine answers the
 * app, /api/v1 and MCP.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { guidesOfRow, type GuideRow } from '../coach/guide.js'
import { pairedKeys, targetOfVariant } from '../session/derive.js'
import { readSwaps } from '../session/snapshot.js'
import { estimateOneRm, ONE_RM_REPS_MAX, roundToHalf } from './formulas.js'
import type { EffectiveAbilities } from './metrics.js'
import { readAbilityRows } from './read.js'
import { setExerciseMax } from './write.js'

/** [GISSNING] values from the owner's list — change here. */
export const QUIET_BELOW = 0.025
export const ASK_AT_ONCE_ABOVE = 0.10
/** Logged this much under the planned kilos counts as "under the plan". */
export const UNDER_PLAN = 0.10
/** Sessions in a row under the plan before "lower the ability" is offered. */
export const LOWER_AFTER = 3
/** Days without the exercise that count as a long break. */
export const LONG_BREAK_DAYS = 21
/** How long a "lighter start" answer lowers the kilos, and by how much. */
export const LIGHTER_START_DAYS = 14
export const LIGHTER_START_FACTOR = 0.9
/** A value this far from the plan and the max is checked at the set ("Stämmer 900 kg?"). */
export const TYPO_FACTOR = 1.8

export type QuestionKind = 'over' | 'under' | 'first_max'
export type Answer = 'update' | 'keep' | 'correct' | 'heavy_day' | 'lower' | 'pain' | 'lighter_start' | 'skip'
/** Always allowed besides a question's options: close it without an answer; nothing changes (Erik 2026-12-17). */
export const SKIP: Answer = 'skip'

const OPTIONS: Record<QuestionKind, Answer[]> = {
  over: ['update', 'correct', 'keep'],
  first_max: ['update', 'correct', 'keep'],
  under: ['heavy_day', 'correct', 'lower', 'pain', 'lighter_start'],
}

export interface QuestionDto {
  session_id: string
  exercise: { id: string; name: string }
  kind: QuestionKind
  /** The heaviest logged set of the exercise in the session. */
  logged: { weight_kg: number; reps: number; set_number: number; position: number }
  /** What the plan asked for in that set (null when it set no kilos). */
  planned: { weight_kg: number; reps: number | null } | null
  /** The max the logged set points to (Epley). */
  estimate_kg: number | null
  /** The approved max in use now (null = none yet). */
  current_kg: number | null
  /** The value "update" / "lower" uses when the person does not adjust it. */
  suggested_kg: number | null
  /** under: sessions in a row under the plan, this one included. */
  streak: number
  /** The answers that may be given, the default first. */
  options: Answer[]
  /** One sentence for an AI to read the question out (English); the app words it in the reader's language. */
  message: string
}

interface SessionRow {
  id: string
  org_id: string
  athlete_user_id: string
  status: string
  is_test: boolean
  deleted_at: string | null
  completed_at: string | null
  prescription_snapshot: { rows?: Array<GuideRow & { exercise?: { name?: string } }>; abilities?: EffectiveAbilities } | null
  /** Exercises swapped during the session. The snapshot keeps the plan's own exercises. */
  row_swaps?: unknown
}

interface LogRow {
  exercise_id: string
  position: number
  set_number: number
  outcome: string
  reps: number | null
  weight_kg: number | string | null
}

type Failure = { ok: false; status: 400 | 404 | 409 | 500; error: string; message?: string }

async function readSession(supabase: SupabaseClient, orgId: string, userId: string, sessionId: string): Promise<SessionRow | null | undefined> {
  const { data, error } = await supabase
    .from('workout_sessions')
    .select('id, org_id, athlete_user_id, status, is_test, deleted_at, completed_at, prescription_snapshot, row_swaps')
    .eq('id', sessionId).eq('org_id', orgId).eq('athlete_user_id', userId)
    .maybeSingle()
  if (error) return undefined
  return (data as SessionRow | null) ?? null
}

type Planned = { weight_kg: number; reps: number | null }

/**
 * What the plan asked for in a logged set, or null when it set no kilos for it. Of a pair
 * ("60/42.5 kg") the number closest to what was lifted is the person's. A set done in another
 * exercise than the plan's (a swap) has no plan: those kilos were meant for the other exercise.
 */
function plansOf(session: SessionRow): (log: LogRow) => Planned | null {
  const rows = new Map((session.prescription_snapshot?.rows ?? []).map((row) => [row.position, { row, guides: guidesOfRow(row, session.prescription_snapshot?.abilities) }]))
  return (log) => {
    const planned = rows.get(log.position)
    const set = planned?.row.prescription?.sets?.[log.set_number - 1]
    if (!planned || !set || planned.row.exercise_id !== log.exercise_id) return null
    const asks = (pairedKeys(set).includes('kg') ? [targetOfVariant(set, 'men'), targetOfVariant(set, 'women')] : [set]).flatMap((one) => {
      const kg = one.load?.kind === 'kg' && typeof one.load.value === 'number' ? one.load.value : planned.guides[log.set_number - 1]?.kg
      return typeof kg === 'number' ? [{ weight_kg: kg, reps: one.reps ?? one.reps_range?.min ?? null }] : []
    })
    const off = (ask: Planned) => Math.abs(ask.weight_kg - Number(log.weight_kg))
    return asks.sort((a, b) => off(a) - off(b))[0] ?? null
  }
}

/** The best (heaviest-estimate) logged set per exercise of a session, with what the plan asked for in it. */
function bestSets(session: SessionRow, logs: LogRow[]) {
  const planOf = plansOf(session)
  const out = new Map<string, { log: LogRow & { weight: number; reps: number }; estimate: number; planned: Planned | null; underPlan: boolean }>()
  // under the plan: EVERY logged set that had planned kilos is under it (one light set is no signal)
  const planned = new Map<string, number>()
  const underCount = new Map<string, number>()
  for (const l of logs) {
    const weight = Number(l.weight_kg)
    if (l.outcome === 'skipped' || !Number.isFinite(weight) || weight <= 0 || !l.reps || l.reps < 1) continue
    const plan = planOf(l)
    if (plan) {
      planned.set(l.exercise_id, (planned.get(l.exercise_id) ?? 0) + 1)
      if (weight < plan.weight_kg * (1 - UNDER_PLAN)) underCount.set(l.exercise_id, (underCount.get(l.exercise_id) ?? 0) + 1)
    }
    if (l.reps > ONE_RM_REPS_MAX) continue
    const est = estimateOneRm(weight, l.reps)
    if (est === null) continue
    const cur = out.get(l.exercise_id)
    if (!cur || est > cur.estimate) {
      out.set(l.exercise_id, {
        log: { ...l, weight, reps: l.reps },
        estimate: est,
        planned: plan,
        underPlan: false,
      })
    }
  }
  for (const [id, v] of out) {
    const n = planned.get(id) ?? 0
    v.underPlan = n > 0 && underCount.get(id) === n
    // the planned set to compare with, for the "under" wording: the heaviest planned set of the exercise
    if (v.underPlan && !v.planned) {
      v.planned = logs.filter((l) => l.exercise_id === id).map(planOf).find((p) => p !== null) ?? null
    }
  }
  return out
}

/** The person's earlier completed, counted sessions with this exercise, newest first (ids + day). */
async function earlierSessions(supabase: SupabaseClient, orgId: string, userId: string, exerciseId: string, before: string): Promise<Array<{ id: string; completed_at: string }> | null> {
  const { data, error } = await supabase
    .from('set_logs')
    .select('session_id, workout_sessions!inner(id, completed_at, status, deleted_at, is_test, org_id, athlete_user_id)')
    .eq('exercise_id', exerciseId)
    .eq('workout_sessions.org_id', orgId).eq('workout_sessions.athlete_user_id', userId)
    .eq('workout_sessions.status', 'completed').is('workout_sessions.deleted_at', null).eq('workout_sessions.is_test', false)
    .lt('workout_sessions.completed_at', before)
    .order('logged_at', { ascending: false })
    .limit(200)
  if (error) return null
  const seen = new Map<string, string>()
  for (const r of (data ?? []) as unknown as Array<{ workout_sessions: { id: string; completed_at: string } | Array<{ id: string; completed_at: string }> }>) {
    const s = Array.isArray(r.workout_sessions) ? r.workout_sessions[0] : r.workout_sessions
    if (s && !seen.has(s.id)) seen.set(s.id, s.completed_at)
  }
  return [...seen].map(([id, completed_at]) => ({ id, completed_at })).sort((a, b) => b.completed_at.localeCompare(a.completed_at))
}

async function logsOf(supabase: SupabaseClient, sessionId: string): Promise<LogRow[] | null> {
  const { data, error } = await supabase.from('set_logs').select('exercise_id, position, set_number, outcome, reps, weight_kg').eq('session_id', sessionId)
  return error ? null : ((data ?? []) as LogRow[])
}

function percent(n: number): string {
  return `${Math.round(n * 100)} %`
}

/**
 * The open questions of one session (answered ones are gone). null = the session is not the
 * person's completed, counted session; undefined on a DB error.
 */
export async function readSessionQuestions(supabase: SupabaseClient, orgId: string, userId: string, sessionId: string): Promise<QuestionDto[] | null | undefined> {
  const session = await readSession(supabase, orgId, userId, sessionId)
  if (session === undefined) return undefined
  if (!session || session.status !== 'completed' || session.deleted_at || !session.completed_at) return null
  if (session.is_test) return []
  const [logs, abilityRows, answeredRes] = await Promise.all([
    logsOf(supabase, sessionId),
    readAbilityRows(supabase, orgId, userId),
    supabase.from('ability_questions').select('exercise_id, kind, answer, answered_at, session_id').eq('user_id', userId).eq('org_id', orgId).order('answered_at', { ascending: false }).limit(500),
  ])
  if (!logs || !abilityRows || answeredRes.error) return undefined
  const answers = (answeredRes.data ?? []) as Array<{ exercise_id: string; kind: QuestionKind; answer: Answer; answered_at: string; session_id: string }>
  const answeredHere = new Set(answers.filter((a) => a.session_id === sessionId).map((a) => a.exercise_id))
  const approved = new Map(abilityRows.filter((r) => r.metric === 'one_rm_kg' && r.exercise_id).map((r) => [r.exercise_id as string, Number(r.value)]))
  const names = new Map([
    ...(session.prescription_snapshot?.rows ?? []).map((r) => [r.exercise_id, r.exercise?.name ?? ''] as const),
    ...[...readSwaps(session.row_swaps).values()].map((e) => [e.id, e.name] as const),
  ])

  const out: QuestionDto[] = []
  for (const [exerciseId, best] of bestSets(session, logs)) {
    if (answeredHere.has(exerciseId)) continue
    const current = approved.get(exerciseId) ?? null
    const estimate = roundToHalf(best.estimate)
    const logged = { weight_kg: best.log.weight, reps: best.log.reps, set_number: best.log.set_number, position: best.log.position }
    const base = { session_id: sessionId, exercise: { id: exerciseId, name: names.get(exerciseId) ?? '' }, logged, planned: best.planned, estimate_kg: estimate, current_kg: current }

    if (current !== null && estimate > current * (1 + QUIET_BELOW)) {
      const diff = estimate / current - 1
      let ask = diff > ASK_AT_ONCE_ABOVE
      if (!ask) {
        // 2.5–10 %: only when the session before (with this exercise) pointed above the max too
        const earlier = await earlierSessions(supabase, orgId, userId, exerciseId, session.completed_at)
        if (earlier === null) return undefined
        const prev = earlier[0]
        if (prev) {
          const prevLogs = await logsOf(supabase, prev.id)
          if (prevLogs === null) return undefined
          const prevBest = prevLogs
            .filter((l) => l.exercise_id === exerciseId && l.outcome !== 'skipped' && Number(l.weight_kg) > 0 && (l.reps ?? 0) >= 1 && (l.reps ?? 0) <= ONE_RM_REPS_MAX)
            .map((l) => estimateOneRm(Number(l.weight_kg), l.reps as number) ?? 0)
            .reduce((a, b) => Math.max(a, b), 0)
          ask = prevBest > current * (1 + QUIET_BELOW)
        }
      }
      if (ask) {
        out.push({ ...base, kind: 'over', suggested_kg: estimate, streak: 0, options: OPTIONS.over,
          message: `Logged ${logged.weight_kg} kg × ${logged.reps}${best.planned ? ` (the plan was ${best.planned.weight_kg} kg)` : ''}. That is a max of about ${estimate} kg; the current max is ${current} kg (+${percent(diff)}). Update the max, correct the set, or keep ${current} kg?` })
        continue
      }
    }

    if (current === null) {
      // ask once: not again within 30 days after a "keep"
      const recentKeep = answers.some((a) => a.exercise_id === exerciseId && a.kind === 'first_max' && Date.now() - Date.parse(a.answered_at) < 30 * 86_400_000)
      if (!recentKeep) {
        out.push({ ...base, kind: 'first_max', suggested_kg: estimate, streak: 0, options: OPTIONS.first_max,
          message: `No max is saved for this exercise yet. ${logged.weight_kg} kg × ${logged.reps} points to about ${estimate} kg. Save ${estimate} kg as the max (kilos in percent-based sets are worked out from it), correct the set, or not now?` })
        continue
      }
    }

    if (best.underPlan && best.planned) {
      const earlier = await earlierSessions(supabase, orgId, userId, exerciseId, session.completed_at)
      if (earlier === null) return undefined
      // sessions in a row (newest first) whose question for this exercise was "under"
      const underIn = new Set(answers.filter((a) => a.exercise_id === exerciseId && a.kind === 'under').map((a) => a.session_id))
      let streak = 1
      for (const e of earlier) { if (!underIn.has(e.id)) break; streak++ }
      const longBreak = !earlier[0] || Date.parse(session.completed_at) - Date.parse(earlier[0].completed_at) > LONG_BREAK_DAYS * 86_400_000
      const options = OPTIONS.under.filter((o) => (o === 'lower' ? streak >= LOWER_AFTER && !longBreak : o === 'lighter_start' ? longBreak : true))
      out.push({ ...base, kind: 'under', suggested_kg: current !== null ? Math.min(current, estimate) : estimate, streak, options,
        message: `Heavier than usual today? The plan was ${best.planned.weight_kg} kg${best.planned.reps ? ` × ${best.planned.reps}` : ''}; logged ${logged.weight_kg} kg × ${logged.reps}. Usually just a heavy day.${longBreak ? ' After a long break a lighter start is offered.' : ''}` })
    }
  }
  return out
}

/** Open questions of the person's sessions of the last 7 days (newest first) — the Idag card. */
export async function readOpenQuestions(supabase: SupabaseClient, orgId: string, userId: string): Promise<QuestionDto[] | null> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString()
  const { data, error } = await supabase
    .from('workout_sessions').select('id')
    .eq('org_id', orgId).eq('athlete_user_id', userId).eq('status', 'completed').is('deleted_at', null).eq('is_test', false)
    .gte('completed_at', since).order('completed_at', { ascending: false }).limit(5)
  if (error) return null
  const out: QuestionDto[] = []
  for (const s of (data ?? []) as Array<{ id: string }>) {
    const q = await readSessionQuestions(supabase, orgId, userId, s.id)
    if (q === undefined) return null
    if (q) out.push(...q)
  }
  return out
}

/**
 * Answer the question of one exercise of a session. Body: { answer, value? } — value (kg) for
 * update / lower, defaulting to the suggestion. update / lower write the approved max through the
 * ability engine; every answer is kept so the question is never asked again.
 */
export async function answerQuestion(
  supabase: SupabaseClient, orgId: string, userId: string, sessionId: string, exerciseId: string, body: unknown,
): Promise<{ ok: true; value: { answer: Answer; one_rm_kg: number | null; advice: 'see_care' | null } } | Failure> {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null
  if (!b) return { ok: false, status: 400, error: 'invalid_body', message: 'Send { "answer": "<one of the question\'s options>", "value"?: <kg> }.' }
  const questions = await readSessionQuestions(supabase, orgId, userId, sessionId)
  if (questions === undefined) return { ok: false, status: 500, error: 'read_failed' }
  if (questions === null) return { ok: false, status: 404, error: 'not_found', message: 'No completed session of yours with that id.' }
  const q = questions.find((x) => x.exercise.id === exerciseId)
  if (!q) return { ok: false, status: 409, error: 'no_open_question', message: 'This exercise has no open question in this session (none was raised, or it is already answered).' }
  const answer = b.answer
  if (typeof answer !== 'string' || (answer !== SKIP && !(q.options as string[]).includes(answer))) {
    return { ok: false, status: 400, error: 'invalid_answer', message: `answer is one of: ${[...q.options, SKIP].join(', ')}.` }
  }
  let value: number | null = null
  if (answer === 'update' || answer === 'lower') {
    const raw = b.value === undefined || b.value === null ? q.suggested_kg : b.value
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 1 || raw > 1000) return { ok: false, status: 400, error: 'invalid_value', message: 'value is the max in kg (1–1000).' }
    value = roundToHalf(raw)
    const w = await setExerciseMax(supabase, orgId, userId, exerciseId, { one_rm_kg: value, measured_on: new Date().toISOString().slice(0, 10), note: answer === 'update' ? 'Godkänt efter pass' : 'Sänkt efter pass' })
    if (!w.ok) return { ok: false, status: w.status, error: w.error }
  }
  const { error } = await supabase.from('ability_questions').insert({ org_id: orgId, user_id: userId, session_id: sessionId, exercise_id: exerciseId, kind: q.kind, answer, value })
  if (error) {
    if (error.code === '23505') return { ok: false, status: 409, error: 'no_open_question', message: 'Already answered.' }
    console.error('[ability] answer insert failed', error.message)
    return { ok: false, status: 500, error: 'write_failed' }
  }
  return { ok: true, value: { answer: answer as Answer, one_rm_kg: value, advice: answer === 'pain' ? 'see_care' : null } }
}

/** Exercises with a "lighter start" answer in the last LIGHTER_START_DAYS days, and when the latest one was given (the coach lowers their kilos until a max is saved after it). */
export async function lighterStartExercises(supabase: SupabaseClient, orgId: string, userId: string): Promise<Map<string, string> | null> {
  const since = new Date(Date.now() - LIGHTER_START_DAYS * 86_400_000).toISOString()
  const { data, error } = await supabase.from('ability_questions').select('exercise_id, answered_at').eq('org_id', orgId).eq('user_id', userId).eq('answer', 'lighter_start').gte('answered_at', since).order('answered_at')
  if (error) return null
  return new Map(((data ?? []) as Array<{ exercise_id: string; answered_at: string }>).map((r) => [r.exercise_id, r.answered_at]))
}

/**
 * The check at the set: a weight far from both the plan and the max ("Stämmer 900 kg?").
 * Pure. null = nothing to ask.
 */
export function implausibleWeight(weightKg: number, plannedKg: number | null, maxKg: number | null): string | null {
  const refs = [plannedKg, maxKg].filter((v): v is number => typeof v === 'number' && v > 0)
  if (refs.length === 0) return weightKg > 500 ? `Is ${weightKg} kg right?` : null
  const ref = Math.max(...refs)
  return weightKg > ref * TYPO_FACTOR || weightKg < Math.min(...refs) / (TYPO_FACTOR * 2.5) ? `Is ${weightKg} kg right?` : null
}
