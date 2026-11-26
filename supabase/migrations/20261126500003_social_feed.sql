-- 20261126500003_social_feed.sql
-- Social (docs/superpowers/specs/2026-11-26-social-feed-design.md §5.4, §5.5): the writes that must
-- land together with their side effects —
--   * a like / a comment and the notification it writes (or removes);
--   * session_complete: the session's post in the same transaction as the completion (and, for a
--     correction, the original post's media, place in the feed, likes and comments moving over).
--
-- Who may like, comment or read is decided in server/social/ (canSeeAuthor — the author and the
-- author's accepted followers); these functions are orchestration only. A like is not training
-- data (unlike hard-deletes it); a comment is soft-deleted (deleted_at) by its author or by the
-- post's author.
--   * social_post_delete: a free post (or the unshared post of a session that was never finished)
--     deleted for real — its media rows, likes, comments and notifications go with it by cascade —
--     answering the Storage objects of the media it took, so server/social/post.ts removes them;
--   * social_post_edit: a free post's description and its whole media list changed in ONE step
--     (the edit sheet's Spara, PATCH /posts/{id} with `media`).

-- ── RPCs: a like / comment and its notification, atomically ─────────────────────────────────

-- Like a post. Idempotent. Returns true when a like was added. The author is told (never about their own like).
CREATE OR REPLACE FUNCTION public.social_post_like(p_user uuid, p_post uuid)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_author uuid;
  v_added  boolean;
BEGIN
  SELECT author_id INTO v_author FROM public.posts WHERE id = p_post;
  IF v_author IS NULL THEN
    RAISE EXCEPTION 'post_not_found' USING ERRCODE = 'no_data_found';
  END IF;
  INSERT INTO public.post_likes (post_id, user_id) VALUES (p_post, p_user)
  ON CONFLICT (post_id, user_id) DO NOTHING;
  v_added := FOUND;
  IF v_added AND v_author <> p_user THEN
    INSERT INTO public.notifications (recipient_id, actor_id, kind, post_id)
    VALUES (v_author, p_user, 'like', p_post)
    ON CONFLICT (recipient_id, actor_id, post_id) WHERE kind = 'like'
    DO UPDATE SET created_at = now(), read_at = NULL;
  END IF;
  RETURN v_added;
END;
$$;

-- Unlike. Idempotent. The like notification goes with it. Returns true when a like was removed.
CREATE OR REPLACE FUNCTION public.social_post_unlike(p_user uuid, p_post uuid)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_removed boolean;
BEGIN
  DELETE FROM public.post_likes WHERE post_id = p_post AND user_id = p_user;
  v_removed := FOUND;
  DELETE FROM public.notifications WHERE kind = 'like' AND actor_id = p_user AND post_id = p_post;
  RETURN v_removed;
END;
$$;

-- Add a comment (body already validated). The post's author is told unless it is their own comment.
CREATE OR REPLACE FUNCTION public.social_comment_add(p_author uuid, p_post uuid, p_body text)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_post_author uuid;
  v_id uuid;
BEGIN
  SELECT author_id INTO v_post_author FROM public.posts WHERE id = p_post;
  IF v_post_author IS NULL THEN
    RAISE EXCEPTION 'post_not_found' USING ERRCODE = 'no_data_found';
  END IF;
  INSERT INTO public.post_comments (post_id, author_id, body) VALUES (p_post, p_author, p_body)
  RETURNING id INTO v_id;
  IF v_post_author <> p_author THEN
    INSERT INTO public.notifications (recipient_id, actor_id, kind, post_id, comment_id)
    VALUES (v_post_author, p_author, 'comment', p_post, v_id);
  END IF;
  RETURN v_id;
END;
$$;

-- Soft-delete a comment and remove its notification. Returns false when it was already gone.
CREATE OR REPLACE FUNCTION public.social_comment_delete(p_comment uuid)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.post_comments SET deleted_at = now() WHERE id = p_comment AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  DELETE FROM public.notifications WHERE comment_id = p_comment;
  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.social_post_like(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.social_post_like(uuid, uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.social_post_unlike(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.social_post_unlike(uuid, uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.social_comment_add(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.social_comment_add(uuid, uuid, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.social_comment_delete(uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.social_comment_delete(uuid) TO service_role;

-- ── session_complete: + the session's post, in the same transaction ─────────────────────────
-- New parameter p_description (the post's text, NULL = empty; DEFAULT NULL so a Worker built
-- before this migration — prod during a deploy, another worktree on the shared local DB — still
-- completes sessions, with an empty post). The post may already exist unpublished: media added
-- while the session was in progress create it (server/social/media.ts). Completing publishes it.
-- A correction (p_supersedes) also moves the replaced session's post content onto the correction:
-- its images and videos (after the correction's own, in order), its place in the feed
-- (published_at), its likes, comments and their notifications — fixing a wrong set never wipes
-- the photos or what people said about the session.
DROP FUNCTION IF EXISTS public.session_complete(uuid, uuid, text, numeric, jsonb, uuid);

CREATE OR REPLACE FUNCTION public.session_complete(
  p_session_id uuid, p_org_id uuid, p_athlete_notes text, p_rpe numeric, p_advance jsonb, p_supersedes uuid, p_description text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_athlete uuid;
  v_item uuid;
BEGIN
  UPDATE public.workout_sessions
     SET status = 'completed', completed_at = now(), athlete_notes = p_athlete_notes, rpe_session = p_rpe
   WHERE id = p_session_id AND org_id = p_org_id AND status = 'in_progress' AND deleted_at IS NULL
   RETURNING athlete_user_id INTO v_athlete;
  IF v_athlete IS NULL THEN
    RAISE EXCEPTION 'session_not_in_progress' USING ERRCODE = 'check_violation';
  END IF;

  -- The post beside the session (its id = the session id), shown from now on.
  INSERT INTO public.posts (id, session_id, author_id, description, published_at)
  VALUES (p_session_id, p_session_id, v_athlete, NULLIF(p_description, ''), now())
  ON CONFLICT (id) DO UPDATE SET description = EXCLUDED.description, published_at = EXCLUDED.published_at;

  -- shape-checked before the ::uuid casts: a malformed p_advance (bad ids, wrong keys) is
  -- IGNORED, not raised — the session has already completed above, and a logged workout must
  -- never be lost to a malformed advance payload.
  IF p_advance IS NOT NULL AND jsonb_typeof(p_advance) = 'object'
     AND (p_advance->>'item_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     AND (p_advance->>'assignment_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  THEN
    UPDATE public.assignment_plan_items
       SET status = 'done', status_changed_at = now(), session_id = p_session_id
     WHERE id = (p_advance->>'item_id')::uuid
       AND org_id = p_org_id
       AND assignment_id = (p_advance->>'assignment_id')::uuid
       AND status = 'planned'
     RETURNING id INTO v_item;
    IF v_item IS NOT NULL THEN
      PERFORM public.plan_autocomplete((p_advance->>'assignment_id')::uuid, p_org_id);
    END IF;
  END IF;

  IF p_supersedes IS NOT NULL THEN
    UPDATE public.workout_sessions
       SET deleted_at = now()
     WHERE id = p_supersedes AND org_id = p_org_id AND athlete_user_id = v_athlete AND deleted_at IS NULL;
    -- fix round 1, IMPORTANT 2: re-point the plan item's session link at the correction — the item
    -- was already finished by the ORIGINAL session (p_supersedes); leaving session_id on the
    -- soft-deleted original would 404 the athlete's own queue. session_id is cascade-mutable on a
    -- finished item (the terminal guard does not freeze it), so this UPDATE is legal.
    UPDATE public.assignment_plan_items
       SET session_id = p_session_id
     WHERE session_id = p_supersedes AND org_id = p_org_id;
    -- the replaced session's images and videos follow the correction (after its own, in order)
    UPDATE public.post_media m
       SET post_id = p_session_id,
           position = m.position + COALESCE((SELECT max(x.position) + 1 FROM public.post_media x WHERE x.post_id = p_session_id), 0)
     WHERE m.post_id = p_supersedes AND m.author_id = v_athlete;
    -- the post keeps its place in the feed, and what people said about it
    UPDATE public.posts p
       SET published_at = o.published_at
      FROM public.posts o
     WHERE p.id = p_session_id AND o.id = p_supersedes AND o.author_id = v_athlete AND o.published_at IS NOT NULL;
    INSERT INTO public.post_likes (post_id, user_id, created_at)
    SELECT p_session_id, l.user_id, l.created_at FROM public.post_likes l WHERE l.post_id = p_supersedes
    ON CONFLICT (post_id, user_id) DO NOTHING;
    DELETE FROM public.post_likes WHERE post_id = p_supersedes;
    UPDATE public.post_comments SET post_id = p_session_id WHERE post_id = p_supersedes;
    UPDATE public.notifications SET post_id = p_session_id WHERE post_id = p_supersedes AND recipient_id = v_athlete;
  END IF;

  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.session_complete(uuid, uuid, text, numeric, jsonb, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.session_complete(uuid, uuid, text, numeric, jsonb, uuid, text) TO service_role;

-- ── backfill: every completed session already logged gets its (empty) post ──────────────────
INSERT INTO public.posts (id, session_id, author_id, description, published_at, created_at, updated_at)
SELECT s.id, s.id, s.athlete_user_id, NULL, COALESCE(s.completed_at, s.started_at), COALESCE(s.completed_at, s.started_at), COALESCE(s.completed_at, s.started_at)
  FROM public.workout_sessions s
 WHERE s.status = 'completed' AND s.deleted_at IS NULL
ON CONFLICT (id) DO NOTHING;

-- ── RPCs: a post deleted, a free post edited — atomically ───────────────────────────────────
-- Both lock the post row first (FOR UPDATE): an upload that is inserting its post_media row holds
-- a KEY SHARE lock on the post for the foreign key, so the lock waits for it and then sees its row;
-- an upload that comes later waits for this transaction and then fails on the foreign key (the
-- media engine removes its object). No file is left without a row, and no row without its file.

-- Delete a post for real. p_session_draft = false: the author's FREE post (session_id NULL), shared
-- or not. p_session_draft = true: the author's never-shared post of a session (session_id = id,
-- published_at NULL — a session abandoned with media on it). Returns the deleted media's objects
-- ([{ object, poster }]) — or NULL when there is no such post.
CREATE OR REPLACE FUNCTION public.social_post_delete(p_post uuid, p_author uuid, p_session_draft boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id      uuid;
  v_objects jsonb;
BEGIN
  SELECT p.id INTO v_id
    FROM public.posts p
   WHERE p.id = p_post AND p.author_id = p_author
     AND CASE WHEN p_session_draft THEN p.session_id = p.id AND p.published_at IS NULL ELSE p.session_id IS NULL END
     FOR UPDATE;
  IF v_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('object', m.object, 'poster', m.poster)), '[]'::jsonb)
    INTO v_objects
    FROM public.post_media m
   WHERE m.post_id = v_id;
  DELETE FROM public.posts WHERE id = v_id;
  RETURN v_objects;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.social_post_delete(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.social_post_delete(uuid, uuid, boolean) TO service_role;

-- Change the author's FREE post in one step: its description becomes p_description, and its media
-- become exactly p_media, in that order. Each id is one of the post's own media or a medium of one
-- of the author's own never-shared free drafts — where the edit sheet puts a file it uploads before
-- Spara, so nobody sees it until then; it moves onto the post here (its Storage path stays where it
-- was uploaded). The post's media left out are deleted. The rules (≤ 10, text or media once shared)
-- are checked by server/social/post.ts before the call. Returns the deleted media's objects
-- ([{ object, poster }]). Raises post_not_found / invalid_media.
CREATE OR REPLACE FUNCTION public.social_post_edit(p_post uuid, p_author uuid, p_description text, p_media uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_found   integer;
  v_removed jsonb;
BEGIN
  PERFORM 1 FROM public.posts WHERE id = p_post AND author_id = p_author AND session_id IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'post_not_found' USING ERRCODE = 'no_data_found';
  END IF;
  -- the drafts the new media come from, locked too (in id order — two edits never deadlock)
  PERFORM 1
     FROM public.posts d
    WHERE d.id IN (SELECT m.post_id FROM public.post_media m WHERE m.id = ANY (p_media) AND m.post_id <> p_post)
    ORDER BY d.id
      FOR UPDATE;
  SELECT count(*) INTO v_found
    FROM public.post_media m
    JOIN public.posts d ON d.id = m.post_id
   WHERE m.id = ANY (p_media)
     AND m.author_id = p_author
     AND d.author_id = p_author
     AND (d.id = p_post OR (d.session_id IS NULL AND d.published_at IS NULL));
  IF v_found <> cardinality(p_media) THEN
    RAISE EXCEPTION 'invalid_media' USING ERRCODE = 'check_violation';
  END IF;

  WITH gone AS (
    DELETE FROM public.post_media WHERE post_id = p_post AND NOT (id = ANY (p_media)) RETURNING object, poster
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('object', g.object, 'poster', g.poster)), '[]'::jsonb) INTO v_removed FROM gone g;

  UPDATE public.post_media m
     SET post_id = p_post, position = u.ord - 1
    FROM unnest(p_media) WITH ORDINALITY AS u(id, ord)
   WHERE m.id = u.id;

  UPDATE public.posts SET description = NULLIF(p_description, '') WHERE id = p_post;
  RETURN v_removed;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.social_post_edit(uuid, uuid, text, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.social_post_edit(uuid, uuid, text, uuid[]) TO service_role;
