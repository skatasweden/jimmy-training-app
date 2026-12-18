import { EQUIPMENT, type Equipment, type Exercise } from '@/hooks/useExercises'
import type { CoachScript } from '@/hooks/useSessions'
import type { Workout } from '@/hooks/useWorkouts'
import type { RowDraft } from '@/lib/prescription'

/**
 * Display-only views of the server's coach script for the studio's outline (spec 2026-12-18 §6.1).
 * Nothing here decides how a workout runs: the order, clocks and warnings are the server's
 * (`server/coach/script.ts`); these only point them at the rows on screen and format them.
 */

/** Each coach warning, pointed at the draft it is about: position → server row → its id → the draft with that id. */
export function warningsByKey(workout: Workout, drafts: RowDraft[]): Array<{ key: string; code: string; exercise: string }> {
  const out: Array<{ key: string; code: string; exercise: string }> = []
  for (const w of workout.coach.warnings) {
    const row = workout.rows.find((r) => r.position === w.position)
    const draft = row ? drafts.find((d) => d.id === row.id) : undefined
    if (draft) out.push({ key: draft.key, code: w.code, exercise: w.exercise })
  }
  return out
}

/** "ca 52 min · 24 set · 6 övningar · varav 12 min arbete" as numbers. */
export function totalsView(coach: CoachScript, rowCount: number) {
  const { estimated_s, steps, work_s } = coach.totals
  return {
    minutes: estimated_s > 0 ? Math.max(1, Math.round(estimated_s / 60)) : 0,
    sets: steps,
    exercises: rowCount,
    workMinutes: Math.round(work_s / 60),
  }
}

/** What the workout needs, from the rows' exercises: distinct, in EQUIPMENT order; bodyweight only when nothing else is needed. */
export function equipmentOf(drafts: RowDraft[], exercises: Exercise[]): Equipment[] {
  const byId = new Map(exercises.map((e) => [e.id, e]))
  const used = new Set<Equipment>()
  for (const d of drafts) for (const e of byId.get(d.exercise_id)?.equipment ?? []) used.add(e)
  const list = EQUIPMENT.filter((e) => used.has(e))
  return list.length > 1 ? list.filter((e) => e !== 'bodyweight') : list
}
