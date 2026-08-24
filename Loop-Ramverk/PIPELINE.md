# PIPELINE — the stages' handoff contracts

> The big loop is a chain of stages with a **gate** between each. A gate makes an
> objective decision against **predetermined criteria** — never a feeling:
>
> **GO** (advance) · **RECYCLE** (bounce back for rework) · **HOLD** (pause, wait for
> a human) · **KILL** (abort).
>
> Every stage hands over a **machine-readable** artifact (not just prose) so a cold
> agent in the next stage knows exactly what the previous stage produced and whether
> it passed. This document defines the contracts for the jimmy-training port. Stage ①
> is built; ② runs via `/loop` against the generated spec; ③ is the
> `PENDING-SECURITY-REVIEW.md` hub; ④ is the `deploy-to-production` skill.

---

## The handoff artifact: `handoff.json`

Every feature loop has `Loop-Ramverk/loopar/<feature>/handoff.json` — a small,
machine-readable record the stages update (never rewriting history; append to `log`).
It is the truth about *where in the chain* the work is, so the pipe can resume from
the right stage.

```json
{
  "feature": "<label>",
  "created_by": "loopbyggaren",
  "created_at": "<YYYY-MM-DD>",
  "stage": "spec | building | git-gate | security | deploy | done | held",
  "branch": "work/<label>",
  "base_sha": "<commit before the work — FROZEN at spec time>",
  "head_sha": "<set by the build loop at green git gate — FROZEN then, not at run time>",
  "pr": null,
  "gates": {
    "spec_signed_off": false,
    "git_ci_green": false,
    "security_row_added": false,
    "security_klar": false
  },
  "restart_count": 0,
  "idempotency": { "security_row_added": false, "pr_opened": false },
  "log": [ { "at": "<time>", "stage": "spec", "note": "spec built by loopbyggaren" } ]
}
```

**Why freeze `head_sha`:** `head=HEAD` at run time is a moving target — other commits
drift `base..HEAD` and pull in unrelated work (or miss an amend). The build loop writes
the *exact* commit CI turned green, and the security review examines *that*.

**Why idempotency keys:** every stage with an external side effect (open a PR, push,
add the security-queue row) checks its key first → a restart never duplicates the
row/PR.

---

## The gates

### Gate idea → ①  (idea → Loopbyggaren)
- **Criterion (the scope gate):** does the idea touch schema, money/pricing,
  permissions, a new domain, or a choice that is expensive to undo? → it deserves a
  **pre-study** (stage ⓪ — not ported yet; either port it from keyholder first, or
  Loopbyggaren interviews the user extra carefully and marks every unresolved product
  question `[NEEDS CLARIFICATION]` / `[HUMAN DECISION]` — a triple is never built on
  top of one). Pure presentation / a known route with no new design choices → straight
  to `/loopbyggaren`.
- **GO:** start `/loopbyggaren`.

### Gate ① → ②  (Loop-Spec → build loop)   ← THE GATE STAGE ① OWNS
- **Objective criteria (all must hold):**
  1. Every unit has a complete VAD/OUTCOME/VALIDERING triple.
  2. Every VALIDERING is runnable + deterministic + binary + has a named
     **negative control**.
  3. The skeptic pass gave PASS on all triples (HUMAN-ONLY entries explicitly broken
     out).
  4. The jimmy-training guardrails are pre-filled in the state file's hard-bans
     section.
  5. `handoff.json.gates.spec_signed_off = true` (the user signed off).
- **GO:** write LAUNCH.md, set `stage:"building"`. **RECYCLE:** a triple fell → back
  to the forge. **HOLD:** the idea needs a product decision → NEEDS-HUMAN.

### Gate ② → ③  (build loop → security review) via **the git gate**
- **Objective criterion = CI, not the agent's self-assessment.** AI code can look
  correct without being it → the judge is the external, deterministic check: this
  repo's **eight blocking checks** (`tsc (app)`, `tsc (server+worker)`, `build`,
  `vitest (app)`, `vitest (server, workerd)`, `security-unit`, `duplicate-migration`,
  `supabase db lint`) green on the *exact* `head_sha`. Never merge on blocking red,
  never bypass the `protect-main` ruleset.
- **The queue row travels IN the PR.** `PENDING-SECURITY-REVIEW.md` golden rule #1
  says the row is added the moment the PR opens — and the file is versioned, so the
  build loop adds its "Waiting for review" row **and the G1–G9 gate report** as a
  commit in the same PR (idempotency: `security_row_added`). No separate `/väntar`
  skill exists or is needed here.
- **GO:** set `git_ci_green=true`, `head_sha`, `pr`; set `stage:"security"`. Merge
  per the repo's normal PR flow (`gh pr merge --merge --delete-branch` once checks
  are green — G1–G9-relevant work still needs its review verdict before the *next*
  security-sensitive step, per hub golden rule #5).
- **RECYCLE (bounded — must NEVER livelock):** red CI → back to the build loop, BUT:
  - **stall detection:** the same failing check/finding 2 times in a row → STOP, no
    new round.
  - **hard restart cap:** `restart_count` increments per round; **> 3 → HOLD**
    (NEEDS-HUMAN).
  - **progress requirement:** a round that does not net-green at least one previously
    red check does not count as progress → STOP. (Fix A greens tsc but breaks db
    lint, fix B reverses it → infinite; the progress requirement kills that.)

### Gate ③ → ④  (security review → deploy)
- **This stage is OWNED by the `PENDING-SECURITY-REVIEW.md` hub — do not rebuild
  it.** The build loop does NOT set its own security thresholds and does not deploy
  past the queue. The review itself is done by a human or a fresh maker≠checker
  session following the hub's rules and `docs/security/ACCESS-CONTROL-GATE.md`.
- **Objective criterion:** the row in `PENDING-SECURITY-REVIEW.md` reads **`Done`**
  (or `Done – actions required` with zero *open* release-blocking findings).
  `security_klar=true`.
- **GO:** deploy via the `deploy-to-production` skill. **HOLD:** an open Critical or
  remaining manual checks → the human takes them first (never deploy with an open
  Critical, hub golden rule #5).

---

## Anti-deadlock & anti-livelock (the whole chain)

- **Lease/heartbeat:** a stage that takes an entry writes `stage` + a timestamp in
  `handoff.json` *before* it starts. If it crashes, the entry remains with its
  timestamp → a human (or a reaper) sees it is stale and can resume. No entry silently
  stuck in "building" forever.
- **Checkpoint to disk, not memory:** every verified unit + its evidence is written to
  the state file in the same moment (never in bulk). A cold restart reads the file and
  continues — never losing more than the last unfinished unit.
- **Bounded RECYCLE everywhere:** no gate bounces unboundedly. Counter + stall
  detection + progress requirement, then HOLD to a human.
- **The honor rule is mechanized stepwise:** today "CI green before the queue row
  counts" and "`Done` before deploy" are partly words of honor. `handoff.json.gates`
  makes them *readable*; a future small pre-check in stage ②/④ can *refuse* GO if the
  gate is not true.

---

## The map in one sentence

`idea → /loopbyggaren (①, gate: spec sign-off) → /loop build (②, gate: eight blocking
checks green on head_sha, queue row + gate report in the PR) → PENDING-SECURITY-REVIEW
review (③, gate: row Done) → deploy-to-production (④)` — and every arrow carries a
`handoff.json` record saying where we are and whether the previous gate said GO.
