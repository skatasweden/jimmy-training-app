# Migrations

`supabase/migrations/` — timestamped files (`YYYYMMDDHHMMSS_description.sql`), one concern each,
header comment, no business logic (`docs/ARCHITECTURE.md` "Migration file standards").

## Two modes: dev vs post-deploy — the rules are opposite

### Dev mode — CURRENT STATE (nothing pushed to production)

- Migrations may be edited, folded and re-squashed freely; nothing is fossilised anywhere.
- `npx supabase db reset` is **allowed in dev mode** — but only while there is no data anyone
  cares about in the local DB. The moment a global seed exists that others depend on (the Phase 2
  `exercise_chart`, a shared demo org used for testing), treat reset the way keyholder does:
  banned, `migration up` only, protection triggers on the seed. Add the deny rule to
  `.claude/settings.local.json` on that day (SETUP.md §7 has it prepared).
- Preferred even now: `npx supabase migration up` after adding a file, so the habit is right from
  the start.

Re-squash (dev only): `db reset` → `db dump --local --schema public` (schema + data for reference
tables) → strip OWNER/GRANT/SET blocks → append `auth.users` triggers → replace the baseline →
move old files to `_archive/` → `db reset` clean.

### Post-deploy mode — APPEND-ONLY, NON-NEGOTIABLE (from the first `db push` to prod)

- **Never edit a pushed migration.** Supabase tracks migrations by version, not content; the
  remote fossilises the original. Fix forward with a new file.
- **A schema change = a new timestamped file.** No exceptions.
- **`db reset --linked` is never a deployment strategy** — it wipes data.
- `--no-backup` on `supabase stop` must never be typed (deletes local volumes). `stop`/`start`
  without it is safe.

## Lint conventions (advisors must stay at zero)

- `(select auth.uid())` in policies, never bare `auth.uid()`; no `FOR ALL` next to `FOR SELECT`.
- `SET search_path = public, pg_temp` on every function.
- SECURITY DEFINER RPCs: `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated; GRANT … TO
  service_role;` in the same migration (new RPCs re-acquire PUBLIC EXECUTE by default).
- Check for an equivalent index before adding one.
- CI `duplicate-migration` fails on two files with the same timestamp; `supabase db lint
  --fail-on error` is blocking.
- **Explicit table grants.** This stack's default privileges for tables created by the migration
  role (`postgres`) are `Dxtm` only (TRUNCATE/REFERENCES/TRIGGER/MAINTAIN) for `anon` /
  `authenticated` / `service_role` — RLS policies are inert without a matching `GRANT`, and
  `service_role` (which bypasses RLS) still needs the base `GRANT` to touch the table at all. Every
  migration that adds a table ends with a `-- table grants` section granting exactly what the RLS
  policies and the server's direct queries need — `authenticated` gets `SELECT` to match
  `auth.uid()`-scoped policies, `service_role` gets the verbs `server/` actually calls. SECURITY
  DEFINER RPCs need no table grant of their own (they run as the function owner).

## Baseline (slice 1) — one concern per file

