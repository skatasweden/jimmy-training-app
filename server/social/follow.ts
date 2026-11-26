/**
 * Follows (spec 2026-11-26 social §5.3) — like a private Instagram account, one way:
 *
 *   requestFollow   A asks to follow B → a pending follow + B gets a follow_request notification
 *   unfollow        A cancels the request or stops following (the row goes, either state)
 *   acceptFollower  B accepts A → accepted; the request notification goes; A is told
 *   declineFollower B declines A's pending request (the row goes)
 *   removeFollower  B removes A as a follower (the row goes, either state)
 *
 * Each write and its notifications happen in ONE RPC (supabase/migrations/20261126500002); the
 * decisions — not yourself, an active person, the right side of the pair acts — are made here.
 * The app (/api/social) and /api/v1 call these functions; nothing else writes `follows`.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { personSummaries, readProfileRows, type FollowStatus, type PersonDto } from './people.js'

export type FollowFailure = { ok: false; status: 400 | 404 | 500; error: string }

/** A follow as a list shows it: the other person + the state. */
export interface FollowDto {
  person: PersonDto
  status: Exclude<FollowStatus, 'none'>
  created_at: string
  accepted_at: string | null
}

interface FollowRow {
  follower_id: string
  followee_id: string
  status: Exclude<FollowStatus, 'none'>
  created_at: string
  accepted_at: string | null
}

const FOLLOW_COLUMNS = 'follower_id, followee_id, status, created_at, accepted_at'
const LIST_MAX = 500

/** The other person exists and is active (an inactive account cannot be followed or found). */
async function isActivePerson(supabase: SupabaseClient, userId: string): Promise<boolean | null> {
  const rows = await readProfileRows(supabase, [userId])
  if (!rows) return null
  return rows.length === 1 && rows[0]!.is_active
}

/** A asks to follow B. Idempotent: asking again answers the current state (pending or accepted), created false. */
export async function requestFollow(
  supabase: SupabaseClient,
  followerId: string,
  followeeId: string,
): Promise<{ ok: true; following: Exclude<FollowStatus, 'none'>; created: boolean } | FollowFailure> {
  if (followerId === followeeId) return { ok: false, status: 400, error: 'cannot_follow_self' }
  const active = await isActivePerson(supabase, followeeId)
  if (active === null) return { ok: false, status: 500, error: 'follow_failed' }
  if (!active) return { ok: false, status: 404, error: 'not_found' }
  const { data, error } = await supabase.rpc('social_follow_request', { p_follower: followerId, p_followee: followeeId })
  if (error || !data) {
    console.error('[social] follow request failed', error?.message)
    return { ok: false, status: 500, error: 'follow_failed' }
  }
  const r = data as { status: Exclude<FollowStatus, 'none'>; created: boolean }
  return { ok: true, following: r.status, created: r.created }
}

async function deleteFollow(supabase: SupabaseClient, followerId: string, followeeId: string, onlyStatus: 'pending' | null): Promise<{ ok: true; removed: FollowStatus } | FollowFailure> {
  const { data, error } = await supabase.rpc('social_follow_delete', { p_follower: followerId, p_followee: followeeId, p_status: onlyStatus })
  if (error) {
    console.error('[social] follow delete failed', error.message)
    return { ok: false, status: 500, error: 'follow_failed' }
  }
  return { ok: true, removed: ((data as FollowStatus | null) ?? 'none') }
}

/** A cancels a request or stops following B. Idempotent (nothing to remove is fine). */
export async function unfollow(supabase: SupabaseClient, followerId: string, followeeId: string): Promise<{ ok: true; removed: FollowStatus } | FollowFailure> {
  if (followerId === followeeId) return { ok: false, status: 400, error: 'cannot_follow_self' }
  return deleteFollow(supabase, followerId, followeeId, null)
}

