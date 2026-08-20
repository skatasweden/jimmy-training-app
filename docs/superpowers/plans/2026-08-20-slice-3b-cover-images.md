# Slice 3b — Cover images on workouts and programs — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A coach can upload one cover image per workout and per program; every list shows it as a 3:2 thumbnail (or an initial placeholder) and the athlete's session/program pages show it as a hero — through the existing hardened media engine, with signed URLs embedded in the read DTOs.

**Architecture:** One nullable `cover jsonb` column on `workouts` and `programs` (same `{path,mime,size_bytes}` shape as `exercises.media.image`), one new private bucket `covers`. The upload/sign/remove engine moves from `server/exercise/media.ts` into `server/media/engine.ts` (exercises keep their API); `server/media/cover.ts` is the cover engine for both owner kinds. Read DTOs gain `cover` + `cover_url` (server signs once per request via `createSignedUrls`); `PUT/DELETE /api/{workouts|programs}/:orgId/:id/cover` are the only new routes. Frontend: a generic `MediaSlot` (moved to `components/media/`), a `CoverImage` primitive (thumb / hero), two hook pairs, and the slot + thumbs + heroes on the pages.

**Tech Stack:** Hono on workerd, supabase-js Storage (`upload`, `remove`, `copy`, `createSignedUrls`), Postgres migration, React 19 + TanStack Query 5, vitest (workerd pool for server tests, jsdom for app tests), i18next.

**Spec:** `docs/superpowers/specs/2026-08-20-slice-3b-cover-images-design.md` (D1–D9).

## Global Constraints

- Work in the worktree `/Users/erikwennberg/Desktop/jt-covers`, branch `work/covers`, dev port **5195**. Never touch `/Users/erikwennberg/Desktop/Project-jimmy-training-app`.
- Every `server/` file is workerd code: no Node imports, no `process.env`, no `String(err)` to clients (G8).
- Authorization only through `requireMembership` / `requireRole('owner','coach')` / `requireBoundObject` (G2/G4/G3). `cover` must never appear in any `WRITABLE_FIELDS` (G5).
- Migrations: `npx supabase migration up` (never `db reset`). Hosted extensions live in `extensions` schema (not needed here).
- UI text: Swedish source in `app/src/locales/sv/*.json`, English in `app/src/locales/en/*.json` in the same commit (the `locales-parity` app test enforces key parity).
- Commands: `npm run typecheck` (never bare `tsc`), `npx vitest run <file>` (server, in workerd — needs local Supabase on 54621), `npm run test:app -- <pattern>` (jsdom), `npx vite build`.
- Conventional commits with the trailer `Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>`.
- Design: paper/ink, hairline `border-line`, `rounded` (3 px), `bg-paper-3` placeholders, Bricolage (`font-display`) initials, `text-faint`.

---

## File map

| File | Responsibility |
|---|---|
| `supabase/migrations/20260820000013_covers.sql` (new) | `cover` columns, view refresh, bucket `covers` |
| `server/media/engine.ts` (new) | sniff, limits, `checkBytes`, `putObject`, `removeObjects`, `copyObject`, `signObjectUrls`, `toMediaSummary`, `MediaObject`/`MediaSummary` types |
| `server/exercise/media.ts` (modify) | thin exercise adapter over the engine; same exports as today |
| `server/exercise/shared.ts` (modify) | `MediaObject` re-exported from the engine |
| `server/media/cover.ts` (new) | `uploadCover`, `removeCover`, `copyCover`, `signCovers`, `coverPath`, `COVER_OWNERS` |
| `server/workout/shared.ts`, `read.ts`, `routes.ts`, `duplicate.ts` (modify) | DTO fields, signing, two routes, copy on duplicate |
| `server/favorites/read.ts` (modify) | sign embedded workout covers |
| `server/program/shared.ts`, `read.ts`, `routes.ts`, `duplicate.ts` (modify) | DTO fields (program + day.workout), signing, two routes, copy on duplicate |
| `server/assignment/shared.ts`, `read.ts` (modify) | `AssignmentProgramSummary.cover_url` |
| `server/session/shared.ts`, `read.ts` (modify) | `SessionDto.workout_cover_url` |
| `server/api-v1/openapi.ts` (modify) | additive schema fields |
| `tests/helpers/users.ts` (modify) | `purgeOrgCovers`, `listCoverObjects` |
| `tests/integration/covers.test.ts` (new) | happy path, refusals, duplicate, embeds |
| `tests/security/cross-org.test.ts`, `athlete-scope.test.ts` (modify) | probes for the four new routes |
| `app/src/lib/media.ts` (new) | `MEDIA_LIMITS`, `MediaKind`, `MediaSummary` (moved from `useExercises`) |
| `app/src/components/media/MediaSlot.tsx` (moved from `features/coach/exercises/`) | generic upload slot |
| `app/src/components/media/CoverImage.tsx` (+ test, new) | thumb / hero primitive |
| `app/src/hooks/useWorkouts.ts`, `usePrograms.ts`, `useSessions.ts`, `useAssignments.ts` (modify) | types + cover hooks |
| Coach pages `WorkoutEditorPage`, `ProgramEditorPage`, `WorkoutsPage`, `ProgramsPage`, `ExerciseEditorPage` (modify) | slot + thumbs; exercise editor uses the moved slot |
| Athlete pages `TrainProgramsPage`, `FavoritesPage`, `TrainHomePage`, `SessionPage`, `TrainProgramPage` (modify) | thumbs + heroes |
| `app/src/locales/{sv,en}/common.json`, `exercises.json` (modify) | `common:media.*`; exercise keys that moved are removed |
| Docs: `ARCHITECTURE_PRD.md`, `docs/ROADMAP.md`, `docs/EXTERNAL-API.md`, `CLAUDE.md`, `PENDING-SECURITY-REVIEW.md`, `app/FRONTEND.md`, `Bussines-finsksisu/TODO.md` | as in spec §7 |

---

### Task 1: Migration + test helpers

**Files:**
- Create: `supabase/migrations/20260820000013_covers.sql`
- Modify: `tests/helpers/users.ts` (append two helpers)

**Interfaces:**
- Produces: columns `workouts.cover`, `programs.cover` (jsonb, nullable); bucket `covers`; helpers `purgeOrgCovers(orgId)`, `listCoverObjects(orgId, folder, id)`.

- [ ] **Step 1: Look at the bucket migration you mirror**

Run: `sed -n 1,40p supabase/migrations/20260818000006_exercise_media_bucket.sql` — copy its INSERT shape (column list, `ON CONFLICT`) exactly.

- [ ] **Step 2: Write the migration**

```sql
-- 20260820000013_covers.sql
-- Slice 3b: ONE cover image per workout and per program (docs/superpowers/specs/2026-08-20-slice-3b-cover-images-design.md).
-- The column is server-owned: written ONLY by server/media/cover.ts (magic-byte validated, private
-- bucket `covers`, 1 h signed URLs embedded in the read DTOs). Never in WRITABLE_FIELDS (G5).
-- Shape: { path, mime, size_bytes } — the same MediaObject as exercises.media.image.

ALTER TABLE public.workouts
  ADD COLUMN cover jsonb CHECK (cover IS NULL OR jsonb_typeof(cover) = 'object');
COMMENT ON COLUMN public.workouts.cover IS
  'jsonb { path, mime, size_bytes } | NULL — the cover image object, written ONLY by server/media/cover.ts (private bucket covers).';

ALTER TABLE public.programs
  ADD COLUMN cover jsonb CHECK (cover IS NULL OR jsonb_typeof(cover) = 'object');
COMMENT ON COLUMN public.programs.cover IS
  'jsonb { path, mime, size_bytes } | NULL — the cover image object, written ONLY by server/media/cover.ts (private bucket covers).';

-- The active_* views were created with SELECT * (column list frozen at creation) — re-create so they carry `cover`.
CREATE OR REPLACE VIEW public.active_workouts WITH (security_invoker = true) AS
  SELECT * FROM public.workouts WHERE deleted_at IS NULL;
CREATE OR REPLACE VIEW public.active_programs WITH (security_invoker = true) AS
  SELECT * FROM public.programs WHERE deleted_at IS NULL;

-- PRIVATE bucket, images only (a stronger second line than exercise-media, which must accept video).
-- No Storage RLS policies: only the service role (the Worker) ever touches it; clients get signed URLs.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('covers', 'covers', false, 8388608, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;
```
(If `…0006_exercise_media_bucket.sql` uses additional columns or a different conflict clause, mirror it.)

- [ ] **Step 3: Apply + verify**

Run: `cd /Users/erikwennberg/Desktop/jt-covers && npx supabase migration up && psql "postgresql://postgres:postgres@127.0.0.1:54622/postgres" -c "\d public.workouts" | grep cover && psql "postgresql://postgres:postgres@127.0.0.1:54622/postgres" -c "select id, public, file_size_limit from storage.buckets where id='covers'"`
Expected: `cover | jsonb` present on both tables, one bucket row `covers | f | 8388608`. Also `npx supabase db lint` → no new warnings (if the CLI offers it locally; CI runs it).

- [ ] **Step 4: Add the helpers to `tests/helpers/users.ts`** (after `listExerciseObjects`)

