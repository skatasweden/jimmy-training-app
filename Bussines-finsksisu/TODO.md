# Finsk Sisu Business — TODO

> **Daily working list for Erik (business side of the training app). AI keeps it current.**
> Same rules as keyholder's `Keyholder-Bussines/TODO.md`: update, don't rewrite; every item is
> dated `(added YYYY-MM-DD)` / `(done YYYY-MM-DD)`; done items move to the Klart-logg (newest
> first), never deleted; `- [ ]` open · `- [x]` done · `**BLOCKED:**` with what it waits on;
> 🚨 urgent · 🟡 important soon · no emoji = backlog; one line per item, details in linked docs;
> two blank lines around every `---` divider.
>
> **"Pågående just nu" is Erik's scratchpad, not a task list** — never delete or rewrite his lines.

## Pågående just nu

_(empty)_


---


## 0. Context to collect

- [ ] 🟡 Confirm with Jimmy what one prescription contains (sets×reps, %RM, RPE/RIR, tempo, rest, supersets — Erik: "vet inte") → `docs/DOMAIN-MODEL.md` §3.2 (added 2026-08-17)
- [ ] 🟡 Verify Erik's interview answers with Jimmy himself (`team/jimmy.md` "Confirmed" section) at the first real interview (added 2026-08-17)
- [ ] Answer the program questions in `referens/skidprogram/README.md` §6 with Jimmy (Pass-n progression general? 3RM source? Uppvärmning C, Disco Core) — deferred by Erik (added 2026-08-17)
- [ ] Get 1–2 of Jimmy's programs for OTHER athletes/sports into `referens/` to confirm the ski-program grammar is his general style (added 2026-08-17)
- [ ] Company facts + Erik↔Jimmy arrangement into `README.md` §1 and `team/` — deferred by Erik ("skippa nu") (added 2026-08-17)
- [ ] Instagram questions (`marknadsforing/README.md`): who posts, sells via DM?, is finsksisu.se a website?, other channels? — deferred (added 2026-08-17)
- [ ] Linus as security owner? Erik: maybe, in a few weeks — ask again ~2026-09-01 (added 2026-08-17)


---


## 1. Systemet — the app

- [ ] 🟡 **Jimmy onboarding — get him into the app:** create his account + coach role in the prod org
      "Finsksisu" (or have him sign up and promote him), send link + a 3-line "gör så här", and watch him build
      one program and run it as an athlete — everything since 2026-08-17 is hypothesis until he has clicked
      through; his first 20 minutes decide Phase 2 and the "after day 2" list (added 2026-08-19)
- [ ] 🟡 **OpenDNS flag follow-up (~2026-08-20):** verify the malware flag is gone from home Wi-Fi
      (`dig +short @192.168.1.1 finsksisu.app` → `188.114.x.x`, not `146.112.x.x`); Content Category
      ticket #11474311 RESOLVED/FIXED 2026-08-17 16:00 UTC, Web Reputation ticket ("Questionable" →
      Not Malicious) submitted 2026-08-17 16:39 UTC — check it at https://talosintelligence.com/tickets;
      Umbrella DNS still returned the block IP at 16:45 UTC
      — status 2026-08-19 12:10: `dig +short finsksisu.app` from Erik's Mac (system resolver) now answers
      `188.114.96.1 / 188.114.97.1` — the flag looks cleared; Erik confirms with the `@192.168.1.1` probe on
      the home Wi-Fi and ticks this row (added 2026-08-17)
- [ ] 🟡 **Fix JT-F010 — a user with a membership cannot be deleted in prod:** the membership-revoke
      trigger for API keys runs SECURITY INVOKER under `supabase_auth_admin` (no rights on `api_keys`), so
      GoTrue's delete-user fails with "Database error deleting user" (seen on the 2026-08-20 deploy smoke).
      Forward migration: make `api_keys_membership_revoke()` SECURITY DEFINER + pinned search_path, add an
      integration test that deletes a user WITH a live membership — needed before any delete-account /
      GDPR-erase work; details in `PENDING-SECURITY-REVIEW.md` JT-F010 (added 2026-08-20)
