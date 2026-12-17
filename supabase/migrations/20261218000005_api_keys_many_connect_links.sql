-- Koppla din AI: several links per account, one per AI (Erik 2026-12-17: "man måste kunna se alla
-- AI man har skapat") — each with its own name, copyable and deletable on its own. The one-link
-- limit goes; everything else about a connect link stays (raw key kept while live, cleared on revoke).
-- Rollback: revoke all but the newest live link per user, then recreate the partial UNIQUE index
--   CREATE UNIQUE INDEX api_keys_one_connect_link_per_user_idx ON public.api_keys (user_id)
--     WHERE kind = 'connect_link' AND revoked_at IS NULL;
DROP INDEX IF EXISTS public.api_keys_one_connect_link_per_user_idx;
