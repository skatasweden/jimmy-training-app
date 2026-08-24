# Failure modes, honest limits, glossary

Read this when a loop misbehaves, or before the first unattended run.

## Verification: maker ≠ checker (why it's law #3)

The one who wrote the code must not grade their own work — the model is too kind to
itself and says "done" too easily. Three levels, by stakes:

- **Basic:** the same agent MUST run the build/tests (and load the page, if visible)
  before claiming done. The build is the impartial judge.
- **Better:** a subagent reviews the change against the requirements, explicitly
  instructed to *try to find faults*.
- **Best:** a separate judge decides whether the stop condition is truly met — not
  the one who did the work.

"Done" is a claim, not a proof. An unattended loop is also a loop that gets things
wrong unattended — verification remains your job. And beware **comprehension debt**:
the faster a loop ships code you haven't read, the wider the gap between what exists
and what you understand. If you're looping to *learn*, read what the loop did — that
is why loops write PROGRESS and explain themselves.

## Failure modes & what prevents them

| Failure mode | What stops it |
|---|---|
| Redoing step one forever (no memory) | State file carries all progress; every wakeup reads it first |
| Two wakeups doing different things | Deterministic work-order rule → same file, same next action |
| Runaway that never stops | Explicit STOP conditions; dynamic mode can schedule no wakeup |
| "Done!" too early | Verify end-to-end + maker ≠ checker; `passes` flips only after green |
| Broken, undocumented mess left behind | PROGRESS/log + commit after each unit; read them first |
| Context overflowing after N iterations | Subagents absorb the noise; or a fresh-context routine |
| Silent wrong-turn | Append-only log + evidence (commit hashes) next to every checkbox |
| Corrupting the working copy | Worktree isolation + hard bans |
| Merging broken code | Merge gate: only on green blocking CI, never bypass a ruleset |
| Forcing a risky fix unattended | "Human-only / touches prod" → NEEDS-HUMAN note, not a guess |
| Runaway token cost | Long intervals, kill unused loops, stuck→stop, cache-window timing |
| Expensive cold caches | Delay chosen around the ~5-min cache window |

## Honest limits & myths corrected

- **Myth: "each wakeup is a brand-new agent with zero history."** Mechanically it's
  the *same session*, summarized when long — context accumulates (and costs grow)
  but detail is lost. The discipline ("trust the file over memory") is right; the
  literal "fresh boot" is not. Keep the file authoritative regardless.
- **A `/loop` session dies when the terminal closes**, self-expires after ~7 days,
  and fires only while the chat is idle; scheduled jobs are capped. For durable
  overnight work, use a `/schedule` routine.
- **An empty `/loop` reads its default prompt only from the folder you start in.**
  Wrong folder → wrong (or no) default prompt.
- **Loops don't remove your responsibility to verify or understand.** Two people can
  build the identical loop and get opposite outcomes — one goes faster on work they
  understand, one avoids understanding. The loop can't tell the difference. You can.

## Glossary

- **Iteration / wakeup** — one turn: get bearings, do one verified unit, update state, schedule next, stop.
- **State file** — the on-disk file(s) that are the loop's entire memory between wakeups.
- **`ScheduleWakeup`** — the tool a self-paced loop calls to schedule the next wakeup (delay + same prompt + one-line reason), or to end the loop (`stop: true`). Delay clamps to [60, 3600] seconds.
- **`/loop` dynamic** — `/loop <task>` with no interval; the agent self-paces and can self-terminate.
- **Routine (`/schedule`)** — a cloud cron agent; fresh context each run; survives a closed laptop.
- **Monitor** — a persistent watcher whose events wake the loop immediately; the right primary signal for event-gated loops.
- **Subagent** — a fresh agent dispatched for one bounded task; returns only its conclusion, keeping the driver lean.
- **Driver** — the loop itself; owns the state-file update and the commit/merge gate.
- **Golden Rules** — the per-iteration protocol written into the state file.
- **STOP / NEEDS-HUMAN** — conditions under which the loop ends and hands back to a human with a note.
- **Fallback heartbeat** — a long safety wakeup in case the primary work hangs; reads state and stops if done.
- **Worktree** — an isolated git checkout so loop work never touches the live folder.
- **Merge gate** — the rule that a PR self-merges only when blocking CI is green.
- **Cache window** — the ~5-min prompt-cache TTL that shapes wakeup-delay choices.
- **Maker ≠ checker** — whoever built the change may not be the one who judges it done.
- **Comprehension debt** — the growing gap between code the loop shipped and code you actually understand.
- **Ralph loop** — an external bash loop re-feeding the same prompt until a completion-promise string appears; dangerous, sandbox only.
