/**
 * The result of ONE formatted block (for_time / amrap / emom — server/workout/blocks.ts): the
 * score the person says ("12:34", "7 rounds + 12 reps", "8 of 10 intervals") and the set logs it
 * stands for. Nobody ticks off sets in the middle of a race, so the sets are derived from the
 * score here — the ONE place that decides which sets a score means — and both are written in one
 * transaction (RPC session_write_block_result) under the session lock. The session page, the
 * open API and MCP all come through writeBlockResult().
 *
 *   finished for_time   every set, as prescribed.
 *   amrap / capped      the full rounds, then the reps of the unfinished one in order; a planned
 *                       set that was never reached is `skipped`.
 *   emom                the intervals' rounds that were done; the rest `skipped`.
 *
 * `variant` says which number of a pair was used ("60/42.5 kg"). When it is not said and a set has
 * a pair, that value is stored empty — the app never guesses.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CoachBlock, CoachScript, CoachStep } from '../coach/script.js'
import { pickAllowed } from '../middleware/org-access.js'
import { blockKey, VERSION_LEVELS, type VersionLevel } from '../workout/blocks.js'
import { PRESCRIPTION_LIMITS, type SetTarget } from '../workout/prescription.js'
import { actualsFromPrescribed, deviatesFromPlan, pairedKeys, targetOfVariant, type SetLogWrite, type Variant } from './derive.js'
import type { BlockResult, PerSet } from './block-result-shape.js'
import { readLogs, readSession, readSessionRow } from './read.js'
import { sessionCoachScript, sessionSnapshot, toLogDto, type SessionDto } from './shared.js'
import { readRowOrder, type SnapshotRow } from './snapshot.js'
import type { ActualSet } from './validate.js'

export const VARIANTS = ['men', 'women'] as const

export const RESULT_LIMITS = {
  roundsMax: 99,
  repsMax: 999,
  timeSMax: PRESCRIPTION_LIMITS.timeSMax,
  noteMax: 280,
} as const

/** Client-writable on PUT …/blocks/:group/result. */
export const RESULT_FIELDS = ['time_s', 'rounds', 'reps', 'windows', 'capped', 'level', 'variant', 'splits_s', 'weights', 'amounts', 'note'] as const

export type ResultValidation = { ok: true; value: BlockResult } | { ok: false; error: 'invalid_block_result'; message: string }

const bad = (message: string): { ok: false; error: 'invalid_block_result'; message: string } => ({ ok: false, error: 'invalid_block_result', message })

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
const present = (v: unknown): boolean => v !== undefined && v !== null
const intIn = (v: unknown, min: number, max: number): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null)

/** `{ "<position>": number | [number | null, …] }` against the rows of the block. */
function perSet(v: unknown, field: 'weights' | 'amounts', positions: readonly number[]): { ok: true; value: Record<string, PerSet> } | ReturnType<typeof bad> {
  if (!isObj(v)) return bad(`${field} is an object keyed by row position: { "${positions[0] ?? 0}": 60 }.`)
  const max = field === 'weights' ? PRESCRIPTION_LIMITS.kgMax : PRESCRIPTION_LIMITS.distanceMMax
  const valid = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max && (field === 'weights' || Number.isInteger(n))
  const out: Record<string, PerSet> = {}
  for (const [k, raw] of Object.entries(v)) {
    if (!positions.includes(Number(k))) return bad(`${field}.${k}: no row of this block has that position (${positions.join(', ')}).`)
    if (raw === null) continue
    if (valid(raw)) out[k] = raw
    else if (Array.isArray(raw) && raw.length <= RESULT_LIMITS.roundsMax && raw.every((x) => x === null || valid(x))) out[k] = raw as Array<number | null>
    else return bad(`${field}.${k} is a number, or a list with one per set (null = as prescribed).`)
  }
  return { ok: true, value: out }
}

