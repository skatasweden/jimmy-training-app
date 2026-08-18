-- 20260819000009_program_assignments.sql
-- Slice 6 (assignments + the "next workout" engine, docs/ROADMAP.md row 6): an assignment ties
-- ONE athlete (any member of the org — coaches train too) to ONE program with a start date, a
-- status and — for sequence programs — a server-advanced cursor. docs/DOMAIN-MODEL.md §3.4.
-- Data + protection only: the status machine, the "one open assignment" rule's 409, who may
-- assign, "next"/"today"/progress (server/program-schedule/next.ts) all live in server/assignment/*.
--
-- Design points (spec docs/superpowers/specs/2026-08-19-slice-6-assignments-design.md):
--   * No soft delete: an assignment is never deleted, it reaches a terminal status
--     (completed | cancelled). Rows go only with the org cascade (tests / GDPR later).
--   * ONE OPEN assignment per (athlete, program): partial UNIQUE over status IN ('active','paused')
--     — a paused assignment is still THE assignment of that program (resume must never collide).
--   * ended_at is set exactly when a terminal status is entered (CHECK keeps the pair consistent).
--   * Protection trigger: the program's org must equal the row's org (cross-tenant guard) —
--     the server binds first, the DB refuses even for a future engine that forgets.
--   * programs_mode_lock (slice 5) now also refuses a mode change while assignments exist.
--   * RLS: an athlete reads only their own rows; owner/coach read the org's (is_org_coach()).

CREATE TABLE public.program_assignments (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                 uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  program_id             uuid NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  athlete_user_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  assigned_by            uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  status                 text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed', 'cancelled')),
  start_date             date NOT NULL DEFAULT current_date,
  cursor_sequence_index  integer NOT NULL DEFAULT 0 CHECK (cursor_sequence_index >= 0),
  notes                  text CHECK (notes IS NULL OR char_length(notes) <= 1000),
  ended_at               timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  -- ended_at exists exactly for terminal statuses
  CONSTRAINT program_assignments_ended_consistent CHECK (
    (status IN ('completed', 'cancelled')) = (ended_at IS NOT NULL)
  )
);
COMMENT ON TABLE public.program_assignments IS
  'athlete ↔ program: start_date (anchors weekly mode to the ISO week containing it), status machine (active ⇄ paused → completed | cancelled, decided in server/assignment/status.ts), cursor_sequence_index (sequence mode: last completed sequence_index, advanced ONLY by server/assignment/advance.ts). Never deleted — terminal statuses are the history.';
COMMENT ON COLUMN public.program_assignments.cursor_sequence_index IS
  'sequence mode only: the last completed sequence_index (0 = nothing done). Weekly mode leaves it 0. Written only through advanceAssignmentCursor().';
COMMENT ON COLUMN public.program_assignments.assigned_by IS
  'the coach who assigned, or the athlete themselves (self-assign, POST /api/assignments/:orgId/self).';

CREATE TRIGGER trg_program_assignments_updated_at
  BEFORE UPDATE ON public.program_assignments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ONE open assignment per athlete per program (open = active | paused).
CREATE UNIQUE INDEX program_assignments_one_open_idx
  ON public.program_assignments (athlete_user_id, program_id)
  WHERE status IN ('active', 'paused');
-- "an athlete's assignments inside an org" (Today page, coach athlete page)
CREATE INDEX program_assignments_org_athlete_idx ON public.program_assignments (org_id, athlete_user_id);
-- FK-side: "who follows this program" (mode lock, delete guard, coach list filter)
CREATE INDEX program_assignments_program_id_idx ON public.program_assignments (program_id);

-- ── protection trigger: the program must belong to the same org as the assignment ──────────
CREATE OR REPLACE FUNCTION public.program_assignments_program_org_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid;
BEGIN
  SELECT org_id INTO v_org FROM public.programs WHERE id = NEW.program_id;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'assignment_program_missing' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF v_org <> NEW.org_id THEN
    RAISE EXCEPTION 'assignment_program_org_mismatch' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_program_assignments_program_org_guard
  BEFORE INSERT OR UPDATE OF program_id, org_id ON public.program_assignments
  FOR EACH ROW EXECUTE FUNCTION public.program_assignments_program_org_guard();
REVOKE EXECUTE ON FUNCTION public.program_assignments_program_org_guard() FROM PUBLIC, anon, authenticated;

-- ── programs_mode_lock: also locked while the program has assignments (slice 5 D3 promise) ──
CREATE OR REPLACE FUNCTION public.programs_mode_lock()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.schedule_mode IS DISTINCT FROM OLD.schedule_mode
     AND (EXISTS (SELECT 1 FROM public.program_days d WHERE d.program_id = OLD.id)
          OR EXISTS (SELECT 1 FROM public.program_assignments a WHERE a.program_id = OLD.id)) THEN
    RAISE EXCEPTION 'program_mode_locked' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- ── is_org_coach: client-callable like is_org_member — used by RLS below (coach reads the org's rows)
CREATE OR REPLACE FUNCTION public.is_org_coach(_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_memberships m
    WHERE m.org_id = _org_id AND m.user_id = (select auth.uid()) AND m.role IN ('owner', 'coach')
  );
$$;
REVOKE EXECUTE ON FUNCTION public.is_org_coach(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.is_org_coach(uuid) TO authenticated, service_role;

-- ── RLS: own rows for the athlete, all org rows for owner/coach; no client writes ───────────
ALTER TABLE public.program_assignments ENABLE ROW LEVEL SECURITY;

CREATE POLICY program_assignments_select_own_or_coach ON public.program_assignments
  FOR SELECT TO authenticated
  USING (athlete_user_id = (select auth.uid()) OR public.is_org_coach(org_id));

-- ── table grants (supabase/MIGRATIONS.md "Explicit table grants") ──────────────────────────
GRANT SELECT                         ON public.program_assignments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.program_assignments TO service_role;
REVOKE TRUNCATE ON public.program_assignments FROM anon, authenticated;
