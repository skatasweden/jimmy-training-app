/**
 * Profiles (spec 2026-11-26 social §5.2) — your own and somebody else's.
 *
 *   readOwnProfile / updateOwnProfile  Kontoinställningar: display name, language, bio — the ONE
 *                                      engine behind /api/user/profile and /api/v1/profile.
 *   setAvatar / removeAvatar           the profile picture: bytes → THE media engine (magic bytes,
 *                                      image cap) → the private bucket `social`.
 *   readPersonProfile                  `/train/people/:userId`: who they are (always), where you
 *                                      stand with each other, and — ONLY when canSeeAuthor says so
 *                                      — what they have done. Before a request is accepted the
 *                                      answer has `can_see: false` and `content: null`.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { pickAllowed } from '../middleware/org-access.js'
import { checkBytes, putObject, removeObjects, type MediaObject } from '../media/engine.js'
import { imageSize } from '../media/dimensions.js'
import { SOCIAL_BUCKET } from './media.js'
import { countFollows } from './follow.js'
import { readProfileRows, signAvatars, toPersonDto, type FollowStatus, type PersonDto } from './people.js'
import { canSeeAuthor, followStatus } from './visibility.js'
import { canSeeItem, normalizeSharingPatch, normalizeStoredSharing, readSharing, type Relation, type Sharing } from './sharing.js'
import { trainingTotals } from './stats.js'
import { personalOrgId } from '../organization/personal.js'
import { readAbilities, type AbilitiesDto } from '../ability/read.js'
import type { OneRmFormula } from '../ability/formulas.js'
import type { AbilitySource, PersonMetric } from '../ability/metrics.js'
import { isLanguageCode } from '../exercise/translations.js'

export const PROFILE_WRITABLE_FIELDS = ['display_name', 'locale', 'bio', 'sharing'] as const
export const PROFILE_LIMITS = { displayNameMax: 80, bioMax: 160 } as const
/**
 * The profile picture is drawn as a 40–76 px circle on every card, so a big photo only costs every
 * reader bandwidth (the app sends a ≤ 800 px JPEG). The Worker cannot shrink a picture, so it
 * refuses one that is larger than this — by its bytes and by the pixel size in its header.
 */
export const AVATAR_LIMITS = { maxBytes: 2 * 1024 * 1024, maxSide: 1024 } as const
const OWN_PROFILE_COLUMNS = 'id, display_name, email, locale, is_active, created_at, updated_at, avatar, bio, sharing'

/** Your own profile — what Kontoinställningar shows. Never the Storage path: a signed URL. */
export interface OwnProfileDto {
  id: string
  display_name: string
  email: string | null
  /** The UI language code (the app's languages are its locale folders; unknown → English, then Swedish). */
  locale: string
  is_active: boolean
  bio: string | null
  avatar_url: string | null
  /** What you share, item by item (1.12.0): body_weight, abilities, stats, sessions → private / followers / public. */
  sharing: Sharing
  created_at: string
  updated_at: string
}

interface OwnProfileRow extends Omit<OwnProfileDto, 'avatar_url' | 'sharing'> {
  avatar: MediaObject | null
  sharing: unknown
}

export type ProfileResult =
  | { ok: true; profile: OwnProfileDto }
  | { ok: false; status: 400 | 404 | 413 | 415 | 500; error: string }

async function toOwnDto(supabase: SupabaseClient, row: OwnProfileRow): Promise<OwnProfileDto> {
  const urls = await signAvatars(supabase, [row])
  const { avatar, ...rest } = row
  return { ...rest, bio: rest.bio ?? null, sharing: normalizeStoredSharing(rest.sharing), avatar_url: avatar?.path ? urls.get(avatar.path) ?? null : null }
}

async function readOwnRow(supabase: SupabaseClient, userId: string): Promise<OwnProfileRow | null | 'error'> {
  const { data, error } = await supabase.from('user_profiles').select(OWN_PROFILE_COLUMNS).eq('id', userId).maybeSingle()
  if (error) {
    console.error('[social] own profile read failed', error.message)
    return 'error'
  }
  return (data as unknown as OwnProfileRow | null) ?? null
}

export async function readOwnProfile(supabase: SupabaseClient, userId: string): Promise<ProfileResult> {
  const row = await readOwnRow(supabase, userId)
  if (row === 'error') return { ok: false, status: 500, error: 'profile_read_failed' }
  if (!row) return { ok: false, status: 404, error: 'not_found' }
  return { ok: true, profile: await toOwnDto(supabase, row) }
}

