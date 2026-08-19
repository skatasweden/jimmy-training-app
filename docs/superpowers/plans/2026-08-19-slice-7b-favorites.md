# Slice 7b — Favourite workouts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An athlete can star workouts, see them on `/train/favorites` (plus the org's other workouts) and start any of them as an ad hoc session.

**Architecture:** One new table `workout_favorites` (data + protection only), one new server domain `server/favorites/` (`/api/favorites`: `GET /:orgId/mine`, `PUT|DELETE /:orgId/:workoutId`, idempotent, self-only by construction, `requireBoundObject('workout')` for G3), one hook pair + one page + one star component on the athlete surface. Starting reuses slice 7's `POST /api/sessions/:orgId {workout_id}`.

**Tech Stack:** Postgres (Supabase local 54621), Hono on workerd, React 19 + TanStack Query 5 + react-router 7 + i18next, vitest (workerd pool for server, jsdom for app).

**Spec:** `docs/superpowers/specs/2026-08-19-slice-7b-favorites-design.md`

## Global Constraints

- Work in the worktree `../jt-slice-7b-favorites` on `work/slice-7b-favorites`; dev server port **5195**; never touch the user's folder.
- Code/comments/docs English; UI text Swedish via `t()` with English added in the same PR; locale JSON keys sorted (`npm run lint:locales`).
- No `String(err)` to clients; fixed error identifiers only: `not_found`, `forbidden`, `list_failed`, `update_failed`.
- Every route behind `requireMembership`; id routes chain `requireBoundObject(supabase, 'workout', 'workoutId')`; writes self-only (`userId` null → 403).
- Migration: `(select auth.uid())` in RLS, `SET search_path = public, pg_temp` on functions, REVOKE EXECUTE on trigger functions from PUBLIC/anon/authenticated, explicit grants.
- Athlete UI: ≥44px targets, 16px inputs, stacked rows, no primary on the favourites page (ghost athlete buttons).
- Tests run with `npx vitest run <file>` (server, workerd) and `npm run test:app -- <file>` (app).

---

### Task 1: Migration `workout_favorites`

**Files:**
- Create: `supabase/migrations/20260819000011_workout_favorites.sql`
- Modify: `supabase/MIGRATIONS.md` (ledger row)

**Interfaces:**
- Produces: table `public.workout_favorites (id, org_id, athlete_user_id, workout_id, created_at)`, UNIQUE `(org_id, athlete_user_id, workout_id)`, trigger `workout_favorites_workout_org_guard`.

- [ ] **Step 1: Write the migration**

```sql
-- 20260819000011_workout_favorites.sql
-- Slice 7b (favourite workouts, docs/ROADMAP.md row 7b): a member's own list of favourite
-- workouts inside an org. Data + protection only — who may favourite, what is listed and the
-- ad hoc start live in server/favorites/* and server/session/*.
--   * Hard delete (a toggle, not a record): no deleted_at, no updated_at.
--   * UNIQUE (org_id, athlete_user_id, workout_id) — also the "mine in this org" index.
--   * Protection trigger: the workout's org must equal the row's org (cross-tenant guard).
--   * RLS: own rows, or owner/coach of the org (is_org_coach) — no client writes.

CREATE TABLE public.workout_favorites (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  athlete_user_id  uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workout_id       uuid NOT NULL REFERENCES public.workouts(id) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workout_favorites_unique UNIQUE (org_id, athlete_user_id, workout_id)
);
COMMENT ON TABLE public.workout_favorites IS
  'a member''s favourite workouts inside an org (slice 7b). Toggled through PUT/DELETE /api/favorites/:orgId/:workoutId (server/favorites/toggle.ts); listed by GET …/mine. Hard delete — a preference, not a record.';

-- FK-side: "who favourited this workout" (cascade, future coach count)
CREATE INDEX workout_favorites_workout_id_idx ON public.workout_favorites (workout_id);

-- ── protection trigger: the workout must belong to the same org as the row ─────────────────
CREATE OR REPLACE FUNCTION public.workout_favorites_workout_org_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid;
BEGIN
  SELECT org_id INTO v_org FROM public.workouts WHERE id = NEW.workout_id;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'favorite_workout_missing' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF v_org <> NEW.org_id THEN
    RAISE EXCEPTION 'favorite_workout_org_mismatch' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_workout_favorites_workout_org_guard
  BEFORE INSERT OR UPDATE OF workout_id, org_id ON public.workout_favorites
  FOR EACH ROW EXECUTE FUNCTION public.workout_favorites_workout_org_guard();
REVOKE EXECUTE ON FUNCTION public.workout_favorites_workout_org_guard() FROM PUBLIC, anon, authenticated;

-- ── RLS: own rows, or owner/coach of the org; no client writes ─────────────────────────────
ALTER TABLE public.workout_favorites ENABLE ROW LEVEL SECURITY;

CREATE POLICY workout_favorites_select_own_or_coach ON public.workout_favorites
  FOR SELECT TO authenticated
  USING (athlete_user_id = (select auth.uid()) OR public.is_org_coach(org_id));

-- ── table grants (supabase/MIGRATIONS.md "Explicit table grants") ──────────────────────────
GRANT SELECT                         ON public.workout_favorites TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workout_favorites TO service_role;
REVOKE TRUNCATE ON public.workout_favorites FROM anon, authenticated;
```