```
20260818000001_auth_core.sql       user_profiles, user_events (append-only trigger), RLS read-own,
                                    insert_user_event (SECURITY DEFINER), revoke_user_sessions,
                                    auth.users triggers (handle_new_user, handle_user_updated),
                                    trg_user_event_profile_updated (diff → user_events)
20260818000002_organizations.sql   organizations, organization_memberships, RLS member-read,
                                    is_org_member (client-callable, SECURITY DEFINER),
                                    create_organization_with_owner (SECURITY DEFINER,
                                    service_role only), active_organizations view
20260818000003_rls_grants_hardening.sql   narrows organization_memberships SELECT to the caller's
                                    own row (D6), revokes TRUNCATE on the four slice-1 tables from
                                    anon/authenticated + a statement-level guard trigger, grants
                                    SELECT on active_organizations (JT-F004/JT-F005)
20260818000004_join_mode.sql       organizations.join_mode ('invite'|'open'), active_organizations
                                    recreated, user_events event_type += membership_joined (slice 2)
20260818000005_exercises.sql       exercises (closed-list CHECKs, video_url, media jsonb, UNIQUE
                                    (org_id, slug), is_global ⇔ org_id IS NULL), updated_at trigger,
                                    partial index, RPC exercise_set_media (atomic media-key merge,
                                    service_role), RLS member SELECT, grants, active_exercises (slice 3)
20260818000006_exercise_media_bucket.sql   private Storage bucket exercise-media (50 MiB, six
                                    whitelisted mime types), idempotent upsert; no client policies
20260818000007_workouts.sql        workouts (slug UNIQUE per org, duration CHECK, soft delete) +
                                    workout_exercises (position UNIQUE DEFERRABLE, superset regex,
                                    prescription jsonb object CHECK, progression NULL, FK → exercises
                                    NO ACTION DEFERRABLE), updated_at triggers, indexes, RPC
                                    workout_replace_rows (atomic whole-list upsert, service_role),
                                    RLS member SELECT (rows via workout), grants, active_workouts (slice 4)
20260818000008_programs.sql        programs (schedule_mode CHECK sequence|weekly, length_weeks CHECK by
                                    mode, is_template, slug UNIQUE per org, soft delete, protection trigger
                                    programs_mode_lock) + program_days (one-shape CHECK, weekday 1–7 ISO,
                                    slot, label/notes/is_optional, UNIQUE (program_id, sequence_index) and
                                    UNIQUE (program_id, week_number, weekday, slot) both DEFERRABLE,
                                    FK → workouts NO ACTION DEFERRABLE, protection trigger
                                    program_days_mode_guard), updated_at triggers, indexes, RPC
                                    program_replace_days (atomic whole-list upsert, service_role),
                                    RLS member SELECT (days via program), grants, active_programs (slice 5)
20260819000009_program_assignments.sql   program_assignments (status CHECK, ended_at ⇔ terminal CHECK,
                                    cursor_sequence_index ≥ 0, notes ≤ 1000, partial UNIQUE one OPEN
                                    (active|paused) per athlete/program, indexes), updated_at trigger,
                                    protection trigger program_assignments_program_org_guard (cross-org),
                                    programs_mode_lock REPLACED (also locked while assignments exist),
                                    is_org_coach() (SECURITY DEFINER, client-callable like is_org_member),
                                    RLS SELECT own row OR is_org_coach, grants (slice 6)
20260819000010_workout_sessions.sql   workout_sessions (status CHECK, completed_at ⇔ completed CHECK,
                                    prescription_snapshot jsonb object, rpe_session 1–10, athlete_notes ≤ 1000,
                                    corrects_session_id self-FK SET NULL, refs SET NULL, partial UNIQUE ONE
                                    in_progress per (org, athlete), indexes) + set_logs (exercise_id NOT NULL →
                                    exercises NO ACTION DEFERRABLE, outcome CHECK done/adjusted/skipped, typed
                                    actuals with range CHECKs, prescribed jsonb NULL, UNIQUE (session, position,
                                    set_number)), updated_at trigger, protection triggers
                                    workout_sessions_completed_guard (completed: only deleted_at may change),
                                    set_logs_session_guard (no writes once completed; no insert into abandoned),
                                    session_no_hard_delete (direct DELETE refused via pg_trigger_depth() = 1;
                                    cascades + the sanctioned replace inside the RPC pass), RPCs
                                    session_replace_row_logs (one row's logs as a whole, atomic) +
                                    session_complete (session → completed + optional guarded cursor move +
                                    optional supersede, ONE transaction; service_role), RLS SELECT own OR
                                    is_org_coach (logs via the parent), grants, active_sessions (slice 7)
20260819000011_workout_favorites.sql  workout_favorites (org_id, athlete_user_id, workout_id → workouts CASCADE,
                                    created_at; UNIQUE (org, athlete, workout) = the "mine in org" index; FK-side
                                    index; hard delete — a toggle), protection trigger
                                    workout_favorites_workout_org_guard (cross-org), RLS SELECT own row OR
                                    is_org_coach, grants (slice 7b)
20260824000015_athlete_plan_queue.sql   the athlete plan queue (spec 2026-08-23 §2, §6) — ONE migration
                                    deliberately bundling table + backfill + cursor drop, because they must
                                    land atomically (the backfill reads cursor_sequence_index moments before
                                    dropping it): CREATES assignment_plan_items (position/status/source/
                                    scheduled_date etc., §2.1), protection triggers
                                    assignment_plan_items_shape_guard/_terminal_guard/_delete_guard, adds
                                    workout_sessions.plan_item_id, BACKFILLS one item per existing
                                    assignment's program_days (done/planned split from the old cursor /
                                    completed sessions, per §6.3), then DROPS
                                    program_assignments.cursor_sequence_index and ADDS plan_version; RPCs
                                    assignment_create_with_plan, plan_item_finish, plan_apply_items,
                                    plan_autocomplete, and session_complete REPLACED (finishes the linked
                                    plan item instead of moving a cursor). The version-bump trigger
                                    (assignment_plan_items_version_bump) is SECURITY DEFINER for the
                                    JT-F010 reason (`20260820000014`): it also fires inside `auth.users`
                                    delete cascades, where GoTrue's role has no grant on
                                    program_assignments — `REVOKE … FROM PUBLIC, anon, authenticated` /
                                    `GRANT … TO service_role` in the same migration, same as JT-F010.
                                    Still in DEV MODE at the time of writing (not yet pushed) — edited in
                                    place across its review/fix rounds; append-only starts the moment it
                                    is first pushed
20261223000001_wod_blocks.sql       a clock around a block (for time / AMRAP / EMOM): workouts.blocks and
                                    workout_sessions.block_results (jsonb objects, default {}), set_logs.calories;
                                    workout_replace_rows and program_deep_copy carry blocks, session_write_set_log
                                    and session_replace_row_logs carry calories; session_write_block_result writes a
                                    result together with its set logs. Additive only
```

