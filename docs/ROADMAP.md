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
| 4 | **Workouts (pass)** | `workouts` + ordered `workout_exercises`, typed `prescription` JSONB validated in `server/workout/prescription.ts`, supersets, duplicate workout. Coach builder UI (drag order, per-row prescription editor). | 🚀 2026-08-19 built (PR #32) and deployed the same day, tag `0bbe386` (spec `docs/superpowers/specs/2026-08-18-slice-4-workouts-design.md`) — migration `20260818000007_workouts` (two tables, RPC `workout_replace_rows` = atomic whole-list upsert with stable row ids, `progression` column present/unused), `server/workout/*` (`prescription/validate/shared/create/read/update/rows/duplicate/routes`), `requireBoundObject('workout')`, `/coach/workouts` list + `/coach/workouts/:id` builder (meta + drag/↑↓ rows, inline `PrescriptionEditor`: one target kind + one load kind per row, uniform or per-set values, superset letters → A1/A2, ONE Spara for meta + rows, Duplicera, soft delete), athletes read. Eight load kinds (`kg`, `percent_rm`+`rm_reps`, `percent_top_set`, `rpe`, `rir`, `bodyweight`, `percent_max_hr`, `free`), rep ranges, time/distance sets, RPE/RIR per set. Not built: blocks, session-indexed progression UI, mixed load *kinds* per set in the UI (schema allows it) |
| 5 | **Programs + scheduling** | `programs` with `schedule_mode` (`sequence` \| `weekly`), `program_days`, mode CHECK + server validation, duplicate program, `is_template`. Coach UI: sequence list editor OR week×weekday grid editor depending on mode. | ✅ 2026-08-19 (built autonomously; spec `docs/superpowers/specs/2026-08-19-slice-5-programs-design.md`) — migration `20260818000008_programs` (two tables; the mode invariant in three layers: one-shape CHECK + protection triggers `program_days_mode_guard` / `programs_mode_lock` + server 400/409; both day UNIQUEs DEFERRABLE; RPC `program_replace_days` = atomic whole-list upsert with stable day ids), `server/program/*` (`validate/shared/create/read/update/days/duplicate/routes`), `requireBoundObject('program')`, `/coach/programs` list + `/coach/programs/:id` editor (`ProgramMetaFields` with mode locked once days exist; `SequenceDaysBuilder` "Dag N" rows with drag/↑↓, `WorkoutPicker` + rest markers, label/notes/valfritt; `WeeklyGridEditor` week × ISO-weekday grid with per-cell "+", inline day editor, add/remove week; ONE Spara = PATCH meta then PUT days; Duplicera; soft delete), athletes read. Not built: `program_phases` / per-week parameter tables, `placement_hint`, athlete-side rendering (slice 6/7) |
| 6 | **Assignments + "next workout" engine** | `program_assignments`, one-active invariant, `server/program-schedule/next.ts` (today/next for sequence + weekly), pause/resume/complete, coach "athletes" page with per-athlete status. **Self-assign** (2026-08-18): an athlete may create an assignment for THEMSELVES on any program in an org they are a member of (`assigned_by = self`, `POST /api/assignments/self`) — same engine, same one-active invariant; `/train/programs` lists the org's programs with "Följ program". Coach assignment stays. | ✅ 2026-08-19 (built autonomously; spec `docs/superpowers/specs/2026-08-19-slice-6-assignments-design.md`, 20 decisions) — migration `20260819000009_program_assignments` (one OPEN assignment per athlete/program = partial UNIQUE over active+paused; status/`ended_at` CHECK; cross-org guard trigger; `programs_mode_lock` extended to assignments; `is_org_coach()` + own-row/coach RLS), `server/program-schedule/next.ts` (pure `computeSchedule` — sequence cursor / weekly anchored on the Monday of the start week, 18 unit cases), `server/assignment/*` (`validate/shared/read/create/status/advance/update/routes` → `/api/assignments`: coach assign + `/self` through ONE engine, `mine`, status machine, THE cursor engine `advance` with auto-complete — slice 7's session-complete calls it), `requireBoundOwnedObject` (G3+G6 primitive, registry `ownerColumn`), program mode lock "or has assignments" + soft delete 409 `program_in_use` while open; coach `/coach/athletes` + `/coach/athletes/:userId` (assignment rows + inline `AssignForm`/`ProgramPicker`, Pausa/Återuppta/Avsluta/Avbryt), athlete `/train` Today (next-day card, primary "Markera som klar"), `/train/programs` (Följ program), `/train/program/:id` (plan with ✓ Klar / Idag). Not built: sessions/"Starta passet" (slice 7), `assignment_overrides`, calendar view |
| 7 | **Athlete surface + logging** | `/o/:orgId/train/*` mobile-first: Today → workout → set-by-set logging (big tap targets, prefilled from prescription, rest timer), `workout_sessions` snapshot at start, `set_logs`, complete session, history list. Immutability trigger + correction flow. Athlete-self-scope tests. | ⬜ |
| 7b | **Favourite workouts** (added 2026-08-17) | `workout_favorites`, ★ toggle on a workout, `/train/favorites` page listing them, start any as an ad hoc session (no assignment). Athlete-self-scope tests. | ⬜ |
| 8 | **External API for the coach** | `api_keys` (`tr_live_`, per-org-per-person, scoped `read`/`write` + granular `exercises:*`, `workouts:*`, `programs:*`, `assignments:*`, `sessions:*`), `/api/v1` facade over the SAME engines, OpenAPI 3.1 doc, `V1_ROUTES` inventory + lifecycle, the "one key + one prompt" page. See `docs/EXTERNAL-API.md`. | ⬜ |
| 9 | **First production deploy** | Supabase prod project + a staging preview branch, ONE Cloudflare Worker (`finsksisu-app`, API + SPA) with `[env.staging]` on `workers.dev`, custom domains `finsksisu.app` + `www`, `wrangler secret put` (prod + staging), `deploy-to-production` skill written (same commit: build+deploy staging → smoke → build+deploy prod), smoke tests, `PENDING-SECURITY-REVIEW.md` reconciled, security loop over slices 1–8. | ✅ 2026-08-17 — first deploy done (commit `e9958f0`, start page + `/api/health`): staging branch `staging` + `finsksisu-app-staging` on workers.dev, prod on `finsksisu.app` + `www` (custom domains created by the deploy), Step 3 auth checks all OK, Step 4 smoke green from the Cloudflare edge. The security loop over slices 1–8 stays open and runs per slice. |

Slice order is a recommendation; 1 → 2 and 3 → 4 → 5 → 6 → 7 are hard dependencies. Slice 8 can
start after 5. Slice 2b (invitations) is not on the critical path for anything.

Explicitly **out of Phase 1**: reports/analytics pages, AI features, billing, body-metrics
tracking beyond a notes field, chat/messaging, native apps (the athlete surface is a mobile-first
web app; PWA install prompt is fine).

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
directory pattern).
