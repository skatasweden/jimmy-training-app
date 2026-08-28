# Personal space + public programs — design

**Date:** 2026-08-28 · **Status:** approved by Erik (chat, 2026-08-28) · **Author:** Claude × Erik

## 0. What this is, and the product decision it changes

Three connected changes:

1. **Personal space** — every account can build (exercises, workouts, programs) and train
   immediately after signup, without creating or joining an organization.
2. **Public programs** — any creator can publish a program; every signed-in user can browse
   all public programs on an explore surface and follow one with one tap.
3. **Following multiple programs** — already fully supported (verified 2026-08-28: the
   one-open-assignment invariant is per `(athlete, program)`, and Idag renders one card per
   open assignment); nothing to build, documented here so nobody "rebuilds" it.

**This supersedes part of the 2026-08-17 decision** ("the app is Jimmy's internal tool; the
multi-coach question is deferred"). Decided by Erik 2026-08-28: the app becomes a platform
where **every user creates and publishes programs**. Jimmy/Finsk Sisu remains a first-class
org exactly as today. `Bussines-finsksisu/README.md` §1 and `docs/DOMAIN-MODEL.md` §2 are
updated in the same work. Still unchanged: no payments, no billing, no AI.

### Decisions taken in the brainstorm (Erik, 2026-08-28)

| # | Decision |
|---|---|
| D1 | Following a public program makes a **deep copy into the follower's own space** — the creator never sees the follower's logs; the copy is frozen at fetch time. (Rejected: membership-in-creator's-org — GDPR/privacy; rejected for now: update-tracking hybrid — additive later via `source_program_id`.) |
| D2 | The personal space is an **auto-created personal organization** (`is_personal = true`), invisible as an "organization" in the UI. Zero clicks for the user: create account → full menu → build. The entire tenant/authorization model, URL structure and gate system are reused untouched. |
| D3 | Explore is **signed-in only** for the first version. A logged-out/public explore surface is a possible later additive change. |

## 1. Personal space

### 1.1 Schema

- `organizations.is_personal boolean NOT NULL DEFAULT false` (new migration).
- Partial unique index: `CREATE UNIQUE INDEX organizations_one_personal_per_user ON
  organizations (created_by) WHERE is_personal AND deleted_at IS NULL` — **exactly one
  personal org per user**.
- Invariants (server-enforced, trigger-backed like `join_mode`'s siblings):
  - a personal org can never have `join_mode = 'open'` (CHECK: `NOT (is_personal AND
    join_mode = 'open')`);
  - a personal org never gets a second membership — `addMembership()` refuses (403
    `personal_org`) and a trigger on `organization_memberships` backs it;
  - `is_personal` is immutable after insert (trigger).
- **Backfill migration:** every existing `auth.users` row without a personal org gets one +
  an owner membership (same shape as `create_organization_with_owner`). Everyone gets one,
  including users who already own a real org (one consistent invariant).

### 1.2 Creation engine

One idempotent engine `ensurePersonalOrg(userId)` in `server/organization/personal.ts`:
returns the existing personal org or creates org + owner membership atomically (reusing the
`create_organization_with_owner` RPC with `is_personal = true`; slug `u-<first 8 hex of user
id>`, name = profile display name, fallback email local-part). Exposed as
`POST /api/me/personal-org` (G1 only, self-only by construction). The app calls it once on
session bootstrap (`AuthProvider`) as a safety net — the backfill plus signup-time call make
it a no-op in practice. Race-safe via the partial unique index (conflict → re-read).

### 1.3 UX / navigation

- **Signup → land directly in the personal space** (`/o/:personalOrgId/coach`, the owner
  role landing). The "Kom igång" first-run mode of the org picker is **removed**.
- The coach Hem page of a personal space shows a **welcome card** while the space has no
  programs and no assignments (dismissible via localStorage): three paths — *Utforska
  program*, *Följ en öppen organisation* (today: Finsk Sisu), *Skapa ditt första program*.
- The org switcher labels the personal org **"Mitt utrymme"** (i18n key, not the stored
  name) and lists it first. `pickNavOrg` falls back to it.
- **Menu in a personal space = the full coach menu minus Atleter and Medlemmar** (meaning-
  less alone); Inställningar hides the join-mode toggle. Everything else identical,
  including the Träna group — a copied public program is assigned in the personal org, so
  Idag/Program/Favoriter/Historik work there unchanged.
- Memberships/org DTOs expose `is_personal` so the frontend can do the above.
- Multi-org users (e.g. Finsk Sisu athletes) keep the org picker at `/` when they have >1
  org; training lives per org exactly as today. A merged cross-org "all my training" view is
  explicitly **out of scope** (recorded in ROADMAP ideas).

## 2. Public programs

### 2.1 Publish

- `programs.visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN
  ('private','public'))` (same migration).
- Publish/unpublish = `visibility` added to the program PATCH `WRITABLE_FIELDS` (G4:
  owner/coach, G5 allow-list). Server validation: publishing requires ≥ 1 program day (400
  `empty_program`). UI: a "Dela offentligt" toggle + state in the program editor.
- Publishing makes the program's **closed content** readable by any signed-in user: the
  program row, its days, the referenced workouts (rows + prescriptions) and the referenced
  exercises (name, description, media). This is inherent — a public program is useless
  without its content — and is stated on the publish toggle's confirm copy.
- Moderation: no admin surface in this slice. Emergency unpublish = service-role SQL,
  documented in `PENDING-SECURITY-REVIEW.md` as an accepted manual check (a G9 platform-
  admin unpublish is the recorded follow-up).

### 2.2 Explore surface

- New **user-scoped** page `/utforska` — the second documented exception to URL-scoped org
  routing (alongside `/konto`; CLAUDE.md + FRONTEND.md updated). Reachable from both
  surfaces: a nav leaf in the coach and train groups, plus a "Mina program | Utforska"
  button pair on `/coach/programs` and a link on `/train/programs`.
- Lists all `visibility = 'public'`, non-deleted programs across all orgs: cover, name,
  category, creator, schedule mode, length, day count. Search (`q`) + filter chips on
  **category** and **creator**, newest first.
- **Creator** = the org's name for real orgs (Finsk Sisu), the owner's display name for
  personal spaces (`is_personal` decides). Creator identity is `org_id` (filterable).
- Detail view `/utforska/:programId`: the full read-only program — days, workouts with
  prescriptions, exercise names/descriptions, media via signed URLs — plus the Follow
  button.

### 2.3 Public read engine — the new authorization class

`server/explore/` (mounted in `mountRoutes.ts`) is the ONE engine for reading published
content without membership:

- `GET /api/explore/programs` (list, filters, pagination)
- `GET /api/explore/programs/:programId` (detail; 404 unless `visibility='public'` and live)
- Both G1-gated only (signed-in). **Fail-closed closure rule:** the engine may read
  exclusively the published program row and rows reachable from it (days → workouts →
  workout_exercises → exercises), each re-checked to belong to the program's org; it mints
  signed media/cover URLs for exactly those objects (an extension of the documented media
  exception — gate-checked). It never lists buckets, never reads assignments, sessions,
  members, favorites or any athlete data. No RLS change — the service-role server enforces
  this in TypeScript like everything else.

### 2.4 Follow = deep copy + self-assign (one tap)

`POST /api/explore/programs/:programId/follow` (G1; source must be public and live):

1. Resolve the caller's personal org (`ensurePersonalOrg`) — **the copy always lands in the
   personal space** (a coach who wants a copy inside a real org can duplicate it from there
   later; out of scope now).
2. **Deep copy**, atomic (ONE RPC `program_deep_copy` doing the mechanical row duplication
   as orchestration; the TS engine validates and decides): exercises → workouts + rows →
   program (+ days). The copy sets `source_program_id` (new nullable column on `programs`;
   likewise `source_workout_id` / `source_exercise_id` on their tables) for attribution and
   dedupe. Copied program: `visibility='private'`, fresh slug, name kept.
3. **Dedupe:** within one follow, each source workout/exercise is copied once; across
   follows, an existing live copy with the same `source_*_id` in the personal org is reused
   instead of duplicated.
4. **Self-assign in the same transaction** (the RPC calls `assignment_create_with_plan`),
   `assigned_by = self`. Re-following when the copy already has an open assignment → 409
   `already_assigned`; re-following after completion assigns the existing copy afresh.
5. Storage objects (exercise media, covers) are copied server-side into the personal org's
   paths **after** commit; a media-copy failure logs and continues (rows are the record,
   media is convenience) — same tolerance stance as `plan_item_finish`.
6. Response: `{ org_id, program_id, assignment_id }` → the app navigates to the personal
   space's Idag, where the program appears as one more assignment card (existing UI).

The creator is never notified and never sees the follower (no follower list in this slice).

## 3. Gates (G1–G9 walk for the new surface)

| Gate | How it is met |
|---|---|
| G1 | All new routes behind `authMiddleware`; nothing anonymous. |
| G2 | Explore routes are the deliberate, documented exception: signed-in + `visibility='public'` replaces membership, single-sourced in `server/explore/`. Personal-org routes use `requireMembership` as always. |
| G3 | Explore detail/follow re-binds every fetched row to the published program's org; the copy RPC re-checks source visibility inside the transaction. |
| G4 | Publish via owner/coach PATCH; follow writes only into the caller's own personal org. |
| G5 | `visibility` joins the program `WRITABLE_FIELDS`; copy engine writes fixed column sets, no client-controlled fields. |
| G6 | The created assignment is self-owned (`assigned_by = self`, athlete = caller). |
| G7 | N/A — no credential surface touched. |
| G8 | Explore DTOs are built allow-list style (no `SELECT *` leakage of internal fields); signed URLs 1 h; no error passthrough. |
| G9 | Platform moderation (admin unpublish) recorded as a gap in `PENDING-SECURITY-REVIEW.md`; interim = service-role manual. |

## 4. Testing (per the Definition of Done)

- Personal org: created idempotently; exactly one per user; can't be opened, can't gain
  members, can't be re-flagged; backfill covers pre-existing users.
- Publish: coach-only; athlete/cross-org 403; empty program 400; unpublish hides it from
  explore immediately.
- Explore: private program invisible in list AND 404 on detail (the closure never leaks);
  soft-deleted program/workout/exercise handling; creator naming for both org kinds.
- Follow: happy path (copy + assignment + plan rows); re-follow dedupe; 409 on open
  assignment; source org sees nothing new; copier's logs invisible to the creator
  (cross-org denial both directions); atomicity (mid-copy failure leaves nothing).
- Regression: multi-program Idag still renders one card per assignment; one-session-at-a-
  time still blocks starts across programs.

## 5. Delivery — three PRs, each shippable

1. **Personal space + new onboarding** — migration (`is_personal` + backfill), invariant
   triggers, `ensurePersonalOrg` + route, signup landing, welcome card, nav/menu changes,
   org-switcher naming, i18n (sv + en).
2. **Publish + explore** — migration (`visibility`, `source_*_id` columns), publish toggle,
   `server/explore/` list + detail, `/utforska` pages, filters, nav entries, program-page
   button pair.
3. **Follow** — `program_deep_copy` RPC, follow engine + route, media copy, Idag landing,
   re-follow semantics.

Docs updated in the same PRs: `ARCHITECTURE_PRD.md`, `docs/DOMAIN-MODEL.md` (§2 tenancy
decision, §3.3 visibility + provenance columns, new §on explore), `docs/ROADMAP.md`,
`CLAUDE.md` (URL-exception list, invariants), `app/FRONTEND.md`, `Bussines-finsksisu/
README.md` §1, `PENDING-SECURITY-REVIEW.md` (new surface + moderation gap).

## 6. Explicitly out of scope (recorded, not built)

- Update tracking on copies ("the creator updated this program") — enabled later by
  `source_program_id`.
- Logged-out/public explore, SEO/share links (D3).
- Copying a public program into a *real* org; follower lists/counters; ratings; comments.
- A merged cross-org "all my training" view.
- Admin/moderation UI (G9 follow-up), reporting/flagging content.
- `/api/v1` exposure of explore/publish (additive later under the version lifecycle).