- [ ] **Step 2: Apply locally and lint**

Run: `npx supabase migration up && npx supabase db lint --level warning`
Expected: migration applied, no new lint warnings.

- [ ] **Step 3: Add the ledger row in `supabase/MIGRATIONS.md`** (same table as 0010: file · slice · what).

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20260819000011_workout_favorites.sql supabase/MIGRATIONS.md
git commit -m "feat(favorites): workout_favorites migration — unique per member/workout, org guard trigger, own-or-coach RLS"
```

### Task 2: Server domain `server/favorites/` + mount + integration test

**Files:**
- Create: `server/favorites/read.ts`, `server/favorites/toggle.ts`, `server/favorites/routes.ts`
- Modify: `server/mountRoutes.ts` (+1 import, +1 route line), `server/middleware/org-access.ts:~149` (comment)
- Test: `tests/integration/favorites.test.ts`

**Interfaces:**
- Produces: `FavoriteDto { workout_id: string; created_at: string; workout: WorkoutSummaryDto }`; `listMyFavorites(supabase, orgId, userId): Promise<FavoriteDto[] | null>`; `addFavorite(supabase, orgId, userId, workoutId): Promise<{ok:true}|{ok:false;status:404|500;error:string}>`; `removeFavorite(...)` same shape; routes `GET /api/favorites/:orgId/mine`, `PUT|DELETE /api/favorites/:orgId/:workoutId` → `{ workout_id, favorite: boolean }`.

- [ ] **Step 1: Write the failing integration test** `tests/integration/favorites.test.ts`

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, admin, api, createOrgAs, createTestUser, deleteOrg, deleteTestUser, type TestUser } from '../helpers/users'

interface FavDto { workout_id: string; created_at: string; workout: { id: string; name: string; exercise_count: number } }
const json = async <T,>(res: Response) => (await res.json()) as T
const NIL = '00000000-0000-0000-0000-000000000000'

/** Slice 7b — favourite workouts: idempotent PUT/DELETE keyed on the workout, own list, ad hoc start. */
describe('favorites', () => {
  let owner: TestUser, alva: TestUser, orgId: string, passA: string, passB: string
  beforeAll(async () => {
    ;[owner, alva] = await Promise.all([createTestUser('fav-own'), createTestUser('fav-alva', 'Alva')])
    orgId = (await createOrgAs(owner, 'Fav Org')).id
    await addMember(orgId, alva.id, 'athlete')
    const ex = await json<{ id: string }>(await api('POST', `/api/exercises/${orgId}`, owner.token, { name: 'Fav squat' }))
    const P = { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] }
    passA = (await json<{ id: string }>(await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Ben', est_duration_min: 45, rows: [{ exercise_id: ex.id, prescription: P }] }))).id
    passB = (await json<{ id: string }>(await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Armar', rows: [] }))).id
  })
  afterAll(async () => { await deleteOrg(orgId); await Promise.all([owner, alva].map((u) => deleteTestUser(u.id))) })

  it('PUT stars (idempotent), mine lists live workouts by name with the summary, DELETE unstars (idempotent)', async () => {
    expect(await json(await api('GET', `/api/favorites/${orgId}/mine`, alva.token))).toEqual([])
    const p1 = await api('PUT', `/api/favorites/${orgId}/${passA}`, alva.token)
    expect(p1.status).toBe(200)
    expect(await json(p1)).toEqual({ workout_id: passA, favorite: true })
    expect((await api('PUT', `/api/favorites/${orgId}/${passA}`, alva.token)).status).toBe(200)
    expect((await api('PUT', `/api/favorites/${orgId}/${passB}`, alva.token)).status).toBe(200)
    const mine = await json<FavDto[]>(await api('GET', `/api/favorites/${orgId}/mine`, alva.token))
    expect(mine.map((f) => f.workout.name)).toEqual(['Armar', 'Ben'])
    expect(mine[1].workout.exercise_count).toBe(1)
    expect(mine[1].workout_id).toBe(passA)
    const d = await api('DELETE', `/api/favorites/${orgId}/${passB}`, alva.token)
    expect(await json(d)).toEqual({ workout_id: passB, favorite: false })
    expect((await api('DELETE', `/api/favorites/${orgId}/${passB}`, alva.token)).status).toBe(200)
    expect((await json<FavDto[]>(await api('GET', `/api/favorites/${orgId}/mine`, alva.token))).map((f) => f.workout_id)).toEqual([passA])
    // the owner's list is their own (empty) — coaches may favourite too
    expect(await json(await api('GET', `/api/favorites/${orgId}/mine`, owner.token))).toEqual([])
    expect((await api('PUT', `/api/favorites/${orgId}/${passA}`, owner.token)).status).toBe(200)
  })

  it('a foreign / missing / soft-deleted workout is 404; a deleted workout leaves the list; the service bypass has no self (403)', async () => {
    expect((await api('PUT', `/api/favorites/${orgId}/${NIL}`, alva.token)).status).toBe(404)
    expect((await api('DELETE', `/api/favorites/${orgId}/${NIL}`, alva.token)).status).toBe(404)
    expect((await api('PUT', `/api/favorites/${orgId}/not-a-uuid`, alva.token)).status).toBe(404)
    const passC = (await json<{ id: string }>(await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Rygg', rows: [] }))).id
    expect((await api('PUT', `/api/favorites/${orgId}/${passC}`, alva.token)).status).toBe(200)
    expect((await api('DELETE', `/api/workouts/${orgId}/${passC}`, owner.token)).status).toBe(200)
    expect((await json<FavDto[]>(await api('GET', `/api/favorites/${orgId}/mine`, alva.token))).map((f) => f.workout_id)).not.toContain(passC)
    expect((await api('PUT', `/api/favorites/${orgId}/${passC}`, alva.token)).status).toBe(404)
    expect((await api('GET', `/api/favorites/${orgId}/mine`, null)).status).toBe(403)
    expect((await api('PUT', `/api/favorites/${orgId}/${passA}`, null)).status).toBe(403)
  })

  it('a favourite starts as an ad hoc session (no assignment, no cursor); the DB guard refuses a cross-org row; the org cascade removes favourites', async () => {
    const s = await api('POST', `/api/sessions/${orgId}`, alva.token, { workout_id: passA })
    expect(s.status).toBe(201)
    const dto = await json<{ assignment_id: string | null; program: unknown; workout: { id: string } }>(s)
    expect(dto.assignment_id).toBeNull()
    expect(dto.program).toBeNull()
    expect(dto.workout.id).toBe(passA)
    // cross-org guard at the DB
    const other = (await createOrgAs(owner, 'Fav Other')).id
    const bad = await admin.from('workout_favorites').insert({ org_id: other, athlete_user_id: alva.id, workout_id: passA })
    expect(bad.error?.message).toContain('favorite_workout_org_mismatch')
    await deleteOrg(other)
    // cascade
    const tmp = (await createOrgAs(owner, 'Fav Cascade')).id
    const w = (await json<{ id: string }>(await api('POST', `/api/workouts/${tmp}`, owner.token, { name: 'X', rows: [] }))).id
    expect((await api('PUT', `/api/favorites/${tmp}/${w}`, owner.token)).status).toBe(200)
    await deleteOrg(tmp)
    const left = await admin.from('workout_favorites').select('id').eq('org_id', tmp)
    expect(left.data).toEqual([])
  })
})
```