```ts
/** Remove every cover object of an org (workouts + programs) — afterAll hygiene like purgeOrgMedia. */
export async function purgeOrgCovers(orgId: string): Promise<void> {
  const bucket = admin.storage.from('covers')
  const paths: string[] = []
  for (const folder of ['workouts', 'programs']) {
    const root = `orgs/${orgId}/${folder}`
    const { data: dirs } = await bucket.list(root)
    for (const d of dirs ?? []) {
      const { data: files } = await bucket.list(`${root}/${d.name}`)
      for (const f of files ?? []) paths.push(`${root}/${d.name}/${f.name}`)
    }
  }
  if (paths.length > 0) await bucket.remove(paths)
}

/** Object names stored for one workout/program cover (assertions on replace/remove/copy). */
export async function listCoverObjects(orgId: string, folder: 'workouts' | 'programs', id: string): Promise<string[]> {
  const { data } = await admin.storage.from('covers').list(`orgs/${orgId}/${folder}/${id}`)
  return (data ?? []).map((f) => f.name)
}
```

- [ ] **Step 5: Typecheck + commit**

Run: `npm run typecheck`
```bash
git add supabase/migrations/20260820000013_covers.sql tests/helpers/users.ts
git commit -m "feat(db): slice 3b — cover jsonb on workouts/programs + private bucket covers, test helpers

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 2: Extract the media engine (pure refactor — exercises unchanged)

**Files:**
- Create: `server/media/engine.ts`
- Modify: `server/exercise/media.ts` (becomes an adapter), `server/exercise/shared.ts` (re-export `MediaObject`), `tests/unit/media-sniff.test.ts` (import path only if it imports from `exercise/media` — keep working either way)

**Interfaces (produces):**
```ts
// server/media/engine.ts
export interface MediaObject { path: string; mime: string; size_bytes: number }
export interface MediaSummary { mime: string; size_bytes: number }
export function toMediaSummary(o: MediaObject | null | undefined): MediaSummary | null
export const MEDIA_KINDS = ['image', 'video'] as const
export type MediaKind = (typeof MEDIA_KINDS)[number]
export function isMediaKind(v: unknown): v is MediaKind
export const MEDIA_LIMITS: Record<MediaKind, number>           // image 8 MB, video 50 MB
export const SIGNED_URL_TTL_S = 3600
export interface SniffedType { kind: MediaKind; mime: string; ext: string }
export function sniffMediaType(bytes: Uint8Array): SniffedType | null   // moved verbatim
export type BytesCheck = { ok: true; sniffed: SniffedType } | { ok: false; status: 400 | 413 | 415; error: 'empty_body' | 'payload_too_large' | 'unsupported_media_type' }
export function checkBytes(bytes: ArrayBuffer, kind: MediaKind): BytesCheck
export async function putObject(supabase: SupabaseClient, bucket: string, path: string, bytes: ArrayBuffer, mime: string): Promise<boolean>
export async function removeObjects(supabase: SupabaseClient, bucket: string, paths: string[]): Promise<void>   // best-effort, warns
export async function copyObject(supabase: SupabaseClient, bucket: string, from: string, to: string): Promise<boolean>
/** path → signed URL for every path that signed; null when Storage errored (callers decide: 500 or degrade). Empty input → empty Map, no call. */
export async function signObjectUrls(supabase: SupabaseClient, bucket: string, paths: string[]): Promise<Map<string, string> | null>
```

- [ ] **Step 1: Create `server/media/engine.ts`**

Move `MEDIA_KINDS`, `isMediaKind`, `MEDIA_LIMITS`, `SniffedType`, `MP4_BRANDS`, `ascii`, `sniffMediaType`, `SIGNED_URL_TTL_S` verbatim from `server/exercise/media.ts`, add the types and the five helpers:

```ts
/**
 * THE media engine (G8 reference, docs/security/ACCESS-CONTROL-GATE.md §5) — shared by exercise
 * media (server/exercise/media.ts) and covers (server/media/cover.ts). Bytes are identified by
 * their magic numbers (never the client MIME), capped per kind, stored with the SNIFFED content
 * type in PRIVATE buckets, and read only through short-lived signed URLs minted after G2.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export interface MediaObject { path: string; mime: string; size_bytes: number }
export interface MediaSummary { mime: string; size_bytes: number }
export function toMediaSummary(o: MediaObject | null | undefined): MediaSummary | null {
  return o?.path ? { mime: o.mime, size_bytes: o.size_bytes } : null
}

// … MEDIA_KINDS / isMediaKind / MEDIA_LIMITS / SIGNED_URL_TTL_S / SniffedType / sniffMediaType moved here verbatim …

export type BytesCheck =
  | { ok: true; sniffed: SniffedType }
  | { ok: false; status: 400 | 413 | 415; error: 'empty_body' | 'payload_too_large' | 'unsupported_media_type' }

/** Empty → 400, over the kind's cap → 413, not a whitelisted file of that kind → 415. */
export function checkBytes(bytes: ArrayBuffer, kind: MediaKind): BytesCheck {
  if (bytes.byteLength === 0) return { ok: false, status: 400, error: 'empty_body' }
  if (bytes.byteLength > MEDIA_LIMITS[kind]) return { ok: false, status: 413, error: 'payload_too_large' }
  const sniffed = sniffMediaType(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 64)))
  if (!sniffed || sniffed.kind !== kind) return { ok: false, status: 415, error: 'unsupported_media_type' }
  return { ok: true, sniffed }
}

export async function putObject(supabase: SupabaseClient, bucket: string, path: string, bytes: ArrayBuffer, mime: string): Promise<boolean> {
  const { error } = await supabase.storage.from(bucket).upload(path, bytes, { contentType: mime, upsert: false, cacheControl: '3600' })
  if (error) console.error('[media] storage upload failed', bucket, error.message)
  return !error
}

/** Best effort: a failure leaves an orphan object, never a broken row. */
export async function removeObjects(supabase: SupabaseClient, bucket: string, paths: string[]): Promise<void> {
  const list = paths.filter((p) => !!p)
  if (list.length === 0) return
  const { error } = await supabase.storage.from(bucket).remove(list)
  if (error) console.warn('[media] object removal failed', bucket, error.message)
}

export async function copyObject(supabase: SupabaseClient, bucket: string, from: string, to: string): Promise<boolean> {
  const { error } = await supabase.storage.from(bucket).copy(from, to)
  if (error) console.warn('[media] object copy failed', bucket, error.message)
  return !error
}

export async function signObjectUrls(supabase: SupabaseClient, bucket: string, paths: string[]): Promise<Map<string, string> | null> {
  const out = new Map<string, string>()
  const unique = [...new Set(paths.filter((p) => !!p))]
  if (unique.length === 0) return out
  const { data, error } = await supabase.storage.from(bucket).createSignedUrls(unique, SIGNED_URL_TTL_S)
  if (error || !data) {
    console.error('[media] sign failed', bucket, error?.message)
    return null
  }
  for (const d of data) if (d.path && d.signedUrl && !d.error) out.set(d.path, d.signedUrl)
  return out
}
```

- [ ] **Step 2: Rewrite `server/exercise/media.ts` as the adapter** — keep every export name used today (`EXERCISE_MEDIA_BUCKET`, `SIGNED_URL_TTL_S`, `MEDIA_KINDS`, `MediaKind`, `isMediaKind`, `MEDIA_LIMITS`, `SniffedType`, `sniffMediaType`, `mediaObjectPath`, `UploadMediaResult`, `uploadExerciseMedia`, `RemoveMediaResult`, `removeExerciseMedia`, `SignedMediaUrls`, `signExerciseMedia`):

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ExerciseMedia, ExerciseRow } from './shared.js'
import { checkBytes, putObject, removeObjects, signObjectUrls, SIGNED_URL_TTL_S, type MediaKind, type MediaObject } from '../media/engine.js'
export { MEDIA_KINDS, isMediaKind, MEDIA_LIMITS, sniffMediaType, SIGNED_URL_TTL_S, type MediaKind, type SniffedType } from '../media/engine.js'

export const EXERCISE_MEDIA_BUCKET = 'exercise-media'

export function mediaObjectPath(orgId: string, exerciseId: string, kind: MediaKind, ext: string): string {
  return `orgs/${orgId}/exercises/${exerciseId}/${kind}-${crypto.randomUUID()}.${ext}`
}

export type UploadMediaResult = | { ok: true; media: ExerciseMedia } | { ok: false; status: 400 | 404 | 413 | 415 | 500; error: string }

export async function uploadExerciseMedia(supabase: SupabaseClient, input: { orgId: string; exerciseId: string; kind: MediaKind; bytes: ArrayBuffer; previous: ExerciseMedia }): Promise<UploadMediaResult> {
  const { orgId, exerciseId, kind, bytes } = input
  const check = checkBytes(bytes, kind)
  if (!check.ok) return check
  const path = mediaObjectPath(orgId, exerciseId, kind, check.sniffed.ext)
  if (!(await putObject(supabase, EXERCISE_MEDIA_BUCKET, path, bytes, check.sniffed.mime))) return { ok: false, status: 500, error: 'upload_failed' }
  const object: MediaObject = { path, mime: check.sniffed.mime, size_bytes: bytes.byteLength }
  const { data, error } = await supabase.rpc('exercise_set_media', { p_exercise_id: exerciseId, p_org_id: orgId, p_kind: kind, p_object: object })
  if (error) {
    console.error('[exercise-media] media merge failed', error.message)
    await removeObjects(supabase, EXERCISE_MEDIA_BUCKET, [path])
    return { ok: false, status: 500, error: 'upload_failed' }
  }
  if (data === null || data === undefined) {
    await removeObjects(supabase, EXERCISE_MEDIA_BUCKET, [path])
    return { ok: false, status: 404, error: 'not_found' }
  }
  const old = input.previous[kind]
  if (old?.path && old.path !== path) await removeObjects(supabase, EXERCISE_MEDIA_BUCKET, [old.path])
  return { ok: true, media: data as ExerciseMedia }
}
// removeExerciseMedia: same as today but `removeObjects(...)` instead of the inline storage.remove
// signExerciseMedia: build paths from row.media.image/video → signObjectUrls(...) → null → return null; else map kinds
```
`signExerciseMedia` keeps its contract (`SignedMediaUrls | null`, null on a Storage error → the route answers 500).

