---
name: push-ultra-fast
description: Get a markdown-only change onto main in one command — commit, branch, PR, wait for the blocking checks, merge, clean up, and leave the user's main folder in sync. Use when the user says "/push-ultra-fast", "pusha snabbt", "få upp den här md-filen på main", "bara en md-fil, skicka upp den", "snabbpusha docsen", "pusha TODO:n", or is frustrated that a one-file markdown change costs a full PR ceremony. Markdown only — anything else belongs in the normal PR lane.
---

# Push Ultra Fast

One command takes a markdown-only change from the working tree to `main`. The
user runs it and walks away; the skill does the branch, the PR, the wait, the
merge, the cleanup and the local sync. Sibling of keyholder's `push-ultra-fast`
(`redovisnings-core-functions`) — same lanes, same traps, this repo's paths.

## Read this before the user asks why it isn't a direct push

There is no direct push to `main` on this repo, and building one is not an
option. The `protect-main` ruleset (`.github/protect-main.ruleset.json`) requires
a pull request plus the eight blocking status checks and has **zero bypass
actors** (`"bypass_actors": []`). That means:

- `git push origin main` is rejected by GitHub, for everyone.
- `gh pr merge --admin` is rejected too. **Never reach for it.**
- Editing or disabling the ruleset is forbidden by CLAUDE.md. Never propose it.

The speed does not come from skipping the PR. It comes from CI:
`.github/workflows/ci.yml` has a `changes` job that detects a markdown-only PR
diff, and the eight blocking jobs then skip their expensive steps and report
green without installing anything. A docs PR is green in roughly 20–40 seconds
instead of minutes. This skill is the wrapper around that.

If the user asks for a real direct-push, say plainly that the ruleset makes it
impossible and that this skill is the fast path that exists instead.

## Step 1 — Prove the diff is markdown-only

This is the gate. Run it before anything else:

```bash
git status --porcelain
```

Collect every path with a pending change (staged, unstaged, or untracked).
**Every one must end in `.md`.**

If a single non-`.md` path is pending — a `.ts`, a locale JSON, a migration,
`wrangler.toml`, a `.html` in `design-library/` — **stop**. Do not commit a
subset silently. Tell the user which files disqualify it and offer the two
honest options:

1. Commit only the `.md` files now (fast lane) and leave the rest pending.
2. Take the normal PR lane for the whole change, with full CI.

Let them pick. The reason this matters: CI's docs filter reads the **PR diff**,
not your intent. One `.ts` in the PR and every job runs anyway — so a mixed PR
gains nothing here and loses the guarantee the user thinks they bought.

**Not every `.md` is "not dangerous".** `CLAUDE.md`, `ARCHITECTURE_PRD.md`,
`docs/security/*`, `PENDING-SECURITY-REVIEW.md` and the skills under
`.claude/skills/` steer every future session. The lane is still open for them
(CI cannot tell the difference), but read your own diff once before pushing and
say in the report which of these you touched.

## Step 2 — Pick the lane by where you are

```bash
git rev-parse --show-toplevel
```

**If that is `/Users/erikwennberg/Desktop/Project-jimmy-training-app`** — the
user's sacred main folder — you must not `commit`, `push`, `switch` or
`checkout` in it (CLAUDE.md, "Parallel Sessions & Worktree Isolation"). Use
**Lane B**. `git worktree add` is explicitly sanctioned there and does not move
the folder's HEAD.

**Anything else** (a `jt-*` worktree, another clone) → **Lane A**.

### Lane A — you are already in a worktree

```bash
BR=$(git branch --show-current)          # if empty or 'main', make one:
# git switch -c work/docs-<slug>
git add -- <the .md files>               # never `git add -A`
git commit -m "docs(<scope>): <what changed>"
git push -u origin HEAD
```

### Lane B — invoked from the user's main folder

Build the commit in a throwaway detached worktree so the user's folder never
leaves `main` and never gains a commit:

```bash
git fetch origin main -q
SCRATCH="../jt-docspush-$(date +%H%M%S)"
BR="work/docs-<slug>"
git worktree add --detach "$SCRATCH" origin/main

# Mirror each pending .md into the scratch tree (create dirs; rm the deleted ones)
for f in <the .md files>; do
  mkdir -p "$SCRATCH/$(dirname "$f")"
  cp "$f" "$SCRATCH/$f"            # or: rm -f "$SCRATCH/$f" if deleted locally
done

git -C "$SCRATCH" add -- <the .md files>
```

#### ⛔ The stale-copy trap — check this before you commit

`cp` overwrites the **fresh** `origin/main` file with the user's **local** copy,
and the user's folder is only as current as their last `git pull` /
`/sync-local`. Anything another session merged in between is silently reverted,
git reports no conflict, and CI cannot see it because the diff is valid
markdown. **This bit keyholder for real on 2026-08-01:** a docs push from a
folder that was one pull behind erased 22 lines of concurrent work from its
security register — eleven finding registrations, two manual checks and a queue
correction — and the merge went green. Reconstructing it took longer than the
whole push.

So after staging, **prove the commit only adds what you meant to add**:

```bash
git -C "$SCRATCH" diff --cached --stat
del=$(git -C "$SCRATCH" diff --cached | grep -c '^-[^-]')
echo "borttagna rader: $del"
```

Reason about the number rather than glancing at it. A docs append should delete
**0** lines; an edit deletes only the lines you personally rewrote. **Any
deletion you cannot name is somebody else's work.** When that happens, do not
commit the `cp` — rebuild the file by starting from the scratch tree's
`origin/main` version and re-applying only your own change on top:

