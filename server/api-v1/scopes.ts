/**
 * API-key scope model for /api/v1 (spec D4, docs/EXTERNAL-API.md §3.2).
 *
 * Wildcards `read` / `write` mean "read everything" / "write everything" and stay valid forever.
 * Granular scopes are `<resource>:<read|write>` over the frozen SCOPE_RESOURCES list (Phase 2
 * adds `reports` — in lock-step with the api_keys_scopes_valid CHECK in the migration).
 * Enforcement is CENTRAL: server/middleware/auth.ts calls checkV1Scope() before any handler, so
 * no route ever re-implements scope logic.
 */

export const SCOPE_RESOURCES = ['exercises', 'workouts', 'programs', 'assignments', 'sessions', 'members'] as const
export type ScopeResource = (typeof SCOPE_RESOURCES)[number]
export type ScopeAction = 'read' | 'write'

export const ALL_SCOPES: ReadonlySet<string> = new Set([
  'read',
  'write',
  ...SCOPE_RESOURCES.flatMap((r) => [`${r}:read`, `${r}:write`]),
])

/** Stable order for storage / display: wildcards first, then resources in SCOPE_RESOURCES order. */
export const SCOPE_ORDER: readonly string[] = ['read', 'write', ...SCOPE_RESOURCES.flatMap((r) => [`${r}:read`, `${r}:write`])]

export function isScope(value: unknown): value is string {
  return typeof value === 'string' && ALL_SCOPES.has(value)
}

export function hasScope(scopes: readonly string[], resource: ScopeResource, action: ScopeAction): boolean {
  return scopes.includes(action) || scopes.includes(`${resource}:${action}`)
}

/** True when the set can write ANYTHING (any write scope at all). */
export function hasWriteCapability(scopes: readonly string[]): boolean {
  return scopes.some((s) => s === 'write' || s.endsWith(':write'))
}

/**
 * The scopes that require an owner/coach to MINT — and that the DB trigger revokes on a downgrade
 * to athlete. Every catalog/assignment/member write is coach-gated in the engines; `sessions:write`
 * is the one write an athlete legitimately holds (importing their OWN sessions, G6), so it is not
 * coach-only. Mirrors api_keys_membership_revoke() in the migration — keep them in lock-step.
 */
export function requiresCoachRole(scopes: readonly string[]): boolean {
  return scopes.some((s) => s === 'write' || (s.endsWith(':write') && s !== 'sessions:write'))
}

/** First path segment under /api/v1 → scope resource. Every resource has exactly one segment. */
export const RESOURCE_BY_SEGMENT: Readonly<Record<string, ScopeResource>> = {
  exercises: 'exercises',
  workouts: 'workouts',
  programs: 'programs',
  assignments: 'assignments',
  sessions: 'sessions',
  members: 'members',
  // 1.2.0 — not scope resources of their own (the scope list is frozen with the DB CHECK):
  // public programs are programs; favourites are a mark on workouts.
  explore: 'programs',
  favorites: 'workouts',
  // 1.4.0 — a person's abilities (and the onboarding that reads them) belong with their own
  // training record: the same scope as their sessions, the one write an athlete may hold.
  abilities: 'sessions',
  onboarding: 'sessions',
  // 1.7.0 social — who the person is and whom they share their training with: the same scope as
  // their sessions (the one write an athlete may hold).
  profile: 'sessions',
  people: 'sessions',
  followers: 'sessions',
  following: 'sessions',
  notifications: 'sessions',
  // the feed of the people who accepted you, and the likes / comments on its posts
  feed: 'sessions',
  posts: 'sessions',
}

/**
 * Contract/introspection reads every valid key may make. `mcp` is the MCP endpoint (server/mcp/):
 * speaking the protocol is open to any valid key, because every tool call is then made as the
 * /api/v1 request it stands for and scope-checked HERE as that request.
 */
const CONTRACT_SEGMENTS: ReadonlySet<string> = new Set(['openapi.json', 'prompt', 'me', 'mcp'])

export type ScopeCheck = { ok: true } | { ok: false; message: string }

/**
 * The ONE scope gate. `path` is the full request path (/api/v1/...). The action is derived from
 * the method (GET/HEAD/OPTIONS = read, everything else = write). The first NON-EMPTY segment is
 * the resource so `/api/v1//exercises` resolves to `exercises` (never an empty contract segment
 * that would wave a write through). Unknown segments pass only on the wildcard (fail closed).
 */
export function checkV1Scope(scopes: readonly string[], method: string, path: string): ScopeCheck {
  const action: ScopeAction = method === 'GET' || method === 'HEAD' || method === 'OPTIONS' ? 'read' : 'write'
  const segment = path.replace(/^\/api\/v1\/?/, '').split('/').filter(Boolean)[0] ?? ''

  if (segment === '') {
    return action === 'read' ? { ok: true } : { ok: false, message: 'This API key lacks a write scope for this route' }
  }
  if (CONTRACT_SEGMENTS.has(segment)) return { ok: true }

  const resource = RESOURCE_BY_SEGMENT[segment]
  if (!resource) {
    return scopes.includes(action) ? { ok: true } : { ok: false, message: `This API key lacks the ${action} scope` }
  }
  return hasScope(scopes, resource, action)
    ? { ok: true }
    : { ok: false, message: `This API key lacks the ${resource}:${action} scope` }
}
