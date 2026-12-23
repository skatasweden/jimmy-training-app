-- 20261224000004_program_edit_keeps_plan_open.sql
-- Editing a program never finishes it for the person who follows it. Before: removing the last day
-- that was left in the program editor (to put another one there) completed the assignment, and the
-- new day never reached the plan. plan_apply_items gets p_autocomplete (default true = as before);
-- server/assignment-plan/sync.ts passes false. Otherwise the function is the one from
-- 20260824000015_athlete_plan_queue.sql, unchanged.
-- Down (by hand): drop this version and recreate the one from 20260824000015.

DROP FUNCTION public.plan_apply_items(uuid, uuid, integer, jsonb);

CREATE OR REPLACE FUNCTION public.plan_apply_items(
  p_assignment_id uuid, p_org_id uuid, p_expected_version integer, p_items jsonb, p_autocomplete boolean DEFAULT true
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_version integer;
  v_count integer;
  v_wanted integer;
BEGIN
  SELECT plan_version INTO v_version
    FROM public.program_assignments
   WHERE id = p_assignment_id AND org_id = p_org_id
   FOR UPDATE;
  IF v_version IS NULL THEN
    RETURN false;
  END IF;
  IF v_version <> p_expected_version THEN
    RAISE EXCEPTION 'plan_changed' USING ERRCODE = 'check_violation';
  END IF;

  DELETE FROM public.assignment_plan_items i
   WHERE i.assignment_id = p_assignment_id
     AND i.status = 'planned'
     AND NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) r
        WHERE (r ? 'id') AND (r->>'id')::uuid = i.id
     );

  -- finished rows: rank/position only (terminal guard blocks everything else anyway)
  UPDATE public.assignment_plan_items i
     SET position = (r->>'position')::integer
    FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) r
   WHERE (r ? 'id') AND (r->>'id')::uuid = i.id
     AND i.assignment_id = p_assignment_id
     AND i.status <> 'planned';

  -- planned rows: upsert by id; rows without an id are inserted fresh
  INSERT INTO public.assignment_plan_items
    (id, org_id, assignment_id, program_day_id, workout_id, position, scheduled_date, is_optional, label, notes, source)
  SELECT COALESCE((r->>'id')::uuid, gen_random_uuid()),
         p_org_id, p_assignment_id,
         NULLIF(r->>'program_day_id', '')::uuid,
         NULLIF(r->>'workout_id', '')::uuid,
         (r->>'position')::integer,
         NULLIF(r->>'scheduled_date', '')::date,
         COALESCE((r->>'is_optional')::boolean, false),
         NULLIF(r->>'label', ''),
         NULLIF(r->>'notes', ''),
         COALESCE(NULLIF(r->>'source', ''), 'program')
    FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) r
   WHERE COALESCE(NULLIF(r->>'status', ''), 'planned') = 'planned'
     -- belt-and-braces: even if a caller mislabels a finished row as "planned" (or omits
     -- "status"), never attempt to insert/upsert a row whose id already belongs to a finished
     -- item — the shape/terminal guards would reject it anyway, but this keeps the proposed
     -- tuple (e.g. scheduled_date NULL on a weekly row) from ever reaching the BEFORE INSERT
     -- shape guard in the first place. A brand-new row (no "id") always passes (NULL <> anything).
     AND NOT EXISTS (
       SELECT 1 FROM public.assignment_plan_items x
        WHERE x.id = (r->>'id')::uuid AND x.status <> 'planned'
     )
  ON CONFLICT (id) DO UPDATE
     SET program_day_id = EXCLUDED.program_day_id,
         workout_id     = EXCLUDED.workout_id,
         position       = EXCLUDED.position,
         scheduled_date = EXCLUDED.scheduled_date,
         is_optional    = EXCLUDED.is_optional,
         label          = EXCLUDED.label,
         notes          = EXCLUDED.notes
   WHERE public.assignment_plan_items.assignment_id = p_assignment_id
     AND public.assignment_plan_items.status = 'planned';

  SELECT count(*) INTO v_count FROM public.assignment_plan_items WHERE assignment_id = p_assignment_id;
  SELECT count(*) INTO v_wanted FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb));
  IF v_count <> v_wanted THEN
    RAISE EXCEPTION 'plan_changed' USING ERRCODE = 'check_violation';
  END IF;

  -- covers the delete-only path (the AFTER trigger only fires on INSERT/UPDATE)
  UPDATE public.program_assignments SET plan_version = plan_version + 1 WHERE id = p_assignment_id;

  -- The person's own change (remove, reorder, add) completes the program when nothing required is
  -- left, exactly like finishing the last item would. A program edit (sync.ts) passes false.
  IF p_autocomplete THEN
    PERFORM public.plan_autocomplete(p_assignment_id, p_org_id);
  END IF;
  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.plan_apply_items(uuid, uuid, integer, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.plan_apply_items(uuid, uuid, integer, jsonb, boolean) TO service_role;
