-- Logged sessions (2026-12-16, the owner's list §2):
--   1. The note and how hard it felt (athlete_notes, rpe_session) can change on a finished
--      session — server/session/notes.ts. What was trained (status, snapshot, times, the sets)
--      stays immutable. deleted_at stays free: deleting / restoring a session is
--      server/session/remove.ts (soft, always undoable).
--   2. A correction keeps the date of the session it replaces: server/session/correct.ts copies
--      started_at; session_complete gives the correction the original's completed_at.
--   3. An imported session (POST /api/v1/sessions?date=) lands on the day it was trained: the new
--      parameter p_completed_at (DEFAULT NULL = now(), so a Worker built before this migration
--      still completes sessions).
--
-- Down (run by hand): restore workout_sessions_completed_guard from
-- 20260819000010_workout_sessions.sql; DROP FUNCTION session_complete(uuid, uuid, text, numeric,
-- jsonb, uuid, text, timestamptz) and recreate it from 20261126500003_social_feed.sql.

CREATE OR REPLACE FUNCTION public.workout_sessions_completed_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.status = 'completed' THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.org_id IS DISTINCT FROM OLD.org_id
       OR NEW.athlete_user_id IS DISTINCT FROM OLD.athlete_user_id
       OR NEW.prescription_snapshot IS DISTINCT FROM OLD.prescription_snapshot
       OR NEW.started_at IS DISTINCT FROM OLD.started_at
       OR NEW.completed_at IS DISTINCT FROM OLD.completed_at THEN
      RAISE EXCEPTION 'session_completed_immutable' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP FUNCTION IF EXISTS public.session_complete(uuid, uuid, text, numeric, jsonb, uuid, text);

CREATE OR REPLACE FUNCTION public.session_complete(
  p_session_id uuid, p_org_id uuid, p_athlete_notes text, p_rpe numeric, p_advance jsonb, p_supersedes uuid, p_description text DEFAULT NULL,
  p_completed_at timestamptz DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_athlete uuid;
  v_item uuid;
  v_completed timestamptz;
BEGIN
  -- a correction keeps the original's finish time (its date in history, stats and the feed)
  IF p_supersedes IS NOT NULL THEN
    SELECT completed_at INTO v_completed FROM public.workout_sessions WHERE id = p_supersedes AND org_id = p_org_id;
  END IF;

  UPDATE public.workout_sessions
     SET status = 'completed', completed_at = COALESCE(p_completed_at, v_completed, now()), athlete_notes = p_athlete_notes, rpe_session = p_rpe
   WHERE id = p_session_id AND org_id = p_org_id AND status = 'in_progress' AND deleted_at IS NULL
   RETURNING athlete_user_id INTO v_athlete;
  IF v_athlete IS NULL THEN
    RAISE EXCEPTION 'session_not_in_progress' USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO public.posts (id, session_id, author_id, description, published_at)
  VALUES (p_session_id, p_session_id, v_athlete, NULLIF(p_description, ''), now())
  ON CONFLICT (id) DO UPDATE SET description = EXCLUDED.description, published_at = EXCLUDED.published_at;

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
    UPDATE public.assignment_plan_items
       SET session_id = p_session_id
     WHERE session_id = p_supersedes AND org_id = p_org_id;
    UPDATE public.post_media m
       SET post_id = p_session_id,
           position = m.position + COALESCE((SELECT max(x.position) + 1 FROM public.post_media x WHERE x.post_id = p_session_id), 0)
     WHERE m.post_id = p_supersedes AND m.author_id = v_athlete;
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
REVOKE EXECUTE ON FUNCTION public.session_complete(uuid, uuid, text, numeric, jsonb, uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.session_complete(uuid, uuid, text, numeric, jsonb, uuid, text, timestamptz) TO service_role;
