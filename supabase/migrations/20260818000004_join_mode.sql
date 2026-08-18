-- 20260818000004_join_mode.sql
-- Slice 2 (open organization + "Följ", docs/ROADMAP.md row 2): an organization is either
-- invite-only (default) or OPEN — any signed-in user may join an open org as an athlete through
-- POST /api/organizations/:orgId/join. The gate itself (join_mode check, idempotent insert,
-- audit event) lives in server/organization/{join,membership}.ts — this file is data + protection
-- only. Post-deploy mode: append-only, fix-forward (supabase/MIGRATIONS.md).

-- ── 1. organizations.join_mode ──────────────────────────────────────────────────────────────
ALTER TABLE public.organizations
  ADD COLUMN join_mode text NOT NULL DEFAULT 'invite'
  CONSTRAINT organizations_join_mode_check CHECK (join_mode IN ('invite', 'open'));
COMMENT ON COLUMN public.organizations.join_mode IS
  'invite = members arrive via invitation/coach only (default); open = any signed-in user may self-join as athlete (server checks this fail-closed).';

-- active_organizations (20260818000002) is `SELECT *` and Postgres froze its column list at
-- creation — recreate so the view exposes join_mode. CREATE OR REPLACE keeps the security_invoker
-- option and the SELECT grant from 20260818000003 (columns may only be appended, which this is).
CREATE OR REPLACE VIEW public.active_organizations
WITH (security_invoker = true) AS
  SELECT * FROM public.organizations WHERE deleted_at IS NULL;

-- ── 2. audit: membership_joined (self-join) is distinct from membership_created (coach/invite) ─
ALTER TABLE public.user_events DROP CONSTRAINT user_events_event_type_check;
ALTER TABLE public.user_events ADD CONSTRAINT user_events_event_type_check CHECK (event_type IN (
  'login', 'logout', 'profile_updated', 'password_changed',
  'membership_created', 'membership_joined', 'membership_updated', 'membership_removed',
  'org_created', 'org_updated', 'gdpr_data_exported'));
COMMENT ON TABLE public.user_events IS 'Append-only user audit trail (login/logout, profile, memberships incl. self-join, GDPR). Slice 2b extends event_type with invitation_*.';

-- No new grants: service_role already holds UPDATE on organizations and INSERT on
-- organization_memberships (20260818000002); anon/authenticated get nothing new.
