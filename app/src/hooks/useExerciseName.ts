/**
 * Exercise names in the language the app is shown in. The names of the whole shared list
 * (GET /api/exercises/names, id → { sv, en, fi … }) are read once and kept in this module, so a
 * name can be shown anywhere — in any component, with or without a query client — and changing
 * language re-renders with no new request. Missing a translation: English, then the original.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { apiJson } from '@/lib/api-client'
import { pickExerciseName, type ExerciseNames } from '@/lib/exercise-name'

let names: ExerciseNames | undefined
let loading = false
const listeners = new Set<() => void>()

function load() {
  if (loading || names) return
  loading = true
  apiJson<ExerciseNames>('/api/exercises/names')
    .then((data) => { names = data && typeof data === 'object' && !Array.isArray(data) ? data : {} })
    .catch(() => { /* not signed in, or offline: the original names are shown */ })
    .finally(() => { loading = false; listeners.forEach((l) => l()) })
}

/** Read the names again (after a translation or a new exercise was saved). */
export function refreshExerciseNames() {
  names = undefined
  load()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** `(exercise) → its name in the current language` — never empty. */
export function useExerciseName(): (ex: { id?: string | null; name: string } | null | undefined) => string {
  const { i18n } = useTranslation()
  const current = useSyncExternalStore(subscribe, () => names, () => undefined)
  useEffect(load, [])
  const lang = i18n.resolvedLanguage ?? i18n.language
  return useCallback((ex) => pickExerciseName(current, ex, lang), [current, lang])
}
