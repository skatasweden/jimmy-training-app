---
name: sync-local
description: Bring the user's local main folder up to date with everything merged to origin/main — pull, install new npm dependencies, apply new DB migrations, regenerate Worker types if wrangler.toml changed, restart the reference dev server on 5190. Use whenever the user says "sync local", "uppdatera lokalt", "hämta det senaste", "varför syns inte mitt arbete lokalt", "get merged work showing locally", "/sync-local", or is confused that recently merged work isn't visible on localhost — including when 127.0.0.1:5190 answers 500 on every module with "Failed to resolve import" in the Vite log. This is the fast counterpart to deploy-to-production (which pushes the other direction).
---

# Sync Local

Make the user's local environment reflect everything that has been merged to `origin/main`. The
#1 cause of "I did all this work but nothing shows locally" is that the local `main` folder is
simply **behind `origin/main`** — merged PRs were never pulled, so the dev server runs old code.
This skill fixes that safely.

It does five things: **pull** merged commits, **install** dependencies the pulled code needs,
**apply** any new migrations (never reset), **regenerate Worker types** if `wrangler.toml`
changed, **restart** the ONE reference dev server (SPA + Worker on **5190**). Then the user
reloads `127.0.0.1:5190` and sees everything.

Code is not the only thing that gets merged. A PR that adds an npm dependency ships
`package.json` + `package-lock.json`, but nothing installs it here — so the pulled code imports a
package that does not exist in this folder's `node_modules`, and Vite answers **500 on every
module in the import chain** with `Failed to resolve import "<pkg>"` in its log. That looks like
"everything is broken" when a single missing package is the whole cause. Step 3b catches it.

Sibling of keyholder's `sync-local` (`redovisnings-core-functions`), adapted to this repo's
runtime-parity design (`docs/RUNTIME-PARITY.md`): **one `package.json` at the repo root, one dev
server (`npx vite --port 5190`) that hosts the SPA and the Worker in workerd on one origin.**
There is no separate API server to restart and no `app/package.json`.

## Non-negotiable safety rules (from CLAUDE.md)

- This skill runs **only in the user's sacred main folder
  (`/Users/erikwennberg/Desktop/Project-jimmy-training-app`), only on branch `main`**. It uses
  `git fetch` + `git pull --ff-only` (the documented way the main folder sees merged work). It
  NEVER runs `checkout`/`switch`/`commit`/`stash`/`push` in this folder — the one exception is
  `git restore` of a file that is **proven byte-identical** to the pull target (a redundant,
  already-merged duplicate), and only after backing it up.
- `npx supabase db reset` is **BANNED** once real data exists. Migrations are applied with
  `migration up` only.
- **Never clobber un-merged work.** If the working tree has uncommitted changes that differ from
  `origin/main`, STOP and report — do not pull over them. (`Bussines-finsksisu/TODO.md` is
  routinely dirty by design — Step 2 handles it like any other file.)
- Never touch other worktrees (`../jt-*`).
- Never run a bare `npx tsc` — both tsconfigs are noEmit; emitted `.js` shadows `.ts/.tsx`.

## Procedure

### Step 0 — Safety gate

```bash
ROOT=$(git rev-parse --show-toplevel)
BRANCH=$(git branch --show-current)
echo "repo: $ROOT  branch: $BRANCH"
```

- If `BRANCH` is **not** `main` → **STOP.** Tell the user: "Den här mappen står på `$BRANCH`,
  inte `main`. `/sync-local` är till för referens-mappen som ska ligga på `main` — jag pullar
  inte `main` in i en feature-gren (det är exakt buggen CLAUDE.md varnar för)." Do nothing else.
- The canonical main folder is `/Users/erikwennberg/Desktop/Project-jimmy-training-app`. If
  `ROOT` is a different path but still on `main`, proceed but mention it.

### Step 1 — Fetch and measure the gap

