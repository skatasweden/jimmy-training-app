# The Access-Control Gate — every new function is checked against this

> **Status:** ACTIVE, MANDATORY from the first route. This is keyholder's hardened access-control
> gate (built out of a full audit and a real account-takeover finding there) transplanted to this
> project, so the training app inherits the lessons instead of re-learning them. Whenever anyone
> builds or changes a backend function, route, RPC, or any code that touches org data / auth /
> files / platform authority, Claude **runs this gate against the change before calling it done**
> and reports any gap.
>
> This file is **self-contained** — a fresh session can apply the gate from this file alone. The
> canonical primitives live in `server/middleware/org-access.ts`, `server/middleware/auth.ts` and
> `server/middleware/platform-admin.ts` (built in Phase 1 slice 1).

---

## 0. Why this gate exists

**The server uses the Supabase SERVICE-ROLE key. That key bypasses RLS.** Row-Level Security does
**not** protect `/api/*` routes — it is defense in depth only. **Application-code authorization in
TypeScript is the ONLY real tenant boundary.** Every hole keyholder's audit found was a route
trusting a client-supplied id, role, or field without re-checking it in TS. The fix is what OWASP
prescribes: funnel authorization through checked primitives so one fix applies system-wide.

This project adds a **second boundary inside the tenant**: an athlete may only touch their own
rows. Coaches see the whole org; athletes see themselves. That boundary is enforced server-side by
the same machinery (G6), never by hiding UI.

---

## 1. When the gate applies

Any change that adds or modifies:

- a **route/handler** under `server/**` (in-app `/api/<domain>/:orgId/...`, the `/api/v1/...`
  facade, `/public/*`, webhooks, anything mounted before the auth middleware in
  `server/mountRoutes.ts`),
- a **shared engine function** that reads/writes org-scoped data (`server/<domain>/create.ts`,
  `update.ts`, `start.ts`, `next.ts`, …),
- a **Postgres RPC / migration** a route calls (SECURITY DEFINER functions, grants, triggers),
- the **route list / entry** (`server/mountRoutes.ts`, `worker/src/index.ts`), `wrangler.toml`
  (`run_worker_first`, assets, bindings) or the worker edge (rate-limit, headers, any future CORS),
- anything touching **auth identity**, **platform authority** (global exercise library, admin,
  `exercise_chart`), or **file upload/download** (exercise media).

Pure frontend presentation changes do **not** need the gate — but any frontend change that adds an
API call, a hook, or a query key means the *backend* it calls does.

> The frontend is display + input only. It calls `/api/*` via `authFetch()` and never queries
> business tables directly. Hiding a button is not a control.

---

## 2. The gate — nine checks, each mapped to a real bug class

