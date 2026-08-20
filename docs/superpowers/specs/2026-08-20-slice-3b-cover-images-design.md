# Slice 3b — Cover images on workouts and programs — design

Status: approved by Erik 2026-08-20 ("B, kör på") and built the same day. Roadmap row:
`docs/ROADMAP.md` slice 3b (added in this PR). Hard dependencies: slice 3 (the media upload
engine, `server/exercise/media.ts`), slice 4 + 5 (the tables), slice 7 (the athlete surface that
shows the images) — all ✅ 🚀. Why now: the app is functionally complete for the 2-day MVP but
visually empty — exercises can carry an image + video since slice 3, while the two things an
athlete actually *picks from* (a pass, a program) have no visual identity at all. A cover image
per workout and program is the cheapest change that lifts the athlete surface, and it reuses a
hardened engine instead of adding a new one.

## 1. Outcome — what is true when slice 3b is on `main`

**End-to-end locally (workerd + local Supabase):**

1. In the coach's workout builder (`/coach/workouts/:id`) and program editor
   (`/coach/programs/:id`) there is an **"Omslagsbild"** slot (the same `MediaSlot` component
   exercises use, image only): choose file → compressed in the browser (≤ 1600 px JPEG) →
   `PUT /api/workouts/:orgId/:id/cover` (resp. `/api/programs/…`) → preview via a signed URL;
   "Byt" replaces, "Ta bort" removes. Only owner/coach can upload or remove.