- [ ] **Step 2: Run it to see it fail** — `npx vitest run tests/integration/favorites.test.ts` → 404s on every route (not mounted).

- [ ] **Step 3: Implement `server/favorites/read.ts`**

```ts
/**
 * Read side: the caller's favourites inside an org with the workout summary embedded. Live
 * workouts only (a soft-deleted pass keeps its rows but leaves the list — spec D3). Self by
 * construction: `athlete_user_id = userId`.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { toWorkoutSummaryDto, WORKOUT_SUMMARY_SELECT, type WorkoutRowRecord, type WorkoutSummaryDto } from '../workout/shared.js'

export const FAVORITES_LIMIT = 500

export interface FavoriteDto {
  workout_id: string
  created_at: string
  workout: WorkoutSummaryDto
}

type FavoriteRecord = { workout_id: string; created_at: string; workout: (WorkoutRowRecord & { rows: Array<{ count: number }> }) | Array<WorkoutRowRecord & { rows: Array<{ count: number }> }> | null }

/** null on a DB error (route answers 500). Ordered by workout name like the catalog. */
export async function listMyFavorites(supabase: SupabaseClient, orgId: string, userId: string): Promise<FavoriteDto[] | null> {
  const { data, error } = await supabase
    .from('workout_favorites')
    .select(`workout_id, created_at, workout:workouts!inner(${WORKOUT_SUMMARY_SELECT})`)
    .eq('org_id', orgId)
    .eq('athlete_user_id', userId)
    .is('workout.deleted_at', null)
    .limit(FAVORITES_LIMIT)
  if (error) {
    console.error('[favorites] list failed', error.message)
    return null
  }
  const rows = ((data ?? []) as unknown as FavoriteRecord[]).flatMap((r) => {
    const w = Array.isArray(r.workout) ? r.workout[0] : r.workout
    return w ? [{ workout_id: r.workout_id, created_at: r.created_at, workout: toWorkoutSummaryDto(w) }] : []
  })
  rows.sort((a, b) => a.workout.name.localeCompare(b.workout.name, 'sv'))
  return rows
}
```

