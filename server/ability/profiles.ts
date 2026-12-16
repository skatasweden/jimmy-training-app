/**
 * Requirement profiles (the owner's list 2026-12-16 §6): what a sport asks of the body, ability
 * by ability, per level (starter / recreational / competitive / elite) — and the person's gap to it.
 *
 *   system profiles   made by the app (Puckelpist, Klättring …); their targets are drafts until
 *                     reviewed ("Utkast – inte granskat"); read-only — copy one to change it
 *   own profiles      the person's own (or a copy), private; their own tests can be in them
 *
 * The gap is calculated on read, never stored:
 *   - the value compared is the APPROVED one (an entered max, a test result); a sided ability is
 *     compared on its weaker side; a lift with per_body_weight is the max / the body weight
 *   - "not tested" is never zero: such items are listed apart and never pull the score down
 *   - shortfall = how far the value is from the target, as a share of the target (of the
 *     ability's range when the target is 0); weighted by the item's weight 1–5
 *   - `focus` = the three biggest weighted gaps, biggest first
 * The profile measures physical prerequisites, not skill. The same engine answers the app,
 * /api/v1 and MCP.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { comparableValue, readCatalogRows, readCurrentValues, toNumber, type CatalogRow } from './catalog.js'
import { readAbilityRows } from './read.js'

export const LEVELS = ['starter', 'recreational', 'competitive', 'elite'] as const
export type Level = (typeof LEVELS)[number]
const SOURCES = ['research', 'coach', 'ai'] as const
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_ITEMS = 60

type Tr = Record<string, { name: string; description?: string }>
type Fail = { ok: false; status: 400 | 404 | 409 | 500; error: string; message?: string }
export type ProfileResult<T> = { ok: true; value: T } | Fail

interface ProfileRow {
  id: string
  kind: 'system' | 'user'
  owner_user_id: string | null
  name: string
  description: string | null
  translations: Tr
  status: 'draft' | 'approved'
  visibility: 'private' | 'followers' | 'public'
  copied_from: string | null
  level_names: Partial<Record<Level, string>> | null
  created_at: string
  updated_at: string
}

interface ItemRow {
  id: string
  ability_key: string
  exercise_id: string | null
  per_body_weight: boolean
  level: Level
  target_value: number | string | null
  weight: number
  source: (typeof SOURCES)[number]
  source_note: string | null
  sex: 'any' | 'female' | 'male'
  age_min: number | null
  age_max: number | null
  status: 'draft' | 'approved'
  sort: number
  exercises?: { id: string; name: string; translations: Tr | null } | Array<{ id: string; name: string; translations: Tr | null }> | null
}

const PROFILE_COLUMNS = 'id, kind, owner_user_id, name, description, translations, status, visibility, copied_from, level_names, created_at, updated_at'
const ITEM_COLUMNS = 'id, ability_key, exercise_id, per_body_weight, level, target_value, weight, source, source_note, sex, age_min, age_max, status, sort, exercises(id, name, translations)'

export interface ProfileSummaryDto {
  id: string
  kind: 'system' | 'user'
  /** true for your own (never styled like the app's own profiles). */
  own: boolean
  name: string
  description: string | null
  translations: Tr
  /** draft = the targets are not reviewed yet. */
  status: 'draft' | 'approved'
  copied_from: string | null
  /** The levels the profile has targets for. */
  levels: Level[]
  /** The profile's own names of its levels (a climbing grade band, "V0–V2"); a missing one = the app's word. */
  level_names: Partial<Record<Level, string>>
  items: number
  updated_at: string
}

export interface ProfileItemDto {
  id: string
  ability_key: string
  exercise: { id: string; name: string; translations: Tr } | null
  per_body_weight: boolean
  level: Level
  target_value: number | null
  weight: number
  source: (typeof SOURCES)[number]
  source_note: string | null
  sex: 'any' | 'female' | 'male'
  age_min: number | null
  age_max: number | null
  status: 'draft' | 'approved'
}