/** A bio: a string ≤ 160 characters, trimmed; empty / null → null. */
export function normalizeBio(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === null) return { ok: true, value: null }
  if (typeof raw !== 'string') return { ok: false, error: 'invalid_bio' }
  const v = raw.trim()
  if (v.length > PROFILE_LIMITS.bioMax) return { ok: false, error: 'invalid_bio' }
  return { ok: true, value: v === '' ? null : v }
}

/** Change your display name, language and/or bio (positive allow-list; the DB trigger audits name/language changes). */
export async function updateOwnProfile(supabase: SupabaseClient, userId: string, body: unknown): Promise<ProfileResult> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'invalid_body' }
  const updates = pickAllowed(body as Record<string, unknown>, PROFILE_WRITABLE_FIELDS)
  if ('display_name' in updates) {
    const name = typeof updates.display_name === 'string' ? updates.display_name.trim() : ''
    if (name.length === 0 || name.length > PROFILE_LIMITS.displayNameMax) return { ok: false, status: 400, error: 'invalid_display_name' }
    updates.display_name = name
  }
  if ('locale' in updates) {
    if (!isLanguageCode(updates.locale)) return { ok: false, status: 400, error: 'invalid_locale' }
  }
  if ('bio' in updates) {
    const bio = normalizeBio(updates.bio)
    if (!bio.ok) return { ok: false, status: 400, error: bio.error }
    updates.bio = bio.value
  }
  if ('sharing' in updates) {
    const patch = normalizeSharingPatch(updates.sharing)
    if (!patch.ok) return { ok: false, status: 400, error: patch.error }
    const current = await readSharing(supabase, userId)
    if (!current) return { ok: false, status: 500, error: 'profile_update_failed' }
    updates.sharing = { ...current, ...patch.value }
  }
  if (Object.keys(updates).length === 0) return { ok: false, status: 400, error: 'no_valid_fields' }
  const { data, error } = await supabase.from('user_profiles').update(updates).eq('id', userId).select(OWN_PROFILE_COLUMNS).single()
  if (error || !data) {
    console.error('[social] profile update failed', error?.message)
    return { ok: false, status: 500, error: 'profile_update_failed' }
  }
  return { ok: true, profile: await toOwnDto(supabase, data as unknown as OwnProfileRow) }
}

/**
 * Set (or replace) your profile picture. The browser sends a ≤ 800 px JPEG; the engine decides by the
 * bytes. Over `AVATAR_LIMITS` (bytes, or a side in pixels) → 413 `avatar_too_large`.
 */
export async function setAvatar(supabase: SupabaseClient, userId: string, bytes: ArrayBuffer): Promise<ProfileResult> {
  const check = checkBytes(bytes, 'image')
  if (!check.ok) return check
  if (bytes.byteLength > AVATAR_LIMITS.maxBytes) return { ok: false, status: 413, error: 'avatar_too_large' }
  const size = imageSize(new Uint8Array(bytes), check.sniffed.mime)
  if (size && Math.max(size.width, size.height) > AVATAR_LIMITS.maxSide) return { ok: false, status: 413, error: 'avatar_too_large' }
  const before = await readOwnRow(supabase, userId)
  if (before === 'error') return { ok: false, status: 500, error: 'upload_failed' }
  if (!before) return { ok: false, status: 404, error: 'not_found' }
  const path = `users/${userId}/avatar/${crypto.randomUUID()}.${check.sniffed.ext}`
  if (!(await putObject(supabase, SOCIAL_BUCKET, path, bytes, check.sniffed.mime))) return { ok: false, status: 500, error: 'upload_failed' }
  const avatar: MediaObject = { path, mime: check.sniffed.mime, size_bytes: bytes.byteLength }
  const { data, error } = await supabase.from('user_profiles').update({ avatar }).eq('id', userId).select(OWN_PROFILE_COLUMNS).single()
  if (error || !data) {
    console.error('[social] avatar update failed', error?.message)
    await removeObjects(supabase, SOCIAL_BUCKET, [path])
    return { ok: false, status: 500, error: 'upload_failed' }
  }
  if (before.avatar?.path) await removeObjects(supabase, SOCIAL_BUCKET, [before.avatar.path])
  return { ok: true, profile: await toOwnDto(supabase, data as unknown as OwnProfileRow) }
}