- [ ] **Step 4: Implement `server/favorites/toggle.ts`**

```ts
/**
 * The toggle engines — idempotent, keyed on (org, caller, workout). The route has bound the
 * workout to the org (requireBoundObject, G3); here the second lock: the workout must be LIVE
 * (soft-deleted → uniform 404). Self-only by construction: athlete_user_id = the caller.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export type ToggleResult = { ok: true } | { ok: false; status: 404 | 500; error: 'not_found' | 'update_failed' }

async function isLiveWorkout(supabase: SupabaseClient, orgId: string, workoutId: string): Promise<boolean | null> {
  const { data, error } = await supabase.from('workouts').select('id').eq('id', workoutId).eq('org_id', orgId).is('deleted_at', null).maybeSingle()
  if (error) {
    console.error('[favorites] workout check failed', error.message)
    return null
  }
  return !!data
}

export async function addFavorite(supabase: SupabaseClient, orgId: string, userId: string, workoutId: string): Promise<ToggleResult> {
  const live = await isLiveWorkout(supabase, orgId, workoutId)
  if (live === null) return { ok: false, status: 500, error: 'update_failed' }
  if (!live) return { ok: false, status: 404, error: 'not_found' }
  const { error } = await supabase
    .from('workout_favorites')
    .upsert({ org_id: orgId, athlete_user_id: userId, workout_id: workoutId }, { onConflict: 'org_id,athlete_user_id,workout_id', ignoreDuplicates: true })
  if (error) {
    console.error('[favorites] add failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  return { ok: true }
}

export async function removeFavorite(supabase: SupabaseClient, orgId: string, userId: string, workoutId: string): Promise<ToggleResult> {
  const { error } = await supabase.from('workout_favorites').delete().eq('org_id', orgId).eq('athlete_user_id', userId).eq('workout_id', workoutId)
  if (error) {
    console.error('[favorites] remove failed', error.message)
    return { ok: false, status: 500, error: 'update_failed' }
  }
  return { ok: true }
}
```

- [ ] **Step 5: Implement `server/favorites/routes.ts`**

