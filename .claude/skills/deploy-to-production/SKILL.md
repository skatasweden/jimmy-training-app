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
  `[env.staging]` on `https://finsksisu-app-staging.<subdomain>.workers.dev`
- **Cloudflare account**: `45af2311a70027564480297f7f36250f` (Erik's, shared with keyholder);
  zone `finsksisu.app` = `0e14c9362a38279ba0d8280f85b4ef41`
- **GitHub**: `skatasweden/jimmy-training-app`, default branch `main`, ruleset `protect-main`

> **Status:** provisioning in progress — see "First deploy (bootstrap)" at the bottom for what
> exists and what does not. Nothing is "deployed" until that checklist is ticked AND verified
> against prod. Never write "deployed" into a doc from memory.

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
npx supabase migration list 2>&1
npx supabase db push --dry-run 2>&1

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
STAGING_DB_URL=$(npx supabase branches get staging -o json 2>/dev/null \
  | python3 -c "import json,sys; d=json.load(sys.stdin); print(d.get('db_url') or d.get('postgres_url') or '')")
# Read the branch's connection details, then push the SAME migration files:
echo "y" | npx supabase db push --db-url "$STAGING_DB_URL" 2>&1
```
(Exact field name / flag confirmed on the first run — a preview branch also picks up migrations
automatically if the Supabase GitHub integration is enabled; until it is, push by `--db-url`. If
the branch drifted beyond repair, delete and recreate it — it is disposable; prod is not.)

### 1b. Production

```bash
echo "y" | npx supabase db push 2>&1
```

#### ⛔ Check the ORDER, not just the count — a bare `db push` can be a total no-op

`db push` interleaves the local file list against the remote ledger. If any **missing** local
migration sorts **before** the remote's newest applied one, it fails before executing anything:

```
Found local migration files to be inserted before the last migration on remote database.
Rerun the command with --include-all flag to apply these migrations:
```

`--dry-run` hits the same wall, and the message reads like a broken project link. Diagnose with
`npx supabase migration list` (Local | Remote columns; gaps are visible). If a gap sorts before
the newest remote version: `echo "y" | npx supabase db push --include-all` — but **read what it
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
`vite build` writes `dist/client/` (assets) and `dist/finsksisu-app/` (Worker +
a **flattened `wrangler.json`** with `assets.directory` filled in) and a redirect file
`.wrangler/deploy/config.json`, which `npx wrangler deploy` follows automatically from the repo
root. **The Cloudflare environment is chosen at BUILD time** — `CLOUDFLARE_ENV=staging vite build`
flattens `[env.staging]` into the output; `--env`/`CLOUDFLARE_ENV` at deploy time have no effect
(Cloudflare docs). So "promote the same build" means: **same worktree HEAD, same source, two
builds** — one with the staging config, one with the production config. Never build prod from a
different commit than the one that passed staging.

### Secrets (only when they change — and once, at first deploy)

Both environments carry the same NAMES with different VALUES. Staging points at the preview
branch, never at prod. Run from the repo root (`wrangler.toml` lives there):

```bash
# Always pass --name explicitly: after a `vite build`, `.wrangler/deploy/config.json` redirects
# wrangler to the LAST built (flattened) config, so a bare `secret put` could target whichever
# environment was built most recently. --name makes it deterministic.
# production
printf '%s' "https://vttihgjpwlotrjwrxrfo.supabase.co" | npx wrangler secret put SUPABASE_URL         --name finsksisu-app
printf '%s' "<SERVICE_ROLE_KEY>"                          | npx wrangler secret put SUPABASE_SERVICE_KEY --name finsksisu-app
printf '%s' "https://finsksisu.app"                       | npx wrangler secret put PUBLIC_APP_URL       --name finsksisu-app
# printf '%s' "<RESEND_API_KEY>"                          | npx wrangler secret put RESEND_API_KEY       --name finsksisu-app   # once Resend exists

# staging (values from `npx supabase branches get staging -o json`: branch API url + branch service key)
printf '%s' "<STAGING_BRANCH_API_URL>"      | npx wrangler secret put SUPABASE_URL         --name finsksisu-app-staging
printf '%s' "<STAGING_BRANCH_SERVICE_KEY>"  | npx wrangler secret put SUPABASE_SERVICE_KEY --name finsksisu-app-staging
printf '%s' "https://finsksisu-app-staging.<subdomain>.workers.dev" | npx wrangler secret put PUBLIC_APP_URL --name finsksisu-app-staging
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
python3 -c "import json;print(json.load(open('dist/finsksisu-app/wrangler.json'))['name'])"   # finsksisu-app-staging
npx wrangler deploy --tag "$SHA" --message "$SHA — $SUBJ (staging)" 2>&1
```
(If the flattened name is not `finsksisu-app-staging`, stop — the env was not baked in. Per the
Cloudflare Vite-plugin docs the deploy command is a bare `wrangler deploy` (it follows
`.wrangler/deploy/config.json` to the flattened output); if the installed wrangler version
nonetheless demands `--env staging` here, add it and record that fact in this file after the
first run — the docs in `docs/RUNTIME-PARITY.md` §2.4 write the command with `--env staging`.)

Staging smoke (the branch DB is disposable, so this may create data):

```bash
STG=https://finsksisu-app-staging.<subdomain>.workers.dev      # from the deploy output
curl -s -o /dev/null -w "SPA: %{http_code}\n"        "$STG/"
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
python3 -c "import json;print(json.load(open('dist/finsksisu-app/wrangler.json'))['name'])"   # finsksisu-app
npx wrangler deploy --tag "$SHA" --message "$SHA — $SUBJ" 2>&1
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
    'password_min_length': (12, d.get('password_min_length')),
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
else: print('WARN: no custom SMTP — signup/invite mail only reaches Supabase org members (bootstrap step E)')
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
| DB migrations (staging) | `echo "y" \| npx supabase db push --db-url "$STAGING_DB_URL"` | ledger tail on the branch |
| DB migrations (prod) | `echo "y" \| npx supabase db push` (working dir; `git status supabase/migrations/` first) | ledger tail + health query |
| Worker staging | `CLOUDFLARE_ENV=staging npx vite build --mode staging && npx wrangler deploy --tag "$SHA" --message "$SHA — $SUBJ (staging)"` | `$STG/`, `/api/health`, 401/403 |
| Worker prod | `npx vite build && npx wrangler deploy --tag "$SHA" --message "$SHA — $SUBJ"` (same worktree HEAD) | Step 4 + `Tag:` = `$SHA` |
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
| Supabase — staging branch keys | `app/.env.staging` (anon) + Worker `--env staging` secrets | `npx supabase branches get staging -o json` | ⬜ after bootstrap A |
| GitHub — `gh` CLI (`skatasweden`, scopes repo/workflow/read:org) | PRs, CI gate, rulesets, repo admin | `gh auth status` | ✅ logged in |
| Resend — API key + verified sending domain `finsksisu.app` (Resend team owned by `instagramskataerik@gmail.com`, a separate account) | invitation email (Worker `RESEND_API_KEY`) + Supabase custom SMTP | Keychain `resend-finsksisu` → Worker secret + Supabase auth config (`smtp_*`) | 🟨 domain `finsksisu.app` added in Resend 2026-08-17 (region `eu-west-1`, sending + receiving enabled), DNS verification **pending** — the four records were NOT in the Cloudflare zone at 13:55; add them (bootstrap E) then mint an API key |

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
  `password_min_length` 12, otp 8, secure email change ON (verified via Step 3).
  Region: EU, Frankfurt `eu-central-1` (Erik's decision 2026-08-17 — the requirement is EU
  residency, not Stockholm; no recreate).
- ⬜ Staging preview branch `staging` (persistent) — `npx supabase branches create staging
  --persistent` (or MCP `create_branch`; branching is on the `pro` plan, billed per branch-hour).
  Verify: `npx supabase branches list` shows it `ACTIVE`; write its URL/anon key to
  `app/.env.staging`, its URL/service key to the `--env staging` secrets.
- ⬜ First `db push` of the baseline migrations to the branch, then prod (Step 1) — verify with
  the ledger query in both.

**B. GitHub**
- ✅ `skatasweden/jimmy-training-app` (private) — created 2026-08-17 from the initial commit.
- ✅ Ruleset `protect-main` (require PR, block force-push/deletion, no bypass actors).
  ⬜ The blocking `required_status_checks` contexts (`docs/WORKFLOW.md` §3) are added the moment
  `.github/workflows/ci.yml` lands (slice 0): `gh api -X PUT repos/skatasweden/jimmy-training-app/rulesets/<id> --input ruleset.json`.
- There is **no Cloudflare↔GitHub build integration** by design (`docs/WORKFLOW.md` §7): the
  Worker is one artifact and every deploy is this skill, staging first. Do not connect Workers
  Builds / Pages to the repo — an auto-deploy on merge would bypass the staging gate.

**C. Cloudflare Worker `finsksisu-app`** (needs slice 0: `worker/src/index.ts`, `vite.config.ts`)
- ✅ Secrets, prod: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `PUBLIC_APP_URL` set 2026-08-17
  (`wrangler secret put … --name finsksisu-app` created the Worker as a placeholder — the first
  real `wrangler deploy` overwrites it). Verified: `npx wrangler secret list --name finsksisu-app`
  lists all three. `RESEND_API_KEY` ⬜ (bootstrap E).
- ⬜ Secrets, staging: the same three with `--name finsksisu-app-staging`, pointing at the branch.
  Verify: `npx wrangler secret list --name finsksisu-app-staging`.
- ⬜ First staging deploy (Step 2a) — verify the `workers.dev` URL answers `/` 200 and
  `/api/health` 200; record the URL in this file (replace `<subdomain>`).
- ⬜ First prod deploy (Step 2b) — creates the custom domains `finsksisu.app` + `www.finsksisu.app`
  (DNS + certs). Verify: `dig +short finsksisu.app` answers, Step 4 all green.

**D. Frontend files that must exist before the first build**
- ⬜ `app/public/_headers` (security headers + immutable `/assets/*` caching — copy keyholder's;
  Workers Static Assets honour `_headers`; there is no `_redirects` — `not_found_handling`
  covers the SPA fallback).
- ⬜ `app/.env.production` ✅ exists; `app/.env.staging` ⬜ after bootstrap A.

**E. Email (before the first real invitation, not before the first deploy)**
- 🟨 Resend: domain `finsksisu.app` added 2026-08-17 (Resend region `eu-west-1`, "Provider:
  Cloudflare", sending + receiving enabled). Resend's Cloudflare auto-setup did **not** create the
  records (authoritative `robert.ns.cloudflare.com` answered empty at 13:55) — add them by hand in
  Cloudflare → `finsksisu.app` → DNS → Records (all **DNS only**, TTL Auto; names are relative to
  the zone):

  | Type | Name | Content | Prio |
  |---|---|---|---|
  | TXT | `resend._domainkey` | `p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC4oAZAP5nW/lOIscnfNSix1yGGIkKON/mpyd/Hk6Yde68ZKWN8Yy4fh24inLvQr2ebV/48nSZuUCAEAb9620tu11sod6uaX8g2JsNZwhUWui5E6qsC5BjzF5p+/yFo9P4pBV+wAQSesR3HL1mXwbK5dT7sv1qpSA4Qv3xViuh80QIDAQAB` (DKIM) | — |
  | MX | `send` | `feedback-smtp.eu-west-1.amazonses.com` (SPF bounce path) | 10 |
  | TXT | `send` | `v=spf1 include:amazonses.com ~all` | — |
  | TXT | `_dmarc` | `v=DMARC1; p=none;` (optional; tighten to `p=quarantine` once mail flows) | — |
  | MX | `@` | `inbound-smtp.eu-west-1.amazonaws.com` (receiving — only if inbound mail is wanted; it puts an MX on the apex) | 10 |

  Verify: `dig +short @robert.ns.cloudflare.com resend._domainkey.finsksisu.app TXT` answers, then
  Resend shows the domain **verified**. Copy the exact values from the Resend dashboard if they
  differ from this table — the dashboard is the source, this table is the record.
- **Resend account ≠ the Cloudflare/Supabase account.** The Resend team that owns
  `finsksisu.app` belongs to `instagramskataerik@gmail.com` (Erik's second account), NOT
  `erikwennbergare@gmail.com`. Consequences: (1) Resend's "Cloudflare provider" auto-DNS cannot
  reach the zone (different Cloudflare login) — the records are added by hand or via a Cloudflare
  DNS-edit API token; (2) Claude never logs in to Resend — Erik mints the API key in that account
  and hands over ONLY the key, via the Keychain, never through chat:
  ```bash
  # Erik, in his own Terminal (the key never enters a transcript):
  security add-generic-password -a resend -s resend-finsksisu -w '<re_…>' -U
  # Claude then pipes it straight into the secret store:
  security find-generic-password -s resend-finsksisu -w | npx wrangler secret put RESEND_API_KEY --name finsksisu-app
  ```
- ⬜ Resend API key (name it `finsksisu-app-prod`, sending access, domain `finsksisu.app`) →
  Worker secret as above. Staging: same key or a second one, `--name finsksisu-app-staging`.
- ⬜ Supabase custom SMTP on `vttihgjpwlotrjwrxrfo` (Management API PATCH, Step 3 rules):
  `smtp_host smtp.resend.com`, `smtp_port 465`, `smtp_user resend`, `smtp_pass <the API key>`,
  `smtp_admin_email noreply@finsksisu.app`, `smtp_sender_name "Finsk Sisu"` + Swedish
  subjects/templates (`Bekräfta din e-post`, `Återställ ditt lösenord`, `Bekräfta lösenordsbytet` —
  the reauthentication template is MANDATORY before any user changes a password, or GoTrue mails
  its English default at exactly the moment we ask for a code). Verify with Step 3.
- ⬜ Raise `rate_limit_email_sent` from 2 once custom SMTP is on (keyholder: 30).
- Note: keyholder.dev holds keyholder's Resend domain; `finsksisu.app` was added as a second
  domain (verify the plan allows two — the free plan verifies one), so `RESEND_API_KEY` for this
  project must be a key scoped to `finsksisu.app`, never keyholder's key.

**F. Record it** — `PENDING-SECURITY-REVIEW.md` MC1/MC2 → done with dates; `docs/ROADMAP.md`
slice 9 → ✅; `CLAUDE.md` "Deployment" → "deployed, via the skill" only after Step 4 is green.
