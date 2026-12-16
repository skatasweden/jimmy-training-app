/**
 * The names of everything in a person's space, in every language (2026-12-16): workouts,
 * programs and program days, id → { sv: <original>, en?, fi?, … }. Only rows that have a
 * translation are listed — anything missing shows its own name. Deleted rows are included, so a
 * session in the history still finds its workout's translation. The app reads it once per space
 * (`GET /api/names/:orgId`) and shows every name in the reader's language, wherever the name
 * comes from (a plan item, a session, a favourite) — the DTOs that only carry `{ id, name }`
 * need no change. Exercises have their own list (GET /api/exercises/names), shared by everybody.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanTranslations, ORIGINAL_LANGUAGE } from '../lib/translations.js'

export type NameMap = Record<string, Record<string, string>>
export interface SpaceNames { workouts: NameMap; programs: NameMap; days: NameMap }

function toMap(rows: Array<{ id: string; original: string | null; translations: unknown }>): NameMap {
  const out: NameMap = {}
  for (const r of rows) {
    const t = cleanTranslations(r.translations)
    if (Object.keys(t).length === 0) continue
    const names: Record<string, string> = r.original ? { [ORIGINAL_LANGUAGE]: r.original } : {}
    for (const [lang, v] of Object.entries(t)) names[lang] = v.name
    out[r.id] = names
  }
  return out
}

export async function readSpaceNames(supabase: SupabaseClient, orgId: string): Promise<SpaceNames | null> {
  const [w, p] = await Promise.all([
    supabase.from('workouts').select('id, name, translations').eq('org_id', orgId).limit(5000),
    supabase.from('programs').select('id, name, translations, days:program_days(id, label, translations)').eq('org_id', orgId).limit(1000),
  ])
  if (w.error || p.error) {
    console.error('[names] read failed', (w.error ?? p.error)?.message)
    return null
  }
  type DayRow = { id: string; label: string | null; translations: unknown }
  const programs = (p.data ?? []) as Array<{ id: string; name: string; translations: unknown; days: DayRow[] | null }>
  return {
    workouts: toMap(((w.data ?? []) as Array<{ id: string; name: string; translations: unknown }>).map((r) => ({ id: r.id, original: r.name, translations: r.translations }))),
    programs: toMap(programs.map((r) => ({ id: r.id, original: r.name, translations: r.translations }))),
    days: toMap(programs.flatMap((r) => r.days ?? []).map((d) => ({ id: d.id, original: d.label, translations: d.translations }))),
  }
}