/** The body (already copied through RESULT_FIELDS) against the block it is a result of. */
export function normalizeBlockResult(body: Record<string, unknown>, block: CoachBlock, steps: readonly CoachStep[]): ResultValidation {
  const format = block.format!
  const out: BlockResult = {}
  if (present(body.time_s)) {
    const n = intIn(body.time_s, 1, RESULT_LIMITS.timeSMax)
    if (n === null) return bad('time_s is whole seconds.')
    out.time_s = n
  }
  if (present(body.rounds)) {
    const n = intIn(body.rounds, 0, RESULT_LIMITS.roundsMax)
    if (n === null) return bad(`rounds is 0–${RESULT_LIMITS.roundsMax}.`)
    out.rounds = n
  }
  if (present(body.reps)) {
    const n = intIn(body.reps, 0, RESULT_LIMITS.repsMax)
    if (n === null) return bad(`reps is 0–${RESULT_LIMITS.repsMax}: the reps into the round that was not finished.`)
    if (n > 0) out.reps = n
  }
  if (present(body.capped)) {
    if (typeof body.capped !== 'boolean') return bad('capped is true or false.')
    if (body.capped) out.capped = true
  }
  if (present(body.windows)) {
    const planned = format.windows ?? 1
    if (format.format !== 'amrap' || planned < 2) return bad('windows belongs to an amrap that is repeated.')
    if (!Array.isArray(body.windows) || body.windows.length < 1 || body.windows.length > planned) return bad(`windows is a list of at most ${planned} { rounds, reps }.`)
    const windows: Array<{ rounds: number; reps: number }> = []
    for (const w of body.windows) {
      const rounds = isObj(w) ? intIn(w.rounds ?? 0, 0, RESULT_LIMITS.roundsMax) : null
      const reps = isObj(w) ? intIn(w.reps ?? 0, 0, RESULT_LIMITS.repsMax) : null
      if (rounds === null || reps === null) return bad('windows: each is { "rounds": n, "reps": n }.')
      windows.push({ rounds, reps })
    }
    out.windows = windows
    out.rounds = windows.reduce((s, w) => s + w.rounds, 0)
    const reps = windows.reduce((s, w) => s + w.reps, 0)
    if (reps > 0) out.reps = reps
    else delete out.reps
    if (out.rounds > RESULT_LIMITS.roundsMax) return bad(`rounds is 0–${RESULT_LIMITS.roundsMax}.`)
  }
  if (present(body.level)) {
    if (!(VERSION_LEVELS as readonly unknown[]).includes(body.level)) return bad(`level is one of ${VERSION_LEVELS.join(', ')}.`)
    out.level = body.level as VersionLevel
  }
  if (present(body.variant)) {
    if (!(VARIANTS as readonly unknown[]).includes(body.variant)) return bad('variant is men or women: which number of a pair was used.')
    out.variant = body.variant as Variant
  }
  if (present(body.splits_s)) {
    if (!Array.isArray(body.splits_s) || body.splits_s.length > RESULT_LIMITS.roundsMax || body.splits_s.some((x) => intIn(x, 0, RESULT_LIMITS.timeSMax) === null)) return bad('splits_s is the seconds each round took, in order.')
    if (body.splits_s.length > 0) out.splits_s = body.splits_s as number[]
  }
  for (const field of ['weights', 'amounts'] as const) {
    if (!present(body[field])) continue
    const r = perSet(body[field], field, block.positions)
    if (!r.ok) return r
    if (Object.keys(r.value).length > 0) out[field] = r.value
  }
  if (present(body.note)) {
    if (typeof body.note !== 'string' || body.note.trim().length > RESULT_LIMITS.noteMax) return bad(`note is a text of at most ${RESULT_LIMITS.noteMax} characters.`)
    if (body.note.trim()) out.note = body.note.trim()
  }

  // What each format has to say to be a result at all.
  if (format.format === 'for_time') {
    if (out.capped) {
      if (block.rounds !== null && (out.rounds ?? 0) > block.rounds) return bad(`rounds is at most ${block.rounds} (the planned ones).`)
      if (out.time_s === undefined && format.time_cap_s) out.time_s = format.time_cap_s
    } else if (out.time_s === undefined) {
      return bad('A for_time result is time_s (seconds, start to finish) — or capped: true with rounds and reps when the time ran out.')
    } else {
      // finished = everything done; rounds and reps would say something else
      if (block.rounds !== null) out.rounds = block.rounds
      delete out.reps
    }
  } else if (format.format === 'amrap') {
    if (out.rounds === undefined && !scoredByAmount(block, steps)) return bad('An amrap result is rounds (full ones) and reps (into the next) — or amounts when the score is an "as many as possible" set.')
    // the planned rounds are those of one window; `rounds` is all windows together
    if (block.rounds !== null && Math.max(0, ...(out.windows?.map((w) => w.rounds) ?? [out.rounds ?? 0])) > block.rounds) return bad(`rounds is at most ${block.rounds}${out.windows ? ' in each window' : ''}: the last part comes after them.`)
  } else {
    if (out.rounds === undefined) out.rounds = block.rounds ?? 0
    if (block.rounds !== null && out.rounds > block.rounds) return bad(`rounds is at most ${block.rounds} (the planned ones).`)
  }
  return { ok: true, value: out }
}

