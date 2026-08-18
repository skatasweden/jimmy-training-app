/** Central key factory. Every org-scoped key carries orgId (CLAUDE.md "URL-Scoped Organization Routing"). */
export const qk = {
  orgs: () => ['orgs'] as const,
  openOrgs: () => ['orgs', 'open'] as const,
  org: (orgId: string) => ['org', orgId] as const,
  myRole: (orgId: string) => ['org', orgId, 'my-role'] as const,
  members: (orgId: string) => ['org', orgId, 'members'] as const,
  profile: () => ['me', 'profile'] as const,
  events: () => ['me', 'events'] as const,
}
