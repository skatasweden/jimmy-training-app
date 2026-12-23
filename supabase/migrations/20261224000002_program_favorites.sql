-- 20261224000002_program_favorites.sql
-- Programs as favourites (spec 2026-12-23-supersets-one-program-design.md §F): save a program for
-- later without following it — one of your own or somebody's public one. Like workout_favorites:
-- a preference, not a record (hard delete, no updated_at). No org_id: a public program lives in its
-- maker's space, so the favourite belongs to the person. What may be saved and what is listed (own
-- live programs, public ones through server/explore/) is decided in server/favorites/*.
-- Down (by hand): DROP TABLE public.program_favorites;

CREATE TABLE public.program_favorites (
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  program_id  uuid NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, program_id)
);
COMMENT ON TABLE public.program_favorites IS
  'a person''s saved programs (own or public). Toggled through PUT/DELETE /api/favorites/:orgId/programs/:programId (server/favorites/). Hard delete — a preference, not a record.';

-- FK-side (cascade)
CREATE INDEX program_favorites_program_id_idx ON public.program_favorites (program_id);

ALTER TABLE public.program_favorites ENABLE ROW LEVEL SECURITY;
CREATE POLICY program_favorites_select_own ON public.program_favorites
  FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));

GRANT SELECT                         ON public.program_favorites TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.program_favorites TO service_role;
REVOKE TRUNCATE ON public.program_favorites FROM anon, authenticated;
