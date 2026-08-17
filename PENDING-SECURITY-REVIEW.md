# Pending Security Review — the security hub

> **This file is the single, always-current map of the project's security state.** Same role as
> keyholder's hub: the review queue (Waiting / In progress / Done), the open-findings register,
> the manual checks a human must do, and links to every other security doc. **Claude reconciles
> this file whenever ANY security-relevant work runs**: a fix, a review, a deploy of a security
> change, a new or closed finding. It must never fall behind reality — keyholder once lost a
> Critical account-takeover finding off every tracker; the lesson is this file.

Nothing is built yet, so the queue and register are empty. Fill them from slice 1 on.

---

## Golden Rules — how status is updated

1. **Update the moment reality changes.** Open a PR → add the row now. Take a review → set
   `In progress` before starting. Done → move the row the same day. `Waiting` means "lacks a
   review verdict", not "not in prod" — write merge/deploy status in the row text.
2. **One row = one piece of work = one branch/PR.** Split rather than merge.
3. **Move, never delete.** Done rows move to **Done**; when Done passes ~25 rows, archive verbatim
   to `docs/security/Avklarat/` and leave a one-line index row (finding ID + PR + outcome).
4. **`Done` means reviewed, not bug-free.** Problems found → `Done – actions required` + a note.
5. **Never `main` without at least `Done`** for work touching auth, tenant, migration, RLS,
   athlete data, uploads, or the external API.
6. **No silent status.** Every status change carries reviewer + date.
7. **When in doubt, raise the risk level.**
8. **Scope — security only, and only the web app.** Two filters before a row lands here: (a) is
   it a vulnerability in the app / API? A product bug or refactor is not our work here — one row,
   don't build it. (b) Which **attacker position** reaches it — *unauthenticated on the internet* /
   *logged in, no relation to the org* / *athlete in the same org* / *coach in the same org* /
   *`tr_live_` integrator*? The queue is ranked by that axis.
9. **One row per finding ID.** Never a multi-ID row.

Severity SLA (from **verified** finding to closed in prod): 🔴 Critical 24 h (release gate) ·
🟠 High 7 days · 🟡 Medium 30 days · 🟢 Low 90 days. Exceptions need owner + compensating control
+ hard expiry in the register below.

**Security owner:** _(name when the project has one — Linus by default if he continues the role
from keyholder; Erik decides product trade-offs a finding forces)._

---

## 🔗 Linked security documents

| Doc | What |
|---|---|
| [`docs/security/ACCESS-CONTROL-GATE.md`](docs/security/ACCESS-CONTROL-GATE.md) | The G1–G9 gate every function is checked against |
| `CLAUDE.md` → Authorization & Tenant Safety, The Access-Control Gate, Database Lint | The rules |
| `docs/security/Avklarat/` | Archived closed rows (created on first archive) |
| _keyholder's `PENDING-SECURITY-REVIEW.md` + `.claude/Säkerhet_Linus/`_ | The parent design; the class catalog there applies here by analogy |

---

## 🔓 Open findings (outside the review queue)

