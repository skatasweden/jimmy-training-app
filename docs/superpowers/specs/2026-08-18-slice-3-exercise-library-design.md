# Slice 3 — Exercise library — design

Status: built autonomously 2026-08-18 (Erik: "bygg slice 3, jag kan inte svara på frågor — lös
allt själv"). Every open question below is decided here with its rationale so the decision can be
revisited, never re-derived. Roadmap row: `docs/ROADMAP.md` slice 3.

## 1. Outcome — what is true when slice 3 is on `main`

**End-to-end locally (workerd + local Supabase):**

1. Jimmy (owner/coach) opens `/o/<orgId>/coach/exercises`, sees the org's library as hairline
   rows (name · movement pattern · load type · equipment · media marks), searches by name and
   filters by movement pattern / load type / equipment.
2. "Ny övning" → `/coach/exercises/new`: name, English name, description (coaching cues),
   movement pattern, load type, equipment (multi), primary/secondary muscles (tags), external
   video URL. Save → `POST /api/exercises/:orgId` → 201 → lands on the editor at
   `/coach/exercises/<id>`.
3. On the editor Jimmy uploads an **image** (compressed in the browser to ≤1600 px JPEG, then
   `PUT …/media/image`) and/or a **video** (≤ 50 MB, sent as-is, `PUT …/media/video`). The
   server validates the file by **magic bytes** (never the client MIME), caps the size, stores it
   in the private Storage bucket `exercise-media` under an org-scoped path, and records
   `{path, mime, size_bytes}` on `exercises.media`. The editor shows the image / plays the video
   through a **short-lived signed URL** minted by `GET …/media-urls`. Either can be removed.
4. Soft delete ("Ta bort") hides the exercise from the library; the row and its media stay (an
   exercise referenced by history — slice 7 — is never hard-deleted).
5. An **athlete** member can `GET` the library and any exercise (+ media URLs) — the catalog is
   readable by every member (slice 2 rule) — but every mutation answers 403.
6. Cross-org: a member of org A gets 403 on `/api/exercises/<orgB>/…` and a uniform 404 when
   addressing B's exercise id inside A.

**Not in slice 3:** the `code` column is present but unused (Phase 2 chart), no global
(`org_id IS NULL`) exercises (G9, Phase 2), no restore-from-trash UI, no athlete-facing exercise
page (athletes meet exercises inside workouts — slice 4/7), no transcoding, no thumbnails.

## 2. Decisions

| # | Decision | Rationale |
|---|---|---|
| D1 | `exercises.org_id` is **nullable** with `CHECK (is_global = (org_id IS NULL))`; Phase 1 server code always writes `org_id` and every read filters `org_id = :orgId` | Phase 2's global library is additive (no column change); `assertBelongsToOrg` compares `org_id === orgId`, so a NULL row can never bind to an org |
| D2 | Enums live as DB CHECKs **and** TS constants (`server/exercise/validate.ts`): `movement_pattern` (10 values from DOMAIN-MODEL §3.1), `load_type` (5), `equipment` (closed list, `text[] <@ ARRAY[…]`) — muscles stay free tags | Protection in the DB, decisions in TS; the closed lists are the seed of the Phase 2 chart |
| D3 | Media = `media jsonb` `{ video_url?: string, image?: {path,mime,size_bytes}, video?: {path,mime,size_bytes} }`. `video_url` (external https link) is client-writable via PATCH; `image`/`video` are **server-owned** and only change through the upload/delete media routes | MVP cut: "video as URL or Storage upload"; keeps one column as the domain model says while separating client-writable from server-owned keys (G5) |
| D4 | Uploads go **through the Worker** (`PUT …/media/:kind`, raw body): magic-byte sniff, size cap (image 8 MB, video 50 MB), whitelist `image/jpeg,png,webp` + `video/mp4,quicktime,webm`, stored with the **sniffed** content type at `orgs/<orgId>/exercises/<exerciseId>/<kind>-<uuid>.<ext>` in the private bucket `exercise-media`; the previous object of that kind is removed after the row update succeeds | G8 verbatim (single upload engine `server/exercise/media.ts`); 50 MB is the Storage stack's default limit locally and on the free tier — larger clips go in as an external URL |
| D5 | Playback/view uses **signed URLs** (`GET …/media-urls`, 1 h) minted only after `requireMembership`; the frontend never holds Storage credentials | `<img>`/`<video>` cannot send a Bearer header; proxying a 50 MB video through the Worker on every play is wasteful; signed URLs are unguessable, expiring, and org-checked at mint time. Since only whitelisted image/video types are ever stored, inline rendering is exactly what G8 permits |
| D6 | Soft delete only (`deleted_at`); no restore route in slice 3; media objects are kept on soft delete | History (slice 7) will reference exercises; a hard-delete guard trigger arrives with `set_logs` (FK) — nothing to guard yet |
| D7 | Slug = `slugify(name)` per org with a 4-hex suffix on clash — the org slug helper moves to `server/lib/slug.ts` and is shared | One slug implementation, not two |
| D8 | List endpoint returns up to 500 rows ordered by name, filters `q` (name/name_en/slug ilike), `movement_pattern`, `load_type`, `equipment` (contains) — no pagination | A coach's library is hundreds, not thousands; pagination is additive later |
| D9 | Coach UI: `/coach/exercises` (list + search + filter chips) and `/coach/exercises/new` + `/coach/exercises/:exerciseId` (one editor form). New ui components `ChipGroup` (toggle chips, single or multi — the >4-options replacement for `<select>`), `Textarea`, `MediaSlot` (upload/preview/remove) recorded in `DESIGN_SYSTEM.md` | Follows the design system's rule "Segmented ≤4, otherwise a paper panel" with a copy-paste-executable pattern |
| D10 | Athletes read (`requireMembership` only) — every mutating verb `requireRole('owner','coach')` | ROADMAP slice 2 rule inherited by 3–5 |

## 3. Database (two migrations, dev mode — nothing pushed yet for slice 3)

### 3.1 `20260818000005_exercises.sql`

```
exercises
  id uuid PK, org_id uuid NULL REFERENCES organizations(id) ON DELETE CASCADE,
  slug text NOT NULL (slug regex CHECK), name text NOT NULL (1–120), name_en text NULL (≤120),
  description text NULL (≤4000), movement_pattern text NOT NULL CHECK (IN 10 values) DEFAULT 'other',
  primary_muscles text[] NOT NULL DEFAULT '{}', secondary_muscles text[] NOT NULL DEFAULT '{}',
  equipment text[] NOT NULL DEFAULT '{}' CHECK (equipment <@ ARRAY[…closed list…]),
  load_type text NOT NULL CHECK (IN 5 values) DEFAULT 'weight',
  media jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(media) = 'object'),
  is_global boolean NOT NULL DEFAULT false, code text NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at, updated_at (trigger set_updated_at), deleted_at timestamptz NULL,
  CHECK (is_global = (org_id IS NULL)),
  UNIQUE (org_id, slug)            -- NULLs distinct: global slugs are Phase 2's problem
index exercises_org_name_idx (org_id, name) WHERE deleted_at IS NULL
RLS: SELECT TO authenticated USING (public.is_org_member(org_id)); no client writes
grants: authenticated SELECT; service_role SELECT, INSERT, UPDATE, DELETE; REVOKE TRUNCATE from anon/authenticated
view active_exercises (security_invoker) + GRANT SELECT
```

### 3.2 `20260818000006_exercise_media_bucket.sql`

`INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)` for
`exercise-media` (private, 52428800 bytes, the six whitelisted types) `ON CONFLICT (id) DO UPDATE`.
No `storage.objects` policies for `authenticated`/`anon` — only the Worker (service role) reads and
writes; clients get signed URLs.

## 4. Server — `server/exercise/` → `/api/exercises`

| Route | Gate | Engine |
|---|---|---|
| `GET /:orgId` (`?q&movement_pattern&load_type&equipment`) | G1 G2 | `list.ts` |
| `POST /:orgId` | G1 G2 G4 owner/coach G5 | `create.ts` |
| `GET /:orgId/:exerciseId` | G1 G2 G3 (org-filtered read → uniform 404) | `read.ts` |
| `PATCH /:orgId/:exerciseId` | G1 G2 G3 G4 G5 (`WRITABLE_FIELDS`) | `update.ts` |
| `DELETE /:orgId/:exerciseId` | G1 G2 G3 G4 | `delete.ts` (soft) |
| `PUT /:orgId/:exerciseId/media/:kind` (raw body) | G1 G2 G3 G4 G8 | `media.ts` `uploadExerciseMedia` |
| `DELETE /:orgId/:exerciseId/media/:kind` | G1 G2 G3 G4 | `media.ts` `removeExerciseMedia` |
| `GET /:orgId/:exerciseId/media-urls` | G1 G2 G3 | `media.ts` `signExerciseMedia` |

- `OBJECT_REGISTRY` gains `exercise: { table: 'exercises', orgColumn: 'org_id' }`; every
  `:exerciseId` route calls `assertBelongsToOrg(supabase, 'exercise', id, orgId)` first (uniform
  404), then the engine re-filters by `org_id` + `deleted_at IS NULL`.
- `validate.ts`: `MOVEMENT_PATTERNS`, `LOAD_TYPES`, `EQUIPMENT`, `normalizeExerciseInput()` (trim,
  length caps, closed-list checks, tag arrays ≤ 20 × ≤ 40 chars, `video_url` https-only ≤ 500
  chars) → `{ ok, value } | { ok:false, error }`. Same function for create and update (partial).
- `media.ts`: `sniffMediaType(bytes)` (JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, WebP
  `RIFF….WEBP`, MP4/MOV `ftyp` at offset 4 (brand → mp4 vs qt), WebM/Matroska `1A 45 DF A3`),
  `MEDIA_LIMITS`, `mediaObjectPath()`, upload/remove/sign engines. Errors: `unsupported_media_type`
  415, `payload_too_large` 413, `invalid_kind` 400, `upload_failed` 500.
- Error strings are fixed identifiers (G8); DB/Storage errors are logged server-side only.
- No `user_events` for exercise CRUD (business data, not user audit); `created_by` records the
  author.

## 5. Frontend

- Hooks `app/src/hooks/useExercises.ts`: `useExercises(orgId, filters)`, `useExercise(orgId, id)`,
  `useCreateExercise`, `useUpdateExercise`, `useDeleteExercise`, `useUploadExerciseMedia`,
  `useRemoveExerciseMedia`, `useExerciseMediaUrls` (staleTime 50 min). Keys:
  `qk.exercises(orgId)`, `qk.exercise(orgId, id)`, `qk.exerciseMedia(orgId, id)`.
- `app/src/lib/image-compress.ts`: `compressImage(file)` → canvas ≤1600 px, JPEG 0.82; falls back
  to the original when canvas is unavailable (jsdom) or the file is already small.
- Pages: `features/coach/exercises/ExercisesPage.tsx` (list), `ExerciseEditorPage.tsx`
  (new + edit), `ExerciseForm.tsx`, `MediaSlot.tsx`. Nav link "Övningar" in `CoachLayout`.
- New ui: `ChipGroup`, `Textarea`. Locale namespace `exercises` (sv source + en).
- The frontend loads media via the signed URLs from `/media-urls` — the documented Storage
  exception (CLAUDE.md "Frontend Data Access", `app/FRONTEND.md`).

## 6. Tests

- `tests/integration/exercises.test.ts` — create (201, slug, defaults), duplicate name → distinct
  slug, validation 400s, list + filters + search, read, patch (allow-list drops `org_id`/`slug`/
  `media`), soft delete hides + 404 after, athlete reads but cannot mutate (403 on every verb),
  media: PNG upload 200 + row updated + signed URLs, fake-magic upload 415, oversize 413, remove
  media, image replaced → old object gone.
- `tests/security/cross-org.test.ts` — probes for every `/api/exercises/<orgB>` verb (403) and
  B's exercise id inside A (404).
- `tests/security/athlete-scope.test.ts` — athlete 403 on create/patch/delete/upload.
- `tests/unit/exercise-validate.test.ts`, `tests/unit/media-sniff.test.ts`.
- App: `ExercisesPage.test.tsx` (renders rows, filter click), `ExerciseForm.test.tsx` (submit
  payload), locale parity picks up the new namespace automatically.

## 7. Docs touched in the same PR

`ARCHITECTURE_PRD.md` (domain, table, pages, hooks, cross-cutting), `docs/ROADMAP.md` (slice 3
✅), `supabase/MIGRATIONS.md` (baseline list), `PENDING-SECURITY-REVIEW.md` (row + gate report),
`docs/security/ACCESS-CONTROL-GATE.md` (pointer to `media.ts` as the G8 reference), `app/FRONTEND.md`
(hooks table, Storage exception), `app/DESIGN_SYSTEM.md` (ChipGroup / Textarea / MediaSlot),
`CLAUDE.md` (Frontend Data Access exception), `docs/DIRECTORY_STRUCTURE.md`.
