# The Program feed, ratings and reviews — design

**Date:** 2026-11-27 · **Status:** built; Erik handed over the calls ("Kör det du tror är
smartast", 2026-11-27). Everything not quoted from Erik is Claude's call and can be overruled.

## 1. What Erik asked for

From a screenshot of the Program tab (translated): the page is strange — two circles on top and
"nobody else has published a program yet". All programs should show the way posts do in the feed,
everybody should be able to tap **show content** and **follow**, so the buttons are in the feed.
You should be able to **rate 1–5, see how many ratings**, and **comment / write a review**. The two
circles are strange. A **filter button**: friends, mine, rating-based, category (maybe sport).
"This has to be super good UX for mobile."

## 2. Why the page was empty

The feed hid your own programs and the ones you already had a copy of (they were the circles), and
the only public programs in production were Erik's own. So the feed was empty and two circles sat
on top.

## 3. Goals, non-goals, anti-goals

**Goals:** every program as a post with Visa innehåll + Följ; ratings with a count; reviews;
Alla · Vänner · Mina; sort by rating; filter by category; everything also in `/api/v1` and MCP.

**Non-goals:** moderation of reviews, reporting, a fixed list of sports (the free-text category
stays), statistics on how many follow a program.

**Anti-goals:** a rating from somebody who never had the program; rating your own program; a
second follow path; losing the way to the plan you follow.

## 4. Decisions (Claude's calls)

| # | Decision | Why |
|---|---|---|
| D1 | **Who may review:** only somebody who follows or has followed the program (a copy of it was ever made for them — `programs.source_program_id` + `created_by`, deleted copies count), never its maker. | A rating then means "I have trained this". The other options were "everybody signed in" (fast, but meaningless ratings) and "only after a finished session" (most trustworthy, too slow with few users). |
| D2 | **One review per person per program:** 1–5 stars + optional text ≤ 1000, changeable and removable. No separate comment thread. | App-store pattern; the count means people, not messages; comments already exist on posts in Flöde. |
| D3 | Average and count are **calculated on read** (`review/engine.ts` `ratingSummaries`), never stored. | Stored vs calculated rule; small numbers. |
| D4 | Reviews are **public** with name and picture, and the sheet says so. | Like an app store; a review is a statement about a public program, not training. |
| D5 | **Alla · Vänner · Mina** always visible (segmented), sort + category behind **Filter**. | The three views are where you go every time (Mina replaces the circles); sort/category are occasional. |
| D6 | **Vänner** = programs by people who accepted you as a follower in Flöde (`scope=friends`). | Reuses the follow relationship that exists. |
| D7 | **Mina** = every program of your space: built or copied, private or public. Your copy shows the original's maker and rating. | Before, the circles were the only way on the phone to follow your own private programs. |
| D8 | **Kategori** stays free text; the filter lists the categories in use with counts, matched without regard to case. | A fixed sport list is a separate decision; the field already says "T.ex. Skidor, Simning". |
| D9 | **Sort by rating:** best average first, then most ratings, unrated last (window of the 1000 newest public programs). | Transparent; enough for the app's size. |
| D10 | **Följ never leaves the page:** the button becomes Följer ✓ and a line points to Idag. Följer opens a sheet: Öppna programmet / Sluta följa. | A feed you browse should not jump away; the plan is still one tap away. |
| D11 | **Visa innehåll** for your own programs: a new page `/o/:orgId/train/programs/:id` over the SAME fail-closed closure as a public program (`readOwnProgramContent`), one shared view `ProgramContent`. | One view, one closure engine; private programs needed a content page. |

## 5. Where it lives

Migration `20261127500001_program_reviews.sql`; `server/review/engine.ts`; `server/explore/read.ts`
(scope, sort, categories, creator as a person, rating, own content); routes in
`server/explore/routes.ts` and `server/program/routes.ts`; `/api/v1` 1.9.0 + MCP tools
(`docs/EXTERNAL-API.md` §3.3j); GDPR export `reviews`. App: `features/train/programs/`
(`TrainProgramsPage`, `FollowControl`, `OwnProgramPage`), `features/explore/ProgramContent.tsx`,
`components/rating/`. Design rules: `app/DESIGN_SYSTEM.md` "Program post", "Program top", "Rating".