export interface GapItemDto extends ProfileItemDto {
  unit: string
  better: 'higher' | 'lower'
  sided: boolean
  /** The value compared (weaker side; per body weight when asked). null = not tested. */
  value: number | null
  /** The day of that value. */
  measured_on: string | null
  status_vs_target: 'met' | 'gap' | 'not_tested' | 'no_target'
  /** 0 when met; how far from the target as a share (0.25 = 25 % short). null when not tested. */
  shortfall: number | null
  /** shortfall × weight — the order of `focus`. */
  weighted: number | null
}

export interface ProfileGapDto {
  profile: ProfileSummaryDto
  level: Level
  items: GapItemDto[]
  /** The three biggest weighted gaps, biggest first (item ids). */
  focus: string[]
  /** Weighted share of the tested items that meet their target (0–1); null when nothing is tested. */
  met_share: number | null
  tested: number
  not_tested: number
  /** Always shown with the gap: the profile measures the body, not the skill. */
  note: 'physical_prerequisites_not_skill'
}

function one<T>(v: T | T[] | null | undefined): T | null {
  return Array.isArray(v) ? v[0] ?? null : v ?? null
}

function toItem(r: ItemRow): ProfileItemDto {
  const ex = one(r.exercises)
  return {
    id: r.id, ability_key: r.ability_key, exercise: ex ? { id: ex.id, name: ex.name, translations: ex.translations ?? {} } : null,
    per_body_weight: r.per_body_weight, level: r.level, target_value: r.target_value === null ? null : toNumber(r.target_value),
    weight: r.weight, source: r.source, source_note: r.source_note, sex: r.sex, age_min: r.age_min, age_max: r.age_max, status: r.status,
  }
}

function toSummary(p: ProfileRow, items: Array<{ level: Level }>, userId: string): ProfileSummaryDto {
  const levels = LEVELS.filter((l) => items.some((i) => i.level === l))
  return {
    id: p.id, kind: p.kind, own: p.owner_user_id === userId, name: p.name, description: p.description, translations: p.translations ?? {},
    status: p.status, copied_from: p.copied_from, levels, level_names: p.level_names ?? {}, items: items.length, updated_at: p.updated_at,
  }
}

/** The profiles a person may see: the system's, then their own. null on a DB error. */
export async function listProfiles(supabase: SupabaseClient, userId: string): Promise<ProfileSummaryDto[] | null> {
  const { data, error } = await supabase
    .from('requirement_profiles').select(`${PROFILE_COLUMNS}, requirement_profile_items(level)`)
    .is('deleted_at', null).or(`kind.eq.system,owner_user_id.eq.${userId}`)
    .order('kind').order('name')
  if (error) {
    console.error('[ability] profiles list failed', error.message)
    return null
  }
  return ((data ?? []) as unknown as Array<ProfileRow & { requirement_profile_items: Array<{ level: Level }> }>)
    .map((p) => toSummary(p, p.requirement_profile_items ?? [], userId))
}

async function readProfile(supabase: SupabaseClient, userId: string, id: string): Promise<{ row: ProfileRow; items: ItemRow[] } | null | undefined> {
  if (!UUID_RE.test(id)) return null
  const { data, error } = await supabase.from('requirement_profiles').select(PROFILE_COLUMNS).eq('id', id).is('deleted_at', null).maybeSingle()
  if (error) return undefined
  const row = data as ProfileRow | null
  if (!row || (row.kind !== 'system' && row.owner_user_id !== userId)) return null
  const items = await supabase.from('requirement_profile_items').select(ITEM_COLUMNS).eq('profile_id', id).order('sort').order('level')
  if (items.error) return undefined
  return { row, items: (items.data ?? []) as unknown as ItemRow[] }
}

/** One profile with every item (all levels). */
export async function getProfile(supabase: SupabaseClient, userId: string, id: string): Promise<ProfileResult<ProfileSummaryDto & { items_list: ProfileItemDto[] }>> {
  const p = await readProfile(supabase, userId, id)
  if (p === undefined) return { ok: false, status: 500, error: 'read_failed' }
  if (!p) return { ok: false, status: 404, error: 'not_found', message: 'No requirement profile with that id that you can see.' }
  return { ok: true, value: { ...toSummary(p.row, p.items, userId), items_list: p.items.map(toItem) } }
}

