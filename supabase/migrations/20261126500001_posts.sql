-- 20261126500001_posts.sql
-- Social (docs/superpowers/specs/2026-11-26-social-feed-design.md §5.4, §5.5, §8.3): ONE post model
-- for both kinds of post —
--   * a SESSION post: the text beside a completed session (created by session_complete in the same
--     transaction). Its id IS the session's id (`session_id = id`), so a session's post, its media
--     and every link to it keep using the session id;
--   * a FREE post: text and/or images/videos with no workout (`session_id IS NULL`). It is not
--     training: it never counts in stats and never shows in Historik.
-- The images/videos, likes and comments of either kind hang on the post id.
--
-- Everything lives in its OWN tables beside workout_sessions: the session record stays immutable
-- (workout_sessions_completed_guard is untouched). Written ONLY by the Worker (service role) through
-- server/social/ (post.ts, media.ts, reactions.ts) and the session_complete RPC; media bytes pass
-- THE media engine (server/media/engine.ts — magic bytes, caps) into the private bucket `social`.

-- ── posts ───────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.posts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Set = the post of that session; NULL = a free post.
  session_id    uuid UNIQUE REFERENCES public.workout_sessions(id) ON DELETE CASCADE,
  description   text CHECK (description IS NULL OR char_length(description) <= 2000),
  -- NULL = not shown to anybody yet: a session still in progress (its media can already be added)
  -- or a free post being put together (its media upload one by one before "Dela").
  published_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  -- A session's post has the session's id — the links (and the media added during the session) keep working.
  CONSTRAINT posts_session_post_id CHECK (session_id IS NULL OR session_id = id)
);
COMMENT ON TABLE public.posts IS
  'Posts: the one beside a completed session (session_id = id, created by session_complete) or a free post (session_id NULL — text and/or media, not training). description is public to the author''s accepted followers; the secret note stays in workout_sessions.athlete_notes. published_at NULL = not shown yet. A soft-deleted session hides its post.';

CREATE TRIGGER trg_posts_updated_at
  BEFORE UPDATE ON public.posts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- A person's shown posts newest first (feed, profile) — also the FK side for the auth.users cascade.
CREATE INDEX posts_author_published_idx ON public.posts (author_id, published_at DESC, id DESC);

-- ── post_media ──────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.post_media (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id      uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  author_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Session posts only: attached to that exercise of the session.
  exercise_id  uuid REFERENCES public.exercises(id) ON DELETE SET NULL,
  kind         text NOT NULL CHECK (kind IN ('image', 'video')),
  object       jsonb NOT NULL CHECK (jsonb_typeof(object) = 'object'),
  poster       jsonb CHECK (poster IS NULL OR jsonb_typeof(poster) = 'object'),
  position     integer NOT NULL CHECK (position >= 0),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT post_media_poster_video_only CHECK (poster IS NULL OR kind = 'video')
);
COMMENT ON TABLE public.post_media IS
  'Images/videos of a post (max 10, enforced by server/social/media.ts). exercise_id set = attached to that exercise of the session (session posts only). object/poster = { path, mime, size_bytes, width?, height? } in the private bucket social.';

CREATE INDEX post_media_post_idx ON public.post_media (post_id, position);
CREATE INDEX post_media_author_idx ON public.post_media (author_id);
CREATE INDEX post_media_exercise_idx ON public.post_media (exercise_id) WHERE exercise_id IS NOT NULL;

-- ── post_likes ──────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.post_likes (
  post_id     uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);
COMMENT ON TABLE public.post_likes IS
  'One like per person per post. Written only by server/social/reactions.ts through social_post_like / social_post_unlike.';
-- The PK covers "the likes of a post"; this one covers "what a person liked" (GDPR export, the auth.users cascade).
CREATE INDEX post_likes_user_idx ON public.post_likes (user_id, created_at);

-- ── post_comments ───────────────────────────────────────────────────────────────────────────
CREATE TABLE public.post_comments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id     uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  author_id   uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  body        text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 500),
  created_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
COMMENT ON TABLE public.post_comments IS
  'Comments on a post (≤ 500 characters). Soft-deleted by the comment''s author or the post''s author (a deleted free post takes its comments with it). Written only by server/social/reactions.ts through social_comment_add / social_comment_delete.';
-- A post's live comments in order (the comment sheet, the counts on the feed).
CREATE INDEX post_comments_post_idx ON public.post_comments (post_id, created_at) WHERE deleted_at IS NULL;
CREATE INDEX post_comments_author_idx ON public.post_comments (author_id, created_at);

-- ── RLS: own rows readable; no client writes (the Worker uses the service role) ─────────────
ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_comments ENABLE ROW LEVEL SECURITY;

CREATE POLICY posts_select_own ON public.posts
  FOR SELECT TO authenticated
  USING (author_id = (select auth.uid()));
CREATE POLICY post_media_select_own ON public.post_media
  FOR SELECT TO authenticated
  USING (author_id = (select auth.uid()));
CREATE POLICY post_likes_select_own ON public.post_likes
  FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));
CREATE POLICY post_comments_select_own ON public.post_comments
  FOR SELECT TO authenticated
  USING (author_id = (select auth.uid()));

GRANT SELECT                         ON public.posts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.posts TO service_role;
REVOKE TRUNCATE ON public.posts FROM anon, authenticated;
GRANT SELECT                         ON public.post_media TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.post_media TO service_role;
REVOKE TRUNCATE ON public.post_media FROM anon, authenticated;
GRANT SELECT                         ON public.post_likes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.post_likes TO service_role;
REVOKE TRUNCATE ON public.post_likes FROM anon, authenticated;
GRANT SELECT                         ON public.post_comments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.post_comments TO service_role;
REVOKE TRUNCATE ON public.post_comments FROM anon, authenticated;

-- ── the private bucket `social` ─────────────────────────────────────────────────────────────
-- Post media and avatars. Same access model as exercise-media / covers: ONLY the Worker (service
-- role) writes and reads objects; no storage.objects policies for anon / authenticated on purpose;
-- the browser gets 1 h signed URLs minted by the server.
-- Paths: users/<authorId>/posts/<postId>/<uuid>.<ext>, users/<id>/avatar/<uuid>.<ext>.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'social',
  'social',
  false,
  52428800,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm']
)
ON CONFLICT (id) DO UPDATE SET
  public             = EXCLUDED.public,
  file_size_limit    = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;
