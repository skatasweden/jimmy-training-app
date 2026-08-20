-- 20260820000013_covers.sql
-- Slice 3b: ONE cover image per workout and per program
-- (docs/superpowers/specs/2026-08-20-slice-3b-cover-images-design.md). The column is server-owned:
-- written ONLY by server/media/cover.ts (magic-byte validated, private bucket `covers`, 1 h signed
-- URLs embedded in the read DTOs by the server). Never in WRITABLE_FIELDS (G5).
-- Shape: { path, mime, size_bytes } — the same MediaObject as exercises.media.image.

ALTER TABLE public.workouts
  ADD COLUMN cover jsonb CHECK (cover IS NULL OR jsonb_typeof(cover) = 'object');
COMMENT ON COLUMN public.workouts.cover IS
  'jsonb { path, mime, size_bytes } | NULL — the cover image object, written ONLY by server/media/cover.ts (private bucket covers).';

ALTER TABLE public.programs
  ADD COLUMN cover jsonb CHECK (cover IS NULL OR jsonb_typeof(cover) = 'object');
COMMENT ON COLUMN public.programs.cover IS
  'jsonb { path, mime, size_bytes } | NULL — the cover image object, written ONLY by server/media/cover.ts (private bucket covers).';

-- The active_* views were created with SELECT * (the column list is frozen at creation time) —
-- re-create them so they carry `cover` too.
CREATE OR REPLACE VIEW public.active_workouts WITH (security_invoker = true) AS
  SELECT * FROM public.workouts WHERE deleted_at IS NULL;
CREATE OR REPLACE VIEW public.active_programs WITH (security_invoker = true) AS
  SELECT * FROM public.programs WHERE deleted_at IS NULL;

-- The PRIVATE bucket for covers — images only (a stronger second line than exercise-media, which
-- must accept video). Same access model as 20260818000006: ONLY the Worker (service role) writes
-- and reads objects; no storage.objects policies for anon/authenticated on purpose. Paths:
-- orgs/<orgId>/workouts/<id>/cover-<uuid>.<ext> and orgs/<orgId>/programs/<id>/cover-<uuid>.<ext>.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'covers',
  'covers',
  false,
  8388608,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public             = EXCLUDED.public,
  file_size_limit    = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;
