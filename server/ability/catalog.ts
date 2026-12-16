/**
 * The ability catalog (the owner's list 2026-12-16 §3): every ability described once — category,
 * kind (intensity = sets the intensity of a workout; guide = tells what to train; body), unit,
 * whether higher or lower is better, sides, how to test it and when to test again — with the
 * person's current value next to it.
 *
 * Where a value lives does not change (migration 20261217000001): storage 'ability' →
 * athlete_abilities (one current value, history by trigger); storage 'test' → ability_test_results
 * (every result kept; the current value is the newest per side).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAbilityRows } from './read.js'

export const ABILITY_CATEGORIES = ['strength', 'endurance', 'explosiveness', 'mobility', 'balance', 'coordination', 'body'] as const
export type AbilityCategory = (typeof ABILITY_CATEGORIES)[number]
export type Side = 'left' | 'right'

export interface CatalogText { name: string; instructions: string }

export interface CatalogRow {
  key: string
  category: AbilityCategory
  kind: 'intensity' | 'guide' | 'body'
  storage: 'ability' | 'test'
  unit: string
  better: 'higher' | 'lower'
  sided: boolean
  per_exercise: boolean
  is_standard: boolean
  min_value: number | string
  max_value: number | string
  decimals: number
  retest_weeks: number | null
  video_url: string | null
  texts: Record<string, CatalogText>
  sort: number
  created_by: string | null
}

export const CATALOG_COLUMNS = 'key, category, kind, storage, unit, better, sided, per_exercise, is_standard, min_value, max_value, decimals, retest_weeks, video_url, texts, sort, created_by'

/** The current value of one ability: one number, or one per side. */
export interface CurrentValueDto {
  value: number | null
  left: number | null
  right: number | null
  /** The day of the newest value (of either side). */
  measured_on: string | null
  /** measured_on + retest_weeks — null without a value or without an interval. */
  retest_due_on: string | null
}

export interface CatalogEntryDto {
  key: string
  category: AbilityCategory
  kind: CatalogRow['kind']
  storage: CatalogRow['storage']
  unit: string
  better: CatalogRow['better']
  sided: boolean
  /** one_rm_kg: one value per exercise (read them from GET /abilities). */
  per_exercise: boolean
  /** One of the ~30 minute standard tests everybody is offered. */
  is_standard: boolean
  min: number
  max: number
  decimals: number
  retest_weeks: number | null
  video_url: string | null
  /** { "<language>": { name, instructions } } — Swedish is the original; pick the reader's, else English, else Swedish. */
  texts: Record<string, CatalogText>
  /** true for a test this account added (for a requirement profile of its own). */
  own: boolean
  /** null when never measured (never zero), and for per-exercise abilities. */
  current: CurrentValueDto | null
}

export function toNumber(v: number | string): number {
  return typeof v === 'number' ? v : Number(v)
}

export function addWeeks(isoDate: string, weeks: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + weeks * 7)
  return d.toISOString().slice(0, 10)
}

/** The catalog rows a person may see: the system's and their own. null on a DB error. */
export async function readCatalogRows(supabase: SupabaseClient, userId: string | null): Promise<CatalogRow[] | null> {
  let query = supabase.from('ability_catalog').select(CATALOG_COLUMNS).is('deleted_at', null)
  query = userId ? query.or(`created_by.is.null,created_by.eq.${userId}`) : query.is('created_by', null)
  const { data, error } = await query.order('sort').order('key')
  if (error) {
    console.error('[ability] catalog read failed', error.message)
    return null
  }
  return (data ?? []) as unknown as CatalogRow[]
}

export async function readCatalogRow(supabase: SupabaseClient, key: string, userId: string | null): Promise<CatalogRow | null | undefined> {
  const rows = await readCatalogRows(supabase, userId)
  if (!rows) return undefined
  return rows.find((r) => r.key === key) ?? null
}