**Post-deploy mode** for `0001`–`0014` (`0001`–`0004` pushed 2026-08-18, `0005`–`0007` and
`0008`–`0011` pushed 2026-08-19, `0012` (api_keys, slice 8) pushed 2026-08-19, `0013` (covers,
slice 3b) pushed 2026-08-20, `0014` (JT-F010 trigger fix) pushed 2026-08-20 — to the `staging`
branch and prod, see the deploy log in `PENDING-SECURITY-REVIEW.md`/`CLAUDE.md`): append-only,
fix-forward. Every new schema change from here is a new forward migration. **`0015`
(`20260824000015_athlete_plan_queue.sql`) is the one migration currently in dev mode** — the
athlete plan queue branch has not deployed yet, so it may still be edited in place; it becomes
append-only the moment it is first pushed.

Reference data seeds (Phase 2 `exercise_chart`) are idempotent (`ON CONFLICT DO UPDATE`) and
protected by BEFORE DELETE / BEFORE TRUNCATE triggers, exactly like keyholder's global
konteringsmallar.

## One-off data steps (`supabase/one-off/`)

SQL that is run once against a database by hand, in addition to the migrations — never by
`db push`, never recorded in the migration ledger. Each file says what it does, when it refuses to
run, and that it is idempotent. Rehearse on a local copy of the shape and on staging first, take a
row backup, then run it in production through the Management API.

| File | Ran in production | What |
|---|---|---|
| `20261122_fold_team_orgs.sql` | 2026-11-22 | Folds a pre-2026-11-22 team organization with a single member into that member's personal space |