```bash
git fetch origin --quiet
echo "behind by:"; git rev-list --count main..origin/main
git status --short
```

- `behind = 0` **and** clean working tree → already up to date. Tell the user, optionally offer
  a server restart, and stop (no need to pull/migrate/restart).
- Otherwise continue.

### Step 2 — Protect any uncommitted work

If `git status --short` shows modified files, back them up first:

```bash
S="<scratchpad>/sync-local-backup"   # use the session scratchpad dir
mkdir -p "$S"
# copy each modified file into $S preserving relative path
```

Then decide whether the pull is safe:

```bash
git diff --name-only main origin/main          # files the incoming commits change
```

For every **modified** file that also appears in the incoming list, compare the working tree to
the pull target:

```bash
git diff origin/main -- <that-file>
```

- **Empty diff** → the local change is byte-identical to what's already merged (a redundant
  duplicate, like editing live what another session already PR'd). Safe to discard:
  `git restore <that-file>` (lossless — it's backed up and identical to the incoming version).
- **Non-empty diff** → this is **genuine un-merged work**. **STOP.** Do not pull. Show the user
  the diff and explain: "Du har osparade ändringar i `<file>` som inte är mergade och som skiljer
  sig från `origin/main`. Jag pullar inte över dem. Vill du att jag PR:ar dem först (egen
  worktree → commit → PR → merge), så kör vi `/sync-local` efteråt?" Back up is already in `$S`.

Modified files that are **not** in the incoming list are safe — a fast-forward pull won't touch
them. (`Bussines-finsksisu/TODO.md` dirty but not incoming = fine, leave it.)

### Step 3 — Pull (fast-forward only)

Record the pre-pull commit first — Steps 3b/3c and the Step 6 report all need it.

```bash
OLD=$(git rev-parse HEAD)
git pull --ff-only origin main
git log --oneline "$OLD"..HEAD
```

If `--ff-only` is rejected (non-fast-forward), STOP and report — the folder has diverged; do not
force anything.

### Step 3b — Install dependencies (before migrations and the server)

Two independent triggers. Run the drift check **always**; it is cheap and it is the one that
catches the real-world case, where the dependency was merged in some earlier pull and never
installed here. There is exactly ONE manifest in this repo — the root `package.json`.

**Trigger A — the manifest changed in this pull:**

```bash
git diff --name-only "$OLD" HEAD -- package.json package-lock.json
```

**Trigger B — installed packages have drifted from the manifest:**

```bash
cd "$ROOT" && node -e '
const fs = require("fs");
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
const missing = deps.filter(d => !fs.existsSync("node_modules/" + d + "/package.json"));
console.log(missing.length ? "MISSING: " + missing.join(" ") : "deps OK");
'
```

If either trigger fires, reinstall at the root:

```bash
lsof -ti :5190 | xargs kill -9 2>/dev/null   # npm ci deletes node_modules under Vite's feet
cd "$ROOT" && npm ci
```

Rules:

- **`npm ci`, never `npm install`.** `npm ci` installs exactly the lockfile and never rewrites
  it, so the sacred main folder stays clean — `npm install` can rewrite `package-lock.json` and
  leave the tree dirty, which the safety rules above forbid.
- Reinstalling means the dev server must be down; Step 5 restarts it, so killing 5190 here costs
  nothing.
- `npm ci` takes a minute or two. If neither trigger fires, skip it entirely — do not reinstall
  "just in case".
- If `npm ci` fails, STOP and report. Do not delete `node_modules` by hand and do not fall back
  to `npm install`.

Then re-run the drift check to confirm `deps OK` before moving on.

### Step 3c — Regenerate Worker types if the runtime config changed

```bash
git diff --name-only "$OLD" HEAD -- wrangler.toml .dev.vars.example
```

- `wrangler.toml` changed → `cd "$ROOT" && npm run types` (regenerates
  `worker-configuration.d.ts`; without it `npm run typecheck` may fail on new bindings).
- `.dev.vars.example` changed → **diff it against the local `.dev.vars`** and tell the user which
  new variables they must add by hand (`.dev.vars` is gitignored; a missing secret makes the
  Worker fail at request time, not at boot). Do not invent values.

### Step 4 — Apply new migrations (never reset)

```bash
npx supabase migration up
```

Idempotent — prints `{"applied":[],"message":"Migrations applied"}` (or "Local database is up to
date") if nothing is pending; `Skipping migration .gitkeep...` is expected while the folder holds
only the placeholder. `NOTICE ... already exists, skipping` lines are harmless (another worktree applied the DDL to the shared local DB;
this just records the version). If it errors, STOP and report — do **not** reach for `db reset`.

If Supabase is not running (`connection refused` on 54622), start it first: `npx supabase start`.

### Step 5 — Restart the reference dev server

Only if commits were pulled, dependencies were installed, types were regenerated, or migrations
applied. Server (`server/`, `worker/`) or migration changes need a real Worker restart (Vite HMR
alone is not enough). Frontend-only pulls still benefit from a clean start, and a restart is
always safe. ONE process hosts both halves:

```bash
lsof -ti :5190 | xargs kill -9 2>/dev/null; echo "killed 5190"
cd "$ROOT" && nohup npx vite --port 5190 > /tmp/jimmy-dev.log 2>&1 &
```

Verify both halves respond (retry while it boots — do not use foreground `sleep`):

```bash
curl -s -o /dev/null -w "SPA    /            -> %{http_code}\n" --retry 20 --retry-delay 1 --retry-connrefused --retry-all-errors --max-time 5 http://127.0.0.1:5190/
curl -s -o /dev/null -w "Worker /api/health  -> %{http_code}\n" --retry 20 --retry-delay 1 --retry-connrefused --retry-all-errors --max-time 5 http://127.0.0.1:5190/api/health
```

Expected: **200** and **200**. Also glance at `/tmp/jimmy-dev.log` for errors.

A 200 on `/` only proves Vite booted — it does not prove the app's modules compile. Spot-check
the import chain and the log too:

```bash
for f in /src/main.tsx /src/App.tsx; do
  printf "%-20s %s\n" "$f" "$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:5190$f")"
done
grep -iE "error|failed to resolve" /tmp/jimmy-dev.log | head
```

Both must be **200** and the grep must be empty. A 500 with `Failed to resolve import` means
Step 3b was skipped or incomplete — go back to it, do not report the sync as done.

### Step 6 — Report

Tell the user, in Swedish, concisely:
- how many commits were pulled (list them with `git log --oneline "$OLD"..HEAD`),
- whether dependencies were reinstalled (or "inga nya beroenden"),
- whether Worker types were regenerated / which `.dev.vars` keys are missing (or nothing),
- which migrations were applied (or "inga nya"),
- server status (SPA ✓ / Worker `/api/health` ✓ / modulerna kompilerar ✓),
- **"Ladda om 127.0.0.1:5190 så ser du allt."** — after an `npm ci` add: gärna hård omladdning
  (cmd+shift+R), webbläsaren kan ha cachat 500-svaren.

If Step 2 stopped on genuine un-merged work, report that instead and do not claim the sync is
done.

## Notes

- This is the inverse of `deploy-to-production`. `/sync-local` = origin/main → your machine.
  Deploy = your machine → live.
- It does NOT build (`vite build`) — local dev needs no build; Vite serves `.tsx` directly and
  the Worker runs from source inside the Vite plugin.
- **Install before restart** — a Vite/workerd started against an incomplete `node_modules` caches
  the failure and has to be restarted again anyway (keyholder learned this on 2026-07-31 when four
  merged i18n packages had never been `npm ci`'d in the main folder and every module served 500).
- If the user runs this from a feature-branch worktree by mistake, Step 0 stops it. That folder
  gets fresh code by merging/rebasing its branch, not by pulling `main`.