const hasMax = (s: CoachStep): boolean => !!s.set.max && s.set.max !== 'reps' ? true : s.set.max === 'reps' && s.set.reps === undefined

/** An amrap whose score is an amount, not rounds: "3 min: 400 m run, then calories on the rower". */
export function scoredByAmount(block: CoachBlock, steps: readonly CoachStep[]): boolean {
  return block.format?.format === 'amrap' && block.steps.some((i) => hasMax(steps[i]))
}

/** How many reps a set counts for in a score: its reps or calories; a distance or a time counts once. */
export function unitsOf(set: SetTarget): number {
  return set.reps ?? set.reps_range?.min ?? set.calories ?? 1
}

/** The steps of a block in the order one go at it takes them: before the rounds, each round, after. */
function trackOf(block: CoachBlock, script: CoachScript, rows: readonly SnapshotRow[]): { before: CoachStep[]; rounds: CoachStep[][]; after: CoachStep[] } {
  const once = new Map(rows.map((r) => [r.position, r.prescription?.once ?? null]))
  const mine = block.steps.map((i) => script.steps[i])
  const body = mine.filter((s) => !once.get(s.position))
  const rounds: CoachStep[][] = []
  for (const s of body) (rounds[(s.round ?? 1) - 1] ??= []).push(s)
  return { before: mine.filter((s) => once.get(s.position) === 'start'), rounds, after: mine.filter((s) => once.get(s.position) === 'end') }
}

/** `amount` in the unit the set asks for. */
function amountKey(set: SetTarget): 'reps' | 'calories' | 'distance_m' {
  if (set.max) return set.max
  if (set.calories !== undefined) return 'calories'
  if (set.distance_m !== undefined) return 'distance_m'
  return 'reps'
}