```ts
/**
 * /api/favorites — a member's favourite workouts (slice 7b). Gate per route:
 *   GET    /:orgId/mine        G2 + G6 (self by construction; the local bypass has no self → 403)   read.ts
 *   PUT    /:orgId/:workoutId  G2 + G3 (requireBoundObject workout) + G6 (self) — live workout only  toggle.ts add
 *   DELETE /:orgId/:workoutId  G2 + G3 + G6 (self)                                                  toggle.ts remove
 * Idempotent on both verbs (keyed on the workout, never a favourite id). Denials are uniform:
 * 403 non-member, 404 foreign / missing / soft-deleted workout.
 */
import { Hono } from 'hono'
import type { AppEnv } from '../app-env.js'
import type { AppDeps } from '../mountRoutes.js'
import { MEMBERSHIP_DENIED_BODY, requireBoundObject, requireMembership } from '../middleware/org-access.js'
import { listMyFavorites } from './read.js'
import { addFavorite, removeFavorite } from './toggle.js'

export function createFavoriteRoutes(deps: AppDeps): Hono<AppEnv> {
  const { supabase } = deps
  const app = new Hono<AppEnv>()
  const m = requireMembership(supabase)
  const bound = requireBoundObject(supabase, 'workout', 'workoutId')

  app.get('/:orgId/mine', m, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const list = await listMyFavorites(supabase, c.get('orgId'), userId)
    if (!list) return c.json({ error: 'list_failed' }, 500)
    return c.json(list)
  })

  app.put('/:orgId/:workoutId', m, bound, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const workoutId = c.req.param('workoutId')
    const r = await addFavorite(supabase, c.get('orgId'), userId, workoutId)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ workout_id: workoutId, favorite: true })
  })

  app.delete('/:orgId/:workoutId', m, bound, async (c) => {
    const userId = c.get('userId')
    if (!userId) return c.json(MEMBERSHIP_DENIED_BODY, 403)
    const workoutId = c.req.param('workoutId')
    const r = await removeFavorite(supabase, c.get('orgId'), userId, workoutId)
    if (!r.ok) return c.json({ error: r.error }, r.status)
    return c.json({ workout_id: workoutId, favorite: false })
  })

  return app
}
```

- [ ] **Step 6: Mount** in `server/mountRoutes.ts`: `import { createFavoriteRoutes } from './favorites/routes.js'` and `app.route('/api/favorites', createFavoriteRoutes(deps))` after sessions. Fix the `OBJECT_REGISTRY` doc comment in `org-access.ts` (favourites are keyed on the workout — no kind).

- [ ] **Step 7: Run** `npx vitest run tests/integration/favorites.test.ts` → PASS; `npm run typecheck:server`.

- [ ] **Step 8: Commit**

```bash
git add server/favorites server/mountRoutes.ts server/middleware/org-access.ts tests/integration/favorites.test.ts
git commit -m "feat(favorites): server/favorites — list mine, idempotent PUT/DELETE keyed on the workout (G3 bound, self-only), mounted at /api/favorites, integration tests"
```

### Task 3: Security tests (cross-org + athlete scope)

**Files:**
- Modify: `tests/security/cross-org.test.ts` (new `it` after the sessions one), `tests/security/athlete-scope.test.ts` (new `it`)

- [ ] **Step 1: cross-org** — in the existing suite (it has `ownerA`, `orgA`, `orgB`, a workout of B — read the file for the actual variable names) add:

```ts
  it("an owner of A gets 403 on B's favourites routes and cannot star B's workout inside A (404)", async () => {
    expect((await api('GET', `/api/favorites/${orgB}/mine`, ownerA.token)).status).toBe(403)
    expect((await api('PUT', `/api/favorites/${orgB}/${workoutB}`, ownerA.token)).status).toBe(403)
    expect((await api('DELETE', `/api/favorites/${orgB}/${workoutB}`, ownerA.token)).status).toBe(403)
    expect((await api('PUT', `/api/favorites/${orgA}/${workoutB}`, ownerA.token)).status).toBe(404)
    expect((await api('DELETE', `/api/favorites/${orgA}/${workoutB}`, ownerA.token)).status).toBe(404)
  })
```

- [ ] **Step 2: athlete scope** — add:

```ts
  it('favourites are the member\'s own: X stars a pass, Y\'s list is empty, Y\'s DELETE never touches X\'s row (G6, slice 7b)', async () => {
    const w = (await (await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Scope fav pass', rows: [] })).json()) as { id: string }
    expect((await api('PUT', `/api/favorites/${orgId}/${w.id}`, ath1.token)).status).toBe(200)
    const y = (await (await api('GET', `/api/favorites/${orgId}/mine`, ath2.token)).json()) as Array<{ workout_id: string }>
    expect(y.map((f) => f.workout_id)).not.toContain(w.id)
    expect((await api('DELETE', `/api/favorites/${orgId}/${w.id}`, ath2.token)).status).toBe(200)
    const x = (await (await api('GET', `/api/favorites/${orgId}/mine`, ath1.token)).json()) as Array<{ workout_id: string }>
    expect(x.map((f) => f.workout_id)).toContain(w.id)
  })
```

