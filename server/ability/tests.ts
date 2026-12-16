/**
 * Tests (the owner's list 2026-12-16 §4): a test is its own thing, done the same way every time,
 * kept with date, side and history — never a side effect of training. THE engine for every path
 * (the app, /api/v1, MCP).
 *
 *   recordTest       one result (or a left and a right). An ability stored in athlete_abilities
 *                    (max HR, FTP, a lift's max, …) is written through the ability engine as an
 *                    entered value — a test is the person's own number, so it needs no approval
 *                    and it weighs more than anything the logs suggest.
 *   listTests        every result of one test (or all), newest first — the development.
 *   removeTest / restoreTest   soft delete and its undo.
 *   createOwnTest    a test of the person's own (for a requirement profile — e.g. a sport-specific
 *                    one), private to them.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { ABILITY_CATEGORIES, readCatalog, readCatalogRow, toCatalogEntry, toNumber, type CatalogEntryDto, type CatalogRow, type Side } from './catalog.js'
import { setExerciseMax, setMetric } from './write.js'

export interface TestResultDto {
  id: string
  ability_key: string
  side: Side | null
  value: number
  tested_on: string
  note: string | null
  created_at: string
}

type Failure = { ok: false; status: 400 | 404 | 409 | 500; error: string; message?: string }
export type TestResult<T> = { ok: true; value: T } | Failure

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const RESULT_COLUMNS = 'id, ability_key, side, value, tested_on, note, created_at'

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function round(n: number, decimals: number): number {
  const f = 10 ** decimals
  return Math.round(n * f) / f
}

function toDto(r: { id: string; ability_key: string; side: Side | null; value: number | string; tested_on: string; note: string | null; created_at: string }): TestResultDto {
  return { id: r.id, ability_key: r.ability_key, side: r.side, value: toNumber(r.value), tested_on: r.tested_on, note: r.note, created_at: r.created_at }
}

/** A value inside the ability's range, rounded to its decimals — or the reason it is not. */
function checkValue(row: CatalogRow, raw: unknown, what: string): { ok: true; value: number } | Failure {
  const min = toNumber(row.min_value)
  const max = toNumber(row.max_value)
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return { ok: false, status: 400, error: 'invalid_value', message: `${what} must be a number in ${row.unit} between ${min} and ${max}.` }
  }
  const v = round(raw, row.decimals)
  if (v < min || v > max) {
    return { ok: false, status: 400, error: 'invalid_value', message: `${what} ${v} ${row.unit} is outside ${min}–${max} ${row.unit}. Check the unit and the number.` }
  }
  return { ok: true, value: v }
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

/**
 * Record a test. Body: `{ ability, value }` or, for a sided test, `{ ability, left?, right? }`
 * (at least one); optional `tested_on` (YYYY-MM-DD, default today), `note`, and for a lift's max
 * `exercise_id`. Answers the results written and the ability's fresh catalog entry.
 */
