---
name: deploy-to-production
description: Deploy local changes to production for finsksisu.app — Supabase migrations, then the ONE Cloudflare Worker (API + SPA) via staging first. Use this skill whenever the user wants to deploy, push to production, migrate to live, sync changes, go live, or ship. Also use it when the user mentions deploying database changes, updating the API, or publishing the frontend. Even partial deploys ("just push the migrations", "redeploy the worker") should use this skill for the verification steps. Also use it for the FIRST deploy (bootstrap section), for staging, and for any change to production secrets or Supabase auth config.
---

# Deploy to Production — Jimmy Training App (finsksisu.app)

> **Decision 2026-08-17 (`docs/RUNTIME-PARITY.md`):** this project runs as **ONE Cloudflare Worker**
> (`finsksisu-app`) that serves the API (`/api/*`, `/public/*`) and the React SPA (Workers Static
> Assets) on one origin, from ONE `wrangler.toml` at the repo root, with a `[env.staging]` mirror.
> No Cloudflare Pages, no separate API host, no CORS, no Node server. Every deploy is therefore
> **one artifact**: migrations → staging → prod. This is the one place the project departs from
> keyholder; everything else in this skill is keyholder's deploy discipline, adapted.

This skill is the sibling of keyholder's `deploy-to-production` (`redovisnings-core-functions`).
Same sequence, same verification habits, same hard-won traps — minus keyholder's machinery this
project does not have (Pages, email worker, queues, CAPTCHA, public Pages Functions). Add those
sections back only when the feature exists in this repo.

The production stack:
- **Database**: Supabase project `Jimmy-Training-app`, ref **`vttihgjpwlotrjwrxrfo`**
  (`https://vttihgjpwlotrjwrxrfo.supabase.co`, EU/Frankfurt `eu-central-1` — decided 2026-08-17,
  org `dfkhsppeeoczanuvjadq` "Skata Sweden" — the same org and plan (`pro`) as keyholder)
- **Staging database**: a Supabase **preview branch** of the same project (name `staging`, built
  from the same `supabase/migrations/`) — bootstrap step A
- **App + API**: Cloudflare Worker **`finsksisu-app`** — `https://finsksisu.app` +
  `https://www.finsksisu.app` (custom domains, `wrangler.toml`); staging =
  `[env.staging]` on `https://finsksisu-app-staging.erikwennbergare.workers.dev`
