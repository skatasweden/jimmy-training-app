# Architecture — Where Logic Lives

The single most important rule for how this codebase is structured. Follow it strictly. The short
version lives in `CLAUDE.md`; this file is the deep reference. It is keyholder's
`docs/ARCHITECTURE.md` translated to the training domain — the layers and the decision tree are
identical on purpose.

## Three layers, strict separation

```
┌──────────────────────────────────────────────────────────────┐
│  Supabase (Database)  =  DATA + PROTECTION                    │
│                                                              │
│  YES: tables, columns, constraints, RLS policies,            │
│       triggers that PROTECT data (session immutability,      │
│       no hard delete of logs, audit trail),                  │
│       reference data (global exercise library / Phase 2      │
│       exercise chart)                                        │
│                                                              │
│  NO:  business logic, calculations, "next workout",          │
│       progression, reports, anything that thinks or decides  │
├──────────────────────────────────────────────────────────────┤
│  Server (Hono, Worker-compatible)  =  ALL BUSINESS LOGIC     │
│                                                              │
│  YES: program scheduling (next/today for an athlete),        │
│       prescription validation, snapshotting at session       │
│       start, PR detection, e1RM/volume math, progress %,     │
│       open-org join, invitations, API-key auth, reports      │
│                                                              │
│  Each domain = one folder in server/:                        │
│    server/organization/     — create/update org, memberships │
│    server/organization/membership.ts — the ONE join engine   │
│    server/invitations/      — invite/accept (2b, deferred)   │
│    server/exercise/         — library CRUD, media upload     │
│    server/workout/          — workouts + rows, prescription  │
│    server/program/          — programs + days, mode rules    │
│    server/program-schedule/ — next workout, calendar, cursor │
│    server/assignment/       — assign/pause/complete          │
│    server/session/          — start (snapshot), log, complete│
│    server/athlete/          — athlete-facing read models     │
│    server/reports/          — Phase 2 progress/volume/PR     │
│    server/api-v1/           — external facade + OpenAPI      │
│    server/user/             — profile, events, GDPR export   │
│    server/middleware/       — auth, org-access, platform-admin│
├──────────────────────────────────────────────────────────────┤
│  Frontend (React)  =  DISPLAY + USER INPUT                    │
│                                                              │
│  Calls server API, renders results. No direct DB access.     │
│  No business logic — only formatting and UI state.           │
│  Two surfaces: coach dashboard + athlete "train" surface.    │
└──────────────────────────────────────────────────────────────┘
```

## What stays in the database (migrations)

- **Tables and columns** — schema definitions (`docs/DOMAIN-MODEL.md` §3)
- **Constraints** — UNIQUE, NOT NULL, CHECK (e.g. `schedule_mode`, the sequence-vs-weekly CHECK)
- **RLS policies** — defense in depth for multi-tenant access (the server bypasses RLS with the
  service-role key; TS is the real boundary)
- **Protection triggers** — completed-session immutability, no hard delete of `workout_sessions`
  / `set_logs` / referenced `exercises`, `updated_at` maintenance, user-event audit logging
- **Reference data tables** — the global exercise library (Phase 2 `exercise_chart`), seeded by
  idempotent migration and protected by triggers exactly like keyholder's global konteringsmallar

## What goes in the server (TypeScript)

- **All scheduling** — "which workout is next/today for athlete X" (`server/program-schedule/`)
- **All validation involving rules** — prescription schema, mode consistency, one active
  assignment, athlete membership before assignment
- **All calculations** — e1RM, tonnage/volume, PRs, adherence, progress %
- **All operations** — start session (snapshot), complete session, correct session, pause/resume
  assignment, duplicate program, import/export
- **All reports** — anything that reads logs, computes, and returns a result (Phase 2)

## Stored vs calculated values

- **Prescription snapshot:** STORED on `workout_sessions` at start. Never recomputed from the
  (possibly edited) workout afterwards.
- **Next workout / today:** CALCULATED from `schedule_mode` + `cursor_sequence_index` /
  `start_date` + completed sessions. Never stored as truth.
- **`set_logs.is_pr`:** a CACHE written by the server at log time; re-derivable from history.
- **Progress %, volume, e1RM, adherence:** ALWAYS CALCULATED.
- **`program_assignments.cursor_sequence_index`:** stored pointer, advanced by the server when a
  session completes; recoverable from sessions if lost.

## Never put business logic in SQL migrations

Migrations are for schema changes only. If you need a new calculation, schedule rule, or
operation:
1. Create a TypeScript file in the appropriate `server/` subfolder
2. The function fetches data from Supabase, computes the result, and returns it
3. Wire it up as a route in `server/<domain>/routes.ts`, mounted from `server/mountRoutes.ts` (the
   ONE route list — the single entry `worker/src/index.ts` calls it, locally and in prod;
   `docs/RUNTIME-PARITY.md`)

The only functions allowed in migrations are trigger functions that protect data integrity, and
transaction-orchestrating RPCs (e.g. `complete_session()` writing session + cursor atomically) that
contain no decision logic — the decisions are made in TS and passed in.

## Migration file standards

- **One concern per migration.** A table, OR a trigger, OR RLS policies — not all three.
- **Descriptive names.** `20260901120000_add_session_immutability_trigger.sql` — never `_fixes.sql`.
- **Header comment.** 2–3 lines explaining what and why.
- **No business logic.**
- **Lint clean.** `(select auth.uid())` in policies, `SET search_path = public, pg_temp` on
  functions, REVOKE/GRANT on SECURITY DEFINER RPCs, no duplicate indexes.

## Decision tree: where does this code go?

1. **Table, column, or foreign key?** → Migration
2. **Constraint (UNIQUE, CHECK, NOT NULL)?** → Migration
3. **RLS?** → Migration
4. **A trigger that PREVENTS bad data?** ("completed session is immutable", "no hard delete of
   logs") → Migration
5. **ANYTHING else?** → `server/` as TypeScript

If in doubt: **put it in `server/`.**

## Runtime constraints (Worker-compatible server)

Every `server/**` module runs in a Cloudflare Worker in production. No `fs`, no native bindings,
no heavy per-request CPU, no long-lived processes. Exercise media (video/image) is compressed on
the client and stored in Supabase Storage as uploaded; thumbnails are client-generated. See
CLAUDE.md "Runtime Selection".