- [ ] **Step 3: `server/exercise/shared.ts`** — replace the local `MediaObject` interface with `export type { MediaObject } from '../media/engine.js'` (keep `ExerciseMedia` as is).

- [ ] **Step 4: Run the exercise suites unchanged**

Run: `npx vitest run tests/unit/media-sniff.test.ts tests/integration/exercises.test.ts tests/security/cross-org.test.ts tests/security/athlete-scope.test.ts`
Expected: all green, zero test edits. `npm run typecheck` green.

- [ ] **Step 5: Commit**

```bash
git add server/media/engine.ts server/exercise/media.ts server/exercise/shared.ts
git commit -m "refactor(media): extract the G8 media engine (sniff/caps/put/remove/copy/sign) from exercise media — exercises unchanged

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 3: Cover engine + workout covers (DTO, routes, favourites embed) + tests

**Files:**
- Create: `server/media/cover.ts`, `tests/integration/covers.test.ts`
- Modify: `server/workout/shared.ts`, `server/workout/read.ts`, `server/workout/routes.ts`, `server/favorites/read.ts`, `tests/security/cross-org.test.ts`, `tests/security/athlete-scope.test.ts`

**Interfaces (produces):**
```ts
// server/media/cover.ts
export const COVERS_BUCKET = 'covers'
export type CoverOwner = 'workout' | 'program'
export const COVER_OWNERS: Record<CoverOwner, { table: 'workouts' | 'programs'; folder: 'workouts' | 'programs' }>
export function coverPath(owner: CoverOwner, orgId: string, id: string, ext: string): string   // orgs/{orgId}/{folder}/{id}/cover-{uuid}.{ext}
export type CoverResult = { ok: true; cover: MediaObject | null } | { ok: false; status: 400 | 404 | 413 | 415 | 500; error: string }
export async function uploadCover(supabase, input: { owner: CoverOwner; orgId: string; id: string; bytes: ArrayBuffer }): Promise<CoverResult>
export async function removeCover(supabase, input: { owner: CoverOwner; orgId: string; id: string }): Promise<CoverResult>
export async function copyCover(supabase, input: { owner: CoverOwner; orgId: string; fromId: string; toId: string }): Promise<MediaObject | null>  // best effort
/** path → url for every non-null cover; NEVER null — a Storage error logs and yields an empty map (lists never fail because of an image, spec D5). */
export async function signCovers(supabase, covers: Array<MediaObject | null | undefined>): Promise<Map<string, string>>
// server/workout/shared.ts
WorkoutRowRecord.cover: MediaObject | null
WorkoutDto / WorkoutSummaryDto: cover: MediaSummary | null; cover_url: string | null
toWorkoutDto(row, urls?: ReadonlyMap<string, string>), toWorkoutSummaryDto(row, urls?)
```

- [ ] **Step 1: Write the failing integration test `tests/integration/covers.test.ts`** (workout half now; the program half is added in Task 4 — leave the describe open for it)

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { addMember, api, apiUpload, createOrgAs, createTestUser, deleteOrg, deleteTestUser, listCoverObjects, purgeOrgCovers, type TestUser } from '../helpers/users'
import { JPEG_STUB, MP4_STUB, PNG_1X1, SVG_TEXT } from '../helpers/media'

type Cover = { mime: string; size_bytes: number } | null
interface WorkoutDto { id: string; name: string; cover: Cover; cover_url: string | null; rows: unknown[] }
interface WorkoutSummaryDto { id: string; cover: Cover; cover_url: string | null }

/** Slice 3b — cover images (spec docs/superpowers/specs/2026-08-20-slice-3b-cover-images-design.md). */
describe('cover images', () => {
  let owner: TestUser, coach: TestUser, athlete: TestUser
  let orgId: string, exId: string, woId: string
  const stamp = crypto.randomUUID().slice(0, 6)

  beforeAll(async () => {
    ;[owner, coach, athlete] = await Promise.all([createTestUser('cv-owner', 'Jimmy'), createTestUser('cv-coach', 'Coach'), createTestUser('cv-ath', 'Alva')])
    orgId = (await createOrgAs(owner, `Covers ${stamp}`)).id
    await addMember(orgId, coach.id, 'coach')
    await addMember(orgId, athlete.id, 'athlete')
    exId = ((await (await api('POST', `/api/exercises/${orgId}`, owner.token, { name: 'Knäböj' })).json()) as { id: string }).id
    woId = ((await (await api('POST', `/api/workouts/${orgId}`, owner.token, { name: 'Benpass', rows: [{ exercise_id: exId, prescription: { sets: [{ reps: 5, load: { kind: 'kg', value: 80 } }] } }] })).json()) as { id: string }).id
  })
  afterAll(async () => {
    await purgeOrgCovers(orgId)
    await deleteOrg(orgId)
    await Promise.all([owner, coach, athlete].map((u) => deleteTestUser(u.id)))
  })

  it('workout: new workout has cover null / cover_url null in detail and list', async () => {
    const w = (await (await api('GET', `/api/workouts/${orgId}/${woId}`, athlete.token)).json()) as WorkoutDto
    expect(w.cover).toBeNull()
    expect(w.cover_url).toBeNull()
    const list = (await (await api('GET', `/api/workouts/${orgId}`, athlete.token)).json()) as WorkoutSummaryDto[]
    expect(list.find((x) => x.id === woId)).toMatchObject({ cover: null, cover_url: null })
  })

  it('workout: PNG upload (client MIME ignored) → cover + signed cover_url in detail, list and favourites; JPEG replace removes the old object', async () => {
    const up = await apiUpload(`/api/workouts/${orgId}/${woId}/cover`, coach.token, PNG_1X1, { 'Content-Type': 'application/octet-stream' })
    expect(up.status).toBe(200)
    const dto = (await up.json()) as WorkoutDto
    expect(dto.cover).toEqual({ mime: 'image/png', size_bytes: PNG_1X1.byteLength })
    expect(dto.cover_url).toMatch(/^https?:\/\//)
    // the signed URL serves the bytes; the bare object URL does not
    const served = await fetch(dto.cover_url!)
    expect(served.status).toBe(200)
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG_1X1)
    expect((await fetch(dto.cover_url!.split('?')[0]!.replace('/object/sign/', '/object/public/'))).ok).toBe(false)
    // list + favourites embed carry it
    const list = (await (await api('GET', `/api/workouts/${orgId}`, athlete.token)).json()) as WorkoutSummaryDto[]
    expect(list.find((x) => x.id === woId)?.cover_url).toMatch(/^https?:\/\//)
    await api('PUT', `/api/favorites/${orgId}/${woId}`, athlete.token)
    const favs = (await (await api('GET', `/api/favorites/${orgId}/mine`, athlete.token)).json()) as Array<{ workout: WorkoutSummaryDto }>
    expect(favs[0]?.workout.cover_url).toMatch(/^https?:\/\//)
    // replace
    expect((await listCoverObjects(orgId, 'workouts', woId)).length).toBe(1)
    const rep = await apiUpload(`/api/workouts/${orgId}/${woId}/cover`, owner.token, JPEG_STUB, { 'Content-Type': 'image/png' })
    expect(rep.status).toBe(200)
    expect(((await rep.json()) as WorkoutDto).cover).toEqual({ mime: 'image/jpeg', size_bytes: JPEG_STUB.byteLength })
    const names = await listCoverObjects(orgId, 'workouts', woId)
    expect(names.length).toBe(1)
    expect(names[0]).toMatch(/\.jpg$/)
  })

  it('workout: refused — video bytes, svg, empty, oversize header; athlete 403; PATCH cannot write cover', async () => {
    for (const [body, ct] of [[MP4_STUB, 'image/png'], [SVG_TEXT, 'image/svg+xml']] as const) {
      const r = await apiUpload(`/api/workouts/${orgId}/${woId}/cover`, owner.token, body, { 'Content-Type': ct })
      expect(r.status).toBe(415)
      expect(await r.json()).toEqual({ error: 'unsupported_media_type' })
    }
    expect((await apiUpload(`/api/workouts/${orgId}/${woId}/cover`, owner.token, new Uint8Array(0))).status).toBe(400)
    expect((await apiUpload(`/api/workouts/${orgId}/${woId}/cover`, owner.token, PNG_1X1, { 'Content-Length': String(9 * 1024 * 1024) })).status).toBe(413)
    expect((await apiUpload(`/api/workouts/${orgId}/${woId}/cover`, athlete.token, PNG_1X1)).status).toBe(403)
    expect((await api('DELETE', `/api/workouts/${orgId}/${woId}/cover`, athlete.token)).status).toBe(403)
    const patched = (await (await api('PATCH', `/api/workouts/${orgId}/${woId}`, owner.token, { name: 'Benpass 2', cover: { path: 'evil', mime: 'image/png', size_bytes: 1 } })).json()) as WorkoutDto
    expect(patched.cover?.mime).toBe('image/jpeg')  // still the uploaded one
  })

  it('workout: DELETE clears the cover and removes the object; idempotent', async () => {
    const del = await api('DELETE', `/api/workouts/${orgId}/${woId}/cover`, coach.token)
    expect(del.status).toBe(200)
    expect(((await del.json()) as WorkoutDto).cover).toBeNull()
    expect((await listCoverObjects(orgId, 'workouts', woId)).length).toBe(0)
    expect((await api('DELETE', `/api/workouts/${orgId}/${woId}/cover`, coach.token)).status).toBe(200)
  })
})
```
(`apiUpload` with a fake `Content-Length` header: if the runtime overrides it, drop that one expectation and keep the real-body 413 covered by the exercise suite — note it in the test comment.)

