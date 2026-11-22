# Simplification handoff — mobile, design, program builder, shared exercise library

**Date:** 2026-11-22 · **Status:** HANDOFF, not an approved design · **From:** a chat between Erik
and Claude · **For:** the next AI session that picks this up

> **How to read this.** Erik's statements are marked **ERIK** and are decisions/requirements.
> Everything marked **PROPOSAL** is Claude's suggestion that Erik has NOT confirmed. Everything
> under "Current state" was verified in the code on 2026-11-22. Before building anything, run the
> brainstorming flow with Erik for the workstream you pick (one workstream at a time), write a
> proper design spec in this folder, and get it approved — this file is the input to that, not a
> replacement for it.

---

## 1. Why — Erik's words

Erik, 2026-11-22 (translated from Swedish, original in parentheses):

- "On the mobile version you should only be able to follow programs, unfollow, train. Then on the
  desktop view you have all the other things." (*på mobilen version ska man bara kunna följa
  program, avfölja, träna. sedan på dator vy har man alla andra saker.*)
- "Right now the app is far too complicated for the phone, and also for the web platform."
  (*nu är appen alldeles för komplicerad för telefon samt även för webplattform.*)
- "It is very hard to build programs." (*jätte svårt att bygga program.*)
- "The design is very hard on the phone." (*desingen är jätte svår på telefon.*)
- "A big flaw: the backbone with all the exercises should be the same, so everyone collects
  statistics on the same exercises. Now every account can create new exercises. It should be like
  accounting software — a base chart of accounts that everyone uses; that way you get statistics
  and can compare between accounts." (*ryggraden med alla övningar ska vara samma så alla samlar
  statistik på samma övningar … som redovisningsprogram att det är en baskontoplan som alla
  använder …*)
- Earlier in the same chat: the pages used often on the phone — finding programs, workouts
  (pass) and training — "must be on the same page somehow", so the installed home-screen web app
  feels smooth and you stay in one place.

Erik observed: on the phone, Hem / Pass / Program feel like one place, but Utforska feels like a
separate page.

## 2. The four workstreams (independent — brainstorm and ship one at a time)

### W1 — Shared exercise library ("bas-kontoplan for exercises")

**ERIK:** one common base list of exercises that every account uses. Statistics accumulate on the
same exercises and can be compared across accounts. Today every account can create its own
exercises — that is the flaw.

**Current state (verified):**
- `public.exercises` (`supabase/migrations/20260818000005_exercises.sql`) is org-scoped
  (`org_id`), but already has `org_id NULL`-able, `is_global boolean`, and `code text` — the
  schema was prepared for a global library from day one.
- `docs/DOMAIN-MODEL.md` §5 "Phase 2 — the chart of exercises" already designs a coded,
  hierarchical taxonomy (BAS analogy, `exercise_chart(code, parent_code, name, level)`,
  `set_logs` roll up via `exercise_id → code`). It was never built.
- **A growing problem:** following a public program deep-copies its exercises into the
  follower's personal org (`supabase/migrations/20260828000019_program_deep_copy.sql`, dedupe via
  `source_exercise_id`). So every follow creates new exercise rows, and every logged set lands on
  a copy. Cross-account statistics are impossible today, and the cleanup gets bigger every day.
- `set_logs.exercise_id` is NOT NULL and exercises can never be hard-deleted once logged — any
  migration must remap/merge, never delete.

**Conflict to resolve with Erik:** DOMAIN-MODEL §5 assumes orgs may still add custom exercises
mapped onto the chart via `code` (like keyholder's custom accounts under BAS). Erik's wording
("now every account can create new exercises" = the flaw) points to a stricter model.

**Open questions for Erik (ask one at a time):**
1. Can a user/coach ever add their own exercise? Options: (a) closed list — only the base list,
   new exercises are requested from an admin; (b) own exercises allowed but each must be attached
   to a base exercise/code so stats still roll up (the BAS model). PROPOSAL: (b), because it
   matches the accounting analogy Erik used and lets Jimmy add variants without breaking stats.
2. Who owns and edits the base list — Erik, Jimmy, or both?
3. What should happen to the exercises that already exist (Jimmy's library, the copies made by
   follows)? PROPOSAL: map each to a base exercise and repoint `workout_exercises` and `set_logs`
   to it in one migration; copies made by follows collapse onto the same base exercise.
4. What statistics/comparisons does Erik want to see first (e.g. estimated 1RM per exercise,
   volume, compare me vs others on the same exercise)? This decides what "done" means.

### W2 — Program builder is too hard

**ERIK:** it is very hard to build programs, on both web and phone.

**Current state:** builder chain is exercises → workouts (pass) → programs, coach-side under
`/o/:orgId/coach/…` (`app/src/features/coach/`). Autosave + drill-down editors from spec
`2026-08-28-editor-drilldown-autosave-design.md`. Not analysed further in this chat.

**PROPOSAL:** do W1 first — picking from a ready-made base library removes the "create the
exercise first" step and should simplify the builder by itself. Then sit with Erik (and ideally
Jimmy) and walk through building one real program to find where it hurts, before designing.

**Open question for Erik:** walk through the last time building a program felt hard — what were
you trying to do, and where did you get stuck?

### W3 — Mobile = follow, unfollow, train (everything else desktop-only)

**ERIK:** on the phone you can only follow a program, unfollow it, and train. All other features
live on the desktop view. Find programs + choose workout + train should feel like one place.

**Current state (verified):**
- The app is already a single-page app: one `app/index.html`, React Router, ~62 `<Route>`s,
  no full-page reloads found. "Put everything on one page" in the technical sense is already
  true; the problem is how the navigation is organised.
