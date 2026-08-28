/**
 * The organization the app CHROME points at when the URL has none (`/`, `/konto`): the last org
 * the user visited, remembered per browser. Only the sidebar/bottom bar/Meny links read it — page
 * content never does, so the URL still owns the tenant (CLAUDE.md "URL-Scoped Organization
 * Routing"): a link from the chrome is an explicit click into `/o/:orgId/…`, never a silent switch.
 */
const KEY = 'nav:orgId'

export function rememberNavOrg(orgId: string): void {
  try { localStorage.setItem(KEY, orgId) } catch { /* private mode / blocked storage — nothing to remember */ }
}

export function readNavOrg(): string | null {
  try { return localStorage.getItem(KEY) } catch { return null }
}

/** Pick the chrome's org outside `/o/:orgId`: the remembered one if still a membership, else the personal space, else the first. */
export function pickNavOrg<T extends { id: string; is_personal?: boolean }>(orgs: readonly T[]): T | null {
  if (orgs.length === 0) return null
  const remembered = readNavOrg()
  return orgs.find((o) => o.id === remembered) ?? orgs.find((o) => o.is_personal) ?? orgs[0]!
}