- [ ] 🟡 **Revisit the BIC-off rule on `/api/*` (Erik: suboptimal fix):** the 2026-08-19 Configuration
      Rule turns OFF Cloudflare Browser Integrity Check for every `/api/` path to unblock Python
      clients — a security feature disabled rather than tuned. Evaluate better options (scope to
      `/api/v1/*` only, WAF rate rule as compensating control, or keep BIC and document a
      `User-Agent` requirement in the API prompt + app `docs/EXTERNAL-API.md`) and test the external
      API end-to-end from a real Python client with an `fs_live_` key → finding JT-F009 in
      `PENDING-SECURITY-REVIEW.md` (added 2026-08-19)
- [ ] **"Friåkaren som vill vara mer freestyle" created in prod via API key (2026-08-19):** 24 exercises,
      18 workouts, 8-week weekly program (id `aaa98e4d`) built from the sheet in `Finsksisu x SkataSweden/`;
      the session-indexed "Pass 1–8" progression had to be approximated as weekly A/B workout variants +
      8 per-week knäböj workouts — real-world confirmation of the per-session progression gap (app
      `docs/DOMAIN-MODEL.md` §6); review the imported program with Jimmy (added 2026-08-19)
- [ ] **Transient "Något gick fel" on the first "Skapa pass" click in prod (2026-08-19 ~10:26 UTC):** the
      POST never reached Cloudflare (Workers analytics: 0 requests that minute, no Supabase row) — the
      second click gave 201. Likely a browser-side fetch failure (stale HTTP/2 connection or
      `supabase.auth.getSession()` refresh hiccup). To do in the app: (a) make `apiJson` in
      `app/src/lib/api-client.ts` retry ONCE on a network `TypeError` for idempotent GETs and surface a
      distinct "Ingen anslutning — försök igen" message (new `common.error.network` key, sv+en) instead of
      the generic sentence for POSTs; (b) confirm no Worker 5xx via the Cloudflare GraphQL
      `workersInvocationsAdaptive` query used 2026-08-19 (see session notes in
      `PENDING-SECURITY-REVIEW.md` deploy-log row `4daae0f`). Not reproduced in the other 50 calls (added 2026-08-19)
- [ ] **Test data left in the prod org "Finsksisu" by the 2026-08-19 live check** (org
      `e5cec273-940d-4782-b6bf-ae0f7c6bc1c6`): exercise "Test — Knäböj", workout "Test — Benpass", program
      "Test — Grundprogram", 1 completed assignment, 2 sessions (1 completed RPE 8, 1 abandoned), 1 favourite
      — all owned by Erik's user. Erik decides: keep as Jimmy's reference, or clean. Cleaning recipe (service
      role via Supabase MCP `execute_sql` on project `vttihgjpwlotrjwrxrfo`): `UPDATE workout_sessions SET
      deleted_at = now() WHERE org_id = … AND workout_id = <Test — Benpass id>` (completed rows allow only
      `deleted_at` — by design), `DELETE FROM workout_favorites WHERE org_id = …`, then soft-delete program →
      workout → exercise through the coach UI ("Ta bort") or `DELETE /api/...` — never hard-delete sessions
      (trigger) and never `db reset` (added 2026-08-19)
- [ ] **Verify the GDPR export in prod as a real user (JT-F007 closure):** log in on finsksisu.app → `/konto`
      → "Ladda ner mina data" → the JSON must contain non-empty `assignments`, `sessions` (2), `set_logs`,
      `favorites` (1) for Erik after the live check; then set JT-F007 in `PENDING-SECURITY-REVIEW.md` to
      "verified in prod <date>". Code is live (tag `4daae0f`); the same artifact passed on staging (added 2026-08-19)
- [ ] **vitest `hookTimeout` raised to 30 s (PR #39)** because `beforeAll` fixtures (GoTrue sign-ins + API
      seeding in `tests/integration/sessions.test.ts`, `gdpr-export.test.ts`, `tests/security/cross-org.test.ts`)
      crossed the 10 s default under full-suite load on a laptop. If `vitest (server)` in CI creeps past ~4 min,
      split the heaviest fixtures (one describe per scenario, fewer users per file) or cache the seeded org
      per file — do NOT lower the timeout back (added 2026-08-19)
