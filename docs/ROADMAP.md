# Roadmap — two phases, built in slices

Status legend: ⬜ not started · 🟨 in progress · ✅ merged to main · 🚀 in production.
Update the status column in the same PR that changes it. Deploy status is verified against prod,
never written from memory.

---

## Phase 1 — coach creates, athlete follows (no report pages)

### The 2-day MVP cut (decided 2026-08-17, target 2026-08-19)

Erik's answers to the interview list (`Bussines-finsksisu/README.md` §9, `team/jimmy.md`) set a
hard near-term goal: **within two days Jimmy can create programs and an athlete can perform and
log them; the athlete's "see and perform" flow is the priority.** The app is Jimmy's internal
tool — no payments, single org. Everything is built as the *thinnest vertical slice* through
slices 0–7 + a minimal 9, without breaking any architecture rule (the rules are cheaper to keep
than to retrofit — that is the whole keyholder lesson):

| Day | Build | From slice |
|---|---|---|
| 1 | Bootstrap; auth + org + memberships (org auto-created for the coach; Jimmy's org is **open** — anyone with an account taps "Följ" and becomes an athlete); exercises CRUD with **video as URL or Storage upload, no transcoding**; workouts with ordered rows + a *simple typed prescription* (sets × reps, load as kg/%/RPE/free, notes); programs in **`sequence` mode only** with ordered days; assign to athlete | 0, 1, 2, 3, 4, 5, 6 |
| 2 | Athlete surface: Today/next → workout **overview** (exercise name + prescription per row) → **detail** (video + text) → per-exercise **done / adjusted / skipped** → session completes → **history**; **favourite workouts** page (mark ★, start ad hoc); first production deploy so Jimmy can log in | 7, 7b, 9 |

Explicitly **after day 2**: `weekly` mode UI, session-indexed "Pass 1–8" progression, per-set
logging with rest timer, blocks, per-athlete overrides, API keys (slice 8), reports. Every one of
these stays *additive* on the schema above.


Goal: Jimmy can build exercises → workouts → programs (sequence or weekly), assign them to
athletes; an athlete opens the app, sees today/next, taps through the workout and logs sets. Plus
the platform plumbing keyholder already proved: auth, tenant safety, external API keys, CI/PR
flow. Invitations are designed but deferred (slice 2b) — see below.

| # | Slice | What "done" means | Status |
|---|---|---|---|
| 0 | **Bootstrap** | Repo scaffold per `SETUP.md` + `docs/RUNTIME-PARITY.md`: ONE package root, `wrangler.toml` (assets + `run_worker_first`), `worker/src/index.ts` → `server/mountRoutes.ts` (+ `/api/health`), `vite.config.ts` with `@cloudflare/vite-plugin`, vitest-pool-workers, workers-types-only tsconfig, Supabase local on 5462x, `.dev.vars` + `app/.env`, CI workflow with the eight blocking checks, `protect-main` ruleset, `.claude` guardrails. `curl` on 5190 `/` AND `/api/health` answers 200 from ONE process; `vite build && wrangler deploy --dry-run` green; the `node:fs` guard test fails typecheck as intended. | ✅ 2026-08-17 (PR #6; measured deviations recorded in `SETUP.md` §5) |
| 1 | **Auth + organizations + memberships** | Signup/login/forgot-password (reset link), `organizations`, `organization_memberships`, `user_profiles`, `user_events`, `/konto`. `authMiddleware`, `requireMembership`, `requireRole`, `checkMembership`, `assertBelongsToOrg` + `OBJECT_REGISTRY`, `requireSelfOrCoach`. Org create → owner membership. URL-scoped `/o/:orgId/*`, `useActiveOrg`, `useOrgHref`. Cross-org denial tests. | 🚀 2026-08-18 — merged (PR #22) and deployed the same day (tag `7b2ddf9`, prod version `0736f4ef…`, migrations 0001–0003 on staging branch + prod) |
| 2 | **Open organization + "Följ"** (replaces invitations for the MVP — Erik 2026-08-18) | `organizations.join_mode` (`'invite'` \| `'open'`, default `'invite'`; Finsk Sisu = `open`, owner toggles it in `/coach/settings`). `GET /api/organizations/open` (id/name/slug of open orgs, any signed-in user), `POST /api/organizations/:orgId/join` → athlete membership via ONE `addMembership()` engine (`server/organization/membership.ts`), idempotent, `membership_joined` event, 403 when `join_mode='invite'`. Signed-in `/` lists open orgs you are not in with a "Följ" button → lands in `/o/:orgId/train`. Athletes read the org **catalog** (exercises, workouts, programs) — mutations stay coach-only. Tests: join denied on invite-only org, idempotent re-join, athlete cannot mutate catalog, cross-org denial. | 🚀 2026-08-18 (PR #29, deployed the same day, tag `6e7ebf1`) — migration `20260818000004_join_mode`, `addMembership()` + `join.ts`, `GET /open` + `POST /:orgId/join`, "Följ" on `/`, join-mode toggle in `/coach/settings`; "athletes read the catalog" is a rule slices 3–5 inherit (any member passes `requireMembership`, mutations gated `owner`/`coach`) — nothing to build until the catalog exists |
| 2b | **Invitations** (deferred 2026-08-18 — build when a second org or a closed group needs it) | Coach invites athlete/coach by email (token, 7 days); public by-token summary; authenticated accept; `create-account`; login `?redirect=` honored only for accept path. Accept calls the SAME `addMembership()` engine as slice 2 — a second entry, not a second write path. | ⏸ deferred |
| 3 | **Exercise library** | `exercises` CRUD (coach), soft-delete, media upload via Storage (client-compressed, magic-byte validated, forced attachment on download), `movement_pattern`/`load_type`/`equipment`, search + filters in coach dashboard. `code` column present but unused. | 🚀 2026-08-18 built (PR #31), deployed 2026-08-19 tag `0bbe386` (spec `docs/superpowers/specs/2026-08-18-slice-3-exercise-library-design.md`) — migrations `20260818000005_exercises` + `…0006_exercise_media_bucket`, `server/exercise/*` (`validate/create/read/update/media/routes`), `requireBoundObject` G3 middleware, `/coach/exercises` list + editor with image/video `MediaSlot`s (uploads through the Worker: magic bytes, 8/50 MB caps, private bucket, 1 h signed URLs for playback — "forced attachment" is moot because only whitelisted image/video ever gets stored), athletes read the catalog. Not built: restore-from-trash, global library (Phase 2) |
| 3b | **Cover images** (workouts + programs; added 2026-08-20) | `cover` jsonb on `workouts`/`programs` + private bucket `covers`; `server/media/engine.ts` (THE G8 engine, extracted from exercise media) + `server/media/cover.ts`; `PUT/DELETE /api/{workouts,programs}/:orgId/:id/cover`; 1 h signed `cover_url` embedded in every read DTO (lists, detail, program-day embeds, assignment program summary, session detail); duplicate copies the cover; `/api/v1` additive; app: generic `MediaSlot`, `CoverImage` (thumb/hero), slot in both editors, thumbs on coach lists + `/train/programs` + `/train/favorites` + Idag, heroes on `/train/session/:id` + `/train/program/:id`. | 🚀 2026-08-20 built (PR #48; spec `docs/superpowers/specs/2026-08-20-slice-3b-cover-images-design.md`, 9 decisions) and deployed the same day, tag `b14fe7b` (migration `20260820000013_covers` on staging branch + prod, prod round-trip green) |
| 4 | **Workouts (pass)** | `workouts` + ordered `workout_exercises`, typed `prescription` JSONB validated in `server/workout/prescription.ts`, supersets, duplicate workout. Coach builder UI (drag order, per-row prescription editor). | 🚀 2026-08-19 built (PR #32) and deployed the same day, tag `0bbe386` (spec `docs/superpowers/specs/2026-08-18-slice-4-workouts-design.md`) — migration `20260818000007_workouts` (two tables, RPC `workout_replace_rows` = atomic whole-list upsert with stable row ids, `progression` column present/unused), `server/workout/*` (`prescription/validate/shared/create/read/update/rows/duplicate/routes`), `requireBoundObject('workout')`, `/coach/workouts` list + `/coach/workouts/:id` builder (meta + drag/↑↓ rows, inline `PrescriptionEditor`: one target kind + one load kind per row, uniform or per-set values, superset letters → A1/A2, ONE Spara for meta + rows, Duplicera, soft delete), athletes read. Eight load kinds (`kg`, `percent_rm`+`rm_reps`, `percent_top_set`, `rpe`, `rir`, `bodyweight`, `percent_max_hr`, `free`), rep ranges, time/distance sets, RPE/RIR per set. Not built: blocks, session-indexed progression UI, mixed load *kinds* per set in the UI (schema allows it) |
| 5 | **Programs + scheduling** | `programs` with `schedule_mode` (`sequence` \| `weekly`), `program_days`, mode CHECK + server validation, duplicate program, `is_template`. Coach UI: sequence list editor OR week×weekday grid editor depending on mode. | 🚀 2026-08-19 built (PR #35) and deployed the same day, tag `4daae0f` (built autonomously; spec `docs/superpowers/specs/2026-08-19-slice-5-programs-design.md`) — migration `20260818000008_programs` (two tables; the mode invariant in three layers: one-shape CHECK + protection triggers `program_days_mode_guard` / `programs_mode_lock` + server 400/409; both day UNIQUEs DEFERRABLE; RPC `program_replace_days` = atomic whole-list upsert with stable day ids), `server/program/*` (`validate/shared/create/read/update/days/duplicate/routes`), `requireBoundObject('program')`, `/coach/programs` list + `/coach/programs/:id` editor (`ProgramMetaFields` with mode locked once days exist; `SequenceDaysBuilder` "Dag N" rows with drag/↑↓, `WorkoutPicker` + rest markers, label/notes/valfritt; `WeeklyGridEditor` week × ISO-weekday grid with per-cell "+", inline day editor, add/remove week; ONE Spara = PATCH meta then PUT days; Duplicera; soft delete), athletes read. Not built: `program_phases` / per-week parameter tables, `placement_hint`, athlete-side rendering (slice 6/7) |
| 6 | **Assignments + "next workout" engine** | `program_assignments`, one-active invariant, `server/program-schedule/next.ts` (today/next for sequence + weekly), pause/resume/complete, coach "athletes" page with per-athlete status. **Self-assign** (2026-08-18): an athlete may create an assignment for THEMSELVES on any program in an org they are a member of (`assigned_by = self`, `POST /api/assignments/self`) — same engine, same one-active invariant; `/train/programs` lists the org's programs with "Följ program". Coach assignment stays. | 🚀 2026-08-19 built (PR #36) and deployed the same day, tag `4daae0f` (built autonomously; spec `docs/superpowers/specs/2026-08-19-slice-6-assignments-design.md`, 20 decisions) — migration `20260819000009_program_assignments` (one OPEN assignment per athlete/program = partial UNIQUE over active+paused; status/`ended_at` CHECK; cross-org guard trigger; `programs_mode_lock` extended to assignments; `is_org_coach()` + own-row/coach RLS), `server/program-schedule/next.ts` (pure `computeSchedule` — sequence cursor / weekly anchored on the Monday of the start week, 18 unit cases), `server/assignment/*` (`validate/shared/read/create/status/advance/update/routes` → `/api/assignments`: coach assign + `/self` through ONE engine, `mine`, status machine, THE cursor engine `advance` with auto-complete — slice 7's session-complete calls it), `requireBoundOwnedObject` (G3+G6 primitive, registry `ownerColumn`), program mode lock "or has assignments" + soft delete 409 `program_in_use` while open; coach `/coach/athletes` + `/coach/athletes/:userId` (assignment rows + inline `AssignForm`/`ProgramPicker`, Pausa/Återuppta/Avsluta/Avbryt), athlete `/train` Today (next-day card, primary "Markera som klar"), `/train/programs` (Följ program), `/train/program/:id` (plan with ✓ Klar / Idag). Not built: sessions/"Starta passet" (slice 7), `assignment_overrides`, calendar view |
| 7 | **Athlete surface + logging** | `/o/:orgId/train/*` mobile-first: Today → workout → set-by-set logging (big tap targets, prefilled from prescription, rest timer), `workout_sessions` snapshot at start, `set_logs`, complete session, history list. Immutability trigger + correction flow. Athlete-self-scope tests. | 🚀 2026-08-19 built (PR #37) and deployed the same day, tag `4daae0f` (built autonomously; spec `docs/superpowers/specs/2026-08-19-slice-7-sessions-design.md`, 20 decisions) — migration `20260819000010_workout_sessions` (two tables; ONE session in progress per athlete/org = partial UNIQUE; `completed_at` ⇔ completed; protection triggers: completed sessions + their logs immutable, direct hard DELETE refused via `pg_trigger_depth()` while cascades pass; RPCs `session_replace_row_logs` + `session_complete` = atomic orchestration; own-row/coach RLS; `active_sessions`), `server/session/*` (`validate/snapshot/derive/shared/read/start/log/complete/status/correct/routes` → `/api/sessions`: start from a program day of the caller's own active assignment OR ad hoc (7b's path) with the prescription snapshot built from the SAME `readWorkout()`; the MVP per-exercise verdict **done / adjusted / skipped** written as one `set_log` per prescribed/performed set (D6 copy rules); complete = ONE transaction that also moves the assignment cursor when the day is the current next (decided by `planCursorAdvance`, the slice 6 engine split into plan + apply); abandon; correction = new session with copied logs, completing it soft-deletes the source), registry `session` (G3+G6 via `requireBoundOwnedObject`; writes self-only → coach 403), Idag "Starta passet" + resume card, `/train/session/:id` (rows → detail (live description/media) → Klar / Justera (per-set inputs prefilled) / Hoppade över → "Slutför passet" with RPE + note), `/train/history` + `/train/history/:id` (record + Rätta), bottom tab Historik, coach "Senaste pass" + `/coach/athletes/:userId/sessions/:id` (shared `SessionRecord`). Not built: set-by-set logging with rest timer (same table, later), `is_pr`, reference values |
| 7b | **Favourite workouts** (added 2026-08-17) | `workout_favorites`, ★ toggle on a workout, `/train/favorites` page listing them, start any as an ad hoc session (no assignment). Athlete-self-scope tests. | 🚀 2026-08-19 built (PR #38) and deployed the same day, tag `4daae0f` (built autonomously; spec `docs/superpowers/specs/2026-08-19-slice-7b-favorites-design.md`, 11 decisions) — migration `20260819000011_workout_favorites` (UNIQUE per member/workout, org-guard trigger, own-or-coach RLS, hard delete), `server/favorites/*` → `/api/favorites` (`GET /:orgId/mine`, idempotent `PUT`/`DELETE /:orgId/:workoutId` bound with `requireBoundObject('workout')`, self-only by construction), `/train/favorites` (favourites + "Alla pass" with ★ and ghost "Starta passet" through the slice 7 ad hoc start), `FavoriteStar` in the active session header + the athlete's record page, bottom bar tab Favoriter. Not built: coach view of favourites, search on "Alla pass", GDPR export of favourites (JT-F007 covers the whole export gap) |
| 8 | **External API for the coach** | `api_keys` (`fs_live_`, per-org-per-person, scoped `read`/`write` + granular `exercises:*`, `workouts:*`, `programs:*`, `assignments:*`, `sessions:*`, `members:*`), `/api/v1` facade over the SAME engines, OpenAPI 3.1 doc, `V1_ROUTES` inventory + lifecycle, the "one key + one prompt" page. See `docs/EXTERNAL-API.md`. | ✅ 2026-08-19 built + **live in prod 2026-08-19 (tag `4a074a4`, migration `20260819000012_api_keys` applied to staging branch then prod, staging end-to-end key round-trip green)** (built autonomously; spec `docs/superpowers/specs/2026-08-19-slice-8-external-api-design.md`, 22 decisions) — migration `20260819000012_api_keys` (`api_keys` hash-only + scopes CHECK, `api_idempotency_keys` UNIQUE per org, `api_key_audit`, membership auto-revoke trigger, `user_events` `api_key_created/revoked`), `server/api-keys/*` (`fs_live_` generate/hash via Web Crypto, THE mint/list/revoke engine with the role-vs-scope gate, `/api/api-keys`), the key branch in `middleware/auth.ts` (ONE uniform 401, `/api/v1` confinement, per-request membership re-check, central `checkV1Scope`), `server/api-v1/*` (32-route facade over the same engines with the same G3/G4/G6 primitives, `{data}`/`{data, pagination}` envelopes, `Idempotency-Key`, audit per key write, OpenAPI 3.1 + prompt generated from the engines' constants, RFC 9745/8594/5829 lifecycle on `V1_ROUTES`, `VERSION-LIFECYCLE.md`), `/coach/api` (mint → shown-once key → list/revoke → prompt), GDPR export lists keys. Prefix decision D1: `fs_live_` (product-named, like keyholder's `kh_live_`) — **confirmed by Erik 2026-08-19, final**; the constant never changes once a production key exists. Not built: athlete key UI, rotation, rate limiting (PENDING-SECURITY-REVIEW), MCP, `reports:*` (Phase 2) |
| 9 | **First production deploy** | Supabase prod project + a staging preview branch, ONE Cloudflare Worker (`finsksisu-app`, API + SPA) with `[env.staging]` on `workers.dev`, custom domains `finsksisu.app` + `www`, `wrangler secret put` (prod + staging), `deploy-to-production` skill written (same commit: build+deploy staging → smoke → build+deploy prod), smoke tests, `PENDING-SECURITY-REVIEW.md` reconciled, security loop over slices 1–8. | ✅ 2026-08-17 — first deploy done (commit `e9958f0`, start page + `/api/health`): staging branch `staging` + `finsksisu-app-staging` on workers.dev, prod on `finsksisu.app` + `www` (custom domains created by the deploy), Step 3 auth checks all OK, Step 4 smoke green from the Cloudflare edge. The security loop over slices 1–8 stays open and runs per slice. |

Slice order is a recommendation; 1 → 2 and 3 → 4 → 5 → 6 → 7 are hard dependencies. Slice 8 can
start after 5. Slice 2b (invitations) is not on the critical path for anything.

Explicitly **out of Phase 1**: reports/analytics pages, AI features, billing, body-metrics
tracking beyond a notes field, chat/messaging, native apps (the athlete surface is a mobile-first
web app; PWA install prompt is fine).

---

## Personal space + public programs (2026-08-28 pivot)

Decided by Erik 2026-08-28 (spec
`docs/superpowers/specs/2026-08-28-personal-space-public-programs-design.md`; supersedes the
2026-08-17 "internal tool" framing — see `docs/DOMAIN-MODEL.md` §2): the app becomes a platform
where every user creates and publishes programs. Three stacked PRs, each shippable:

| # | Slice | What "done" means | Status |
|---|---|---|---|
| P1 | **Personal space + new onboarding** | `organizations.is_personal` (migration `20260828000017`: one-per-user partial UNIQUE, never-open CHECK, immutability + membership-lock triggers, RPC `p_is_personal`, backfill), `ensurePersonalOrg()` + `POST /api/user/personal-org`, signup/login lands directly in the personal space (org picker "Kom igång" first-run mode removed, auto-forward for single-org users, explicit picker via the menu), welcome card on the personal coach Hem, "Mitt utrymme" chrome (switcher label + ordering, menu minus Atleter/Medlemmar, join-mode toggle hidden) | 🟨 built (PR open, awaiting Erik's visual review) |
| P2 | **Publish + explore** | `programs.visibility` + `source_*_id` provenance columns (migration `20260828000018`), publish/unpublish through the program PATCH engine (owner/coach, ≥ 1 day), the ONE fail-closed public-read engine `server/explore/` (`GET /api/explore/programs[/:id]`), `/utforska` list (search + category/creator chips) + detail, nav entries in both groups, "Mina program \| Utforska" pair, "Dela offentligt" editor section; moderation gap recorded as JT-F011 | 🟨 built (PR open, awaiting Erik's visual review) |
| P3 | **Follow = deep copy + self-assign** | RPC `program_deep_copy` (migration `20260828000019`: atomic closure copy with provenance + dedupe + self-assign via `assignment_create_with_plan`), `POST /api/explore/programs/:id/follow`, best-effort media copy into the personal org's paths, Follow button → the personal Idag, welcome-card Utforska path | 🟨 built (PR open, awaiting Erik's visual review) |

**Verified 2026-08-28, nothing to build:** following multiple programs already works — the
one-open-assignment invariant is per `(athlete, program)` and Idag renders one card per open
assignment.

---

## One account, one space, open API (2026-11-22 pivot)

Decided by Erik 2026-11-22 (spec `docs/superpowers/specs/2026-11-22-one-space-open-api-design.md`;
supersedes the coach-and-athlete framing everywhere above): a hobby project where anybody builds,
shares and follows programs, an external AI can do all of it through the API, and no security
work is done.

| # | Slice | What "done" means | Status |
|---|---|---|---|
| S1 | **One space + one navigation** | No organizations in the app or the API; `/` lands on Idag; Träna + Bygg navigation, Bygg desktop-only; the Program page holds mine + find; persistent shell | 🚀 2026-11-22 (PR #75) |
| S2 | **Open API 1.2.0** | `/api/v1` covers explore, follow, the plan queue, favourites, duplicate; one full-access key; prompt rewritten; the API page copies prompt + key | 🚀 2026-11-22 (PR #76) |
| S3 | **Shared exercise list** | Migration `20261122000020` merges duplicates and makes exercises global; get-or-create by name; only the author changes an exercise; follow stops copying exercises | 🚀 2026-11-22 (PR #77) |
| S4 | **Install as an app** | Manifest + icons + iOS meta, no service worker; how-to on `/konto` | 🚀 2026-11-22 (PR #78) |
| S5 | **Fold the old team organization** | Production "Finsksisu" had one member (its owner): its 25 workouts, 2 programs, 3 assignments, 5 sessions and 1 API key moved into the owner's space with `supabase/one-off/20261122_fold_team_orgs.sql` (refuses any other shape; rehearsed locally and on staging), the membership removed, the organization soft-deleted | 🚀 2026-11-22 |
| S6 | **Deploy S1–S4 + the phone redesign** (PRs #75–#81) | Staging first (migration, Worker, authenticated end-to-end smoke), then production from the same commit; in production the exercise migration merged nothing (39 exercises, no duplicate names) and made them shared | 🚀 2026-11-22, tag `3f190ba` |
| S7 | **Phone redesign** | Erik 2026-11-22: easier to tap, a feed for programs, bottom-bar icons that look like training. Five-tab bottom bar (training icons + labels), Program page as a feed (circles + posts), 48px secondary actions, Konto as a profile, the favourite star. Rules: `app/DESIGN_SYSTEM.md` "The phone" | 🚀 2026-11-22 (PRs #80, #81) |
| S8 | **Social feed** (spec `docs/superpowers/specs/2026-11-26-social-feed-design.md`) | The post (description) and images/videos beside a completed session; one-way follow requests (only an accepted follower sees your training — `server/social/visibility.ts`); notifications; profile with bio + picture; Flöde (feed of the people who accepted you + your own) with likes and comments; Förmåga read-only on the phone; migrations `20261126500001`–`0004`; open API 1.7.0 + MCP tools | ✅ 2026-11-26 (`work/social`, not deployed) |
| S9 | **Supersets, start over, one program at a time** (spec `docs/superpowers/specs/2026-12-23-supersets-one-program-design.md`) | A superset is one card with any rests; "Starta om passet"; following a program pauses the active one; favourite programs; the bug hunt's list; migrations `20261224000001`–`0004`; open API 1.17.0 + MCP tools | 🟨 2026-12-23 (`work/superset`) |

**Open questions for Erik:** what the cut-off "Then this, important" in his first message was;
whether his programs and history look right after logging in on the production site.

Not started, in rough order of value: statistics on the shared exercises (the reason for S3).
(Done since: the MCP endpoint and logging set by set through the API — 1.4.0, 2026-11-23;
image/video upload through the API — 1.7.0 with S8.)

---

## Phase 2 — the chart of exercises → report pages

Goal: exercises become a coded, hierarchical taxonomy (`docs/DOMAIN-MODEL.md` §5) so every
`set_log` rolls up like a `voucher_row` rolls into balans/resultat, and Jimmy + athletes get
progress pages computed in `server/reports/`.

| # | Slice | Status |
|---|---|---|
| 10 | Author the chart with Jimmy (`exercise_chart` reference data, idempotent seed, protection triggers like the sacred konteringsmallar) | ⬜ |
| 11 | Backfill `exercises.code` from `movement_pattern`, NOT NULL, coach UI to map custom exercises onto the chart | ⬜ |
| 12 | Report engine v1: volume per pattern/week, e1RM trend per exercise, PR log, adherence — read-only, computed | ⬜ |
| 13 | Report pages (coach per athlete, athlete self) — same "no explanatory text" design bar | ⬜ |
| 14 | `/api/v1/reports/*` read surface with its own scope | ⬜ |

Later / unscheduled ideas (record here, don't build): program import/export file format,
athlete body metrics, coach↔athlete notes/comms hub (keyholder's dashboard comms hub pattern),
AI program suggestions under keyholder's agent rules, marketplace of coaches (keyholder's byrå
directory pattern), a merged cross-org "all my training" view (explicitly out of scope
2026-08-28), update tracking on followed copies (enabled later by `source_program_id`),
logged-out/public explore + share links, follower lists/counters, platform moderation UI
(JT-F011's recorded follow-up).
