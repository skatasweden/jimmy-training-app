/**
 * What a person shares, item by item (the owner's list 2026-12-16 §7) — THE rule, in one place.
 *
 *   body_weight  the body weight among the abilities          default private
 *   abilities    maxes, zones, tests (without notes)           default followers
 *   stats        sessions, time, kilos on the profile          default followers
 *   sessions     every session in detail (never the note)      default private
 *
 * Each item is private (only you), followers (the people you accepted) or public (anybody signed
 * in). A hidden value is indistinguishable from one never entered — null, never a marker. The
 * person's own AI reads what the person can read; another person's AI reads what that person
 * may see. Stored in user_profiles.sharing (migration 20261217000002).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export const SHARING_ITEMS = ['body_weight', 'abilities', 'stats', 'sessions'] as const
export type SharingItem = (typeof SHARING_ITEMS)[number]
export const SHARING_LEVELS = ['private', 'followers', 'public'] as const
export type SharingLevel = (typeof SHARING_LEVELS)[number]
export type Sharing = Record<SharingItem, SharingLevel>

export const DEFAULT_SHARING: Sharing = { body_weight: 'private', abilities: 'followers', stats: 'followers', sessions: 'private' }

/** How the viewer stands to the person. */
export type Relation = 'self' | 'follower' | 'stranger'

/** The stored value, made whole (unknown keys dropped, missing ones defaulted). Pure. */
export function normalizeStoredSharing(raw: unknown): Sharing {
  const out = { ...DEFAULT_SHARING }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const item of SHARING_ITEMS) {
      const v = (raw as Record<string, unknown>)[item]
      if (typeof v === 'string' && (SHARING_LEVELS as readonly string[]).includes(v)) out[item] = v as SharingLevel
    }
  }
  return out
}

/** A PATCH of the sharing: some items, each a level. Pure. */
export function normalizeSharingPatch(raw: unknown): { ok: true; value: Partial<Sharing> } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'invalid_sharing' }
  const out: Partial<Sharing> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!(SHARING_ITEMS as readonly string[]).includes(k)) return { ok: false, error: 'invalid_sharing' }
    if (typeof v !== 'string' || !(SHARING_LEVELS as readonly string[]).includes(v)) return { ok: false, error: 'invalid_sharing' }
    out[k as SharingItem] = v as SharingLevel
  }
  return { ok: true, value: out }
}

/**
 * May a viewer standing `relation` see `item`? The person themselves sees what their followers
 * see on the profile (so the profile shows what is shared), but their own data everywhere else.
 */
export function canSeeItem(sharing: Sharing, item: SharingItem, relation: Relation): boolean {
  const level = sharing[item]
  if (level === 'public') return true
  if (level === 'followers') return relation === 'follower' || relation === 'self'
  return false
}

/** The person's sharing. null on a DB error. */
export async function readSharing(supabase: SupabaseClient, userId: string): Promise<Sharing | null> {
  const { data, error } = await supabase.from('user_profiles').select('sharing').eq('id', userId).maybeSingle()
  if (error) {
    console.error('[social] sharing read failed', error.message)
    return null
  }
  return normalizeStoredSharing((data as { sharing?: unknown } | null)?.sharing)
}
