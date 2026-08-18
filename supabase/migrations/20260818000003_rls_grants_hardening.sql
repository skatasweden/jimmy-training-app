-- 20260818000003_rls_grants_hardening.sql
-- RLS/grants hardening found in the slice-1 final review (JT-F004, JT-F005 —
-- PENDING-SECURITY-REVIEW.md). Three independent gaps, all defaults on this stack, none caught
-- by a happy-path test because the service-role Worker never hits them:
--
-- 1. organization_memberships_select_member (20260818000002) let any member of an org read EVERY
--    membership row in that org straight from PostgREST, bypassing the server's D6 rule ("GET
--    members is owner/coach only, athlete gets 403") — the DB policy was wider than the app
--    contract it is supposed to back up. Narrowed to the caller's own row. `is_org_member()` is
--    SECURITY DEFINER, so `organizations_select_member` (which calls it) is unaffected: it does
--    not need to read organization_memberships as the caller's role, it runs as the function
--    owner.
-- 2. This stack's default privileges (supabase/MIGRATIONS.md) grant TRUNCATE to anon/authenticated
--    on every table the migration role creates, alongside REFERENCES/TRIGGER/MAINTAIN — a table
--    grant no earlier migration revoked because Dxtm was assumed harmless. TRUNCATE on
--    `user_events` breaks the append-only invariant at the DB layer (the existing trigger only
--    blocks UPDATE/DELETE per-row, TRUNCATE is statement-level and skips row triggers entirely) —
--    revoke TRUNCATE from anon/authenticated on all four slice-1 tables and add a statement-level
--    guard trigger on the audit table so even a service-role mistake cannot truncate it.
-- 3. active_organizations (20260818000002) was created with no GRANT at all — security_invoker
--    made it inert-but-safe (0 rows to anyone), not usable. Grant SELECT so it works as intended.
--
-- Conventions followed: supabase/MIGRATIONS.md ((select auth.uid()), one policy per verb,
-- explicit table grants). No business logic.

-- ── 1. narrow memberships read policy to the caller's own row (D6) ─────────────────────────
DROP POLICY organization_memberships_select_member ON public.organization_memberships;

CREATE POLICY organization_memberships_select_own ON public.organization_memberships
  FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));

-- ── 2. append-only must hold at the DB layer, not just in the row trigger ──────────────────
REVOKE TRUNCATE ON public.user_events, public.user_profiles, public.organizations, public.organization_memberships
  FROM anon, authenticated;

-- trg_user_events_immutable (20260818000001) only RAISEs — no OLD/NEW access — so it is safe to
-- also fire it statement-level for TRUNCATE (row-level triggers cannot fire on TRUNCATE at all).
CREATE TRIGGER trg_user_events_no_truncate
  BEFORE TRUNCATE ON public.user_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.trg_user_events_immutable();

-- ── 3. active_organizations had no grant at all ─────────────────────────────────────────────
GRANT SELECT ON public.active_organizations TO authenticated, service_role;
