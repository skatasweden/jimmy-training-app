# Workflow — git, worktrees, PRs, CI, deploy

Same flow as keyholder (its `CLAUDE.md` "GitHub & CI" + `docs/TEAM-WORKFLOW.md`), condensed. The
point of copying it verbatim in spirit: a session that knows how keyholder ships knows how this
project ships.

---

## 1. Mental model

- `main` is always deployable and always what the user's primary folder shows on :5190 (one dev
  server = SPA + Worker in workerd, `docs/RUNTIME-PARITY.md`).
- Every change is a short-lived `work/<kebab-label>` branch → PR → green blocking CI → merge →
  branch deleted.
- Claude sessions work in **their own git worktree** (`../jt-<label>`), never in the user's folder
  (CLAUDE.md "Parallel Sessions & Worktree Isolation").
- Announce what you're working on (one line), keep branches small, rebase daily if a branch lives
  longer than a day.

## 2. The standard loop

```bash
# 0. (Claude) own worktree off fresh origin/main
git fetch origin
git worktree add ../jt-<label> -b work/<label> origin/main
cd ../jt-<label>

# 1. Do the work. Verify in the browser on the worktree's port (pool in CLAUDE.md):
#    npx vite --port 5195   (SPA + Worker in workerd, one origin)

# 2. Commit — conventional commits, stage only what belongs
git status
git add <files>
git commit -m "feat(program): weekly grid editor"

# 3. Push + PR
git push -u origin work/<label>
gh pr create --base main --fill      # or a written title/body

# 4. Wait for the BLOCKING checks (advisory jobs may be red by design)
gh pr checks <nr> --watch

# 5. Merge + clean up
gh pr merge <nr> --merge --delete-branch
cd .. && git worktree remove jt-<label> && git branch -D work/<label>

# 6. Sync the user's folder: run the `sync-local` skill (/sync-local) in the primary folder — it does
#    git pull --ff-only, npm ci if the lockfile changed, npx supabase migration up, npm run types if
#    wrangler.toml changed, and restarts the dev server on 5190, with safety gates for un-merged work.
```

Commit messages end with `Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>` when Claude
authored them.

## 3. CI (`.github/workflows/ci.yml`) — create in slice 0

Copy keyholder's workflow structure; the checks to declare from day one:

| Job | Blocking? | What |
|---|---|---|
| `tsc (app)` | **BLOCKING** | `npx tsc --noEmit -p app` |
| `tsc (server+worker)` | **BLOCKING** | `npx tsc --noEmit -p .` — `server/`, `worker/`, `tests/` against `@cloudflare/workers-types`, no `@types/node` (a Node-only import fails here). keyholder runs this advisory with hundreds of errors — this repo starts at 0 and stays there |
| `build` | **BLOCKING** | `npx vite build` (prod AND staging flavours) + `npx wrangler deploy --dry-run --config dist/finsksisu_app/wrangler.json` — bundles the SPA + the Worker for workerd, validates the flattened config, and asserts staging carries NO routes; a module that cannot bundle for Workers cannot merge |
| `vitest (app)` | **BLOCKING** | app unit tests, jsdom (locale parity/dup tests live here) |
| `vitest (server)` | **BLOCKING** | `npx vitest run` — `tests/**` **inside workerd** (`@cloudflare/vitest-pool-workers`) against a booted local Supabase |
| `security-unit` | **BLOCKING** | `vitest -c vitest.security.config.ts` — cross-org + athlete-scope + gate regression tests, same pool |
| `duplicate-migration` | **BLOCKING** | no two migrations share a timestamp |
| `supabase db lint` | **BLOCKING** | `--fail-on error` on a booted local stack |
| `changes` | — | docs-only detector: PR diff is nothing but `*.md` → expensive blocking jobs skip their steps and report green in ~20 s. Blocking jobs always RUN (only steps are conditional); every error path resolves to full CI; filter is literally `**.md` |

There is **no `route-sync` job** — there is one route list (`server/mountRoutes.ts`) and one entry,
so there is nothing to diff. Never add advisory (`continue-on-error`) type/test jobs: this repo has
no debt baseline, so everything starts and stays blocking.

Hardening carried over: pin every action to a full commit SHA, `permissions: contents: read`,
pin the Supabase CLI and wrangler versions, `db lint --fail-on error`.

**Ruleset `protect-main`** (repo admin, MC1 in the security hub): require PR, require the eight
blocking contexts above, block force-push and deletion, **no bypass actors**. Direct pushes to
main (docs included) are rejected mechanically.

## 4. Lanes

- **PR lane (default):** everything. Anything touching `supabase/migrations/`, `server/`,
  `worker/`, `wrangler.toml`, auth, tenant, athlete data, `app/src/locales/` ALWAYS takes it.
- **Fast lane:** frontend-only presentation under `app/**` (not locales), no new API call / hook
  / query key / auth check, `npm run typecheck` green → PR, merge as soon as checks are green, no
  extra review pass. Still a PR.
- **Docs-only:** `*.md` only → PR, ~20 s CI via the `changes` short-circuit. One command:
  the `push-ultra-fast` skill (`/push-ultra-fast`) — gate, branch, PR, wait, merge, sync.

## 5. Reading CI

- Blocking red = fix before merging. Never merge past it, even if GitHub would let you.
- Pushing a new commit cancels the in-flight run — a "cancelled" check on an older commit is normal.
- No automatic AI review on PRs. Review = CI + a human + local AI review of the diff before push.

## 6. Security in the flow

- Anything touching auth, tenant, migration, RLS, athlete data, uploads, `/api/v1` gets a row in
  `PENDING-SECURITY-REVIEW.md` **when the PR opens**, and the gate checklist (G1–G9) in the PR body.
- Never `main` while that row is `Waiting`/`In progress` for those categories.

## 7. Deploy

None until slice 9. When it happens: create `.claude/skills/deploy-to-production/SKILL.md` by
copying keyholder's and adapting — **minus Pages, minus the two-entry/route-sync checks** — to
this shape (`docs/RUNTIME-PARITY.md` §2.4):

1. migration-pitfall scan (`extensions.` schema, ordering) → `supabase db push` to prod
2. from a clean worktree of `origin/main`: `CLOUDFLARE_ENV=staging npx vite build` (SPA + Worker; the Vite plugin selects the env at BUILD time)
3. `npx wrangler deploy --config dist/finsksisu_app/wrangler.json --tag $SHA` (the staging flavour was baked in at build time) → smoke tests against the staging `workers.dev` URL + Supabase
   branch
4. `npx vite build` + `npx wrangler deploy --config dist/finsksisu_app/wrangler.json --tag $SHA` from the **same commit** → prod smoke tests (`/`, `/api/health`, one authed
   route) → verify + record

After that every deploy goes through the skill; never `wrangler deploy` / `db push` ad hoc. There
is no auto-deploy-on-merge for the frontend (it is part of the Worker artifact) — every deploy is
the skill, and it is one deploy, not three.

## 8. Second machine / teammate

Same as keyholder's `docs/TEAM-WORKFLOW.md`: Node 20 via nvm, Docker Desktop, gh CLI, clone
INSIDE the Linux filesystem on WSL2, **one** `npm install` at the root, recreate `.dev.vars` +
`app/.env` and the `.claude/settings.local.json` deny rules from `SETUP.md`, first login via
Mailpit on :54624. Single-session machines may work directly in the clone on `work/*` branches.
