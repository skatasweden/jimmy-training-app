/**
 * Workout, program and day names in the language the app is shown in (lib/content-name.ts).
 * The space's name list is read once per space and kept in this module — like exercise names
 * (useExerciseName) — so any component can translate a name, with or without a query client.
 * After a workout or program is saved the editor calls `refreshContentNames(orgId)`.
 */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { apiJson } from '@/lib/api-client'
import { useParams } from 'react-router'
import { pickDescription, pickName, type SpaceNames, type Translations } from '@/lib/content-name'
import { useExerciseName } from '@/hooks/useExerciseName'

const store = new Map<string, SpaceNames>()
const loading = new Set<string>()
const listeners = new Set<() => void>()
let version = 0
const notify = () => { version++; listeners.forEach((l) => l()) }

function load(orgId: string) {
  if (!orgId || loading.has(orgId) || store.has(orgId)) return
  loading.add(orgId)
  apiJson<SpaceNames>(`/api/names/${orgId}`)
    .then((data) => { if (data && typeof data === 'object') store.set(orgId, { workouts: data.workouts ?? {}, programs: data.programs ?? {}, days: data.days ?? {} }) })
    .catch(() => { /* offline or not signed in: the original names are shown */ })
    .finally(() => { loading.delete(orgId); notify() })
}

/** Read the space's names again (after a workout or a program was saved). */
export function refreshContentNames(orgId: string | undefined) {
  if (!orgId) return
  store.delete(orgId)
  load(orgId)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

type Named = { id?: string | null; name: string; translations?: Translations } | null | undefined
type Day = { id?: string | null; label: string | null; translations?: Translations; program_day_id?: string | null } | null | undefined

export interface ContentNames {
  exercise: (ex: { id?: string | null; name: string } | null | undefined) => string
  workout: (w: Named) => string
  program: (p: Named) => string
  /** A day's (or a plan item's) label — null stays null. A plan item points at its day with `program_day_id`. */
  day: (d: Day) => string | null
  description: (text: string | null, translations: Translations | undefined) => string | null
}

export function useContentName(): ContentNames {
  const { i18n } = useTranslation()
  // The space is in the URL (/o/:orgId/*); outside it (e.g. /utforska) the originals and the
  // objects' own translations are used.
  const orgId = useParams().orgId ?? ''
  useSyncExternalStore(subscribe, () => version, () => 0)
  useEffect(() => { load(orgId) }, [orgId])
  const exercise = useExerciseName()
  const lang = i18n.resolvedLanguage ?? i18n.language
  const names = store.get(orgId)
  const workout = useCallback((w: Named) => (w ? pickName(w.name, w.translations, w.id ? names?.workouts[w.id] : undefined, lang) : ''), [names, lang])
  const program = useCallback((p: Named) => (p ? pickName(p.name, p.translations, p.id ? names?.programs[p.id] : undefined, lang) : ''), [names, lang])
  const day = useCallback((d: Day) => {
    if (!d?.label) return d?.label ?? null
    const id = d.program_day_id ?? d.id
    const listed = id ? names?.days[id] : undefined
    // a plan item may carry its own label: translate it only while it is still the day's label
    const sameText = !listed?.sv || listed.sv === d.label
    return pickName(d.label, d.translations, sameText ? listed : undefined, lang)
  }, [names, lang])
  const description = useCallback((text: string | null, translations: Translations | undefined) => pickDescription(text, translations, lang), [lang])
  return useMemo(() => ({ exercise, workout, program, day, description }), [exercise, workout, program, day, description])
}
