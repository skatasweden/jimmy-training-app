/** Central key factory. Every org-scoped key carries orgId (CLAUDE.md "URL-Scoped Organization Routing"). */
export const qk = {
  orgs: () => ['orgs'] as const,
  openOrgs: () => ['orgs', 'open'] as const,
  org: (orgId: string) => ['org', orgId] as const,
  myRole: (orgId: string) => ['org', orgId, 'my-role'] as const,
  members: (orgId: string) => ['org', orgId, 'members'] as const,
  /** Without filters = the list PREFIX (invalidate after any mutation); with filters = one cached list. */
  exercises: (orgId: string, filters?: Record<string, string | undefined>) =>
    filters ? (['org', orgId, 'exercises', 'list', filters] as const) : (['org', orgId, 'exercises', 'list'] as const),
  exercise: (orgId: string, exerciseId: string) => ['org', orgId, 'exercises', 'one', exerciseId] as const,
  exerciseMedia: (orgId: string, exerciseId: string) => ['org', orgId, 'exercises', 'media', exerciseId] as const,
  workouts: (orgId: string, filters?: Record<string, string | undefined>) =>
    filters ? (['org', orgId, 'workouts', 'list', filters] as const) : (['org', orgId, 'workouts', 'list'] as const),
  workout: (orgId: string, workoutId: string) => ['org', orgId, 'workouts', 'one', workoutId] as const,
  programs: (orgId: string, filters?: Record<string, string | undefined>) =>
    filters ? (['org', orgId, 'programs', 'list', filters] as const) : (['org', orgId, 'programs', 'list'] as const),
  program: (orgId: string, programId: string) => ['org', orgId, 'programs', 'one', programId] as const,
  profile: () => ['me', 'profile'] as const,
  events: () => ['me', 'events'] as const,
}