export async function recordTest(
  supabase: SupabaseClient, orgId: string, userId: string, body: unknown,
): Promise<TestResult<{ results: TestResultDto[]; entry: CatalogEntryDto | null }>> {
  if (!isObject(body)) return { ok: false, status: 400, error: 'invalid_body', message: 'Send a JSON object: { "ability": "<key>", "value": <number> } (or "left"/"right" for a test done on both sides).' }
  const key = body.ability
  if (typeof key !== 'string') return { ok: false, status: 400, error: 'invalid_ability', message: 'ability is the key of a catalog entry, e.g. "vertical_jump_cm" — GET the catalog for the list.' }
  const row = await readCatalogRow(supabase, key, userId)
  if (row === undefined) return { ok: false, status: 500, error: 'read_failed' }
  if (row === null) return { ok: false, status: 404, error: 'unknown_ability', message: `No ability "${key}". GET the catalog for the list of keys.` }

  const testedOn = body.tested_on === undefined || body.tested_on === null ? today() : body.tested_on
  if (typeof testedOn !== 'string' || !ISO_DATE.test(testedOn) || testedOn > today()) {
    return { ok: false, status: 400, error: 'invalid_tested_on', message: 'tested_on is a day (YYYY-MM-DD), today or earlier.' }
  }
  const note = body.note === undefined || body.note === null ? null : body.note
  if (note !== null && (typeof note !== 'string' || note.length > 280)) return { ok: false, status: 400, error: 'invalid_note', message: 'note is text of at most 280 characters.' }

  // Abilities that live in athlete_abilities: the test IS the entered value.
  if (row.storage === 'ability') {
    if (row.sided) return { ok: false, status: 500, error: 'catalog_inconsistent' }
    const v = checkValue(row, body.value, 'value')
    if (!v.ok) return v
    if (row.per_exercise) {
      // a live exercise of the shared list (the same rule as requireBoundObject on the max route)
      const exId = typeof body.exercise_id === 'string' ? body.exercise_id : ''
      const { data: ex } = UUID_RE.test(exId)
        ? await supabase.from('exercises').select('id').eq('id', exId).is('org_id', null).is('deleted_at', null).maybeSingle()
        : { data: null }
      if (!ex) return { ok: false, status: 400, error: 'invalid_exercise_id', message: 'A lift\'s max needs exercise_id — the id of a live exercise (search the exercise list).' }
    }
    const write = row.per_exercise
      ? (typeof body.exercise_id === 'string' && UUID_RE.test(body.exercise_id)
          ? await setExerciseMax(supabase, orgId, userId, body.exercise_id.toLowerCase(), { one_rm_kg: v.value, measured_on: testedOn, note })
          : null)
      : await setMetric(supabase, orgId, userId, key, { value: v.value, measured_on: testedOn, note })
    if (write === null) return { ok: false, status: 400, error: 'invalid_exercise_id', message: 'A lift\'s max needs exercise_id — the id of the exercise (search the exercise list).' }
    if (!write.ok) return { ok: false, status: write.status, error: write.error }
    const entry = row.per_exercise ? null : (await readCatalog(supabase, orgId, userId))?.find((e) => e.key === key) ?? null
    return { ok: true, value: { results: [], entry } }
  }

  const inserts: Array<{ side: Side | null; value: number }> = []
  if (row.sided) {
    for (const side of ['left', 'right'] as const) {
      if (body[side] === undefined || body[side] === null) continue
      const v = checkValue(row, body[side], side)
      if (!v.ok) return v
      inserts.push({ side, value: v.value })
    }
    if (inserts.length === 0) return { ok: false, status: 400, error: 'missing_side', message: `${key} is tested on each side: send "left" and/or "right".` }
  } else {
    if (body.left !== undefined || body.right !== undefined) return { ok: false, status: 400, error: 'not_sided', message: `${key} has no sides: send "value".` }
    const v = checkValue(row, body.value, 'value')
    if (!v.ok) return v
    inserts.push({ side: null, value: v.value })
  }

  const { data, error } = await supabase
    .from('ability_test_results')
    .insert(inserts.map((i) => ({ org_id: orgId, user_id: userId, ability_key: key, side: i.side, value: i.value, tested_on: testedOn, note })))
    .select(RESULT_COLUMNS)
  if (error) {
    console.error('[ability] test insert failed', error.message)
    return { ok: false, status: 500, error: 'write_failed' }
  }
  const catalog = await readCatalog(supabase, orgId, userId)
  return { ok: true, value: { results: (data ?? []).map((r) => toDto(r as never)), entry: catalog?.find((e) => e.key === key) ?? null } }
}

/** Every result (of one ability when `abilityKey` is given), newest first. */
export async function listTests(supabase: SupabaseClient, orgId: string, userId: string, abilityKey?: string | null): Promise<TestResult<TestResultDto[]>> {
  let query = supabase.from('ability_test_results').select(RESULT_COLUMNS).eq('org_id', orgId).eq('user_id', userId).is('deleted_at', null)
  if (abilityKey) query = query.eq('ability_key', abilityKey)
  const { data, error } = await query.order('tested_on', { ascending: false }).order('created_at', { ascending: false }).limit(1000)
  if (error) {
    console.error('[ability] test list failed', error.message)
    return { ok: false, status: 500, error: 'read_failed' }
  }
  return { ok: true, value: (data ?? []).map((r) => toDto(r as never)) }
}

