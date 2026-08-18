-- 20260818000001_auth_core.sql
-- Slice 1 (auth core): user_profiles + user_events, the auth.users → profile triggers, the
-- append-only audit RPC and the session-revoke RPC. NO business logic here (CLAUDE.md
-- "Architecture"): tables, constraints, RLS, protection triggers, orchestration RPCs only.
-- Conventions: SET search_path on every function, (select auth.uid()) in policies, one policy
-- per verb, SECURITY DEFINER RPCs revoked from PUBLIC/anon/authenticated (supabase/MIGRATIONS.md).

-- ── generic updated_at maintenance ─────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ── user_profiles ──────────────────────────────────────────────────────────────────────────
CREATE TABLE public.user_profiles (
  id           uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL,
  email        text,
  locale       text NOT NULL DEFAULT 'sv' CHECK (locale IN ('sv', 'en')),
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.user_profiles IS 'One row per auth user, created by trigger on signup. Self-service writes only via /api/user (service role).';

CREATE TRIGGER trg_user_profiles_updated_at
  BEFORE UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ── user_events (append-only audit) ────────────────────────────────────────────────────────
CREATE TABLE public.user_events (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                   uuid NOT NULL,
  performed_by              uuid,
  user_display_name         text NOT NULL,
  performed_by_display_name text,
  org_id                    uuid,
  event_type                text NOT NULL CHECK (event_type IN (
                              'login', 'logout', 'profile_updated', 'password_changed',
                              'membership_created', 'membership_updated', 'membership_removed',
                              'org_created', 'org_updated', 'gdpr_data_exported')),
  occurred_at               timestamptz NOT NULL DEFAULT now(),
  ip_address                inet,
  user_agent                text,
  details                   jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at                timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.user_events IS 'Append-only user audit trail (login/logout, profile, memberships, GDPR). Slice 2 extends event_type with invitation_*.';
CREATE INDEX user_events_user_id_occurred_at_idx ON public.user_events (user_id, occurred_at DESC);

CREATE OR REPLACE FUNCTION public.trg_user_events_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'user_events are append-only — no UPDATE or DELETE allowed';
END;
$$;
CREATE TRIGGER trg_user_events_immutable
  BEFORE UPDATE OR DELETE ON public.user_events
  FOR EACH ROW EXECUTE FUNCTION public.trg_user_events_immutable();

-- ── the audit RPC (the ONLY writer the Worker uses) ────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.insert_user_event(
  p_user_id      uuid,
  p_performed_by uuid DEFAULT NULL,
  p_event_type   text DEFAULT 'login',
  p_org_id       uuid DEFAULT NULL,
  p_ip_address   inet DEFAULT NULL,
  p_user_agent   text DEFAULT NULL,
  p_details      jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_name      text;
  v_performer_name text;
  v_event_id       uuid;
BEGIN
  SELECT display_name INTO v_user_name FROM public.user_profiles WHERE id = p_user_id;
  IF p_performed_by IS NOT NULL THEN
    SELECT display_name INTO v_performer_name FROM public.user_profiles WHERE id = p_performed_by;
  END IF;

  INSERT INTO public.user_events (
    user_id, performed_by, user_display_name, performed_by_display_name,
    org_id, event_type, ip_address, user_agent, details)
  VALUES (
    p_user_id, p_performed_by, COALESCE(v_user_name, 'Unknown user'),
    CASE WHEN p_performed_by IS NULL THEN NULL ELSE COALESCE(v_performer_name, 'Unknown user') END,
    p_org_id, p_event_type, p_ip_address, p_user_agent, COALESCE(p_details, '{}'::jsonb))
  RETURNING id INTO v_event_id;

  RETURN v_event_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.insert_user_event(uuid, uuid, text, uuid, inet, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.insert_user_event(uuid, uuid, text, uuid, inet, text, jsonb) TO service_role;

-- ── auth.users → profile ───────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.user_profiles (id, display_name, email)
  VALUES (
    NEW.id,
    COALESCE(NULLIF(NEW.raw_user_meta_data->>'display_name', ''), split_part(NEW.email::text, '@', 1)),
    NEW.email
  );
  RETURN NEW;
END;
$$;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE OR REPLACE FUNCTION public.handle_user_updated()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.user_profiles SET email = NEW.email WHERE id = NEW.id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER on_auth_user_updated
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_user_updated();

-- ── profile diff → user_events (self-service is the only writer in slice 1) ────────────────
CREATE OR REPLACE FUNCTION public.trg_user_event_profile_updated()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_changes jsonb := '{}'::jsonb;
BEGIN
  IF OLD.display_name IS DISTINCT FROM NEW.display_name THEN
    v_changes := v_changes || jsonb_build_object('display_name', jsonb_build_object('old', OLD.display_name, 'new', NEW.display_name));
  END IF;
  IF OLD.email IS DISTINCT FROM NEW.email THEN
    v_changes := v_changes || jsonb_build_object('email', jsonb_build_object('old', OLD.email, 'new', NEW.email));
  END IF;
  IF OLD.locale IS DISTINCT FROM NEW.locale THEN
    v_changes := v_changes || jsonb_build_object('locale', jsonb_build_object('old', OLD.locale, 'new', NEW.locale));
  END IF;
  IF OLD.is_active IS DISTINCT FROM NEW.is_active THEN
    v_changes := v_changes || jsonb_build_object('is_active', jsonb_build_object('old', OLD.is_active, 'new', NEW.is_active));
  END IF;

  IF v_changes = '{}'::jsonb THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.user_events (user_id, performed_by, user_display_name, performed_by_display_name, event_type, details)
  VALUES (NEW.id, NEW.id, NEW.display_name, NEW.display_name, 'profile_updated', v_changes);
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_user_event_profile_updated
  AFTER UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.trg_user_event_profile_updated();

-- ── session revoke (G7: membership removal / credential change revokes sessions) ────────────
CREATE OR REPLACE FUNCTION public.revoke_user_sessions(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Deleting the session cascades its refresh_tokens; the explicit sweep catches legacy rows
  -- with session_id NULL. auth.refresh_tokens.user_id is varchar, hence the cast.
  DELETE FROM auth.sessions WHERE user_id = p_user_id;
  DELETE FROM auth.refresh_tokens WHERE user_id = p_user_id::text;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.revoke_user_sessions(uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.revoke_user_sessions(uuid) TO service_role;

-- ── RLS: read-own only; all writes go through the Worker (service role) ────────────────────
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_events   ENABLE ROW LEVEL SECURITY;

CREATE POLICY user_profiles_select_own ON public.user_profiles
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = id);

CREATE POLICY user_events_select_own ON public.user_events
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

-- ── table grants ────────────────────────────────────────────────────────────────────────────
-- Supabase's default privileges for tables created by the migration role (`postgres`) grant
-- only TRUNCATE/REFERENCES/TRIGGER/MAINTAIN to anon/authenticated/service_role — NOT
-- SELECT/INSERT/UPDATE/DELETE. RLS policies alone are inert without a matching GRANT (and
-- service_role, which bypasses RLS, still needs the base GRANT to touch the table at all).
-- `authenticated` gets SELECT to match the policies above; `service_role` (the Worker) gets
-- what `server/user/routes.ts` needs directly. `insert_user_event` is SECURITY DEFINER (runs as
-- the function owner, no grant needed for its own INSERT), but `trg_user_event_profile_updated`
-- is a plain (invoker-rights) trigger fired by the service-role UPDATE on user_profiles, so
-- service_role needs its own INSERT on user_events for that trigger's row to land.
GRANT SELECT ON public.user_profiles TO authenticated, service_role;
GRANT UPDATE ON public.user_profiles TO service_role;
GRANT SELECT ON public.user_events   TO authenticated, service_role;
GRANT INSERT ON public.user_events   TO service_role;