| # | Check | Bug class | Primitive / pattern |
|---|---|---|---|
| **G1 — Authenticated** | Route is under `/api/*` (JWT or `fs_live_` key verified by `authMiddleware`) **or** is a deliberately public route with its own explicit guard. No new route is mounted *before* the auth middleware. Service-role bearer bypass is local-only. | anon surface | `server/middleware/auth.ts`; public/webhook secrets compared **timing-safe**, never `!==`. |
| **G2 — Member of the target org** | Every read/write of org data verifies the caller is a member of the org the data belongs to — from path `:orgId` **or** resolved from the resource. | broken tenant isolation | `requireMembership(supabase)` for `:orgId` routes; `checkMembership(supabase, userId, orgId)` otherwise. |
| **G3 — Object bound to the org (BOLA)** | **Every object id from body/query/path** (`exerciseId`, `workoutId`, `programId`, `programDayId`, `assignmentId`, `sessionId`, `athleteUserId`, `invitationId`, `apiKeyId`, …) is bound to the membership-checked org **before use**, on **every verb**. A path `:orgId` must match the resolved resource's org. FKs are bare single-column `REFERENCES` — the TS bind is the only control. | API1 BOLA (CWE-639) | **`assertBelongsToOrg(supabase, kind, id, orgId)`** over `OBJECT_REGISTRY` (`server/middleware/org-access.ts`); as middleware on `:xxxId` routes **`requireBoundObject(supabase, kind, paramName)`** (slice 3 — uniform 404 before any engine runs); `assertAllBelongToOrg()` for arrays (e.g. `exercise_id`s in a workout). Add a new kind to the registry rather than hand-rolling `.eq('org_id', …)`. Body-supplied `athlete_user_id` is a *membership* check (`checkMembership`), not a registry lookup. |
| **G4 — Role gate on mutations (BFLA)** | Every **mutating** route makes an explicit role decision. Athletes must not reach coach actions (create/edit library, workouts, programs, assign, invite, members). Apply on **all** sibling verbs. Role grants assert a **ceiling** (cannot grant above your own) and protect the **last owner**. | API5 BFLA (CWE-862/269) | `requireRole('owner','coach')` chained after `requireMembership`. Least privilege that fits. |
| **G5 — Mass-assignment allow-list (BOPLA)** | Writes copy fields through a **positive allow-list** — never a deny-list. Server-owned columns (`org_id`, `created_by`, `athlete_user_id` on sessions, `status`, `cursor_sequence_index`, `completed_at`, `is_pr`, `prescription_snapshot`) are excluded by construction. | API3 BOPLA (CWE-915) | `WRITABLE_FIELDS` per engine (`server/organization/update.ts` is the reference) + `pickAllowed()`. |
| **G6 — Athlete self-scope** | Athlete-owned rows (`program_assignments`, `workout_sessions`, `set_logs`, profile/metrics) are readable/writable by **the athlete themself** or an **owner/coach of the same org** — never by another athlete, never cross-org. Applies to list endpoints (filter by `athlete_user_id = userId` unless coach) as much as to single-object routes. | horizontal privilege escalation | `requireSelfOrCoach(paramName)` (route with a user-id param) / **`requireBoundOwnedObject(supabase, kind, paramName)`** (slice 6 — G3 + G6 in ONE middleware for registry kinds with an `ownerColumn`: the row must be in the org AND the caller must be coach or the row's owner, else uniform 404; sets `objectOwnerId`) in `org-access.ts`. List endpoints force `athlete_user_id = userId` for athletes (`server/assignment/read.ts` is the reference). Coach reads are still G2/G3-bound. |
| **G7 — Self-only auth identity** | A user changes only **their own** email/password via a JWT-bound client or a reset email. An admin **never** sets another user's credential via `admin.updateUserById`; and a member-administration route must never write the CALLER'S OWN credential (bypasses reauthentication). Credential change **and** membership removal **revoke sessions**. | account takeover (CWE-287/620/613) | `isSelfCredentialChange()` on every credential verb + `revoke_user_sessions()` RPC pattern; regression test that fails if a new sibling verb omits the guard. |
| **G8 — Error / log / upload hygiene** | Never echo `String(err)` / raw PostgREST messages to the client (generic body + private log). Strip CR/LF from user-derived logged fields. Exercise media uploads validated by **magic bytes** (never client MIME), size-capped, stored under org-scoped Storage paths; downloads served `Content-Disposition: attachment` + `application/octet-stream` unless the type is a whitelisted image/video for inline playback; `svg+xml`/`html`/xml blocked. | CWE-209 / CWE-117 / CWE-434 / XSS | Generic 500 body in `app.onError`; log sanitiser; `server/exercise/media.ts` as the single upload engine. |
| **G9 — Platform authority** | Reads **and** writes of platform-global authority (`org_id IS NULL` global exercises, `exercise_chart`, `/api/admin/*`) are platform-admin gated, from a **single** allowlist, **fail-closed**. | CWE-200/862/863 | `requirePlatformAdmin()` / `isPlatformAdmin()` (`server/middleware/platform-admin.ts`); never fail-open on `userId === null`. |

---

## 3. Tests are part of the gate (CLAUDE.md Definition of Done)

A new route is not done until it has:

- a **happy-path** test,
- an **authorization** test (wrong role → 403),
- a **cross-org denial** test (member of A cannot touch B's resource → 403 / opaque 404),
- an **athlete self-scope** test where athlete-owned rows are involved (athlete X cannot read
  athlete Y's session in the same org),
- a **regression** test for the invariant it protects (session immutability, one-active
  assignment, mode consistency, `exercise_id NOT NULL`, no hard delete of logs).

Denials are **uniform** (don't let 403-vs-404 become an existence oracle) and, where it matters,
emit an audit event. The `tests/security/` subset runs as the blocking `security-unit` CI check.

---

## 4. How Claude applies the gate (standing behaviour)

1. **Before writing code** — states which of G1–G9 apply and which primitive each will use.
2. **While building** — funnels authorization through the primitives; extends rather than copies.
3. **Before declaring done** — walks G1–G9 + §3 against the diff and **reports a short checklist**
   (✅ / N/A-with-reason / ⚠️ gap). Any ⚠️ is fixed or explicitly escalated.
4. **On any pre-existing route it touches** — flags latent holes and fixes the *class*, not the
   instance (an instance fix that leaves sibling verbs open is not a fix).
5. **Enqueues** anything security-relevant in `PENDING-SECURITY-REVIEW.md`.

The gate is a **floor, not a ceiling** — passing it does not prove a design is safe, but failing it
proves it is not. When a change genuinely doesn't fit a check, write the justification in the PR;
never skip silently.

---

## 5. Pointers

- Primitives (to build in slice 1, copying keyholder's `server/middleware/company-access.ts` shape):
  `server/middleware/org-access.ts`, `auth.ts`, `platform-admin.ts`.
- Reference implementations: `server/organization/update.ts` (G5), `server/organization/join.ts`
  (fail-closed `join_mode`, slice 2), `server/exercise/routes.ts` (G2+G3+G4 chain with
  `requireBoundObject`, slice 3), **`server/exercise/media.ts` (G8: magic-byte sniff, whitelist,
  size caps, private bucket, signed URLs — slice 3)**; **`server/session/routes.ts` (G6 — slice 7:
  `requireBoundOwnedObject('session')` on every id route + self-only writes: a coach reads every
  session in the org and gets 403 on every write verb; `server/session/start.ts` binds a body-carried
  assignment id to the org AND the caller before use)**.
- Standards: OWASP Access Control, OWASP API Security Top 10 2023 (API1 BOLA / API3 BOPLA /
  API5 BFLA), OWASP ASVS 5.0 L2 (V8 Authorization).
