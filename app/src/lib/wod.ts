import type { BlockResult, CoachBlock, CoachStep, SnapshotRow } from '@/hooks/useSessions'
import type { Prescription, SetTarget, WorkoutBlock, WorkoutBlocks } from '@/hooks/useWorkouts'
import { blockLetter, effortParts, fmtSetLoad, fmtTarget } from '@/lib/prescription'
import { setForVariant, type Variant } from '@/lib/variant'

/**
 * Words for the blocks that have ONE clock around them (for time, AMRAP, EMOM —
 * server/workout/blocks.ts). The server decides what the clock plays (`coach.blocks[].phases`) and
 * what a score means; these only say it.
 */

type T = (key: string, opts?: Record<string, unknown>) => string

export { blockLetter }

export interface FormatRow { superset_group: string | null; prescription: Prescription }
export interface RowBlock<R> { group: string | null; format: WorkoutBlock | null; rows: R[] }

/**
 * A workout's rows for a page that shows it: a block with a format is one entry (where its first row
 * is), every other row its own. With `supersets` an ordinary superset is one entry too — `format`
 * null and more than one row — the way it is played.
 */
export function rowBlocks<R extends FormatRow>(rows: readonly R[], blocks: WorkoutBlocks | undefined, { supersets = false } = {}): Array<RowBlock<R>> {
  const out: Array<RowBlock<R>> = []
  const seen = new Map<string, RowBlock<R>>()
  for (const row of rows) {
    const group = blockLetter(row.superset_group)
    const format = group ? blocks?.[group] ?? null : null
    if (!group || !(format || supersets)) { out.push({ group, format: null, rows: [row] }); continue }
    const existing = seen.get(group)
    if (existing) { existing.rows.push(row); continue }
    const block = { group, format, rows: [row] }
    seen.set(group, block)
    out.push(block)
  }
  return out
}

/** The planned rounds: the most sets of a row that is part of every round (not a buy-in or a finisher). */
export function plannedRounds(rows: readonly FormatRow[]): number {
  return Math.max(0, ...rows.filter((r) => !r.prescription.once).map((r) => r.prescription.sets.length))
}