- [ ] **Step 2: Run it — must fail with 404 (route missing)**

Run: `npx vitest run tests/integration/covers.test.ts` → FAIL.

- [ ] **Step 3: Write `server/media/cover.ts`**

```ts
/**
 * Cover images — ONE image per workout / program (slice 3b). The engine (../media/engine.ts) owns
 * G8 (sniff, caps, private bucket, signed URLs); this module owns the owner table + path layout
 * and the single-column atomic update. `cover` is server-owned: never in WRITABLE_FIELDS.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { checkBytes, copyObject, putObject, removeObjects, signObjectUrls, type MediaObject } from './engine.js'

export const COVERS_BUCKET = 'covers'
export type CoverOwner = 'workout' | 'program'
export const COVER_OWNERS: Record<CoverOwner, { table: 'workouts' | 'programs'; folder: 'workouts' | 'programs' }> = {
  workout: { table: 'workouts', folder: 'workouts' },
  program: { table: 'programs', folder: 'programs' },
}

/** Org-scoped object key; the uuid makes every upload a new object (safe replace, no CDN staleness). */
export function coverPath(owner: CoverOwner, orgId: string, id: string, ext: string): string {
  return `orgs/${orgId}/${COVER_OWNERS[owner].folder}/${id}/cover-${crypto.randomUUID()}.${ext}`
}

export type CoverResult =
  | { ok: true; cover: MediaObject | null }
  | { ok: false; status: 400 | 404 | 413 | 415 | 500; error: string }

/** The live row's cover inside the org: MediaObject | null, or undefined when no such live row. */
async function readCover(supabase: SupabaseClient, owner: CoverOwner, orgId: string, id: string): Promise<MediaObject | null | undefined> {
  const { data, error } = await supabase.from(COVER_OWNERS[owner].table).select('cover').eq('id', id).eq('org_id', orgId).is('deleted_at', null).maybeSingle()
  if (error) {
    console.error('[cover] read failed', error.message)
    return undefined
  }
  if (!data) return undefined
  return ((data as { cover: MediaObject | null }).cover) ?? null
}

/** ONE atomic UPDATE of the single column, org + live filtered. Returns the stored value, or undefined when no live row. */
async function writeCover(supabase: SupabaseClient, owner: CoverOwner, orgId: string, id: string, cover: MediaObject | null): Promise<MediaObject | null | undefined> {
  const { data, error } = await supabase.from(COVER_OWNERS[owner].table).update({ cover }).eq('id', id).eq('org_id', orgId).is('deleted_at', null).select('cover').maybeSingle()
  if (error) {
    console.error('[cover] update failed', error.message)
    return undefined
  }
  if (!data) return undefined
  return ((data as { cover: MediaObject | null }).cover) ?? null
}

export async function uploadCover(supabase: SupabaseClient, input: { owner: CoverOwner; orgId: string; id: string; bytes: ArrayBuffer }): Promise<CoverResult> {
  const { owner, orgId, id, bytes } = input
  const previous = await readCover(supabase, owner, orgId, id)
  if (previous === undefined) return { ok: false, status: 404, error: 'not_found' }
  const check = checkBytes(bytes, 'image')
  if (!check.ok) return check
  const path = coverPath(owner, orgId, id, check.sniffed.ext)
  if (!(await putObject(supabase, COVERS_BUCKET, path, bytes, check.sniffed.mime))) return { ok: false, status: 500, error: 'upload_failed' }
  const object: MediaObject = { path, mime: check.sniffed.mime, size_bytes: bytes.byteLength }
  const stored = await writeCover(supabase, owner, orgId, id, object)
  if (stored === undefined) {
    await removeObjects(supabase, COVERS_BUCKET, [path])   // orphan cleanup: row vanished or DB error
    return { ok: false, status: 404, error: 'not_found' }
  }
  if (previous?.path && previous.path !== path) await removeObjects(supabase, COVERS_BUCKET, [previous.path])
  return { ok: true, cover: stored }
}

export async function removeCover(supabase: SupabaseClient, input: { owner: CoverOwner; orgId: string; id: string }): Promise<CoverResult> {
  const { owner, orgId, id } = input
  const previous = await readCover(supabase, owner, orgId, id)
  if (previous === undefined) return { ok: false, status: 404, error: 'not_found' }
  const stored = await writeCover(supabase, owner, orgId, id, null)
  if (stored === undefined) return { ok: false, status: 500, error: 'remove_failed' }
  if (previous?.path) await removeObjects(supabase, COVERS_BUCKET, [previous.path])
  return { ok: true, cover: null }
}

/** Duplicate support (spec D7): copy the source's object to the target's path and write the target row. Best effort — null on any failure (warned), never throws. */
export async function copyCover(supabase: SupabaseClient, input: { owner: CoverOwner; orgId: string; fromId: string; toId: string }): Promise<MediaObject | null> {
  const { owner, orgId, fromId, toId } = input
  const source = await readCover(supabase, owner, orgId, fromId)
  if (!source?.path) return null
  const ext = source.path.slice(source.path.lastIndexOf('.') + 1) || 'jpg'
  const path = coverPath(owner, orgId, toId, ext)
  if (!(await copyObject(supabase, COVERS_BUCKET, source.path, path))) return null
  const object: MediaObject = { path, mime: source.mime, size_bytes: source.size_bytes }
  const stored = await writeCover(supabase, owner, orgId, toId, object)
  if (stored === undefined) {
    await removeObjects(supabase, COVERS_BUCKET, [path])
    return null
  }
  return stored
}

export async function signCovers(supabase: SupabaseClient, covers: Array<MediaObject | null | undefined>): Promise<Map<string, string>> {
  const paths = covers.flatMap((c) => (c?.path ? [c.path] : []))
  return (await signObjectUrls(supabase, COVERS_BUCKET, paths)) ?? new Map()
}
```

- [ ] **Step 4: DTOs in `server/workout/shared.ts`**

- `WORKOUT_COLUMNS` → add `, cover` (before `created_by`).
- `import { toMediaSummary, type MediaObject, type MediaSummary } from '../media/engine.js'`
- `WorkoutRowRecord` + `cover: MediaObject | null`
- `WorkoutDto` and `WorkoutSummaryDto` + `cover: MediaSummary | null` and `cover_url: string | null` (after `tags`).
- Add a helper and thread `urls`:
```ts
const NO_URLS: ReadonlyMap<string, string> = new Map()
export function coverUrlOf(cover: MediaObject | null | undefined, urls: ReadonlyMap<string, string>): string | null {
  return cover?.path ? urls.get(cover.path) ?? null : null
}
export function toWorkoutDto(row, urls: ReadonlyMap<string, string> = NO_URLS): WorkoutDto { … cover: toMediaSummary(row.cover), cover_url: coverUrlOf(row.cover, urls), … }
export function toWorkoutSummaryDto(row, urls: ReadonlyMap<string, string> = NO_URLS): WorkoutSummaryDto { … same two fields … }
```

- [ ] **Step 5: Sign in the read paths**

`server/workout/read.ts`:
```ts
import { signCovers } from '../media/cover.js'
// listWorkouts: after the query
const rows = (data ?? []) as unknown as Array<WorkoutRowRecord & { rows: Array<{ count: number }> }>
const urls = await signCovers(supabase, rows.map((r) => r.cover))
return rows.map((r) => toWorkoutSummaryDto(r, urls))
// readWorkout:
const row = data as unknown as WorkoutRowRecord & { rows: WorkoutExerciseRecord[] }
return toWorkoutDto(row, await signCovers(supabase, [row.cover]))
```
`server/favorites/read.ts`: after collecting `rows` (before sort) — build `const urls = await signCovers(supabase, records.map((r) => (Array.isArray(r.workout) ? r.workout[0] : r.workout)?.cover))` first, then `toWorkoutSummaryDto(w, urls)`. (`WorkoutSummaryRecord` already extends `WorkoutRowRecord`, so `cover` is typed.)

- [ ] **Step 6: Routes in `server/workout/routes.ts`** — add to the header comment and mount after `duplicate`:

```ts
//   PUT    /:orgId/:workoutId/cover         G2 + G4 + G3 + G8 (raw image body → sniff)   media/cover.ts
//   DELETE /:orgId/:workoutId/cover         G2 + G4 + G3                                  media/cover.ts
import { MEDIA_LIMITS } from '../media/engine.js'
import { removeCover, uploadCover } from '../media/cover.js'
…
  app.put('/:orgId/:workoutId/cover', m, coach, bound, async (c) => {
    // Cheap pre-check on the declared length; the engine re-checks the real byte count.
    const declared = Number(c.req.header('content-length') ?? '0')
    if (Number.isFinite(declared) && declared > MEDIA_LIMITS.image) return c.json({ error: 'payload_too_large' }, 413)
    const bytes = await c.req.arrayBuffer()
    const r = await uploadCover(supabase, { owner: 'workout', orgId: c.get('orgId'), id: c.req.param('workoutId'), bytes })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    const w = await readWorkout(supabase, c.get('orgId'), c.req.param('workoutId'))
    if (!w) return c.json({ error: 'not_found' }, 404)
    return c.json(w)
  })

  app.delete('/:orgId/:workoutId/cover', m, coach, bound, async (c) => {
    const r = await removeCover(supabase, { owner: 'workout', orgId: c.get('orgId'), id: c.req.param('workoutId') })
    if (!r.ok) return c.json({ error: r.error }, r.status)
    const w = await readWorkout(supabase, c.get('orgId'), c.req.param('workoutId'))
    if (!w) return c.json({ error: 'not_found' }, 404)
    return c.json(w)
  })
```

