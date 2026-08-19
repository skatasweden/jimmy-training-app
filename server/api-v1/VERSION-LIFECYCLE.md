# `/api/v1` Version Lifecycle — retire an endpoint without breaking anyone

> **Status:** built with slice 8 (2026-08-19), adapted from keyholder's identical primitive (live
> there since 2026-07-21). It is a **byte-for-byte no-op today** — every route is `active` — so it
> changes nothing until you deliberately deprecate something.
> **Audience:** the owner (learning) and any future AI/dev session with no prior context.
> **Code:** all in `server/api-v1/` — `openapi.ts` (the data + generator + guard) and `routes.ts`
> (the runtime gate `createV1LifecycleMiddleware`). Tests: `tests/unit/api-v1-lifecycle.test.ts`,
> `tests/unit/api-v1-openapi.test.ts`.

---

## 1. The problem it solves (OWASP API9:2023 — Improper Inventory Management)

`/api/v1` is a **frozen external contract**. Integrators (the coach's own Claude/GPT, a script, an
automation platform) call it with an `fs_live_` key. The day we want to remove or replace an
endpoint, the naïve move — just delete the route — is the OWASP API9 failure: the caller gets a bare
`404`, indistinguishable from a typo, with no advertised date and nowhere to migrate to.

This is the **machinery to retire a version safely**: announce it, give a real migration window,
then remove it with a clear, permanent signal. Built preventively, before there is any v2.

## 2. The one idea: lifecycle is *data on the single route inventory*

There is exactly **one** list of v1 routes — `V1_ROUTES` in `openapi.ts`. The runtime gate, the
OpenAPI generator and the parity test all read it. A route carries an optional `lifecycle`:

```ts
export type RouteStatus = 'active' | 'deprecated' | 'sunset' | 'retired'
export interface RouteLifecycle {
  status: RouteStatus
  deprecated_at?: string  // ISO date first advertised deprecated → RFC 9745 Deprecation header
  sunset_at?: string      // ISO date it stops being served      → RFC 8594 Sunset header
  successor?: string      // Hono path of the replacement         → RFC 5829 Link header
}
```

**No `lifecycle` field ⇒ `active`.** Retirement is **code-driven only** — edit `V1_ROUTES` → PR →
deploy. No runtime toggle, no privileged authority to guard (gate G9 is N/A).

The whole version has a lifecycle too (`V1_STATUS`, `V1_DEPRECATED_AT`, `V1_SUNSET_AT`,
`V1_SUCCESSOR`) — flip those when a `/api/v2` is scheduled and **every** v1 response advertises it.

## 3. The state machine (strict, forward-only)

```
active  ─►  deprecated  ─►  sunset  ─►  retired
(serve)     (serve+warn)     (serve+warn)   (410, gone)
```

| Status | Served? | What the caller experiences |
|---|---|---|
| **active** | ✅ | Nothing extra |
| **deprecated** | ✅ (contract unchanged) | `Deprecation` header (+ `Sunset`/`Link` if set) |
| **sunset** | ✅ (still 200) | `Sunset` + `Deprecation` — "final countdown" |
| **retired** | ❌ | Deterministic **`410 endpoint_retired`**, hidden from the spec |

You may **never** jump `active → retired`. `deprecated_at` is mandatory for any non-active status,
and `sunset_at` must sit **≥ 90 days** (`MIN_DEPRECATION_WINDOW_DAYS`) after it — enforced
statically by `validateLifecycle()` (a unit test asserts it is empty for the real inventory), which
also refuses a `retired` status whose `sunset_at` has not yet passed (the one wall-clock check).

## 4. The runtime gate — `createV1LifecycleMiddleware()` (`routes.ts`)

Mounted **first** inside `createApiV1Routes` (before context, idempotency and audit):

- **active** → no headers, `next()`.
- **deprecated / sunset** → log `[api-v1.lifecycle] <status> <METHOD> <path>` (path CR/LF/TAB
  stripped), set the advisory headers, keep serving.
- **retired** → `410 endpoint_retired` without running the handler — uniformly for every credential
  class, never a silent 404, never an audit row.

## 5. The RFC headers

| Header | RFC | Format | Produced by |
|---|---|---|---|
| `Deprecation` | RFC 9745 | Structured-Field Date `@<unix-seconds>` | `toSfDate()` |
| `Sunset` | RFC 8594 | HTTP-date | `toHttpDate()` |
| `Link` | RFC 5829 | `<successor>; rel="successor-version"` | inline |

Values come from static `V1_ROUTES` constants — never client input — so there is no header
injection vector. An unparseable date omits the header rather than emitting an off-spec value.

## 6. OpenAPI folding — `applyLifecycleToDocument()`

Called last by `buildOpenApiDocument()`: **hides retired** operations from `paths`, **flags
deprecated/sunset** operations (`deprecated: true` + `x-finsksisu.lifecycle`), and **enumerates**
every non-active route + the version status under a top-level `x-finsksisu.lifecycle` block — but
only when something is actually non-active. All-active ⇒ no block ⇒ the published document is
byte-for-byte unchanged.

## 7. How to retire an endpoint (the procedure)

Never delete a `/api/v1` route or its `V1_ROUTES` entry outright. Walk the states, each its own PR
+ deploy:

1. **Deprecate** — `lifecycle: { status: 'deprecated', deprecated_at: '<today>', successor: '<new path>' }`.
   Ship it. Watch the `[api-v1.lifecycle]` log drain.
2. **Sunset** — add `sunset_at` (≥ 90 days out), `status: 'sunset'`.
3. **Retire** — **after** `sunset_at` has passed, `status: 'retired'`. Callers get `410`, the route
   disappears from the spec, `validateLifecycle()` accepts it.

Keep the retired entry as a **tombstone** — it is what makes the gate answer `410`, not `404`.
Purely additive changes (new routes, new optional fields) never fire this procedure — bump
`V1_VERSION` (minor) and ship.