/** Pure: the shortfall of one value against its target (0 = met). */
export function shortfall(value: number, target: number, better: 'higher' | 'lower', range: { min: number; max: number }): number {
  const short = better === 'higher' ? target - value : value - target
  if (short <= 0) return 0
  const base = Math.abs(target) > 0 ? Math.abs(target) : Math.max(range.max - range.min, 1)
  return Math.round((short / base) * 1000) / 1000
}

/** The person's gap to a profile at one level (default: the lowest level the profile has). */
export async function profileGap(supabase: SupabaseClient, orgId: string, userId: string, id: string, levelRaw?: string | null): Promise<ProfileResult<ProfileGapDto>> {
  const p = await readProfile(supabase, userId, id)
  if (p === undefined) return { ok: false, status: 500, error: 'read_failed' }
  if (!p) return { ok: false, status: 404, error: 'not_found', message: 'No requirement profile with that id that you can see.' }
  const summary = toSummary(p.row, p.items, userId)
  if (levelRaw && !(LEVELS as readonly string[]).includes(levelRaw)) return { ok: false, status: 400, error: 'invalid_level', message: `level is one of ${summary.levels.join(', ') || LEVELS.join(', ')}.` }
  const level = (levelRaw as Level | null) ?? summary.levels[0] ?? 'recreational'

  const [catalog, values, abilityRows] = await Promise.all([readCatalogRows(supabase, userId), readCurrentValues(supabase, orgId, userId), readAbilityRows(supabase, orgId, userId)])
  if (!catalog || !values || !abilityRows) return { ok: false, status: 500, error: 'read_failed' }
  const byKey = new Map<string, CatalogRow>(catalog.map((c) => [c.key, c]))
  const maxes = new Map(abilityRows.filter((r) => r.metric === 'one_rm_kg' && r.exercise_id).map((r) => [r.exercise_id as string, { value: Number(r.value), on: r.measured_on ?? r.updated_at.slice(0, 10) }]))
  const bodyWeight = values.get('body_weight_kg')?.value ?? null

  const items: GapItemDto[] = []
  for (const raw of p.items.filter((i) => i.level === level)) {
    const item = toItem(raw)
    const cat = byKey.get(item.ability_key)
    if (!cat) continue
    let value: number | null = null
    let measuredOn: string | null = null
    if (item.ability_key === 'one_rm_kg') {
      const m = item.exercise ? maxes.get(item.exercise.id) : undefined
      if (m) {
        value = item.per_body_weight ? (bodyWeight ? Math.round((m.value / bodyWeight) * 100) / 100 : null) : m.value
        measuredOn = m.on
      }
    } else {
      const cur = values.get(item.ability_key)
      value = comparableValue(cur, cat.better)
      measuredOn = cur?.measured_on ?? null
    }
    const range = { min: toNumber(cat.min_value), max: toNumber(cat.max_value) }
    const sf = value === null || item.target_value === null ? null : shortfall(value, item.target_value, cat.better, item.per_body_weight ? { min: 0, max: 3 } : range)
    items.push({
      ...item,
      unit: item.per_body_weight ? '× BW' : cat.unit, better: cat.better, sided: cat.sided,
      value, measured_on: measuredOn,
      status_vs_target: item.target_value === null ? 'no_target' : value === null ? 'not_tested' : sf === 0 ? 'met' : 'gap',
      shortfall: sf, weighted: sf === null ? null : Math.round(sf * item.weight * 1000) / 1000,
    })
  }
  const tested = items.filter((i) => i.shortfall !== null)
  const totalWeight = tested.reduce((n, i) => n + i.weight, 0)
  const metWeight = tested.filter((i) => i.shortfall === 0).reduce((n, i) => n + i.weight, 0)
  const focus = tested.filter((i) => (i.weighted ?? 0) > 0).sort((a, b) => (b.weighted ?? 0) - (a.weighted ?? 0)).slice(0, 3).map((i) => i.id)
  return {
    ok: true,
    value: {
      profile: summary, level, items, focus,
      met_share: totalWeight > 0 ? Math.round((metWeight / totalWeight) * 100) / 100 : null,
      tested: tested.length, not_tested: items.filter((i) => i.status_vs_target === 'not_tested').length,
      note: 'physical_prerequisites_not_skill',
    },
  }
}

