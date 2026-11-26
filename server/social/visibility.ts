/**
 * Who may see whose training (spec 2026-11-26 social §5.3, §5.5) — THE rule, in one place:
 *
 *   a person sees their own content, and the content of everybody who has ACCEPTED them as a
 *   follower. A pending request, a declined one, a follow the other way round: nothing.
 *
 * Two forms of the same rule:
 *   canSeeAuthor  one author — the profile content and the gate of one person's posts.
 *   visiblePosts  many posts — the feed, one person's posts, one post and therefore its likes and
 *                 comments. It runs in the database (the RPC `social_visible_posts`, migration
 *                 20261126500004), joining `follows` there, so a person who follows hundreds of
 *                 accounts never sends their ids back in a URL. It also hides the posts of an
 *                 inactive account from everybody but its owner, a post not shared yet (a free
 *                 post being put together, the post of an unfinished session) and the post of a
 *                 soft-deleted session.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { FollowStatus } from './people.js'

/** The status of the follow `followerId → followeeId`: none / pending / accepted. null on a DB error. */
export async function followStatus(supabase: SupabaseClient, followerId: string, followeeId: string): Promise<FollowStatus | null> {
  if (followerId === followeeId) return 'none'
  const { data, error } = await supabase
    .from('follows')
    .select('status')
    .eq('follower_id', followerId)
    .eq('followee_id', followeeId)
    .maybeSingle()
  if (error) {
    console.error('[social] follow read failed', error.message)
    return null
  }
  return ((data as { status: FollowStatus } | null)?.status ?? 'none')
}

/** May `viewerId` see the training of `authorId`? Yourself always; otherwise only as an accepted follower. A DB error answers false (fail closed). */
export async function canSeeAuthor(supabase: SupabaseClient, viewerId: string, authorId: string): Promise<boolean> {
  if (viewerId === authorId) return true
  return (await followStatus(supabase, viewerId, authorId)) === 'accepted'
}

export interface VisiblePostRef {
  id: string
  author_id: string
  /** As the database wrote it — the feed cursor carries it back unchanged. */
  published_at: string
}

/**
 * The posts `viewerId` may see, newest first (published_at, then id), at most `limit` (≤ 101):
 * optionally one author's, one post, or those strictly after a cursor. null on a DB error.
 */
export async function visiblePosts(
  supabase: SupabaseClient,
  viewerId: string,
  opts: { authorId?: string; postId?: string; before?: { publishedAt: string; id: string } | null; limit: number },
): Promise<VisiblePostRef[] | null> {
  const { data, error } = await supabase.rpc('social_visible_posts', {
    p_viewer: viewerId,
    p_author: opts.authorId ?? null,
    p_post: opts.postId ?? null,
    p_before_published_at: opts.before?.publishedAt ?? null,
    p_before_id: opts.before?.id ?? null,
    p_limit: opts.limit,
  })
  if (error) {
    console.error('[social] visible posts read failed', error.message)
    return null
  }
  return (data ?? []) as VisiblePostRef[]
}
