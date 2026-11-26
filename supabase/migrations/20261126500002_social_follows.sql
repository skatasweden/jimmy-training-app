-- 20261126500002_social_follows.sql
-- Social (docs/superpowers/specs/2026-11-26-social-feed-design.md §5.2, §5.3): a profile
-- picture + a short bio on user_profiles, ONE-WAY follow requests that the followed person accepts
-- (like a private Instagram account), and the notifications that tell people about them.
--
-- Every write comes from the Worker (service role) through the social engines in server/social/:
-- the follow writes and their notifications happen together in the three RPCs below (atomic
-- orchestration only — who may follow whom is decided in server/social/follow.ts). A follow is
-- not training data: declining, cancelling, unfollowing and removing a follower hard-delete it.

-- ── user_profiles: avatar + bio ─────────────────────────────────────────────────────────────
-- avatar = { path, mime, size_bytes } in the private bucket `social` (users/<id>/avatar/<uuid>.<ext>),
-- written ONLY by server/social/profile.ts after THE media engine checked the bytes. The browser
-- only ever sees a 1 h signed URL.
ALTER TABLE public.user_profiles
  ADD COLUMN avatar jsonb CHECK (avatar IS NULL OR jsonb_typeof(avatar) = 'object'),
  ADD COLUMN bio    text  CHECK (bio IS NULL OR char_length(bio) <= 160);
COMMENT ON COLUMN public.user_profiles.avatar IS 'Profile picture: { path, mime, size_bytes } in the private bucket social. Shown to everybody who finds the person (search, profile header).';
COMMENT ON COLUMN public.user_profiles.bio IS 'A short line about the person (≤ 160 characters), shown on their profile before and after a follow is accepted.';

-- ── follows ─────────────────────────────────────────────────────────────────────────────────
-- One-way: (follower → followee). A accepting B's request lets B see A — not the reverse.
CREATE TABLE public.follows (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  follower_id  uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  followee_id  uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  accepted_at  timestamptz,
  CONSTRAINT follows_not_self CHECK (follower_id <> followee_id),
  CONSTRAINT follows_accepted_at CHECK ((status = 'accepted') = (accepted_at IS NOT NULL)),
  CONSTRAINT follows_pair_unique UNIQUE (follower_id, followee_id)
);
COMMENT ON TABLE public.follows IS
  'Follow requests (pending) and follows (accepted), one-way follower → followee. Only accepted followers see the followee''s training (server/social/visibility.ts canSeeAuthor). Written only by server/social/follow.ts through the social_follow_* RPCs.';

-- follows_pair_unique covers "whom do I follow" (follower_id first); this one covers "who follows me".
CREATE INDEX follows_followee_idx ON public.follows (followee_id, status);

-- ── notifications ───────────────────────────────────────────────────────────────────────────
CREATE TABLE public.notifications (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id  uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  actor_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('follow_request', 'follow_accepted', 'like', 'comment')),
  post_id       uuid REFERENCES public.posts(id) ON DELETE CASCADE,
  comment_id    uuid REFERENCES public.post_comments(id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  read_at       timestamptz,
  -- Nobody is told about their own action (a like on your own post writes no row).
  CONSTRAINT notifications_not_self CHECK (recipient_id <> actor_id),
  CONSTRAINT notifications_post_kinds CHECK ((kind IN ('like', 'comment')) = (post_id IS NOT NULL)),
  CONSTRAINT notifications_comment_kind CHECK ((kind = 'comment') = (comment_id IS NOT NULL))
);
COMMENT ON TABLE public.notifications IS
  'What happened to the recipient (a follow request, an accepted request, a like, a comment). Written ONLY by the social engines in the same RPC as the action; read_at set when the person opens the notification page. Realtime (INSERT/UPDATE filtered by recipient_id) drives the unread badge.';

CREATE INDEX notifications_recipient_created_idx ON public.notifications (recipient_id, created_at DESC);
CREATE INDEX notifications_recipient_unread_idx ON public.notifications (recipient_id) WHERE read_at IS NULL;
CREATE INDEX notifications_actor_idx ON public.notifications (actor_id);
CREATE INDEX notifications_post_idx ON public.notifications (post_id) WHERE post_id IS NOT NULL;
CREATE INDEX notifications_comment_idx ON public.notifications (comment_id) WHERE comment_id IS NOT NULL;
-- At most one follow notification of each kind between two people (re-requests refresh it).
CREATE UNIQUE INDEX notifications_follow_once_idx ON public.notifications (recipient_id, actor_id, kind)
  WHERE kind IN ('follow_request', 'follow_accepted');
