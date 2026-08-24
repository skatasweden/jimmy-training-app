---
name: loopbyggaren
description: Stage ① of the big build loop — turns an implementation idea into a machine-checkable Loop-Spec where EVERY outcome carries a Claude-runnable validation. Interactive; you feed the idea, Claude decomposes it into VAD/OUTCOME/VALIDERING triples, forces every outcome to be verifiable, runs a skeptic pass against false-greens, shows a status dashboard and hands over a finished spec + LAUNCH prompt to the build loop. Use when the user writes "/loopbyggaren", "bygg en loop för …", "loopa den här idén", "gör en loop-spec", "jag vill bygga X — sätt upp en loop", or wants to start a new implementation through the framework. Optional argument, the idea in plain text.
---

# Loopbyggaren (stage ① of the big loop)

Loopbyggaren takes an **idea for an implementation** and forges a **Loop-Spec**: a
machine-checkable contract that a downstream build loop executes. Its one defining
discipline — **the golden rule**:

> **Every OUTCOME must carry a VALIDERING that Claude can RUN and that PROVES the
> outcome holds.** An outcome Claude cannot validate is reshaped until it can be — or
> flagged HUMAN-ONLY with its checkable remainder broken out. The validation is the
> proof that the result equals the target picture.

This is **stage ①** in the chain `idea → ① Loopbyggaren → ② build loop → git gate →
③ security review (PENDING-SECURITY-REVIEW.md) → ④ deploy`. Loopbyggaren does not
build the code and does not run security — it produces the verifiable spec and hands
over cleanly. The whole framework lives in **`Loop-Ramverk/`** (the jimmy-training
port of keyholder's parent design; stage ⓪, the pre-study, is not ported yet).

## Read first (once, at design time — not per step)
- [`Loop-Ramverk/LOOP-PLAYBOOK.md`](../../../Loop-Ramverk/LOOP-PLAYBOOK.md) — general loop mechanics (memory on disk, 8 laws, one verified unit/iteration, STOP brakes, engine choice).
- [`Loop-Ramverk/loopbyggaren/VALIDATION-TAXONOMY.md`](../../../Loop-Ramverk/loopbyggaren/VALIDATION-TAXONOMY.md) — what counts as Claude-verifiable + the false-green traps. **The core.**
- [`Loop-Ramverk/loopbyggaren/SKEPTIC-GATE.md`](../../../Loop-Ramverk/loopbyggaren/SKEPTIC-GATE.md) — the maker≠checker pass.
- [`Loop-Ramverk/PIPELINE.md`](../../../Loop-Ramverk/PIPELINE.md) — the handoff contracts between the stages.

---

## The procedure (follow in order; state on disk the whole way)

Loopbyggaren is **interactive** but **loop-disciplined**: it writes its work to
`Loop-Ramverk/loopar/<feature>/` step by step and shows a status dashboard, so a cold
restart can resume. The triple forge runs unit by unit.

### 0. Bearings + folder
Read `PIPELINE.md`, `VALIDATION-TAXONOMY.md`, `SKEPTIC-GATE.md`. Decide the
`<feature>` label (kebab-case). Create `Loop-Ramverk/loopar/<feature>/` and an empty
`handoff.json` (`stage:"spec"`, `base_sha` = current `git rev-parse HEAD`, freeze it).

### 1. CAPTURE — capture the idea + the target picture
Ask the user (unless already given): **(a)** WHAT the idea is in one sentence,
**(b)** the TARGET PICTURE — what the world looks like when it is done. Write it
down. If anything is unclear, do NOT invent — set a `[NEEDS CLARIFICATION: …]`
marker and ask the user. A triple with unresolved ambiguity may not be emitted.

> If the idea touches schema, money/pricing, permissions, a new domain, or a
> hard-to-undo choice: this repo has no `/forstudien` (stage ⓪) yet. Say so, and
> either (a) propose porting it from keyholder first, or (b) run an extra-careful
> interview here — every open product question becomes `[NEEDS CLARIFICATION]` or
> `[HUMAN DECISION]` and is resolved with the user before any triple is built on it.
> Loopbyggaren makes outcomes provable; it does not check whether the target picture
> is right, and a bad idea with perfect validations goes green all the way to prod.
> Also read `ARCHITECTURE_PRD.md` (the system map) and the relevant `docs/` before
> decomposing — the spec must land in the real system, not a guessed one.

### 2. CHOOSE state shape & engine
- **Code build via PR/CI** → one-file `LOOP-template.md` (copy from
  `loopbyggaren/templates/`).
- **Sweep/audit/lighter** → three-file `TASKS-template.json` + PROGRESS.md +
  guardrails.md.
- **Engine:** almost always `/loop` dynamic (finite, stops itself). Must survive a
  closed laptop → `/schedule` (but cannot reach localhost). See PLAYBOOK §3.
- **Self-bootstrapping state file (mandatory):** the state file must contain an
  idempotent **Bootstrap (iteration 0)** section (Supabase up? worktree created? port
  slot? dev server started + BOTH halves curl-verified, `/` and `/api/health`? — skip
  whatever is already true) and an **Endgame/git-gate** section (revert local hacks,
  security-queue row + G1–G9 gate report committed IN the PR, push, PR, CI watch,
  handoff update, stop). The loop creates its own preconditions — there must NEVER be
  a manual preparation checklist outside the file. Starting the loop must be ONE
  short `/loop` line that refs the state file, nothing more.

### 3. DECOMPOSE — break down into small VADs
Split the target picture into **small, buildable units** (one unit = one thing that
can be validated with a handful of checks). Small units are not cosmetics: the
reward-hacking gap (visible-pass minus hold-out-pass) scales brutally with unit size.
Give every unit an OUTCOME (observable target state).

### 4. FORGE VALIDERING — the gate (per unit)
For every unit, write the VALIDERING per the taxonomy. It must be all four:
**runnable, deterministic, binary, evidence-producing** — and have a **negative
control** (how it goes red when the outcome is false). Run the decision tree in
`VALIDATION-TAXONOMY.md §5`:
- Cannot name *one command + one exact expected result* → the outcome is vague, reshape.
- Subjective (visual/UX/quality/"feels right") → **HUMAN-ONLY**, break out the runnable part.
- No negative control possible → vacuous, reshape the validation.
- Only source text/`grep`/self-report → harden to runtime/world-state.
- **Non-determinism** (time/order/randomness/float) → require pinned inputs (frozen
  clock, seeded RNG, tolerance). **Universal quantification** ("no route leaks",
  "every role", "all scheduling modes") → the validation must **enumerate the whole
  matrix**, not a sample.
Write `[NEEDS CLARIFICATION]` rather than guessing an expected value.

### 5. SKELETON GUARDRAILS — pre-fill the jimmy-training baseline
Fill the state file's hard-bans section with the jimmy-training guardrails (below).
These are **constants the loop may not cross**, not suggestions.

### 6. SKEPTIC PASS — maker ≠ checker (mandatory before sign-off)
Dispatch a **separate subagent** with `SKEPTIC-GATE.md` as instruction and **the spec
as truth** (not the artifact). It tries to break every VALIDERING (runnability,
negative control, oracle independence, runtime-not-source-text, determinism,
regression, gameability). Verdicts: **PASS** (keep) / **RECYCLE** (bounce back to
step 4, max 3 rounds/triple) / **HUMAN-ONLY**. No triple advances without PASS.

### 7. STATUS + SIGN-OFF
Update the status dashboard in the state file (it must be **correct** — driven by the
file, not memory) and **echo it to the user**: number of units, number with a valid +
skeptic-approved validation, HUMAN-ONLY entries, open `[NEEDS CLARIFICATION]`. Ask
the user to **sign off**. Rejected → back to the relevant step. Approved →
`handoff.json.gates.spec_signed_off=true`.

### 8. EMIT — hand over
- Write the finished state file (all triples + negative controls + guardrails) to
  `Loop-Ramverk/loopar/<feature>/`.
- Write `LAUNCH.md` from `templates/LAUNCH-template.md` — it contains ONLY the short
  paste line (everything else lives in the state file, per step 2's bootstrap
  requirement).
- Set `handoff.json.stage="building"`.
- **Commit the spec** on a `work/` branch and take it to `main` via PR (this repo has
  no direct push; a docs-only spec short-circuits CI — the `push-ultra-fast` skill
  does it in one command **if the diff is markdown-only**; `handoff.json` makes it
  mixed → normal PR lane). Don't merge without telling the user.
- **ALWAYS end by giving the user the paste line verbatim in a code block** and ask
  which of two ways to start the loop:
  1. **"I start it now in this session"** — Loopbyggaren runs bootstrap + the `/loop`
     line directly.
  2. **"Copy the line into a NEW session"** — the user pastes it themselves
     (recommended: fresh context for the build loop, and this session stays
     Loopbyggaren's).
  (Starting the build loop = stage ②, a separate choice — but the user must never
  have to construct the prompt themselves.)

---

## jimmy-training guardrails that are ALWAYS pre-filled (catastrophe protection)

Baked into every spec as hard constants (the rationale for each lives in CLAUDE.md):

1. **`npx supabase db reset` FORBIDDEN** once real data exists + any destructive DB op
   unattended. Migration up, never reset. Never a bare `npx tsc` (noEmit configs).
2. **Runtime parity:** one Worker — routes only in `server/mountRoutes.ts`; server
   code is workerd-only (no Node imports, no `process.env`); new binding/secret →
   `wrangler.toml` (+ `[env.staging]`) + `npm run types` + `.dev.vars` in the same
   change.
3. **Worktree isolation:** setup = fresh worktree `../jt-<label>` off `origin/main`
   on port slot 5195/5196/5197; **forbidden** in the user's sacred folder / port
   5190. One writer per worktree.
4. **Ship path:** always via PR; merge gated on **green blocking CI** (the eight
   checks). Fast-lane merge only for pure `app/**` presentation (not locales). Never
   direct push of code/migration to `main`, never `--admin`.
5. **Tenant/auth non-optional:** every new/changed `/api` route goes through the
   shared primitives (`requireMembership`/`requireRole`/`requireSelfOrCoach`/
   `assertBelongsToOrg`), is walked against the **G1–G9 gate**, and carries the
   mandatory tests (happy / authz / cross-org denial / athlete-self-scope /
   invariant). RLS does NOT protect (service-role).
6. **Domain invariants preserved:** logged sessions immutable + soft-deleted
   (`prescription_snapshot` never rewritten), one scheduling mode per program, one
   active assignment per athlete+program, every `set_log` → `exercise_id`,
   structured prescriptions (never prose).
7. **Swedish UI text via `t()`** (English added same PR); English code/DB/docs.
   `/api/v1` is a frozen contract — additive only, lifecycle via `V1_ROUTES`.
8. **Security is owned by the hub:** the build loop does NOT set its own security
   thresholds — it adds its queue row + gate report to `PENDING-SECURITY-REVIEW.md`
   in the PR and stops; the review verdict is human/hub-owned (Critical → human).
9. **No deploy, no real emails, no payments, no prod data without an explicit yes.**
   Deploys go only through the `deploy-to-production` skill after the queue says
   `Done`.

## Handover to the rest of the chain
`PIPELINE.md` has the full contracts. Short version: when the build loop (②) greens
the git gate, the security row + G1–G9 gate report are already in the PR → the human
merges and gives the review verdict per `PENDING-SECURITY-REVIEW.md` → on `Done` →
`deploy-to-production` (④). `handoff.json` carries `stage` + the frozen `head_sha` so
every stage knows where we are.

## STOP / NEEDS-HUMAN (also in the forge)
- The idea requires a product decision / spec ambiguity you cannot resolve →
  `[NEEDS CLARIFICATION]`, ask.
- An outcome is genuinely non-machine-verifiable (aesthetics/pricing judgment/
  prod-only) → HUMAN-ONLY, break out the rest.
- The same triple is RECYCLED 3 times without becoming verifiable → flag HUMAN-ONLY,
  move on.
- Never emit a spec with a triple lacking a valid, skeptic-approved VALIDERING. An
  invalid validation is worse than none — it lies green.