- [ ] Fill remaining TBDs in `team/jimmy.md` after the interview (added 2026-08-17)
- [ ] Fold `referens/skidprogram/README.md` §5 requirements into app `docs/DOMAIN-MODEL.md` (blocks, session-indexed progression, load kinds, per-athlete override) — done for the summary; schema details when slice 3–5 start (added 2026-08-17)
- [ ] **Slice 4 decisions worth knowing** (PR #32, all motivated in app `docs/superpowers/specs/2026-08-18-slice-4-workouts-design.md`):
      (1) FK `workout_exercises.exercise_id → exercises` is DEFERRABLE INITIALLY DEFERRED — otherwise the org
      cascade failed in tests (the exercises cascade ran before workouts); the guard against hard-deleting a
      referenced exercise stays. (2) Duplicate copies only rows whose exercise is still active; a retired
      exercise inside an existing workout stays but is flagged. (3) The builder edits one target kind + one
      load kind per row (per-set values may vary); mixed kinds per set are supported by schema/API but not
      by the UI yet (top set/back-off is "efter dag 2") (added 2026-08-19)
- [ ] **Slice 5 decisions worth knowing** (PR #35, all motivated in app `docs/superpowers/specs/2026-08-19-slice-5-programs-design.md`):
      (1) A program is `sequence` OR `weekly` and the mode is locked once it has days — enforced by a DB CHECK,
      two protection triggers AND the server (409 `mode_locked`); to change it, empty the program or create a new
      one. (2) Weekly = week × ISO weekday (Mon = 1) with several "slots" per day; positions/slots are derived
      from the coach's list order, never sent by the client. (3) A day is a workout OR a rest marker with a
      label; label/notes/"valfritt" exist per day from day one; `program_phases`/wave tables are still ahead.
      (4) Duplicate skips a day whose workout was retired; a retired workout already planned stays, flagged
      (added 2026-08-19)
- [ ] **Slice 6 decisions worth knowing** (merged PR #36, all motivated in app `docs/superpowers/specs/2026-08-19-slice-6-assignments-design.md`):
      (1) One OPEN assignment (active or paused) per athlete and program; a finished/cancelled one never
      blocks a new one — assignments are never deleted, the status IS the history. (2) Weekly programs count
      week 1 from the Monday of the week the start date falls in, so "Måndag: ben" means real Mondays; a
      Wednesday start leaves Mon/Tue of week 1 in the past. (3) The athlete's "Markera som klar" / rest-day
      "Klar" advances the sequence cursor today; slice 7's session-complete will call the same engine ("Starta
      passet" is not built yet). (4) Coaches can follow programs too and show up on the Atleter page. (5) A
      program that someone follows cannot change layout or be deleted (finish/cancel the assignments first)
      (added 2026-08-19)
- [ ] **Slice 7 decisions worth knowing** (merged PR #37, all motivated in app `docs/superpowers/specs/2026-08-19-slice-7-sessions-design.md`):
      (1) An athlete is in ONE pass at a time — "Starta passet" while another is open takes you to the open
      one; Idag shows a "Pågående pass" card with Fortsätt / Avbryt. (2) The MVP verdict is per exercise:
      Klar copies the plan into the log (a rep range logs the lower bound), Justera lets the athlete edit
      every set (prefilled from the plan), Hoppade över logs nothing but the reason. (3) Slutför passet is
      ONE transaction: the pass is locked forever AND, if it was the current next day of a sequence program,
      the cursor moves — redoing an old pass never moves it. (4) A finished pass can never be edited, only
      "Rättat" (a copy you fix; finishing the copy replaces the original). (5) Jimmy sees every pass on the
      athlete page ("Senaste pass") but can never log/finish one for an athlete. (6) Set-by-set logging with
      rest timer, % → kg and PR flags are still ahead — same tables. (added 2026-08-19)
- [ ] **Slice 7b decisions worth knowing** (merged PR #38, all motivated in app `docs/superpowers/specs/2026-08-19-slice-7b-favorites-design.md`):
      (1) The ★ toggle is idempotent PUT/DELETE on the workout id (never a favourite id) — a double tap
      can never error. (2) Every member may favourite (coaches train too); the list is always the caller's
      own. (3) `/train/favorites` shows favourites first, then "Alla pass" — the athlete's catalog and the
      way to discover a pass to star. (4) ★ also sits in the session header and on the record page; a
      favourite starts as an ad hoc pass (no program, no cursor). (5) No coach view of favourites yet.
      (added 2026-08-19)


---


## 2. Affärerna — products, pricing, plan

_Parked 2026-08-17 (Erik): the app is Jimmy's internal tool, no paid services now._

- [ ] Ski program: pricing, packaging (generic vs friåkaren), launch date, who sells to whom — parked, internal for now (added 2026-08-17)
- [ ] Replace the HYPOTHESIS ladder in `README.md` §4.2 with Jimmy's real offer beyond the ski program — parked (added 2026-08-17)
- [ ] `budget/README.md` — first numbers (costs of the stack; any revenue) — parked (added 2026-08-17)


---


## 3. Atleterna — real clients

_(none yet — one folder per client under `kunden/real/`, gitignored)_


---


## Klart-logg

- [x] ✅ **Cover images on workouts + programs (slice 3b):** Jimmy can put one picture on every pass and
      program (Omslag section in both editors); every list shows it as a 3:2 thumbnail (or a quiet initial
      placeholder) and the athlete's session + program pages show it as a hero — Erik 2026-08-20 ("B, kör
      på"). Built the same day on `work/covers`, spec `docs/superpowers/specs/2026-08-20-slice-3b-cover-images-design.md`;
      merged (PR #48) and **live in prod 2026-08-20, tag `b14fe7b`** — Jimmy can upload covers now (done 2026-08-20)
- [x] ✅ **Cloudflare bot protection blocks `/api/v1` clients with generic User-Agents:** fixed via a
      Configuration Rule "API - disable Browser Integrity Check" on the zone finsksisu.app
      (`starts_with(http.request.uri.path, "/api/")` → Browser Integrity Check Off), deployed 2026-08-19
      through Erik's Chrome in the Cloudflare dashboard; verified `Python-urllib` UA now gets 200 on
      `/api/health` and reaches the Worker on `/api/v1/*` (401 from app auth, not the edge). Web pages
      keep BIC on (added 2026-08-19, done 2026-08-19)
- [x] ✅ **2-day MVP, target 2026-08-19 — REACHED 2026-08-19:** Jimmy creates programs, athlete sees + performs +
      logs; the whole Day 1 + Day 2 flow is live on finsksisu.app (prod tags `7b2ddf9` → `0bbe386` → `4daae0f`
      → `c9bd654`), slice 8 external API on top (`4a074a4`); cut in app `docs/ROADMAP.md` "The 2-day MVP cut".
      Jimmy has not logged in yet — see the onboarding item in §1 (added 2026-08-17, done 2026-08-19)
- [x] ✅ Day 1: bootstrap (slice 0) + auth/org/invitations + exercises + workouts + `sequence` programs + assign
      — status 2026-08-18: bootstrap + auth/org/memberships SHIPPED (PR #22, prod tag `7b2ddf9`);
      invitations replaced by open org + "Följ" (decision 2026-08-18, PR #23; invitations → slice 2b);
      status 2026-08-19: exercises (PR #31, prod `0bbe386`), workouts (PR #32, prod `0bbe386`), programs
      (PR #35) and assign (PR #36) ALL MERGED and deployed 2026-08-19 (prod tag `4daae0f`) (added 2026-08-17, done 2026-08-19)
- [x] ✅ Day 2: athlete surface (overview → detail w/ video+text → done/adjusted/skipped → history) + favourite workouts page + first deploy so Jimmy can log in
      — status 2026-08-19: athlete surface + logging + history (slice 7, PR #37) AND favourite
      workouts (slice 7b, PR #38) MERGED and DEPLOYED with slices 5–6 (prod tag `4daae0f`) — the
      whole Day 2 flow is live on finsksisu.app; Jimmy can log in and run it end to end
      (first deploy itself happened 2026-08-17) (added 2026-08-17, done 2026-08-19)
- [x] ✅ **Deploy slice 8 (external API — `fs_live_` keys, `/api/v1`, OpenAPI, prompt, `/coach/api`):** deployed
      2026-08-19 via `deploy-to-production` — migration `20260819000012_api_keys` to the staging branch, staging
      Worker + full throwaway-user key round-trip (mint → `/api/v1/me` → scope/confinement denials → revoke), then
      prod migration + prod Worker from the same HEAD, `Tag: 4a074a4` read back, prod smoke + auth-config all green;
      D1 prefix `fs_live_` confirmed final by Erik (PR #45). Jimmy can now mint a key on `/o/<org>/coach/api` and
      hand key + prompt to any AI/tool. Logged in `PENDING-SECURITY-REVIEW.md` + CLAUDE.md "Deployment"
      (added 2026-08-19, done 2026-08-19)
- [x] ✅ **Deploy PR #41 (live-check polish):** deployed 2026-08-19 via `deploy-to-production` — no migrations,
      staging → smoke (incl. throwaway-user round-trip on favorites/workouts) → prod from the same HEAD, `Tag: c9bd654`
      read back, prod smoke + auth-config all green; logged in `PENDING-SECURITY-REVIEW.md` + CLAUDE.md "Deployment"
      (added 2026-08-19, done 2026-08-19)
- [x] ✅ **JT-F007 — GDPR export is incomplete:** fixed — `server/user/gdpr-export.ts` now exports
      assignments, sessions (incl. soft-deleted), set logs and favourites with names resolved + a coverage
      test against the registry (merged PR #39, live in prod since 2026-08-19, tag `4daae0f`) (added 2026-08-19, done 2026-08-19)
- [x] ✅ **Design Edition 2 live:** the start page is the reference design for the whole app — every
      surface (auth, org picker, coach, athlete, account, e-mails) rebuilt in its world; `DESIGN.md`,
      `app/DESIGN_SYSTEM.md`, `design-library/brandbook.html` Edition 2 (PR #25/#26); deployed to prod
      tag `ae3ef15` incl. the four auth e-mail templates (added 2026-08-18, done 2026-08-18)
- [x] ✅ Brand assets → `app/DESIGN_SYSTEM.md` real tokens — resolved by Design Edition 2: the tokens ARE
      the start page's (paper/ink/one green, Bricolage Grotesque + Inter); IG portrait + `finsksisu.se`
      no longer needed for this (added 2026-08-17, done 2026-08-18)
- [x] ✅ **Slice 1 shipped — auth + organizations + memberships** (PR #22, prod tag `7b2ddf9`, first schema
      deploy: 3 migrations); "invitations" replaced by open org + "Följ" self-join (decision 2026-08-18,
      PR #23, invitations deferred to slice 2b) — see app `docs/ROADMAP.md` (added 2026-08-17, done 2026-08-18)
- [x] ✅ **OpenDNS false positive reported:** root cause = Telenor's Umbrella-based DNS resolving `finsksisu.app`
      to `hit-malware.opendns.com` (prod itself healthy); Cisco Talos Content Category ticket submitted
      2026-08-17 15:59 UTC (Sports and Recreation) → RESOLVED/FIXED 16:00 UTC; Web Reputation ticket submitted
      16:39 UTC (pending) — follow-up item in §1 (added 2026-08-17, done 2026-08-17)
- [x] ✅ Decide "who is the app for" → Jimmy's internal tool, athletes get access, no payments; `README.md` §1 + app `docs/DOMAIN-MODEL.md` §2 + `docs/ROADMAP.md` updated (added 2026-08-17, done 2026-08-17)
- [x] ✅ First interview list §9 q1–4 answered by Erik (q3 unknown → kept structured); recorded in `team/jimmy.md` "Confirmed" (added 2026-08-17, done 2026-08-17)
- [x] ✅ Decide locale priority → fully translatable from day one, Swedish first, fi/en later (added 2026-08-17, done 2026-08-17)
- [x] ✅ New requirements from Erik recorded: athlete favourite workouts (`docs/ROADMAP.md` slice 7b, `workout_favorites`), per-exercise done/adjusted/skipped outcome (`set_logs.outcome`) (added 2026-08-17, done 2026-08-17)
- [x] ✅ Instagram context (`marknadsforing/`) + ski-program working doc transcribed (`referens/skidprogram/`) (added 2026-08-17, done 2026-08-17)
- [x] ✅ Business folder + README skeleton created (added 2026-08-17, done 2026-08-17)
