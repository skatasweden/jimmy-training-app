# Frontend Architecture

Complete guide to the React frontend at `app/`. Read this before touching any frontend code. It is
keyholder's `app/FRONTEND.md` shape applied to this project — but **without keyholder's documented
"direct Supabase reads" exceptions**: here every business read goes through `/api/*` from day one.

## Tech Stack

- **React 19** + TypeScript strict
- **Vite** (root `app/`, config at repo root) + **`@cloudflare/vite-plugin`** — `npx vite --port 5190`
  serves the SPA with HMR **and** runs the API Worker in workerd on the same origin. No proxy, no
  API port, no `VITE_API_*`. Frontend calls relative `/api/...`
- **TanStack Query 5** — all server state (no Redux/Zustand)
- **React Router 7**
- **Supabase JS** — auth (+ Realtime) only
- **Tailwind 3** with design tokens (see `DESIGN_SYSTEM.md`)
- **i18next / react-i18next** — Swedish source, English parity, from the first page

## Provider stack (boot order)

```
StrictMode
  └─ QueryClientProvider (staleTime 60s, retry 1)
      └─ AuthProvider (Supabase session; logs login/logout events to /api/user)
          └─ BrowserRouter
              └─ App (routes)
                  ├─ public: /login /signup /forgot-password /reset-password (/accept-invite — slice 2b, deferred)
                  ├─ ProtectedRoute → /konto (user-scoped, no org)
                  ├─ ProtectedRoute → / (OrgPickerPage — explicit choice, never auto-jump)
                  └─ ProtectedRoute → /o/:orgId/*
                       └─ OrgProvider (org from URL param; membership + role loaded via /api)
                            ├─ /o/:orgId/coach/*  → RoleGate(owner|coach) → CoachLayout (AppShell, wide) → page
                            └─ /o/:orgId/train/*  → TrainLayout (AppShell, narrow) → page
```

**Key rules:** `OrgProvider` reads `orgId` from the URL — never from localStorage as truth (a
"last org" hint may pre-select in the picker, nothing more). Coach pages are role-gated in the UI
for UX only; the server enforces.

## Data flow

```
Frontend (SPA)                 Worker (Hono, workerd, same origin)  Supabase (:54621)
authFetch('/api/...') ──────►  auth middleware (JWT | fs_live_)
  adds Bearer JWT              requireMembership / requireRole
                               requireSelfOrCoach / assertBelongsToOrg
                               engine (business logic) ───────────► Postgres (service role)
  ◄──── JSON ─────────────────
supabase.auth.*  ──────────────────────────────────────────────────► Supabase Auth (direct)
supabase.channel() (lib/realtime.ts) ─────────────────────────────► Realtime (direct, invalidation only)
```

**Rule:** the ONLY direct Supabase calls from the frontend are `supabase.auth.*` and Realtime
subscriptions used to invalidate TanStack caches. No `supabase.from(...)`, no `supabase.rpc(...)`
for business data. If you think you need one, add an endpoint.

**Media (slice 3 + 3b):** `<img>`/`<video>` cannot send a Bearer header, so the page loads media
from a **signed Storage URL** minted by the server after `requireMembership` (1 h): exercises via
`GET /api/exercises/:orgId/:id/media-urls`, workout/program covers as `cover_url` embedded in every
read DTO (no second request). The frontend never holds Storage credentials, never lists a bucket, and
uploads go through the Worker (`PUT …/media/:kind`, `PUT …/cover`), never straight to Storage.
`components/media/MediaSlot` is the ONE upload slot (exercise image/video, covers);
`components/media/CoverImage` the ONE image primitive (`thumb` 3:2 with an initial placeholder,
`hero` that renders nothing without an image); `lib/media.ts` mirrors the server caps.

