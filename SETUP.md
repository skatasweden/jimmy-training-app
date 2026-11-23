# Setup Guide — Jimmy Training App

From an empty folder to a running local stack. Steps 1–7 are the one-time **bootstrap** (Phase 1
slice 0 in `docs/ROADMAP.md`) that scaffolds the repo in keyholder's shape; steps 8–10 are what
every machine does afterwards. Nothing here has been run yet — the first session that executes
slice 0 ticks the boxes and corrects any command that turned out wrong.

## Prerequisites

- Node.js 20+ (nvm), npm
- Docker Desktop (Supabase local)
- Supabase CLI via `npx supabase` (pin the version in CI later)
- `gh` CLI, authenticated
- Ports free: **54620–54629** (Supabase), **5190** (the dev server — SPA + Worker on one port).
  keyholder's stack (54520–54529 / 3006 / 5174) can run at the same time — no overlap by design.
- A Cloudflare account (free tier is enough until slice 9) — only needed for `wrangler login`
  when staging/prod exist; local dev is offline.

## 1. Repo skeleton (bootstrap)

```
package.json          ONE package root: hono, @supabase/supabase-js, jose, react, vite, wrangler,
                      @cloudflare/vite-plugin, @cloudflare/vitest-pool-workers, @cloudflare/workers-types,
                      vitest, tailwind…; scripts: dev, build, typecheck, test, test:app, deploy, deploy:staging
wrangler.toml         ONE runtime config: name "finsksisu-app", main = "worker/src/index.ts",
                      compatibility_flags ["nodejs_compat"], [assets] not_found_handling = "single-page-application"
                      + run_worker_first = ["/api/*", "/public/*", "/.well-known/*"], [observability], [env.staging], secrets as comments
worker-configuration.d.ts   generated: `npm run types` (= wrangler types --include-runtime=false; Env from wrangler.toml + .dev.vars) — committed
vite.config.ts        root: "app", plugins [react(), cloudflare()], inspectorPort off unless VITE_INSPECTOR_PORT
tsconfig.json         include ["server","worker","tests"], types ["@cloudflare/workers-types"], NO @types/node, noEmit
vitest.config.ts      defineWorkersConfig — tests/** run INSIDE workerd against local Supabase (.dev.vars)
vitest.security.config.ts   the tests/security subset (CI security-unit), same pool
app/                  index.html, src/, tsconfig.json (DOM + jsx, noEmit), vitest.config.ts (jsdom), .env
worker/src/index.ts   THE entry: buildApp(env) → AppConfig → mountRoutes(); export default { fetch }
server/               mountRoutes.ts (THE route list), config.ts (AppConfig), middleware/, <domain>/
supabase/             config.toml + migrations/
tests/                unit, db, integration, security, helpers
.github/workflows/ci.yml
```

Package name: `jimmy-training-app`. **One package root → one `npm install`.** No `server/package.json`,
no `worker/package.json`, no `app/package.json`. Design and rationale: `docs/RUNTIME-PARITY.md`.

## 2. Supabase local config

`npx supabase init` (creates `supabase/config.toml`), then set:

```toml
project_id = "jimmy-training"

[api]      port = 54621
[db]       port = 54622
           shadow_port = 54620
[db.pooler] port = 54629
[studio]   port = 54623
[inbucket] port = 54624
[analytics] port = 54627

[auth]
site_url = "http://127.0.0.1:5190"
additional_redirect_urls = ["http://127.0.0.1:5190", "http://localhost:5190"]

[auth.email]
enable_confirmations = true
otp_length = 8            # never hardcode this in the UI
```

`additional_redirect_urls` also carries the parallel-session port pool (`http://127.0.0.1:5195`,
`5196`, `5197` — CLAUDE.md "Parallel Sessions & Worktree Isolation") so a worktree session's login/
signup/reset-password redirect works against the same local Supabase without editing
`config.toml` per session.

`npx supabase start` → note the `anon key` / `service_role key` (deterministic per config).

## 3. Environment files (gitignored)

```bash
# Server-side (Worker) values — read by wrangler, the Vite plugin AND vitest-pool-workers.
# Keep 127.0.0.1: the auth middleware grants the service-role bearer bypass only for a local URL.
cat > .dev.vars << 'EOF'
SUPABASE_URL=http://127.0.0.1:54621
SUPABASE_SERVICE_KEY=<service_role key>
PUBLIC_APP_URL=http://127.0.0.1:5190
RESEND_API_KEY=dev-unused
EOF

# Frontend-only values (Vite envDir = app/)
cat > app/.env << 'EOF'
VITE_SUPABASE_URL=http://127.0.0.1:54621
VITE_SUPABASE_ANON_KEY=<anon key>
EOF
```

There is **no root `.env`** and **no `VITE_API_PORT`**: the Worker runs inside the Vite dev server
on the same origin, so the frontend calls relative `/api/...`. Production values are set with
`wrangler secret put <NAME>` (and `--env staging`), never in a file.

## 4. Baseline migrations (slice 1)

Author per `supabase/MIGRATIONS.md` "Planned baseline"; apply with `npx supabase migration up`.

## 5. The dev server (one process = SPA + Worker in workerd)

```bash
npm run types                                            # = wrangler types --include-runtime=false; once, and after every wrangler.toml OR .dev.vars change
npm run dev                                              # = vite --port 5190: SPA (HMR) + /api/* + /public/* in workerd, ONE process
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:5190/            # 200 = SPA
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:5190/api/health  # 200 = Worker (workerd)
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:5190/api/organizations  # 401 = auth wall (fail-closed stub until slice 1)
npm run typecheck                                        # tsc -p . (server/worker/tests, workers-types) + tsc -p app — 0 errors
npm run check:node-guard                                 # negative control: a node:fs import MUST fail tsc -p .
npm test                                                 # tests/** inside workerd (reads wrangler.toml + .dev.vars)
npm run test:security                                    # the tests/security subset (CI security-unit)
npm run test:app && npm run lint:locales                 # app tests (jsdom) + canonical locale JSON
npm run build && npx wrangler deploy --dry-run --config dist/finsksisu_app/wrangler.json   # bundles + validates
```

