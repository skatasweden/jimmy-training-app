<!--
  TEMPLATE — one-file Loop-Spec (best for code builds that go via PR/CI).
  Loopbyggaren fills this in and saves it as Loop-Ramverk/loopar/<feature>/<feature>-LOOP.md.
  Replace everything in <…>. Delete this comment when filled in.
  General loop mechanics live in ../../LOOP-PLAYBOOK.md — read ONCE at design time, not per iteration.
-->
# <Feature> — Autonomous Build & Verify Loop

> Single source of truth for an unattended, self-paced loop. A driver re-invokes
> itself; every iteration reads THIS file, does ONE verified unit, updates THIS file
> in the same moment, and continues. **The file beats memory.**

**Idea/target:** <one sentence: what the idea should accomplish>
**Spec built by:** Loopbyggaren <YYYY-MM-DD>
**Worktree:** ../jt-<label>  (NEVER the user's live folder — see CLAUDE.md "Parallel Sessions")
**Port slot:** <5195|5196|5197> (ONE dev server = SPA + Worker; 5190 is the user's, RESERVED)
**Build engine:** /loop dynamic (finite, stops itself)
**Verify commands (global gates):** `npm run typecheck` · `npx vitest run <affected>` · `npm run test:app` (if app touched) · `npx supabase db lint` (if migration touched)

---

## Status dashboard  (readable in 5 seconds — DRIVEN BY THIS FILE, not memory)
| | State |
|---|---|
| Loop state | 🟨 IN PROGRESS |
| Build units (VAD) | 0 / <N> done |
| Validations green | 0 / <N> |
| Open fixes | 0 |
| NEEDS-HUMAN notes | 0 |

**Current focus:** <exactly the next thing to do — zero ambiguity for a cold wakeup>
**Last iteration:** <date/time — what happened>
**Git gate:** ⚪ not run  ·  **Security queue row:** ⚪ not added  ·  **Deploy:** ⚪

---

## Bootstrap (iteration 0 — the loop does this ITSELF if not already done; idempotent)
<!-- Loopbyggaren fills in. The loop creates its own preconditions — NEVER a manual
     checklist outside this file. Skip whatever is already true. -->
1. **The stack:** `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:54621/health` not 200 → `npx supabase start`. NEVER run `db reset`. New migrations → `npx supabase migration up`.
2. **Worktree:** `../jt-<label>` missing → `git worktree add ../jt-<label> -b work/<label> origin/main`. Do ALL work there.
3. **Dev server (slot <A/B/C>):** `nohup npx vite --port <port> > /tmp/jt-<label>-dev.log 2>&1 &` in the worktree, then verify BOTH halves: `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:<port>/` → 200 AND `…/<port>/api/health` → 200.
4. If `wrangler.toml` / `.dev.vars` changes later: `npm run types` (regenerate worker-configuration.d.ts) in the same unit.
5. Write "bootstrap done" + date in the iteration log. NEVER touch the user's 5190 or the live folder.

## Endgame (when all VAD are checked and phase validations are green) — the git gate
1. **Security queue row (idempotent — check `handoff.json.idempotency.security_row_added` first):** add the "Waiting for review" row + the G1–G9 gate report to `PENDING-SECURITY-REVIEW.md` in THIS worktree (it travels in the PR — hub golden rule #1). Update docs the spec names (`ARCHITECTURE_PRD.md` etc.).
2. Push `work/<label>`, open the PR (`gh pr create`; check `idempotency.pr_opened`), `gh pr checks --watch`.
3. CI green (all eight blocking checks) → update `handoff.json` (`git_ci_green=true`, `head_sha`=the exact commit, `pr`=the number, `security_row_added=true`), write "ready for security review" in the dashboard, STOP the loop (no new wakeup). Merging + review verdict + deploy are the human's/main session's steps.
4. CI red that can be greened in ONE fix iteration → fix; otherwise NEEDS-HUMAN + stop. Never merge on a red blocking check, never bypass the `protect-main` ruleset.

## Golden rules (follow exactly, every iteration)
1. Read this whole file first. The statuses here beat your memory.
2. ONE verified unit per iteration, then STOP the turn (the loop re-wakes you).
   Update the file IN THE SAME MOMENT a status changes — never in bulk.
3. Work order: (a) open fix first, oldest first → (b) next unchecked VAD in order →
   (c) a phase's validations when its VADs are done → (d) advance to the next phase.
4. **Validate before "done":** run the unit's VALIDERING and get the EXACT expected
   result. `passes` NEVER flips without the validation's evidence in the log.
   Maker ≠ checker: let a subagent build, and the build/CI (or a skeptic subagent)
   be the impartial judge. YOU own the state update + the commit/merge gate.
5. Isolation: all work in the worktree. Never touch the live folder / sibling trees.
6. Hard bans (pre-filled by Loopbyggaren — see the section below): never break one.

### STOP / escalation (end the turn WITHOUT a new wakeup; write a NEEDS-HUMAN note)
- All done → set Loop state DONE, write a final summary, go to the Endgame/git gate, then stop for good.
- Human required (visual/UX judgment, product decision, spec ambiguity, irreversible
  op, money/prod data) → note, stop.
- The same VAD fails the same way twice → mark BLOCKED with evidence, skip to the next
  independent VAD; none left → stop. (Never burn iterations on an identically failing attempt.)
- Red blocking CI check you cannot green in one fix iteration → NEEDS-HUMAN, stop.

---

## Build units  (VAD → OUTCOME → VALIDERING)

<!-- One unit = one small buildable thing. The VALIDERING must be ONE exact command
     Claude can run, with ONE exact expected result, that PROVES the OUTCOME holds.
     "Negative control" = the proof that the validation actually fails when the outcome
     is false (otherwise it is a meaningless always-green check).
     See Loop-Ramverk/loopbyggaren/VALIDATION-TAXONOMY.md. -->

- [ ] **T1**
  - **VAD:** <one buildable unit>
  - **OUTCOME:** <observable target state: "When this is done, X is true">
  - **VALIDERING:** `<exact command>` → expected: `<exact result, e.g. exit 0 / HTTP 403 / test green / N rows>`
  - **Negative control (red→green):** <how do we know the validation fails when the outcome is false? e.g. "the test is red against the base commit / red first">
  - **Evidence (filled when passes):** <commit sha + command excerpt>
- [ ] **T2**
  - **VAD:** …
  - **OUTCOME:** …
  - **VALIDERING:** `<…>` → expected: `<…>`
  - **Negative control:** …
  - **Evidence:** …

## Phase validations  (run when a phase's VADs are done — the impartial gates)
- [ ] **V-typecheck** — `npm run typecheck` → exit 0, no errors (NEVER a bare `npx tsc` — noEmit configs; emitted .js shadows sources)
- [ ] **V-build** — `npx vite build` → exit 0 (SPA + Worker bundle; catches Node-only imports)
- [ ] **V-test** — `npx vitest run <affected>` → all green (incl. a NEW regression test for the invariant; new routes need happy-path + authorization + cross-org denial + athlete-self-scope + invariant tests)
- [ ] **V-app-test** — `npm run test:app` → all green (if app code touched)
- [ ] **V-lint** — `npx supabase db lint` → 0 new findings (if migration touched)
- [ ] **V-mounted** — the new route module is mounted in `server/mountRoutes.ts` (THE one route list) and hit live via curl → expected status

## Fix list
_(empty)_

## NEEDS-HUMAN notes
_(empty)_

---

## Hard bans for THIS loop  (pre-filled by Loopbyggaren — jimmy-training baseline)
- Never `npx supabase db reset` once real data exists. Migrations apply with `migration up`.
- Never a bare `npx tsc` anywhere in the repo (noEmit configs; emitted .js shadows .ts/.tsx and breaks Vite/wrangler). Use `npm run typecheck`.
- One Worker: routes are mounted ONLY in `server/mountRoutes.ts`; never a second entry point, never `@hono/node-server`, never a Node API server.
- Every module under `server/` is workerd code: no `fs`, no native bindings, no Node-only globals, no `process.env` (config flows via `buildApp(env)`), no heavy per-request CPU.
- Tenant/auth is enforced in TypeScript with the shared primitives (`requireMembership`, `requireRole`, `requireSelfOrCoach`, `assertBelongsToOrg`) — RLS does NOT protect `/api/*` (service-role). Every new/changed function is walked against the G1–G9 gate (`docs/security/ACCESS-CONTROL-GATE.md`) before "done".
- Athlete self-scope is a second boundary: an athlete only reads/writes own assignments/sessions/logs. Never enforced by the UI alone.
- Logged training data is sacred: `workout_sessions`/`set_logs` are immutable-by-default and soft-deleted; `prescription_snapshot` is never rewritten by later program edits. Exactly one scheduling mode per program; exactly one active assignment per athlete+program; every `set_log` references an `exercise_id`.
- `/api/v1` is a frozen external contract: additive changes only; lifecycle (deprecate/sunset/retire) via `V1_ROUTES` — never delete/rename a live v1 route.
- UI text: Swedish source via `t()` + English added in the same PR (glossary-checked). Code/DB/docs: English.
- Every write path flows through the ONE engine function per domain — never a second write path to `workout_sessions`, `set_logs`, `programs`, ….
- New binding/secret/cron/queue → `wrangler.toml` (top level AND `[env.staging]`) + `npm run types` + `.dev.vars` in the SAME change.
- Code/migration → PR lane (never direct to `main`; the ruleset blocks it anyway — never try `--admin`). Fast-lane merge only for pure `app/**` presentation (not locales).
- No push outside `work/<label>`, no deploy, no real emails, no payments, no prod data without an explicit yes. Only touch files inside the worktree. Never delete anything you didn't create.
- <feature-specific bans Loopbyggaren added:>

---

## Iteration log (append-only, never rewrite — strike mistakes ~~like this~~ + a correction line)
- <date/time> — <what the iteration did + evidence>