**Coach editors autosave (2026-08-28, spec
`docs/superpowers/specs/2026-08-28-editor-drilldown-autosave-design.md`):** the exercise, workout
and program EDIT pages have no "Spara" button — every change saves itself through the ONE engine
`hooks/useAutosave.ts` (debounce per change class: meta text 1 s; workout-row/program-day text 2 s
— every days PUT rebuilds follower plan queues; structural clicks flush immediately; blur, unmount
and `beforeunload` flush whatever is pending, which is what makes drill-down navigation lossless).
The engine serializes via a validity gate (`serialize` → `null` is never written), dedupes
identical payloads by fingerprint, never runs two writes at once, and coalesces mid-flight edits
into one follow-up. `components/ui/SaveStatusChip` shows the state (Sparad ✓ / Sparar … / Väntar /
Kunde inte spara + retry) in the `PageHeader`; the CREATE (`/new`) pages keep their explicit
submit (a record must exist before PATCH/PUT can autosave). Drill-down: workout names in the
program builders and exercise names in the workout rows are `Link`s carrying
`state.from = { label, to }`; `components/ui/BackLink` (the ONE back link) renders "Tillbaka till
{parent}" from that state, falling back to the list on deep links/reloads.

**The workout studio (2026-12-18, spec `docs/superpowers/specs/2026-12-18-desktop-builder-studio-design.md`):**
`features/build/workouts/useWorkoutEditor.ts` holds the workout editor's state and its two
autosaves (meta PATCH, rows PUT; a new row's local key survives the save that gives it an id) —
the phone page and the studio render the same hook. `WorkoutEditorPage` picks the layout with
`useIsDesktop()`. While a studio is mounted, `components/shell/chrome.tsx` (`ChromeProvider`,
`useStudioChrome`) folds the AppShell sidebar away and `PageColumn column="studio"` drops the page
column's cap and padding. `features/build/studio/StudioContext.tsx` is the studio's scope: the
active editor the library adds into, the library mode (browse / similar / swap) and the pane state
(`localStorage['studio.panes']`).

**The program studio (2026-12-18, same spec §8):** `features/build/programs/useProgramEditor.ts`
holds the program editor's state and its two autosaves (meta PATCH, days PUT; the meta is flushed
before the days, and a new day keeps its local key when the save gives it an id) — the phone page
and `studio/ProgramStudio.tsx` render the same hook; `ProgramEditorPage` picks the layout with
`useIsDesktop()`. The studio edits the selected day's workout in place with `useWorkoutEditor`
(through `RowsPane`), so both engines' status is ONE chip (`combineStatus`); switching days flushes
the workout first, and a day whose workout is still saving (`useIsMutating` on
`workoutRowsMutationKey`) waits before it loads. Where a new day goes is pure
(`studio/program-target.ts`).

## Lib files