**Measured in slice 0 (2026-08-17) — the invocations that turned out to differ from the plan:**

- `wrangler types` reads **`.dev.vars`** to type the secrets in `Env`, so `.dev.vars` must exist
  BEFORE `npm run types` (§3 before §5). `--include-runtime=false` keeps the runtime types coming
  from `@cloudflare/workers-types` (root `tsconfig.json` `types`), which is what makes a
  `node:*` import a type error.
- `vite build` writes `dist/client/` (assets, incl. `_headers`) and **`dist/finsksisu_app/`**
  (underscore — the plugin sanitises the name) with the flattened `wrangler.json`; the plugin's
  redirect file lands under `app/.wrangler/deploy/` (Vite root), so `wrangler deploy` from the repo
  root MUST be given `--config dist/finsksisu_app/wrangler.json`. `CLOUDFLARE_ENV=staging vite build
  --mode staging` produces the staging flavour (`finsksisu-app-staging`, `routes: []`).
- Server tests use the vitest-4 API of the pool: `plugins: [cloudflareTest({ wrangler: { configPath }
  })]` in `vitest.config.ts` (not `defineWorkersConfig`); `cloudflare:test` types come from
  `@cloudflare/vitest-pool-workers/types` in the root `tsconfig.json`.
- The negative guard is a script, not a test that must be edited by hand:
  `scripts/check-node-guard.sh` drops a `node:fs` import into `tests/unit/`, asserts `tsc -p .`
  fails, and cleans up. CI's `tsc (server+worker)` job runs it on every PR.

## 6. GitHub

**Done 2026-08-17:** `https://github.com/skatasweden/jimmy-training-app` (private, default
branch `main`, initial commit `1abba73`) with the `protect-main` ruleset (require PR, block
force-push + deletion, no bypass actors). The blocking status-check contexts from
`docs/WORKFLOW.md` §3 are added to the ruleset the moment `.github/workflows/ci.yml` lands
(slice 0) — MC1 in `PENDING-SECURITY-REVIEW.md`. Recipe, for a re-create:

```bash
gh repo create <owner>/jimmy-training-app --private --source . --push
gh api -X POST repos/<owner>/jimmy-training-app/rulesets --input .github/protect-main.ruleset.json
```

## 7. Claude Code guardrails (personal, NOT committed)

```bash
cat > .claude/settings.local.json << 'EOF'
{
  "permissions": {
    "allow": [
      "Bash(npx supabase:*)",
      "Bash(npx vite:*)",
      "Bash(npx vitest:*)",
      "Bash(npx wrangler types:*)",
      "Bash(npx wrangler deploy --dry-run:*)",
      "Bash(git add:*)",
      "Bash(git commit -m ':*)"
    ],
    "deny": [
      "Bash(*supabase db reset --linked*)",
      "Bash(*supabase stop*--no-backup*)",
      "Bash(*supabase db push*)",
      "Bash(*wrangler secret*)"
    ]
  }
}
EOF
echo '.claude/settings.local.json' >> .git/info/exclude
```

Add `"Bash(*supabase db reset*)"` to `deny` the day a protected local seed exists (see
`supabase/MIGRATIONS.md`). `db push` and `wrangler secret` stay denied until the
`deploy-to-production` skill exists and is the only sanctioned path. The day staging/prod exist
(slice 9), also deny `Bash(*wrangler deploy*)` (deny beats allow, so drop the `--dry-run` allow
too — CI's `build` job covers the dry run from then on).

## 8. Daily start (every machine, every session)

```bash
git checkout main && git pull            # in the user's folder; Claude sessions use worktrees
npm install                              # only if the (single) lockfile changed
npx supabase start                       # if not running
npx supabase migration up
npm run types                            # only if wrangler.toml or .dev.vars changed
# restart the dev server on 5190 as in CLAUDE.md "After Making Changes"
```

## 9. First login

Sign up at http://127.0.0.1:5190/signup → the confirmation/OTP mail is in Mailpit at
http://127.0.0.1:54624 → confirm → create an organization → you are `owner`.

## 10. Troubleshooting (inherited)

- `ECONNREFUSED 127.0.0.1:54621` → Supabase not started, or another project's config took the
  port. `npx supabase status`.
- Frontend 500 on every module / "Failed to resolve import" → dependencies changed on main; `npm
  install` at the root, restart the dev server.
- Phantom `Cannot find name` type errors → `rm -f app/tsconfig.tsbuildinfo tsconfig.tsbuildinfo`
  before "fixing" code.
- `.js` files appearing next to `.ts`/`.tsx` → someone ran a bare `npx tsc`; delete them
  (`find app/src server worker tests -name '*.js' -delete`) — they shadow the sources.
- `/api/*` answers 404 or the SPA's `index.html` → the Cloudflare plugin did not start the Worker
  (bad `wrangler.toml`, missing `.dev.vars`) — read the Vite log; never "fix" it with a proxy.
- Worker fails on `node:*` / a native module → that is the guard working; the code is not
  workerd-compatible (`CLAUDE.md` "Runtime").
- Inspector port collision between sessions → the inspector is off by default; only set
  `VITE_INSPECTOR_PORT` when you are actually debugging.
- Local Realtime not delivering `postgres_changes` to a logged-in JWT is a known local-stack
  quirk in keyholder (works in prod) — don't debug it for hours.
