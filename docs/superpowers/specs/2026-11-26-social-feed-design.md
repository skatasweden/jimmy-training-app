# Social: people, follow requests, feed, session posts with media — design

**Date:** 2026-11-26 · **Status:** approved by Erik in conversation (2026-11-26: "bygg allting").
Choices marked **ERIK** are his; everything else is Claude's call and can be overruled.

## 1. Intent

Erik (translated): the phone's Konto tab should open a menu (Förmåga, Kontoinställningar,
Historik); Historik leaves the bottom bar and **Flöde** takes its place. In Flöde you search for
people, see their profile and ask to follow them. Their training then shows up in your feed —
"like Strava, but with an Instagram feel". Training becomes something you share with people you
choose, not only something you log.

## 2. What Erik decided (ERIK)

1. **Konto → a menu sheet** with three choices: **Förmåga**, **Kontoinställningar** (today's
   `/konto` page, renamed), **Historik** (moved out of the bottom bar).
2. Bottom bar becomes **Idag · Program · Favoriter · Flöde · Konto**.
3. **Follow like a private Instagram account**: you send a request; the other person accepts it
   from a **notification icon**; only after acceptance do you see their profile content.
4. **Profile page**: their stats, their abilities (förmåga) and all their completed sessions as a
   feed. Before acceptance: name, picture, a follow button — nothing else.
5. **Feed** of the people you follow, with **likes and comments**.
6. **Images and video on a session**, on the whole session or on one specific exercise in it.
   Upload from the library or take a photo/video with the camera.
7. **Finish sheet** ("Slutför passet") gets: a **description** that is shown in the feed, the
   existing **secret note** (`athlete_notes`, never shown to anyone else), the attached images
   and videos, and buttons to add media or take a photo/video.
8. **Approach A**: everything in our own app (no third-party feed service). **Video is converted
   in the browser** so an upload never exceeds 50 MB.

## 3. Goals, non-goals, anti-goals

**Goals:** the eight points above, working on the phone (320–430 px) and on desktop, in the
reference design (`DESIGN.md`: paper/ink/one green, Bricolage Grotesque + Inter, hairlines).

