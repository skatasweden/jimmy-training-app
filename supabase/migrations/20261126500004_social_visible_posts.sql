-- 20261126500004_social_visible_posts.sql
-- Social (docs/superpowers/specs/2026-11-26-social-feed-design.md §5.3/§5.5/§8.3): the posts a person
-- may see, filtered in the database — so the feed never sends a list of followed author ids back
-- in a URL (about 37 characters per follow: a few hundred follows went past the 8 KB URL limit of
-- the gateway).
--
-- It is the many-posts form of THE visibility rule in server/social/visibility.ts (`canSeeAuthor`):
-- your own posts, and the posts of every ACTIVE account that has accepted you as a follower — when
-- the post is published (a free post after "Dela", a session post once the session is completed)
-- and, for a session post, its session is live (not soft-deleted). Every per-post read and write
-- (the feed, one person's posts, one post, its likes and comments) asks it through `visiblePosts()`.
-- Read only; called by the Worker (service role) and nobody else.

CREATE OR REPLACE FUNCTION public.social_visible_posts(
  p_viewer              uuid,
  p_author              uuid        DEFAULT NULL,  -- only this author's posts
  p_post                uuid        DEFAULT NULL,  -- only this post
  p_before_published_at timestamptz DEFAULT NULL,  -- keyset cursor: strictly after (published_at, id) …
  p_before_id           uuid        DEFAULT NULL,  -- … in the newest-first order
  p_limit               integer     DEFAULT 21
)
RETURNS TABLE (id uuid, author_id uuid, published_at timestamptz)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  WITH authors AS (
    SELECT p_viewer AS id
    UNION
    SELECT f.followee_id
      FROM public.follows f
      JOIN public.user_profiles u ON u.id = f.followee_id AND u.is_active
     WHERE f.follower_id = p_viewer AND f.status = 'accepted'
  )
  SELECT p.id, p.author_id, p.published_at
    FROM authors a
    JOIN public.posts p ON p.author_id = a.id
    LEFT JOIN public.workout_sessions s ON s.id = p.session_id
   WHERE p.published_at IS NOT NULL
     AND (p.session_id IS NULL OR (s.status = 'completed' AND s.deleted_at IS NULL))
     AND (p_author IS NULL OR p.author_id = p_author)
     AND (p_post IS NULL OR p.id = p_post)
     AND (p_before_published_at IS NULL OR (p.published_at, p.id) < (p_before_published_at, p_before_id))
   ORDER BY p.published_at DESC, p.id DESC
   LIMIT LEAST(GREATEST(COALESCE(p_limit, 21), 1), 101)
$$;
REVOKE EXECUTE ON FUNCTION public.social_visible_posts(uuid, uuid, uuid, timestamptz, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.social_visible_posts(uuid, uuid, uuid, timestamptz, uuid, integer) TO service_role;