/** Remove your profile picture (the initial is drawn instead). Idempotent. */
export async function removeAvatar(supabase: SupabaseClient, userId: string): Promise<ProfileResult> {
  const before = await readOwnRow(supabase, userId)
  if (before === 'error') return { ok: false, status: 500, error: 'profile_update_failed' }
  if (!before) return { ok: false, status: 404, error: 'not_found' }
  if (!before.avatar) return { ok: true, profile: await toOwnDto(supabase, before) }
  const { data, error } = await supabase.from('user_profiles').update({ avatar: null }).eq('id', userId).select(OWN_PROFILE_COLUMNS).single()
  if (error || !data) {
    console.error('[social] avatar remove failed', error?.message)
    return { ok: false, status: 500, error: 'profile_update_failed' }
  }
  await removeObjects(supabase, SOCIAL_BUCKET, [before.avatar.path])
  return { ok: true, profile: await toOwnDto(supabase, data as unknown as OwnProfileRow) }
}

// ── somebody's profile page ─────────────────────────────────────────────────────────────────

/** One exercise's best estimated 1RM from the person's logs (server/ability/learn.ts — 90 days). */
export interface BestLiftDto {
  exercise: { id: string; name: string }
  one_rm_kg: number
  from: { weight_kg: number; reps: number; date: string }
}

/** The person's abilities as a follower sees them: the current values — never their notes. */
export interface PublicAbilitiesDto {
  metrics: Record<PersonMetric, { value: number; measured_on: string | null } | null>
  /** The max per exercise to show: entered, else estimated from the logs. The workouts use an entered (approved) one only. */
  exercises: Array<{
    exercise: { id: string; name: string }
    effective_one_rm_kg: number
    entered: { one_rm_kg: number; source: AbilitySource; basis: { weight_kg: number; reps: number; formula: OneRmFormula } | null; measured_on: string | null } | null
    estimated: { one_rm_kg: number; from: { weight_kg: number; reps: number; date: string } } | null
  }>
}

/** What an accepted follower (and the person themselves) sees on the profile. Their sessions are the posts (`readAuthorPosts`). */
export interface ProfileContentDto {
  /** null when the person does not share their statistics with you (1.12.0). */
  stats: {
    followers: number
    following: number
    sessions_completed: number
    sessions_last_30_days: number
    /** Σ time of every completed session, seconds. */
    total_time_s: number
    /** Σ kilos lifted over every completed session. */
    total_kg: number
  } | null
  /** Best estimated 1RM per exercise from the logs, heaviest first ([] when abilities are not shared with you). */
  best_lifts: BestLiftDto[]
  /** null when the person has no space yet, or does not share abilities with you. body weight is null unless shared. */
  abilities: PublicAbilitiesDto | null
  /** May you read their sessions in detail (GET /people/:id/sessions)? (1.12.0) */
  sessions_shared: boolean
}

export interface PersonProfileDto {
  person: PersonDto
  is_self: boolean
  /** You → them: Följ (none) / Förfrågan skickad (pending) / Följer (accepted). */
  following: FollowStatus
  /** Them → you: a pending request you can answer, or an accepted follower. */
  follows_you: FollowStatus
  /** May you see their training? Yourself, or an accepted follower. */
  can_see: boolean
  /** null unless can_see — before acceptance nothing but who they are is in the answer. */
  content: ProfileContentDto | null
}

/** The abilities DTO without anything private (notes) and without the owner-only suggestion. Pure. */
export function publicAbilities(a: AbilitiesDto): PublicAbilitiesDto {
  const metrics = Object.fromEntries(Object.entries(a.metrics).map(([m, v]) => [m, v ? { value: v.value, measured_on: v.measured_on } : null])) as PublicAbilitiesDto['metrics']
  return {
    metrics,
    exercises: a.exercises.map((e) => ({
      exercise: e.exercise,
      effective_one_rm_kg: e.effective_one_rm_kg,
      entered: e.entered ? { one_rm_kg: e.entered.one_rm_kg, source: e.entered.source, basis: e.entered.basis, measured_on: e.entered.measured_on } : null,
      estimated: e.estimated ? { one_rm_kg: e.estimated.one_rm_kg, from: { weight_kg: e.estimated.from.weight_kg, reps: e.estimated.from.reps, date: e.estimated.from.date } } : null,
    })),
  }
}