- [ ] **Step 7: Security probes**

`tests/security/cross-org.test.ts`: in the 403 probe list after the slice 4 block add `['DELETE', \`/api/workouts/${orgB}/${woB}/cover\`]`; in the 404 "B's id inside A" list (find where `exB` inside `orgA` probes live, ~line 117) add `['DELETE', \`/api/workouts/${orgA}/${woB}/cover\`]`; next to the existing `apiUpload(... exercises ... media/image ..., a.token, PNG_1X1)` probes (lines ~96 and ~125) add the same two expectations for `/api/workouts/${orgB}/${woB}/cover` (403) and `/api/workouts/${orgA}/${woB}/cover` (404).
`tests/security/athlete-scope.test.ts` slice 4 block: add
```ts
expect((await apiUpload(`/api/workouts/${orgId}/${w.id}/cover`, ath1.token, PNG_1X1)).status).toBe(403)
expect((await api('DELETE', `/api/workouts/${orgId}/${w.id}/cover`, ath1.token)).status).toBe(403)
```
(import `apiUpload` + `PNG_1X1` if the file does not already — it does for exercises.)

- [ ] **Step 8: Run**

Run: `npx vitest run tests/integration/covers.test.ts tests/integration/workouts.test.ts tests/integration/favorites.test.ts tests/security/cross-org.test.ts tests/security/athlete-scope.test.ts tests/unit/workout-validate.test.ts && npm run typecheck`
Expected: green. If `workout-validate.test.ts` asserts the exact server-owned column list, add `cover` to that list.

- [ ] **Step 9: Commit**

