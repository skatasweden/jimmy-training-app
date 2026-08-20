-- 20260820000014_api_keys_revoke_trigger_definer.sql
-- JT-F010 (PENDING-SECURITY-REVIEW.md): the membership-revoke trigger for API keys ran SECURITY
-- INVOKER. When GoTrue deletes an auth.users row (admin API — the future delete-account path and
-- every operator cleanup), the FK cascade removes the user's organization_memberships, which fires
-- trg_api_keys_membership_revoke UNDER GoTrue's role `supabase_auth_admin` — a role with no grants
-- on public.api_keys → "Database error deleting user" (seen in prod 2026-08-20). A protection
-- trigger must not depend on the caller's grants: make it SECURITY DEFINER (owner = postgres), keep
-- the pinned search_path, keep EXECUTE revoked from client roles (trigger firing does not need it).
-- Forward-only; the function body is unchanged (20260819000012_api_keys.sql §4).

ALTER FUNCTION public.api_keys_membership_revoke() SECURITY DEFINER;
ALTER FUNCTION public.api_keys_membership_revoke() SET search_path = public, pg_temp;
REVOKE EXECUTE ON FUNCTION public.api_keys_membership_revoke() FROM PUBLIC, anon, authenticated;
COMMENT ON FUNCTION public.api_keys_membership_revoke() IS
  'Protection trigger (AFTER DELETE / UPDATE OF role ON organization_memberships): revokes the member''s API keys on membership loss or coach→athlete downgrade. SECURITY DEFINER since 20260820000014 so it also works inside the auth.users delete cascade (GoTrue runs as supabase_auth_admin) — JT-F010.';
