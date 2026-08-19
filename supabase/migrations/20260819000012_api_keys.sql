-- 20260819000012_api_keys.sql
-- Slice 8 (external API for the coach, docs/ROADMAP.md row 8 — spec
-- docs/superpowers/specs/2026-08-19-slice-8-external-api-design.md, design docs/EXTERNAL-API.md).
-- Data + protection only — minting, scope checks, the /api/v1 facade, idempotency and audit
-- writes live in server/api-keys/* and server/api-v1/*.
--
--   1. api_keys              — per-org-per-person integration keys (fs_live_…). Only the sha256
--                              hash is stored; the raw key is shown once at mint. Scopes are the
--                              frozen list server/api-v1/scopes.ts enforces (D4); the CHECK mirrors it.
--   2. api_idempotency_keys  — request-level idempotency ledger for /api/v1 writes, UNIQUE per
--                              tenant (org_id, idempotency_key) — never a bare key (D13).
--   3. api_key_audit         — one row per key-authenticated v1 write (D14). Service-role only.
--   4. Auto-revoke trigger   — membership removed ⇒ the person's keys in that org die; role
--                              downgraded to athlete ⇒ coach-only write keys die (D3).
--   5. user_events           — event_type gains api_key_created / api_key_revoked (D5).

-- ── 1. api_keys ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.api_keys (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  label         text NOT NULL,
  token_hash    text NOT NULL,
  token_prefix  text NOT NULL,
  scopes        text[] NOT NULL DEFAULT ARRAY['read']::text[],
  expires_at    timestamptz,
  last_used_at  timestamptz,
  revoked_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT api_keys_token_hash_key UNIQUE (token_hash),
  CONSTRAINT api_keys_label_not_empty CHECK (length(btrim(label)) > 0),
  CONSTRAINT api_keys_label_max_length CHECK (length(label) <= 100),
  CONSTRAINT api_keys_token_prefix_length CHECK (length(token_prefix) BETWEEN 8 AND 20),
  -- Mirrors ALL_SCOPES in server/api-v1/scopes.ts: wildcards + <resource>:<read|write> over the
  -- frozen SCOPE_RESOURCES. Phase 2 adds reports:* in a new migration (lock-step with the TS list).
  CONSTRAINT api_keys_scopes_valid CHECK (
    array_length(scopes, 1) >= 1
    AND scopes <@ ARRAY[
      'read', 'write',
      'exercises:read', 'exercises:write',
      'workouts:read', 'workouts:write',
      'programs:read', 'programs:write',
      'assignments:read', 'assignments:write',
      'sessions:read', 'sessions:write',
      'members:read', 'members:write'
    ]::text[]
  )
);
COMMENT ON TABLE public.api_keys IS
  'Per-org-per-person integration keys for /api/v1 (slice 8). Only token_hash (sha256 hex) is stored — the raw fs_live_ key is shown once at mint. Minted/listed/revoked through /api/api-keys (server/api-keys/*); authenticated in server/middleware/auth.ts; scopes enforced by server/api-v1/scopes.ts.';

CREATE INDEX api_keys_org_id_idx  ON public.api_keys (org_id)  WHERE revoked_at IS NULL;
CREATE INDEX api_keys_user_id_idx ON public.api_keys (user_id) WHERE revoked_at IS NULL;

-- RLS: a person may read their own key rows (metadata only — token_hash is never selected by the
-- client; all reads go through the API anyway). No client writes.
ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY api_keys_select_own ON public.api_keys
  FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));

-- ── 2. api_idempotency_keys ─────────────────────────────────────────────────────────────────
-- Claim/store flow (server/api-v1/idempotency.ts): INSERT claim (response_status NULL) → unique
-- violation means a prior request holds the key → replay the stored response or 409. Success ⇒
-- UPDATE with the response; failure ⇒ DELETE the claim (safe retry). Completed rows are kept
-- permanently (durable dedup ledger); only NULL-status claims older than 72 h are purged.
CREATE TABLE public.api_idempotency_keys (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id               uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  idempotency_key      text NOT NULL,
  request_fingerprint  text NOT NULL,
  response_status      integer,
  response_body        jsonb,
  resource_id          uuid,
  created_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT api_idempotency_keys_org_key_unique UNIQUE (org_id, idempotency_key),
  CONSTRAINT api_idempotency_keys_key_length CHECK (length(idempotency_key) BETWEEN 1 AND 200)
);
COMMENT ON TABLE public.api_idempotency_keys IS
  'Idempotency ledger for /api/v1 writes (slice 8): UNIQUE per (org_id, idempotency_key); completed responses kept permanently, stale claims purged after 72 h. Service-role only.';

CREATE INDEX api_idempotency_keys_created_at_idx ON public.api_idempotency_keys (created_at);

-- RLS enabled with NO policies: stored responses may carry org data; service_role only.
ALTER TABLE public.api_idempotency_keys ENABLE ROW LEVEL SECURITY;

-- ── 3. api_key_audit ────────────────────────────────────────────────────────────────────────
CREATE TABLE public.api_key_audit (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  api_key_id   uuid NOT NULL REFERENCES public.api_keys(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL,
  method       text NOT NULL,
  path         text NOT NULL,
  status       integer NOT NULL,
  resource_id  uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT api_key_audit_method_valid CHECK (method IN ('POST', 'PATCH', 'PUT', 'DELETE')),
  CONSTRAINT api_key_audit_path_length CHECK (length(path) BETWEEN 1 AND 300)
);
COMMENT ON TABLE public.api_key_audit IS
  'One row per key-authenticated /api/v1 write (slice 8): which key, which route, which status, which resource. Written by server/api-v1/audit.ts. Service-role only.';

CREATE INDEX api_key_audit_org_created_idx ON public.api_key_audit (org_id, created_at DESC);
CREATE INDEX api_key_audit_key_idx ON public.api_key_audit (api_key_id);

ALTER TABLE public.api_key_audit ENABLE ROW LEVEL SECURITY;

-- ── 4. auto-revoke on membership loss / downgrade ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.api_keys_membership_revoke()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE public.api_keys SET revoked_at = now()
    WHERE user_id = OLD.user_id AND org_id = OLD.org_id AND revoked_at IS NULL;
    RETURN OLD;
  END IF;

  -- Role downgrade to athlete: coach-only write keys die ('write' or any '<resource>:write'
  -- except sessions:write, which an athlete legitimately holds for their OWN sessions).
  -- Mirrors requiresCoachRole() in server/api-v1/scopes.ts — keep in lock-step.
  IF NEW.role NOT IN ('owner', 'coach') THEN
    UPDATE public.api_keys SET revoked_at = now()
    WHERE user_id = NEW.user_id AND org_id = NEW.org_id AND revoked_at IS NULL
      AND EXISTS (SELECT 1 FROM unnest(scopes) AS s WHERE s = 'write' OR (s LIKE '%:write' AND s <> 'sessions:write'));
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.api_keys_membership_revoke() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_api_keys_membership_revoke
  AFTER DELETE OR UPDATE OF role ON public.organization_memberships
  FOR EACH ROW EXECUTE FUNCTION public.api_keys_membership_revoke();

-- ── 5. user_events: key lifecycle is an account event ──────────────────────────────────────
ALTER TABLE public.user_events DROP CONSTRAINT user_events_event_type_check;
ALTER TABLE public.user_events ADD CONSTRAINT user_events_event_type_check CHECK (event_type IN (
  'login', 'logout', 'profile_updated', 'password_changed',
  'membership_created', 'membership_joined', 'membership_updated', 'membership_removed',
  'org_created', 'org_updated', 'gdpr_data_exported',
  'api_key_created', 'api_key_revoked'));

-- ── table grants (supabase/MIGRATIONS.md "Explicit table grants") ──────────────────────────
GRANT SELECT                         ON public.api_keys TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.api_keys TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.api_idempotency_keys TO service_role;
GRANT SELECT, INSERT                 ON public.api_key_audit TO service_role;
REVOKE TRUNCATE ON public.api_keys, public.api_idempotency_keys, public.api_key_audit FROM anon, authenticated;