interface ResultRow { ability_key: string; side: Side | null; value: number | string; tested_on: string }

/** The newest result per (ability, side) of a person. null on a DB error. */
export async function readLatestResults(supabase: SupabaseClient, orgId: string, userId: string): Promise<Map<string, CurrentValueDto> | null> {
  const { data, error } = await supabase
    .from('ability_test_results')
    .select('ability_key, side, value, tested_on, created_at')
    .eq('org_id', orgId).eq('user_id', userId).is('deleted_at', null)
    .order('tested_on', { ascending: false }).order('created_at', { ascending: false })
    .limit(2000)
  if (error) {
    console.error('[ability] test results read failed', error.message)
    return null
  }
  const out = new Map<string, CurrentValueDto>()
  for (const r of (data ?? []) as ResultRow[]) {
    const cur = out.get(r.ability_key) ?? { value: null, left: null, right: null, measured_on: null, retest_due_on: null }
    const v = toNumber(r.value)
    if (r.side === 'left') { if (cur.left === null) cur.left = v }
    else if (r.side === 'right') { if (cur.right === null) cur.right = v }
    else if (cur.value === null) cur.value = v
    if (!cur.measured_on || r.tested_on > cur.measured_on) cur.measured_on = r.tested_on
    out.set(r.ability_key, cur)
  }
  return out
}

/**
 * The value a requirement compares with: the number itself, or for a sided ability the WEAKER
 * side (a chain is as strong as its weakest link). null when nothing is measured.
 */
export function comparableValue(cur: CurrentValueDto | null | undefined, better: 'higher' | 'lower'): number | null {
  if (!cur) return null
  if (cur.value !== null) return cur.value
  const sides = [cur.left, cur.right].filter((v): v is number => v !== null)
  if (sides.length === 0) return null
  return better === 'higher' ? Math.min(...sides) : Math.max(...sides)
}

/** Every value the person has, keyed by ability (storage ability + test). null on a DB error. */
export async function readCurrentValues(supabase: SupabaseClient, orgId: string, userId: string): Promise<Map<string, CurrentValueDto> | null> {
  const [rows, results] = await Promise.all([readAbilityRows(supabase, orgId, userId), readLatestResults(supabase, orgId, userId)])
  if (!rows || !results) return null
  const out = new Map(results)
  for (const r of rows) {
    if (r.metric === 'one_rm_kg') continue
    out.set(r.metric, { value: toNumber(r.value), left: null, right: null, measured_on: r.measured_on ?? r.updated_at.slice(0, 10), retest_due_on: null })
  }
  return out
}

export function toCatalogEntry(row: CatalogRow, current: CurrentValueDto | null, userId: string | null): CatalogEntryDto {
  const withDue = current && row.retest_weeks && current.measured_on ? { ...current, retest_due_on: addWeeks(current.measured_on, row.retest_weeks) } : current
  return {
    key: row.key,
    category: row.category,
    kind: row.kind,
    storage: row.storage,
    unit: row.unit,
    better: row.better,
    sided: row.sided,
    per_exercise: row.per_exercise,
    is_standard: row.is_standard,
    min: toNumber(row.min_value),
    max: toNumber(row.max_value),
    decimals: row.decimals,
    retest_weeks: row.retest_weeks,
    video_url: row.video_url,
    texts: row.texts,
    own: !!userId && row.created_by === userId,
    current: row.per_exercise ? null : withDue ?? null,
  }
}

/** THE catalog read: every ability with the person's current value. null on a DB error. */
export async function readCatalog(supabase: SupabaseClient, orgId: string, userId: string): Promise<CatalogEntryDto[] | null> {
  const [rows, values] = await Promise.all([readCatalogRows(supabase, userId), readCurrentValues(supabase, orgId, userId)])
  if (!rows || !values) return null
  return rows.map((r) => toCatalogEntry(r, values.get(r.key) ?? null, userId))
}