async function setDeleted(supabase: SupabaseClient, orgId: string, userId: string, id: string, deleted: boolean): Promise<TestResult<TestResultDto>> {
  if (!UUID_RE.test(id)) return { ok: false, status: 404, error: 'not_found' }
  const { data, error } = await supabase
    .from('ability_test_results')
    .update({ deleted_at: deleted ? new Date().toISOString() : null })
    .eq('id', id).eq('org_id', orgId).eq('user_id', userId)
    .select(RESULT_COLUMNS)
    .maybeSingle()
  if (error) return { ok: false, status: 500, error: 'write_failed' }
  if (!data) return { ok: false, status: 404, error: 'not_found', message: 'No test result with that id in your account.' }
  return { ok: true, value: toDto(data as never) }
}

export const removeTest = (s: SupabaseClient, o: string, u: string, id: string) => setDeleted(s, o, u, id, true)
export const restoreTest = (s: SupabaseClient, o: string, u: string, id: string) => setDeleted(s, o, u, id, false)

const OWN_UNITS_MAX = 20

/**
 * A test of the person's own. Body: { name, instructions?, category, unit, better, sided?,
 * min, max, decimals? }. The key is made by the server ("own_" + 10 hex). Private to its maker.
 */
export async function createOwnTest(supabase: SupabaseClient, userId: string, body: unknown): Promise<TestResult<CatalogEntryDto>> {
  if (!isObject(body)) return { ok: false, status: 400, error: 'invalid_body' }
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name || name.length > 120) return { ok: false, status: 400, error: 'invalid_name', message: 'name is 1–120 characters.' }
  const instructions = typeof body.instructions === 'string' ? body.instructions.trim().slice(0, 2000) : ''
  const category = body.category
  if (typeof category !== 'string' || !(ABILITY_CATEGORIES as readonly string[]).includes(category) || category === 'body') {
    return { ok: false, status: 400, error: 'invalid_category', message: 'category is one of strength, endurance, explosiveness, mobility, balance, coordination.' }
  }
  const unit = typeof body.unit === 'string' ? body.unit.trim() : ''
  if (!unit || unit.length > OWN_UNITS_MAX) return { ok: false, status: 400, error: 'invalid_unit', message: 'unit is 1–20 characters, e.g. "cm", "s", "st".' }
  if (body.better !== 'higher' && body.better !== 'lower') return { ok: false, status: 400, error: 'invalid_better', message: 'better is "higher" or "lower".' }
  const min = body.min, max = body.max
  if (typeof min !== 'number' || typeof max !== 'number' || !Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
    return { ok: false, status: 400, error: 'invalid_range', message: 'min and max are numbers with min < max — the range a result must fall in.' }
  }
  const decimals = body.decimals === undefined ? 0 : body.decimals
  if (decimals !== 0 && decimals !== 1 && decimals !== 2) return { ok: false, status: 400, error: 'invalid_decimals', message: 'decimals is 0, 1 or 2.' }
  const key = `own_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`
  const row = {
    key, category, kind: 'guide', storage: 'test', unit, better: body.better, sided: body.sided === true,
    per_exercise: false, is_standard: false, min_value: min, max_value: max, decimals, retest_weeks: 10,
    texts: { sv: { name, instructions } }, sort: 900, created_by: userId,
  }
  const { error } = await supabase.from('ability_catalog').insert(row)
  if (error) {
    console.error('[ability] own test insert failed', error.message)
    return { ok: false, status: 500, error: 'write_failed' }
  }
  const fresh = await readCatalogRow(supabase, key, userId)
  if (!fresh) return { ok: false, status: 500, error: 'read_failed' }
  return { ok: true, value: toCatalogEntry(fresh, null, userId) }
}
