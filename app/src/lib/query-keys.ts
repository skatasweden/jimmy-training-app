/** Central key factory. Every org-scoped key carries orgId (CLAUDE.md "URL-Scoped Organization Routing"). */
export const qk = {
  orgs: () => ['orgs'] as const,
  org: (orgId: string) => ['org', orgId] as const,
  myRole: (orgId: string) => ['org', orgId, 'my-role'] as const,
  /** Without filters = the list PREFIX (invalidate after any mutation); with filters = one cached list. */
  exercises: (orgId: string, filters?: Record<string, string | undefined>) =>
    filters ? (['org', orgId, 'exercises', 'list', filters] as const) : (['org', orgId, 'exercises', 'list'] as const),
  exercise: (orgId: string, exerciseId: string) => ['org', orgId, 'exercises', 'one', exerciseId] as const,
  exerciseMedia: (orgId: string, exerciseId: string) => ['org', orgId, 'exercises', 'media', exerciseId] as const,
  /** Every exercise's image in one call (the gallery). */
  exerciseImages: (orgId: string) => ['org', orgId, 'exercises', 'images'] as const,
  /** Prefix of every workout query in the org (list · one) — a workout answer carries the reader's own numbers, so an ability change stales them all. */
  workoutsRoot: (orgId: string) => ['org', orgId, 'workouts'] as const,
  workouts: (orgId: string, filters?: Record<string, string | undefined>) =>
    filters ? (['org', orgId, 'workouts', 'list', filters] as const) : (['org', orgId, 'workouts', 'list'] as const),
  workout: (orgId: string, workoutId: string) => ['org', orgId, 'workouts', 'one', workoutId] as const,
  programs: (orgId: string, filters?: Record<string, string | undefined>) =>
    filters ? (['org', orgId, 'programs', 'list', filters] as const) : (['org', orgId, 'programs', 'list'] as const),
  program: (orgId: string, programId: string) => ['org', orgId, 'programs', 'one', programId] as const,
  /** Everything in one of your programs, read-only ("Visa innehåll"). */
  programContent: (orgId: string, programId: string) => ['org', orgId, 'programs', 'content', programId] as const,
  /** Prefix of every assignment query in the org (list · mine · one) — invalidate after any assignment mutation. */
  assignmentsRoot: (orgId: string) => ['org', orgId, 'assignments'] as const,
  assignments: (orgId: string, filters?: Record<string, string | undefined>) =>
    filters ? (['org', orgId, 'assignments', 'list', filters] as const) : (['org', orgId, 'assignments', 'list'] as const),
  /** The caller's open assignments (Today). Keyed by the local date so midnight rolls over. */
  myAssignments: (orgId: string, date?: string) => (date ? (['org', orgId, 'assignments', 'mine', date] as const) : (['org', orgId, 'assignments', 'mine'] as const)),
  assignment: (orgId: string, assignmentId: string) => ['org', orgId, 'assignments', 'one', assignmentId] as const,
  /** One assignment's plan queue (program page + coach plan page; Idag reads the embedded assignment.plan). */
  plan: (orgId: string, assignmentId: string) => ['org', orgId, 'assignments', 'plan', assignmentId] as const,
  /** The caller's skipped items (history). Under assignmentsRoot so plan mutations invalidate it. */
  skippedItems: (orgId: string) => ['org', orgId, 'assignments', 'skipped', 'mine'] as const,
  /** Prefix of every session query in the org (list · mine · one) — invalidate after any session mutation. */
  sessionsRoot: (orgId: string) => ['org', orgId, 'sessions'] as const,
  sessions: (orgId: string, filters?: Record<string, string | undefined>) =>
    filters ? (['org', orgId, 'sessions', 'list', filters] as const) : (['org', orgId, 'sessions', 'list'] as const),
  mySessions: (orgId: string, filters?: Record<string, string | undefined>) =>
    filters ? (['org', orgId, 'sessions', 'mine', filters] as const) : (['org', orgId, 'sessions', 'mine'] as const),
  session: (orgId: string, sessionId: string) => ['org', orgId, 'sessions', 'one', sessionId] as const,
  /** The caller's favourite workouts in the org (slice 7b). */
  favorites: (orgId: string) => ['org', orgId, 'favorites', 'mine'] as const,
  /** The org's API keys + the generated integration prompt (slice 8). */
  apiKeys: (orgId: string) => ['org', orgId, 'api-keys'] as const,
  apiPrompt: (orgId: string) => ['org', orgId, 'api-prompt'] as const,
  connectLinks: (orgId: string) => ['org', orgId, 'connect-links'] as const,
  /** What the signed-in person can do (max heart rate, FTP, pace, a max per exercise) + their zone table. */
  abilities: (orgId: string) => ['org', orgId, 'abilities'] as const,
  /** Under `abilities` (a prefix invalidation of it refreshes these too): the catalog with the current values, the test results, the questions after a session. */
  abilityCatalog: (orgId: string) => ['org', orgId, 'abilities', 'catalog'] as const,
  abilityTests: (orgId: string, ability: string) => ['org', orgId, 'abilities', 'tests', ability] as const,
  abilityQuestions: (orgId: string) => ['org', orgId, 'abilities', 'questions', 'open'] as const,
  sessionQuestions: (orgId: string, sessionId: string) => ['org', orgId, 'abilities', 'questions', 'session', sessionId] as const,
  profile: () => ['me', 'profile'] as const,
  events: () => ['me', 'events'] as const,
  /** User-scoped (like profile/events): the explore surface has no org (spec 2026-08-28 §2.2). */
  explore: (filters?: Record<string, string | undefined>) =>
    filters ? (['explore', 'programs', 'list', filters] as const) : (['explore', 'programs', 'list'] as const),
  exploreProgram: (programId: string) => ['explore', 'programs', 'one', programId] as const,
  /** The categories in use among public programs (the filter's choices). */
  exploreCategories: () => ['explore', 'categories'] as const,
  /** The reviews of one public program (spec 2026-11-27). Invalidate ['explore'] after a review write: the lists carry the rating. */
  programReviews: (programId: string) => ['explore', 'reviews', programId] as const,
  /** User-scoped (like profile): people, follows, notifications (spec 2026-11-26 social). Invalidate the root after any follow write. */
  socialRoot: () => ['social'] as const,
  peopleSearch: (q: string) => ['social', 'people', 'search', q] as const,
  person: (userId: string) => ['social', 'people', 'one', userId] as const,
  /** A person's sessions in detail, when they share them with you (1.12.0). */
  personSessions: (userId: string) => ['social', 'people', 'sessions', userId] as const,
  personSession: (userId: string, sessionId: string) => ['social', 'people', 'sessions', userId, sessionId] as const,
  notifications: () => ['social', 'notifications', 'list'] as const,
  unreadNotifications: () => ['social', 'notifications', 'unread'] as const,
  /** The feed and every list of posts (infinite queries) — all under `postsRoot` so a like or a description edit can patch them in one walk. */
  postsRoot: () => ['social', 'posts'] as const,
  feed: () => ['social', 'posts', 'feed'] as const,
  personPosts: (userId: string) => ['social', 'posts', 'by', userId] as const,
  post: (postId: string) => ['social', 'posts', 'one', postId] as const,
  comments: (postId: string) => ['social', 'comments', postId] as const,
  likers: (postId: string) => ['social', 'likers', postId] as const,
}
