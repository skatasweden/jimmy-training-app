/**
 * Pure list helpers for the workout builder's rows (spec 2026-12-18 §7): where a new row lands,
 * moving a block, supersets as letters, swapping the exercise, removing with an undo. Every
 * function returns a new list (or the same list when nothing changes) — the editor hook saves it.
 */
import type { LoadType } from '@/hooks/useExercises'
import { effectiveSets, newDraft, type RowDraft } from './prescription'

type ExerciseRef = { id: string; name: string; load_type: LoadType }

/**
 * A new row with numbers in it, so it is a working row the moment it lands (2026-12-17 — a row
 * chosen from the library is not opened, so an empty one would only say what is missing):
 * 3 × 10 reps, 3 × 30 s or 3 × 400 m by load type, 60 s rest. The phone and the studio use it.
 */
export function starterDraft(ex: ExerciseRef): RowDraft {
  const d = newDraft(ex)
  const value = d.target_kind === 'time_s' ? '30' : d.target_kind === 'distance_m' ? '400' : d.target_kind === 'reps_range' ? '8' : '10'
  const max = d.target_kind === 'reps_range' ? '12' : ''
  return { ...d, rest_s: '60', sets: d.sets.map((s) => ({ ...s, value, max })) }
}

/** `add` right after the anchor row; an unknown or null anchor appends. */
export function insertAfter(drafts: RowDraft[], anchorKey: string | null, add: RowDraft[]): RowDraft[] {
  const i = anchorKey === null ? -1 : drafts.findIndex((d) => d.key === anchorKey)
  if (i < 0) return [...drafts, ...add]
  return [...drafts.slice(0, i + 1), ...add, ...drafts.slice(i + 1)]
}

/** The indices of `keys` in list order, or null when one of them is not in the list. */
function indicesOf(drafts: RowDraft[], keys: readonly string[]): number[] | null {
  const idx = keys.map((k) => drafts.findIndex((d) => d.key === k))
  if (idx.some((i) => i < 0)) return null
  return [...new Set(idx)].sort((a, b) => a - b)
}

/** The keys stand next to each other as one unbroken run (in any order given). */
export function isContiguous(drafts: RowDraft[], keys: readonly string[]): boolean {
  const idx = indicesOf(drafts, keys)
  if (!idx || idx.length === 0) return false
  return idx[idx.length - 1]! - idx[0]! + 1 === idx.length
}