/** B accepts A's pending request. 404 no_pending_request when there is none. */
export async function acceptFollower(supabase: SupabaseClient, followeeId: string, followerId: string): Promise<{ ok: true } | FollowFailure> {
  if (followerId === followeeId) return { ok: false, status: 400, error: 'cannot_follow_self' }
  const { data, error } = await supabase.rpc('social_follow_accept', { p_followee: followeeId, p_follower: followerId })
  if (error) {
    console.error('[social] follow accept failed', error.message)
    return { ok: false, status: 500, error: 'follow_failed' }
  }
  return data === true ? { ok: true } : { ok: false, status: 404, error: 'no_pending_request' }
}

/** B declines A's pending request. 404 no_pending_request when there is none (an accepted follower is removed with removeFollower). */
export async function declineFollower(supabase: SupabaseClient, followeeId: string, followerId: string): Promise<{ ok: true } | FollowFailure> {
  if (followerId === followeeId) return { ok: false, status: 400, error: 'cannot_follow_self' }
  const r = await deleteFollow(supabase, followerId, followeeId, 'pending')
  if (!r.ok) return r
  return r.removed === 'none' ? { ok: false, status: 404, error: 'no_pending_request' } : { ok: true }
}

/** B removes A as a follower (accepted or still pending). Idempotent. */
export async function removeFollower(supabase: SupabaseClient, followeeId: string, followerId: string): Promise<{ ok: true; removed: FollowStatus } | FollowFailure> {
  if (followerId === followeeId) return { ok: false, status: 400, error: 'cannot_follow_self' }
  return deleteFollow(supabase, followerId, followeeId, null)
}

export function parseFollowStatusFilter(raw: string | undefined): { ok: true; value: Exclude<FollowStatus, 'none'> | null } | { ok: false; error: string } {
  if (raw === undefined || raw === '') return { ok: true, value: null }
  if (raw === 'pending' || raw === 'accepted') return { ok: true, value: raw }
  return { ok: false, error: 'invalid_status' }
}

async function listFollows(
  supabase: SupabaseClient,
  side: 'followers' | 'following',
  userId: string,
  status: Exclude<FollowStatus, 'none'> | null,
): Promise<{ ok: true; follows: FollowDto[] } | FollowFailure> {
  let q = supabase.from('follows').select(FOLLOW_COLUMNS).eq(side === 'followers' ? 'followee_id' : 'follower_id', userId)
  if (status) q = q.eq('status', status)
  const { data, error } = await q.order('created_at', { ascending: false }).limit(LIST_MAX)
  if (error) {
    console.error('[social] follow list failed', error.message)
    return { ok: false, status: 500, error: 'follow_list_failed' }
  }
  const rows = (data ?? []) as FollowRow[]
  const otherOf = (r: FollowRow) => (side === 'followers' ? r.follower_id : r.followee_id)
  const people = await personSummaries(supabase, rows.map(otherOf))
  if (!people) return { ok: false, status: 500, error: 'follow_list_failed' }
  const follows = rows.flatMap((r) => {
    const person = people.get(otherOf(r))
    return person ? [{ person, status: r.status, created_at: r.created_at, accepted_at: r.accepted_at }] : []
  })
  return { ok: true, follows }
}

/** The people who follow `userId` or asked to (newest first); `status` narrows it. */
export function listFollowers(supabase: SupabaseClient, userId: string, status: Exclude<FollowStatus, 'none'> | null = null) {
  return listFollows(supabase, 'followers', userId, status)
}

/** The people `userId` follows or asked to follow (newest first). */
export function listFollowing(supabase: SupabaseClient, userId: string, status: Exclude<FollowStatus, 'none'> | null = null) {
  return listFollows(supabase, 'following', userId, status)
}

/** Accepted followers / accepted follows of one person. null on a DB error. */
export async function countFollows(supabase: SupabaseClient, userId: string): Promise<{ followers: number; following: number } | null> {
  const [followers, following] = await Promise.all([
    supabase.from('follows').select('id', { count: 'exact', head: true }).eq('followee_id', userId).eq('status', 'accepted'),
    supabase.from('follows').select('id', { count: 'exact', head: true }).eq('follower_id', userId).eq('status', 'accepted'),
  ])
  if (followers.error || following.error) {
    console.error('[social] follow count failed', followers.error?.message ?? following.error?.message)
    return null
  }
  return { followers: followers.count ?? 0, following: following.count ?? 0 }
}