/** The set logs a result stands for. Pure. */
export function logsOfResult(block: CoachBlock, script: CoachScript, rows: readonly SnapshotRow[], result: BlockResult): { ok: true; logs: Array<SetLogWrite & { position: number }> } | ReturnType<typeof bad> {
  const format = block.format!
  const rowOf = new Map(rows.map((r) => [r.position, r]))
  const { before, rounds, after } = trackOf(block, script, rows)
  const resolved = (s: CoachStep): SetTarget => targetOfVariant(s.set, result.variant)
  const logs: Array<SetLogWrite & { position: number }> = []
  /** Sets written per row: a round past the listed ones goes on counting. */
  const written = new Map<number, number>()
  /** The place in `amounts` of each row's next set. */
  const nextAmount = new Map<number, number>()
  /** The planned sets (position:set_number) somebody got to. */
  const reached = new Set<string>()

  const at = (v: PerSet | undefined, i: number): number | null => (Array.isArray(v) ? v[i] ?? null : v ?? null)
  const write = (s: CoachStep, partial?: number): void => {
    const row = rowOf.get(s.position)!
    const n = (written.get(s.position) ?? 0) + 1
    written.set(s.position, n)
    reached.add(`${s.position}:${s.set_number}`)
    const set = resolved(s)
    const actual: ActualSet = actualsFromPrescribed(set, s.guide?.kg ?? null)
    const kg = at(result.weights?.[String(s.position)], n - 1)
    if (kg !== null) actual.weight_kg = kg
    const amount = partial ?? at(result.amounts?.[String(s.position)], nextAmount.get(s.position) ?? 0)
    nextAmount.set(s.position, (nextAmount.get(s.position) ?? 0) + 1)
    if (amount !== null && amount !== undefined) actual[amountKey(set)] = amount
    const said = partial !== undefined || kg !== null || amount !== null
    logs.push({
      position: s.position, exercise_id: row.exercise_id, workout_exercise_id: row.workout_exercise_id ?? null, set_number: n,
      outcome: said && deviatesFromPlan(actual, set) ? 'adjusted' : 'done', ...actual, adjustment_note: null, prescribed: set,
    })
  }

  /** The reps past the full rounds, walked over the steps in order. False = more reps than there was work. */
  const walk = (steps: readonly CoachStep[], reps: number): boolean => {
    let left = reps
    for (const s of steps) {
      const amount = at(result.amounts?.[String(s.position)], nextAmount.get(s.position) ?? 0)
      if (hasMax(s)) {
        if (left > 0 || amount !== null) write(s, amount === null && left > 0 ? left : undefined)
        return true
      }
      if (left <= 0) return true
      const units = unitsOf(resolved(s))
      if (left >= units) write(s)
      else write(s, left)
      left -= units
    }
    return left <= 0
  }

  if (format.format === 'emom') {
    for (const round of rounds.slice(0, result.rounds ?? rounds.length)) round.forEach((s) => write(s))
  } else if (format.format === 'for_time' && !result.capped) {
    for (const s of [...before, ...rounds.flat(), ...after]) write(s)
  } else if (format.format === 'for_time') {
    const done = result.rounds ?? 0
    if (done > 0) for (const s of [...before, ...rounds.slice(0, done).flat()]) write(s)
    const rest = done > 0 ? [...rounds.slice(done).flat(), ...after] : [...before, ...rounds.flat(), ...after]
    if (!walk(rest, result.reps ?? 0)) return bad('reps is more than what was left of the work — finished in time? Then send time_s without capped.')
  } else if (scoredByAmount(block, script.steps) && result.rounds === undefined) {
    // "3 min: 400 m run, then calories": every window goes through it once and ends in the open set
    for (let w = 0; w < (format.windows ?? 1); w++) for (const s of [...before, ...(rounds[0] ?? []), ...after]) write(s)
  } else {
    const windows = result.windows ?? [{ rounds: result.rounds ?? 0, reps: result.reps ?? 0 }]
    for (const [i, w] of windows.entries()) {
      // A list with a place for every planned set of every window is read by window (a finisher that
      // was not reached leaves its place empty); a shorter one is the sets that were done, in order.
      if (block.rounds !== null) {
        for (const p of block.positions) {
          const amounts = result.amounts?.[String(p)]
          const sets = rowOf.get(p)?.prescription?.sets?.length ?? 0
          if (Array.isArray(amounts) && amounts.length === sets * (format.windows ?? 1)) nextAmount.set(p, i * sets)
        }
      }
      if (w.rounds > 0 || w.reps > 0) before.forEach((s) => write(s))
      for (let r = 0; r < w.rounds; r++) rounds[r % rounds.length].forEach((s) => write(s))
      const next = after.length > 0 ? [...rounds.slice(w.rounds).flat(), ...after] : rounds[w.rounds % rounds.length]
      const more = walk(next, w.reps)
      if (!more) return bad(`reps is at most ${next.reduce((sum, s) => sum + unitsOf(resolved(s)), 0) - 1}: with more than that, another full round was done.`)
      const full = after.length === 0 && next.every((s) => !hasMax(s)) && w.reps === next.reduce((sum, s) => sum + unitsOf(resolved(s)), 0)
      if (full && w.reps > 0) return bad('reps is a whole round: add it to rounds instead.')
    }
  }

  // The planned sets nobody got to: said out loud, so the session knows the block is over.
  for (const i of block.steps) {
    const s = script.steps[i]
    if (reached.has(`${s.position}:${s.set_number}`)) continue
    const row = rowOf.get(s.position)!
    logs.push({
      position: s.position, exercise_id: row.exercise_id, workout_exercise_id: row.workout_exercise_id ?? null, set_number: s.set_number, outcome: 'skipped',
      reps: null, weight_kg: null, time_s: null, distance_m: null, calories: null, rpe: null, rir: null, adjustment_note: null, prescribed: s.set,
    })
  }
  return { ok: true, logs: logs.sort((a, b) => a.position - b.position || a.set_number - b.set_number) }
}