// ── writes: own profiles only ────────────────────────────────────────────────

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function normalizeMeta(body: Record<string, unknown>, partial: boolean): { ok: true; value: Record<string, unknown> } | Fail {
  const out: Record<string, unknown> = {}
  if ('name' in body || !partial) {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name || name.length > 120) return { ok: false, status: 400, error: 'invalid_name', message: 'name is 1–120 characters.' }
    out.name = name
  }
  if ('description' in body) {
    if (body.description !== null && (typeof body.description !== 'string' || body.description.length > 2000)) return { ok: false, status: 400, error: 'invalid_description', message: 'description is text of at most 2000 characters, or null.' }
    out.description = typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null
  }
  if ('translations' in body) {
    const t = body.translations
    if (!isObject(t) || Object.entries(t).some(([k, v]) => !/^[a-z]{2,3}$/.test(k) || k === 'sv' || !isObject(v) || typeof v.name !== 'string' || !v.name.trim())) {
      return { ok: false, status: 400, error: 'invalid_translations', message: 'translations is { "<language>": { name, description? } } for languages other than sv (the name itself is the Swedish original).' }
    }
    out.translations = t
  }
  if ('level_names' in body) {
    const n = body.level_names
    if (!isObject(n) || Object.entries(n).some(([k, v]) => !(LEVELS as readonly string[]).includes(k) || typeof v !== 'string' || !v.trim() || v.length > 24)) {
      return { ok: false, status: 400, error: 'invalid_level_names', message: `level_names is { "<level>": "<name of at most 24 characters>" } for the levels ${LEVELS.join(', ')}.` }
    }
    out.level_names = Object.fromEntries(Object.entries(n).map(([k, v]) => [k, (v as string).trim()]))
  }
  if ('status' in body) {
    if (body.status !== 'draft' && body.status !== 'approved') return { ok: false, status: 400, error: 'invalid_status', message: 'status is "draft" or "approved".' }
    out.status = body.status
  }
  return { ok: true, value: out }
}

/** Items: [{ ability_key, exercise_id?, per_body_weight?, level, target_value, weight?, source?, source_note?, sex?, age_min?, age_max? }]. */
async function normalizeItems(supabase: SupabaseClient, userId: string, raw: unknown): Promise<{ ok: true; value: Array<Record<string, unknown>> } | Fail> {
  if (!Array.isArray(raw) || raw.length > MAX_ITEMS) return { ok: false, status: 400, error: 'invalid_items', message: `items is a list of at most ${MAX_ITEMS} targets.` }
  const catalog = await readCatalogRows(supabase, userId)
  if (!catalog) return { ok: false, status: 500, error: 'read_failed' }
  const keys = new Map(catalog.map((c) => [c.key, c]))
  const out: Array<Record<string, unknown>> = []
  for (const [i, it] of raw.entries()) {
    const at = `items[${i}]`
    if (!isObject(it)) return { ok: false, status: 400, error: 'invalid_items', message: `${at} is an object.` }
    const cat = typeof it.ability_key === 'string' ? keys.get(it.ability_key) : undefined
    if (!cat || cat.key === 'body_weight_kg') return { ok: false, status: 400, error: 'invalid_ability_key', message: `${at}.ability_key is a key of the catalog (GET the catalog), not body_weight_kg.` }
    const isLift = cat.key === 'one_rm_kg'
    const exerciseId = it.exercise_id ?? null
    if (isLift !== (typeof exerciseId === 'string' && UUID_RE.test(exerciseId))) return { ok: false, status: 400, error: 'invalid_exercise_id', message: `${at}: one_rm_kg needs exercise_id (a lift); any other ability has none.` }
    const perBw = it.per_body_weight === true
    if (perBw && !isLift) return { ok: false, status: 400, error: 'invalid_per_body_weight', message: `${at}: per_body_weight is for one_rm_kg only (target 1.5 = 1.5 × body weight).` }
    if (typeof it.level !== 'string' || !(LEVELS as readonly string[]).includes(it.level)) return { ok: false, status: 400, error: 'invalid_level', message: `${at}.level is starter, recreational, competitive or elite.` }
    const target = it.target_value
    if (target !== null && (typeof target !== 'number' || !Number.isFinite(target) || Math.abs(target) > 99_999_999)) return { ok: false, status: 400, error: 'invalid_target', message: `${at}.target_value is a number in ${perBw ? '× body weight' : cat.unit}, or null.` }
    const weight = it.weight === undefined ? 3 : it.weight
    if (typeof weight !== 'number' || !Number.isInteger(weight) || weight < 1 || weight > 5) return { ok: false, status: 400, error: 'invalid_weight', message: `${at}.weight is 1–5 (how much it matters).` }
    const source = it.source === undefined ? 'coach' : it.source
    if (typeof source !== 'string' || !(SOURCES as readonly string[]).includes(source)) return { ok: false, status: 400, error: 'invalid_source', message: `${at}.source is research, coach or ai.` }
    const note = it.source_note ?? null
    if (note !== null && (typeof note !== 'string' || note.length > 500)) return { ok: false, status: 400, error: 'invalid_source_note', message: `${at}.source_note is text of at most 500 characters.` }
    const sex = it.sex === undefined ? 'any' : it.sex
    if (sex !== 'any' && sex !== 'female' && sex !== 'male') return { ok: false, status: 400, error: 'invalid_sex', message: `${at}.sex is any, female or male.` }
    const age = (v: unknown) => v === undefined || v === null ? null : typeof v === 'number' && Number.isInteger(v) && v >= 5 && v <= 100 ? v : NaN
    const ageMin = age(it.age_min), ageMax = age(it.age_max)
    if (Number.isNaN(ageMin) || Number.isNaN(ageMax)) return { ok: false, status: 400, error: 'invalid_age', message: `${at}.age_min / age_max are whole years 5–100.` }
    out.push({ ability_key: cat.key, exercise_id: isLift ? (exerciseId as string).toLowerCase() : null, per_body_weight: perBw, level: it.level, target_value: target, weight, source, source_note: note, sex, age_min: ageMin, age_max: ageMax, status: it.status === 'approved' ? 'approved' : 'draft', sort: i })
  }
  return { ok: true, value: out }
}

