# Engines, timing, and cost

Read this when choosing an engine, tuning wakeup delays, or debugging a loop's cost.

## Full engine comparison

| Engine | How to invoke | How it repeats | Survives closed laptop? | Self-terminates? | Best for |
|---|---|---|---|---|---|
| **`/loop` dynamic** | `/loop <task>` (no interval) | Agent calls `ScheduleWakeup` with a chosen delay + the same prompt; scheduling no wakeup (or `stop: true`) ends it | ❌ session-bound | ✅ | Multi-step build/verify work that should end when done or blocked, while you're roughly around |
| **`/loop` fixed** | `/loop 30m <task>` | Fires on a fixed clock (cron) | ❌ session-bound | ❌ (until you stop it) | Rhythm jobs where **no observable event exists** to monitor (pure time-based sweeps/reports). If the wait is event-gated — CI, deploys, file changes — use a Monitor instead (below) |
| **`/schedule` routine** | `/schedule` | Cloud fires a fresh agent per cron schedule | ✅ | per-run | Truly unattended multi-hour/overnight/daily work; fresh context each run = cheaper and more reliable than a marathon session |
| **Ralph loop** | external bash re-feeds the exact same prompt | Script relaunches on every exit; a "completion promise" string is the only exit | ✅ (if machine on) | on promise string only | Brute-force "hammer until this exact sentence is true"; needs `--dangerously-skip-permissions` → **dangerous, sandbox + expert only** |

**Not in the table:** some write-ups describe a `/goal` command (loop judged done by
a separate model — a strong maker≠checker property). It is not a standard Claude Code
command. If unavailable, `/loop` dynamic with an explicit, objective done-condition
in the prompt behaves nearly the same.

**Engine availability varies by harness/version.** `/loop`, `/schedule`, and cron
need a recent Claude Code.

## Routines: where "disk" is when every run is a fresh cloud agent

The memory-on-disk contract still holds for `/schedule` routines, but the "disk"
is **the repo itself**: keep the state file on the loop's own branch and
commit + push it after every unit — otherwise each run wakes up memoryless.
Consequences:

- **Scope the push ban.** The generic "never push without a yes" ban must become
  "push only to the loop's branch" — a routine that can't push can't remember.
- **Batching is allowed.** Runs fire on a cron cadence (e.g. every 30 min), so one
  run may complete a small batch of 2–3 verified units — updating and pushing state
  after *each* unit, never in bulk. "One unit per iteration" is about never leaving
  unrecorded work, not about an arbitrary count.
- **Worktrees don't apply.** Each cloud run is already isolated; branch discipline
  (own branch, never main, draft PR at the end, never merge) is the isolation.
- Give the routine a **run budget** in the state file (increment a counter first
  thing each run; over budget → NEEDS-HUMAN note and exit) so a forgotten routine
  can't run forever.

## Monitors: event-gated loops shouldn't poll

If the next iteration waits on an observable event — CI finishing, a file changing,
a log line matching, a PR comment — arm a **Monitor** (persistent) as the primary
wake signal. Its events arrive as task notifications and wake the loop immediately;
`ScheduleWakeup` then serves only as a long fallback heartbeat (1200–1800 s) in case
the event never fires. Arm the monitor once, not per iteration. When the loop stops,
stop its monitor too.

This replaces most "poll every N minutes" designs: you get instant reaction *and*
near-zero idle cost.

## Timing: the cache-window trick (`/loop` dynamic only)

The prompt cache has a **~5-minute TTL**. That single fact shapes `delaySeconds`:

- **60–270 s:** context stays warm and cheap. Right for actively polling something
  external, and for back-to-back build iterations that wait on nothing.
- **300–3600 s:** you pay the cache miss deliberately. Right when there's genuinely
  no point checking sooner, or for the fallback heartbeat.
- **Never exactly 300 s:** worst of both — a cache miss without amortizing it.
  Either drop to ≤270 s or commit to 1200 s+.

Think in cache windows, not round numbers of minutes.

**Hard limits (from the tool spec):** `ScheduleWakeup` clamps `delaySeconds` to
**[60, 3600]**. A loop cannot sleep longer than one hour — for daily/multi-hour
cadences use `/loop` fixed (cron) or a `/schedule` routine.

## Cost & runaway defense

**The most common real-world loop disaster is not broken code — it's a forgotten,
runaway loop burning tokens for hours.** (Documented case: ~2000 tokens/minute for
two days, ~$85.) Defenses, in priority order:

1. **Long intervals, short units.** Don't run heavy work on a 1-minute clock.
2. **Same-session context grows → each turn costs more.** For long-running work
   prefer a routine (fresh context per run) over a marathon `/loop`, and use
   subagents to keep the driver's context lean.
3. **A stuck loop must write "stuck" in the state file and STOP** — never grind on
   the same problem or re-read the same files without progress.
4. **Kill loops you no longer need.** Fixed `/loop` jobs are cron entries: list with
   `CronList`, remove with `CronDelete`. `Esc` cancels a pending dynamic wakeup (or
   the loop calls the wakeup tool with `stop: true`). Routines are listed/deleted
   via `/schedule` itself. Stop any Monitor the loop armed. Cost = real money.
5. **Cache-window timing** (above) so idle ticks don't pay cold misses for nothing.
