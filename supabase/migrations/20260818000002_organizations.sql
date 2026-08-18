-- 20260818000002_organizations.sql
-- Slice 1 (tenant): organizations + organization_memberships, the client-callable is_org_member()
-- (RLS + future Realtime), the atomic create-org-with-owner RPC (orchestration only), RLS and
-- the active_organizations view. Audit events for org_created/org_updated/membership_* are
-- written from the route engines in TS where the performer is known (spec §3.2) — no audit
-- trigger here. Last-owner protection lives in TS (spec D7), not in a trigger.

CREATE TABLE public.organizations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  slug       text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
COMMENT ON TABLE public.organizations IS 'The tenant. Soft-deleted via deleted_at; always filter deleted_at IS NULL or use active_organizations.';

CREATE TRIGGER trg_organizations_updated_at
  BEFORE UPDATE ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.organization_memberships (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('owner', 'coach', 'athlete')),
  invited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, user_id)
);
COMMENT ON TABLE public.organization_memberships IS 'Who belongs to which org with which role. Owner membership is created atomically with the org.';
CREATE INDEX organization_memberships_user_id_idx ON public.organization_memberships (user_id);

-- ── is_org_member: client-callable, used by RLS below and by Realtime later ─────────────────
CREATE OR REPLACE FUNCTION public.is_org_member(_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_memberships m
    WHERE m.org_id = _org_id AND m.user_id = (select auth.uid())
  );
$$;
REVOKE EXECUTE ON FUNCTION public.is_org_member(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.is_org_member(uuid) TO authenticated, service_role;

-- ── atomic create (orchestration only — slug + validation happen in server/organization/) ──
CREATE OR REPLACE FUNCTION public.create_organization_with_owner(p_name text, p_slug text, p_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org_id uuid;
BEGIN
  INSERT INTO public.organizations (name, slug, created_by)
  VALUES (btrim(p_name), p_slug, p_user_id)
  RETURNING id INTO v_org_id;

  INSERT INTO public.organization_memberships (org_id, user_id, role)
  VALUES (v_org_id, p_user_id, 'owner');

  RETURN v_org_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.create_organization_with_owner(text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.create_organization_with_owner(text, text, uuid) TO service_role;

-- ── RLS: members read; no client writes (Worker + service role only) ───────────────────────
ALTER TABLE public.organizations            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_memberships ENABLE ROW LEVEL SECURITY;

CREATE POLICY organizations_select_member ON public.organizations
  FOR SELECT TO authenticated
  USING (public.is_org_member(id));

CREATE POLICY organization_memberships_select_member ON public.organization_memberships
  FOR SELECT TO authenticated
  USING (public.is_org_member(org_id));

-- ── table grants ────────────────────────────────────────────────────────────────────────────
-- Same gap as 20260818000001_auth_core.sql: tables created by the migration role (`postgres`)
-- default to Dxtm-only for anon/authenticated/service_role, so the SELECT policies above are
-- inert without a matching GRANT. `authenticated` gets SELECT to match them. `service_role`
-- (the Worker) gets what its direct queries need: SELECT on organizations for reads,
-- UPDATE for server/organization/update.ts (org rename), DELETE for the hard-delete test seam
-- `deleteOrg` in tests/helpers/users.ts — org CREATE never needs a base grant here, it only ever
-- flows through the SECURITY DEFINER `create_organization_with_owner` RPC, which runs as its
-- owner and needs no table grant of its own. `organization_memberships` keeps
-- SELECT/INSERT/UPDATE/DELETE for service_role: server/organization/{update,members}.ts
-- UPDATE/DELETE memberships (role change / remove), and the test seam `addMember` INSERTs
-- directly with the service-role `admin` client. `anon` gets nothing on either table.
GRANT SELECT                         ON public.organizations            TO authenticated;
GRANT SELECT, UPDATE, DELETE         ON public.organizations            TO service_role;
GRANT SELECT                         ON public.organization_memberships TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.organization_memberships TO service_role;

-- ── active view (security_invoker so RLS of the caller applies, not the view owner's) ──────
CREATE VIEW public.active_organizations
WITH (security_invoker = true) AS
  SELECT * FROM public.organizations WHERE deleted_at IS NULL;
