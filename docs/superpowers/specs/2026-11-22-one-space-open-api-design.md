# One account, one space, open API — design

**Date:** 2026-11-22 · **Status:** decided by delegation — Erik said "do everything you think is
best" (2026-11-22), so every choice below that is not marked **ERIK** is Claude's call and can be
overruled · **Input:** `2026-11-22-simplification-handoff.md` + Erik's follow-up message the same
day.

## 1. What Erik asked for

**ERIK, 2026-11-22** (translated; this message supersedes the open questions in the handoff):

- A web app where you follow programs.
- A fully open API that can change everything, so programs can be built with Claude.
- "It is silly that you can create several organizations. Your own account is the only place you
  create programs in and share to others."
- Others follow a program and change **their own version** of it — also through the open API, so
  an external AI can change it.
- "We do not need to build security at all — this is a hobby project for fun."
- From the handoff (still valid): the phone only follows, unfollows and trains; building happens
  on the computer; one shared exercise list so everybody collects statistics on the same
  exercises; building programs by hand is too hard.

Erik's message ended with "Then this, important" and was cut off. **That last point is unknown** —
ask him before treating this design as complete.

## 2. Goals, non-goals, anti-goals

**Goals**

1. One account = one space. No organizations anywhere in the UI or the API a user touches.
2. Everything the app can do, the API can do, with one key. A person can paste one prompt into
   Claude and have it build, publish, follow and edit programs.
3. Following a program gives you your own editable copy (already true since 2026-08-28).
4. The phone shows three things: today's training, programs (yours + find new ones), history.
5. One shared exercise list.

**Non-goals**

- New security work: no gate reports, no new cross-tenant test matrices, no rate limiting, no
  moderation. Login stays because the app must know whose space it is — that is identity, not
  security work. The existing checks stay where they are; they cost nothing to keep.
- Coach-and-athlete features (a coach assigning programs to other people, reading their logs).
  They only made sense with shared organizations.
- Rewriting the data model. `organizations` stays as the table behind "a space"; nothing is
  renamed in the database.

**Anti-goals**

- Losing logged training. No migration deletes sessions or set logs.
- A second way to do anything. The API calls the same engine functions as the app.

## 3. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| A | **Simplify in place** — keep the personal space (one hidden org per account, built 2026-08-28), remove everything that creates or shows other orgs, extend `/api/v1` | Smallest change that delivers all five goals. Server keeps some multi-member machinery that is no longer reachable. **Chosen.** |
| B | Remove `org_id` from the schema, key everything on `user_id` | Cleanest end state, but rewrites every table, engine, test and the live data for no visible gain. |
| C | Start a new small app | Throws away working session logging, the plan queue, the prescription model and the deploy pipeline. |

A is chosen because the product Erik describes is already 80 % there under the hood: every
account has a personal space, programs can be published, and following makes an editable copy.

## 4. The design

### 4.1 One space (PR 1)

- `/` signed in → straight to your space (Idag). The org picker, "create organization", the org
  switcher, Members, org Settings and the Athletes pages are removed, with their hooks and
  locale keys.
- Server: `POST /api/organizations`, `GET /api/organizations/open`, `POST …/join` and the member
  management routes are removed. `GET /api/organizations` (lists my space), `GET …/:orgId` and
  `…/my-role` stay — the app shell reads them.
- A URL for a non-personal org redirects to `/`.
- URLs keep `/o/:orgId/…` (Claude's call: flattening them touches every page and 22 test files
  and is invisible on a phone).
- Legacy team organizations (in production: "Finsksisu" — 24 exercises, 18 workouts, 1 program)
  are folded into their owner's personal space by a one-off SQL step **at deploy time, after
  looking at the production rows** — not by a blind migration. Until then their content is in
  the database but not shown. The fold must end by deleting the team organization's memberships
  and soft-deleting the organization: the member-management routes are gone, so a leftover
  membership would keep granting API access to that organization's rows with no way to revoke
  it.

### 4.2 Navigation (PR 1)

One navigation for everyone, no "coach" versus "train" surfaces.

| | Desktop sidebar | Phone bottom bar |
|---|---|---|
| Träna | Idag · Program · Favoriter · Historik | Idag · Program · Historik (+ Meny: Favoriter, Konto) |
| Bygg | Program · Pass · Övningar · API | not shown on the phone |

- "Program" (train side) is one page: the programs you follow (open, stop following) and, below,
  public programs to follow. `/utforska` remains as the detail route.
- The shell is rendered once around all signed-in routes, so moving between pages swaps only the
  content.
- **Unfollow** = the assignment is cancelled. Your copy of the program stays under Bygg so
  nothing you edited is lost (Claude's call; answers handoff W3 question 3).

### 4.3 Open API (PR 2)

- One key per account, always full access. Minted on the API page (label only; no scope
  checkboxes).
- `/api/v1` gains what is missing to do everything: publish/unpublish (already on
  `PATCH /programs/:id` via `visibility`), `GET /explore/programs[/:id]`,
  `POST /explore/programs/:id/follow`, `POST /assignments/self` (follow one of your own
  programs), the plan queue (`skip`, `reorder`, `add`, `remove`), favourites, duplicate
  workout/program, live sessions (start, log a row, complete) next to the existing import.
- Existing v1 routes and shapes are untouched (additive only), version `1.2.0`.
- The prompt is rewritten for the new model: "this key is your account", build → publish →
  follow → edit your copy.
- A remote MCP endpoint (so Claude.ai chat can use the API as a connector) is the natural next
  step and is **not** in this PR.

### 4.4 Shared exercise list (PR 3)

- Exercises become one global list (`org_id NULL`, `is_global = true` — the schema was prepared
  for this). Everybody reads it; anybody signed in can add to it; names are unique
  (case-insensitive), so adding a name that exists answers the existing exercise.
- Only the account that added an exercise can change or delete it, and an exercise used by a
  workout cannot be deleted. This is not security work: a rename by one person (or by an AI
  tidying up) would silently change the exercise under everybody's programs and statistics.
- Migration: copies made by follows collapse onto their original (`source_exercise_id`), then
  same-name exercises merge onto the oldest; `workout_exercises` and `set_logs` are repointed,
  never deleted. Following a program no longer copies exercises.
- This answers handoff W1 questions 1–3: no private exercises; nobody owns the list as a whole
  (each exercise is changed by whoever added it); existing rows are merged.

### 4.5 Later, not in this round

Statistics pages on the shared list, the MCP endpoint, install-as-app (PWA), a visual pass over
the phone screens (handoff W4 — needs Erik to point at the screens that feel hard).

## 5. Constraints for the builder

- Work in a worktree, merge by PR, never commit in Erik's primary folder (repo `CLAUDE.md`).
- UI text Swedish via `t()` with English added; code and docs English.
- Nothing is deployed to production without Erik's explicit go — the fold of "Finsksisu" and
  the exercise merge touch live rows.
- The prescription model is not simplified (`CLAUDE.md` "The real programs set the bar").
- The repo `CLAUDE.md` security sections (gate G1–G9, security hub, cross-org test matrix) no
  longer describe how this project is run; they are updated in the PR that lands PR 1.
