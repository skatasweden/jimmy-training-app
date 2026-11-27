-- Program reviews (spec docs/superpowers/specs/2026-11-27-program-feed-reviews-design.md):
-- one review per person per public program — a rating 1–5 and an optional text. The average and
-- the count are calculated on read (server/review/), never stored. Written only by
-- server/review/engine.ts (the rules: the program is public, it is not your own, you follow or
-- have followed it).

CREATE TABLE public.program_reviews (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id  uuid NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  author_id   uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  rating      smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body        text CHECK (body IS NULL OR char_length(btrim(body)) BETWEEN 1 AND 1000),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT program_reviews_one_per_person UNIQUE (program_id, author_id)
);
COMMENT ON TABLE public.program_reviews IS
  'One review per person per public program: rating 1–5 + optional text (≤ 1000). Average and count are calculated on read by server/review/. Written only by server/review/engine.ts.';

-- The UNIQUE covers "the reviews of a program" (program_id first); this one covers "what a person
-- reviewed" (GDPR export, the auth.users cascade).
CREATE INDEX program_reviews_author_idx ON public.program_reviews (author_id, created_at);

-- ── RLS: own rows readable; no client writes (the Worker uses the service role) ─────────────
ALTER TABLE public.program_reviews ENABLE ROW LEVEL SECURITY;

CREATE POLICY program_reviews_select_own ON public.program_reviews
  FOR SELECT TO authenticated
  USING (author_id = (select auth.uid()));

GRANT SELECT                         ON public.program_reviews TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.program_reviews TO service_role;
REVOKE TRUNCATE ON public.program_reviews FROM anon, authenticated;
