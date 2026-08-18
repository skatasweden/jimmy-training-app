# Pending Security Review — the security hub

> **This file is the single, always-current map of the project's security state.** Same role as
> keyholder's hub: the review queue (Waiting / In progress / Done), the open-findings register,
> the manual checks a human must do, and links to every other security doc. **Claude reconciles
> this file whenever ANY security-relevant work runs**: a fix, a review, a deploy of a security
> change, a new or closed finding. It must never fall behind reality — keyholder once lost a
> Critical account-takeover finding off every tracker; the lesson is this file.

Slice 1 (auth + organizations + memberships) is the first entry in the queue and register below.

---

## Golden Rules — how status is updated

1. **Update the moment reality changes.** Open a PR → add the row now. Take a review → set
   `In progress` before starting. Done → move the row the same day. `Waiting` means "lacks a
   review verdict", not "not in prod" — write merge/deploy status in the row text.
2. **One row = one piece of work = one branch/PR.** Split rather than merge.
3. **Move, never delete.** Done rows move to **Done**; when Done passes ~25 rows, archive verbatim
   to `docs/security/Avklarat/` and leave a one-line index row (finding ID + PR + outcome).
4. **`Done` means reviewed, not bug-free.** Problems found → `Done – actions required` + a note.
5. **Never `main` without at least `Done`** for work touching auth, tenant, migration, RLS,
   athlete data, uploads, or the external API.
6. **No silent status.** Every status change carries reviewer + date.
7. **When in doubt, raise the risk level.**
8. **Scope — security only, and only the web app.** Two filters before a row lands here: (a) is
   it a vulnerability in the app / API? A product bug or refactor is not our work here — one row,
   don't build it. (b) Which **attacker position** reaches it — *unauthenticated on the internet* /
   *logged in, no relation to the org* / *athlete in the same org* / *coach in the same org* /
   *`tr_live_` integrator*? The queue is ranked by that axis.
9. **One row per finding ID.** Never a multi-ID row.

Severity SLA (from **verified** finding to closed in prod): 🔴 Critical 24 h (release gate) ·
🟠 High 7 days · 🟡 Medium 30 days · 🟢 Low 90 days. Exceptions need owner + compensating control
+ hard expiry in the register below.

**Security owner:** _(name when the project has one — Linus by default if he continues the role
from keyholder; Erik decides product trade-offs a finding forces)._

---

## 🔗 Linked security documents

| Doc | What |
|---|---|
| [`docs/security/ACCESS-CONTROL-GATE.md`](docs/security/ACCESS-CONTROL-GATE.md) | The G1–G9 gate every function is checked against |
| `CLAUDE.md` → Authorization & Tenant Safety, The Access-Control Gate, Database Lint | The rules |
| `docs/security/Avklarat/` | Archived closed rows (created on first archive) |
| _keyholder's `PENDING-SECURITY-REVIEW.md` + `.claude/Säkerhet_Linus/`_ | The parent design; the class catalog there applies here by analogy |

---

## 🔓 Open findings (outside the review queue)

