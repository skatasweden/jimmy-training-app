# LOOP.md — The Universal Loop Playbook

> **Best-of-both-worlds merge.** This single file fuses two independent loop write-ups:
> a real *as-built* post-mortem of an overnight run that shipped working code (the
> "Loop-school" doc), and a research-grounded *textbook* synthesized from Boris Cherny,
> Addy Osmani, Anthropic's "Effective harnesses for long-running agents" (Nov 2025),
> and the Ralph Wiggum technique (the "loop-system-paket" doc).
>
> It is written to work for **any** loop — code builds, verification passes, maintenance
> sweeps, research, monitoring — on any stack. Anything project-specific is marked
> **⚙️ CALIBRATE**. Read top-to-bottom once; then keep it open as a reference.

---

## Table of contents

1. [The one-paragraph mental model](#1-the-one-paragraph-mental-model)
2. [The one fact everything depends on: memory lives on disk](#2-the-one-fact-everything-depends-on-memory-lives-on-disk)
3. [Pick the engine (decision table)](#3-pick-the-engine-decision-table)
4. [The eight universal laws](#4-the-eight-universal-laws)
5. [The state files — one-file vs three-file](#5-the-state-files--one-file-vs-three-file)
6. [The anatomy of one iteration](#6-the-anatomy-of-one-iteration)
7. [The STOP conditions (the brakes)](#7-the-stop-conditions-the-brakes)
8. [Verification: maker ≠ checker](#8-verification-maker--checker)
9. [Timing: the cache-window trick](#9-timing-the-cache-window-trick)
10. [Cost & runaway defense](#10-cost--runaway-defense)
11. [Launch recipe](#11-launch-recipe)
12. [Copy-paste templates](#12-copy-paste-templates)
13. [Failure modes & how the design prevents them](#13-failure-modes--how-the-design-prevents-them)
14. [Honest limits & myths corrected](#14-honest-limits--myths-corrected)
15. [Glossary](#15-glossary)

---

## 1. The one-paragraph mental model

A loop is **an agent that wakes up, reads a file, does exactly ONE verified unit of
work, writes the result back to that file, schedules its own next wakeup, and stops
the turn.** Repeat until the file says "done" or until something genuinely needs a
human. The intelligence is not in any single wakeup — it is in the fact that **state
lives on disk, not in the agent's head**, so any wakeup is interchangeable with any
other. The agent is disposable; the file is durable.

Loop engineering = **you design the system that prompts the agent, instead of sitting
and prompting it yourself.** You set the goal and the guardrails; the loop finds the
work, does it, checks it, records it, and decides the next step.

---

## 2. The one fact everything depends on: memory lives on disk

**The agent does not reliably remember anything between wakeups.** Mechanically the
session persists and is *summarized* when it grows long — so across many iterations
you have effectively lost detail even though it is technically the "same" session.
Treat your own in-context memory as **untrustworthy**. The fix is a state file on disk.

> *Analogy:* a construction site where a new crew arrives each shift — but each new
> crew has forgotten everything the last one did. The blueprint on the wall (the file)
> is the only continuity. **The agent forgets. The repo remembers.**

This is why almost everything below is about **files on disk** and about **verifying
before claiming done**. Hard contract, written into every state file:

> **Trust the file's statuses over your memory.** If your half-memory ever disagrees
> with the file, the file wins. The file is ground truth; your memory is noise.

---

## 3. Pick the engine (decision table)

Choose by **durability requirement**, not habit. This is the single biggest thing
that separates a competent looper from a novice.

| Engine | How to invoke | How it repeats | Survives closed laptop? | Self-terminates? | Best for |
|---|---|---|---|---|---|
| **`/loop` dynamic** | `/loop <task>` (no interval) | Agent calls `ScheduleWakeup` with a chosen delay + same prompt; can schedule *no* wakeup to end | ❌ session-bound | ✅ yes | Multi-step build/verify work you want to end when done or blocked, while you're roughly around |
| **`/loop` fixed** | `/loop 30m <task>` | Fires on a fixed clock | ❌ session-bound | ❌ (until you stop it) | Polling external state on a rhythm (CI, uptime) |
| **`/goal`** | `/goal <goal>` | Runs until a condition is TRUE; a **separate** model judges done-ness | session-bound | ✅ on goal met | A job with a clear END and an objective finish line |
| **`/schedule` (routine)** | `/schedule` | Cloud fires a fresh agent on a cron schedule | ✅ yes | per-run | Truly unattended, multi-hour/overnight/daily work; **fresh context each run = cheaper** |
| **Ralph loop** | external bash re-feeds the exact same prompt | A script relaunches on every exit; a "completion promise" string is the only exit | ✅ (if machine on) | only on promise string | Brute-force "hammer until this exact sentence is true"; needs `--dangerously-skip-permissions` → **dangerous, expert only** |

**Rules of thumb**
- Finite goal, you're roughly present, you want it to *stop itself* → **`/loop` dynamic** (or `/goal`).
- Standing job that never "finishes" (watch, sweep, report) on a rhythm → **`/loop` fixed**.
- Must run for hours *regardless of whether your laptop is awake* → **`/schedule` routine** (fresh context beats a long same-session `/loop` on both cost and reliability).
- Reach for Ralph only when you understand the risk and have a sandbox.

**⚙️ CALIBRATE:** engine availability depends on your harness/version. `/loop`, `/schedule`, and cron need a recent Claude Code. If `/goal` isn't recognized, run `/loop` with **no interval** — the agent self-paces and can end when the goal is met (nearly the same behavior).

---

## 4. The eight universal laws

The best of both docs, in the order that actually carries weight.

1. **Separate memory from mind.** All state on disk (§5). Never rely on in-context memory.
2. **One verified unit per iteration, then stop the turn.** Small steps make better
   code — the model degrades as its context fills ("context rot"). The loop re-wakes you.
3. **Maker ≠ checker (§8).** Whoever wrote the code may not grade their own work. The
   build/CI or a separate skeptic agent is the impartial judge.
4. **Deterministic work-order.** Write an explicit rule so any cold wakeup picks the
   *same* next action — no coin-flips, no drift. Canonical order:
   > (a) any open fix first, oldest first → (b) else the next unchecked build task, in
   > order → (c) when a phase's build tasks are all checked, run its verifications in
   > order → (d) when a phase is fully built + verified (+ merged), advance to the next.
5. **Explicit brakes (§7).** A system that can't stop is dangerous. Write the STOP /
   escalation conditions into the state file. Worst case must be "stops early and
   leaves a note," never "runs wild."
6. **Cost & runaway defense (§10).** Long intervals, short units, kill loops you don't
   need, cache-window timing, and a stuck loop must write "stuck" and STOP.
7. **Isolation when writing.** Do file-mutating work in an isolated git worktree, never
   the user's live folder or a sibling session's tree. Read-only sweeps don't need it.
8. **Subagents keep the driver lean.** Offload the heavy work — file reads, test output,
   debugging noise — into subagents that return **only the conclusion**. This is the
   difference between a loop that survives 17 iterations and one that overflows after 5.
   The **driver** owns the state-file update and the commit/merge gate; the **subagent**
   builds. Never let a subagent own state.

---

## 5. The state files — one-file vs three-file

Two proven shapes. Pick by job type; both put memory on disk.

### Option A — one file (`…-LOOP.md`) — best for code builds
A single markdown file that is the loop's entire brain. Contains:
1. **A status dashboard** — readable in 5 seconds ("Phase 2: 7/7 done, PR #122 merged; open fixes: 0").
2. **Golden Rules** — the exact per-iteration protocol.
3. **An ordered checklist** — `[ ]`/`[x]` tasks + verifications, each with **evidence**
   (commit hash, PR number) written next to it when done.
4. **A "Current focus" line** — literally names the next thing, so a cold wakeup has zero ambiguity.
5. **An append-only iteration log** — never rewritten; wrong entries struck through
   (`~~like this~~`) with a correction line, never deleted.

Fewer files to keep in sync → less drift. Template in §12.

### Option B — three files — best for maintenance / lighter / multi-repo work
- **`PROGRESS.md`** — the log (newest on top): what each iteration did, result, next step, lessons.
- **`TASKS.json`** — the plan, in **JSON on purpose** (the model overwrites JSON far less
  casually than Markdown). Each task has `passes: false/true`. **Done = all `true`.**
  Rule to the loop: *only ever flip `passes`. Never delete or rewrite a task* — that hides missing work.
- **`guardrails.md`** — "road signs": one line per lesson, grown every time the loop makes
  a mistake, so the same mistake can't repeat. *"Progress should persist, failures should evaporate."*

Templates for all three in §12.

**Which to use:** shipping code through PRs/CI → Option A (one file, tight). Sweeping
many repos, or a simpler build-until-done → Option B. The *principle* is identical; only
the packaging differs.

**"Shared brain, own hands" (multi-project):** you do **not** need a separate loop system
per project. The *method* (this file + the standing prompt + the safety rules) is shared,
written once. But *what "done" means*, *the verify command*, and *the task list* differ per
project — so the state file(s) live **inside** each project the loop works on.

---

## 6. The anatomy of one iteration

Every iteration is the same five beats:

```
1. GET YOUR BEARINGS   → pwd + git status; read the state file IN FULL;
                          read recent git log; confirm what already exists still works
2. PICK ONE UNIT       → per the deterministic work-order rule (§4.4)
3. DO IT               → TDD where it applies: red test → green → commit
                          (usually via a dispatched subagent)
4. UPDATE STATE NOW    → check the box, write the evidence (commit hash / PR),
                          append ONE iteration-log line — in the SAME MOMENT, never in bulk
5. ScheduleWakeup(delay, samePrompt) → and END THE TURN
   └─ (sleep) … the scheduler re-fires the same prompt → back to step 1
```

There is no background daemon. The "loop" is literally *do work → schedule next wakeup →
end turn → sleep → fire → do work*. To **end** the loop, schedule no further wakeup (or
call the wakeup tool with `stop: true`).

**Get-your-bearings (step 1) is non-negotiable** — it is Anthropic's own rule. A cold
wakeup that skips it will redo step one forever or build on a broken base.

---

## 7. The STOP conditions (the brakes)

Write these into the state file. Each one **ends the turn without scheduling another
wakeup** and leaves a `NEEDS-HUMAN` note.

1. **All done** — every phase built, verified (and merged, if code) → set state to DONE,
   write a final summary, stop for good.
2. **Human-only work** — anything needing a browser/visual check, a product decision, a
   real spec ambiguity, an **irreversible/destructive op**, or **anything touching money /
   payments / production data** → stop, write a `NEEDS-HUMAN` note, list what's still doable
   for a later manual restart.
3. **Stuck** — the same task fails the **same way twice in a row** → mark it BLOCKED with
   evidence, skip to the next independent task; if none remain, stop. Never burn iterations
   re-trying an identical failing approach.
4. **Red blocking check** you can't green within one fix iteration → stop with `NEEDS-HUMAN`.
   Never merge on red, never bypass a protection ruleset.

These brakes are why you can go to sleep. The safety heartbeat below is the backstop.

**Fallback heartbeat:** optionally schedule one long wakeup (20–30 min out) as a safety
net in case the primary work hangs or a notification never arrives. It reads the state
file; if already DONE it confirms and stops, otherwise it nudges the loop back to life.

---

## 8. Verification: maker ≠ checker

The most-cited technique across every source: **the one who wrote the code must not grade
their own work.** The model is too kind to itself and says "done" too easily. Three levels —
pick by how much the job matters:

- **Basic:** the same agent MUST run the build / test (and load the page, if visible)
  before claiming done. The build is your impartial judge.
- **Better:** a **subagent** reviews the change against the requirements, explicitly
  instructed to *try to find faults*.
- **Best (`/goal`):** a separate model decides whether the stop condition is truly met —
  not the one who did the work.

"Done" is a claim, not a proof. **Verification is still your job** — an unattended loop is
also a loop that gets things wrong unattended. And beware **comprehension debt**: the
faster a loop ships code you haven't read, the wider the gap between what exists and what
you understand. If you're looping to *learn*, read what the loop did — that is why these
loops write PROGRESS and explain themselves.

---

## 9. Timing: the cache-window trick

The prompt cache has a **~5-minute TTL**. That single fact shapes how you choose
`delaySeconds` in a self-paced loop:

- **Under 5 min (60–270 s):** context stays warm and cheap. Right for actively polling
  something external (a CI run, a deploy).
- **5 min – 1 hour (300–3600 s):** you pay the cache miss deliberately. Right when there's
  genuinely no point checking sooner, or for a long fallback heartbeat.
- **Never exactly 300 s (5 min):** worst of both — you pay the cache miss without amortizing
  it. Either drop to ~270 s (stay warm) or commit to 1200 s+ (one miss buys a long wait).

Think in **cache windows**, not round numbers of minutes. (Fixed-interval `/loop` and
routines don't tune this per-turn; this trick is for `/loop` dynamic.)

---

## 10. Cost & runaway defense

**The most common real-world disaster with loops is not broken code — it's a forgotten,
runaway loop burning tokens for hours.** (A documented case: ~2000 tokens/minute for two
days, ~$85.) Defenses, in priority:

1. **Long intervals, short units.** Don't run heavy work on a 1-minute clock.
2. **Same-session context grows → each turn costs more.** For long-running work prefer a
   **routine** (fresh context per run) over a marathon `/loop`, and use **subagents** to
   keep the driver's context lean.
3. **A stuck loop must write "stuck" in the state file and STOP** — never grind on the same
   problem or re-read the same files without progress.
4. **Kill loops you no longer need.** List them (`CronList`) and stop them (`Esc` cancels a
   pending `/loop`; `CronDelete` removes scheduled jobs). Cost = real money.
5. **Cache-window timing (§9)** to avoid paying cold-cache misses for nothing.

---

## 11. Launch recipe

1. **Write the plan first.** One `.md` (or one `TASKS.json`) with the tasks in order, each
   with enough detail — and a concrete **verify step** — to hand to a subagent. *The loop
   executes a plan; it does not invent one.* Don't build "for the future."
2. **Create the state file(s)** (§5, templates in §12): dashboard + Golden Rules + ordered
   checklist + "Current focus" + empty log — or the PROGRESS/TASKS/guardrails trio.
3. **Isolate** (for code): `git worktree add ../work-<label> -b work/<label> origin/main`,
   pick an unused port pair. Never the user's live folder or a sibling tree.
4. **Invoke the engine** (§3). For `/loop <task>` (no interval), spell out in the task text:
   - "read the state file IN FULL first, trust it over memory,"
   - "do exactly ONE verified unit per iteration,"
   - "update the state file in the same moment the status changes,"
   - the explicit **STOP / NEEDS-HUMAN** conditions (§7),
   - the hard bans (**⚙️ CALIBRATE** to your stack — see below).
5. **Let subagents build**; the driver owns state updates + the merge gate.
6. **Go to sleep / walk away.** Worst case: it stops early and leaves a note.

**⚙️ CALIBRATE — the hard bans (rewrite for your stack).** Example bans from real projects:
never destructive DB ops (`UPDATE`/`DELETE`/`DROP`/`reset`) in an unattended loop; never
auto-`git push` / deploy / real payment calls / emails to real customers without an
explicit yes; never touch production data; only touch files inside the worktree; never
delete anything you didn't create; never merge on red blocking CI or bypass a ruleset.
List *your* "never touch" rules here before the first unattended run.

---

## 12. Copy-paste templates

### 12a. One-file state (`…-LOOP.md`)

```markdown
# <Feature> — Autonomous Build & Verify Loop

> Single source of truth for an unattended, self-paced loop.
> A driver re-invokes itself; each iteration reads THIS file, does ONE verified unit
> of work, updates THIS file in the same moment, then continues.

**Spec / plan:** <path(s)>
**Worktree:** ../work-<label>   (NEVER the user's live folder)
**Verify command:** <e.g. npm run build / npm test / curl …>

---

## Status Dashboard
| | State |
|---|---|
| Loop state | 🟨 IN PROGRESS |
| Build tasks | 0 / <N> done |
| Verifications | 0 / <M> done |
| Open fixes | 0 |
| NEEDS-HUMAN notes | 0 |

**Current focus:** <the very next thing to do>
**Last iteration:** <date/time — what happened>

---

## Golden Rules (follow exactly, every iteration)
1. Read this whole file first. Statuses here beat your memory.
2. One verified unit per iteration, then STOP the turn (the loop re-wakes you).
   Update this file IN THE SAME MOMENT the status changes — never in bulk.
3. Work order: (a) open fix first → (b) next unchecked task → (c) a phase's
   verifications once its tasks are all checked → (d) advance phase.
4. Verify before "done": run the verify command; use a subagent to build, and
   the build/CI (or a skeptic subagent) as the impartial checker. YOU own the
   state-file update + commit/merge gate.
5. Isolation: all work in the worktree. Never touch the live folder / sibling trees.
6. Bans (⚙️ CALIBRATE): <your never-touch list>.

### STOP / escalation (end the turn WITHOUT a new wakeup; leave a NEEDS-HUMAN note)
- All done → set Loop state DONE, write final summary, stop for good.
- Human-only (browser/visual, product decision, irreversible op, money/prod data) → note, stop.
- Same task fails the same way twice → mark BLOCKED, skip to next independent task; none left → stop.
- Red blocking check you can't green in one iteration → NEEDS-HUMAN, stop.

---

## Build tasks
- [ ] **T1** — <task>  (evidence when done: commit hash)
- [ ] **T2** — <task>

## Verifications
- [ ] **V1** — <observable check + exact expected result>

## Fix list
_(empty)_

## NEEDS-HUMAN notes
_(empty)_

## Iteration log (append-only, never rewrite)
- <date/time> — <what this iteration did>
```

### 12b. `TASKS.json` (three-file option)

```json
{
  "goal": "<one sentence: what must be built when the loop is done>",
  "tasks": [
    {
      "id": "T-001",
      "description": "<one small, verifiable unit to build>",
      "verify_steps": ["<how you see it works>", "<build/test is green>"],
      "passes": false
    }
  ]
}
```
> Rule to the loop: **only flip `passes`. Never remove or rewrite a task** — that hides missing work. Done = every task `passes: true` (count them, don't guess).

### 12c. `PROGRESS.md` (three-file option)

```markdown
# PROGRESS — <project>

> The loop's memory. Newest on top.

## Code patterns (lessons about this project)
- (e.g. "prices come from the DB table `products`, not hardcoded")

## YYYY-MM-DD — <what this iteration did>
- Did: ...
- Result: <build/test green / X remaining>
- Lesson / next step: ...
```

### 12d. `guardrails.md` (three-file option)

```markdown
# Guardrails — road signs the loop reads every iteration

> Grow this list each time the loop makes a mistake: add a sign that prevents a repeat.

- SIGN-001: Always run the verify command (and load the page, if visible) before "done".
- SIGN-002: Done = ALL tasks pass. Count them, don't guess.
- SIGN-003 (⚙️ CALIBRATE): Never touch prod data. Never push/deploy/email without a yes.
- SIGN-004: Stuck on the same thing twice → write "stuck" in PROGRESS and stop (cost).
```

---

## 13. Failure modes & how the design prevents them

| Failure mode | What stops it |
|---|---|
| **Redoing step one forever** (no memory) | State file carries all progress; every wakeup reads it first |
| **Two wakeups doing different things** | Deterministic work-order rule → same file, same next action |
| **Runaway that never stops** | Explicit STOP conditions + dynamic mode can schedule *no* wakeup |
| **"Done!" too early** | Verify end-to-end + maker ≠ checker; `passes` flips only after the build is green |
| **Broken, undocumented mess left for next turn** | PROGRESS/log + commit after each unit; read them first |
| **Context overflowing after N iterations** | Subagents absorb the noise; driver stays high-altitude; or use a fresh-context routine |
| **Silent wrong-turn** | Append-only log + evidence (commit hashes) next to every checkbox |
| **Corrupting the working copy** | Worktree isolation + hard bans (no destructive DB, no cross-tree git) |
| **Merging broken code** | Merge gate: only on green blocking CI, never bypass the ruleset |
| **Forcing a risky fix unattended** | "Human-only / touches prod" → NEEDS-HUMAN note, not a guess |
| **Runaway token cost** | Long intervals, kill unused loops, stuck→stop, cache-window timing |
| **Expensive cold caches** | Delay chosen around the ~5-min cache window |

---

## 14. Honest limits & myths corrected

- **Myth: "each wakeup is a brand-new agent with zero history."** Mechanically it's the
  *same session*, summarized when long — so context accumulates (and costs grow) but detail
  is lost. The *discipline* ("trust the file over memory") is right; the literal "fresh boot"
  is not. Keep the file authoritative regardless.
- **A `/loop` session dies when the terminal closes** (and self-expires after ~7 days; fires
  only when the chat is idle; there's a cap on scheduled jobs). For durable overnight work,
  use a **routine** (`/schedule`) — cloud-run, fresh context, survives a closed laptop.
- **An empty `/loop` reads its default prompt only from the folder you start in.** Wrong
  folder → wrong (or no) default prompt.
- **Loops don't remove your responsibility to verify or to understand.** "Done" is a claim.
  Two people can build the identical loop and get opposite outcomes — one goes faster on work
  they understand, one avoids understanding. The loop can't tell the difference. You can.

---

## 15. Glossary

- **Iteration / wakeup** — one turn: get bearings, do one verified unit, update state, schedule next, stop.
- **State file** — the on-disk file(s) that are the loop's entire memory between wakeups.
- **`ScheduleWakeup`** — the tool a self-paced loop calls to schedule the next wakeup
  (delay + same prompt + a one-line reason), or to end the loop (`stop: true`).
- **`/loop` dynamic** — `/loop <task>` with no interval; the agent self-paces and can self-terminate.
- **Routine (`/schedule`)** — a cloud cron agent; fresh context each run; survives a closed laptop.
- **`/goal`** — runs until a condition is true, judged by a separate model.
- **Subagent** — a separate fresh agent dispatched for one bounded task; returns only its conclusion, keeping the driver's context clean.
- **Driver** — the loop itself; owns the state-file update and the commit/merge gate.
- **Golden Rules** — the per-iteration protocol written into the state file.
- **STOP / NEEDS-HUMAN** — conditions under which the loop ends and hands back to a human with a note.
- **Fallback heartbeat** — a long safety wakeup in case the primary work hangs; reads state and stops if done.
- **Worktree** — an isolated git checkout so loop work never touches the live folder.
- **Merge gate** — the rule that a PR self-merges only when blocking CI is green.
- **Cache window** — the ~5-min prompt-cache TTL that shapes wakeup-delay choices.
- **Maker ≠ checker** — whoever built the change may not be the one who judges it done.
- **Comprehension debt** — the growing gap between code the loop shipped and code you actually understand.
- **⚙️ CALIBRATE** — a spot in this file you must adapt to your own stack before an unattended run.

---

*Merged from a real overnight build run (as-built mechanics: `ScheduleWakeup`, dynamic
`/loop`, subagents, worktrees, cache-window timing, deterministic work-order, STOP brakes)
and a research-grounded textbook (four sources: Cherny, Osmani, Anthropic's harness paper,
Ralph Wiggum — memory-on-disk, maker ≠ checker, cost/runaway defense, the PROGRESS/TASKS/
guardrails convention, "shared brain, own hands"). Keep the mechanics from the first and
the discipline from the second, and calibrate every ⚙️ point to your stack.*
