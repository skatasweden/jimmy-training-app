-- 20260828000017_personal_orgs.sql
-- Personal space (spec docs/superpowers/specs/2026-08-28-personal-space-public-programs-design.md §1).
-- Data + protection only:
--   * organizations.is_personal — the auto-created per-user space, invisible as an "organization" in the UI
--   * exactly ONE live personal org per user (partial unique index on created_by)
--   * a personal org can never be open (CHECK), never gains a second membership (trigger),
--     and is_personal is immutable after insert (trigger)
--   * create_organization_with_owner gains p_is_personal (old signature DROPPED — one implementation)
--   * backfill: every existing auth user gets a personal org + owner membership (same shape as the RPC)

-- ── 1. organizations.is_personal ────────────────────────────────────────────────────────────
ALTER TABLE public.organizations
  ADD COLUMN is_personal boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.organizations.is_personal IS
  'true = the auto-created personal space of created_by (one live per user, enforced by organizations_one_personal_per_user_idx). Never open, never more than one member, immutable after insert.';

ALTER TABLE public.organizations
  ADD CONSTRAINT organizations_personal_not_open CHECK (NOT (is_personal AND join_mode = 'open'));

-- active_organizations is `SELECT *` and froze its column list at creation — recreate (precedent: 0004).
CREATE OR REPLACE VIEW public.active_organizations
WITH (security_invoker = true) AS
  SELECT * FROM public.organizations WHERE deleted_at IS NULL;

-- ── 2. exactly one live personal org per user ───────────────────────────────────────────────
-- Same pattern as program_assignments_one_open_idx. created_by is ON DELETE SET NULL — NULLs
-- never collide, so an orphaned personal org (deleted user) cannot block anything.
CREATE UNIQUE INDEX organizations_one_personal_per_user_idx
  ON public.organizations (created_by) WHERE is_personal AND deleted_at IS NULL;

-- ── 3. is_personal is immutable after insert ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.organizations_is_personal_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.is_personal IS DISTINCT FROM OLD.is_personal THEN
    RAISE EXCEPTION 'org_is_personal_immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_organizations_is_personal_immutable
  BEFORE UPDATE OF is_personal ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.organizations_is_personal_immutable();
REVOKE EXECUTE ON FUNCTION public.organizations_is_personal_immutable() FROM PUBLIC, anon, authenticated;

-- ── 4. a personal org never gains a second membership ───────────────────────────────────────
-- Backs addMembership()'s TS refusal (403 personal_org). Only the creator's own owner row may
-- ever be inserted; created_by NULL (deleted user) closes the org entirely (fail closed).
CREATE OR REPLACE FUNCTION public.memberships_personal_org_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_personal boolean;
  v_created_by uuid;
BEGIN
  SELECT is_personal, created_by INTO v_is_personal, v_created_by
    FROM public.organizations WHERE id = NEW.org_id;
  IF v_is_personal AND (v_created_by IS NULL OR NEW.user_id <> v_created_by OR NEW.role <> 'owner') THEN
    RAISE EXCEPTION 'personal_org_members_locked' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_memberships_personal_org_guard
  BEFORE INSERT ON public.organization_memberships
  FOR EACH ROW EXECUTE FUNCTION public.memberships_personal_org_guard();
REVOKE EXECUTE ON FUNCTION public.memberships_personal_org_guard() FROM PUBLIC, anon, authenticated;

-- ── 5. create_organization_with_owner gains p_is_personal ───────────────────────────────────
-- CREATE OR REPLACE with a new parameter list would OVERLOAD, not replace — drop the old
-- signature so exactly one implementation exists (CLAUDE.md "Single Source Of Truth").
DROP FUNCTION public.create_organization_with_owner(text, text, uuid);

CREATE OR REPLACE FUNCTION public.create_organization_with_owner(
  p_name text, p_slug text, p_user_id uuid, p_is_personal boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org_id uuid;
BEGIN
  INSERT INTO public.organizations (name, slug, created_by, is_personal)
  VALUES (btrim(p_name), p_slug, p_user_id, p_is_personal)
  RETURNING id INTO v_org_id;

  INSERT INTO public.organization_memberships (org_id, user_id, role)
  VALUES (v_org_id, p_user_id, 'owner');

  RETURN v_org_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.create_organization_with_owner(text, text, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.create_organization_with_owner(text, text, uuid, boolean) TO service_role;

-- ── 6. backfill: every existing auth user gets a personal org + owner membership ────────────
-- Runs as postgres inside the migration (organizations has no INSERT grant for service_role by
-- design — TS goes through the RPC). Slug 'u-<32 hex of user id>' is deterministic and globally
-- unique; name falls back display_name → email local-part → 'Min träning' and is capped at the
-- 80-char name CHECK.
INSERT INTO public.organizations (name, slug, created_by, is_personal, join_mode)
SELECT COALESCE(
         NULLIF(btrim(left(pr.display_name, 80)), ''),
         NULLIF(btrim(left(split_part(u.email::text, '@', 1), 80)), ''),
         'Min träning'
       ),
       'u-' || replace(u.id::text, '-', ''),
       u.id, true, 'invite'
  FROM auth.users u
  LEFT JOIN public.user_profiles pr ON pr.id = u.id
 WHERE NOT EXISTS (
   SELECT 1 FROM public.organizations o
    WHERE o.created_by = u.id AND o.is_personal AND o.deleted_at IS NULL
 );

INSERT INTO public.organization_memberships (org_id, user_id, role)
SELECT o.id, o.created_by, 'owner'
  FROM public.organizations o
 WHERE o.is_personal AND o.created_by IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM public.organization_memberships m
      WHERE m.org_id = o.id AND m.user_id = o.created_by
   );
