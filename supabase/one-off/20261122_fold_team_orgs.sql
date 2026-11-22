-- 20261122_fold_team_orgs.sql — ONE-OFF data step, not a migration (run once per database, after
-- migration 20261122000020_shared_exercises).
--
-- One account = one space (spec docs/superpowers/specs/2026-11-22-one-space-open-api-design.md
-- §4.1). A team organization from before 2026-11-22 is folded into its owner's personal space:
-- every row that carries the team org's id moves to the owner's space, the membership is removed
-- and the organization is soft-deleted. Nothing is deleted except that one membership row.
--
-- It REFUSES to run (and changes nothing) unless every team organization has exactly ONE member,
-- that member created it, and that person has a live personal space. Other shapes need a human.
-- Idempotent: with no live team organization left it does nothing.
DO $$
DECLARE
  t record;
  v_target uuid;
  v_members integer;
  v_only uuid;
  n integer;
BEGIN
  SET CONSTRAINTS ALL IMMEDIATE;

  FOR t IN SELECT id, name, created_by FROM public.organizations WHERE NOT is_personal AND deleted_at IS NULL ORDER BY created_at LOOP
    SELECT count(*), (array_agg(user_id))[1] INTO v_members, v_only FROM public.organization_memberships WHERE org_id = t.id;
    IF v_members <> 1 OR v_only IS DISTINCT FROM t.created_by THEN
      RAISE EXCEPTION 'fold refused: organization % (%) has % member(s) or its only member did not create it', t.name, t.id, v_members;
    END IF;
    SELECT id INTO v_target FROM public.organizations WHERE created_by = t.created_by AND is_personal AND deleted_at IS NULL;
    IF v_target IS NULL THEN
      RAISE EXCEPTION 'fold refused: the owner of % (%) has no personal space', t.name, t.id;
    END IF;
    SELECT count(*) INTO n FROM public.exercises WHERE org_id = t.id AND deleted_at IS NULL;
    IF n > 0 THEN
      RAISE EXCEPTION 'fold refused: % live exercise(s) still belong to % — run migration 20261122000020 first', n, t.name;
    END IF;

    -- Moving a row between spaces trips the guards that exist to stop exactly that (cross-space
    -- references, completed sessions are immutable, plan versions). This is the sanctioned move.
    ALTER TABLE public.workouts              DISABLE TRIGGER USER;
    ALTER TABLE public.programs              DISABLE TRIGGER USER;
    ALTER TABLE public.program_assignments   DISABLE TRIGGER USER;
    ALTER TABLE public.assignment_plan_items DISABLE TRIGGER USER;
    ALTER TABLE public.workout_sessions      DISABLE TRIGGER USER;
    ALTER TABLE public.workout_favorites     DISABLE TRIGGER USER;
    ALTER TABLE public.api_keys              DISABLE TRIGGER USER;

    UPDATE public.workouts              SET org_id = v_target WHERE org_id = t.id; GET DIAGNOSTICS n = ROW_COUNT; RAISE NOTICE '% → workouts: %', t.name, n;
    UPDATE public.programs              SET org_id = v_target WHERE org_id = t.id; GET DIAGNOSTICS n = ROW_COUNT; RAISE NOTICE '% → programs: %', t.name, n;
    UPDATE public.program_assignments   SET org_id = v_target WHERE org_id = t.id; GET DIAGNOSTICS n = ROW_COUNT; RAISE NOTICE '% → assignments: %', t.name, n;
    UPDATE public.assignment_plan_items SET org_id = v_target WHERE org_id = t.id; GET DIAGNOSTICS n = ROW_COUNT; RAISE NOTICE '% → plan items: %', t.name, n;
    UPDATE public.workout_sessions      SET org_id = v_target WHERE org_id = t.id; GET DIAGNOSTICS n = ROW_COUNT; RAISE NOTICE '% → sessions: %', t.name, n;
    UPDATE public.workout_favorites     SET org_id = v_target WHERE org_id = t.id; GET DIAGNOSTICS n = ROW_COUNT; RAISE NOTICE '% → favourites: %', t.name, n;
    UPDATE public.api_keys              SET org_id = v_target WHERE org_id = t.id; GET DIAGNOSTICS n = ROW_COUNT; RAISE NOTICE '% → api keys: %', t.name, n;
    UPDATE public.api_idempotency_keys  SET org_id = v_target WHERE org_id = t.id;
    UPDATE public.api_key_audit         SET org_id = v_target WHERE org_id = t.id;

    ALTER TABLE public.workouts              ENABLE TRIGGER USER;
    ALTER TABLE public.programs              ENABLE TRIGGER USER;
    ALTER TABLE public.program_assignments   ENABLE TRIGGER USER;
    ALTER TABLE public.assignment_plan_items ENABLE TRIGGER USER;
    ALTER TABLE public.workout_sessions      ENABLE TRIGGER USER;
    ALTER TABLE public.workout_favorites     ENABLE TRIGGER USER;
    ALTER TABLE public.api_keys              ENABLE TRIGGER USER;

    -- The team organization is gone from the product: no membership grants access to it any
    -- more, and it is soft-deleted (the row and its audit events stay).
    DELETE FROM public.organization_memberships WHERE org_id = t.id;
    UPDATE public.organizations SET join_mode = 'invite', deleted_at = now() WHERE id = t.id;
  END LOOP;
END;
$$;