| ID | Severity | Attacker position | Where | Summary | Status | Owner / date |
|---|---|---|---|---|---|---|
| JT-F001 | Low (privacy/GDPR) | n/a — third-party script | `app/src/features/start/StartPage.tsx` (public `/`) | The start page's Instagram player loads Meta's `https://www.instagram.com/embed.js` (third-party script + cookies) — only after the visitor clicks a post tile, never on plain page view. Before public launch decide: consent notice in the player, or self-hosted media (Jimmy's own files) instead of the embed. Also the first external script on the origin: when a full resource CSP is written, `script-src`/`frame-src` must allow `www.instagram.com`. | Open | Erik / 2026-08-17 |

IDs: `JT-F001`, `JT-F002`, … (JT = jimmy-training).

### Exceptions register

| Finding | Why | Compensating control | Owner | Expiry |
|---|---|---|---|---|
| _(empty)_ | | | | |

---

## Waiting for review

| Branch / PR | Date | Files / areas | Risk / type | Status | Reviewer |
|---|---|---|---|---|---|
| _(empty)_ | | | | | |

Risk tags: `auth` · `tenant` · `athlete-scope` · `migration` · `RLS` · `trigger` · `session-log`
· `upload` · `api-v1` · `frontend` · `other`. Level: 🔴 high · 🟡 medium · 🟢 low.

## In progress

| Branch / PR | Date | Files / areas | Risk / type | Status | Reviewer |
|---|---|---|---|---|---|
| _(empty)_ | | | | | |

## 🚦 Manual checks (need a human hand)

| # | What | Why a human | Status |
|---|---|---|---|
| MC1 | Create the GitHub repo + `protect-main` ruleset (require PR, the blocking checks as required contexts, no bypass actors) | repo admin rights | ✅ 2026-08-17: repo `skatasweden/jimmy-training-app` (private); ruleset `protect-main` (id 20940418) enforced with require-PR / no force-push / no deletion / no bypass actors AND the 8 required CI contexts (`.github/protect-main.ruleset.json`), applied after `.github/workflows/ci.yml` merged in slice 0 (PR #6, 8/8 green) |
| MC2 | Create the Supabase prod project (+ a staging preview branch) + the ONE Cloudflare Worker `finsksisu-app` (API + SPA, custom domains, `[env.staging]`) + secrets (prod and staging) before slice 9 — no Pages project (`docs/RUNTIME-PARITY.md`) | account owner | ✅ 2026-08-17: Supabase prod `vttihgjpwlotrjwrxrfo` (eu-central-1, ledger empty — no migrations yet) + persistent preview branch `staging` (`oharxgwazczhxfaidbia`); Worker secrets set on both `finsksisu-app` and `finsksisu-app-staging` (`SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `PUBLIC_APP_URL`, `RESEND_API_KEY`); first staging deploy (version `8bdd4b83…`, tag `e9958f0`) → smoke → first prod deploy (version `4de6e475…`, tag `e9958f0`) which created the custom domains `finsksisu.app` + `www`; Step 3 auth config all OK; Step 4 smoke green (200/200/401, security headers, chunks). Known external issue: Cisco OpenDNS/Umbrella resolvers currently classify `finsksisu.app` as malware (`malware.opendns.com`) — networks using OpenDNS see a block page; false-positive report to be filed by Erik (Google/Cloudflare DNS resolve fine). |
| MC3 | Decide the security owner + reviewer for this project | people decision | ⬜ |

## 🚀 Deploy log (prod = `finsksisu-app`, staging = `finsksisu-app-staging`)

Every deploy through `.claude/skills/deploy-to-production/SKILL.md`. `Tag:` = the short SHA read
back from `wrangler deployments list` (never from memory). One row per prod deploy.

| Date | Tag (commit) | Staging version | Prod version | Scope | Migrations | Smoke |
|---|---|---|---|---|---|---|
| 2026-08-17 | `e9958f0` | `8bdd4b83…` | `4de6e475…` | first deploy: start page + `/api/health`; created custom domains | none (ledger empty) | Step 3 all OK; Step 4 green (200/200/401, headers, 2 chunks) |
| 2026-08-17 | `4b4912b` | `bf322afc…` | `44f576fe…` | start page: photo band on mobile under the intro (PR #16/#19), `.gitignore` symlink fix (#18) | none | Step 3 all OK; Step 4 green from the edge (`--resolve`, OpenDNS still blocks): apex/www 200, health 200, auth wall 401, service-role bearer 401 (slice-0 stub — becomes 403 with slice 1), HSTS/nosniff/DENY, both chunks correct type, fake chunk → SPA fallback |

## Done

| Branch / PR | Date | Files / areas | Risk / type | Status | Reviewer | Result |
|---|---|---|---|---|---|---|
| _(empty)_ | | | | | | |

## Template

```
| work/<label> (PR #NN) | YYYY-MM-DD | server/<domain>/…, supabase/migrations/…, app/src/… | 🔴 auth, tenant | Waiting | – |
```

Status values: `Waiting` · `In progress` · `Done` · `Done – actions required`