2. Everywhere a workout or program is **listed** it shows its cover as a small 3:2 thumbnail
   (hairline border, 3 px radius, `object-cover`), or a quiet placeholder (paper-3 with the
   first letter of the name in faint Bricolage) when there is no cover — so lists stay uniform
   before Jimmy has uploaded anything: coach `/coach/workouts` + `/coach/programs`, athlete
   `/train/programs` (program cards), `/train/favorites` (favourites + "Alla pass"),
   `/train` Idag (the next-day card shows its workout's cover).
3. Where a workout or program is **opened** on the athlete surface it shows the cover as a
   **hero** at the top (full-width 3:2, below the page title): `/train/session/:id` (the
   workout's cover), `/train/program/:id` (the program's cover). No hero when there is no cover
   — the page looks exactly as today (never a placeholder hero).
4. Every read DTO of a workout/program (`WorkoutDto`, `WorkoutSummaryDto`, `ProgramDto`,
   `ProgramSummaryDto`, the embedded workout in a program day, the session DTO) carries
   `cover: { mime, size_bytes } | null` and **`cover_url: string | null`** — a 1 h signed URL
   minted by the server at read time. The client never talks to Storage and never needs a
   second request to show an image. `/api/v1` gets the same two fields additively.
5. Duplicating a workout/program copies its cover (Storage object copied to the new owner's
   path). Soft delete keeps the object (a restore gets its cover back). Removing a cover or
   replacing it deletes the old object best-effort (orphan, never a broken row — slice 3 rule).
6. Uploads are refused exactly like exercise media: magic-byte sniff (JPEG/PNG/WebP only — a
   video on a cover slot is `415 unsupported_media_type`), 8 MB cap (`413`), empty body (`400`),
   non-member `403`, athlete `403`, foreign/missing id `404`. The bucket is **private**; only
   server-minted signed URLs ever reach a browser.

**Not in slice 3b:** exercise thumbnails in lists (exercises keep their per-item `media-urls`
endpoint — retrofitting `cover_url` into the exercise DTOs is a separate additive change), a
cover on organizations, image cropping/focal point, a public (unsigned) bucket, covers in the
GDPR export (they are org content, not personal data), covers in the OpenAPI prompt examples
beyond the schema fields, a `/api/v1` upload route (covers are uploaded in the app; `cover_url`
is read-only in v1 — a v1 upload is additive later).

## 2. Decisions

| # | Decision | Rationale |
|---|---|---|
| D1 | ONE nullable jsonb column `cover` on `workouts` and on `programs`, shape `{ path, mime, size_bytes }` — the same `MediaObject` as `exercises.media.image` — server-owned (never in `WRITABLE_FIELDS`, G5), written only by the cover engine | One image per owner, so a single column (not a `media` map) is the honest shape; reusing `MediaObject` lets the engine be shared without adapters for the stored shape |
| D2 | No RPC: `UPDATE … SET cover = $1 WHERE id = $2 AND org_id = $3 AND deleted_at IS NULL RETURNING cover` is already atomic for one column | `exercise_set_media` exists because two kinds (image/video) merge into one jsonb; one column needs no merge. Fewer SECURITY DEFINER functions = less surface |
| D3 | A NEW private bucket **`covers`** (image MIME allow-list only, 8 MB file limit), object paths `orgs/{orgId}/workouts/{id}/cover-{uuid}.{ext}` and `orgs/{orgId}/programs/{id}/cover-{uuid}.{ext}` | A bucket that only accepts images is a stronger second line than reusing `exercise-media` (which must accept video); the name stays truthful; one migration row |
| D4 | The upload/sign/remove engine moves from `server/exercise/media.ts` to **`server/media/engine.ts`** (sniff, limits, `uploadObject`, `removeObject`, `copyObject`, `signUrls`) with the exercise module keeping its public API (`uploadExerciseMedia` etc.) as a thin caller. New `server/media/cover.ts` = the cover engine for owner kinds `workout` \| `program` (table + bucket + path from a tiny `COVER_OWNERS` map) | G8 lives in ONE place (magic bytes, caps, orphan cleanup, signed-URL TTL). Nothing is copy-pasted; exercises are unchanged behaviourally (their tests keep passing untouched) |
| D5 | **Reads embed `cover_url`**: `readWorkout` / `listWorkouts` / `readProgram` / `listPrograms` / program-day embeds / the session DTO collect every referenced `cover.path` and call `storage.createSignedUrls(paths, 3600)` ONCE per request (skipped when there are no paths). A signing failure logs and yields `cover_url: null` — the list never fails because of an image | One round trip per page instead of N `media-urls` calls; every page that already has a summary gets the image for free; a private bucket stays private. TanStack caches the DTO well under 1 h (`staleTime` ≤ 5 min everywhere); a stale URL after 1 h only breaks the image, which the next refetch fixes |
| D6 | Routes (app, not v1): `PUT /api/workouts/:orgId/:workoutId/cover` (raw body, G2+G4+G3+G8) and `DELETE …/cover` (G2+G4+G3) — the same for programs. Both answer the full DTO (with the new `cover_url`). No `GET …/cover-url` route | The DTO already carries the URL (D5); a separate sign route would be a second path to the same data |
| D7 | Duplicate copies the cover object to the new owner's path (`storage.copy`), best-effort: a failed copy → the duplicate has `cover: null` (warn logged), the duplicate itself still succeeds | "Duplicera, then edit" is how Jimmy will make variants; losing the image silently on the only failure path is acceptable, failing the duplicate because of an image is not |
| D8 | Frontend: `MediaSlot` becomes generic (moves to `app/src/components/media/MediaSlot.tsx`, takes `label`/`hint`/`inputId` props; the exercise editor passes its existing texts) and a new `CoverImage` component (`app/src/components/media/CoverImage.tsx`: `variant="thumb" \| "hero"`, `url`, `name`) renders the 3:2 image or the initial placeholder (thumb) / nothing (hero). Texts under `common:media.*` (sv + en) | One upload UI, one image primitive, consistent look per DESIGN.md (paper/ink, hairline, 3 px) |
| D9 | `/api/v1`: `WorkoutSummary`/`Workout`/`ProgramSummary`/`Program` schemas gain `cover` + `cover_url` (additive, no lifecycle event); no v1 upload route in this slice | Additive fields do not fire the lifecycle gate (CLAUDE.md); external integrators get a working image URL for 1 h, which is what a read is for |

## 3. Data (migration `20260820000013_covers.sql`)

- `ALTER TABLE public.workouts ADD COLUMN cover jsonb CHECK (cover IS NULL OR jsonb_typeof(cover) = 'object')`
  + `COMMENT` ("server-owned, written only by server/media/cover.ts"). Same for `public.programs`.
- `INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES
  ('covers', 'covers', false, 8388608, ARRAY['image/jpeg','image/png','image/webp'])
  ON CONFLICT (id) DO NOTHING` — mirrors `20260818000006_exercise_media_bucket.sql` (no Storage
  RLS policies: only the service role touches the bucket, exactly like `exercise-media`).
- No new RLS (the columns ride on the existing table policies), no new index, no trigger.
- The `active_workouts` / `active_programs` views (if defined as `SELECT *`) pick the column up;
  if they list columns explicitly they are recreated in the same migration.

## 4. Server

```
server/media/engine.ts   sniffMediaType, MEDIA_LIMITS, uploadObject(bucket, path, bytes, kind) → {object}|{error},
                         removeObject(bucket, path), copyObject(bucket, from, to), signUrls(bucket, paths, ttl) → Map<path, url>
server/media/cover.ts    COVER_OWNERS = { workout: {table:'workouts'}, program: {table:'programs'} }
                         uploadCover(supabase, {owner, orgId, id, bytes, previous}) → {ok, cover} | {ok:false, status, error}
                         removeCover(...), copyCover(supabase, {owner, orgId, fromId, toId, cover}) → MediaObject|null
                         coverPath(owner, orgId, id, ext)
server/exercise/media.ts keeps its exports; body delegates to engine.ts (bucket 'exercise-media')
server/workout/shared.ts WorkoutRowRecord.cover, DTOs: cover + cover_url; toWorkoutDto/toWorkoutSummaryDto take a
                         `urls: Map<string,string>` (path → signed) — read.ts signs once per request
server/workout/routes.ts PUT/DELETE /:orgId/:workoutId/cover — m, coach, bound
server/workout/duplicate.ts copies the cover (D7)
server/program/*         the same; DAY_SELECT embeds `cover` of the day's workout → day.workout.cover_url
server/session/read.ts   session DTO gains workout_cover_url (signed from the live workout row by workout_id)
server/api-v1/openapi.ts schemas gain cover + cover_url (additive)
```

Gate per new/changed route: **G1** auth wall · **G2** `requireMembership` · **G3**
`requireBoundObject('workout'|'program')` · **G4** `requireRole('owner','coach')` on PUT/DELETE ·
**G5** `cover` is NOT in any `WRITABLE_FIELDS` (PATCH with `cover` is ignored/400 exactly like
`media` on exercises) · **G6** N/A (catalog objects, not athlete-owned) · **G7** N/A · **G8** magic
bytes, caps, sniffed content type stored, no `String(err)`, private bucket + signed URLs ·
**G9** N/A.

## 5. Frontend

- `app/src/components/media/MediaSlot.tsx` (moved + generic), `CoverImage.tsx` (new).
- `app/src/hooks/useWorkouts.ts` / `usePrograms.ts`: DTO types gain `cover`/`cover_url`;
  `useUploadWorkoutCover`, `useRemoveWorkoutCover` (and program twins) — `authFetch` PUT raw
  body / `apiJson` DELETE, invalidate the workout/program queries (lists + detail).
- Coach: `WorkoutEditorPage` + `ProgramEditorPage` get the slot (existing objects only — a new,
  unsaved workout has no id; the slot says "Spara passet först" like the exercise editor does
  for media). `WorkoutsPage` / `ProgramsPage` rows get the thumb.
- Athlete: `TrainProgramsPage` cards, `FavoritesPage` rows, `TrainHomePage` next card get the
  thumb; `SessionPage` + `TrainProgramPage` get the hero.
- i18n: `common:media.cover`, `common:media.coverHint`, `common:media.choose/replace/remove/
  compressing/uploading`, `common:media.saveFirst` (sv + en); the exercise keys stay where they are.

## 6. Tests

- `tests/integration/covers.test.ts`: happy path upload (workout + program) → DTO has
  `cover` + `cover_url` and the list carries it; replace removes the old object; DELETE clears;
  415 on a video/SVG/HTML body; 413 over 8 MB; 400 empty; duplicate carries a cover; program
  detail days embed `workout.cover_url`; session DTO carries `workout_cover_url`.
- `tests/security/cross-org.test.ts` (+ `athlete-scope`): athlete PUT/DELETE cover → 403;
  member of A on B's id → 404; non-member → 403; PATCH body with `cover` never writes it.
- `tests/unit`: `CoverImage` renders initial placeholder for thumb/no url and nothing for
  hero/no url; `MediaSlot` still works for exercises (existing tests move with it).
- Exercise media tests keep passing unchanged (D4).

## 7. Docs touched in the same PR

`ARCHITECTURE_PRD.md` (columns, routes, components), `docs/ROADMAP.md` (row 3b),
`docs/EXTERNAL-API.md` (additive fields), `CLAUDE.md` "Documented exception — exercise media"
→ "— media" (covers use the same signed-URL exception), `PENDING-SECURITY-REVIEW.md`
(reconcile: new bucket, new routes, G8 engine move), `app/FRONTEND.md` (components/media),
`Bussines-finsksisu/TODO.md` (Klart-logg).