- Shell: `app/src/components/shell/AppShell.tsx` + `nav-tree.ts`. ≥ lg = sidebar; < lg = top row
  + bottom bar (4 tabs + Meny) + a Meny sheet with the full tree.
- The bottom bar **changes with the surface**: Coach = Hem · Atleter · Pass · Program (personal
  space: Hem · Pass · Program · Utforska); Train = Idag · Program · Favoriter · Historik. A coach
  moving between Coach and Träna gets a completely different bar.
- `AppShell` is rendered separately inside `CoachLayout`, `TrainLayout`, `AccountPage` and
  `ExplorePage`, so it unmounts/remounts when moving between them.
- `/utforska` (public programs) and `/konto` live **outside** `/o/:orgId` (user-scoped). In the
  Train bottom bar Utforska is NOT a tab — only reachable via Meny.
- The Train "Program" tab shows only the org's own programs, not public ones.
- Idag already has "Gör ett annat ▸" (`app/src/features/train/plan/DoSomethingElseSheet.tsx`):
  favourites, upcoming plan items, all workouts — start directly from there.
- There is no browsing of other people's workouts (pass); Utforska lists programs only.

**PROPOSAL (not confirmed):**
- On < lg, show one athlete-style surface for everyone: e.g. Idag (train) · Hitta program
  (Utforska + the org's programs merged, with Följ / Sluta följa) · Historik — no coach builders
  on the phone. Coach/admin pages only at ≥ lg (or behind a "open on computer" note).
- Render `AppShell` once as a persistent layout route around all signed-in routes so only the
  content swaps (removes the remount flash).

**Open questions for Erik:**
1. On the phone, should Favoriter and Historik stay, or is it strictly follow / unfollow / train?
2. Should a coach (Jimmy) be able to do anything coach-side on the phone at all (e.g. look at an
   athlete's log), or nothing?
3. "Unfollow" — today following deep-copies the program into your space. Does unfollow mean
   ending the assignment, or removing the copy? (Ties into W1's copy problem.)

### W4 — Mobile design is too hard

**ERIK:** the design is very hard on the phone.

**Not analysed in this chat.** Design system: `DESIGN.md` (root), `app/DESIGN_SYSTEM.md`,
`app/FRONTEND.md`, living reference `app/src/features/start/`. W3 will remove most screens from
the phone, so PROPOSAL: do W4 together with W3, and ask Erik to show (screenshot or describe)
which screens feel hard and why — text size, density, too many choices, hard to tap, etc.

## 3. Also discussed: install as a home-screen web app (PWA)

**Current state (verified):** no `manifest.webmanifest`, no PNG/apple-touch icons (only
`app/public/favicon.svg`), no iOS meta tags (`apple-mobile-web-app-capable` etc.), no service
worker. Login is email + password (`app/src/lib/auth.tsx`), which works well in an installed PWA.

**PROPOSAL (Erik has not said yes yet):** add manifest + icons + iOS meta + a cautious service
worker that always picks up new code after a deploy + a small "Lägg till på hemskärmen" guide for
iPhone. Caveats explained to Erik: iPhone has no install button (Share → Add to Home Screen);
the installed app has its own login separate from Safari; email links open in Safari; push
notifications only on iOS 16.4+ and only when installed; no App Store presence. Push
notifications: undecided.

## 4. Order

**PROPOSAL, Erik has not confirmed:** W1 (shared exercise library — the backbone; the data
cleanup grows every day) → W2 (builder, simpler once exercises are picked from a list) → W3 + W4
(mobile scope + mobile design) → PWA. Alternative Erik may prefer: W3 + W4 first, since that is
the quickest visible win on the phone and is mostly independent. **Ask Erik which one first.**

## 5. Constraints for whoever builds this

- Read the repo `CLAUDE.md` first — it has mandatory rules (tenant safety, access-control gates,
  URL-scoped org routing, migrations workflow `supabase/MIGRATIONS.md`, worktree isolation,
  testing, Definition of Done).
- Production deploys only via `.claude/skills/deploy-to-production/SKILL.md` (staging → prod from
  the same commit). Prod Supabase project `vttihgjpwlotrjwrxrfo`. W1 touches live data with real
  logs — migrations must be transactional and remap, never delete.
- Repo: `~/Desktop/Project-jimmy-training-app`, GitHub `skatasweden/jimmy-training-app`,
  Cloudflare Worker `finsksisu-app` on `finsksisu.app`. Local `main` was in sync with
  `origin/main` on 2026-11-22 (last commit 2026-08-28, PR #74).
- W1: writes to the global library are platform authority — gate check **G9** in
  `docs/security/ACCESS-CONTROL-GATE.md` (single-source, fail-closed). `CLAUDE.md` already lists
  "the global exercise library / Phase 2 exercise chart" as DB reference data.
- W2: `CLAUDE.md` "The real programs set the bar" — simplify the *builder UX*, not the
  prescription model (blocks, Pass 1–8 progression, %RM/RPE/RIR, top-set + back-off must still
  be expressible; see `docs/DOMAIN-MODEL.md` §6 and `Tränningsprogram/`).
- Do not commit in the user's primary folder; work in a worktree and merge via PR
  (`CLAUDE.md` "Parallel Sessions & Worktree Isolation"). This handoff file itself was written
  into the primary folder uncommitted — move it through a docs-only PR.
- Code, docs and commits in English (conventional commits); UI copy in Swedish (i18n under
  `app/src/locales/`). Talk to Erik in Swedish, plain words.
- This file partly supersedes the navigation choices in
  `2026-08-23-app-shell-navigation-design.md` (surface-dependent bottom bar) and the
  "org-custom exercises" assumption in `docs/DOMAIN-MODEL.md` §5 — update those docs when the new
  designs are approved.
