/**
 * People (spec 2026-11-26 social §5.2): who a person is to everybody who finds them — the
 * display name, the profile picture, the bio — and the search that finds them.
 *
 *   personSummaries  id → PersonDto for many people in ONE profile read and ONE signing call
 *                    (search, profile, follower lists, notifications all embed it).
 *   searchPeople     display_name ILIKE, ≥ 2 characters, ≤ 20 results, never the searcher, never
 *                    an inactive account — each result with where the searcher stands with them.
 *
 * A PersonDto is what may be shown BEFORE a follow is accepted — nothing of the person's training
 * is ever in it (that is the profile content behind canSeeAuthor, server/social/visibility.ts).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { SIGNED_URL_TTL_S, signObjectUrls, type MediaObject } from '../media/engine.js'
import { SOCIAL_BUCKET } from './media.js'

export const SEARCH_LIMITS = { min: 2, max: 60, results: 20 } as const

/** Where one person stands with another, one way. */
export type FollowStatus = 'none' | 'pending' | 'accepted'

export interface PersonDto {
  id: string
  display_name: string
  /** Signed URL (1 h) of the profile picture; null without one (the app draws the initial). */
  avatar_url: string | null
  bio: string | null
}

/** A search result: the person + whether the searcher follows them (or asked to). */
export interface PersonResultDto extends PersonDto {
  following: FollowStatus
}

export interface ProfileRow {
  id: string
  display_name: string
  avatar: MediaObject | null
  bio: string | null
  is_active: boolean
}

export const PERSON_COLUMNS = 'id, display_name, avatar, bio, is_active'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function isPersonId(v: string | undefined): v is string {
  return typeof v === 'string' && UUID_RE.test(v)
}

export function toPersonDto(r: ProfileRow, urls: Map<string, string>): PersonDto {
  return {
    id: r.id,
    display_name: r.display_name,
    avatar_url: r.avatar?.path ? urls.get(r.avatar.path) ?? null : null,
    bio: r.bio ?? null,
  }
}

/**
 * Signed avatar URLs are reused while they are young (per Worker isolate). Every signing call mints
 * a new token, so without this each read — every Realtime invalidation, every focus refetch — would
 * hand out new URLs and the browser would download every picture again. An avatar path is unique
 * per upload (`users/<id>/avatar/<uuid>.<ext>`), so a cached URL can never show an old picture; a
 * URL is reused for at most half its lifetime, so what is handed out stays valid ≥ 30 min.
 */
const AVATAR_URL_REUSE_MS = (SIGNED_URL_TTL_S * 1000) / 2
const AVATAR_URL_CACHE_MAX = 2000
const avatarUrlCache = new Map<string, { url: string; signedAt: number }>()

/** Signed URLs for the avatars of these rows, at most ONE Storage call; a signing failure degrades to null URLs. */
export async function signAvatars(supabase: SupabaseClient, rows: Array<Pick<ProfileRow, 'avatar'>>): Promise<Map<string, string>> {
  const now = Date.now()
  const out = new Map<string, string>()
  const missing: string[] = []
  for (const r of rows) {
    const path = r.avatar?.path
    if (!path || out.has(path)) continue
    const hit = avatarUrlCache.get(path)
    if (hit && now - hit.signedAt < AVATAR_URL_REUSE_MS) out.set(path, hit.url)
    else missing.push(path)
  }
  if (missing.length === 0) return out
  const signed = await signObjectUrls(supabase, SOCIAL_BUCKET, missing)
  if (!signed) return out
  if (avatarUrlCache.size + signed.size > AVATAR_URL_CACHE_MAX) avatarUrlCache.clear()
  for (const [path, url] of signed) {
    avatarUrlCache.set(path, { url, signedAt: now })
    out.set(path, url)
  }
  return out
}

/** The profile rows of these ids (any state — the caller decides about inactive ones). null on a DB error. */
export async function readProfileRows(supabase: SupabaseClient, ids: string[]): Promise<ProfileRow[] | null> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return []
  const { data, error } = await supabase.from('user_profiles').select(PERSON_COLUMNS).in('id', unique)
  if (error) {
    console.error('[social] profile read failed', error.message)
    return null
  }
  return (data ?? []) as unknown as ProfileRow[]
}

/** id → PersonDto for every id that has a profile. null on a DB error. */
export async function personSummaries(supabase: SupabaseClient, ids: string[]): Promise<Map<string, PersonDto> | null> {
  const rows = await readProfileRows(supabase, ids)
  if (!rows) return null
  const urls = await signAvatars(supabase, rows)
  return new Map(rows.map((r) => [r.id, toPersonDto(r, urls)]))
}

/**
 * The search text: trimmed, 2–60 characters. The LIKE wildcards (`%`, `_`, and PostgREST's `*`)
 * and the escape character are dropped, so what is typed is matched as plain text.
 */
export function normalizeSearch(raw: string | undefined): { ok: true; value: string } | { ok: false; error: string } {
  const v = (raw ?? '').replace(/[%_*\\]/g, '').trim()
  if (v.length < SEARCH_LIMITS.min) return { ok: false, error: 'query_too_short' }
  if (v.length > SEARCH_LIMITS.max) return { ok: false, error: 'query_too_long' }
  return { ok: true, value: v }
}

/** The viewer's follow status toward each of these people (one query). */
export async function followingStatuses(supabase: SupabaseClient, viewerId: string, ids: string[]): Promise<Map<string, FollowStatus> | null> {
  const out = new Map<string, FollowStatus>()
  if (ids.length === 0) return out
  const { data, error } = await supabase.from('follows').select('followee_id, status').eq('follower_id', viewerId).in('followee_id', ids)
  if (error) {
    console.error('[social] follow status read failed', error.message)
    return null
  }
  for (const r of (data ?? []) as Array<{ followee_id: string; status: FollowStatus }>) out.set(r.followee_id, r.status)
  return out
}

export type SearchResult =
  | { ok: true; people: PersonResultDto[] }
  | { ok: false; status: 400 | 500; error: string }

/** Find people by name (case-insensitive substring), never yourself, never an inactive account. */
export async function searchPeople(supabase: SupabaseClient, viewerId: string, rawQuery: string | undefined): Promise<SearchResult> {
  const q = normalizeSearch(rawQuery)
  if (!q.ok) return { ok: false, status: 400, error: q.error }
  const { data, error } = await supabase
    .from('user_profiles')
    .select(PERSON_COLUMNS)
    .ilike('display_name', `%${q.value}%`)
    .eq('is_active', true)
    .neq('id', viewerId)
    .order('display_name')
    .limit(SEARCH_LIMITS.results)
  if (error) {
    console.error('[social] search failed', error.message)
    return { ok: false, status: 500, error: 'search_failed' }
  }
  const rows = (data ?? []) as unknown as ProfileRow[]
  const [urls, statuses] = await Promise.all([signAvatars(supabase, rows), followingStatuses(supabase, viewerId, rows.map((r) => r.id))])
  if (!statuses) return { ok: false, status: 500, error: 'search_failed' }
  return { ok: true, people: rows.map((r) => ({ ...toPersonDto(r, urls), following: statuses.get(r.id) ?? 'none' })) }
}
