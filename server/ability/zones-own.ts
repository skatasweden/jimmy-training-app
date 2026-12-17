/**
 * Own zones — THE engine (Erik 2026-12-17: "Mina zoner" editable by hand). A person may replace
 * any range of their worked-out zone table (server/ability/zones.ts) with their own: zone 2 =
 * 135–148 bpm from a lab test, say. One row per (space, person, zone, measure) in `athlete_zones`;
 * a missing row = the worked-out range. Every path — the abilities page, /api/v1, MCP — writes
 * here. Self-only: the route passes the caller's own user id. Every write answers the fresh
 * AbilitiesDto, so the caller sees the new table at once.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { isZone, ZONE_MEASURE_BOUNDS, ZONE_MEASURES, type OwnZones, type Range, type ZoneMeasure } from './zones.js'
import { readAbilities } from './read.js'
import type { AbilityResult } from './write.js'

interface ZoneRowRecord { zone: number; measure: ZoneMeasure; min_value: number | string; max_value: number | string }

/** The person's own ranges in the space ({} when none). null on a DB error. */
export async function readOwnZones(supabase: SupabaseClient, orgId: string, userId: string): Promise<OwnZones | null> {
  const { data, error } = await supabase.from('athlete_zones').select('zone, measure, min_value, max_value').eq('org_id', orgId).eq('user_id', userId)
  if (error) {
    console.error('[ability] own zones read failed', error.message)
    return null
  }
  const out: OwnZones = {}
  for (const r of (data ?? []) as ZoneRowRecord[]) {
    const z = (out[String(r.zone)] ??= {})
    z[r.measure] = { min: Number(r.min_value), max: Number(r.max_value) }
  }
  return out
}

/** `{ min, max }` inside the measure's bounds, whole numbers, min ≤ max. */
function normalizeRange(measure: ZoneMeasure, raw: unknown): Range | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const { min, max } = raw as Record<string, unknown>
  const b = ZONE_MEASURE_BOUNDS[measure]
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= b.min && n <= b.max
  if (!ok(min) || !ok(max)) return null
  const r = { min: Math.round(min), max: Math.round(max) }
  return r.min <= r.max ? r : null
}

async function answer(supabase: SupabaseClient, orgId: string, userId: string): Promise<AbilityResult> {
  const abilities = await readAbilities(supabase, orgId, userId)
  return abilities ? { ok: true, abilities } : { ok: false, status: 500, error: 'read_failed' }
}

/**
 * PUT one zone: `{ bpm?, watts?, pace_s_per_km? }`, each `{ min, max }` (set it as your own) or
 * null (back to the worked-out range). A measure left out is unchanged. Pace in seconds per km,
 * `min` = the fast end. 400 invalid_zone / invalid_body / invalid_range.
 */
export async function setOwnZone(supabase: SupabaseClient, orgId: string, userId: string, zoneParam: string, body: unknown): Promise<AbilityResult> {
  const zone = Number(zoneParam)
  if (!isZone(zone)) return { ok: false, status: 400, error: 'invalid_zone' }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'invalid_body' }
  const b = body as Record<string, unknown>
  const keys = Object.keys(b)
  if (keys.length === 0 || keys.some((k) => !(ZONE_MEASURES as readonly string[]).includes(k))) return { ok: false, status: 400, error: 'invalid_body' }
  const upserts: Array<{ measure: ZoneMeasure; range: Range }> = []
  const clears: ZoneMeasure[] = []
  for (const measure of ZONE_MEASURES) {
    if (!(measure in b)) continue
    if (b[measure] === null) { clears.push(measure); continue }
    const range = normalizeRange(measure, b[measure])
    if (!range) return { ok: false, status: 400, error: 'invalid_range' }
    upserts.push({ measure, range })
  }
  if (upserts.length > 0) {
    const { error } = await supabase.from('athlete_zones').upsert(
      upserts.map((u) => ({ org_id: orgId, user_id: userId, zone, measure: u.measure, min_value: u.range.min, max_value: u.range.max })),
      { onConflict: 'org_id,user_id,zone,measure' },
    )
    if (error) {
      console.error('[ability] own zone write failed', error.message)
      return { ok: false, status: 500, error: 'update_failed' }
    }
  }
  if (clears.length > 0) {
    const { error } = await supabase.from('athlete_zones').delete().eq('org_id', orgId).eq('user_id', userId).eq('zone', zone).in('measure', clears)
    if (error) {
      console.error('[ability] own zone clear failed', error.message)
      return { ok: false, status: 500, error: 'delete_failed' }
    }
  }
  return answer(supabase, orgId, userId)
}

/** Back to the worked-out ranges for one zone (all measures). Idempotent. */
export async function deleteOwnZone(supabase: SupabaseClient, orgId: string, userId: string, zoneParam: string): Promise<AbilityResult> {
  const zone = Number(zoneParam)
  if (!isZone(zone)) return { ok: false, status: 400, error: 'invalid_zone' }
  const { error } = await supabase.from('athlete_zones').delete().eq('org_id', orgId).eq('user_id', userId).eq('zone', zone)
  if (error) {
    console.error('[ability] own zone delete failed', error.message)
    return { ok: false, status: 500, error: 'delete_failed' }
  }
  return answer(supabase, orgId, userId)
}
