-- 20261217200001_api_keys_connect_link.sql
-- "Koppla din AI" (the owner's list of 2026-12-16, §11): the connect link — a full-access key
-- whose ready-made MCP address the owner can copy again any day, from the phone or the computer.
-- Data + protection only; minting, replacing and revoking live in server/api-keys/mint.ts.
--
--   1. api_keys.kind     — 'key' (every key made on the desktop page, unchanged) or
--                          'connect_link' (made on the "Koppla din AI" page).
--   2. api_keys.raw_key  — the raw fs_live_ key of a LIVE connect link, so it can be copied again.
--                          Stored as plain text by the owner's decision ("security last" —
--                          docs/EXTERNAL-API.md §3.3m): encryption with a key outside the database
--                          and OAuth login are the later step. NULL for every other key, and
--                          cleared the moment a connect link is revoked (any path — trigger below).
--   3. At most ONE live connect link per account (partial UNIQUE).

-- ── 1 + 2. columns ──────────────────────────────────────────────────────────────────────────
ALTER TABLE public.api_keys
  ADD COLUMN kind text NOT NULL DEFAULT 'key',
  ADD COLUMN raw_key text,
  ADD CONSTRAINT api_keys_kind_valid CHECK (kind IN ('key', 'connect_link')),
  -- only a live connect link holds its raw key
  ADD CONSTRAINT api_keys_raw_key_only_live_connect_link CHECK (
    raw_key IS NULL OR (kind = 'connect_link' AND revoked_at IS NULL)
  );

COMMENT ON COLUMN public.api_keys.kind IS
  'key = made on the desktop API page (only the hash is kept); connect_link = the "Koppla din AI" link (spec: owner list 2026-12-16 §11).';
COMMENT ON COLUMN public.api_keys.raw_key IS
  'The raw key of a live connect link, so its owner can copy the link again. Plain text for now (owner decision 2026-12-16); encryption / OAuth is the later step. Cleared on revoke. Never selected by list endpoints.';

-- ── 3. one live connect link per account ────────────────────────────────────────────────────
CREATE UNIQUE INDEX api_keys_one_connect_link_per_user_idx
  ON public.api_keys (user_id)
  WHERE kind = 'connect_link' AND revoked_at IS NULL;

-- ── revoking forgets the raw key, whoever revokes (the engine, the membership trigger) ──────
CREATE OR REPLACE FUNCTION public.api_keys_forget_raw_on_revoke()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.revoked_at IS NOT NULL THEN
    NEW.raw_key := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER api_keys_forget_raw_on_revoke
  BEFORE UPDATE OF revoked_at ON public.api_keys
  FOR EACH ROW
  EXECUTE FUNCTION public.api_keys_forget_raw_on_revoke();

-- ── Down ────────────────────────────────────────────────────────────────────────────────────
-- DROP TRIGGER IF EXISTS api_keys_forget_raw_on_revoke ON public.api_keys;
-- DROP FUNCTION IF EXISTS public.api_keys_forget_raw_on_revoke();
-- DROP INDEX IF EXISTS public.api_keys_one_connect_link_per_user_idx;
-- ALTER TABLE public.api_keys
--   DROP CONSTRAINT IF EXISTS api_keys_raw_key_only_live_connect_link,
--   DROP CONSTRAINT IF EXISTS api_keys_kind_valid,
--   DROP COLUMN IF EXISTS raw_key,
--   DROP COLUMN IF EXISTS kind;
