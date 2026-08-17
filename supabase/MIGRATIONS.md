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

## Planned baseline (slice 1) — one concern per file

```
2026XXXX000001_organizations.sql
2026XXXX000002_organization_memberships.sql
2026XXXX000003_user_profiles_and_events.sql
2026XXXX000004_invitations.sql
2026XXXX000005_rls_baseline.sql
2026XXXX000006_is_org_member_rpc.sql          -- client-callable, SECURITY DEFINER, pinned search_path
…
```

Reference data seeds (Phase 2 `exercise_chart`) are idempotent (`ON CONFLICT DO UPDATE`) and
protected by BEFORE DELETE / BEFORE TRUNCATE triggers, exactly like keyholder's global
konteringsmallar.