- **Cloudflare account**: `45af2311a70027564480297f7f36250f` (Erik's, shared with keyholder);
  zone `finsksisu.app` = `0e14c9362a38279ba0d8280f85b4ef41`
- **GitHub**: `skatasweden/jimmy-training-app`, default branch `main`, ruleset `protect-main`

> **Status:** LIVE since 2026-08-17 — first deploy tag `e9958f0` (start page + `/api/health`), all
> bootstrap boxes below ticked and verified. Staging URL: `https://finsksisu-app-staging.erikwennbergare.workers.dev`.
> Never write "deployed" into a doc from memory — read the `Tag:` back.

## Before You Start

Read the current state so you know what actually needs deploying:

```bash
# 1. What's changed locally?
git status && git log --oneline -5

# 2. Which Supabase project is linked?
cat supabase/.temp/project-ref
# Must be: vttihgjpwlotrjwrxrfo
# If wrong/missing: npx supabase link --project-ref vttihgjpwlotrjwrxrfo --yes

# 3. Are there pending migrations? (see the ORDER warning in Step 1 — --dry-run hits the same wall)
# ⛔ The Supabase CLI (measured 2026-11-24) targets the LOCAL stack (127.0.0.1:54622) by default —
# without --remote these read the local ledger and say nothing about prod. See "Supabase CLI flags".
npx supabase migration list --remote 2>&1
npx supabase db push --remote --dry-run 2>&1

# 4. CI gate — latest CI run on main must be green before deploying
gh run list --workflow CI --branch main --limit 1
# Conclusion must be "success". If red: stop and fix main first. Only proceed past a red gate
# if the user explicitly authorizes an emergency deploy — never silently.

# 5. Collision check — who deployed last, and from which commit? (prod AND staging)
npx wrangler deployments list --name finsksisu-app 2>&1 | grep -E "Created:|Author:|Version\(s\)|Tag:" | tail -8
npx wrangler deployments list --name finsksisu-app-staging 2>&1 | grep -E "Created:|Author:|Tag:" | tail -4
# If the live version carries a tag you do not recognise or a different Author:, someone else
# deployed since you last looked — reconcile against PENDING-SECURITY-REVIEW.md first.
```

Deciding what to deploy is done **per diff, never per habit**: `supabase/migrations/**` needs a
`db push`; anything under `app/`, `server/`, `worker/`, `wrangler.toml`, `vite.config.ts` or a
lockfile makes the Worker stale (it is ONE artifact — there is no "frontend-only" deploy).
Docs-only drift needs nothing. If nothing changed in an area, skip it — but **always** run the
verification steps at the end.

### Build and deploy from a clean worktree — MANDATORY

The user edits source live while deploys run. Never build or deploy from the working directory —
uncommitted WIP would ship. Create an isolated worktree of `origin/main` and run Step 2 from there:

```bash
git fetch origin main
git worktree add /tmp/finsksisu-deploy origin/main
# ⛔ MANDATORY — copy the gitignored build-time env files into the worktree. A worktree does NOT
# have them, `vite build` succeeds silently without them, and the SPA then throws
# "VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY must be set" on every page load
# (INCIDENT 2026-08-24: prod down after the b27bbf0 deploy was built in a worktree without them).
# The copy is SELF-VERIFYING: prove each file landed AND carries the right project before building.
# If either file is missing on this machine, regenerate it (`npx supabase projects api-keys` /
# `npx supabase branches get staging -o json` — see "Credentials"); NEVER build without both.
cp app/.env.production app/.env.staging /tmp/finsksisu-deploy/app/
grep -q "vttihgjpwlotrjwrxrfo"  /tmp/finsksisu-deploy/app/.env.production || { echo "FAIL: .env.production missing or wrong project — stop"; false; }
grep -q "oharxgwazczhxfaidbia"  /tmp/finsksisu-deploy/app/.env.staging    || { echo "FAIL: .env.staging missing or wrong branch — stop"; false; }
# ... run Step 2 from /tmp/finsksisu-deploy ...
git worktree remove /tmp/finsksisu-deploy      # once the deploy is verified
```

Migrations are different: `supabase db push` runs from the main working directory (the worktree
has no `supabase/.temp` link state) and pushes whatever is in `supabase/migrations/` —
**committed or not**. Before Step 1, confirm `git status supabase/migrations/` shows only files
that are meant to deploy; stash anything else.

---

## Step 1: Database Migrations — staging branch first, then production

Database goes first because the Worker depends on the schema. Read `supabase/MIGRATIONS.md`:
once the first migration has shipped to prod, **every schema change is a new forward migration**;
editing an applied file is banned, and `supabase db reset --linked` is banned forever (athlete
training history is personal data and the athlete's record).

### Known issues to check before pushing

Real issues that broke keyholder deployments. Check every migration about to ship:

1. **`gen_random_bytes()` / `pgcrypto`** — hosted Supabase installs extensions in the
   `extensions` schema: `extensions.gen_random_bytes(32)`, and
   `CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;` before first use.
2. **Other extension functions** (`digest()`, `hmac()`, …) — same prefix. Prefer
   `gen_random_uuid()` (core, no prefix) over `uuid_generate_v4()`.
3. **`CREATE EXTENSION` without schema** — always `WITH SCHEMA extensions`.
4. **Search path** — every function pins `SET search_path = public, pg_temp` (CLAUDE.md lint
   rule); add `extensions` or schema-qualify if it calls extension functions.
5. **Lint parity** — CI runs `supabase db lint --fail-on error` on a booted local stack; a
   migration that relies on local-only state (a manual role, an ad-hoc GUC) fails on prod.
   Extensions, GUCs and triggers are enabled BY MIGRATION only.

### 1a. Staging branch

The staging Worker points at the Supabase preview branch `staging`. Apply the pending migrations
there first, then smoke-test in Step 2 before prod ever sees them:

```bash
npx supabase branches list 2>&1                       # branch "staging" must exist (bootstrap A)
# MEASURED 2026-08-19: use the POOLER url (`POSTGRES_URL`, aws-0-eu-central-1.pooler.supabase.com:6543).
# `POSTGRES_URL_NON_POOLING` (db.<ref>.supabase.co) is IPv6-only and does NOT resolve from Erik's
# network → "LegacyDbConnectError … getaddrinfo ENOTFOUND".
STAGING_DB_URL=$(npx supabase branches get staging -o json 2>/dev/null \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['POSTGRES_URL'])")
npx supabase db push --db-url "$STAGING_DB_URL" --yes 2>&1   # --db-url is deprecated; --remote=<db-url> is its successor
```
(A preview branch also picks up migrations automatically if the Supabase GitHub integration is
enabled; until it is, push by `--db-url`. If the branch drifted beyond repair, delete and recreate
it — it is disposable; prod is not.) The prod push (1b) needs the project link (`supabase/.temp`);
when deploying from the clean worktree, run `npx supabase link --project-ref vttihgjpwlotrjwrxrfo --yes`
inside it first (2026-08-19: this is how slices 3–4 shipped without pulling the user's main folder).

### 1b. Production

```bash
npx supabase db push --remote --yes 2>&1
```

The output must name the target: `Apply N migrations on project Jimmy-Training-app
(vttihgjpwlotrjwrxrfo) · production`. If it says `Target: local stack` or `Local database is up to
date`, `--remote` is missing and NOTHING reached prod.

#### Supabase CLI flags (measured 2026-11-24, PR #88 deploy)

- **`--remote` is mandatory** for the linked project: `db push`, `migration list` and `--dry-run`
  default to the local Docker stack. A bare `db push` "succeeds" against local and is a silent
  no-op for prod.
- **`--yes` is mandatory** for any hosted write from an agent: without it the CLI stops with
  `HostedMutationConsentRequiredError` ("This run can't ask because it is running in agent mode.
  Nothing was changed."). Piping `echo "y" |` no longer answers the prompt. Pass `--yes` only
  after Erik has approved the deploy — it is the consent the CLI would otherwise ask for.

#### ⛔ Check the ORDER, not just the count — a bare `db push` can be a total no-op

`db push` interleaves the local file list against the remote ledger. If any **missing** local
migration sorts **before** the remote's newest applied one, it fails before executing anything:

```
Found local migration files to be inserted before the last migration on remote database.
Rerun the command with --include-all flag to apply these migrations:
```

`--dry-run` hits the same wall, and the message reads like a broken project link. Diagnose with
`npx supabase migration list` (Local | Remote columns; gaps are visible). If a gap sorts before
the newest remote version: `npx supabase db push --remote --include-all --yes` — but **read what it
will apply first**; it ships *every* pending local migration.

If a migration fails partway through:
```sql
SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version DESC LIMIT 10;
```
Fix the failing migration, push again — already-applied ones are skipped.

### ⛔ When `db push` is not available — Management API / MCP

1. **`POST /v1/projects/{ref}/database/query` and the Supabase MCP `execute_sql` write NO
   ledger row.** Do what `db push` does — migration body **and** ledger insert in ONE transaction:
   ```sql
   BEGIN;
   -- ... the entire migration file, verbatim ...
   INSERT INTO supabase_migrations.schema_migrations (version, name)
   VALUES ('20260901120000', 'the_migration_name');
   COMMIT;
   ```
   Prefer MCP `execute_sql` over `apply_migration` (which stamps its own version). Then prove
   byte-fidelity — for a function compare `md5(prosrc)` local vs prod; for the whole deploy,
   `SELECT count(*), md5(string_agg(version, ',' ORDER BY version)) FROM
   supabase_migrations.schema_migrations;` must be identical in both databases.
2. **Never hand-feed SQL/base64 through an agent's context** — it corrupts silently. Use the
   GitHub raw URL + `window.name` route with a SHA-256 gate if SQL must reach the dashboard.
3. **Do not smoke-test a protection trigger by tripping it in prod.** The immutability trigger on
   `workout_sessions` / `set_logs` exempts `postgres` / `supabase_admin` — the roles MCP and the
   Studio SQL editor use — so the "probe" is a live write against athlete data. Verify from the
   catalog (`pg_trigger.tgenabled`); the firing proof lives in the local integration suite.

### Verify database state

```sql
SELECT 'organizations' AS tbl, count(*) FROM organizations
UNION ALL SELECT 'organization_memberships', count(*) FROM organization_memberships
UNION ALL SELECT 'exercises', count(*) FROM exercises
UNION ALL SELECT 'workout_sessions', count(*) FROM workout_sessions;
SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version DESC LIMIT 5;
```
(Extend the table list as slices land — one query that proves the schema is there.)

---

## Step 2: The Worker — build, staging, smoke, production

### How the build works (read once)

`vite.config.ts` (root `app/`) + `@cloudflare/vite-plugin` bundle **both** the SPA and the Worker.
`vite build` writes `dist/client/` (assets) and `dist/finsksisu_app/` (Worker bundle + a
**flattened `wrangler.json`** with `assets.directory` filled in). MEASURED 2026-08-17 (slice 0):
the plugin's redirect file lands at `app/.wrangler/deploy/config.json` (relative to the Vite root,
not the repo root), so a bare `wrangler deploy` from the repo root reads the SOURCE `wrangler.toml`
and fails with "assets … missing directory". **Always deploy the flattened output explicitly:**
`npx wrangler deploy --config dist/finsksisu_app/wrangler.json`. **The Cloudflare environment is
chosen at BUILD time** — `CLOUDFLARE_ENV=staging vite build --mode staging` flattens `[env.staging]`
into the output (name `finsksisu-app-staging`, `routes: []`, `workers_dev: true`);
`--env`/`CLOUDFLARE_ENV` at deploy time have no effect. So "promote the same build" means: **same
worktree HEAD, same source, two builds** — one with the staging config, one with the production
config. Never build prod from a different commit than the one that passed staging.

⚠️ **A green build proves NOTHING about baked env.** Vite inlines `VITE_*` values at build time
from `app/.env.production` / `app/.env.staging`; when they are absent the build still succeeds and
every curl smoke check still passes (nothing executes the JS) — only a browser hits the runtime
throw. That is exactly how the 2026-08-24 incident shipped through a fully green deploy. Hence the
three mandatory gates in this skill: the self-verifying env copy (above), the bundle grep before
each deploy (2a/2b), and the served-bundle grep after each deploy (2a smoke / Step 4).

### Secrets (only when they change — and once, at first deploy)

Both environments carry the same NAMES with different VALUES. Staging points at the preview
branch, never at prod. Run from the repo root (`wrangler.toml` lives there):

```bash
# Always pass --name explicitly so the target worker never depends on which environment was
# built last (the flattened output config is what deploys; secrets are per worker name).
# production
printf '%s' "https://vttihgjpwlotrjwrxrfo.supabase.co" | npx wrangler secret put SUPABASE_URL         --name finsksisu-app
printf '%s' "<SERVICE_ROLE_KEY>"                          | npx wrangler secret put SUPABASE_SERVICE_KEY --name finsksisu-app
printf '%s' "https://finsksisu.app"                       | npx wrangler secret put PUBLIC_APP_URL       --name finsksisu-app
# printf '%s' "<RESEND_API_KEY>"                          | npx wrangler secret put RESEND_API_KEY       --name finsksisu-app   # once Resend exists

# staging (values from `npx supabase branches get staging -o json`: branch API url + branch service key)
printf '%s' "<STAGING_BRANCH_API_URL>"      | npx wrangler secret put SUPABASE_URL         --name finsksisu-app-staging
printf '%s' "<STAGING_BRANCH_SERVICE_KEY>"  | npx wrangler secret put SUPABASE_SERVICE_KEY --name finsksisu-app-staging
printf '%s' "https://finsksisu-app-staging.erikwennbergare.workers.dev" | npx wrangler secret put PUBLIC_APP_URL --name finsksisu-app-staging
```

**Required secrets** (verify: `npx wrangler secret list --name finsksisu-app` and `--name finsksisu-app-staging`):
`SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `PUBLIC_APP_URL` (+ `RESEND_API_KEY` once invitations
send email). **`PUBLIC_APP_URL` must be `https://finsksisu.app` in prod** — it builds the
`/accept-invite` link; unset, the link renders as `undefined/accept-invite`.

Get the prod service-role key without pasting it through chat:
```bash
npx supabase projects api-keys --project-ref vttihgjpwlotrjwrxrfo -o json \
  | python3 -c "import json,sys; print(next(k['api_key'] for k in json.load(sys.stdin) if k['name']=='service_role'))" \
  | npx wrangler secret put SUPABASE_SERVICE_KEY --name finsksisu-app
```

The build-time frontend values come from **`app/.env.production`** (gitignored — see
"Credentials"): `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY` for prod. For a staging build the
SPA must talk to the branch: keep `app/.env.staging` (gitignored) with the branch's URL + anon key
and build with `--mode staging` (`CLOUDFLARE_ENV=staging npx vite build --mode staging`). Both
files are regenerated from `npx supabase projects api-keys` / `branches get`, never edited by hand.

### ⛔ Stamp every deploy with its commit — `--tag` is MANDATORY

A Worker version cannot be read back (no source download; `wrangler versions view` shows bindings
and secret NAMES only). Once deployed, "which commit is live?" has one honest answer: whatever the
deployer wrote down. keyholder lost two nights to untagged parallel deploys (2026-08-02,
2026-08-03). Never skip it, including for a "quick redeploy". The tag describes the **source**
(a short SHA), never the intent.

### 2a. Build + deploy STAGING, then smoke

```bash
cd /tmp/finsksisu-deploy
SHA=$(git rev-parse --short HEAD)
SUBJ=$(git log -1 --format=%s | cut -c1-60)
echo "deploying $SHA — $SUBJ"
npm ci

CLOUDFLARE_ENV=staging npx vite build --mode staging 2>&1
# The output wrangler.json must name the STAGING worker — check before deploying:
python3 -c "import json;c=json.load(open('dist/finsksisu_app/wrangler.json'));print(c['name'], c.get('routes'), c.get('workers_dev'))"
# MUST print: finsksisu-app-staging [] True   — a non-empty routes list here would take over
# finsksisu.app (routes are inheritable; [env.staging] sets routes = [] on purpose). Stop if not.
# ⛔ Baked-env check — the staging Supabase URL MUST be inside the client bundle. Zero hits =
# the env files were not copied into the worktree (incident 2026-08-24). Stop and fix, never deploy.
grep -rlc "oharxgwazczhxfaidbia" dist/client/assets/index-*.js || { echo "FAIL: staging env not baked into bundle"; false; }
npx wrangler deploy --config dist/finsksisu_app/wrangler.json --tag "$SHA" --message "$SHA — $SUBJ (staging)" 2>&1
```
(Measured 2026-08-17: `--config` on the flattened output is the deploy command; `--env staging` is
NOT used at deploy time — the environment was baked in at build time. CI's `build` job runs the same
two builds + dry-runs and asserts the names/routes above on every PR.)

Staging smoke (the branch DB is disposable, so this may create data):

```bash
STG=https://finsksisu-app-staging.erikwennbergare.workers.dev
curl -s -o /dev/null -w "SPA: %{http_code}\n"        "$STG/"
# ⛔ Served-bundle env check — the bundle staging actually SERVES must carry the branch ref
# (incident 2026-08-24: every status-code check below was green while the SPA was dead in browsers).
BUNDLE=$(curl -s "$STG/?cb=$(date +%s)" | grep -o 'assets/index[^"]*\.js' | head -1)
[ "$(curl -s "$STG/$BUNDLE?cb=$(date +%s)" | grep -c oharxgwazczhxfaidbia)" -ge 1 ] \
  || { echo "FAIL: served staging bundle $BUNDLE has no baked Supabase env — stop, do NOT deploy prod"; false; }
curl -s -o /dev/null -w "health: %{http_code}\n"     "$STG/api/health"
curl -s -o /dev/null -w "auth wall: %{http_code}\n"  "$STG/api/organizations"        # 401
curl -s -o /dev/null -w "service-role (expect 403): %{http_code}\n" "$STG/api/organizations" \
  -H "Authorization: Bearer <STAGING_SERVICE_KEY>"                                   # 403 (bypass is LOCAL-only)
# One authenticated round-trip: log in on $STG with a staging test user, copy the access_token
# from the network tab, then:
curl -s -o /dev/null -w "authed: %{http_code}\n" "$STG/api/organizations" -H "Authorization: Bearer <USER_JWT>"   # 200
```

All green → continue. Anything red → fix on a branch, merge, start over. **Never skip staging** to
save two minutes; it is the only place missing secrets/bindings and edge behaviour show up before
a real user does.

### 2b. Build + deploy PRODUCTION (same HEAD)

```bash
cd /tmp/finsksisu-deploy            # SAME worktree, SAME $SHA
npx vite build 2>&1                 # top-level (production) config
python3 -c "import json;c=json.load(open('dist/finsksisu_app/wrangler.json'));print(c['name'], len(c.get('routes') or []), c.get('workers_dev'))"
# MUST print: finsksisu-app 2 False
# ⛔ Baked-env check — the prod Supabase URL MUST be inside the client bundle (incident 2026-08-24).
grep -rlc "vttihgjpwlotrjwrxrfo" dist/client/assets/index-*.js || { echo "FAIL: prod env not baked into bundle"; false; }
npx wrangler deploy --config dist/finsksisu_app/wrangler.json --tag "$SHA" --message "$SHA — $SUBJ" 2>&1
```

`wrangler deploy` prints a **Version ID** (Cloudflare's own id) — record BOTH the version id and
the tag in the deploy note / `PENDING-SECURITY-REVIEW.md`. On the FIRST deploy wrangler also
creates the custom domains `finsksisu.app` + `www.finsksisu.app` (DNS records + certificates) —
confirm the output lists them.

### Verify

```bash
# 1. Read the stamp back — Tag: on the newest version must equal $SHA. `Tag: -` = untraceable.
npx wrangler deployments list --name finsksisu-app 2>&1 | grep -E "Created:|Author:|Version\(s\)|Tag:" | tail -8

# 2. Is prod behind main? Anything outside docs makes the ONE artifact stale.
LIVE_SHA=<Tag: value>
git fetch origin main -q
git diff --name-only "$LIVE_SHA"..origin/main | grep -vE '\.md$' || echo "prod is current — drift is docs only"
```

---

## Step 3: Supabase Auth & Config Verification

Catches configuration drift that silently breaks user flows. Run after every deployment. Needs
`SUPABASE_ACCESS_TOKEN` (personal; on Erik's Mac in the Keychain — "Credentials"). The Management
API is the only channel for auth config; MCP does not expose it. On a machine without the token
this step is **unrunnable, not skipped** — say so in the deploy report.

```bash
TOK=$(security find-generic-password -s "Supabase CLI" -w | sed 's/^go-keyring-base64://' | base64 -d)
curl -s "https://api.supabase.com/v1/projects/vttihgjpwlotrjwrxrfo/config/auth" \
  -H "Authorization: Bearer $TOK" | python3 -c "
import sys,json
d=json.load(sys.stdin)
checks = {
    'site_url': ('https://finsksisu.app', d.get('site_url')),
    'mailer_autoconfirm': (False, d.get('mailer_autoconfirm')),
    # Reauthentication gate on password change (keyholder AUTH-1): off = permanent account
    # takeover from a hijacked session. Set ON 2026-08-17 while the project was empty.
    'security_update_password_require_reauthentication': (True, d.get('security_update_password_require_reauthentication')),
    'mailer_secure_email_change_enabled': (True, d.get('mailer_secure_email_change_enabled')),
    # Local config.toml pins 8; the UI must never hardcode it, but local/prod must agree.
    'mailer_otp_length': (8, d.get('mailer_otp_length')),
    # Simple passwords (Erik, 2026-11-27): 6 = GoTrue's floor, no required characters, no HIBP.
    # Must match PASSWORD_MIN_LENGTH in app/src/lib/auth-errors.ts and config.toml.
    'password_min_length': (6, d.get('password_min_length')),
    'password_required_characters': (None, d.get('password_required_characters')),
}
ok = True
for k,(exp,act) in checks.items():
    s = 'OK' if act == exp else 'WRONG'; ok &= (s=='OK')
    print(f'{s}: {k} = {act} (expected: {exp})')
uri = d.get('uri_allow_list','')
if 'finsksisu.app' in uri: print('OK: uri_allow_list contains finsksisu.app')
else: print(f'WRONG: uri_allow_list = {uri}'); ok=False
# Custom SMTP: without it Supabase's built-in mailer only delivers to org members, 2/h —
# athletes cannot sign up. Required before the first real invitation (bootstrap E).
if d.get('smtp_host'): print(f\"OK: custom SMTP = {d.get('smtp_host')} sender={d.get('smtp_sender_name')}\")
else: print('WRONG: no custom SMTP — signup/invite mail only reaches Supabase org members (bootstrap E was done 2026-08-17; it has drifted)'); ok=False
# Swedish templates: hosted Supabase serves templates from the platform, not supabase/templates/.
for k in ('mailer_subjects_confirmation','mailer_subjects_recovery','mailer_subjects_reauthentication'):
    v = d.get(k) or ''
    print(('OK' if any(ch in v for ch in 'åäöÅÄÖ') or 'Bekräfta' in v or 'Återställ' in v else 'WARN')+f': {k} = {v!r}')
print('All auth config checks passed.' if ok else 'AUTH CONFIG DRIFT — fix before declaring the deploy done.')
"
```

Fixing drift — one named field at a time, `curl` only (the Management API rejects
`Python-urllib` with Cloudflare error 1010), JSON via `--data-binary @file`, and **read a fresh
`GET` before composing any PATCH** (a misspelled key is silently accepted and changes nothing):

```bash
curl -s -X PATCH "https://api.supabase.com/v1/projects/vttihgjpwlotrjwrxrfo/config/auth" \
  -H "Authorization: Bearer $TOK" -H "Content-Type: application/json" \
  --data-binary '{"site_url":"https://finsksisu.app","uri_allow_list":"https://finsksisu.app/**,https://*.finsksisu.app/**"}'
```

⛔ **Never run `supabase config push` against prod for auth config** — `config.toml` is the local
stack's config. Prod auth changes go through the Management API only.

**Order-of-operations traps inherited from keyholder** — both are one-boolean auth flags whose
blast radius is every user's ability to log in / change password; both were set ON THIS PROJECT
before any user existed, which is the only time the order does not matter:
- `security_update_password_require_reauthentication` — a frontend that supports the OTP step
  FIRST, then the Swedish reauthentication template, then the flag. Rollback = flag off.
- CAPTCHA (`security_captcha_enabled`) — OFF for this project. If it is ever turned on: provider
  MUST be `turnstile` in the same PATCH as the secret (the prod default is `hcaptcha`), a
  frontend that sends a token FIRST, `enabled: true` alone LAST, then prove `captcha_failed` from
  outside the app on `/token`, `/signup`, `/recover`.

---

## Step 4: End-to-End Smoke Test (production)

```bash
# 1. SPA loads on both hostnames
curl -s -o /dev/null -w "apex: %{http_code}\n" https://finsksisu.app/
curl -s -o /dev/null -w "www:  %{http_code}\n" https://www.finsksisu.app/

# 1b. ⛔ Served-bundle env check — the bundle prod actually SERVES must carry the prod project ref.
#     A 200 above proves nothing: on 2026-08-24 every check in this step was green while the SPA
#     threw "VITE_SUPABASE_URL … must be set" in every browser. This is the check that catches it.
BUNDLE=$(curl -s "https://finsksisu.app/?cb=$(date +%s)" | grep -o 'assets/index[^"]*\.js' | head -1)
[ "$(curl -s "https://finsksisu.app/$BUNDLE?cb=$(date +%s)" | grep -c vttihgjpwlotrjwrxrfo)" -ge 1 ] \
  || { echo "FAIL: served prod bundle $BUNDLE has no baked Supabase env — prod is DOWN for browsers; rollback or redeploy with env files NOW"; false; }

# 2. Worker health + auth wall
curl -s -o /dev/null -w "health: %{http_code}\n"    https://finsksisu.app/api/health          # 200
curl -s -o /dev/null -w "auth wall: %{http_code}\n" https://finsksisu.app/api/organizations   # 401

# 3. Service-role bearer is rejected in prod (403 = local-only bypass guard active).
#    A 200 here means the bypass leaked to production — a security bug; stop and fix.
curl -s -o /dev/null -w "service-role bearer (expect 403): %{http_code}\n" \
  https://finsksisu.app/api/organizations -H "Authorization: Bearer <SERVICE_ROLE_KEY>"

# 4. Security headers from app/public/_headers are live (Workers Static Assets honour _headers)
curl -sI https://finsksisu.app/ | grep -iE "x-frame-options|strict-transport|x-content-type"

# 5. Lazy-chunk availability (stale-chunk / SPA-fallback white-screen). A missing /assets/*.js is
#    served as index.html (text/html) by the SPA fallback, which breaks every lazy route.
#    ⚠️ Use a ?cb= cache-buster on EVERY probe (keyholder incident 2026-07-10: sweeping bare
#    /assets URLs right after a deploy cached text/html under an immutable one-year header).
#    Run from the deploy worktree so dist/ reflects what was deployed.
cd /tmp/finsksisu-deploy
CHUNKS=$( { grep -oE '/assets/[A-Za-z0-9_./-]+\.(js|css)' dist/client/index.html
            ls dist/client/assets/**/*.js 2>/dev/null | sed 's|^dist/client||'; } | sort -u )
n=$(printf '%s\n' "$CHUNKS" | grep -c .)
[ "$n" -ge 3 ] || echo "FAIL: only $n chunks found — the pattern no longer matches, re-measure before concluding"
echo "sweeping $n chunks"
printf '%s\n' "$CHUNKS" | while read c; do
  [ -z "$c" ] && continue
  ct=$(curl -sI --retry 4 --retry-delay 1 --retry-all-errors "https://finsksisu.app$c?cb=$(date +%s)" \
        | grep -i '^content-type:' | tr -d '\r' | awk '{print $2}')
  case "$ct" in
    application/javascript*|text/javascript*|text/css*) echo "OK   $c" ;;
    "") echo "?    $c (empty content-type — probably Cloudflare throttling, re-check singly)" ;;
    *) echo "FAIL $c -> '$ct' (SPA fallback — chunk missing in deployment)" ;;
  esac
done
# 5a. Negative control — the instrument must be able to fail
curl -s -o /dev/null -w "fake chunk (expect 404 or text/html fallback, NOT js): %{http_code} %{content_type}\n" \
  "https://finsksisu.app/assets/definitely-not-real.js?cb=$(date +%s)"

# 6. One authenticated round-trip: log in on finsksisu.app, copy the access_token from the
#    network tab (the service-role key cannot do this in prod, by design):
curl -s -o /dev/null -w "authed: %{http_code}\n" https://finsksisu.app/api/organizations -H "Authorization: Bearer <USER_JWT>"   # 200
```

All checks pass or the deploy is not done. Check 3 passes on **403**. A genuine `FAIL` on check
5 = a chunk is missing — redeploy and re-verify. An empty content-type is usually Cloudflare
throttling the loop — re-check that chunk with a single `curl -sI`.

**Zone-cache poisoning** (bare `/assets/*` serving text/html with `cf-cache-status: HIT`): purge
via the dashboard (zone finsksisu.app → Caching → Purge → Custom Purge → URL) or via the API with
a token that has `Zone.Cache Purge` (wrangler's OAuth token does not).

---

## Rollback

- **Database**: migrations can't be auto-rolled back. Write a new forward migration that reverts.
  **Never `supabase db reset --linked`** — banned project-wide.
- **Worker (prod)**: `npx wrangler rollback --name finsksisu-app` (pick the previous version — check
  its `Tag:`), or redeploy a known commit with `--tag`. Staging: `--name finsksisu-app-staging`.
- A rollback that crosses a migration boundary needs the reverting migration FIRST if the old
  code cannot read the new schema. Decide per diff.

---

## Quick Reference

| Target | Command | Verify |
|---|---|---|
| DB migrations (staging) | `npx supabase db push --db-url "$STAGING_DB_URL" --yes` | ledger tail on the branch |
| DB migrations (prod) | `npx supabase db push --remote --yes` (working dir; `git status supabase/migrations/` first; output must say `· production`) | ledger tail + health query |
| Env files → worktree | `cp app/.env.production app/.env.staging /tmp/finsksisu-deploy/app/` + grep each for its project ref | both greps hit — NEVER build without this |
| Worker staging | `CLOUDFLARE_ENV=staging npx vite build --mode staging && npx wrangler deploy --config dist/finsksisu_app/wrangler.json --tag "$SHA" --message "$SHA — $SUBJ (staging)"` | bundle grep (branch ref) before deploy; `$STG/`, served-bundle grep, `/api/health`, 401/403 |
| Worker prod | `npx vite build && npx wrangler deploy --config dist/finsksisu_app/wrangler.json --tag "$SHA" --message "$SHA — $SUBJ"` (same worktree HEAD) | bundle grep (prod ref) before deploy; Step 4 (incl. 1b served-bundle grep) + `Tag:` = `$SHA` |
| Auth config | Management API check (Step 3) | all OK |

## Credentials — what deploys need, and where they live on Erik's Mac

Every credential is **personal and per machine** — never in the repo, never in `.dev.vars`
committed, never shared. A second deployer is provisioned exactly like keyholder's
`docs/TEAM-WORKFLOW.md` §9 (own Cloudflare member invite + `wrangler login`; own Supabase org
invite + personal access token; own GitHub access).

| Credential | Used for | Where (Erik's Mac) | Status 2026-08-17 |
|---|---|---|---|
| Cloudflare — wrangler OAuth login (`erikwennbergare@gmail.com`, account `45af…250f`) | `wrangler deploy` (prod + staging), `wrangler secret put`, `deployments list`, custom-domain creation on deploy | `~/Library/Preferences/.wrangler/config/default.toml` (`oauth_token`, refreshed by wrangler); read it as `$CF_TOKEN` for raw API calls | ✅ logged in; scopes: workers/workers_routes/pages/queues write, zone read — **no DNS write, no cache purge** (not needed for the normal flow: custom domains create their own DNS) |
| Cloudflare — API token (optional, scoped) | DNS records outside the Worker's own domains (e.g. Resend SPF/DKIM/DMARC TXT records), cache purge | Keychain item `cloudflare-api-finsksisu` → `security find-generic-password -s cloudflare-api-finsksisu -w` | ⬜ not created — Erik creates it in the dashboard when Resend DNS or a purge is needed: Zone.DNS Edit + Zone.Cache Purge on zone finsksisu.app |
| Supabase — personal access token | `supabase link`/`db push`/`branches`, Management API (auth config, api-keys) | Keychain generic password **"Supabase CLI"** (go-keyring encoded: strip `go-keyring-base64:` and base64-decode) | ✅ present; project linked 2026-08-17 (`supabase/.temp/project-ref`) |
| Supabase — anon key (prod) | `app/.env.production` (build-time `VITE_SUPABASE_ANON_KEY`) | `npx supabase projects api-keys --project-ref vttihgjpwlotrjwrxrfo` | ✅ written 2026-08-17 (gitignored) |
| Supabase — service_role key (prod) | Worker secret `SUPABASE_SERVICE_KEY` only | same command; never in a file | ✅ set as Worker secret 2026-08-17 (bootstrap C) |
| Supabase — staging branch keys | `app/.env.staging` (anon) + `finsksisu-app-staging` secrets | `npx supabase branches get staging -o json` | ✅ 2026-08-17 |
| GitHub — `gh` CLI (`skatasweden`, scopes repo/workflow/read:org) | PRs, CI gate, rulesets, repo admin | `gh auth status` | ✅ logged in |
| Resend — API key + verified sending domain `finsksisu.app` (Resend team owned by `instagramskataerik@gmail.com`, a separate account) | invitation email (Worker `RESEND_API_KEY`) + Supabase custom SMTP | Keychain `resend-finsksisu` → Worker secret + Supabase auth config (`smtp_*`) | ✅ 2026-08-17: domain verified for sending, key in Keychain, Worker secret set, Supabase SMTP + Swedish templates live, test mail delivered (bootstrap E) |

Legacy JWT keys (`anon`/`service_role`) vs the new `sb_publishable_…`/`sb_secret_…` keys: both
exist on the project. This project uses the legacy pair for parity with keyholder's auth
middleware; switching later is a config change once the middleware accepts either.

---

## First deploy (bootstrap) — one-time provisioning checklist

Everything below is idempotent or reversible. Tick a box only after its verification line has
actually run. Update this section (and MC1/MC2 in `PENDING-SECURITY-REVIEW.md`) as boxes flip.

**A. Supabase — production project + staging branch**
- ✅ Prod project `vttihgjpwlotrjwrxrfo` exists (`eu-central-1`, created 2026-08-17), linked
  locally, auth config set 2026-08-17: `site_url`, `uri_allow_list`, reauth gate ON,
  `password_min_length` 12 (lowered to 6 on 2026-11-27 — simple passwords), otp 8, secure email change ON (verified via Step 3).
  Region: EU, Frankfurt `eu-central-1` (Erik's decision 2026-08-17 — the requirement is EU
  residency, not Stockholm; no recreate).
  ⚠️ **Wiped 2026-08-17 (Erik's decision):** the project turned out NOT to be empty — it carried a
  foreign schema (113 UUID-named migrations dated 2025-12/2026-01, 57 tables, 66 enums, 210
  policies, a `handle_new_user` trigger on `auth.users`, 4 empty buckets; 0 users, 0 files, ~170
  reference rows), most likely grabbed by another tool for an older project. Erik ruled it is
  not ours; every object in `public`, the migration ledger and the buckets were removed in one
  transaction (backup of rows/DDL/ledger in `gitignored/prod-wipe-backup-2026-08-17/`). Auth
  config, SMTP, secrets untouched. **From here the ledger is empty and OUR migrations own the
  schema.** Verified: `npx supabase migration list` → remote empty; `pg_tables` in public = 0.
- ✅ Staging preview branch `staging` (persistent, ref `oharxgwazczhxfaidbia`) — created 2026-08-17
  with `npx supabase branches create staging --persistent` (~10 min to `FUNCTIONS_DEPLOYED`; billed
  per branch-hour on the `pro` plan). `npx supabase branches get staging -o json` returns env-style
  keys (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `POSTGRES_URL`, …).
  `app/.env.staging` written (gitignored since the same day); staging Worker secrets set from it.
- ⬜ First `db push` of the baseline migrations to the branch, then prod (Step 1) — verify with
  the ledger query in both. (Not yet applicable: `supabase/migrations/` holds only `.gitkeep`;
  the first deploy shipped no schema. Runs with slice 1.)

**B. GitHub**
- ✅ `skatasweden/jimmy-training-app` (private) — created 2026-08-17 from the initial commit.
- ✅ Ruleset `protect-main` (require PR, block force-push/deletion, no bypass actors).
  ⬜ The blocking `required_status_checks` contexts (`docs/WORKFLOW.md` §3) are added the moment
  `.github/workflows/ci.yml` lands (slice 0): `gh api -X PUT repos/skatasweden/jimmy-training-app/rulesets/<id> --input ruleset.json`.
- There is **no Cloudflare↔GitHub build integration** by design (`docs/WORKFLOW.md` §7): the
  Worker is one artifact and every deploy is this skill, staging first. Do not connect Workers
  Builds / Pages to the repo — an auto-deploy on merge would bypass the staging gate.

**C. Cloudflare Worker `finsksisu-app`** (slice 0 ✅ 2026-08-17: `worker/src/index.ts`, `vite.config.ts`, CI `build` dry-runs both envs)
- ✅ Secrets, prod: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `PUBLIC_APP_URL` set 2026-08-17
  (`wrangler secret put … --name finsksisu-app` created the Worker as a placeholder — the first
  real `wrangler deploy` overwrites it). Verified: `npx wrangler secret list --name finsksisu-app`
  lists all three. `RESEND_API_KEY` ⬜ (bootstrap E).
- ✅ Secrets, staging: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `PUBLIC_APP_URL`, `RESEND_API_KEY` on
  `finsksisu-app-staging`, pointing at the branch (2026-08-17). ⚠️ Set `PUBLIC_APP_URL` BEFORE the
  first request: `buildConfig()` requires it and answers 500 until it exists (measured).
- ✅ First staging deploy 2026-08-17 (Step 2a, version `8bdd4b83…`, tag `e9958f0`) —
  `https://finsksisu-app-staging.erikwennbergare.workers.dev` answers `/` 200, `/api/health` 200,
  `/api/organizations` 401 (slice-0 fail-closed auth stub; the 403 service-role probe becomes
  meaningful in slice 1).
- ✅ First prod deploy 2026-08-17 (Step 2b, version `4de6e475…`, tag `e9958f0`) — created the custom
  domains `finsksisu.app` + `www.finsksisu.app` (DNS `188.114.96.1/97.1` + certs). Step 4 green from
  the Cloudflare edge (`--resolve` to the edge IPs: 200/200, health 200, auth wall 401, security
  headers, both chunks `text/javascript`/`text/css`, fake chunk → SPA fallback).
  ⚠️ **Known external issue:** Cisco OpenDNS/Umbrella classifies `finsksisu.app` as *malware*
  (resolver answers `146.112.61.110` → `malware.opendns.com`). Networks that use OpenDNS (Erik's
  home network does) see a block page; Google/Cloudflare DNS resolve fine. Erik files the
  false-positive report (link on the block page / OpenDNS support); until cleared, test prod with
  `curl --resolve finsksisu.app:443:188.114.96.1 …` or another DNS.

**D. Frontend files that must exist before the first build**
- ✅ `app/public/_headers` (security headers + immutable `/assets/*` caching; Workers Static Assets
  honour `_headers`; there is no `_redirects` — `not_found_handling` covers the SPA fallback).
  Slice 0, 2026-08-17 — ships in `dist/client/_headers` (CI asserts the file exists).
- ✅ `app/.env.production` and `app/.env.staging` exist (both gitignored).

**E. Email — ✅ DONE 2026-08-17 (kept as the record + re-provisioning recipe)**
- ✅ Resend: domain `finsksisu.app` verified for sending (DKIM + SPF `verified`, region
  `eu-west-1`; only the optional inbound MX was still `pending`). The Resend team belongs to
  **`instagramskataerik@gmail.com`** (Erik's second account) — NOT the Cloudflare/Supabase account.
  Claude never logs in there; Erik mints keys and hands over ONLY the key via the Keychain item
  `resend-finsksisu` (`security add-generic-password -a resend -s resend-finsksisu -w '<re_…>' -U`).
  The DNS records live in the Cloudflare zone (added by Erik): TXT `resend._domainkey` (DKIM),
  MX+TXT `send` (SPF, `feedback-smtp.eu-west-1.amazonses.com` / `v=spf1 include:amazonses.com ~all`),
  optional TXT `_dmarc` `v=DMARC1; p=none;`, optional MX `@` `inbound-smtp.eu-west-1.amazonaws.com`.
  Verify: `dig +short @robert.ns.cloudflare.com resend._domainkey.finsksisu.app TXT`.
- ✅ Worker secret `RESEND_API_KEY` set on `finsksisu-app` (from the Keychain, piped —
  `security find-generic-password -s resend-finsksisu -w | npx wrangler secret put RESEND_API_KEY --name finsksisu-app`).
  Staging ⬜ (`--name finsksisu-app-staging`, when the staging env is created).
- ✅ Supabase custom SMTP on `vttihgjpwlotrjwrxrfo` via Management API: `smtp_host smtp.resend.com`,
  `smtp_port 465`, `smtp_user resend`, `smtp_pass <the Resend key>`, `smtp_admin_email
  noreply@finsksisu.app`, `smtp_sender_name "Finsk Sisu"`, `rate_limit_email_sent 30`.
- ✅ Swedish auth mails (keyholder's four, brand "Finsk Sisu"): subjects `Bekräfta din e-post` /
  `Din inloggningskod` / `Återställ ditt lösenord` / `Bekräfta lösenordsbytet` + templates pushed as
  `mailer_templates_{confirmation,magic_link,recovery,reauthentication}_content`. Source of truth in
  the repo: `supabase/templates/*.html`, wired locally in `supabase/config.toml`
  (`[auth.email.template.*]`, local Mailpit only — hosted Supabase serves from the platform, so
  **any template edit is pushed to prod via the Management API in the same PR**). Verify with Step 3.
- ✅ Proof: one test mail sent through the Resend API from `noreply@finsksisu.app` to Erik
  (id `d11d7f59-…`, 2026-08-17). ⬜ Repeat the proof through GoTrue itself (a real signup mail)
  once the app has a signup page.
- **Key rotation — planned, not urgent (Erik's decision 2026-08-17):** the first key was shared
  in chat; Erik accepted that and set a 30-day rotation → **rotate by 2026-09-16**. Rotation
  recipe: mint a new key in Resend (`instagramskataerik@gmail.com` team) → update the Keychain
  item `resend-finsksisu` → `wrangler secret put RESEND_API_KEY --name finsksisu-app` (+ staging)
  → PATCH `smtp_pass` on the Supabase project — all three in ONE operation (forgetting one
  silently kills either invitations or auth mail) → send one test mail → revoke the old key.

**F. Record it** — `PENDING-SECURITY-REVIEW.md` MC1/MC2 → done with dates; `docs/ROADMAP.md`
slice 9 → ✅; `CLAUDE.md` "Deployment" → "deployed, via the skill" only after Step 4 is green.
