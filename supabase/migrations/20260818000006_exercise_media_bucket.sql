-- 20260818000006_exercise_media_bucket.sql
-- Slice 3: the PRIVATE Storage bucket for exercise media (images + demo videos). Created by
-- migration so local, staging and prod agree (CLAUDE.md "Local ↔ Production Parity").
--
-- Access model: ONLY the Worker (service role) writes and reads objects — uploads go through
-- server/exercise/media.ts (magic-byte validation, size caps, org-scoped paths
-- orgs/<orgId>/exercises/<exerciseId>/<kind>-<uuid>.<ext>) and clients receive short-lived
-- SIGNED URLs minted after requireMembership (GET /api/exercises/:orgId/:id/media-urls). No
-- storage.objects policies for anon/authenticated on purpose: with none, a client JWT can neither
-- list, read nor write anything in this bucket directly.
--
-- Bucket-level limits are a second line behind the server caps (image 8 MB, video 50 MB in TS):
-- 50 MiB is also this stack's global storage.file_size_limit (supabase/config.toml).

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'exercise-media',
  'exercise-media',
  false,
  52428800,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm']
)
ON CONFLICT (id) DO UPDATE SET
  public             = EXCLUDED.public,
  file_size_limit    = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;
