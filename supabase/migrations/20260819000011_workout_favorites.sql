-- 20260819000011_workout_favorites.sql
-- Slice 7b (favourite workouts, docs/ROADMAP.md row 7b): a member's own list of favourite
-- workouts inside an org. Data + protection only — who may favourite, what is listed and the
-- ad hoc start live in server/favorites/* and server/session/* (spec
-- docs/superpowers/specs/2026-08-19-slice-7b-favorites-design.md).
--   * Hard delete (a toggle, not a record): no deleted_at, no updated_at.
--   * UNIQUE (org_id, athlete_user_id, workout_id) — also the "mine in this org" index.
--   * Workout FK CASCADE only serves the org/test cascade (workouts are soft-deleted in product
--     paths); a soft-deleted workout keeps its rows — the read model hides them.
--   * Protection trigger: the workout's org must equal the row's org (cross-tenant guard) —
--     the server binds first, the DB refuses even for a future engine that forgets.
--   * RLS: own rows, or owner/coach of the org (is_org_coach) — no client writes.

CREATE TABLE public.workout_favorites (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  athlete_user_id  uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workout_id       uuid NOT NULL REFERENCES public.workouts(id) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workout_favorites_unique UNIQUE (org_id, athlete_user_id, workout_id)
);
COMMENT ON TABLE public.workout_favorites IS
  'a member''s favourite workouts inside an org (slice 7b). Toggled through PUT/DELETE /api/favorites/:orgId/:workoutId (server/favorites/toggle.ts), listed by GET …/mine. Hard delete — a preference, not a record.';

-- FK-side: "who favourited this workout" (cascade, a future coach count)
CREATE INDEX workout_favorites_workout_id_idx ON public.workout_favorites (workout_id);

-- ── protection trigger: the workout must belong to the same org as the row ─────────────────
CREATE OR REPLACE FUNCTION public.workout_favorites_workout_org_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid;
BEGIN
  SELECT org_id INTO v_org FROM public.workouts WHERE id = NEW.workout_id;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'favorite_workout_missing' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF v_org <> NEW.org_id THEN
    RAISE EXCEPTION 'favorite_workout_org_mismatch' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_workout_favorites_workout_org_guard
  BEFORE INSERT OR UPDATE OF workout_id, org_id ON public.workout_favorites
  FOR EACH ROW EXECUTE FUNCTION public.workout_favorites_workout_org_guard();
REVOKE EXECUTE ON FUNCTION public.workout_favorites_workout_org_guard() FROM PUBLIC, anon, authenticated;

-- ── RLS: own rows, or owner/coach of the org; no client writes ─────────────────────────────
ALTER TABLE public.workout_favorites ENABLE ROW LEVEL SECURITY;

CREATE POLICY workout_favorites_select_own_or_coach ON public.workout_favorites
  FOR SELECT TO authenticated
  USING (athlete_user_id = (select auth.uid()) OR public.is_org_coach(org_id));

-- ── table grants (supabase/MIGRATIONS.md "Explicit table grants") ──────────────────────────
GRANT SELECT                         ON public.workout_favorites TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workout_favorites TO service_role;
REVOKE TRUNCATE ON public.workout_favorites FROM anon, authenticated;