- [ ] **Step 3: Run** `npx vitest run tests/security` → PASS. Commit: `test(favorites): cross-org + athlete-scope probes for /api/favorites`.

### Task 4: Frontend hook + locales + query key

**Files:**
- Create: `app/src/hooks/useFavorites.ts`, `app/src/locales/sv/favorites.json`, `app/src/locales/en/favorites.json`
- Modify: `app/src/lib/query-keys.ts` (+ `favorites`), `app/src/locales/index.ts` (register namespace), `app/src/locales/sv/common.json` + `en/common.json` (`nav.favorites`)

**Interfaces:**
- Produces: `FavoriteItem { workout_id; created_at; workout: WorkoutSummary }`, `useMyFavorites(orgId)`, `useToggleFavorite(orgId)` (`mutateAsync({ workoutId, on })`), `qk.favorites(orgId)`.

- [ ] **Step 1: query key** — `favorites: (orgId: string) => ['org', orgId, 'favorites', 'mine'] as const,`

- [ ] **Step 2: hook**

```ts
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@/lib/api-client'
import { qk } from '@/lib/query-keys'
import type { WorkoutSummary } from './useWorkouts'

export interface FavoriteItem { workout_id: string; created_at: string; workout: WorkoutSummary }

/** My favourite workouts inside the org (live workouts only, by name). */
export function useMyFavorites(orgId: string | undefined) {
  return useQuery({ queryKey: qk.favorites(orgId ?? ''), queryFn: () => apiJson<FavoriteItem[]>(`/api/favorites/${orgId}/mine`), enabled: !!orgId })
}

/** ★ on/off — idempotent PUT/DELETE keyed on the workout. */
export function useToggleFavorite(orgId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (p: { workoutId: string; on: boolean }) =>
      apiJson<{ workout_id: string; favorite: boolean }>(`/api/favorites/${orgId}/${p.workoutId}`, { method: p.on ? 'PUT' : 'DELETE' }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: qk.favorites(orgId) }) },
  })
}
```

- [ ] **Step 3: locales** `sv/favorites.json`:

```json
{
  "all": {
    "empty": "Inga pass i klubben ännu.",
    "title": "Alla pass"
  },
  "empty": "Inga favoriter än. Tryck på stjärnan på ett pass så hamnar det här.",
  "meta": {
    "exercises_one": "{{count}} övning",
    "exercises_other": "{{count}} övningar",
    "minutes": "{{count}} min"
  },
  "resume": "Du har ett pågående pass.",
  "star": {
    "add": "Spara som favorit",
    "remove": "Ta bort favorit"
  },
  "start": "Starta passet",
  "title": "Favoritpass"
}
```
`en/favorites.json`: "All workouts" / "No workouts in the club yet." / "No favourites yet. Tap the star on a workout and it lands here." / "{{count}} exercise(s)" / "{{count}} min" / "You have a workout in progress." / "Save as favourite" / "Remove favourite" / "Start workout" / "Favourite workouts". `common.nav.favorites`: sv "Favoriter", en "Favourites". Register `favorites` in `locales/index.ts` like `sessions`.

- [ ] **Step 4:** `npm run lint:locales && npm run typecheck:app` → green. Commit: `feat(favorites): useFavorites hook, query key, favorites locale (sv+en)`.

### Task 5: `FavoriteStar` + `FavoritesPage` + tab + star on session pages + app tests

**Files:**
- Create: `app/src/features/train/favorites/FavoriteStar.tsx`, `app/src/features/train/favorites/FavoritesPage.tsx`, `app/src/features/train/favorites/FavoritesPage.test.tsx`, `app/src/features/train/favorites/FavoriteStar.test.tsx`
- Modify: `app/src/App.tsx` (route `favorites`), `app/src/features/train/TrainLayout.tsx` (4th tab), `app/src/features/train/session/SessionPage.tsx` (star in ActiveSession header), `app/src/features/train/history/SessionRecordPage.tsx` (star above the record)

