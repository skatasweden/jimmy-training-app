/**
 * The 1RM formulas (spec 2026-11-23 §4.1, Erik's list) — pure. A heavy set of several reps points
 * to the weight the person could lift once, without anybody having to try a real max.
 *
 *   epley      w × (1 + r / 30)        the one the system uses (learn.ts, percent_rm → kilos)
 *   brzycki    w × 36 / (37 − r)
 *   lombardi   w × r^0.10
 *   oconner    w × (1 + 0.025 r)
 *
 * Valid for 1–12 reps (above that every formula drifts). One rep IS the max: the weight itself.
 * Results are rounded to 0.5 kg.
 */
export const ONE_RM_FORMULAS = ['epley', 'brzycki', 'lombardi', 'oconner'] as const
export type OneRmFormula = (typeof ONE_RM_FORMULAS)[number]

export const ONE_RM_REPS_MAX = 12

/** The formula the system itself uses wherever it has to pick one. */
export const SYSTEM_FORMULA: OneRmFormula = 'epley'

function validSet(weightKg: number, reps: number): boolean {
  return Number.isFinite(weightKg) && weightKg > 0 && Number.isInteger(reps) && reps >= 1 && reps <= ONE_RM_REPS_MAX
}

export function roundToHalf(kg: number): number {
  return Math.round(kg * 2) / 2
}

/** The unrounded estimate — what learn.ts compares sets by. null for a set the formulas do not cover. */
export function oneRmRaw(weightKg: number, reps: number, formula: OneRmFormula = SYSTEM_FORMULA): number | null {
  if (!validSet(weightKg, reps)) return null
  if (reps === 1) return weightKg
  switch (formula) {
    case 'epley': return weightKg * (1 + reps / 30)
    case 'brzycki': return (weightKg * 36) / (37 - reps)
    case 'lombardi': return weightKg * reps ** 0.1
    case 'oconner': return weightKg * (1 + 0.025 * reps)
  }
}

/** Estimated 1RM in kg, rounded to 0.5 (one rep → the weight itself). null when weight ≤ 0 or reps outside 1–12. */
export function estimateOneRm(weightKg: number, reps: number, formula: OneRmFormula = SYSTEM_FORMULA): number | null {
  const raw = oneRmRaw(weightKg, reps, formula)
  if (raw === null) return null
  return reps === 1 ? raw : roundToHalf(raw)
}

/** The same set through every formula. null when the set is not covered. */
export function estimateAllFormulas(weightKg: number, reps: number): Record<OneRmFormula, number> | null {
  if (!validSet(weightKg, reps)) return null
  const out = {} as Record<OneRmFormula, number>
  for (const f of ONE_RM_FORMULAS) out[f] = estimateOneRm(weightKg, reps, f) as number
  return out
}

/**
 * The weight a person can lift `reps` times, from their 1RM — Epley turned around. Used when a
 * load says "% of 3RM" (`percent_rm` with `rm_reps: 3`) and only the 1RM is known. Unrounded.
 */
export function repMaxFromOneRm(oneRmKg: number, reps: number): number | null {
  if (!validSet(oneRmKg, reps)) return null
  return reps === 1 ? oneRmKg : oneRmKg / (1 + reps / 30)
}