| ID | Severity | Attacker position | Where | Summary | Status | Owner / date |
|---|---|---|---|---|---|---|
| JT-F001 | Low (privacy/GDPR) | n/a — third-party script | `app/src/features/start/StartPage.tsx` (public `/`) | The start page's Instagram player loads Meta's `https://www.instagram.com/embed.js` (third-party script + cookies) — only after the visitor clicks a post tile, never on plain page view. Before public launch decide: consent notice in the player, or self-hosted media (Jimmy's own files) instead of the embed. Also the first external script on the origin: when a full resource CSP is written, `script-src`/`frame-src` must allow `www.instagram.com`. | Open | Erik / 2026-08-17 |
| JT-F002 | Low | coach/owner in the same org | `server/organization/members.ts` (`changeMemberRole`, `removeMember` — last-owner guard) | The last-owner guard is count-then-mutate (TOCTOU): two concurrent owner demote/leave/remove requests in a two-owner org can both pass the `count(owner) <= 1` check before either write lands, stranding the org without an owner. Spec D7 deliberately keeps the guard in TypeScript (not a DB constraint) for slice 1. Follow-up: an orchestration RPC that mutates with a `count(owner) > 1` predicate in the same statement; if it ever fires it is repairable by SQL (re-add an owner row). | Open | Erik / 2026-08-18 |
| JT-F003 | Low | n/a — affects the removed member, not an attacker | `server/organization/members.ts` (`removeMember` → RPC `revoke_user_sessions`), `supabase/migrations/20260818000001_auth_core.sql` | `revoke_user_sessions` on membership removal logs the removed user out of ALL orgs and devices, not only the org they were removed from — acceptable while every user is single-org (current product shape), but over-broad once multi-org membership is real. Narrow to a per-org/per-session revoke when multi-org ships. | Open | Erik / 2026-08-18 |
| JT-F004 | Medium | athlete in the same org | `supabase/migrations/20260818000002_organizations.sql` (`organization_memberships_select_member`) | The RLS SELECT policy on `organization_memberships` was member-scoped to the whole org, not the caller's own row — wider than spec D6 ("GET /members is owner/coach only, athlete gets 403"). Since the server enforces RLS access through the service-role key (RLS never runs on `/api/*`), this was reachable only by a member calling PostgREST directly with their own JWT, but that path did let any athlete enumerate every member row (user ids, roles) of their org, bypassing the app-layer D6 check entirely. | Closed 2026-08-18 (work/slice-1-auth-org) | Erik / 2026-08-18 |
| JT-F005 | Low | logged in, no relation to the org (also: coach/owner via a compromised/leaked JWT) | `supabase/migrations/20260818000001_auth_core.sql`, `20260818000002_organizations.sql` (table creation — no `REVOKE TRUNCATE`) | `anon` and `authenticated` kept this stack's default `TRUNCATE` grant on all four slice-1 tables (`user_profiles`, `user_events`, `organizations`, `organization_memberships`) — the append-only invariant on `user_events` (CLAUDE.md "Domain Invariants") was enforced only by a row-level `BEFORE UPDATE OR DELETE` trigger, which `TRUNCATE` skips entirely (it is statement-level). A row's per-row protection was real; the table's existence was not. | Closed 2026-08-18 (work/slice-1-auth-org) | Erik / 2026-08-18 |
| JT-F006 | Low (defense in depth) | logged in, no relation to the org | prod DB grants (`supabase_migrations` baseline `remote_schema` on prod set `ALTER DEFAULT PRIVILEGES … GRANT ALL ON TABLES TO anon, authenticated, service_role`) | Measured at the slice-1 deploy 2026-08-18: on prod, `anon`/`authenticated` hold INSERT/UPDATE/DELETE on all four slice-1 tables (local stack: only `Dxtm`), i.e. the local↔prod base grants differ. RLS is ON with SELECT-only policies, so every client write is denied — no exposure — but parity says a follow-up migration should `REVOKE INSERT, UPDATE, DELETE ON <slice-1 tables> FROM anon, authenticated` (and `REVOKE ALL … FROM anon`) so local and prod agree and RLS is not the only line. | Open | Erik / 2026-08-18 |

IDs: `JT-F001`, `JT-F002`, `JT-F003`, `JT-F004`, `JT-F005`, … (JT = jimmy-training).

### Exceptions register

| Finding | Why | Compensating control | Owner | Expiry |
|---|---|---|---|---|
| _(empty)_ | | | | |

---

## Waiting for review

| Branch / PR | Date | Files / areas | Risk / type | Status | Reviewer |
|---|---|---|---|---|---|
| work/slice-1-auth-org (PR #22) | 2026-08-18 | `supabase/migrations/20260818000001_auth_core.sql`, `20260818000002_organizations.sql`, `20260818000003_rls_grants_hardening.sql`, `server/middleware/{auth,org-access,platform-admin}.ts`, `server/user/*`, `server/organization/*`, `app/src/lib/{auth,org-context,LocaleSync}.tsx` | 🔴 auth, tenant, migration, RLS, trigger | Waiting (PR #22 merged 2026-08-18; deployed 2026-08-18 tag `7b2ddf9`) | – |
| work/slice-2-open-org | 2026-08-18 | `supabase/migrations/20260818000004_join_mode.sql`, `server/organization/{membership,join,update,routes}.ts`, `app/src/features/orgs/OrgPickerPage.tsx`, `app/src/features/coach/settings/OrgSettingsPage.tsx`, `app/src/hooks/useOrganizations.ts` | 🟡 tenant (self-join gate), migration | Waiting (PR #29 merged 2026-08-18; deployed 2026-08-18 tag `6e7ebf1`) | – |
| work/slice-3-exercises | 2026-08-18 | `supabase/migrations/20260818000005_exercises.sql`, `…0006_exercise_media_bucket.sql`, `server/exercise/{validate,shared,create,read,update,media,routes}.ts`, `server/middleware/org-access.ts` (`requireBoundObject`, registry `exercise`), `server/lib/slug.ts`, `app/src/hooks/useExercises.ts`, `app/src/features/coach/exercises/*`, `app/src/lib/image-compress.ts` | 🟡 tenant (new object kind), migration + Storage bucket, **file upload (G8)**, signed URLs | Waiting (PR #31 merged 2026-08-18; deployed 2026-08-19 tag `0bbe386`) | – |
| work/slice-4-workouts | 2026-08-19 | `supabase/migrations/20260818000007_workouts.sql` (two tables, RPC `workout_replace_rows`), `server/workout/{prescription,validate,shared,create,read,update,rows,duplicate,routes}.ts`, `server/middleware/org-access.ts` (registry `workout`), `app/src/hooks/useWorkouts.ts`, `app/src/lib/prescription.ts`, `app/src/features/coach/workouts/*` | 🟡 tenant (new object kind + body-carried exercise/row ids), migration + RPC (whole-list upsert), jsonb schema validation | Waiting (PR #32 merged 2026-08-19; deployed 2026-08-19 tag `0bbe386`) | – |
| work/slice-5-programs | 2026-08-19 | `supabase/migrations/20260818000008_programs.sql` (two tables, protection triggers `program_days_mode_guard` + `programs_mode_lock`, RPC `program_replace_days`), `server/program/{validate,shared,create,read,update,days,duplicate,routes}.ts`, `server/middleware/org-access.ts` (registry `program`), `app/src/hooks/usePrograms.ts`, `app/src/lib/program-days.ts`, `app/src/features/coach/programs/*` | 🟡 tenant (new object kind + body-carried workout/day ids), migration + RPC (whole-list upsert) + triggers, mode invariant | Waiting (PR open 2026-08-19; not deployed) | – |

Risk tags: `auth` · `tenant` · `athlete-scope` · `migration` · `RLS` · `trigger` · `session-log`
· `upload` · `api-v1` · `frontend` · `other`. Level: 🔴 high · 🟡 medium · 🟢 low.

### Gate report — slice 1 (work/slice-1-auth-org)

```
Gate report — slice 1
G1 ✅ authMiddleware verifies GoTrue JWTs; service bearer local-only (403 non-local, tested); timing-safe compare; /api/health + /public/* stay in front.
G2 ✅ requireMembership on every /:orgId route; GET / and POST / are user-scoped (membership rows of the caller only).
G3 ✅ members/:userId bound to the org via targetRole() → uniform 404; OBJECT_REGISTRY {organization, membership} + assertBelongsToOrg/assertAllBelongToOrg ready (unit-tested); no other client ids in slice 1.
G4 ✅ PATCH org → owner; GET members → owner|coach (D6); PATCH members → owner; DELETE members → owner OR self (in-handler); last-owner guard on demote/leave/remove (TOCTOU caveat — JT-F002).
G5 ✅ WRITABLE_FIELDS=['name'] (org), PROFILE_WRITABLE_FIELDS=['display_name','locale'] via pickAllowed; server-owned columns unreachable (tested).
G6 ✅ requireSelfOrCoach built + unit-tested; N/A on slice-1 routes (no athlete-owned rows yet) — athlete-scope test covers members/roles instead. Fix wave 2026-08-18: narrowed the organization_memberships RLS SELECT policy to the caller's own row (migration 0003, JT-F004) so a member can no longer enumerate other members' rows directly via PostgREST, closing the gap between the DB and the app-layer D6 check.
G7 ✅ password change = own session (updateUser + reauth nonce); no admin.updateUserById anywhere; membership removal → revoke_user_sessions (tested: refresh fails).
G8 ✅ fixed error strings only; onError uniform 500; GDPR export forced attachment + no-store; no uploads in slice 1.
G9 ✅ requirePlatformAdmin fail-closed incl. userId null (tested); no platform routes yet.
DoD tests: happy-path (organizations/user), authorization (coach PATCH → 403), cross-org (cross-org.test.ts), athlete-cannot-see-others (athlete-scope.test.ts), invariants (last-owner 409, append-only events trigger, allow-lists).
Known non-findings, recorded: removal revocation is immediate — revoke_user_sessions makes GoTrue reject the removed member's OLD access token right away (getUser validates the session row), so the API answers 401 and refresh also fails (tested); local service bypass sets userId=null and is treated as owner by requireMembership (keyholder parity; prod refuses the bearer with 403).
Recorded findings (not release-blocking, Low severity): JT-F002 (last-owner guard TOCTOU), JT-F003 (removal revokes sessions org-wide, not just the removed org) — see Open findings above.
Rulings taken this slice: uniform `unauthorized` (lowercase) body; session revoke via RPC not admin.signOut; window.location.origin for mail redirects + local port pool in config.toml; membership_removed event lives on the removed user's own timeline.
```

### Gate report — slice 2 (work/slice-2-open-org)

```
Gate report — slice 2 — open organization + "Följ"
G1 ✅ GET /api/organizations/open and POST /api/organizations/:orgId/join sit behind authMiddleware; both answer 401 without a JWT (tested).
G2 N/A-by-design on POST /:orgId/join — the caller is BECOMING a member; the gate is organizations.join_mode = 'open' checked in TS (join.ts), fail-closed: 'invite' → 403, unknown/soft-deleted org → 404 (tested). GET /open returns id/name/slug only for open, live orgs the caller is NOT in — the single non-member read, kept minimal.
G3 ✅ orgId bound to a live org row (`deleted_at IS NULL`) before any write; membership row keyed (org_id, user_id) UNIQUE.
G4 ✅ join_mode is written only through PATCH /:orgId (requireRole('owner')); coach → 403 (tested). Self-join creates 'athlete' ONLY — never a role from the client body (no body is read at all).
G5 ✅ WRITABLE_FIELDS = ['name','join_mode'] with a closed value check (isJoinMode: 'invite'|'open', else 400) — unit + integration tested; slug/created_by/deleted_at unreachable.
G6 N/A — no athlete-owned rows yet; D6 re-verified: a self-joined athlete reads the org, cannot list members (403), cannot PATCH (403).
G7 N/A — no credential change; a join does not touch sessions.
G8 ✅ fixed error strings (forbidden / not_found / invalid_join_mode / join_failed / list_failed); DB errors logged server-side only.
G9 N/A — no platform authority.
Invariant: ONE membership-creating engine — addMembership() (idempotent: existing role kept, a coach "joining" is not downgraded, one row on a re-join race via 23505 → re-read; membership_joined event with performed_by = self). Owner-on-create stays inside the create_organization_with_owner RPC (atomic with the org).
DoD tests: tests/integration/join.test.ts (9: default invite, 403 fail-closed, owner toggle + coach 403 + invalid 400 + org_updated diff, open list scoping, 201 join + event, idempotent 200, D6 after join, 404 unknown/soft-deleted + 401, close-again keeps members), tests/unit/join-mode.test.ts (3), app tests for the Följ section (3) and the settings toggle (4).
Rulings: join_mode default 'invite' (an org is closed until its owner opens it — Finsk Sisu is opened by hand in /coach/settings after deploy, no seed); membership_joined is a distinct event type from membership_created (coach/invite) so the audit trail says WHO acted; GET /open registered before /:orgId in the router (Hono matches in order).
```

### Gate report — slice 3 (work/slice-3-exercises)

```
Gate report — slice 3 — exercise library + media
G1 ✅ every /api/exercises route sits behind authMiddleware (401 without a JWT — tested); nothing mounted before the wall; no public route added.
G2 ✅ requireMembership on every route (`:orgId` path param) — athletes pass (they read the catalog, slice 2 rule), non-members 403 uniform (cross-org probes on all 8 verbs, tested).
G3 ✅ new registry kind `exercise` {exercises, org_id}; NEW primitive requireBoundObject(supabase,'exercise','exerciseId') chained on every :exerciseId route BEFORE the engine → foreign/missing/malformed id = uniform 404 (tested incl. B's id inside A on GET/PATCH/DELETE/upload/media-delete/media-urls). Engines re-filter org_id + deleted_at IS NULL as the second lock. org_id is nullable in the schema (Phase 2 additive) but assertBelongsToOrg compares org_id === orgId, so a NULL row never binds.
G4 ✅ requireRole('owner','coach') on POST/PATCH/DELETE/PUT media/DELETE media; athlete → 403 on all five (tested twice: integration + tests/security/athlete-scope). Reads (list/one/media-urls) any member.
G5 ✅ WRITABLE_FIELDS = [name, name_en, description, movement_pattern, load_type, equipment, primary_muscles, secondary_muscles, video_url] copied through pickAllowed BEFORE validation (create + patch); id/org_id/slug/media/is_global/code/created_by/created_at/updated_at/deleted_at unreachable (tested: forcing org_id/slug/is_global/media/code from the body is dropped; unit test asserts the list excludes every server-owned column). media.image/video written ONLY by media.ts through RPC exercise_set_media.
G6 N/A — exercises are org catalog rows, not athlete-owned; no per-athlete data in this slice.
G7 N/A — no credential or session change.
G8 ✅ uploads: raw body → Content-Length pre-check → real byte count vs cap (image 8 MB, video 50 MB → 413) → sniffMediaType on the first 64 bytes (JPEG/PNG/WebP/MP4-brands/MOV/WebM only; HEIC/AVIF/MKV/GIF/SVG/HTML/PDF → 415) → kind must match the route → stored with the SNIFFED content type at orgs/<orgId>/exercises/<id>/<kind>-<uuid>.<ext> in a PRIVATE bucket (no client policies; a bare object URL without the signature is refused — tested). Client MIME ignored (tested: PNG bytes labelled octet-stream accepted, MP4 bytes labelled image/png refused). Playback via 1 h signed URLs minted after G2 — inline rendering is safe because nothing outside the image/video whitelist can ever be stored (svg/html/xml never reach Storage). Error bodies are fixed identifiers (invalid_*, unsupported_media_type, payload_too_large, not_found, forbidden, list_failed…); PostgREST/Storage messages logged server-side only. Search input is escaped for PostgREST (`\ % _`, and `,()` neutralised) — tested with a hostile string.
G9 ✅/N/A — no global (org_id NULL) exercise is ever created or read in slice 3; is_global forced false in create.ts; the CHECK (is_global = (org_id IS NULL)) keeps the two in lock-step for Phase 2.
Invariants: soft delete only (DELETE → deleted_at; row + Storage objects kept; every verb answers 404 afterwards; a re-created same-name exercise gets a fresh suffixed slug — tested); slug stable across renames; media merge is ONE atomic UPDATE (RPC) so image+video uploads/removals cannot clobber each other; replaced objects are removed after the row update succeeds (orphan on failure, never a broken row); the object we uploaded is deleted again if the row turned out not to be live (no orphan on a lost race with soft delete).
DoD tests: tests/integration/exercises.test.ts (12: create+defaults+G5 drop, suffixed slug, 11 validation cases, list+search+3 filters+bogus filter+hostile q, read 404s, PATCH allow-list+slug stable+video_url, athlete reads/403s, PNG upload+signed URL+bare URL refused+JPEG replace removes old object, mp4/mov/webm accepted, six 415s + 400 kind + 400 empty + 413 real body, media DELETE idempotent, soft delete on every verb), tests/security/cross-org.test.ts (+8 probes 403, +5 probes 404 + upload 404), tests/security/athlete-scope.test.ts (+1: read ok, 5 mutations 403), tests/unit/exercise-validate.test.ts (6), tests/unit/media-sniff.test.ts (3), app tests ExercisesPage (3) + ExerciseForm (3), locale parity picks up the new `exercises` namespace.
Rulings: uploads go THROUGH the Worker (buffered, ≤50 MB) rather than direct-to-Storage signed uploads — keeps G8 in one engine; revisit if clips outgrow 50 MB (then: signed upload URL + post-upload sniff, or client transcoding). Signed URLs (1 h) instead of a Worker proxy for playback — the browser cannot attach a Bearer header to <video>. video_url is its own column (not inside media jsonb) so PATCH and uploads never race. No user_events for exercise CRUD (business data, not the user audit trail); created_by records the author.
Recorded findings: none new. Note for a reviewer: the Content-Length pre-check is advisory (a lying client is caught by the byte count), and a 50 MB body is held in Worker memory once (128 MB limit) — acceptable for one coach, flagged as the first thing to change if uploads become athlete-facing.
```

### Gate report — slice 4 (work/slice-4-workouts)

```
Gate report — slice 4 — workouts (pass) + prescription schema
G1 ✅ every /api/workouts route sits behind authMiddleware (401 without a JWT — tested on GET list/one + POST); nothing mounted before the wall.
G2 ✅ requireMembership on every route (`:orgId` path param) — athletes pass (they read the catalog, slice 2 rule), non-members 403 uniform (cross-org probes on all 7 verbs incl. PUT rows + duplicate, tested).
G3 ✅ registry kind `workout` {workouts, org_id}; requireBoundObject(supabase,'workout','workoutId') chained on every :workoutId route BEFORE the engine → foreign/missing/malformed id = uniform 404 (tested: B's id inside A on GET/PATCH/PUT rows/DELETE/duplicate). Body-carried ids are bound too: every `exercise_id` must be a LIVE exercise of THIS org (one query, count must match → else 400 invalid_exercise; tested with B's exercise, a soft-deleted one and a random uuid, on create AND replace) and every row `id` must belong to THIS workout (400 invalid_row_id; tested with another workout's row id — that row is untouched). The RPC repeats both locks: it refuses a workout that is not a live row of p_org_id (returns false → 404) and its ON CONFLICT … WHERE workout_id = p_workout_id never updates a foreign row.
G4 ✅ requireRole('owner','coach') on POST/PATCH/PUT rows/DELETE/duplicate; athlete → 403 on all five (tested twice: integration + tests/security/athlete-scope). Reads (list/one) any member.
G5 ✅ WRITABLE_FIELDS = [name, description, est_duration_min, tags] through pickAllowed BEFORE validation (create + patch); ROW_WRITABLE_FIELDS = [id, exercise_id, superset_group, prescription] — position is ALWAYS the array index, workout_id/progression/timestamps unreachable; id/org_id/slug/created_by/deleted_at unreachable on the workout (tested: forcing org_id/slug/created_by/deleted_at/rows in a PATCH body is dropped; unit test asserts both lists exclude every server-owned column). The prescription jsonb is normalised key-by-key (unknown keys dropped, numbers must be JSON numbers) — nothing client-shaped is stored verbatim.
G6 N/A — workouts are org catalog rows, not athlete-owned; no per-athlete data in this slice.
G7 N/A — no credential or session change.
G8 ✅ fixed error identifiers only (invalid_body/invalid_name/invalid_description/invalid_est_duration_min/invalid_tags/invalid_rows/invalid_row_id/invalid_exercise/invalid_superset_group/invalid_sets/invalid_set_target/invalid_load/invalid_rpe/invalid_rir/invalid_rest/invalid_tempo/invalid_notes/no_valid_fields/not_found/forbidden/create_failed/update_failed/rows_failed/list_failed/slug_conflict); DB/PostgREST messages logged server-side only; list search escaped for PostgREST (tested with a hostile string); no uploads.
G9 N/A — no platform authority; nothing global.
Invariants: rows are written ONLY through workout_replace_rows (one transaction: delete missing → upsert by id → touch updated_at) so a reorder is atomic and row ids are STABLE (tested: reorder keeps ids, new rows get ids, dropped rows are gone, empty list allowed); create-with-rows validates + binds BEFORE inserting the workout and deletes the shell if the row write fails (no half-made workout — tested that a bad payload creates nothing); duplicate goes through createWorkout (one write path) and copies live rows only (a retired exercise's row is not copied — tested); a soft-deleted exercise already in a workout stays in the read flagged `deleted: true` (tested); soft delete only (every verb 404 afterwards, rows kept, RPC refuses — tested); slug stable across renames; UNIQUE (workout_id, position) DEFERRABLE INITIALLY DEFERRED so renumbering never trips mid-statement; FK workout_exercises.exercise_id → exercises is NO ACTION DEFERRABLE INITIALLY DEFERRED: a referenced exercise can never be hard-deleted on its own, while an org cascade (exercises AND workouts) still commits.
DoD tests: tests/integration/workouts.test.ts (14: create + G5 drop, suffixed slug, 12 validation 400s + nothing half-created, create-with-rows + embedded exercise summary, list/count/search/tag/hostile q, 404s, PATCH allow-list + slug stable + clears, PUT rows replace/reorder/ids/renumber/empty, PUT rows refusals (foreign row id, retired/unknown exercise, bad body) with nothing changed, retired exercise flagged + skipped by duplicate, duplicate copies rows with new ids, athlete reads/5×403, 401s, soft delete on every verb + RPC false), tests/security/cross-org.test.ts (+7 probes 403, +5 probes 404, +3 body-plant probes 400), tests/security/athlete-scope.test.ts (+1: read ok, 5 mutations 403), tests/unit/prescription.test.ts (6), tests/unit/workout-validate.test.ts (5), app tests WorkoutsPage (3) + WorkoutRowsBuilder (3) + lib/prescription (6), locale parity picks up the new `workouts` namespace.
Rulings: rows are a whole-list PUT (one atomic call, drag-reorder = one save) rather than per-row routes; row ids are kept via upsert so slice 6/7 can reference them; the DB checks only jsonb shape — the prescription schema lives in TS (CLAUDE.md: DB = data + protection, TS = decisions); `progression` column added now (unused) exactly like exercises.code; the eight load kinds from DOMAIN-MODEL §6 ship in the schema on day one while the builder edits one kind per row (mixed kinds per set round-trip through the API but are not authored in the UI yet); no user_events for workout CRUD (business data); created_by records the author.
Recorded findings: none new. Note for a reviewer: the row engine issues two bind queries + one RPC + one re-read per save (four round-trips) — fine for a coach's builder, revisit if /api/v1 bulk imports arrive.
```

### Gate report — slice 5 (work/slice-5-programs)

```
Gate report — slice 5 — programs + scheduling (sequence | weekly)
G1 ✅ every /api/programs route sits behind authMiddleware (401 without a JWT — tested on GET list/one + POST); nothing mounted before the wall.
G2 ✅ requireMembership on every route (`:orgId` path param) — athletes pass (they read the catalog, slice 2 rule), non-members 403 uniform (cross-org probes on all 7 verbs incl. PUT days + duplicate, tested).
G3 ✅ registry kind `program` {programs, org_id}; requireBoundObject(supabase,'program','programId') chained on every :programId route BEFORE the engine → foreign/missing/malformed id = uniform 404 (tested: B's id inside A on GET/PATCH/PUT days/DELETE/duplicate). Body-carried ids are bound too: every non-null `workout_id` must be a LIVE workout of THIS org (one query, count must match → else 400 invalid_workout; tested with B's workout, a soft-deleted one and a random uuid, on create AND replace) and every day `id` must belong to THIS program (400 invalid_day_id; tested with another program's day id in-org AND B's day id cross-org — the foreign day is untouched). The RPC repeats both locks: it refuses a program that is not a live row of p_org_id (returns false → 404) and its ON CONFLICT … WHERE program_id = p_program_id never updates a foreign day. The day engine reads schedule_mode/length_weeks from the DB row, never from the body.
G4 ✅ requireRole('owner','coach') on POST/PATCH/PUT days/DELETE/duplicate; athlete → 403 on all five (tested twice: integration + tests/security/athlete-scope). Reads (list/one) any member.
G5 ✅ WRITABLE_FIELDS = [name, description, schedule_mode, length_weeks, is_template] through pickAllowed BEFORE validation (create + patch); DAY_WRITABLE_FIELDS = [id, workout_id, week_number, weekday, label, notes, is_optional] — sequence_index is ALWAYS index+1, slot ALWAYS the ordinal within the cell, program_id/timestamps unreachable; id/org_id/slug/created_by/deleted_at unreachable on the program (tested: forcing org_id/slug/created_by/deleted_at/days in a PATCH body is dropped; unit test asserts both lists exclude every server-owned column). A sequence payload carrying week/weekday is refused (invalid_day_shape) rather than silently dropped.
G6 N/A — programs are org catalog rows, not athlete-owned; no per-athlete data in this slice (assignments = slice 6).
G7 N/A — no credential or session change.
G8 ✅ fixed error identifiers only (invalid_body/invalid_name/invalid_description/invalid_schedule_mode/invalid_length_weeks/invalid_is_template/invalid_days/invalid_day_id/invalid_workout/invalid_day_shape/invalid_week/invalid_weekday/invalid_label/invalid_notes/invalid_is_optional/invalid_day/mode_locked/no_valid_fields/not_found/forbidden/create_failed/update_failed/days_failed/list_failed/slug_conflict); DB/PostgREST/trigger messages logged server-side only; list search escaped for PostgREST (tested with a hostile string); an unknown `mode` filter answers [] (never "all"); no uploads.
G9 N/A — no platform authority; nothing global.
Invariants: the ONE-mode rule holds in three layers — CHECK program_days_one_shape (a mixed row is refused even by service_role, tested), trigger program_days_mode_guard (a weekly-shaped day under a sequence program is refused directly at the DB, tested), trigger programs_mode_lock (a mode flip with days is refused directly at the DB, tested) and the server (409 mode_locked with days, 200 switch on an empty program with length defaulted/cleared, tested); positions/slots are server-owned and re-derived from array order on every save (reorder keeps ids, moving a day between cells keeps its id and re-slots, tested); length_weeks may not shrink below a planned week (400) and a PUT into week > length is refused (invalid_week) — tested; days are written ONLY through program_replace_days (one transaction: delete missing → upsert by id → touch updated_at; empty list allowed; RPC refuses a soft-deleted program — tested); create-with-days validates + binds BEFORE inserting the program and deletes the shell if the day write fails (nothing half-created — tested); duplicate goes through createProgram (one write path), keeps mode/length/template, copies live days + rest markers with NEW ids and skips a retired workout's day (tested); a soft-deleted workout already planned stays flagged deleted (tested); soft delete only (every verb 404 afterwards, days kept, tested); slug stable across renames; both UNIQUEs on program_days DEFERRABLE INITIALLY DEFERRED so renumbering/moving never trips mid-statement; FK program_days.workout_id → workouts NO ACTION DEFERRABLE (a planned workout is never hard-deleted on its own; the org cascade still commits — afterAll cleanup exercises it).
DoD tests: tests/integration/programs.test.ts (17: create + G5 drop, suffixed slug + weekly default, 17 validation 400s + nothing half-created, create weekly with days + slots + embedded workout summary, list/day_count/search/mode/unknown mode/hostile q, 404s, PATCH allow-list + slug stable, mode switch on empty program + sequence length 400, PUT days sequence replace/reorder/ids/renumber/rest/empty, PUT days refusals (foreign day id, retired/unknown workout, wrong shape, bad body) with nothing changed, 409 mode_locked + three direct DB-trigger/CHECK probes + length shrink 400 + week > length, weekly move keeps id + re-slots, retired workout flagged + skipped by duplicate, duplicate copies days with new ids, athlete reads/5×403, 401s, soft delete on every verb + RPC false), tests/security/cross-org.test.ts (+7 probes 403, +5 probes 404, +3 body-plant probes 400 incl. B's day id), tests/security/athlete-scope.test.ts (+1: read ok, 5 mutations 403), tests/unit/program-validate.test.ts (6), app tests ProgramsPage (3) + SequenceDaysBuilder (3) + WeeklyGridEditor (3) + lib/program-days (4), locale parity picks up the new `programs` namespace.
Rulings: days are a whole-list PUT (one atomic call) like workout rows, ids kept via upsert so slice 6 (assignment cursor / next workout) and slice 7 (session.program_day_id) can reference them; the mode invariant got DB triggers (protection, no decision) on top of the CHECK because "never mix modes" is a CLAUDE.md domain invariant, while the WHY (409/400) stays in TS; slot/sequence_index are server-owned so the client can never create a gap or a collision; a rest marker requires a label (a marker with no text is meaningless); label/notes/is_optional ship now (§6), program_phases/placement_hint do not; the editor PATCHes meta BEFORE PUTting days so "add a week and plan into it" is one Spara; no user_events for program CRUD (business data); created_by records the author.
Recorded findings: none new. Note for a reviewer: the day engine issues one mode read + two bind queries + one RPC + one re-read per save (five round-trips) — fine for a coach's editor; slice 6 must add "or has assignments" to the mode lock in update.ts (the trigger only knows about days).
```

## In progress

| Branch / PR | Date | Files / areas | Risk / type | Status | Reviewer |
|---|---|---|---|---|---|
| _(empty)_ | | | | | |

## 🚦 Manual checks (need a human hand)

| # | What | Why a human | Status |
|---|---|---|---|
| MC1 | Create the GitHub repo + `protect-main` ruleset (require PR, the blocking checks as required contexts, no bypass actors) | repo admin rights | ✅ 2026-08-17: repo `skatasweden/jimmy-training-app` (private); ruleset `protect-main` (id 20940418) enforced with require-PR / no force-push / no deletion / no bypass actors AND the 8 required CI contexts (`.github/protect-main.ruleset.json`), applied after `.github/workflows/ci.yml` merged in slice 0 (PR #6, 8/8 green) |
| MC2 | Create the Supabase prod project (+ a staging preview branch) + the ONE Cloudflare Worker `finsksisu-app` (API + SPA, custom domains, `[env.staging]`) + secrets (prod and staging) before slice 9 — no Pages project (`docs/RUNTIME-PARITY.md`) | account owner | ✅ 2026-08-17: Supabase prod `vttihgjpwlotrjwrxrfo` (eu-central-1, ledger empty — no migrations yet) + persistent preview branch `staging` (`oharxgwazczhxfaidbia`); Worker secrets set on both `finsksisu-app` and `finsksisu-app-staging` (`SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `PUBLIC_APP_URL`, `RESEND_API_KEY`); first staging deploy (version `8bdd4b83…`, tag `e9958f0`) → smoke → first prod deploy (version `4de6e475…`, tag `e9958f0`) which created the custom domains `finsksisu.app` + `www`; Step 3 auth config all OK; Step 4 smoke green (200/200/401, security headers, chunks). Known external issue: Cisco OpenDNS/Umbrella resolvers currently classify `finsksisu.app` as malware (`malware.opendns.com`) — networks using OpenDNS see a block page; false-positive report to be filed by Erik (Google/Cloudflare DNS resolve fine). |
| MC3 | Decide the security owner + reviewer for this project | people decision | ⬜ |
| MC4 | Apply prod auth e-mail templates (recovery must carry `{{ .ConfirmationURL }}` — link flow, matching the local fix in `supabase/templates/password-reset.html` on this branch) and confirm the prod redirect allow-list includes `https://finsksisu.app/reset-password` | Supabase Auth dashboard config, applied + verified via the `deploy-to-production` skill, never written up from memory | ✅ 2026-08-18: recovery template pushed to prod via Management API (`mailer_templates_recovery_content` = `supabase/templates/password-reset.html`; read back: `{{ .ConfirmationURL }}` present, no `{{ .Token }}`); `uri_allow_list` = `https://finsksisu.app/**,https://*.finsksisu.app/**` covers `/reset-password`; Step 3 all OK (site_url, reauth ON, otp 8, min length 12, secure email change, SMTP Resend, Swedish subjects) |

## 🚀 Deploy log (prod = `finsksisu-app`, staging = `finsksisu-app-staging`)

Every deploy through `.claude/skills/deploy-to-production/SKILL.md`. `Tag:` = the short SHA read
back from `wrangler deployments list` (never from memory). One row per prod deploy.

| Date | Tag (commit) | Staging version | Prod version | Scope | Migrations | Smoke |
|---|---|---|---|---|---|---|
| 2026-08-17 | `e9958f0` | `8bdd4b83…` | `4de6e475…` | first deploy: start page + `/api/health`; created custom domains | none (ledger empty) | Step 3 all OK; Step 4 green (200/200/401, headers, 2 chunks) |
| 2026-08-17 | `4b4912b` | `bf322afc…` | `44f576fe…` | start page: photo band on mobile under the intro (PR #16/#19), `.gitignore` symlink fix (#18) | none | Step 3 all OK; Step 4 green from the edge (`--resolve`, OpenDNS still blocks): apex/www 200, health 200, auth wall 401, service-role bearer 401 (slice-0 stub — becomes 403 with slice 1), HSTS/nosniff/DENY, both chunks correct type, fake chunk → SPA fallback |
| 2026-08-18 | `7b2ddf9` | `5e43a678…` | `0736f4ef…` | slice 1: auth + organizations + memberships (PR #22; #23 docs-only on top) — first schema deploy | `20260818000001_auth_core`, `…0002_organizations`, `…0003_rls_grants_hardening` pushed to the `staging` branch, then prod (ledger repaired first: the stray `20260817140532 remote_schema` row from the 2026-08-17 `db pull` marked reverted on both; ledger md5 identical); verified 4 tables / 4 RPCs / 4 policies / triggers on both | staging: 200/200/401/403 + real signup→login→create org→my-role→profile round-trip on the branch DB; prod: apex/www 200, health 200, auth wall 401, service-role bearer **403** (bypass guard live), HSTS/nosniff/DENY, both chunks correct type, fake chunk → SPA fallback, real JWT round-trip (throwaway user, deleted) 200/200 |
| 2026-08-18 | `ae3ef15` | `b3026666…` | `8b94b6f5…` | design Edition 2 — every surface inherits the start page's world (PR #25; #26 docs-only on top): tokens, ui kit, all pages, favicon, one font link; the four auth e-mail templates re-pushed to prod via Management API (`mailer_templates_{confirmation,magic_link,recovery,reauthentication}_content`, PATCH 200, read back new palette) | none (ledger unchanged, 3/3) | staging: 200/200/401/**403** + throwaway-user JWT round-trip 200 (`/api/organizations`, `/api/user/profile`), user deleted; prod (edge `--resolve`): apex/www 200, health 200, auth wall 401, service-role bearer **403**, HSTS/nosniff/DENY, both chunks correct type, fake chunk → SPA fallback, throwaway-user JWT `/api/organizations` 200 (user deleted); Step 3 all OK (site_url, reauth gate, otp 8, pw 12, allow-list, SMTP); drift = docs only |
| 2026-08-18 | `6e7ebf1` | `780f875d…` | `7840b7fb…` | slice 2: open organization + "Följ" (PR #29) — `join_mode`, `addMembership()`, `GET /open`, `POST /:orgId/join`, picker Följ + settings toggle | `20260818000004_join_mode` pushed to the `staging` branch, then prod (ledger 4/4 identical on both) | staging: 200/200/401/403 + full join round-trip on the branch DB (default invite → 403, owner opens → 200, open list, join 201, re-join 200, athlete members 403; throwaway users + org deleted); prod from the edge: apex/www 200, health 200, auth wall 401, `/open` unauth 401, service-role bearer 403, HSTS/nosniff/DENY, both chunks correct type, fake chunk → SPA fallback, real JWT round-trip (throwaway user, deleted): `/organizations` 200, `/open` 200, join unknown org 404; Step 3 auth checks all OK. Prod org `Finsksisu` is still `join_mode=invite` — the owner opens it in `/coach/settings` |
| 2026-08-19 | `0bbe386` | `b42da92e…` | `7ee22f15…` | slices 3 + 4: exercise library + media (PR #31) and workouts/pass + prescription schema (PR #32) — `/api/exercises`, `/api/workouts`, coach `/coach/exercises` + `/coach/workouts` builder | `20260818000005_exercises`, `…0006_exercise_media_bucket`, `…0007_workouts` pushed to the `staging` branch (pooler URL — the direct `db.<ref>` host does not resolve from this network), then prod (ledger 7/7, md5 read back); verified in prod: 7 tables, RPCs `exercise_set_media` + `workout_replace_rows`, private bucket `exercise-media` (50 MiB), `active_*` views, 3 new RLS policies, `workout_exercises` FK/UNIQUE deferrable | staging: 200/200/401/403 + full round-trip on the branch DB (throwaway user: org → exercise 201 → workout with rows 201 (superset + `percent_rm` round-trip) → list 200 → PUT rows 200 → duplicate 201 → media-urls 200 → unknown org 403; org + user deleted); prod: apex/www 200, health 200, auth wall 401, service-role bearer **403**, HSTS/nosniff/DENY, both chunks correct type, fake chunk → SPA fallback, real JWT round-trip (throwaway user: `/organizations` 200, exercise 201, workout 201, PUT rows 200, duplicate 201, list 200, media-urls 200, unauth workouts 401; org + user deleted, prod counts back to 1 org / 0 exercises / 0 workouts); Step 3 auth checks all OK; drift = docs only |

## Done

| Branch / PR | Date | Files / areas | Risk / type | Status | Reviewer | Result |
|---|---|---|---|---|---|---|
| _(empty)_ | | | | | | |

## Template

```
| work/<label> (PR #NN) | YYYY-MM-DD | server/<domain>/…, supabase/migrations/…, app/src/… | 🔴 auth, tenant | Waiting | – |
```

Status values: `Waiting` · `In progress` · `Done` · `Done – actions required`