| File | Exports | Purpose |
|---|---|---|
| `lib/supabase.ts` | `supabase` | Singleton client (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) |
| `lib/api-client.ts` | `authFetch(input, init?)`, `apiJson<T>(path, init?)`, `ApiError`, `NetworkError` | Adds `Authorization: Bearer <jwt>` to a **relative** `/api/...` call. There is no `API_BASE` / `api-base.ts`: the Worker serves the SPA and the API on one origin in dev and prod (`docs/RUNTIME-PARITY.md`). A network failure (fetch `TypeError`) on GET/HEAD is retried once after 300 ms; a persisting one — or one on a write, which is never replayed — rejects with `NetworkError` |
| `lib/api-errors.ts` | `apiErrorText(err)` | The one translated fallback sentence for a failed call: `common:error.network` ("Ingen anslutning — försök igen.") for `NetworkError`, `common:error.generic` for everything else. Pages use it in every `catch` / `isError` branch they do not handle by error code |
| `lib/query-client.ts` | `queryClient` | staleTime 60 s, gcTime 10 min, retry 1, no refetch on focus |
| `lib/auth.tsx` | `AuthProvider`, `useAuth()`, `roleLanding` | `session`, `user`, `loading`, `signIn`, `signUp`, `signOut`; `roleLanding(orgId, role)` picks the surface for `/o/:orgId` index and the org picker |
| `lib/LocaleSync.tsx` | `LocaleSync` | Mounted once in `main.tsx` inside `AuthProvider`; applies `profile.locale` to i18next after login — the profile is the source of truth across devices |
| `lib/auth-errors.ts` | `loginErrorText`, `signupErrorText`, `passwordErrorText`, `PASSWORD_MIN_LENGTH` | Swedish-facing error text from Supabase auth errors |
| `lib/safe-redirect.ts` | `safeRedirectPath()` | validates a `?redirect=` value against open-redirect before navigating |
| `lib/password-change.ts` | `changePassword()`, `requestReauthCode()` | the reauth-aware (GoTrue nonce) password flow shared by all surfaces |
| `lib/org-context.tsx` | `OrgProvider`, `useActiveOrg()` | `{ orgId, org, role }` from the URL param + `GET /api/organizations/:orgId` and `/api/organizations/:orgId/my-role` (not `/me`) |
| `lib/org-href.ts` | `useOrgHref()` | `href('/coach/programs')` → `/o/<orgId>/coach/programs` |
| `lib/use-media-query.ts` | `useMediaQuery(query)`, `useIsDesktop()` (≥ 1024px), `useIsWide()` (≥ 1280px) | `useSyncExternalStore` over `matchMedia`; false when `matchMedia` is absent (jsdom) — absent means phone. The ONE switch between a phone page and a desktop studio |
| `lib/workout-rows.ts` | `starterDraft`, `insertAfter`, `moveBlock`, `isContiguous`, `groupAsSuperset`, `ungroup`, `swapExercise`, `removeKeys` (+ `undo`) | Pure list operations on `RowDraft[]` shared by the phone builder and the studio; an undone removal comes back without its id (the save deleted it) |
| `lib/query-keys.ts` | `qk` | `qk.orgs()`, `qk.org(orgId)`, `qk.myRole(orgId)`, `qk.members(orgId)`, `qk.profile()`, `qk.events()` |
| `locales/index.ts` | default export (i18next instance), `resources` | i18n init — sv default, en, `t()` everywhere (there is no `lib/i18n.ts`) |

## Hooks

Built in slice 1:

| Hook | Endpoint | Notes |
|---|---|---|
| `useOrganizations()`, `useCreateOrganization()`, `useOrganization(orgId)`, `useMyRole(orgId)`, `useUpdateOrganization(orgId)` | `/api/organizations*` | picker, create, org detail/role, settings |
| `useMembers(orgId)`, `useChangeMemberRole(orgId)`, `useRemoveMember(orgId)` | `/api/organizations/:orgId/members*` | coach |
| `useExercises(orgId, filters)`, `useExercise(orgId, id)`, `useCreateExercise`, `useUpdateExercise`, `useDeleteExercise`, `useUploadExerciseMedia` (raw `PUT …/media/:kind`), `useRemoveExerciseMedia`, `useExerciseMediaUrls` (signed URLs, staleTime 50 min) | `/api/exercises/:orgId*` | slice 3 ✅ — coach edits, any member reads; closed lists (`MOVEMENT_PATTERNS`, `LOAD_TYPES`, `EQUIPMENT`, `MEDIA_LIMITS`) mirror `server/exercise/*` |
| `useWorkouts(orgId, {q, tag})`, `useWorkout(orgId, id)`, `useCreateWorkout`, `useUpdateWorkout` (meta PATCH), `useReplaceWorkoutRows` (`PUT …/rows` — the whole ordered list, ids kept), `useDeleteWorkout`, `useDuplicateWorkout`, `useUploadWorkoutCover` (raw `PUT …/cover`) / `useRemoveWorkoutCover` (slice 3b) | `/api/workouts/:orgId*` | slice 4 ✅ — `LOAD_KINDS`, `WORKOUT_LIMITS` and the `Prescription` types mirror `server/workout/*`; the builder edits a `RowDraft` (`lib/prescription.ts`) and expands it to per-set targets on save; a stored row whose sets do not share one target kind and one load kind is not expressible in that model and is kept as `RowDraft.raw` — shown read-only, sent back untouched (`isExpressible`, `rewriteDraft`); `fmtLoad` writes load values in the reader's number format (`lib/number.ts` `formatNumber`) |
| `usePrograms(orgId, {q, mode})`, `useProgram(orgId, id)`, `useCreateProgram`, `useUpdateProgram` (meta PATCH — mode only while the program has no days), `useReplaceProgramDays` (`PUT …/days` — the whole list, ids kept), `useDeleteProgram`, `useDuplicateProgram`, `useUploadProgramCover` / `useRemoveProgramCover` (slice 3b) | `/api/programs/:orgId*` | slice 5 ✅ — `SCHEDULE_MODES`, `PROGRAM_LIMITS` and the DTO types mirror `server/program/*`; the editors hold a `DayDraft` list (`lib/program-days.ts`); array order = sequence / slot order (positions are server-owned) |
| `useAssignments(orgId, {athlete_user_id, program_id, status})` (coach: all; athlete: own rows), `useMyAssignments(orgId)` (own open + the embedded plan, keyed by the local date), `useAssignment(orgId, id)` (+ `days`, + `plan`), `useCreateAssignment` (coach), `useSelfAssign` ("Följ program"), `useUpdateAssignment` (start_date/notes, coach), `useAssignmentTransition` (pause/resume/complete/cancel) — every mutation invalidates `qk.assignmentsRoot(orgId)`; every call carries `?date=localToday()` | `/api/assignments/:orgId*` | slice 6 ✅ — `Plan`/`PlanItem`/`Assignment` types mirror `server/assignment/shared.ts` + `server/assignment-plan/{next,read}.ts`; the client never computes "next" — `lib/schedule.ts` only turns the `Plan` DTO into sentences (`progressLabel`, `itemName`, `itemMeta`, `formatShortDate`, `isOpen`, `weekdayKey`) |
| `usePlan(orgId, assignmentId)` (`GET …/plan`, `enabled: !!orgId && !!assignmentId` — the program page + coach plan page; Idag reads the embedded `assignment.plan` instead), `useSkipPlanItem`/`useCompletePlanItem` (`POST …/items/:id/skip\|done`), `useReorderPlan` (`POST …/plan/reorder {item_ids, plan_version}` — **optimistic**: `setQueryData` on plan + `/mine`, rolls back + refetches on `409 plan_changed`), `useAddPlanItem`/`useRemovePlanItem` (`POST …/items` / `DELETE …/items/:id`), `useMovePlanItem` (`POST …/items/:id/move {scheduled_date}`, weekly only), `useMySkippedItems(orgId)` (`GET …/mine/skipped` — history), `plannedIds(plan)` (helper: the ordered ids `reorder`/`move-to-next` send) — every mutation invalidates `qk.assignmentsRoot(orgId)` (covers `qk.plan`, `qk.myAssignments`, `qk.assignment`) + `qk.skippedItems(orgId)`; `useCompletePlanItem` also invalidates `qk.sessionsRoot(orgId)` | `/api/assignments/:orgId/:assignmentId/plan*`, `GET …/mine/skipped` | ✅ 2026-08-24 (`app/src/hooks/usePlan.ts`) — mirrors `server/assignment-plan/*`; `useAdvanceAssignment` is DELETED (replaced by skip/done) |
| `useSessions(orgId, {athlete_user_id, assignment_id, status, limit})` (coach: all; athlete: own rows), `useMySessions(orgId, {status, limit})` (history + the in-progress probe), `useSession(orgId, id)` (snapshot + logs), `useStartSession` (`{assignment_id, plan_item_id}` or `{workout_id}` — 2026-08-24, was `{assignment_id, program_day_id}`), `useRecordVerdict(orgId, sessionId)` (`PUT …/rows/:position` — Klar / Justera / Hoppade över), `useCompleteSession` (`?date=localToday()`), `useAbandonSession`, `useCorrectSession` — mutations invalidate `qk.sessionsRoot(orgId)` AND `qk.assignmentsRoot(orgId)` (a completed session may finish a plan item); `useEndSession` (`{sessionId, how: 'pause'|'finish'}` → abandon / complete, a 409 = already ended → fine) — the switch dialog's two ways out; `ApiError.body` carries the 409 `session_in_progress` → `session_id`, which `features/train/session/useStartFlow.tsx` turns into the switch dialog (2026-11-26): EVERY start button (Idag, the bonus list, the program page, Favoriter, Rätta) runs through `useStartFlow(orgId).begin(run, onError)` and renders its `sheet` — Pausa (abandon → "Ej klart", the plan item stays planned) / Avsluta (complete with what is logged) / Avbryt, then the same start again and the training page | `/api/sessions/:orgId*` | slice 7 ✅ — `Session`/`SessionListItem`/`SetLog`/`Snapshot` mirror `server/session/shared.ts` + `snapshot.ts`; `lib/session.ts` only presents (`verdictOf`, `verdictLabel`, `summaryLabel`, `sessionTitle`, `actualFields`, `prefillFromPrescribed` — the client's prefill mirrors the server's done-copy, the server still decides what is written, `actualsLabel`, `formatDate/formatTime`, `parseNum`) |
| `useMyFavorites(orgId)` (my starred workouts with the embedded `WorkoutSummary`), `useToggleFavorite(orgId)` (`{workoutId, on}` → idempotent `PUT`/`DELETE …/:workoutId`, invalidates `qk.favorites(orgId)`) | `/api/favorites/:orgId/*` | slice 7b ✅ — `FavoriteItem` mirrors `server/favorites/read.ts`; the star's state is derived from the list (no per-workout query) |
| `useProfile()`, `useUpdateProfile()`, `useUserEvents()` (+ `downloadGdprExport()`) | `/api/user/*` | `/konto` |
| `useAbilities(orgId)`, `useSetMetric(orgId)` (`{metric, value}` — a number → `PUT`, null → `DELETE`), `useSetExerciseMax(orgId)` (`{exerciseId, input: {one_rm_kg} \| {from_set: {weight_kg, reps, formula?}}}`), `useDeleteExerciseMax(orgId)` | `/api/abilities/:orgId[/metrics/:metric \| /exercises/:exerciseId]` | 2026-11-23 ✅ — `Abilities` mirrors `server/ability/read.ts` (metrics, a max per exercise with entered / estimated / effective / suggestion, the person's zone table); every write answers the fresh abilities → `setQueryData(qk.abilities(orgId))` and invalidates `qk.workoutsRoot(orgId)` (a workout answer carries the reader's own numbers in `coach.steps[].guide`); `features/coach/abilities/AbilitiesPage.tsx`. `lib/coach.ts` words a guide for the player (`levelWord`, `guideChips`, `kgBasis`, `previousText`) — the numbers themselves always come from the server |
| `usePeopleSearch(q)`, `usePerson(userId)`, `useFollow`, `useUnfollow`, `useAcceptFollower`, `useDeclineFollower`, `useRemoveFollower`, `useNotifications`, `useMarkNotificationsRead`, `useUnreadNotifications(userId)` (`hooks/useSocial.ts`); `useUploadAvatar`, `useRemoveAvatar` (`hooks/useProfile.ts`) | `/api/social/people[?q= \| /:userId[/follow]]`, `/api/social/followers[/:userId[/accept\|/decline]]`, `/api/social/following`, `/api/social/notifications[/unread\|/read]`, `/api/user/profile/avatar` | 2026-11-26 ✅ social part 3 — user-scoped keys under `qk.socialRoot()`; every follow write invalidates the root. The bell's badge: `lib/realtime.ts` `onUserTableChange('notifications', 'recipient_id', me)` (INSERT + UPDATE filtered, DELETE unfiltered — a filtered DELETE drops events) invalidates `qk.socialRoot()`, plus a 2 min poll |
| `useExplorePrograms({q, category, creator})`, `useExploreProgram(id)`, `useFollowProgram()` (POST `…/follow?date=` → `{org_id, program_id, assignment_id}`, invalidates `qk.assignmentsRoot(org_id)` + `qk.orgs()`; 409 `already_assigned` handled in the page) | `/api/explore/programs[/:id[/follow]]` | 2026-08-28 — USER-scoped (no `enabled: !!orgId`, keys `qk.explore`/`qk.exploreProgram`); DTOs mirror `server/explore/shared.ts`; `/utforska` pages must not use `useActiveOrg`/`useOrgHref` (no OrgProvider there) |