-- At most one like notification per person per post (like → unlike → like refreshes it).
CREATE UNIQUE INDEX notifications_like_once_idx ON public.notifications (recipient_id, actor_id, post_id) WHERE kind = 'like';

-- ── RLS: read own rows; no client writes (the Worker uses the service role) ─────────────────
ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY follows_select_own ON public.follows
  FOR SELECT TO authenticated
  USING (follower_id = (select auth.uid()) OR followee_id = (select auth.uid()));
-- Also what Realtime checks before it sends a notification row to a subscriber.
CREATE POLICY notifications_select_own ON public.notifications
  FOR SELECT TO authenticated
  USING (recipient_id = (select auth.uid()));

GRANT SELECT                         ON public.follows TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.follows TO service_role;
REVOKE TRUNCATE ON public.follows FROM anon, authenticated;
GRANT SELECT                         ON public.notifications TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notifications TO service_role;
REVOKE TRUNCATE ON public.notifications FROM anon, authenticated;

-- ── Realtime: the unread badge ──────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;
END;
$$;

-- ── RPCs: a follow write and its notification, atomically ───────────────────────────────────
-- Orchestration only. server/social/follow.ts has already decided the caller may do this (not
-- themselves, the other person exists and is active, the right side of the pair acts).

-- Ask to follow. Idempotent: an existing row (pending or accepted) is left as it is.
-- Returns { status, created }.
CREATE OR REPLACE FUNCTION public.social_follow_request(p_follower uuid, p_followee uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status text;
BEGIN
  INSERT INTO public.follows (follower_id, followee_id)
  VALUES (p_follower, p_followee)
  ON CONFLICT (follower_id, followee_id) DO NOTHING
  RETURNING status INTO v_status;

  IF v_status IS NULL THEN
    SELECT status INTO v_status FROM public.follows WHERE follower_id = p_follower AND followee_id = p_followee;
    RETURN jsonb_build_object('status', v_status, 'created', false);
  END IF;

  INSERT INTO public.notifications (recipient_id, actor_id, kind)
  VALUES (p_followee, p_follower, 'follow_request')
  ON CONFLICT (recipient_id, actor_id, kind) WHERE kind IN ('follow_request', 'follow_accepted')
  DO UPDATE SET created_at = now(), read_at = NULL;

  RETURN jsonb_build_object('status', v_status, 'created', true);
END;
$$;

-- Accept a pending request: the follow becomes accepted, the request notification goes, the
-- follower is told. Returns false when there was no pending request.
CREATE OR REPLACE FUNCTION public.social_follow_accept(p_followee uuid, p_follower uuid)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.follows
     SET status = 'accepted', accepted_at = now()
   WHERE follower_id = p_follower AND followee_id = p_followee AND status = 'pending';
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  DELETE FROM public.notifications
   WHERE recipient_id = p_followee AND actor_id = p_follower AND kind = 'follow_request';

  INSERT INTO public.notifications (recipient_id, actor_id, kind)
  VALUES (p_follower, p_followee, 'follow_accepted')
  ON CONFLICT (recipient_id, actor_id, kind) WHERE kind IN ('follow_request', 'follow_accepted')
  DO UPDATE SET created_at = now(), read_at = NULL;

  RETURN true;
END;
$$;

-- Remove a follow in either state (cancel a request, decline it, unfollow, remove a follower) and
-- the follow notifications between the two. p_status limits it to one state (decline = 'pending');
-- NULL = whatever it is. Returns the status the deleted row had, or NULL when there was none.
CREATE OR REPLACE FUNCTION public.social_follow_delete(p_follower uuid, p_followee uuid, p_status text)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status text;
BEGIN
  DELETE FROM public.follows
   WHERE follower_id = p_follower AND followee_id = p_followee
     AND (p_status IS NULL OR status = p_status)
  RETURNING status INTO v_status;
  IF v_status IS NULL THEN
    RETURN NULL;
  END IF;

  DELETE FROM public.notifications
   WHERE (recipient_id = p_followee AND actor_id = p_follower AND kind = 'follow_request')
      OR (recipient_id = p_follower AND actor_id = p_followee AND kind = 'follow_accepted');

  RETURN v_status;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.social_follow_request(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.social_follow_request(uuid, uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.social_follow_accept(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.social_follow_accept(uuid, uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.social_follow_delete(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.social_follow_delete(uuid, uuid, text) TO service_role;