/** A length of time in a line of text: "45 s", "12 min", "2:30 min". */
export function fmtLength(seconds: number, t: T): string {
  if (seconds < 60 || (seconds < 120 && seconds % 60 !== 0)) return t('workouts:summary.seconds', { n: seconds })
  if (seconds % 60 === 0) return t('workouts:summary.minutes', { n: seconds / 60 })
  return t('workouts:summary.minutes', { n: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` })
}

/** How many starts an EMOM has. */
const startsOf = (f: WorkoutBlock, rows: readonly FormatRow[]): number =>
  f.alternate ? rows.filter((r) => !r.prescription.once).reduce((sum, r) => sum + r.prescription.sets.length, 0) : plannedRounds(rows)

/** The format in one line: "På tid · 5 varv · tidstak 20 min", "AMRAP 12 min", "3 × AMRAP 4 min · vila 2 min emellan", "EMOM 10 min", "Varannan minut · 6 gånger". */
export function formatLine(f: WorkoutBlock, rows: readonly FormatRow[], t: T): string {
  return [formatTitle(f, rows, t), formatDetails(f, rows, t)].filter(Boolean).join(' · ')
}

/** What the title leaves out: "5 varv · tidstak 20 min". '' when there is nothing more to say. */
export function formatDetails(f: WorkoutBlock, rows: readonly FormatRow[], t: T): string {
  const parts: string[] = []
  const rounds = plannedRounds(rows)
  if (f.format === 'for_time') {
    if (rounds > 1) parts.push(t('workouts:wod.rounds', { count: rounds }))
    if (f.time_cap_s) parts.push(t('workouts:wod.cap', { time: fmtLength(f.time_cap_s, t) }))
  }
  if (f.format === 'emom' && f.alternate) {
    if (rounds > 1) parts.push(t('workouts:wod.rounds', { count: rounds }))
    parts.push(t('workouts:wod.alternate'))
  }
  if (f.rest_s) parts.push(t(f.format === 'amrap' ? 'workouts:wod.restBetween' : 'workouts:wod.restRounds', { time: fmtLength(f.rest_s, t) }))
  return parts.join(' · ')
}

const WORDED = [120, 180, 240, 300]

/** Only the kind of workout and its length: "På tid", "AMRAP 12 min", "EMOM 10 min". */
export function formatTitle(f: WorkoutBlock, rows: readonly FormatRow[], t: T): string {
  if (f.format === 'for_time') return t('workouts:wod.forTime')
  if (f.format === 'amrap') {
    const time = fmtLength(f.duration_s ?? 0, t)
    return (f.windows ?? 1) > 1 ? t('workouts:wod.amrapTimes', { n: f.windows, time }) : t('workouts:wod.amrap', { time })
  }
  const every = f.every_s ?? 60
  const starts = startsOf(f, rows)
  // the resting minutes count: three stations and a minute of rest, six times, is "EMOM 24"
  if (every === 60) return t('workouts:wod.emom', { time: fmtLength(60 * starts + (f.rest_s ?? 0) * plannedRounds(rows), t) })
  // "varannan minut" has its own words up to five minutes; anything else is said with its length
  return WORDED.includes(every) ? t(`workouts:wod.every${every}`, { count: starts }) : t('workouts:wod.every', { time: fmtLength(every, t), count: starts })
}

/** "10-9-8 … 1": a long ladder keeps its start and its end. */
function ladder(values: string[], glue: string): string {
  return values.length > 6 ? `${values.slice(0, 3).join(glue)} … ${values[values.length - 1]}` : values.join(glue)
}

/** What one row asks for in a round: `{ target: "21-15-9", load: "43/30 kg" }`, `{ target: "400 m", load: null }` — and `effort` when it has one: "RPE 8 · tempo 3-1-1-0". */
export function rowAsk(p: Prescription, t: T, variant: Variant | null = null): { target: string; load: string | null; effort?: string } {
  const sets = (p.sets ?? []).map((s) => setForVariant(s, variant))
  if (sets.length === 0) return { target: '', load: null }
  const targets = sets.map((s) => fmtTarget(s, t))
  const loads = sets.map((s) => (s.load.kind === 'bodyweight' ? null : fmtSetLoad(s, t)))
  const same = (list: Array<string | null>) => list.every((x) => x === list[0])
  const plainReps = sets.every((s) => s.reps !== undefined && !s.max && Object.keys(s.women ?? {}).every((k) => k === 'kg')) // "21/15" is a pair of reps, two bars are not
  const effort = effortParts(p, t, (values) => ladder(values, '/')).join(' · ')
  return {
    target: same(targets) ? targets[0] : ladder(targets, plainReps ? '-' : ' · '),
    load: same(loads) ? loads[0] : ladder(loads.map((l) => l ?? '–'), ' → '),
    ...(effort ? { effort } : {}),
  }
}

/** The steps the person is on: the clock's phase, and in an AMRAP the rung of the ladder (a buy-in only before the first round, a finisher only after the last). */
export function stepsInHand(block: CoachBlock, steps: readonly CoachStep[], rows: readonly SnapshotRow[], phaseSteps: readonly number[], roundsDone: number): CoachStep[] {
  const mine = phaseSteps.map((i) => steps[i]).filter(Boolean)
  if (block.format?.format !== 'amrap') return mine
  const once = new Map(rows.map((r) => [r.position, r.prescription.once ?? null]))
  const body = mine.filter((s) => !once.get(s.position))
  const rungs = Math.max(1, ...body.map((s) => s.round ?? 1))
  if (block.rounds !== null && roundsDone >= block.rounds) return mine.filter((s) => once.get(s.position) === 'end')
  const rung = (roundsDone % rungs) + 1
  return [
    ...(roundsDone === 0 ? mine.filter((s) => once.get(s.position) === 'start') : []),
    ...body.filter((s) => (s.round ?? 1) === rung),
    // one go through it that ends in "as many as possible": the whole of it is in hand
    ...(block.rounds !== null && block.rounds <= 1 ? mine.filter((s) => once.get(s.position) === 'end') : []),
  ]
}

const isOpenMax = (s: SetTarget): boolean => !!s.max && !(s.max === 'reps' && s.reps !== undefined)

/** An AMRAP whose score is an amount ("400 m löpning, sedan max kalorier"), not rounds. Mirrors server/session/block-result.ts scoredByAmount. */
export function scoredByAmount(format: WorkoutBlock, rows: readonly FormatRow[]): boolean {
  return format.format === 'amrap' && rows.some((r) => r.prescription.sets.some(isOpenMax))
}

/** The sets of a row that ask for as many as possible, and in what. */
export function maxKindOf(p: Prescription): NonNullable<SetTarget['max']> | null {
  return p.sets.find((s) => s.max)?.max ?? null
}

const sumOf = (v: number | Array<number | null>, count: number): number => (Array.isArray(v) ? v.reduce<number>((a, n) => a + (n ?? 0), 0) : v * count)

/** What the "as many as possible" sets came to together: "54 kcal". null without any. */
function amountText(format: WorkoutBlock, rows: ReadonlyArray<FormatRow & { position: number }>, r: BlockResult, t: T): string | null {
  const totals = new Map<string, number>()
  for (const row of rows) {
    const kind = maxKindOf(row.prescription)
    const v = r.amounts?.[String(row.position)]
    if (!kind || v === undefined) continue
    totals.set(kind, (totals.get(kind) ?? 0) + sumOf(v, row.prescription.sets.length * (format.windows ?? 1)))
  }
  return totals.size === 0 ? null : [...totals].map(([kind, n]) => amountOf(kind as NonNullable<SetTarget['max']>, n, t)).join(' + ')
}

export function amountOf(kind: NonNullable<SetTarget['max']>, n: number, t: T): string {
  return kind === 'calories' ? t('workouts:summary.calories', { n }) : kind === 'distance_m' ? t('workouts:summary.meters', { n }) : t('workouts:wod.reps', { count: n })
}

/** A clock face for a score: 754 → "12:34". */
export function fmtScoreTime(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = String(seconds % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

/** What a block came to: "12:34", "7 varv + 12 reps", "8 av 10 varv", "54 kcal" — with the version done ("· Rx"). */
export function resultLine(format: WorkoutBlock, rows: ReadonlyArray<FormatRow & { position: number }>, r: BlockResult, t: T): string {
  const planned = plannedRounds(rows)
  const amount = amountText(format, rows, r, t)
  const into = (r.reps ?? 0) > 0 ? t('workouts:wod.reps', { count: r.reps }) : null
  const roundsAndReps = [(r.rounds ?? 0) > 0 || !into ? t('workouts:wod.rounds', { count: r.rounds ?? 0 }) : null, into].filter(Boolean).join(' + ')
  let score: string
  if (format.format === 'for_time') {
    score = r.capped
      ? [t('workouts:wod.capped'), planned > 1 || into ? roundsAndReps : null].filter(Boolean).join(' · ')
      : fmtScoreTime(r.time_s ?? 0)
  } else if (format.format === 'amrap') {
    score = r.rounds === undefined ? amount ?? '' : [roundsAndReps, amount].filter(Boolean).join(' + ')
  } else {
    const done = r.rounds ?? planned
    score = [done >= planned ? t('workouts:wod.allRounds', { count: planned }) : t('workouts:wod.roundsOf', { n: done, total: planned }), amount].filter(Boolean).join(' · ')
  }
  return [score, r.level ? t(`workouts:wod.level.${r.level}`) : null].filter(Boolean).join(' · ')
}