```bash
git add server/media/cover.ts server/workout/shared.ts server/workout/read.ts server/workout/routes.ts server/favorites/read.ts tests/integration/covers.test.ts tests/security/cross-org.test.ts tests/security/athlete-scope.test.ts tests/unit/workout-validate.test.ts
git commit -m "feat(workouts): cover image — PUT/DELETE /:orgId/:id/cover through the cover engine, cover + signed cover_url in every workout DTO (list, detail, favourites)

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 4: Program covers + day embeds + assignment/session reads

**Files:**
- Modify: `server/program/shared.ts`, `server/program/read.ts`, `server/program/routes.ts`, `server/assignment/shared.ts`, `server/assignment/read.ts`, `server/session/shared.ts`, `server/session/read.ts`, `tests/integration/covers.test.ts` (program half), `tests/security/cross-org.test.ts`, `tests/security/athlete-scope.test.ts`

**Interfaces (produces):**
```ts
ProgramRowRecord.cover: MediaObject | null; WorkoutSummaryEmbed.cover: MediaObject | null
ProgramDto / ProgramSummaryDto: cover: MediaSummary | null; cover_url: string | null
ProgramDayDto.workout: { …existing, cover_url: string | null }
toDayDto(d, urls?), toProgramDto(row, urls?), toProgramSummaryDto(row, urls?)
AssignmentProgramSummary.cover_url: string | null
SessionDto.workout_cover_url: string | null     // detail only (readSession)
```

- [ ] **Step 1: Extend `tests/integration/covers.test.ts`** — add inside the same describe (needs `prId` created in `beforeAll` from `woId`: `prId = ((await (await api('POST', \`/api/programs/${orgId}\`, owner.token, { name: 'Grund', days: [{ workout_id: woId }] })).json()) as { id: string }).id`):

```ts
  it('program: upload → cover_url in detail + list; the day embeds its workout cover_url; assignment + session carry it', async () => {
    // put a workout cover back (Task 3 removed it)
    expect((await apiUpload(`/api/workouts/${orgId}/${woId}/cover`, owner.token, PNG_1X1)).status).toBe(200)
    const up = await apiUpload(`/api/programs/${orgId}/${prId}/cover`, coach.token, JPEG_STUB)
    expect(up.status).toBe(200)
    const p = (await up.json()) as { cover: Cover; cover_url: string | null; days: Array<{ workout: { cover_url: string | null } | null }> }
    expect(p.cover).toEqual({ mime: 'image/jpeg', size_bytes: JPEG_STUB.byteLength })
    expect(p.cover_url).toMatch(/^https?:\/\//)
    expect(p.days[0]?.workout?.cover_url).toMatch(/^https?:\/\//)
    const list = (await (await api('GET', `/api/programs/${orgId}`, athlete.token)).json()) as Array<{ id: string; cover_url: string | null }>
    expect(list.find((x) => x.id === prId)?.cover_url).toMatch(/^https?:\/\//)
    // assignment read (mine) → program summary cover_url + days embed
    const asg = (await (await api('POST', `/api/assignments/${orgId}/self`, athlete.token, { program_id: prId })).json()) as { id: string; program: { cover_url: string | null } }
    expect(asg.program.cover_url).toMatch(/^https?:\/\//)
    const one = (await (await api('GET', `/api/assignments/${orgId}/${asg.id}`, athlete.token)).json()) as { days: Array<{ workout: { cover_url: string | null } | null }> }
    expect(one.days[0]?.workout?.cover_url).toMatch(/^https?:\/\//)
    // session detail → workout_cover_url
    const dayId = ((await (await api('GET', `/api/programs/${orgId}/${prId}`, athlete.token)).json()) as { days: Array<{ id: string }> }).days[0]!.id
    const s = (await (await api('POST', `/api/sessions/${orgId}`, athlete.token, { assignment_id: asg.id, program_day_id: dayId })).json()) as { id: string }
    const detail = (await (await api('GET', `/api/sessions/${orgId}/${s.id}`, athlete.token)).json()) as { workout_cover_url: string | null }
    expect(detail.workout_cover_url).toMatch(/^https?:\/\//)
    await api('POST', `/api/sessions/${orgId}/${s.id}/abandon`, athlete.token)
  })

  it('program: refusals + DELETE', async () => {
    expect((await apiUpload(`/api/programs/${orgId}/${prId}/cover`, owner.token, MP4_STUB)).status).toBe(415)
    expect((await apiUpload(`/api/programs/${orgId}/${prId}/cover`, athlete.token, PNG_1X1)).status).toBe(403)
    expect((await api('DELETE', `/api/programs/${orgId}/${prId}/cover`, athlete.token)).status).toBe(403)
    const del = await api('DELETE', `/api/programs/${orgId}/${prId}/cover`, owner.token)
    expect(del.status).toBe(200)
    expect(((await del.json()) as { cover: Cover }).cover).toBeNull()
    expect((await listCoverObjects(orgId, 'programs', prId)).length).toBe(0)
  })
```
(Check the abandon route name in `server/session/routes.ts` — use whatever exists; the intent is only cleanup.)

- [ ] **Step 2: Run → fails (404 on the program cover route).**

- [ ] **Step 3: `server/program/shared.ts`**
- `PROGRAM_COLUMNS` + `, cover`; `DAY_SELECT` workout embed → `workout:workouts(id, name, est_duration_min, deleted_at, cover, rows:workout_exercises(count))`.
- `ProgramRowRecord.cover: MediaObject | null`; `WorkoutSummaryEmbed.cover?: MediaObject | null`.
- `ProgramDayDto.workout` + `cover_url: string | null`; `ProgramDto`/`ProgramSummaryDto` + `cover`, `cover_url`.
- `toDayDto(d, urls = NO_URLS)` sets `cover_url: coverUrlOf(w.cover, urls)`; `toProgramDto(row, urls = NO_URLS)` maps days with `urls` and sets its own two fields; `toProgramSummaryDto(row, urls = NO_URLS)`.
- Import `coverUrlOf` from `../workout/shared.js` (it already imports nothing from there — add the import; no cycle: workout/shared imports only the engine).

- [ ] **Step 4: `server/program/read.ts`** — sign in all three readers:
```ts
// listPrograms
const rows = (data ?? []) as unknown as Array<ProgramRowRecord & { days: Array<{ count: number }> }>
const urls = await signCovers(supabase, rows.map((r) => r.cover))
return rows.map((r) => toProgramSummaryDto(r, urls))
// readProgram
const row = data as unknown as ProgramRowRecord & { days: ProgramDayRecord[] }
return toProgramDto(row, await signCovers(supabase, coversOf(row)))
// readProgramsWithDays: collect over all rows, ONE call, then toProgramDto(row, urls)
```
with a local helper:
```ts
function coversOf(row: ProgramRowRecord & { days?: ProgramDayRecord[] | null }): Array<MediaObject | null | undefined> {
  const one = (v: WorkoutSummaryEmbed | WorkoutSummaryEmbed[] | null) => (Array.isArray(v) ? v[0] : v)
  return [row.cover, ...(row.days ?? []).map((d) => one(d.workout)?.cover)]
}
```

- [ ] **Step 5: `server/program/routes.ts`** — the same two routes as Task 3 with `owner: 'program'`, param `programId`, `readProgram`; header comment lines added.

- [ ] **Step 6: Assignment summary** — `server/assignment/shared.ts` `AssignmentProgramSummary` + `cover_url: string | null`; `server/assignment/read.ts` `summaryOf` → `cover_url: p.cover_url`.

- [ ] **Step 7: Session detail** — `server/session/shared.ts`: `SessionDto` + `workout_cover_url: string | null`; `toSessionDto(row, extras: { displayName; logs; workoutCoverUrl?: string | null })` sets `workout_cover_url: extras.workoutCoverUrl ?? null`. `server/session/read.ts` `readSession`:
```ts
let workoutCoverUrl: string | null = null
if (row.workout_id) {
  const { data: w } = await supabase.from('workouts').select('cover').eq('id', row.workout_id).eq('org_id', orgId).maybeSingle()
  const cover = (w as { cover: MediaObject | null } | null)?.cover ?? null
  workoutCoverUrl = (await signCovers(supabase, [cover])).get(cover?.path ?? '') ?? null
}
return toSessionDto(row, { displayName: …, logs, workoutCoverUrl })
```
(Do NOT filter `deleted_at` here — a soft-deleted workout's cover is still the truthful image of the pass that was done.) Check whether any other caller of `toSessionDto` exists (`grep -rn toSessionDto server`) — they keep working via the optional field.

- [ ] **Step 8: Security probes** — same four additions as Task 3 Step 7 for `/api/programs/…/${prB}/cover` (403, 404, upload 403/404) and the athlete-scope slice 5 block (upload 403 + DELETE 403).

- [ ] **Step 9: Run**

`npx vitest run tests/integration/covers.test.ts tests/integration/programs.test.ts tests/integration/assignments.test.ts tests/integration/sessions.test.ts tests/security/cross-org.test.ts tests/security/athlete-scope.test.ts tests/unit/program-validate.test.ts && npm run typecheck` → green (add `cover` to the server-owned list in `program-validate.test.ts` if asserted).

- [ ] **Step 10: Commit**

```bash
git add server/program server/assignment server/session tests
git commit -m "feat(programs): cover image routes + cover/cover_url on program DTOs, day embeds, assignment program summary and session detail

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 5: Duplicate copies the cover (D7)

**Files:**
- Modify: `server/workout/duplicate.ts`, `server/program/duplicate.ts`, `tests/integration/covers.test.ts`

- [ ] **Step 1: Test** (append to the describe; expects a workout cover present — upload one first inside the test):
```ts
  it('duplicate: the copy carries its own cover object (workout + program)', async () => {
    expect((await apiUpload(`/api/workouts/${orgId}/${woId}/cover`, owner.token, PNG_1X1)).status).toBe(200)
    const dupW = (await (await api('POST', `/api/workouts/${orgId}/${woId}/duplicate`, owner.token)).json()) as WorkoutDto
    expect(dupW.cover).toEqual({ mime: 'image/png', size_bytes: PNG_1X1.byteLength })
    expect(dupW.cover_url).toMatch(/^https?:\/\//)
    expect((await listCoverObjects(orgId, 'workouts', dupW.id)).length).toBe(1)
    expect((await listCoverObjects(orgId, 'workouts', woId)).length).toBe(1)   // source untouched
    expect((await apiUpload(`/api/programs/${orgId}/${prId}/cover`, owner.token, JPEG_STUB)).status).toBe(200)
    const dupP = (await (await api('POST', `/api/programs/${orgId}/${prId}/duplicate`, owner.token)).json()) as { id: string; cover: Cover; cover_url: string | null }
    expect(dupP.cover?.mime).toBe('image/jpeg')
    expect((await listCoverObjects(orgId, 'programs', dupP.id)).length).toBe(1)
  })
```
Run → fails (cover null on the copy).

- [ ] **Step 2: Implement** — `server/workout/duplicate.ts`:
```ts
import { copyCover } from '../media/cover.js'
…
  const r = await createWorkout(supabase, orgId, actorUserId, { … })
  if (!r.ok) return r
  // D7: the copy gets its own cover object; a failed copy leaves cover null, never fails the duplicate.
  const copied = await copyCover(supabase, { owner: 'workout', orgId, fromId: source.id, toId: r.workout.id })
  if (!copied) return r
  return { ok: true, workout: (await readWorkout(supabase, orgId, r.workout.id)) ?? r.workout }
```
Same in `server/program/duplicate.ts` with `owner: 'program'`, `r.program`, `readProgram`.

- [ ] **Step 3: Run** `npx vitest run tests/integration/covers.test.ts tests/integration/workouts.test.ts tests/integration/programs.test.ts` → green. Commit:
```bash
git add server/workout/duplicate.ts server/program/duplicate.ts tests/integration/covers.test.ts
git commit -m "feat(media): duplicate workout/program copies the cover object (best effort)

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 6: `/api/v1` additive schema + docs

**Files:**
- Modify: `server/api-v1/openapi.ts`, `docs/EXTERNAL-API.md`, `tests/unit/api-v1-openapi.test.ts` (only if it enumerates schema keys)

- [ ] **Step 1:** In `buildSchemas()` (where `workoutBase`/`programBase` are built, after `const media = …`):
```ts
const coverUrl = nullable({ type: 'string', format: 'uri', description: 'Signed URL to the cover image, valid 1 hour. Read-only — covers are uploaded in the app.' })
const workoutBase = { id: uuid, org_id: uuid, slug: str(), ...workoutMeta, cover: nullable(media), cover_url: coverUrl, created_by: nullable(uuid), created_at: ts, updated_at: ts }
…
const day = obj({ …, workout: nullable(obj({ id: uuid, name: str(), est_duration_min: nullable({ type: 'integer' }), exercise_count: { type: 'integer' }, deleted: { type: 'boolean' }, cover_url: coverUrl })) })
const programBase = { id: uuid, org_id: uuid, slug: str(), ...programMeta, cover: nullable(media), cover_url: coverUrl, created_by: nullable(uuid), created_at: ts, updated_at: ts }
```
Find `const session = obj({…})` and add `workout_cover_url: coverUrl`; find the assignment's program summary object (grep `schedule_mode` near `const assignment`) and add `cover_url: coverUrl`.
- [ ] **Step 2:** `npx vitest run tests/unit/api-v1-openapi.test.ts tests/integration/api-v1.test.ts` → green (fix enumerations if any).
- [ ] **Step 3:** `docs/EXTERNAL-API.md` — in the section describing the Workout/Program schemas (grep "WorkoutSummary"), add one line: "`cover` (`{mime, size_bytes}` | null) and `cover_url` (signed, 1 h, read-only) on Workout/WorkoutSummary/Program/ProgramSummary, `cover_url` on a day's embedded workout and `workout_cover_url` on Session — additive 2026-08-20 (slice 3b); no upload route in v1."
- [ ] **Step 4:** Commit: `git commit -am "docs(api-v1): additive cover/cover_url fields in the OpenAPI schemas + EXTERNAL-API note" ` (with trailer).

---

### Task 7: Frontend foundation — `lib/media.ts`, generic `MediaSlot`, `CoverImage`, locales

**Files:**
- Create: `app/src/lib/media.ts`, `app/src/components/media/MediaSlot.tsx` (git mv from `features/coach/exercises/MediaSlot.tsx`), `app/src/components/media/CoverImage.tsx`, `app/src/components/media/CoverImage.test.tsx`
- Modify: `app/src/hooks/useExercises.ts`, `app/src/features/coach/exercises/ExerciseEditorPage.tsx`, `app/src/locales/sv/common.json`, `app/src/locales/en/common.json`, `app/src/locales/sv/exercises.json`, `app/src/locales/en/exercises.json`

**Interfaces (produces):**
```ts
// app/src/lib/media.ts
export type MediaKind = 'image' | 'video'
export interface MediaSummary { mime: string; size_bytes: number }
export const MEDIA_LIMITS: Record<MediaKind, number>
// MediaSlot props
{ kind: MediaKind; current: MediaSummary | null; url: string | null | undefined; onUpload: (file: Blob) => Promise<void>; onRemove: () => Promise<void>; busy: boolean; label: string; hint: string; inputId: string }
// CoverImage props
{ url: string | null | undefined; name: string; variant: 'thumb' | 'hero'; className?: string }
```

- [ ] **Step 1: Failing test `app/src/components/media/CoverImage.test.tsx`**
```tsx
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { CoverImage } from './CoverImage'

describe('CoverImage', () => {
  it('thumb without url shows the initial placeholder', () => {
    render(<CoverImage variant="thumb" url={null} name="Benpass" />)
    const el = screen.getByTestId('cover-thumb')
    expect(el.textContent).toBe('B')
    expect(el.querySelector('img')).toBeNull()
  })
  it('thumb with url renders the image (decorative alt)', () => {
    render(<CoverImage variant="thumb" url="https://x/y.jpg" name="Benpass" />)
    const img = screen.getByTestId('cover-thumb').querySelector('img')
    expect(img?.getAttribute('src')).toBe('https://x/y.jpg')
    expect(img?.getAttribute('alt')).toBe('')
  })
  it('hero without url renders nothing; with url renders the image', () => {
    const { container, rerender } = render(<CoverImage variant="hero" url={null} name="Benpass" />)
    expect(container.firstChild).toBeNull()
    rerender(<CoverImage variant="hero" url="https://x/y.jpg" name="Benpass" />)
    expect(screen.getByTestId('cover-hero').querySelector('img')?.getAttribute('src')).toBe('https://x/y.jpg')
  })
})
```
Run: `npm run test:app -- CoverImage` → FAIL (module missing).

- [ ] **Step 2: `app/src/components/media/CoverImage.tsx`**
```tsx
/**
 * The ONE image primitive for covers (spec D8). `thumb` = a 3:2 tile for list rows — the image, or
 * a quiet paper-3 placeholder with the first letter of the name so lists stay uniform before any
 * upload. `hero` = full-width 3:2 under a page title — renders NOTHING without an image (never a
 * placeholder hero). Decorative: alt="" (the name is always adjacent text).
 */
export function CoverImage({ url, name, variant, className = '' }: { url: string | null | undefined; name: string; variant: 'thumb' | 'hero'; className?: string }) {
  if (variant === 'hero') {
    if (!url) return null
    return (
      <div className={`aspect-[3/2] w-full overflow-hidden rounded border border-line bg-paper-3 ${className}`} data-testid="cover-hero">
        <img src={url} alt="" className="h-full w-full object-cover" loading="eager" decoding="async" />
      </div>
    )
  }
  const initial = (name.trim()[0] ?? '·').toUpperCase()
  return (
    <div className={`aspect-[3/2] w-[72px] shrink-0 overflow-hidden rounded border border-line bg-paper-3 md:w-[96px] ${className}`} data-testid="cover-thumb" aria-hidden="true">
      {url ? (
        <img src={url} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" />
      ) : (
        <span className="flex h-full w-full items-center justify-center font-display text-[1.5rem] leading-none text-faint">{initial}</span>
      )}
    </div>
  )
}
```

- [ ] **Step 3: `app/src/lib/media.ts`** — move `MediaKind`, `MediaSummary`, `MEDIA_LIMITS` (with the comment "Server caps (server/media/engine.ts MEDIA_LIMITS)") here; in `useExercises.ts` replace the three definitions with `export { MEDIA_LIMITS, type MediaKind, type MediaSummary } from '@/lib/media'` plus an `import type { MediaKind, MediaSummary } from '@/lib/media'` for local use.

- [ ] **Step 4: Move + generalise `MediaSlot`**
`git mv app/src/features/coach/exercises/MediaSlot.tsx app/src/components/media/MediaSlot.tsx`, then:
- imports: `MEDIA_LIMITS, type MediaKind, type MediaSummary` from `@/lib/media`; `useTranslation('common')`.
- props gain `label: string; hint: string; inputId: string`; remove the internal `label`/`hint` derivation and `inputId` constant.
- texts: `t('media.compressing')`, `t('media.uploading')`, `t('media.replace')`, `t('media.choose')`, `t('media.remove')`, `t('media.videoUnsupported')`, errors `t('media.errors.payloadTooLarge')`, `t('media.errors.unsupportedMediaType')`, generic `t('error.generic')`.
- `ExerciseEditorPage.tsx`: import from `@/components/media/MediaSlot`; pass `label={t('exercises:media.image')} hint={t('exercises:media.imageHint')} inputId="exMedia-image"` and the video equivalents.

- [ ] **Step 5: Locales** — `sv/common.json` add (alphabetical position after `"loading"`):
```json
"media": {
  "choose": "Välj fil",
  "compressing": "Förbereder bilden …",
  "cover": "Omslagsbild",
  "coverHint": "JPEG, PNG eller WebP. Liggande bild (3:2) ser bäst ut. Bilden förminskas i webbläsaren innan den laddas upp (max 8 MB).",
  "coverSaveFirst": "Spara först — sedan kan du lägga till en omslagsbild.",
  "coverSection": "Omslag",
  "errors": {
    "payloadTooLarge": "<copy verbatim from exercises:errors.payloadTooLarge>",
    "unsupportedMediaType": "<copy verbatim from exercises:errors.unsupportedMediaType>"
  },
  "remove": "Ta bort",
  "replace": "Byt",
  "uploading": "Laddar upp …",
  "videoUnsupported": "Din webbläsare kan inte spela upp videon här."
}
```
`en/common.json` the same keys in English ("Choose file", "Preparing the image …", "Cover image", "JPEG, PNG or WebP. A landscape image (3:2) looks best. The image is downsized in the browser before upload (max 8 MB).", "Save first — then you can add a cover image.", "Cover", errors copied from `en/exercises.json`, "Remove", "Replace", "Uploading …", "Your browser cannot play the video here.").
Then REMOVE from both `exercises.json`: `media.choose`, `media.compressing`, `media.remove`, `media.replace`, `media.uploading`, `media.videoUnsupported`, and `errors.payloadTooLarge` / `errors.unsupportedMediaType` **only if** `grep -rn "exercises:errors.payloadTooLarge\|exercises:media.choose" app/src` shows no other user. Keep `media.image/imageHint/video/videoHint`.

- [ ] **Step 6: Run** `npm run test:app -- "CoverImage|ExerciseForm|ExercisesPage|locales-parity" && npm run typecheck` → green.

- [ ] **Step 7: Commit**
```bash
git add app/src/lib/media.ts app/src/components/media app/src/hooks/useExercises.ts app/src/features/coach/exercises app/src/locales
git commit -m "feat(app): generic MediaSlot under components/media, CoverImage primitive (thumb/hero), common media texts sv+en

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 8: Hooks + coach editors + coach lists

**Files:**
- Modify: `app/src/hooks/useWorkouts.ts`, `app/src/hooks/usePrograms.ts`, `app/src/hooks/useAssignments.ts`, `app/src/hooks/useSessions.ts`, `app/src/features/coach/workouts/WorkoutEditorPage.tsx`, `WorkoutsPage.tsx`, `app/src/features/coach/programs/ProgramEditorPage.tsx`, `ProgramsPage.tsx`, and every app test fixture the typecheck flags (`WorkoutsPage.test.tsx`, `ProgramsPage.test.tsx`, `FavoritesPage.test.tsx`, `TrainProgramsPage.test.tsx`, `TrainHomePage.test.tsx`, `SessionPage.test.tsx`, `AssignForm.test.tsx`, `AthletesPage.test.tsx`, `HistoryPage.test.tsx` …)

**Interfaces (produces):**
```ts
Workout, WorkoutSummary: cover: MediaSummary | null; cover_url: string | null
Program, ProgramSummary: cover, cover_url; ProgramDay.workout: + cover_url: string | null
Assignment.program: + cover_url: string | null
Session: + workout_cover_url: string | null
useUploadWorkoutCover(orgId, workoutId) → mutation(file: Blob) → Workout
useRemoveWorkoutCover(orgId, workoutId) → mutation() → Workout
useUploadProgramCover(orgId, programId), useRemoveProgramCover(orgId, programId) → Program
```

- [ ] **Step 1: Types + hooks** in `useWorkouts.ts` (import `ApiError, authFetch` from `@/lib/api-client`, `MediaSummary` from `@/lib/media`):
```ts
/** Raw-body upload (PUT bytes); the server sniffs the bytes (G8). Lists that embed the workout refetch. */
export function useUploadWorkoutCover(orgId: string, workoutId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (file: Blob) => {
      const res = await authFetch(`/api/workouts/${orgId}/${workoutId}/cover`, { method: 'PUT', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' } })
      const body = (await res.json().catch(() => null)) as unknown
      if (!res.ok) {
        const code = body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string' ? (body as { error: string }).error : 'unknown_error'
        throw new ApiError(res.status, code)
      }
      return body as Workout
    },
    onSuccess: (w) => afterWorkoutCoverChange(qc, orgId, workoutId, w),
  })
}
export function useRemoveWorkoutCover(orgId: string, workoutId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => apiJson<Workout>(`/api/workouts/${orgId}/${workoutId}/cover`, { method: 'DELETE' }),
    onSuccess: (w) => afterWorkoutCoverChange(qc, orgId, workoutId, w),
  })
}
function afterWorkoutCoverChange(qc: QueryClient, orgId: string, workoutId: string, w: Workout) {
  qc.setQueryData(qk.workout(orgId, workoutId), w)
  void qc.invalidateQueries({ queryKey: qk.workouts(orgId) })
  void qc.invalidateQueries({ queryKey: ['org', orgId, 'programs'] })     // day embeds
  void qc.invalidateQueries({ queryKey: ['org', orgId, 'favorites'] })    // check the exact prefix in query-keys.ts (qk.favorites…) and use the helper if one exists
  void qc.invalidateQueries({ queryKey: qk.assignmentsRoot(orgId) })
}
```
(`import type { QueryClient } from '@tanstack/react-query'`.) Program twins in `usePrograms.ts` invalidate `qk.programs(orgId)` + `qk.assignmentsRoot(orgId)` and set `qk.program`.
Add the type fields; run `npm run typecheck` and add `cover: null, cover_url: null` (and `workout_cover_url: null`, day-workout `cover_url: null`, assignment-program `cover_url: null`) to every flagged fixture.

- [ ] **Step 2: Coach editors** — `WorkoutEditorPage.tsx` `EditLoaded`: hooks `const uploadCover = useUploadWorkoutCover(orgId, workout.id); const removeCover = useRemoveWorkoutCover(orgId, workout.id)`; inside the form, between `<WorkoutMetaFields …/>` and `<WorkoutRowsBuilder …/>`:
```tsx
<section className="space-y-5">
  <p className="eyebrow">{t('common:media.coverSection')}</p>
  <MediaSlot
    kind="image"
    current={workout.cover}
    url={workout.cover_url}
    busy={uploadCover.isPending || removeCover.isPending}
    label={t('common:media.cover')}
    hint={t('common:media.coverHint')}
    inputId="workoutCover"
    onUpload={async (file) => { await uploadCover.mutateAsync(file) }}
    onRemove={async () => { await removeCover.mutateAsync() }}
  />
</section>
```
(`EditLoaded` receives a fresh `workout` prop after `setQueryData`; local form state survives because the `key` is the id.) `ProgramEditorPage.tsx` identical with the program hooks, `inputId="programCover"`, placed after the `ProgramMetaFields` wrapper div. `CreateWorkout`/`CreateProgram` show nothing (no id yet) — `t('common:media.coverSaveFirst')` is NOT needed since the create form lands on the editor immediately; leave the key for the exercise-style hint only if used; otherwise drop it from both locale files.

- [ ] **Step 3: Coach lists** — `WorkoutsPage.tsx` `WorkoutRow`: wrap the name block:
```tsx
<div className="flex min-w-0 items-center gap-4">
  <CoverImage variant="thumb" url={workout.cover_url} name={workout.name} />
  <div className="min-w-0 flex flex-col gap-1">…existing Link + meta…</div>
</div>
```
`ProgramsPage.tsx` `ProgramRow` the same with `program.cover_url` / `program.name`.

- [ ] **Step 4: Run** `npm run test:app && npm run typecheck` → green. Commit:
```bash
git add app/src
git commit -m "feat(coach): cover slot in the workout builder + program editor, thumbnails in the coach lists; cover hooks + DTO types

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 9: Athlete surface — thumbs + heroes

**Files:**
- Modify: `app/src/features/train/programs/TrainProgramsPage.tsx`, `favorites/FavoritesPage.tsx`, `today/TrainHomePage.tsx`, `session/SessionPage.tsx`, `program/TrainProgramPage.tsx`, plus their tests (`TrainProgramsPage.test.tsx`, `FavoritesPage.test.tsx`, `SessionPage.test.tsx`) with one assertion each

- [ ] **Step 1: Failing assertions** — `FavoritesPage.test.tsx`: in a test that renders a workout row, assert `within(row).getByTestId('cover-thumb')` exists and — with `wo({ cover_url: 'https://x/c.jpg' })` — `querySelector('img')?.getAttribute('src') === 'https://x/c.jpg'`. `TrainProgramsPage.test.tsx`: the same on a program row. `SessionPage.test.tsx`: with the session fixture `workout_cover_url: 'https://x/h.jpg'` assert `screen.getByTestId('cover-hero')` exists; with `null` assert `queryByTestId('cover-hero')` is null. Run → FAIL.

- [ ] **Step 2: Thumbs**
- `TrainProgramsPage.tsx` `ProgramRow`: wrap the name/meta/description block as `<div className="flex items-start gap-4"><CoverImage variant="thumb" url={p.cover_url} name={p.name} /><div className="min-w-0 flex flex-col gap-1">…</div></div>`.
- `FavoritesPage.tsx` `WorkoutRowItem`: inside the top flex, before the name column: `<CoverImage variant="thumb" url={w.cover_url} name={w.name} />` (keep the star on the right).
- `TrainHomePage.tsx` `DayCard`: when `day.workout` exists, render the thumb left of the title row: `<div className="flex items-start gap-4">{day.workout ? <CoverImage variant="thumb" url={day.workout.cover_url} name={day.workout.name} /> : null}<div className="min-w-0 flex-1">…existing title/meta/notes…</div></div>`; keep `children` below.

- [ ] **Step 3: Heroes**
- `SessionPage.tsx` `ActiveSession`: after the meta `<p className="mt-2 font-mono …">…</p>` insert `<CoverImage variant="hero" url={s.workout_cover_url} name={s.workout.name} className="mt-4" />`.
- `TrainProgramPage.tsx`: after the `<p className="font-mono … mb-6">` meta line insert `<CoverImage variant="hero" url={a.program?.cover_url} name={a.program?.name ?? ''} className="mb-6" />`.

- [ ] **Step 4: Run** `npm run test:app && npm run typecheck && npx vite build` → green. Commit:
```bash
git add app/src
git commit -m "feat(train): cover thumbnails on programs/favourites/Idag and hero images on the session and program pages

Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 10: Docs, gate report, dev server, visual check, PR

**Files:**
- Modify: `ARCHITECTURE_PRD.md`, `docs/ROADMAP.md`, `CLAUDE.md`, `PENDING-SECURITY-REVIEW.md`, `app/FRONTEND.md`, `Bussines-finsksisu/TODO.md`

- [ ] **Step 1: Docs**
- `ARCHITECTURE_PRD.md` §2: add a row `media/` (`engine.ts` = THE G8 engine, `cover.ts` = cover engine for workout/program) and extend the `exercise/` row ("`media.ts` = adapter over `media/engine.ts`"); workout/program rows gain `PUT/DELETE …/cover`; §3: `workouts`/`programs` rows gain `cover jsonb` (server-owned, migration `20260820000013`), new row "Storage bucket `covers`" mirroring the `exercise-media` row; §4.2/4.3: the editors mention the cover slot, lists mention thumbs, session/program pages mention the hero; §5 "Exercise media" bullet → "Media: … and covers (`cover_url` embedded in the DTOs, signed 1 h at read time)".
- `docs/ROADMAP.md`: insert row `3b | **Cover images** (workouts + programs) | … | ✅ 2026-08-20 (PR #__)` after row 3 (fill the PR number after creation).
- `CLAUDE.md` line 171: rename the bullet to "**Documented exception — media:**" and add one sentence: "Cover images of workouts/programs use the same mechanism: the server embeds a 1 h signed `cover_url` in the read DTOs (bucket `covers`, uploads via `PUT …/cover` through `server/media/cover.ts`)."
- `PENDING-SECURITY-REVIEW.md`: add the review-queue row for `work/covers` (🟡 G8 upload, new bucket, signed URLs in DTOs) and a short "Gate report — slice 3b — cover images" block (G1–G9 one line each, as in the slice 3 block; G6/G7/G9 N/A with reason), listing the DoD tests.
- `app/FRONTEND.md`: components table → `components/media/MediaSlot`, `CoverImage`; hooks row for the four cover hooks; the "Exercise media" paragraph → "Media".
- `Bussines-finsksisu/TODO.md` Klart-logg: `- [x] Cover images on workouts + programs (slice 3b) built (done 2026-08-20)`.

- [ ] **Step 2: Full gates locally**
`npm run typecheck && npx vitest run && npm run test:app && npx vite build` → all green.

- [ ] **Step 3: Dev server + visual check** (CLAUDE.md "After Making Changes" — in the worktree on port 5195):
```bash
lsof -ti :5195 | xargs kill -9 2>/dev/null; cd /Users/erikwennberg/Desktop/jt-covers && nohup npx vite --port 5195 > /tmp/jt-covers-dev.log 2>&1 &
sleep 6; curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:5195/; curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:5195/api/health
```
Then log in (Erik's Chrome via the claude-in-chrome tools), upload a cover on a workout and a program, screenshot: coach list, athlete `/train/favorites`, `/train/programs`, a session page hero. Per the standing feedback memory, **show Erik the screenshots + the 5195 URL and get his OK before merging** (PR may be opened first).

- [ ] **Step 4: PR**
```bash
git push -u origin work/covers
gh pr create --title "feat(media): slice 3b — cover images on workouts and programs" --body "$(cat <<'EOF'
## Summary
- `cover jsonb` on workouts/programs + private bucket `covers` (migration 20260820000013)
- `server/media/engine.ts` (G8 engine extracted from exercise media) + `server/media/cover.ts`
- `PUT/DELETE /api/{workouts,programs}/:orgId/:id/cover`; `cover` + signed `cover_url` embedded in every read DTO (lists, detail, program days, assignment program summary, session detail); duplicate copies the cover; `/api/v1` additive
- App: generic `MediaSlot`, `CoverImage` (thumb/hero), slot in both editors, thumbs in 5 lists, heroes on session + program pages

Spec: docs/superpowers/specs/2026-08-20-slice-3b-cover-images-design.md · Plan: docs/superpowers/plans/2026-08-20-slice-3b-cover-images.md

## Gate (G1–G9)
G1 auth wall · G2 requireMembership · G3 requireBoundObject(workout|program) · G4 requireRole(owner,coach) on PUT/DELETE · G5 `cover` never writable via PATCH (tested) · G6 N/A (catalog objects) · G7 N/A · G8 magic bytes, 8 MB cap, private bucket, signed URLs, fixed error codes · G9 N/A

## Tests
tests/integration/covers.test.ts (+ cross-org + athlete-scope probes), CoverImage + page tests, locale parity.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
gh pr checks --watch
```
Fill the PR number into `docs/ROADMAP.md` + `PENDING-SECURITY-REVIEW.md`, commit `docs(slice-3b): PR number`, push. **Do not merge until Erik has OK'd the screenshots.**

---

## Self-review

- Spec coverage: D1 (Task 1/3), D2 (Task 3 `writeCover`), D3 (Task 1), D4 (Task 2/3), D5 (Tasks 3–4 sign-at-read, `signCovers` never fails a list), D6 (Tasks 3–4 routes), D7 (Task 5), D8 (Tasks 7–9), D9 (Task 6); outcome items 1–6 all map to tasks; §6 tests map to Tasks 3, 4, 5, 7, 9; §7 docs to Task 10. ✅
- Placeholder scan: the locale error strings say "copy verbatim from exercises:errors.*" — deliberate (exact Swedish text lives in the repo; the implementer copies it, not invents it). Otherwise none.
- Type consistency: `MediaObject`/`MediaSummary`/`toMediaSummary`/`coverUrlOf`/`signCovers`/`uploadCover`/`removeCover`/`copyCover` names are used identically across Tasks 2–5; hook names `useUploadWorkoutCover`/`useRemoveWorkoutCover`/`useUploadProgramCover`/`useRemoveProgramCover` match Tasks 8–9; `CoverImage` props and test ids (`cover-thumb`, `cover-hero`) match Tasks 7 and 9. ✅