/** True when a set of the block has a pair and nobody said which number was used. */
export function needsVariant(block: CoachBlock, steps: readonly CoachStep[]): boolean {
  return block.steps.some((i) => pairedKeys(steps[i].set).length > 0)
}

export type WriteBlockResult =
  | { ok: true; session: SessionDto }
  | { ok: false; status: 400 | 404 | 409 | 500; error: string; message?: string }

/** Write (or, with `body` null, remove) the result of one block of a session in progress. */
export async function writeBlockResult(supabase: SupabaseClient, orgId: string, sessionId: string, group: string, body: unknown): Promise<WriteBlockResult> {
  if (body !== null && !isObj(body)) return { ok: false, status: 400, error: 'invalid_body' }
  const row = await readSessionRow(supabase, orgId, sessionId)
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  if (row.status !== 'in_progress') return { ok: false, status: 409, error: 'not_in_progress' }

  const snapshot = sessionSnapshot(row)
  const stored = await readLogs(supabase, sessionId)
  if (!stored) return { ok: false, status: 500, error: 'update_failed' }
  // the block's own old logs are about to be replaced: they are nobody's top set
  const key = blockKey(group)
  const positions = snapshot.rows.filter((r) => blockKey(r.superset_group) === key).map((r) => r.position)
  const script = sessionCoachScript(snapshot, stored.map(toLogDto).filter((l) => !positions.includes(l.position)), readRowOrder(row.row_order))
  const block = key ? script.blocks.find((b) => b.group === key) : undefined
  if (!block) return { ok: false, status: 404, error: 'not_found' }
  if (!block.format) return { ok: false, status: 400, error: 'no_block_format' }

  let result: BlockResult | null = null
  let logs: Array<SetLogWrite & { position: number }> = []
  if (body !== null) {
    const v = normalizeBlockResult(pickAllowed(body, RESULT_FIELDS), block, script.steps)
    if (!v.ok) return { ok: false, status: 400, error: v.error, message: v.message }
    const derived = logsOfResult(block, script, snapshot.rows, v.value)
    if (!derived.ok) return { ok: false, status: 400, error: derived.error, message: derived.message }
    result = v.value
    logs = derived.logs
  }
  const { data, error } = await supabase.rpc('session_write_block_result', {
    p_session_id: sessionId, p_org_id: orgId, p_group: block.group, p_positions: block.positions, p_result: result, p_logs: logs,
  })
  if (error) {
    console.error('[session] block result failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  if (data !== true) return { ok: false, status: 409, error: 'not_in_progress' }
  const dto = await readSession(supabase, orgId, sessionId)
  if (!dto) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, session: dto }
}