- [ ] **Step 1: Write `FavoritesPage.test.tsx` (failing)** — mock `useActiveOrg`, `useWorkouts` (two workouts w1 "Ben" 45 min 5 ex, w2 "Armar"), `useMyFavorites` (w1), `useToggleFavorite` (records calls), `useStartSession` (returns `{id:'s-new'}` or throws `ApiError 409 session_in_progress {session_id:'s-open'}`), `useMySessions` (empty). Assert: "Ben" under Favoritpass with a pressed star; "Armar" under "Alla pass" with an unpressed star; clicking Armar's star calls `{workoutId:'w2', on:true}`; clicking Ben's star calls `{workoutId:'w1', on:false}`; "Starta passet" on Ben → `{workout_id:'w1'}` → navigates to `/o/o1/train/session/s-new`; with the 409 mock → navigates to `/o/o1/train/session/s-open`; empty favourites → the empty sentence.

- [ ] **Step 2: `FavoriteStar.tsx`**

```tsx
import { useTranslation } from 'react-i18next'
import { useMyFavorites, useToggleFavorite } from '@/hooks/useFavorites'

/** ★ toggle (44×44, aria-pressed) backed by the caller's favourites list. Hidden until the list has loaded. */
export function FavoriteStar({ orgId, workoutId, onError }: { orgId: string; workoutId: string; onError?: () => void }) {
  const { t } = useTranslation('favorites')
  const fav = useMyFavorites(orgId)
  const toggle = useToggleFavorite(orgId)
  if (!fav.data) return null
  const on = fav.data.some((f) => f.workout_id === workoutId)
  async function onClick() {
    try { await toggle.mutateAsync({ workoutId, on: !on }) } catch { onError?.() }
  }
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={on ? t('star.remove') : t('star.add')}
      disabled={toggle.isPending}
      onClick={() => void onClick()}
      className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded [touch-action:manipulation] transition-colors duration-200 active:scale-[0.96] ${on ? 'text-accent' : 'text-faint hover:text-ink'}`}
      data-testid="favorite-star"
    >
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <path d="M12 3.5l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.3 9.8l6.1-.7z" />
      </svg>
    </button>
  )
}
```

- [ ] **Step 3: `FavoritesPage.tsx`** — H1, optional resume line (`useMySessions(orgId,{status:'in_progress'})` → Link to the session), favourites list (`useMyFavorites`), "Alla pass" (`useWorkouts(orgId)` minus favourite ids), each row = `WorkoutRowItem` (name · meta via `favorites:meta.exercises`/`minutes` · `FavoriteStar` · ghost athlete "Starta passet" → `useStartSession` `{workout_id}` → navigate; 409 → open session). Error line per row (`sessions:errors.generic`).

- [ ] **Step 4: Wire** — `App.tsx`: `<Route path="favorites" element={<FavoritesPage />} />`; `TrainLayout`: add the NavLink to `href('/train/favorites')` with `t('nav.favorites')` between Program and Historik; `SessionPage` ActiveSession header: render `<FavoriteStar orgId={orgId} workoutId={s.workout_id} />` next to the progress label when `s.workout_id`; `SessionRecordPage`: render the star in the top row next to the back link when `s.workout_id`.

- [ ] **Step 5: Run** `npm run test:app` + `npm run typecheck` → green. Commit: `feat(favorites): /train/favorites page, FavoriteStar on session + record pages, Favoriter tab, app tests`.

### Task 6: Chrome check on 5195, docs, gate report, PR

- [ ] **Step 1:** start `npx vite --port 5195` in the worktree, walk: Favoriter tab → star a pass → Starta passet → session page star → complete → history record star. Fix anything found.
- [ ] **Step 2: Docs** — `ARCHITECTURE_PRD.md` (3 rows ✅ + star mention), `docs/ROADMAP.md` (7b ✅), `docs/DOMAIN-MODEL.md` §3.6, `docs/DIRECTORY_STRUCTURE.md`, `app/FRONTEND.md`, `app/DESIGN_SYSTEM.md`, `PENDING-SECURITY-REVIEW.md` (queue row, gate report, JT-F007).
- [ ] **Step 3:** full `npx vitest run`, `npm run test:app`, `npm run typecheck`, `npx vite build`, `npx supabase db lint`.
- [ ] **Step 4:** push, `gh pr create`, `gh pr checks --watch`, `gh pr merge --merge --delete-branch`, remove worktree, stop 5195.
