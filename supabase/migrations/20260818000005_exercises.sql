-- 20260818000005_exercises.sql
-- Slice 3 (exercise library, docs/ROADMAP.md row 3): the org-owned exercise library — the
-- Phase 1 stand-in for the Phase 2 exercise chart (docs/DOMAIN-MODEL.md §3.1, §5). Data +
-- protection only: closed-list CHECKs mirror the TS constants in server/exercise/validate.ts,
-- decisions (slug, validation, media rules) live in server/exercise/*. Post-deploy mode for the
-- earlier files (append-only); this file is new.
--
-- Design points (spec docs/superpowers/specs/2026-08-18-slice-3-exercise-library-design.md):
--   * org_id is NULLABLE with CHECK (is_global = (org_id IS NULL)) so the Phase 2 global library
--     is additive. Phase 1 server code always writes org_id and filters by it; assertBelongsToOrg
--     compares org_id = :orgId, so a NULL row can never bind to an org (G3/G9).
--   * media jsonb: { image?: {path,mime,size_bytes}, video?: {...} } — server-owned, written only
--     by server/exercise/media.ts. video_url (external https link) is its own client-writable
--     column so a PATCH can never race an upload's read-modify-write of the jsonb.
--   * code text NULL is the Phase 2 chart code — present, unused.
--   * Soft delete only. A hard-delete guard arrives with set_logs (slice 7, FK).

CREATE TABLE public.exercises (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id            uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  slug              text NOT NULL CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  name              text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  name_en           text CHECK (name_en IS NULL OR char_length(name_en) <= 120),
  description       text CHECK (description IS NULL OR char_length(description) <= 4000),
  movement_pattern  text NOT NULL DEFAULT 'other'
                    CONSTRAINT exercises_movement_pattern_check CHECK (movement_pattern IN
                      ('squat', 'hinge', 'push_h', 'push_v', 'pull_h', 'pull_v', 'carry', 'core', 'locomotion', 'other')),
  primary_muscles   text[] NOT NULL DEFAULT '{}',
  secondary_muscles text[] NOT NULL DEFAULT '{}',
  equipment         text[] NOT NULL DEFAULT '{}'
                    CONSTRAINT exercises_equipment_check CHECK (equipment <@ ARRAY[
                      'barbell', 'dumbbell', 'kettlebell', 'bodyweight', 'machine', 'cable', 'band',
                      'sled', 'bike', 'rower', 'ski_erg', 'trx', 'box', 'medicine_ball', 'other']::text[]),
  load_type         text NOT NULL DEFAULT 'weight'
                    CONSTRAINT exercises_load_type_check CHECK (load_type IN
                      ('weight', 'bodyweight', 'time', 'distance', 'reps_only')),
  video_url         text CHECK (video_url IS NULL OR (char_length(video_url) <= 500 AND video_url ~ '^https://')),
  media             jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(media) = 'object'),
  is_global         boolean NOT NULL DEFAULT false,
  code              text,
  created_by        uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz,
  CONSTRAINT exercises_global_iff_no_org CHECK (is_global = (org_id IS NULL)),
  UNIQUE (org_id, slug)
);
COMMENT ON TABLE public.exercises IS
  'The exercise library. Org-owned in Phase 1 (org_id NOT NULL in practice); org_id NULL + is_global = the Phase 2 platform library (G9). Soft-deleted via deleted_at — always filter deleted_at IS NULL or use active_exercises.';
COMMENT ON COLUMN public.exercises.media IS
  'jsonb { image?: {path,mime,size_bytes}, video?: {path,mime,size_bytes} } — uploaded objects, written ONLY by server/exercise/media.ts (magic-byte validated, private bucket exercise-media).';
COMMENT ON COLUMN public.exercises.video_url IS 'External https link to a demo video (YouTube/Vimeo/…) — the alternative to an uploaded video.';
COMMENT ON COLUMN public.exercises.code IS 'Phase 2 exercise-chart code. NULL in Phase 1 (docs/DOMAIN-MODEL.md §5).';

CREATE TRIGGER trg_exercises_updated_at
  BEFORE UPDATE ON public.exercises
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- The library list is "every live exercise of this org, ordered by name" — the UNIQUE (org_id,
-- slug) index covers org lookups; this partial index serves the ordered live list.
CREATE INDEX exercises_org_live_name_idx ON public.exercises (org_id, name) WHERE deleted_at IS NULL;

-- ── atomic media merge (orchestration only — validation, paths and Storage I/O live in
--    server/exercise/media.ts). Merges/removes ONE key of the media jsonb in a single UPDATE so two
--    uploads (image + video) or an upload and a removal can never clobber each other through a
--    read-modify-write. Returns the new media, or NULL when the row is not a live row of that org.
--    Not SECURITY DEFINER: it runs as the caller (service_role, which holds UPDATE above).
CREATE OR REPLACE FUNCTION public.exercise_set_media(p_exercise_id uuid, p_org_id uuid, p_kind text, p_object jsonb)
RETURNS jsonb
LANGUAGE sql
SET search_path = public, pg_temp
AS $$
  UPDATE public.exercises
     SET media = CASE WHEN p_object IS NULL THEN media - p_kind
                      ELSE media || jsonb_build_object(p_kind, p_object) END
   WHERE id = p_exercise_id AND org_id = p_org_id AND deleted_at IS NULL
  RETURNING media;
$$;
REVOKE EXECUTE ON FUNCTION public.exercise_set_media(uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.exercise_set_media(uuid, uuid, text, jsonb) TO service_role;

-- ── RLS: members read (defense in depth — the Worker uses the service role); no client writes ─
ALTER TABLE public.exercises ENABLE ROW LEVEL SECURITY;

CREATE POLICY exercises_select_member ON public.exercises
  FOR SELECT TO authenticated
  USING (public.is_org_member(org_id));

-- ── table grants (supabase/MIGRATIONS.md "Explicit table grants") ──────────────────────────
GRANT SELECT                         ON public.exercises TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.exercises TO service_role;
REVOKE TRUNCATE ON public.exercises FROM anon, authenticated;

-- ── active view (security_invoker so the caller's RLS applies) ─────────────────────────────
CREATE VIEW public.active_exercises
WITH (security_invoker = true) AS
  SELECT * FROM public.exercises WHERE deleted_at IS NULL;
GRANT SELECT ON public.active_exercises TO authenticated, service_role;
