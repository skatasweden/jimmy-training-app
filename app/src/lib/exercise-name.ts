/** id → { language code → name } (GET /api/exercises/:orgId/names). `sv` is the original. */
export type ExerciseNames = Record<string, Record<string, string>>

/** The language a missing translation falls back to, before the Swedish original. */
const FALLBACK = 'en'

/** The exercise's name in `lang`: the translation → English → the original name. Pure, never empty. */
export function pickExerciseName(names: ExerciseNames | undefined, ex: { id?: string | null; name: string } | null | undefined, lang: string): string {
  if (!ex) return '—'
  const own = ex.id ? names?.[ex.id] : undefined
  return own?.[lang] || own?.[FALLBACK] || ex.name || own?.sv || '—'
}