```bash
git -C "$SCRATCH" checkout origin/main -- <the file>   # discard the stale copy
# then re-apply YOUR edit to "$SCRATCH/<the file>" and re-verify the count
```

Shared append-only registers are the high-risk set in this repo:
`PENDING-SECURITY-REVIEW.md`, `Bussines-finsksisu/TODO.md` (routinely dirty in
the main folder — several sessions add rows the same day), `ARCHITECTURE_PRD.md`
status tables, `docs/ROADMAP.md` slice status. If your change is one new row,
the safest construction is always "fresh `origin/main` + insert my row", never
"my whole file wins".

**Also re-check any ID you allocated.** Finding ids (`JT-F###`) are handed out
by `grep`-ing the highest one in use, so a session that merged first has already
taken yours. Re-run the grep against the *fetched* `origin/main`
(`git show origin/main:PENDING-SECURITY-REVIEW.md | grep -oE 'JT-F[0-9]{3}' | sort | tail -1`),
not against your local tree, and renumber before you commit.

```bash
git -C "$SCRATCH" commit -m "docs(<scope>): <what changed>"
git -C "$SCRATCH" push origin "HEAD:refs/heads/$BR"
```

No local branch is created and the user's folder is untouched — it is still on
`main` with the files exactly as they were.

## Step 3 — PR, wait for the blocking checks, merge

```bash
R=skatasweden/jimmy-training-app
gh pr create -R "$R" --base main --head "$BR" --fill
```

Then poll **only the blocking contexts** (the `changes` job itself is not
blocking and can be red for a reason that is not yours):

```bash
for i in $(seq 1 40); do
  buckets=$(gh pr checks "$PR" -R "$R" --json name,bucket \
              --jq '[.[] | select(.name | contains("BLOCKING")) | .bucket] | unique | join(",")')
  echo "  blocking: ${buckets:-inga rapporterade än}"
  [ "$buckets" = "pass" ] && break
  case "$buckets" in *fail*|*cancel*) echo "RÖTT — stannar"; exit 1;; esac
  sleep 10
done

# The loop can also fall out on TIMEOUT, on `pending`, or on `skipping`. None of
# those is a pass, and the merge below must never be reached from them. Assert
# the terminal state AND that every blocking context actually reported. The
# expected count is DERIVED from ci.yml on the branch, never hardcoded (keyholder
# had a hardcoded count go stale twice and block every docs push until caught).
expected=$(grep -c 'name: .* — BLOCKING' .github/workflows/ci.yml)
n=$(gh pr checks "$PR" -R "$R" --json name,bucket \
      --jq '[.[] | select(.name | contains("BLOCKING"))] | length')
[ "$buckets" = "pass" ]  || { echo "blockerande checkar är '${buckets:-inga}' — inte pass, stannar"; exit 1; }
[ "$n" -eq "$expected" ] || { echo "bara $n av $expected blockerande kontexter rapporterade — stannar"; exit 1; }
```

All blocking contexts `pass` → merge. Anything red, skipped, pending, or fewer
reported contexts than ci.yml declares → **stop and report**; never merge past
an unproven blocking check, and never work around it. The assertion above is
what makes that mechanical rather than a matter of reading the loop output
carefully.

```bash
gh pr merge "$PR" -R "$R" --merge --delete-branch
```

## Step 4 — Clean up and leave the user in sync

**Lane B**, in the user's main folder — the local copies are now redundant. Prove
they are byte-identical to what is on `main` before touching them:

```bash
git worktree remove "$SCRATCH"
git fetch origin main -q

for f in <the .md files>; do
  L=$(git hash-object "$f")
  R=$(git rev-parse "origin/main:$f")
  [ "$L" = "$R" ] || { echo "MISMATCH på $f — rör den inte, rapportera"; exit 1; }
done
```

Only with every hash matching: drop the local copy (`rm` if it was untracked,
`git restore -- <f>` if it was tracked and modified) and fast-forward:

```bash
git pull --ff-only
```

The file comes back identical, now tracked and on `main`. If `--ff-only` fails,
stop and report — do not force, rebase or merge in the user's folder. (Do not
run the full `/sync-local` here — a docs push changes no code, so no `npm ci`,
no migration, no server restart is needed.)

**Lane A** — nothing to clean. Mention the branch is merged and deleted on the
remote, and that the worktree can be removed when they are done with it.

## Step 5 — Report

One short block: PR link, elapsed time, whether CI took the docs-only path, and
the state of the user's main folder. Example:

```
PR #12 mergad — https://github.com/skatasweden/jimmy-training-app/pull/12
Åtta BLOCKING gröna på 24s (docs-only-vägen i CI).
Huvudmappen: synkad med main, filen spårad.
```

If CI did *not* take the docs-only path, say so and why — the `changes` job logs
its reason ("→ running the FULL suite: …") and that reason is the answer to the
user's inevitable "varför tog det flera minuter igen?".

## Never

- `gh pr merge --admin`, `--auto` with a red gate, or any ruleset edit.
- `git add -A` — a stray non-md file turns a 30-second PR into a minutes-long one
  and can carry unrelated work onto `main`.
- Committing, pushing, switching or stashing in
  `/Users/erikwennberg/Desktop/Project-jimmy-training-app`.
- Deleting a local file before its hash is proven equal to the merged blob.
- Widening the lane to "small" code changes. The fast lane for `app/**`
  presentation changes exists (`docs/WORKFLOW.md` §4) but is a *normal PR with
  full CI* — this skill is markdown only.