async function ownRow(supabase: SupabaseClient, userId: string, id: string): Promise<ProfileRow | null | undefined> {
  if (!UUID_RE.test(id)) return null
  const { data, error } = await supabase.from('requirement_profiles').select(PROFILE_COLUMNS).eq('id', id).eq('owner_user_id', userId).eq('kind', 'user').is('deleted_at', null).maybeSingle()
  if (error) return undefined
  return (data as ProfileRow | null) ?? null
}

async function replaceItems(supabase: SupabaseClient, profileId: string, items: Array<Record<string, unknown>>): Promise<boolean> {
  const del = await supabase.from('requirement_profile_items').delete().eq('profile_id', profileId)
  if (del.error) return false
  if (items.length === 0) return true
  const ins = await supabase.from('requirement_profile_items').insert(items.map((i) => ({ ...i, profile_id: profileId })))
  if (ins.error) console.error('[ability] profile items insert failed', ins.error.message)
  return !ins.error
}

/** Create an own profile: { name, description?, translations?, items? }. */
export async function createProfile(supabase: SupabaseClient, orgId: string, userId: string, body: unknown): Promise<ProfileResult<ProfileSummaryDto & { items_list: ProfileItemDto[] }>> {
  if (!isObject(body)) return { ok: false, status: 400, error: 'invalid_body', message: 'Send { "name": "…", "items"?: [ … ] }.' }
  const meta = normalizeMeta(body, false)
  if (!meta.ok) return meta
  const items = body.items === undefined ? { ok: true as const, value: [] } : await normalizeItems(supabase, userId, body.items)
  if (!items.ok) return items
  const { data, error } = await supabase.from('requirement_profiles').insert({ ...meta.value, kind: 'user', org_id: orgId, owner_user_id: userId }).select('id').single()
  if (error || !data) return { ok: false, status: 500, error: 'write_failed' }
  if (!(await replaceItems(supabase, (data as { id: string }).id, items.value))) return { ok: false, status: 500, error: 'write_failed' }
  const out = await getProfile(supabase, userId, (data as { id: string }).id)
  return out.ok ? { ok: true, value: out.value } : out
}