/** A contiguous block one step up (-1) or down (1); the same list at an edge or when not contiguous. */
export function moveBlock(drafts: RowDraft[], keys: readonly string[], dir: -1 | 1): RowDraft[] {
  if (!isContiguous(drafts, keys)) return drafts
  const idx = indicesOf(drafts, keys)!
  const lo = idx[0]!
  const hi = idx[idx.length - 1]!
  if (dir === -1 ? lo === 0 : hi === drafts.length - 1) return drafts
  const next = [...drafts]
  if (dir === -1) {
    const [above] = next.splice(lo - 1, 1)
    next.splice(hi, 0, above!)
  } else {
    const [below] = next.splice(hi + 1, 1)
    next.splice(lo, 0, below!)
  }
  return next
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
const norm = (g: string | null | undefined) => (g ?? '').trim().toUpperCase()

/** Group name n (0-based) in spreadsheet order: A … Z, AA … AZ, BA … — letters only. */
function groupName(n: number): string {
  let out = ''
  for (let i = n + 1; i > 0; i = Math.floor((i - 1) / 26)) out = LETTERS[(i - 1) % 26]! + out
  return out
}

/**
 * The first of A, B … Z, AA, AB … no row uses (case-insensitive). Letters only, so the row label
 * ("AA1") never runs a group number into the row number (the column takes [A-Z0-9]{1,8}).
 */
export function nextFreeGroup(drafts: RowDraft[]): string {
  const used = new Set(drafts.map((d) => norm(d.superset_group)).filter(Boolean))
  for (let n = 0; ; n++) {
    const name = groupName(n)
    if (!used.has(name)) return name
  }
}

/** Groups left with a single row among `touched` lose their letter — a superset of one means nothing to the coach script. */
function clearLoneGroups(drafts: RowDraft[], touched: Set<string>): RowDraft[] {
  const counts = new Map<string, number>()
  for (const d of drafts) {
    const g = norm(d.superset_group)
    if (g) counts.set(g, (counts.get(g) ?? 0) + 1)
  }
  return drafts.map((d) => {
    const g = norm(d.superset_group)
    return g && touched.has(g) && counts.get(g) === 1 ? { ...d, superset_group: '' } : d
  })
}

/** ≥ 2 contiguous rows become one superset with the next free letter; anything else changes nothing. */
export function groupAsSuperset(drafts: RowDraft[], keys: readonly string[]): RowDraft[] {
  if (new Set(keys).size < 2 || !isContiguous(drafts, keys)) return drafts
  const letter = nextFreeGroup(drafts)
  const set = new Set(keys)
  const touched = new Set(drafts.filter((d) => set.has(d.key)).map((d) => norm(d.superset_group)).filter(Boolean))
  const next = drafts.map((d) => (set.has(d.key) ? { ...d, superset_group: letter } : d))
  return clearLoneGroups(next, touched)
}

/** "Dela upp": every group a selected row is in is cleared on ALL its rows. */
export function ungroup(drafts: RowDraft[], keys: readonly string[]): RowDraft[] {
  const set = new Set(keys)
  const touched = new Set(drafts.filter((d) => set.has(d.key)).map((d) => norm(d.superset_group)).filter(Boolean))
  if (touched.size === 0) return drafts
  return drafts.map((d) => (touched.has(norm(d.superset_group)) ? { ...d, superset_group: '' } : d))
}

/**
 * Another exercise on the same row: the row keeps its id, its letter, its tempo and notes. Of
 * the same load type it keeps its whole prescription; of another one (kilos make no sense for a
 * plank) it starts over from that type's starter numbers (`starterDraft`) — with the same number
 * of sets and the same rest, after each set and after the row.
 */
export function swapExercise(d: RowDraft, ex: ExerciseRef): RowDraft {
  const exercise = { name: ex.name, load_type: ex.load_type, deleted: false }
  if (!d.exercise || d.exercise.load_type === ex.load_type) return { ...d, exercise_id: ex.id, exercise }
  const starter = starterDraft(ex)
  const template = starter.sets[0]!
  const rests = effectiveSets(d).map((s) => s.rest)
  const count = Math.max(d.set_count, 1)
  const uniform = rests.every((r) => r === rests[0])
  const { raw: _raw, ...kept } = d
  return {
    ...kept,
    exercise_id: ex.id,
    exercise,
    target_kind: starter.target_kind,
    load_kind: starter.load_kind,
    rm_reps: starter.rm_reps,
    load_text: '',
    set_count: count,
    uniform,
    sets: Array.from({ length: count }, (_, i) => ({ ...template, rest: (uniform ? rests[0] : rests[i]) ?? '' })),
  }
}

/**
 * The rows without `keys`, and an undo that puts them back at their old indices — onto the list
 * as it is when undo runs (`current`, default `next`), so edits made meanwhile stay. A restored row
 * comes back without its server id: the structural save that followed the removal deleted it, so
 * it is inserted again as a new row.
 */
export function removeKeys(drafts: RowDraft[], keys: readonly string[]): { next: RowDraft[]; undo: (current?: RowDraft[]) => RowDraft[] } {
  const set = new Set(keys)
  const removed = drafts.flatMap((d, index) => (set.has(d.key) ? [{ index, draft: d }] : []))
  const next = drafts.filter((d) => !set.has(d.key))
  const undo = (current: RowDraft[] = next) => {
    const out = current.filter((d) => !set.has(d.key))
    for (const { index, draft } of removed) {
      const { id: _id, ...fresh } = draft
      out.splice(Math.min(index, out.length), 0, fresh)
    }
    return out
  }
  return { next, undo }
}