Planned (later slices):

| Hook | Endpoint | Notes |
|---|---|---|
| `useOpenOrganizations()` / `useJoinOrganization()` | `GET /api/organizations/open`, `POST /api/organizations/:orgId/join` | slice 2 ✅ — any signed-in user; picker shows "Följ"; join invalidates `['orgs']` (own list + open list) |
| `useInvitations(orgId)` | `/api/invitations/:orgId` | coach — slice 2b, deferred |
| `useToday(orgId)` | `GET /api/athlete/:orgId/today` | not needed — `useMyAssignments` + `useMySessions({status:'in_progress'})` carry the Today page (slice 7) |
| `useApiKeys(orgId)` + `useMintApiKey`/`useRevokeApiKey`, `useApiPrompt(orgId)` | `/api/api-keys/:orgId[/:keyId]`, `GET /api/v1/prompt?org_id=` (text) | key shown once (slice 8, `features/coach/api/ApiKeysPage.tsx`) |

`components/ui/` first set: `Badge`, `Button`, `Card`, `EmptyState`, `Field`, `Input`,
`PageHeader`, `Rows`/`Row`, `Segmented`, `components/shell/AppShell` (+ `nav-tree.ts`, `OrgSwitcher`); slice 3 added `ChipGroup` /
`ChipMultiGroup` (toggle chips for >4 options) and `Textarea`; slice 3b added `components/media/`
(`MediaSlot`, `CoverImage`); 2026-08-24 (plan queue) added `components/ui/Sheet.tsx` (the bottom
overlay — `role="dialog" aria-modal`, closes on navigation/Escape/scrim — extracted from
`AppShell`'s `MenuSheet`, which now re-uses it: ONE overlay primitive) and
`components/ui/SortableRows.tsx` (THE drag-to-reorder primitive: `@dnd-kit/core` +
`@dnd-kit/sortable`, `PointerSensor`+`TouchSensor`+`KeyboardSensor`, `⋮⋮` handle, ↑/↓ buttons as
the keyboard/test path — used by the athlete queue now, by the coach builders in PR 2 of the plan
queue slice, `DESIGN_SYSTEM.md` has the rule). `lib/image-compress.ts`
(`compressImage(file)` — canvas ≤1600 px JPEG before upload, falls back to the original file). Plus `components/ProtectedRoute.tsx`, `components/RoleGate.tsx`,
`components/NotFoundPage.tsx` (uniform denial rendering — see CLAUDE.md URL-scoped org routing).

`features/train/plan/` (2026-08-24, the athlete surface):
`PlanList.tsx` (the grouped queue — Klara collapsed · Nästa · Kommande (`SortableRows` when
editing) · Valfria; props `{plan, canEdit, onStart, sessionHref}`),
`PlanItemRow.tsx` (one row's name + meta, shared by KOMMANDE/Klara/Valfria and the NÄSTA card),
`PlanItemPanel.tsx` (the inline row panel — Starta nu · Hoppa över → `SkipPanel` · Flytta upp till
nästa · Gjort utanför appen · Flytta till annan dag (weekly) · Ta bort (athlete-added only)), `SkipPanel.tsx` (the reason `ChipGroup` — "Annat" chosen from the start, always one chosen — + an optional one-line comment, stored as "Ont – knät"; 2-col actions, used
inside `PlanItemPanel` and directly on the NÄSTA card), `DoSomethingElseSheet.tsx` (the ONE `Sheet`
overlay on Idag: Favoriter → Kommande i planen → Alla pass, each row a ghost "Starta" + quiet
"Lägg in i planen" — row emphasis, not a second primary; the screen's one green stays the NÄSTA
card's Starta passet). `lib/schedule.ts` is now the plan's presentation helpers (`itemName`,
`itemMeta`, `progressLabel`, `weekdayKey`) — `isDayDone`/`dayName`/`dayMeta` are gone, status lives
on the item.

Every hook: `enabled: !!orgId`, keys from `query-keys.ts`, `authFetch` only.

## Query keys

Pattern `queryKeys.<domain>.<method>(orgId, ...)`, e.g. `['org', orgId, 'programs', 'list']`.
Invalidate by prefix after mutations. Athlete-scoped keys include the athlete user id.

## Adding a new page

1. Create `app/src/features/<surface>/<name>/<Name>Page.tsx` (`coach/` or `train/`).
2. Register the route in `App.tsx` under `/o/:orgId/coach/*` or `/o/:orgId/train/*`.
3. Nav: add the leaf to `components/shell/nav-tree.ts` — the desktop sidebar, the phone's five-tab bottom bar and the phone's Konto sheet (`accountMenu`) render from it (a bottom-bar tab or sheet row also needs an icon in `components/shell/icons.tsx`).
4. `useActiveOrg()` for `orgId`; `useOrgHref()` for links.
5. Hook in `hooks/` with a key in `query-keys.ts`; `authFetch` only.
6. All text via `t('feature.x.y')` in `locales/sv/*.json` + `en/*.json`.
7. Follow `DESIGN_SYSTEM.md`; update `ARCHITECTURE_PRD.md` §4.

**The one page outside this recipe:** the public start page at `/` (`features/start/`) is a
marketing landing, not an app surface. It ports the TUR reference design 1:1 (`start.css`, every
rule scoped under `.start-page`, own fonts) and deliberately does not use `DESIGN_SYSTEM.md`
tokens. Change its copy in `locales/*/common.json` under `start.*`; change its look in `start.css`
only. Never import `start.css` anywhere else.

## New-user flows (2026-08-28 — the personal space)

**Everyone:** signup → confirm mail → the session bootstrap (`AuthProvider`) POSTs
`/api/user/personal-org` (idempotent — the backfill covers old accounts) → `/` sees exactly ONE
org (the personal space) and **auto-forwards** to `/o/<personalOrgId>/coach`. The coach Hem
shows the welcome card while the space is empty: follow an open org (inline "Följ"), build your
first program (and, once `/utforska` exists, explore public programs). Full menu from the first
second — no organization ceremony.

**Multi-org users** (e.g. a Finsk Sisu athlete): `/` keeps the picker (personal space listed
first as "Mitt utrymme"); the sidebar's Organisationer link passes `state.picker = true`, so an
explicit visit never auto-forwards. Creating a REAL org stays in the picker ("Ny organisation").
The athlete "Följ" flow on open orgs is unchanged. (Invite-email flow via
`/accept-invite?token=` — slice 2b, deferred.)

## Environment

| File | Var | Value |
|---|---|---|
| `app/.env` | `VITE_SUPABASE_URL` | `http://127.0.0.1:54621` |
| `app/.env` | `VITE_SUPABASE_ANON_KEY` | local publishable key |
| `app/.env.production` / `.env.staging` | same | hosted values (build time; `CLOUDFLARE_ENV=staging` selects staging) |

No `VITE_API_*` — the API is on the same origin. Server-side values live in `.dev.vars` at the
repo root (never `VITE_`-prefixed, never in the bundle).

## Commands (from the repo root — one package root)

```bash
npx vite --port 5190                # dev: SPA (HMR) + Worker in workerd
npx tsc --noEmit -p app             # app typecheck — NEVER a bare `npx tsc`
npm run test:app                    # app unit tests (jsdom)
npx vite build                      # builds SPA + Worker into one deployable artifact
```
