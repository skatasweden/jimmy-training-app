# Slice 7b — Favourite workouts (★, `/train/favorites`, start ad hoc) — design

Status: built autonomously 2026-08-19 (Erik: "bygg vidare på det som är smartast … jag ska iväg så
kan inte svara på frågor du får lösa det själv" — the same standing instruction as slices 3–7:
decide every open question here with its rationale so it can be revisited, never re-derived).
Roadmap row: `docs/ROADMAP.md` slice 7b. Hard dependency: slice 7 (the ad hoc start path
`POST /api/sessions/:orgId {workout_id}` — built and tested there, D4(b)) ✅. Why 7b before
slice 8: it is the last build item of the 2-day MVP cut (Day 2: "favourite workouts page (mark ★,
start ad hoc)"); the start page copy already promises "dagens pass eller dina favoritpass"; and
the server half is one table + three routes over primitives that already exist. Slice 8 (external
API) is a design-heavy piece with its own spec. Deploying 5–7(b) is a production action Erik
triggers through the deploy skill.

## 1. Outcome — what is true when slice 7b is on `main`

**End-to-end locally (workerd + local Supabase):**

1. The athlete bottom bar gains a fourth tab **Favoriter** → `/o/<orgId>/train/favorites`.
2. `/train/favorites` ("Favoritpass"): the athlete's own favourite workouts as stacked rows (name ·
   mono meta "5 övningar · 45 min" · filled ★ toggle · ghost athlete-size **"Starta passet"**).
   Below, the section **"Alla pass"**: every other live workout of the org with an empty ☆ toggle
   and the same "Starta passet" — the athlete's way to discover and star a pass (there is no
   other athlete-facing workout catalog). Empty favourites → an empty state that says to tap ★ on
   a pass. If a session is in progress, a line at the top links to it ("Du har ett pågående pass
   — Fortsätt") and any "Starta passet" lands there via the existing 409 `session_in_progress`.
3. "Starta passet" on any row → `POST /api/sessions/:orgId {workout_id}` (the slice 7 ad hoc
   shape, no assignment, no cursor) → `/train/session/<id>` — the same session page, verdicts,
   completion and history as a program day. The record shows no program/day (the snapshot has
   `program: null`, `day: null`).
4. The ★ toggle also sits in the header of the active session page (`/train/session/:id`) and of
   the athlete's record page (`/train/history/:id`) — "I liked this pass" is decided while doing
   it or right after. Tapping it → `PUT` / `DELETE /api/favorites/:orgId/:workoutId`
   (idempotent) and the star flips (TanStack invalidation of the favourites query).
5. Favourites are **per person per org** (`athlete_user_id`), written only through
   `server/favorites/*`, self-only by construction (the caller is the row's athlete; the local
   service bypass has no self → 403). Any member may favourite (coaches train too — slice 6 rule).
   A coach does NOT get a favourites route in this slice (nothing in the UI needs it); RLS lets a
   coach read the org's rows like assignments/sessions (DOMAIN §3.6 "a coach may read them") so a
   later read model needs no migration.
6. Cross-org: `/api/favorites/<orgB>/*` answers 403 for a member of A on every verb; B's workout
   id inside A answers the uniform 404 on `PUT`/`DELETE`; athlete X's list never shows Y's rows and
   X's `DELETE` never removes Y's row (keyed on the caller).

**Not in slice 7b:** a coach view of an athlete's favourites, favourites on programs or
exercises, reordering / pinning, search or tag filter on "Alla pass" (listWorkouts supports `?q=`
— add when an org has more than a screenful), a favourite count on the coach's workout list,
Realtime, exporting favourites in the GDPR export (the export also lacks assignments/sessions/logs
— recorded as ONE follow-up finding, see §7), user_events for favouriting (a preference toggle,
not an auditable account action).

## 2. Decisions

| # | Decision | Rationale |
|---|---|---|
| D1 | ONE table `workout_favorites` (`id`, `org_id` → organizations CASCADE, `athlete_user_id` → auth.users CASCADE, `workout_id` → workouts CASCADE, `created_at`), UNIQUE `(org_id, athlete_user_id, workout_id)`, FK-side index `(workout_id)`. No `updated_at` (nothing updates), no `deleted_at` (hard delete — a toggle, not a record) | DOMAIN §3.6 + PRD as written ("hard (toggle)"); the UNIQUE's leading columns `(org_id, athlete_user_id)` double as the "mine in this org" index; `org_id` makes the row a tenant row for RLS and for a future registry kind. Favourites carry no training history, so soft delete would only grow a table nobody reads |
| D2 | Protection trigger `workout_favorites_workout_org_guard` BEFORE INSERT/UPDATE: the workout's `org_id` must equal the row's (RAISE `favorite_workout_org_mismatch`, `check_violation`) — the same shape as `program_assignments_program_org_guard` | The server binds first (G3); the DB refuses even for a future engine that forgets — the slice 6 rule for every cross-table tenant pair |
| D3 | Workout FK `ON DELETE CASCADE`; a **soft-deleted** workout keeps its favourite rows but the list hides them (the read joins live workouts only); `PUT` on a soft-deleted workout → uniform 404 | Workouts are never hard-deleted in product paths (slice 4), so CASCADE only serves the org/test cascade; a restored workout gets its stars back for free; a deleted pass must not be startable or starrable, and the catalog does not show it — 404 is the truthful answer |
| D4 | **Routes** `/api/favorites`: `GET /:orgId/mine` → the caller's favourites inside the org (`[{ workout_id, created_at, workout: WorkoutSummaryDto }]`, ordered by workout name like `listWorkouts`, live workouts only, `limit` 500 like the catalog); `PUT /:orgId/:workoutId` → upsert (idempotent) → 200 `{ workout_id, favorite: true }`; `DELETE /:orgId/:workoutId` → delete own row (idempotent) → 200 `{ workout_id, favorite: false }`. Both id routes chain `requireBoundObject('workout')` (G3) and are self-only by construction (`athlete_user_id = userId`; null userId → 403) | Keying the toggle on the WORKOUT id (not a favourite id) makes both verbs idempotent — a double tap or a stale star can never 409/404 — and lets the star render from the `mine` list alone. The existing G3 primitive binds the workout; G6 needs no registry kind because no favourite is ever addressed by its own id. `OBJECT_REGISTRY`'s comment ("favorite in slice 7b") is corrected in the same PR |
| D5 | The "Alla pass" half of the page uses the EXISTING `GET /api/workouts/:orgId` (any member reads the catalog — slice 2 rule) — no second workout list endpoint; the client subtracts the favourites | Single source of truth; the summary DTO is the same one the coach list uses |
| D6 | **Start from a favourite** = the slice 7 ad hoc shape through `useStartSession({workout_id})`; 409 `session_in_progress` navigates to the open session (the same handler as Idag). The page also shows a resume line when `useMySessions({status:'in_progress'})` has a row, but keeps its start buttons (no second primary, no hidden controls — the 409 path converges) | Slice 7 D4(b) was built for exactly this; D20's "hide every start button" was an Idag rule where the resume card IS the primary — on a catalog page hiding the buttons would read as a bug |
| D7 | **Page shape**: `/train/favorites` — H1 "Favoritpass"; favourites as stacked rows (display name · mono meta · ★ icon button 44×44 with `aria-pressed` + `aria-label` · ghost athlete "Starta passet"); eyebrow section "Alla pass" with the rest (☆); empty-state copy when no favourites; tab label "Favoriter" (bottom bar becomes Idag · Program · Favoriter · Historik — 4 × 130px at 520px, still ≥44px targets). No search in this slice | DESIGN_SYSTEM athlete rules (stacked rows, ≥44px, one primary per screen — none here, every action is ghost like "Följ program"); the page is both "my favourites" and the athlete's workout catalog because the catalog is the discovery path for stars |
| D8 | **Star component** `FavoriteStar({orgId, workoutId})` (inline SVG star, `text-accent` when on) backed by `useMyFavorites(orgId)` (the set) + `useToggleFavorite(orgId)`; rendered on the favourites page rows, the active session header and the athlete record page (only when `session.workout_id` is set). Errors: a 404 (the workout was deleted meanwhile) shows the generic error line; no optimistic update — the round trip is one row | One component, one hook pair; the active session header is the natural "I like this" moment; the record page is the after-the-fact one. The coach's `CoachSessionPage` renders the SAME `SessionRecord` but NOT the star (the star lives in the athlete page wrappers, never inside the shared record) |
| D9 | **RLS**: `workout_favorites` SELECT for `authenticated` when `athlete_user_id = (select auth.uid())` OR `is_org_coach(org_id)`; no client writes; grants as slice 6 (`authenticated` SELECT; `service_role` all; REVOKE TRUNCATE) | Same shape as assignments/sessions; DOMAIN §3.6 says a coach may read; defense in depth for a future Realtime subscription |
| D10 | **GDPR export** is NOT extended in this slice; ONE new Low finding (JT-F007) records that `GET /api/user/gdpr-export` omits assignments, sessions + set logs AND favourites — to be closed in one change | Extending the export for favourites alone while sessions (health-adjacent data) are missing would be the wrong order; one row, one fix |
| D11 | Caps + identifiers (G8): `limit` fixed 500 (no client param), errors `not_found`, `forbidden`, `list_failed`, `update_failed` | Fixed identifiers, never `String(err)`; nothing user-typed crosses this API |

## 3. Database — `20260819000011_workout_favorites.sql`

```
workout_favorites
  id uuid PK DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL → organizations CASCADE,
  athlete_user_id uuid NOT NULL → auth.users CASCADE,
  workout_id uuid NOT NULL → workouts CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, athlete_user_id, workout_id)          -- doubles as the "mine in org" index
INDEX workout_favorites_workout_id_idx (workout_id)      -- FK-side
trigger  workout_favorites_workout_org_guard  BEFORE INSERT OR UPDATE OF workout_id, org_id — workouts.org_id must equal NEW.org_id
RLS      SELECT own OR is_org_coach(org_id); no client writes
grants   authenticated SELECT; service_role SELECT/INSERT/UPDATE/DELETE; REVOKE TRUNCATE
```

## 4. Server — `server/favorites/` → `/api/favorites`

| Route | Gate | Engine |
|---|---|---|
| `GET /:orgId/mine` | G1 G2 G6 (self by construction; null userId → 403) | `read.ts` `listMyFavorites` |
| `PUT /:orgId/:workoutId` | G1 G2 G3 (`requireBoundObject('workout')`) G6 (self) — live workout only (404) | `toggle.ts` `addFavorite` |
| `DELETE /:orgId/:workoutId` | G1 G2 G3 (`requireBoundObject('workout')`) G6 (self) | `toggle.ts` `removeFavorite` |

Files: `read.ts` (`FavoriteDto`, `listMyFavorites(supabase, orgId, userId)` — one query on
`workout_favorites` with the embedded workout summary select `workout:workouts(WORKOUT_SUMMARY_SELECT)`
filtered `workouts.deleted_at IS NULL`, mapped through `toWorkoutSummaryDto`, sorted by name),
`toggle.ts` (`addFavorite` → `upsert` on the UNIQUE with `ignoreDuplicates`, after checking the
workout is live inside the org via `readWorkout`-light select; `removeFavorite` → delete keyed on
`(org_id, athlete_user_id, workout_id)`), `routes.ts`. Mounted in `server/mountRoutes.ts` as
`/api/favorites`.

## 5. Frontend

- Hook `app/src/hooks/useFavorites.ts`: `useMyFavorites(orgId)` → `FavoriteItem[]` + derived
  `useFavoriteSet`, `useToggleFavorite(orgId)` (`{workoutId, on}` → PUT/DELETE, invalidates
  `qk.favorites(orgId)`); key `qk.favorites(orgId)`.
- `app/src/features/train/favorites/FavoritesPage.tsx` (+ `WorkoutRowItem`), `app/src/features/train/favorites/FavoriteStar.tsx`.
- `TrainLayout` fourth tab; `SessionPage` (ActiveSession header) + `SessionRecordPage` render `FavoriteStar`.
- Locales `favorites.json` (sv + en), `common.nav.favorites`.

## 6. Tests

- `tests/integration/favorites.test.ts` — PUT 200 `{favorite:true}` + idempotent; `mine` lists with
  the workout summary (name, exercise_count) ordered by name; DELETE 200 `{favorite:false}` +
  idempotent; soft-deleted workout disappears from `mine` and PUT on it → 404; PUT on a foreign
  /missing workout → 404; a coach may favourite; local service bypass → 403 on `mine`/PUT; start ad
  hoc from a favourite → 201 with `assignment_id null`; org cascade removes the rows; the DB guard
  refuses a cross-org insert (service role).
- `tests/security/cross-org.test.ts` — `/api/favorites/<orgB>/mine|PUT|DELETE` → 403 for A's owner;
  B's workout id inside A on PUT/DELETE → 404.
- `tests/security/athlete-scope.test.ts` — X stars W, Y's `mine` is empty; Y `DELETE` W → 200
  `{favorite:false}` but X's row survives; athletes can read `mine`.
- App: `FavoritesPage.test.tsx` (favourites vs "Alla pass" split, ★ toggle calls PUT/DELETE, "Starta
  passet" → POST `{workout_id}` → navigates, 409 → open session), `FavoriteStar.test.tsx`
  (pressed state + toggle), `TrainLayout` tab present (existing layout test if any).

## 7. Docs touched in the same PR

`ARCHITECTURE_PRD.md` (favorites/ row ✅, `workout_favorites` row ✅, `/train/favorites` row ✅,
`/train/session/:id` + `/train/history/:id` mention the star), `docs/ROADMAP.md` (slice 7b ✅),
`docs/DOMAIN-MODEL.md` §3.6 (reconciled: UNIQUE order, hard delete, coach RLS read, no coach route),
`supabase/MIGRATIONS.md`, `docs/DIRECTORY_STRUCTURE.md`, `app/FRONTEND.md`, `app/DESIGN_SYSTEM.md`
(bottom bar 4 tabs; the star), `PENDING-SECURITY-REVIEW.md` (queue row + gate report G1–G9 +
JT-F007 GDPR export completeness), `server/middleware/org-access.ts` comment.
