# State-file templates

Two proven shapes. Pick by job type; both put memory on disk.

**Which to use:** shipping code through PRs/CI → **Option A** (one file, tight).
Sweeping many repos, or a simpler build-until-done → **Option B** (three files).
The principle is identical; only the packaging differs.

**"Shared brain, own hands" (multi-project):** the *method* (the playbook + safety
rules) is shared and written once. But what "done" means, the verify command, and
the task list differ per project — so the state file(s) live **inside** each project
the loop works on.

---

## Option A — one file (`<feature>-LOOP.md`) — best for code builds

A single markdown file that is the loop's entire brain: a 5-second status dashboard,
the Golden Rules, an ordered checklist with evidence next to every checked box, a
"Current focus" line so a cold wakeup has zero ambiguity, and an append-only log
(wrong entries struck through with `~~…~~`, never deleted). Fewer files → less drift.

```markdown
# <Feature> — Autonomous Build & Verify Loop

> Single source of truth for an unattended, self-paced loop.
> A driver re-invokes itself; each iteration reads THIS file, does ONE verified unit
> of work, updates THIS file in the same moment, then continues.

**Spec / plan:** <path(s)>
**Worktree:** ../work-<label>   (NEVER the user's live folder)
  <!-- For a /schedule routine: replace with **Branch:** loop/<label> — the state
       file lives ON that branch and is committed + pushed after every unit. -->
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
6. Bans: <your never-touch list — no destructive DB ops, no push/deploy/payments/
   prod data without an explicit yes, never delete what you didn't create…>.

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

---

## Option B — three files — best for maintenance / lighter / multi-repo work

- **`PROGRESS.md`** — the log (newest on top): what each iteration did, result, next step, lessons.
- **`TASKS.json`** — the plan, in **JSON on purpose** (the model overwrites JSON far
  less casually than Markdown). Done = all `passes: true`.
- **`guardrails.md`** — "road signs": one line per lesson, grown every time the loop
  makes a mistake, so the same mistake can't repeat.
  *Progress should persist; failures should evaporate.*

### `TASKS.json`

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

> Rule to the loop: **only flip `passes`. Never remove or rewrite a task** — that
> hides missing work. Done = every task `passes: true` (count them, don't guess).

### `PROGRESS.md`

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

### `guardrails.md`

```markdown
# Guardrails — road signs the loop reads every iteration

> Grow this list each time the loop makes a mistake: add a sign that prevents a repeat.

- SIGN-001: Always run the verify command (and load the page, if visible) before "done".
- SIGN-002: Done = ALL tasks pass. Count them, don't guess.
- SIGN-003: Never touch prod data. Never push/deploy/email without a yes.
- SIGN-004: Stuck on the same thing twice → write "stuck" in PROGRESS and stop (cost).
```