/** The best estimated lift per exercise, heaviest first. Pure. */
export function bestLifts(a: AbilitiesDto): BestLiftDto[] {
  return a.exercises
    .flatMap((e) => (e.estimated ? [{ exercise: e.exercise, one_rm_kg: e.estimated.one_rm_kg, from: { weight_kg: e.estimated.from.weight_kg, reps: e.estimated.from.reps, date: e.estimated.from.date } }] : []))
    .sort((x, y) => y.one_rm_kg - x.one_rm_kg || x.exercise.name.localeCompare(y.exercise.name, 'sv'))
}

/** The profile content as a viewer standing `relation` may see it — item by item (sharing.ts). null on a DB error. */
async function readProfileContent(supabase: SupabaseClient, userId: string, relation: Relation, sharing: Sharing): Promise<ProfileContentDto | null> {
  const showStats = canSeeItem(sharing, 'stats', relation)
  const showAbilities = canSeeItem(sharing, 'abilities', relation)
  const [follows, totals, orgId] = await Promise.all([
    showStats ? countFollows(supabase, userId) : Promise.resolve(null),
    showStats ? trainingTotals(supabase, userId) : Promise.resolve(null),
    showAbilities ? personalOrgId(supabase, userId) : Promise.resolve(null),
  ])
  if (showStats && (!follows || !totals)) return null
  const abilities = orgId ? await readAbilities(supabase, orgId, userId) : null
  if (orgId && !abilities) return null
  let pub = abilities ? publicAbilities(abilities) : null
  if (pub && !canSeeItem(sharing, 'body_weight', relation)) pub = { ...pub, metrics: { ...pub.metrics, body_weight_kg: null } }
  return {
    stats: follows && totals ? { ...follows, ...totals } : null,
    best_lifts: abilities ? bestLifts(abilities) : [],
    abilities: pub,
    sessions_shared: canSeeItem(sharing, 'sessions', relation),
  }
}

/** How `viewerId` stands to `userId`, and that person's sharing. null on a DB error. */
export async function relationTo(supabase: SupabaseClient, viewerId: string, userId: string): Promise<{ relation: Relation; sharing: Sharing } | null> {
  const [sharing, sees] = await Promise.all([readSharing(supabase, userId), viewerId === userId ? Promise.resolve(true) : canSeeAuthor(supabase, viewerId, userId)])
  if (!sharing) return null
  return { relation: viewerId === userId ? 'self' : sees ? 'follower' : 'stranger', sharing }
}

export type PersonProfileResult =
  | { ok: true; profile: PersonProfileDto }
  | { ok: false; status: 404 | 500; error: string }

/** The profile of `userId` as `viewerId` sees it. An inactive account (other than yourself) is not found. */
export async function readPersonProfile(supabase: SupabaseClient, viewerId: string, userId: string): Promise<PersonProfileResult> {
  const rows = await readProfileRows(supabase, [userId])
  if (!rows) return { ok: false, status: 500, error: 'profile_read_failed' }
  const row = rows[0]
  const isSelf = viewerId === userId
  if (!row || (!row.is_active && !isSelf)) return { ok: false, status: 404, error: 'not_found' }
  const [urls, following, followsYou, canSee] = await Promise.all([
    signAvatars(supabase, [row]),
    followStatus(supabase, viewerId, userId),
    followStatus(supabase, userId, viewerId),
    canSeeAuthor(supabase, viewerId, userId),
  ])
  if (following === null || followsYou === null) return { ok: false, status: 500, error: 'profile_read_failed' }
  // content: a follower (or you) gets what is shared with followers; anybody gets what is public
  const sharing = await readSharing(supabase, userId)
  if (!sharing) return { ok: false, status: 500, error: 'profile_read_failed' }
  const relation: Relation = isSelf ? 'self' : canSee ? 'follower' : 'stranger'
  const anyPublic = Object.values(sharing).some((l) => l === 'public')
  let content: ProfileContentDto | null = null
  if (canSee || anyPublic) {
    content = await readProfileContent(supabase, userId, relation, sharing)
    if (!content) return { ok: false, status: 500, error: 'profile_read_failed' }
  }
  return {
    ok: true,
    profile: { person: toPersonDto(row, urls), is_self: isSelf, following, follows_you: followsYou, can_see: canSee, content },
  }
}