/** Change an own profile's name, description, translations or status. */
export async function updateProfile(supabase: SupabaseClient, userId: string, id: string, body: unknown): Promise<ProfileResult<ProfileSummaryDto & { items_list: ProfileItemDto[] }>> {
  const row = await ownRow(supabase, userId, id)
  if (row === undefined) return { ok: false, status: 500, error: 'read_failed' }
  if (!row) return { ok: false, status: 404, error: 'not_found', message: 'No profile of yours with that id (the app\'s own profiles cannot be changed — copy one first).' }
  if (!isObject(body)) return { ok: false, status: 400, error: 'invalid_body' }
  const meta = normalizeMeta(body, true)
  if (!meta.ok) return meta
  if (Object.keys(meta.value).length === 0) return { ok: false, status: 400, error: 'no_valid_fields', message: 'Send name, description, translations and/or status.' }
  const { error } = await supabase.from('requirement_profiles').update(meta.value).eq('id', id)
  if (error) return { ok: false, status: 500, error: 'write_failed' }
  return getProfile(supabase, userId, id)
}

/** Replace every item of an own profile: { items: [...] }. */
export async function setProfileItems(supabase: SupabaseClient, userId: string, id: string, body: unknown): Promise<ProfileResult<ProfileSummaryDto & { items_list: ProfileItemDto[] }>> {
  const row = await ownRow(supabase, userId, id)
  if (row === undefined) return { ok: false, status: 500, error: 'read_failed' }
  if (!row) return { ok: false, status: 404, error: 'not_found', message: 'No profile of yours with that id (copy an app profile first to change it).' }
  const items = await normalizeItems(supabase, userId, isObject(body) ? body.items : undefined)
  if (!items.ok) return items
  if (!(await replaceItems(supabase, id, items.value))) return { ok: false, status: 500, error: 'write_failed' }
  await supabase.from('requirement_profiles').update({ updated_at: new Date().toISOString() }).eq('id', id)
  return getProfile(supabase, userId, id)
}

/** Copy a profile (an app profile or your own) into a new own profile, items and all. */
export async function copyProfile(supabase: SupabaseClient, orgId: string, userId: string, id: string): Promise<ProfileResult<ProfileSummaryDto & { items_list: ProfileItemDto[] }>> {
  const p = await readProfile(supabase, userId, id)
  if (p === undefined) return { ok: false, status: 500, error: 'read_failed' }
  if (!p) return { ok: false, status: 404, error: 'not_found' }
  const { data, error } = await supabase.from('requirement_profiles').insert({
    kind: 'user', org_id: orgId, owner_user_id: userId, name: p.row.name.slice(0, 120), description: p.row.description,
    translations: p.row.translations ?? {}, level_names: p.row.level_names ?? {}, status: 'draft', copied_from: p.row.id,
  }).select('id').single()
  if (error || !data) return { ok: false, status: 500, error: 'write_failed' }
  const newId = (data as { id: string }).id
  const items = p.items.map((i, n) => ({
    ability_key: i.ability_key, exercise_id: i.exercise_id, per_body_weight: i.per_body_weight, level: i.level, target_value: i.target_value,
    weight: i.weight, source: i.source, source_note: i.source_note, sex: i.sex, age_min: i.age_min, age_max: i.age_max, status: i.status, sort: n,
  }))
  if (!(await replaceItems(supabase, newId, items))) return { ok: false, status: 500, error: 'write_failed' }
  return getProfile(supabase, userId, newId)
}

/** Delete an own profile (soft). */
export async function deleteProfile(supabase: SupabaseClient, userId: string, id: string): Promise<ProfileResult<{ id: string; deleted: true }>> {
  const row = await ownRow(supabase, userId, id)
  if (row === undefined) return { ok: false, status: 500, error: 'read_failed' }
  if (!row) return { ok: false, status: 404, error: 'not_found', message: 'No profile of yours with that id.' }
  const { error } = await supabase.from('requirement_profiles').update({ deleted_at: new Date().toISOString() }).eq('id', id)
  if (error) return { ok: false, status: 500, error: 'write_failed' }
  return { ok: true, value: { id, deleted: true } }
}