**Non-goals:** moderation, blocking, reporting, rate limiting, security reviews (CLAUDE.md "No
security work"). Push notifications outside the app. Direct messages. Stories. Hashtags.
Public (non-follower) feeds.

**Anti-goals:**
- A follower ever seeing the **secret note** (`athlete_notes`), or anything of a person who has
  not accepted them.
- Touching the immutability of a completed `workout_session`. Description and media live in their
  own table beside the session.
- Losing or rewriting logged training.
- A second path for anything: the app and `/api/v1` call the same engine functions.

## 4. Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | Own tables + engines in `server/social/`, uploads through the existing media engine, feed computed on read | One path, no new services; 50 MB per file | **Chosen (ERIK)** |
| B | Third-party feed service (Stream etc.) | Fast to Instagram-level features; data leaves the app, second path | Rejected |
| C | A, but video uploaded directly to Storage via a signed upload URL | Longer videos possible | Not needed — the browser converts video to ≤ 50 MB (ERIK) |

## 5. Design (Claude's calls unless marked)

### 5.1 Navigation (part 1)

- `nav-tree.ts` stays THE tree. Phone bottom bar: `today`, `programs`, `favorites`, **`feed`**
  (`/o/:orgId/train/feed`, a training-fitting icon — not Instagram's), `account`.
- The `account` tab no longer navigates; it opens a bottom **sheet** (reuse `components/ui/Sheet`)
  with three rows: Förmåga (`/o/:orgId/train/abilities`, read-only phone view — the existing rule
  "the phone shows abilities and never asks for them" stands; editing stays on desktop
  `/coach/abilities`), Kontoinställningar (`/konto`), Historik (`/o/:orgId/train/history`).
  The tab shows active when any of those three routes is active.
- The notification icon (bell-like, training-fitting) sits in the phone's sticky top row (right
  side) and in the desktop sidebar, with an unread count badge.
- Desktop sidebar gains **Flöde** in the train group and keeps Historik; account footer is
  renamed Kontoinställningar.

### 5.2 Profiles

- `user_profiles` gets `avatar` (jsonb `MediaObject`, nullable) and `bio` (text ≤ 160, nullable).
  `display_name` already exists and is what search matches (case-insensitive `ILIKE`, min 2
  chars, max 20 results, never your own account, never inactive accounts).
- Avatar and bio are edited on Kontoinställningar (`/konto`). Avatar upload: browser compresses
  to ≤ 800 px JPEG, server goes through `server/media/engine.ts` (magic bytes), bucket `social`.
- Profile route: `/o/:orgId/train/people/:userId`. Before acceptance: avatar, name, bio, follow
  button (state: Följ / Förfrågan skickad / Följer). After acceptance: stats, abilities, sessions.

### 5.3 Follows and notifications (part 3)

- Table `follows (id, follower_id, followee_id, status 'pending'|'accepted', created_at,
  accepted_at)`, UNIQUE `(follower_id, followee_id)`, CHECK follower ≠ followee. **One-way**:
  A accepting B lets B see A — not the reverse (B can send their own request).
- Engine `server/social/follow.ts`: request, cancel, accept, decline (deletes the row), unfollow
  (deletes), remove-follower (deletes). Hard-delete is fine here: a follow is not training data.
- Table `notifications (id, recipient_id, actor_id, kind 'follow_request'|'follow_accepted'|'like'
  |'comment', post_id nullable, comment_id nullable, created_at, read_at)`. Written ONLY by the
  social engines in the same RPC as the action. Accepting/declining a request removes its
  `follow_request` notification. Unlike removes the like notification.
- Notification page `/o/:orgId/train/notifications`: follow requests on top with Acceptera /
  Avböj, then the list (likes, comments, accepted requests), newest first. Opening the page marks
  all read. The badge updates via Realtime on `notifications` filtered by `recipient_id` (needs
  an RLS SELECT policy `recipient_id = (select auth.uid())`; add a helper in
  `app/src/lib/realtime.ts` — this is user-scoped, not org-scoped, so `onOrgTableChange` does
  not apply; use INSERT + UPDATE + DELETE events separately, never `*` with a filter).

### 5.4 Session posts and media (part 2)

- Table `session_posts (session_id PK → workout_sessions, author_id, description text ≤ 2000,
  created_at, updated_at)`. One post per completed session, created by `completeSession()` in
  the same transaction (description may be empty). Editable afterwards by the author (description
  only). A soft-deleted session hides its post.
- Table `session_media (id, session_id, author_id, exercise_id nullable, kind 'image'|'video',
  object jsonb MediaObject, poster jsonb MediaObject nullable, position int, created_at)`.
  `exercise_id` set = attached to that exercise in the session. Media can be added during the
  session (in the exercise detail view: "Lägg till bild/film") and in the finish sheet, and
  removed by the author. Max 10 per session.
- Uploads go through the Worker with the existing engine (bucket `social`, private, signed URLs
  1 h). Image: browser → ≤ 1600 px JPEG. **Video: browser converts** with WebCodecs via the
  `mediabunny` library to 720p H.264/AAC mp4 with a bitrate computed from duration so the file
  is ≤ 48 MB; videos over 3 minutes are refused with a clear message; a browser without
  WebCodecs uploads the original if it is already ≤ 50 MB, else shows "Korta filmen". A poster
  frame (JPEG) is captured in the browser and uploaded with the video. Progress is shown while
  converting and uploading.
- Camera: `<input type="file" accept="image/*" capture="environment">` and the same for video;
  "Välj från biblioteket" uses the input without `capture`.
- Finish sheet order: stats → Hur tungt (RPE) → **Beskrivning (syns i flödet)** →
  **Hemlig anteckning** (existing, label says only you see it) → media strip with
  [+ Lägg till] [Ta bild/film] → Slutför passet.

### 5.5 Feed, profile content, likes, comments (part 4)

- Feed `/o/:orgId/train/feed`: posts of everyone you follow with status accepted **plus your
  own**, newest first, cursor pagination (20). Empty state: a search field and a line telling
  you to find people to follow. Search is reachable from the top of the feed at all times.
- A post card (Instagram feel, our design): avatar + name + time ago; workout name; media
  carousel (swipe, dots) if any; description; stat chips (time, sets, kg lifted); like button +
  count; comment count → comment sheet. Never the secret note. **Time** (2026-11-27) is training
  time, not the clock from start to finish: a session can stand open overnight, so every pause
  (over 30 min without a logged set) is cut out — `trainingSeconds` in `server/social/stats.ts`;
  the profile's total time adds up the same.
- Likes: `post_likes (session_id, user_id, created_at)` PK both. Comments: `post_comments (id,
  session_id, author_id, body ≤ 500, created_at, deleted_at)`; author of the comment or of the
  post can delete (soft).
- Who can see a post: its author and accepted followers of the author — ONE function
  `canSeeAuthor(viewer, author)` in `server/social/`, used by every read (feed, profile, post,
  likes, comments, media URLs).
- Profile content after acceptance: **stats** (sessions completed, total time, total kg lifted,
  sessions last 30 days, best estimated 1RM per exercise from the logs — reuse
  `server/ability/`), **abilities** (current values), **sessions** as the same post cards.
- Your own profile (`people/<you>`) is reachable from your avatar in the feed header. The account
  menu keeps exactly the three ERIK items.

### 5.6 Open API

Everything above gets `/api/v1` routes through the same engines (additive, API version bump to
1.4.0): search people, profile, follow/accept/decline/unfollow, notifications, feed, post
description, media upload, like/unlike, comment. Add them to `V1_ROUTES` and the MCP tool list
where the MCP layer mirrors v1.

### 5.7 GDPR

`gdpr-export` includes the account's follows (both directions), posts, media list, likes,
comments and notifications.

## 6. Build order

1. Navigation: account sheet, Flöde tab (feed page with the empty state + search placeholder),
   phone abilities view.
2. Session posts + media + the new finish sheet + media in the exercise view.
3. Profiles (avatar, bio, search), follows, notifications + bell.
4. Feed, profile content, likes, comments, `/api/v1` + GDPR completion.

Each part: migration (numbered `20261126500NNN_…` to avoid colliding with parallel worktrees),
server engine + routes + v1, hooks via `authFetch`, Swedish `t()` text + English, tests, browser
check at 320/375/430 px and desktop.

## 7. Left to the builder

Icon drawings, exact copy (plain Swedish, `feedback-copy-say-jimmy` tone), card spacing within
`DESIGN.md`, whether the bell lives inside the top row or as a floating button on very narrow
screens.

## 8. Additions (Erik, 2026-11-26, after the first local review)

### 8.1 Swipe down to close the full-screen viewer (ERIK)

`MediaViewer` closes when you drag an item down (or up) and let go past ~100 px or with a quick
flick; under that it springs back. While dragging, the item follows the finger and the black
background fades. The first few pixels of movement decide the direction: horizontal = the
existing swipe between items, vertical = the close drag — never both at once. Respects
`prefers-reduced-motion` (no spring, just close).

### 8.2 Swipe between the bottom-bar pages (ERIK)

On the phone (< lg), a horizontal swipe on one of the bottom-bar pages moves to the neighbouring
tab: **Idag ⇄ Program ⇄ Favoriter ⇄ Flöde**. Konto is a menu, not a page, so Flöde is the end.
Claude's calls:
- Only on those four root routes, never on a sub-page (a program, a profile, Notiser, the session
  player) and never while a sheet or the viewer is open.
- A gesture that starts inside something that scrolls sideways (the gallery, the Kommande row,
  program circles) or in a text field belongs to that thing, not to the page.
- It must feel deliberate: horizontal distance ≥ ~60 px and clearly more horizontal than
  vertical, so scrolling down a page never changes tab. The new page slides in from the side it
  came from (short, ease-out; none under `prefers-reduced-motion`).
- The order comes from `bottomTabs()` in `nav-tree.ts` — no second list.

### 8.3 Post without a session (ERIK: "posta utan att behöva göra ett pass")

A post can stand on its own: text and/or up to 10 images/videos, no workout. Claude's calls:
- It is **not training**: it never counts in stats, never shows in Historik, has no stat chips.
  It shows in the feed and on the profile like any post, with likes and comments, and the same
  visibility (author + accepted followers, `canSeeAuthor`).
- Created from a **"Nytt inlägg"** button in the Flöde header (phone and desktop): a sheet with
  the description field, the same media picker (library / Ta bild / Filma, browser conversion)
  and **Dela**. Needs text or at least one media item. The author can edit the description and
  media afterwards and delete the post (a free post is not training data, so deleting it is real
  deletion, media included).
- **Data model**: one post concept for both kinds. A post has its own id, an author, an optional
  `session_id` (unique when set) and a description; media, likes, comments and notifications
  hang on the post id. For a session post the id may simply equal the session id so existing
  links keep working; media added during a session before it is completed must still work.
  The social migrations (`20261126500001`–`0004`) are not deployed anywhere, so rewrite them
  cleanly instead of stacking alter-migrations, and rebuild the local social tables (only QA data
  lives there).
- `/api/v1` (+ MCP tool) gets create / edit / delete for a free post, through the same engine.

**Built (2026-11-26) — Claude's calls in the build:** the tables are `posts` (`id`, `author_id`,
`session_id` UNIQUE NULL with CHECK `session_id = id` when set, `description`, `published_at`),
`post_media`, `post_likes`, `post_comments` (migration `20261126500001`; §5.4/§5.5's
`session_posts` / `session_media` names are history). `published_at` NULL = not shown yet: the
post of a session still in progress (created by its first media upload — the media keep working
during the session and are on the post the completion shows) or a free-post **draft**. A draft is
how media reach a free post one file at a time: the composer creates it with the first file, uploads
each file onto it and Dela publishes it (`POST /posts/:id/publish`); text only is one call
(`POST /posts { description }`). Closing the composer with content asks before it throws the draft
away; leaving the page itself with content gets the browser's `beforeunload` question, and a page
that does unload deletes its draft with a `keepalive` request (`pagehide`). A draft whose discard
still never reached the server (offline, the tab killed before the draft's create answered) is swept
with its files once it is a day old, when the same person writes their next post
(`sweepStaleDrafts`, no cron). The edit sheet of a free post ("Ditt inlägg") applies every change —
text and media — on Spara: × only takes an item off the list, closing without saving brings it
back; a file uploaded there waits on a never-shared draft of the sheet's own (nobody sees it), and Spara is
ONE `PATCH /posts/:id { description, media }` — `media` the whole list after the change, the draft's
files moving over — through the RPC `social_post_edit`: all of it lands or none of it, so a failed
Spara is simply sent again; the draft goes when the sheet closes. A free post is deleted through the
RPC `social_post_delete` (row locked, media read and row deleted in one transaction — a racing upload
fails instead of leaving a file). Abandoning a session deletes its never-shared post with the media
added during it (the abandon question says so when there are any); `sweepStaleDrafts` also takes
such a post a day later if that ever failed. Under StrictMode (the dev server) the composer re-opens itself after the double effect, so
files can be added locally too. A notification on a free post without text names it by its media
("En bild", "2 filmer"); "Ta bild" / "Filma" are hidden with a mouse (a computer ignores `capture`). The feed orders by `published_at`. A session's post is still edited on the session
(`PUT …/sessions/:id/post`); the free-post routes answer `not_a_free_post` for it. MCP `create_post`
is text only (no bytes through MCP).
