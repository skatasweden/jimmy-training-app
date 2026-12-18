# Design System — MANDATORY

Two surfaces, one product: the **coach dashboard** (Jimmy builds things — dense, desktop-first,
still usable on a tablet) and the **athlete surface** (an athlete trains — dead simple, mobile-first,
one thing per screen). Both share tokens and components; they differ in density and navigation.

**Visual language is decided** (Erik, 2026-08-18): **the public start page is the reference design
for the whole product.** Paper ground, ink text, one green accent, Bricolage Grotesque + Inter,
mono eyebrows, 3px radius, hairlines instead of boxes, no shadows. The full record (palette,
type, radii, motion, law book, bootstrapping files) lives in [`../DESIGN.md`](../DESIGN.md), the
visual specimens in [`../design-library/brandbook.html`](../design-library/brandbook.html), and
the living reference is `src/features/start/StartPage.tsx` + `start.css`. This file holds the
page-level, copy-paste-executable rules for the two surfaces.

## This is a living document — the contract

Owned by the designer (Erik until someone else takes it). Its purpose is that **any AI session,
given only this file, produces UI the designer would approve without corrections.**

1. **New pattern → new rule, same PR.** A pattern that lives only in one page's code is an
   accident waiting to be violated.
2. **Repeated correction = broken rule.** Correcting the AI the same way twice means the rule is
   missing or unclear — fix the rule, not just the page.
3. **Rules are copy-paste executable.** Exact Tailwind classes, exact tokens, a named reference
   file — never taste words alone.
4. **Look in `start.css` first.** When a surface needs a pattern that is not here, the start
   page probably has it (eyebrow, section head, log rows, cards, footer). Port it, then write it
   down here.

5. **A redesign starts from what is built.** "Make a new design for X" means: new shapes inside
   the rules of this file — never a page from a blank sheet. Before writing a phone page, read
   "The phone frame" below and the reference pages it names; after, run its check. Erik,
   2026-11-24, after the rebuilt session player could be dragged sideways on the phone while
   Idag and Program could not: "when I tell an AI to make a whole new design of something, it
   has to work from what we have built before".

When adding a rule include: the rule, exact classes/tokens, one reference implementation, and
delete any rule it replaces.

## The phone frame — locked, 2026-11-24 — every page below `lg`, every redesign

**Summary:** on a phone the page is exactly as wide as the screen — it can only move up and down,
nothing sticks out at the sides, and no text leaves its card. Three mechanisms give that; a page
that is built outside them (a full-screen layer, a sheet, a list that scrolls by itself) has to
opt in, and a test fails the build when it does not.

| Rule | How (copy-paste) | Where |
|---|---|---|
| The document never moves sideways | `html, body { overflow-x: clip; overscroll-behavior-x: none }` — already global; never override it, never "fix" a wide page with `overflow-x-hidden` on a wrapper. | `src/globals.css` |
| **An own scroller locks itself** | The lock above covers the document only. An element with `overflow-y-auto` / `overflow-y-scroll` is a scroller of its own, and CSS turns its unset `overflow-x` into `auto` — so the whole layer drags sideways the moment anything inside is one pixel too wide. Every such element also says **`overflow-x-hidden`** (or `overflow-x-auto` when it really is a sideways row). This is how the session player broke on 2026-11-24. Guarded by `src/styles.test.ts` (`npm run test:app`). | `SessionPage.tsx` (player), `components/ui/Sheet.tsx` |
| Long words break | What people write can be one long word — the real exercise "Valfri kondition (cykel/löpning/rodd/airbike/simning/längdskidor)". `html { overflow-wrap: break-word }` is global, so text breaks at the edge of its box; it only works when the box can shrink, so the text column of a flex row is **`min-w-0 flex-1`**. A name that can be long gets `breakAfterSlash(name)` (`lib/text.ts`) so it breaks after a slash, not mid-word. | `globals.css`, `ExerciseCard.tsx` |
| Never nowrap what people wrote | `whitespace-nowrap` only on our own short words (a label, "95 kg"). Names, notes and descriptions wrap; one-line places (a header title, a dock line) use `truncate` on a `min-w-0` box. | `ExerciseCard.tsx`, `SessionPage.tsx` header |
| Full-screen layers | A layer over the app is `fixed inset-0` + (if it scrolls) `overflow-y-auto overflow-x-hidden overscroll-contain`, its content column `mx-auto max-w-[560px] px-4` (session) or `max-w-[520px] px-5` (other train pages). | `SessionPage.tsx`, `CoachClockView.tsx` `CoachScreen` |
| The check — before you say done | At **320 × 640** and **375 × 812**, with the longest real content (the exercise name above; a long program name; a long note), open the page and every sheet / layer on it and measure, in the browser: `document.documentElement.scrollWidth === innerWidth`, and for the layer `el.scrollWidth === el.clientWidth`. A screenshot alone is not the check — clipped text hides it. | — |

Reference pages that already hold the frame: `features/train/today/TrainHomePage.tsx` (Idag,
including its sideways KOMMANDE row), `features/train/programs/TrainProgramsPage.tsx` (Program),
`features/train/session/SessionPage.tsx` (the player, a full-screen layer).

## The phone, 2026-11-22 — read this first for anything below `lg`

Erik, 2026-11-22: "on the phone it must be easier to tap things — the bottom menu has small
buttons — and make it look more like Instagram." These rules replace every older phone rule in
this file and in `../DESIGN.md` that disagrees (text-only tabs, the Meny sheet, 16px nav icons).
The palette, the two typefaces and the paper ground are unchanged; what changes is the shape of
the phone UI. Desktop (≥ `lg`) keeps the paper sidebar with text links.

| Pattern | Rule (copy-paste) | Reference |
|---|---|---|
| Bottom bar | Five tabs: Idag · Program · Favoriter · Flöde · Konto (2026-11-26, spec `docs/superpowers/specs/2026-11-26-social-feed-design.md` §5.1 — Flöde took Historik's place). Each tab `flex min-h-[64px] min-w-0 flex-1 flex-col items-center justify-center gap-1 active:scale-95`: a 26px **training** icon with its name under it (`text-[0.7rem] leading-none`). The page you are on is the **solid** icon + `text-ink font-semibold`; the others outline + `text-muted`. | `components/shell/AppShell.tsx` `BottomBar`, `components/shell/icons.tsx` |
| Swipe between tabs (2026-11-26) | On the four bottom-bar pages (Idag ⇄ Program ⇄ Favoriter ⇄ Flöde, the order of `bottomTabs()` — Konto is a menu, so Flöde is the end, no wrapping) a horizontal swipe moves to the neighbouring tab (spec social §8.2): finger left = the next tab, which slides in from the right (260 ms, 24 % + fade, the product's ease-out; nothing moves under `prefers-reduced-motion`). Deliberate only: ≥ 60 px sideways and the vertical travel at most half of it, so scrolling down never changes tab; a start within 24 px of a screen edge is the system's back swipe. Never on a sub-page (a program, a profile, a post, Notiser, the player), never while any `aria-modal` dialog is open (a sheet, the viewer, the coach clock); a gesture that starts in a text field, on a sideways row marked `data-swipe-own` (Kommande — always, even while the row still fits) or inside anything else that actually scrolls sideways right now (the gallery with more than one item; a one-photo post does not scroll, so a feed of them still swipes) belongs to it. The page slides inside an `overflow-x-clip` wrapper in `AppShell`, so the 24 % offset never widens the document even without the global html/body clip. The listeners are passive — the page's own scroll is never blocked. Below `lg` only. Tested with synthetic touches (the decision, the slide, the reduced-motion path); still to try once on a real phone: how Kommande and the feed gallery scroll under the finger, how a swipe feels, and the iOS edge back swipe next to the 24 px gutter. | `components/shell/useTabSwipe.ts` (used by `AppShell`) |
| Icons | From the gym, never a social app's set (Erik 2026-11-22: "not that similar to Instagram — fit training"): dumbbell = Idag, clipboard plan = Program, star = Favoriter, a card with a pulse trace = Flöde, person = Konto; in the Konto sheet a dial = Förmåga, person = Kontoinställningar, rising bars = Historik. Drawn in `components/shell/icons.tsx` on a 24 grid, stroke 1.75, `currentColor`, each with an outline and a solid state; details inside a solid shape use the paper colour. No icon library, no house / magnifier / heart. In a post (2026-11-26, Erik: "egen design på ikonerna") the like is a **flame** (`FlameIcon`: outlined with its inner flame; solid green with the inner flame in paper when liked; the double-tap pop is the reverse, paper with a green inner flame) and the comments a **note-bubble** (`CommentIcon`: a 3px-cornered square bubble with two text lines), both stroke 1.75 in `components/social/icons.tsx`. | `icons.tsx` |
| Top row | `sticky top-0 z-30 min-h-[52px] justify-between border-b border-line-soft bg-paper px-5`: the wordmark left, the **bell** right (2026-11-26, spec social §5.1) — a 48px round link to Notiser holding the 26px `bell` icon (a bell hung from a bracket, clapper below — outline idle, solid on the page), the unread count on an 18px `bg-accent text-paper ring-2 ring-paper` badge at the link's top-right corner (`-right-1 top-[1px]`, so it only overlaps the bell's corner; 9+ above nine), the count in its `aria-label`. The same bell sits beside the wordmark in the desktop sidebar. | `AppShell.tsx` `MobileTopRow`, `shell/NotificationBell.tsx` |
| Konto sheet | The Konto tab is a button (`aria-haspopup="dialog"`), not a link: it opens a bottom `Sheet` (portalled to `<body>`, so it is never caught in the bar's stacking context) named "Konto" with exactly four 64px rows — icon · name · chevron, `divide-y divide-line-soft`: **Förmåga** (`/train/abilities` — the person enters and changes their abilities there, see "Edit sheet" below; 2026-11-27), **Kontoinställningar** (`/konto`), **Historik** (`/train/history`), **Koppla din AI** (`/train/connect`, two chain links — owner list 2026-12-16 §11; on the computer the same page is a link in the sidebar footer above Kontoinställningar). The tab is the solid icon when any of the rows' routes is active. A row navigates and closes the sheet; like every new page (the shell scrolls to the top on a pathname change, back/forward keeps its place), it opens at the top. Nothing else goes in it (ERIK 2026-11-26; the fourth row by the owner's list 2026-12-16). `/konto` is titled Kontoinställningar and keeps the install note, profile and Logga ut. | `components/shell/AppShell.tsx` `MenuTab`, `nav-tree.ts` `accountMenu` |
| Program post (2026-11-27) | Program is a feed of posts like Flöde (spec `docs/superpowers/specs/2026-11-27-program-feed-reviews-design.md`): edge to edge below 560 px (`max-[559px]:-mx-5`, `bg-surface`, 8 px apart), a white `rounded-card shadow-card` above. Header row: 40px `Avatar` + maker's name (a link to their profile, `min-h-[44px] min-w-0 flex-1`) and, on the right, a quiet chip for what it is to you (Ditt · Privat · Publik · Kopia). Then the cover / `ProgramPoster` (the link to the content), name `font-display` 1.25rem, one muted `programMeta` line (it already holds the category — never append it again), the `RatingLine` (a link to `#recensioner`), up to three lines of description, then **Visa innehåll** (`QUIET_TIGHT`) and **Följ** (`ACCEPT_TIGHT`) side by side — or **Följer ✓** (`QUIET_TIGHT`) that opens the following sheet (Öppna programmet · Sluta följa). Följ never leaves the page; a status line points to Idag. | `features/train/programs/TrainProgramsPage.tsx` `ProgramPost`, `FollowControl.tsx` |
| Program top (2026-11-27) | The search (`min-w-0 flex-1`, 48px) and a 48px hairline **Filter** button (three sliders; a green count badge like the bell's when sort or category is set). Under them, always in sight, **Alla · Vänner · Mina**: `grid grid-cols-3 rounded-full bg-paper-2 p-1`, the chosen one `bg-surface shadow-card`, 44px. The filter's choices show as removable green-tint chips that wrap (never a sideways row). The filter `Sheet`: Sortera (Senaste · Bäst betyg) and Kategori (Alla + the categories in use, with counts) as 44px pills, the chosen one `bg-ink text-paper`; changes apply at once, **Visa program** (`PRIMARY`) closes, **Rensa filter** (`QUIET`). | `TrainProgramsPage.tsx` |
| Rating (2026-11-27) | Five Favoriter stars filled to the average (a clipped solid row in the green over an outline row in `text-line`), then the average bold with one decimal ("4,6") and "· 12 betyg" muted; nothing rated = "Inga betyg än". The reviews section (`#recensioner`) ends a program's content: the average large, ONE button for you (`PRIMARY` Betygsätt / `QUIET` Ändra din recension) or a calm line why not, then the reviews (avatar 40 · name · time · small stars · text). The review sheet: five 56px star targets, the word for the chosen number, an optional text, "Syns för alla …", `PRIMARY` Spara, and an underlined "Ta bort din recension" that asks once more. | `components/rating/Stars.tsx`, `components/rating/ProgramReviews.tsx` |
| Poster | A feed image without a photo is never a grey box: `bg-accent` square with the name in `font-display` bold, `text-paper`, bottom-left. | `components/media/ProgramPoster.tsx` |
| Edit sheet (2026-11-27) | A value you can change on the phone (an ability) is a 64px row — label `min-w-0 flex-1` · value in `font-display` · chevron, `aria-haspopup="dialog"`, `active:bg-paper-2` — that opens THE `Sheet` named after the thing. In the sheet: one big field (`!py-3 font-display !text-[1.5rem]`, the label above it in `text-[0.95rem] font-medium`, one hint or the error under it), the **Mätdag** when the value has one (`type="date"`, `max` today, prefilled with today's local day), then `PRIMARY` Spara and — only when something is stored — `QUIET` Ta bort full width under it. A choice of mode is `Segmented size="lg"` (full width, 48px). No field takes the focus when the sheet opens (THE `Sheet` gives it to its close button and back to the row). Spara with nothing changed only closes. A number with a separator (a pace `4,10`) uses `inputMode="decimal"` — a phone's numeric keypad has no `:` or `,`. An invalid value is not sent: the field says what it takes. Success closes the sheet; a failure stays in it. | `features/train/abilities/AbilitySheets.tsx` |
| Long single choice (2026-12-16) | Three or more options whose words do not fit equal segments at 320 px ("Forskning", "Valmentaja", "Per kroppsvikt") are 44px pills that wrap — `min-h-[44px] rounded-full px-4 text-[0.95rem] font-medium`, chosen `bg-ink text-paper`, others `bg-paper-2 text-ink`, `aria-pressed`, in `flex flex-wrap gap-2` — never a `Segmented` that breaks a word in two. Short options (1–5, Utkast / Godkänd) stay `Segmented size="lg"`. | `features/train/profiles/ProfileEditorPage.tsx` `Pills` |
| Requirement profile (2026-12-17) | The levels are `Segmented size="lg" tone="soft"` — a white pill track with the card's shadow and round ink segments, so the picker matches the cards under it; segments never break a word (`whitespace-nowrap`, `px-1`), checked at 320 px. ONE card holds the tested items, filtered by `Pills` (`components/ui/Pills.tsx`): **Alla · Svagheter · Styrkor · Ger mest nu** — the heading follows the choice (Alla krav · Dina svagheter · Dina styrkor · Det här ger mest just nu); "Ger mest nu" is the server's `focus`, numbered. Never a second card that repeats the list. "Inte testat" shows only under Alla. An item's head wraps (name `min-w-[7.5rem] flex-1`, value + (i) together on the right) instead of breaking a word. | `features/train/profiles/ProfileGapPage.tsx` |
| Secondary actions | Never a bare text link under a primary button. Use the outlined 48px target: `flex min-h-[48px] items-center justify-center rounded border border-line px-3 text-[0.95rem] font-medium text-ink active:bg-paper-2`. | `features/train/today/TrainHomePage.tsx` `QUIET_ACTION` |
| A page with one secret (2026-12-16) | "Koppla din AI": the heading, the secret hidden as `••••••••••••` in a hairline box (`min-h-[56px] rounded border border-line font-mono`; shown in full, `break-all text-[0.8rem]`, only for a few seconds after it is made), ONE `PRIMARY` (Kopiera länk → "Kopierad" for 2 s), the two rare choices as underlined words with a 44px target and a middle dot between (`Skapa ny · Radera`), each opening an inline confirm box (the question, `QUIET_SMALL` Avbryt + the yes — `DANGER_SMALL` when it throws something away), then one muted warning line. Fits 320 × 568 without scrolling. | `features/train/connect/ConnectAiPage.tsx` |
| Tap targets | 48px minimum for anything tappable on the phone; 64px for list rows that open something; `[touch-action:manipulation]`; press feedback by scale or `active:bg-paper-2`, never by colour alone. | — |
| Favourite | A star, 28px in a 48px target, outline = off, solid = on — the same star as the Favoriter tab. | `features/train/favorites/FavoriteStar.tsx` |
| Round shapes | Circles are for people (avatars). Everything else keeps the 3px radius; feed images are edge to edge and have none. | — |
| A person (2026-11-26) | `components/social/Avatar.tsx`: the photo over the initial (Bricolage on `bg-accent`, so a loading photo is never an empty hole); 40–48px in rows, 76px on Kontoinställningar, 96px on a profile. A person row is 64px: avatar 44 · name `font-semibold` + bio `text-muted` truncated (`min-w-0 flex-1`) · state word · chevron. A profile: avatar, name, bio centred; ONE follow button (`PRIMARY` Följ; `QUIET` Förfrågan skickad / Följer with a chevron that opens a `Sheet` holding the one way back); not accepted yet = one calm locked line, never a teaser of the training. | `features/train/people/PersonPage.tsx`, `features/train/feed/FeedPage.tsx` |
| Social post (2026-11-26) | A post in Flöde, on a profile and on its own page (`components/social/PostCard.tsx`) fills the phone screen **edge to edge**, as Instagram's do (Erik 2026-11-26): below 560 px it leaves the column's 20 px gutter (`max-[559px]:-mx-5`) with no rounded corners and no shadow, and posts sit 8 px apart (`space-y-2`) so the paper between them is the divider. The media frame takes the first item's shape, from 4:5 (a portrait photo: 375 × 469 at 375 px) to 1.91:1. From 560 px, where the 520 px column stops filling the screen, it is the rounded card again, 20 px apart. **A double tap on the content likes the post**, as on Instagram: on the media (the gallery's `onDoubleTap` — a single tap then waits 280 ms, `DOUBLE_TAP_MS`, before it opens the viewer, so the two never both happen) and, on a post without media, on its text (a tap on "Visa mer" never counts; a double click selects no word). It only ever likes, never takes a like back, and every double tap pops a flame over what was tapped (`like-burst` in `globals.css`, 900 ms: paper with a soft shadow over a photo, green over text; still and shorter under reduced motion). | `components/social/PostCard.tsx`, `components/social/PostList.tsx` |
| Post without a session (2026-11-26) | Spec social §8.3. The Flöde header is title · **Nytt inlägg** · your avatar: the button is a `START_SMALL` green-tint pill with a plus and the words, icon-only (44 px round, the words kept for the screen reader) below 360 px so the row never wraps at 320. It opens the composer — a `Sheet` named "Nytt inlägg": the text field ("Vad vill du berätta?", ≤ 2000, a hint that it is not a session), THE media picker (`MediaPicker` — the finish sheet's three soft pills, its strip and progress; the heading is "Bilder och filmer" in both places; a tile on its way says its step on one line and the percent on its own line under it — "Laddar upp" / "12 %" — so nothing wraps mid-phrase in the 84 px tile; with a mouse (hover + fine pointer) "Ta bild" and "Filma" are hidden — a computer ignores `capture` — and "Lägg till" is a pill of its own width), then the one green **Dela** (disabled until there is text or an item, and while a file is on its way). Closing with something in it never throws it away silently: an inline hairline box asks "Släng inlägget?" with **Släng** (`DANGER_SMALL`) / **Fortsätt skriva** (`QUIET_SMALL`, which takes the focus); the box is scrolled into view when it appears (the sheet can be taller than the screen), and while it is up another close attempt (×, scrim, Escape, the drag — which snaps back) only brings it back into view — only Släng throws the post away. Leaving the page itself (a reload, closing the tab) with something in it gets the browser's own "leave the page?" question (`beforeunload` — a page cannot word it), and if the page does go, the draft is deleted with a `keepalive` request. The card of a free post is the session card without the workout name and without chips: avatar · name · time ago, the media, the text, the flame and the comments (its heading is screen-reader only, "Inlägg av …"). Its ⋯ opens "Ditt inlägg": the text, the picker and — every change, text and media alike, waits for **Spara**: × takes an item off the list at once with no "Ångra" (`MediaPicker undo={false}`), closing without Spara brings it back, and a file added there waits on a never-shared draft of the sheet's own (nobody sees it before Spara; the draft goes when the sheet closes); Spara is one call that lands whole or not at all, so after an error it is simply pressed again; Spara with no text and no item says so and sends nothing — a quiet underlined "Ta bort inlägget" that asks once more ("… försvinner för gott", **Ja, ta bort** (`DANGER_SMALL`) / Avbryt); its text field has the composer's placeholder. | `components/social/PostComposer.tsx`, `components/social/PostCard.tsx`, `features/train/feed/FeedPage.tsx` |
| Full-screen viewer (2026-11-26) | A post's images and videos, each whole on black (`object-contain`), z 100 over everything, portalled to `<body>`. Swipe sideways between items (`snap-x`); **drag an item down or up to close** (spec social §8.1): it follows the finger freely (both ways, like iOS Photos — only the vertical distance decides the close), the black fades to 20 % over 320 px and the counter + X are gone within the first 60 px (so their white text never lies over the page showing through); let go past 100 px or with a flick (≥ 0.5 px/ms, ≥ 24 px) and it slides off the screen (200 ms) and closes, otherwise it springs back (280 ms, slight overshoot). The first 10 px decide the gesture — sideways = the swipe, vertical = the close drag, never both (the row is `touch-action: pan-x pinch-zoom`). Touch only (a mouse has Esc, ← →, the X). A drag that starts on a video's controls band belongs to the controls: the bottom 88 px of the element (where Chrome draws them) everywhere, plus the bottom 56 px of the picture on iOS only (in case Safari draws its inline controls there — not yet confirmed on a device); elsewhere the whole picture of a wide film is drag surface. Not yet tried on a real phone (synthetic touches cannot drive the browser's own scroll): that the sideways swipe still pages under `pan-x pinch-zoom`, and that Chrome's touch slop never starts a sideways pan before the 10 px lock picks vertical — check once on iOS Safari and Chrome/Android. `prefers-reduced-motion`: closes at once / is back in place at once. | `features/train/session/media/MediaViewer.tsx` |

## Soft cards, 2026-11-23 — the training pages on the phone (Idag, the session)

Erik, 2026-11-23: "the Idag page and the page where you train are extremely bad UX … there is no
page where you easily change reps, sets, weights, and the page ends up outside the screen. Just
because we made a design does not mean we keep it. Make it feel modern, a bit more Airbnb — nice,
simple and clear." These rules replace every older rule in this file and in `../DESIGN.md` for
**`/train` (Idag) and `/train/session/:id`** — hairlines instead of boxes, no shadows, 3px radius,
mono uppercase eyebrows, the `SessionRow` accordion and `AdjustForm`. The palette, the two
typefaces and the paper ground stay; what changes is the shape. The other phone pages (Program,
Favoriter, Flöde, Historik, Förmåga, Kontoinställningar) still follow "The phone, 2026-11-22" until they are moved over.

| Pattern | Rule (copy-paste) | Reference |
|---|---|---|
| Recipes | Import the class recipes — never retype them, never append a class that fights one (Tailwind decides by stylesheet order, not by the order in `className`; add a recipe instead). `CARD`, `PRIMARY`, `PRIMARY_ON_GREEN`, `QUIET`, `QUIET_TIGHT`, `QUIET_SMALL`, `QUIET_ICON`, `START_SMALL`, `ACCEPT_SMALL`, `DANGER_SMALL` (the small pill that throws something away — Släng, Ja, ta bort: solid in the error colour, never `QUIET_SMALL` + `text-danger`, which renders ink), `FACT`. | `components/soft/soft.ts` |
| Card | `rounded-card bg-surface shadow-card` — white on the paper, 24px corners, ONE low ink-tinted shadow. Inside a card: an inset is `rounded-control bg-paper` (16px), a chip `rounded-chip` (10px). Never a border and a shadow on the same thing. | `soft.ts` `CARD` |
| Lists and blocks on the phone (2026-12-17) | Erik: "tråkigt och grått" — nothing on the phone is a hairline list straight on the paper any more. A list is ONE white card, `LIST_CARD` (`divide-y divide-line-soft`), each row padding itself with `LIST_ROW_PAD` (`px-5`) and pressing to `active:bg-paper-2`; a section heading stays above the card on the paper. A form or a block of settings is a `SoftCard` (`components/soft/SoftCard.tsx`, `CARD p-5`), its buttons `SoftButton` (48px pills: `accept` green, otherwise quiet) — never the hairline `Card` / ghost `Button` on the phone. A choice of ≤4 short options on the paper is `Segmented tone="soft"` (white pill track with the card's shadow, round ink segments), inside a white card `tone="inset"` (paper-2 track). A filter of a list is `Pills`. A search is a white round field above the list. Applied to: Förmåga (+ the profile's Kondition och kropp / Styrka), Dina zoner, Tester, Favoritpass (search · Favoriter / Alla pass · workouts as cards with a green-tint Starta), Kravprofiler, Historik, Kontoinställningar, the language picker. | `soft.ts` `LIST_CARD`, `SoftCard.tsx`, `Segmented.tsx`, `Pills.tsx` |
| A sheet opened from inside an animated block (2026-12-17) | `animate-fade-up` leaves a `transform` on its block, and a transformed ancestor pins a `position: fixed` sheet to the block instead of the screen — the own-zones sheet opened 3000 px down the page. A sheet rendered inside such a block goes to `<body>` with `createPortal` (`EditableZones`), or its state lives in the page outside the block (the metric sheets). A range like `133–152` is one `whitespace-nowrap` unit so it never breaks at the dash at 320 px. | `features/train/abilities/ZoneSheet.tsx`, `coach/abilities/ZoneTable.tsx` |
| The green action | ONE per screen: a full pill, 56px, `bg-accent text-paper font-semibold`, `active:scale-[0.98]`. On a green card it is paper with green text. | `PRIMARY`, `PRIMARY_ON_GREEN` |
| Quiet actions | Soft pills `bg-paper-2` (48px; 44px for a card's tools; a 48px circle for one icon). Words under a big button are underlined text links with a 44px target. Never a hairline box. | `QUIET*`, `ExerciseCard.tsx` `LINK` |
| Facts | What a thing holds ("ca 45 min", "4 övningar", "13 set") = small green-tinted chips, sentence case, never tappable. | `FACT` |
| Labels | Sentence case in the body face (`text-[0.9rem] font-semibold text-accent` or `text-muted`). No mono, no uppercase, no letter-spacing on these pages. | `TrainHomePage.tsx` |
| Numbers | Bricolage, `tabular-nums`, big: 2.1rem on a stepper, 5rem on the clock. | `Stepper.tsx`, `CoachClockView.tsx` |
| Stepper | One value of a set: `−` on the left edge, `+` on the right (52px circles), between them the number as a text field (`inputMode` `decimal` for kilos, else `numeric`) with its name under it. Holds at 320px — never put the label beside the buttons. `+` / `−` land on the step grid (kg 2,5 · reps 1 · seconds 5 · metres 50). | `features/train/session/Stepper.tsx` |
| Exercise card | Closed: a 44px circle (number, superset letter, or a green check when every set is ticked) · name in `font-display` 1.2rem · one muted line of what it asks · a dot per set. Open (the one holding the set in hand): the cue in an inset, then the sets — ticked (green check + what was done), in hand (the editor), to come (number + target, muted). | `ExerciseCard.tsx` |
| The clock | Two phases, two grounds: **work = `bg-accent text-paper`**, **rest = `bg-rest text-rest-ink`** (warm sand). Small: `CoachDock`, an ink pill floating over the bottom (`shadow-dock`) — ring, time, what comes next (two lines before anything is cut — "5 × 80 …" for "5 × 80 % av 1RM" reads as kilos), +15 s (from 360px; below that it is on the full clock), skip. Full screen: `CoachScreen` — the phase word, a 264px `Ring` with the time, the exercise + the bout, a segment per bout, "Sedan", the controls. The last three seconds beat (`animate-beat`, `motion-safe`). Sand also marks a rest day on Idag. | `CoachClockView.tsx`, `Ring.tsx` |
| The person's own numbers (2026-11-23) | The player **shows, never asks**. A relative ask (a zone, a share of a max, % of FTP / max heart rate) comes with the step's `guide` from the server; `lib/coach.ts` words it (`levelWord`, `guideChips`, `kgBasis`) — never compute a number in the page. In the set in hand it is ONE row between the header and the steppers: `mb-4 flex flex-wrap items-center gap-x-2 gap-y-1.5 tabular-nums` holding, in this order, the level word (zone only), the targets as `FACT` chips, and the basis as `text-[0.85rem] text-muted`. The header's right side keeps the relative ask (`5 × 80 % av 1RM`); for a zone it is the target alone (`5 min`), because the level word is the row below. The header is `flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1`: the label never breaks (`whitespace-nowrap`) and a long ask goes under it at 320px instead of being cut (`20 min · 87,5 % av FTP`). Numbers in an ask follow the language (`82,5 %`, `62,5 kg`) — `fmtLoad` formats them, never interpolate a raw number. Without a guide the row is not rendered — nothing is left empty. | `ExerciseCard.tsx` `SetEditor` (`data-testid="set-guide"`) |
| Kilos from a share | A chip `95 kg` — exact, never "≈": the plate-rounded weight to load (2026-11-26) — + what it is a share of (`Ditt max 120 kg` · `Beräknat max 116,5 kg` · `Toppset 90 kg`); the kilo `Stepper` starts on that number, so "Klar" logs it untouched. A set to come carries it after its ask in `text-faint whitespace-nowrap` (` · ≈ 95 kg`). | `ExerciseCard.tsx`, `lib/coach.ts` `startingValues` |
| Zone level | The level word (`Mycket lätt` · `Lätt` · `Måttligt` · `Hårt` · `Max`) in `font-display text-[1.5rem] font-semibold leading-none text-ink` with `ZoneBars` (five rising bars filled up to the zone, `size={20} className="text-accent"`) before it; then the person's targets as `FACT` chips — `228–263 W`, `152–171 slag/min`, `4:05–4:23 /km`. A person without those abilities gets ONE chip, the effort the zone stands for (`Ansträngning 7–8 av 10`). Never show a zone as a number alone. | `components/ui/ZoneBars.tsx`, `SetEditor` |
| The clock on a zone | The phase word is the level word instead of "Kör" (`flex items-center justify-center gap-2.5` with `ZoneBars size={22}`), the targets directly under it as chips `rounded-chip px-2.5 py-1.5 text-[0.9rem] font-medium leading-none bg-paper/15` (on sand: `bg-rest-ink/10`), `mt-3 flex flex-wrap justify-center gap-1.5`. The bout line leaves the load out (`Set 2 av 12 · 30 s`) — except while paused, when the phase word is "Pausad" and the line carries the level (`Set 2 av 12 · 30 s · Hårt`). During a rest the chips of the set that comes next sit under its line. "Sedan" names the next bout when it is the same exercise, also when it is another row — warm-up → intervals → cool-down of one run (`Sedan: 5 min · Lätt`); another exercise is named (`Sedan: Cykel`). Work stays green for every zone — the word and the bars say how hard. | `CoachClockView.tsx` `CoachScreen` (`clock-phase`, `clock-targets`) |
| A short screen | The full-screen clock gives way before anything leaves the screen: the ring is `fit="min(264px, 32dvh)"`, the time `text-[clamp(3rem,10dvh,5rem)]`, the gaps `mt-[min(1.5rem,2.8dvh)]` (`GAP`), and the segment row is hidden under 600px of height. Checked at 320 × 568. | `CoachClockView.tsx`, `Ring.tsx` |
| Last time | ONE quiet line on the open exercise card, under the cue and above the sets: `mb-2 px-2 text-[0.88rem] leading-[1.4] tabular-nums text-muted` — `Förra gången, 12 nov: 6 × 80 kg · 4 set`. Not a card, not a chip, not tappable; absent when the exercise was never logged. | `ExerciseCard.tsx` (`previous-line`), `lib/coach.ts` `previousText` |
| A value nobody has given | An empty `Stepper` is a faint dash (`placeholder="–"`, `placeholder:text-faint`), never a hole — kilos against `80 % av 1RM` when the max is unknown. | `Stepper.tsx` |
| Sheet | THE overlay, everywhere: 24px top corners, a grab line, the name in `font-display`, a round close button. Focus goes to the close button on open and back to what opened it on close (Escape, scrim, X, a row that navigates). The grab line is real: dragging the top of the sheet down more than 80px closes it. | `components/ui/Sheet.tsx` |
| A sheet inside an animated block (2026-12-16) | `animate-fade-up` (and every `animate-*` that ends on a `transform`) keeps that transform after it ran, and a transformed element is the containing block of a `fixed` child — a `Sheet` rendered inside it is pinned to that block (inset by the page gutter, under the bottom bar) instead of the screen. Render the sheet outside the animated block, or portal it: `createPortal(<Sheet …/>, document.body)`. | `features/train/abilities/TestsSection.tsx` |
| Sideways row | Small cards you swipe (`w-[168px]`, `snap-x`, `scroll-px-5`, the row bleeds to the screen edge with `-mx-5 px-5`). The page itself never scrolls sideways. | `TrainHomePage.tsx` KOMMANDE |
| Motion | What answers a tap: `animate-rise` (a panel opens), `animate-pop` (a check lands), `active:scale-*`. No entrance animation on load. | `tailwind.config.ts` |
| Immersive | The session covers the app chrome (`fixed inset-0 z-[45] overflow-y-auto overflow-x-hidden overscroll-contain` — see "The phone frame"); its own sticky header has close, the name, time + sets, a menu, and a progress bar. Layers: dock 50, full-screen clock 60, sheet 70/80. | `SessionPage.tsx` |
| Never stuck (2026-12-17) | "Nästa övning" (on the last exercise "Till avslutet") is on screen in every state, one tap: while no clock runs on the **player bar** — an ink pill floating over the bottom like the dock (`shadow-dock`): a 48px back circle, the paper pill with the word, a 48px menu circle; on the dock as a quiet circle beside pause; on the full clock as an underlined line under the buttons, with a menu circle in its top row. Every other way out lives in ONE menu (the session menu sheet). No confirm dialogs on the way: an action that changes the session shows a **toast** with "Ångra" for `UNDO_MS` (ink pill over the bar, `role="status"`; at the top while the full clock is open). Only throwing the session away asks first (an inline red box, never a second sheet). Every action that moves the session on goes through `createTapGuard()` so a double tap moves one step. The states and their ways out: `docs/SESSION-PLAYER-STATES.md`. | `SessionPage.tsx` (`player-bar`, `player-toast`), `CoachClockView.tsx`, `coach/tapGuard.ts` |

Tokens added in `tailwind.config.ts`: `surface` #ffffff · `accent-tint` #e4ece5 · `rest` #f4e6c8 ·
`rest-ink` #5b4310 · radius `card` 24 / `control` 16 / `chip` 10 · shadow `card` / `dock`.

## The builders on the phone, 2026-12-17 — `/o/:orgId/train/build/*`

Erik, 2026-12-17: exercises, workouts and programs are built on the phone too, "with an iPhone
vibe", the same way as the other phone pages. The builders are therefore soft-card pages (the
recipes of "Soft cards" and "The phone" above) — the same pages below `lg`; at `lg` the editors
open as the studio below (lists and the hub stay one page, `PageColumn column="build"`: 520px,
960px at `lg`). Reached from the Konto
sheet's first row **Skapa** and from the sidebar's Bygg group.

| Pattern | Rule | Reference |
|---|---|---|
| Fields | `BuildLayout` sets `FieldTone` to `soft`: a `Field` / `MediaSlot` label is sentence-case `text-[0.95rem] font-medium`, not an eyebrow. Choices are `Pills` (one) / `MultiPills` (many), never `ChipGroup`; two-way switches are `Segmented tone="inset"` | `components/ui/Field.tsx`, `features/build/ui.tsx` |
| Page top | `BuildTop`: BackLink, an `H1`, the `SaveStatusChip` under it, one action on the right (`START_SMALL` "+ Ny" on a list, ⋯ `QUIET_ICON` opening a menu sheet on an editor) | `features/build/ui.tsx` |
| Lists | ONE white `LIST_CARD`, 72px rows: a thumb (`Thumb`, 56px square for exercises, 72×54 for covers, letter fallback), name, one meta line, chevron | `programs/ProgramsPage.tsx` |
| Ordered rows | `SortableRows tone="soft"`: a list card, the drag handle on the left, NO ↑/↓ in the row — the row is a button that opens a sheet where moving, editing and removing live | `workouts/WorkoutRowsBuilder.tsx` |
| Duplicate | **Duplicera dagen** in a day's sheet (a `QUIET_SMALL` full-width pill between the move buttons and Klar; the copy opens next); **Duplicera veckan** on a week (a quiet 44px pill in the week card's header on the phone, icon-only with an `aria-label` in the 88px week cell at `md`+, disabled for an empty week) opens THE `Sheet`: target week `Pills` (+ Ny vecka), `Segmented tone="inset"` Ersätt/Lägg till when the target has days, the checkbox **Med egna kopior av passen** (copies made one by one; a failure changes no day). The copy is one structural days save | `programs/DuplicateWeekSheet.tsx` |
| Exercise gallery | 2 / 3 / 4 columns of 4:5 tiles (`rounded-card`, picture or a big letter on `paper-2`, ▶ badge for video), the name + movement · equipment under it. Pick mode: tap = choose (green ring + a numbered badge), ▶ = preview sheet, the sticky `PRIMARY` adds them all. The last tile is the dashed **Skapa "…"** tile. The filtering runs in the browser over the one fetched list — never a request per filter | `exercises/ExerciseGallery.tsx` |
| Weekly program | a white card per week on the phone (a row per weekday with day chips + a dashed round +), one grid card at `md`+; a chip opens the day sheet | `programs/WeeklyGridEditor.tsx` |

## The desktop studio, 2026-12-18 — the builders at `lg` and up

Spec `docs/superpowers/specs/2026-12-18-desktop-builder-studio-design.md`. From `lg` (1024px) an
editor is a three-pane workspace — Lenus' structure, our look (paper, ink, one green, hairlines,
3px radius). Below `lg` nothing changes: the phone pages above are the contract, and absent
`matchMedia` means phone. The workout editor is the first studio (`studio/WorkoutStudio.tsx`,
switched in `WorkoutEditorPage` with `useIsDesktop()`); it shares ONE `useWorkoutEditor` with the
phone page, so there is one write path. The program editor is the second (`studio/ProgramStudio.tsx`,
ONE `useProgramEditor`).

| Pattern | Rule | Reference |
|---|---|---|
| Studio frame | Only ≥ `lg`. `flex h-[100dvh] flex-col`: top bar `h-14 border-b border-line-soft` (BackLink · the inline name · `SaveStatusChip` · ⋯ opening THE `Sheet` shared with the phone), then three flex panes; the AppShell sidebar folds away (`useStudioChrome`, `PageColumn column="studio"`); the document never scrolls | `studio/StudioFrame.tsx`, `components/shell/chrome.tsx` |
| Pane widths | outline 240/256/280, library 340/360/400 at lg/xl/1440; middle `min-w-0 flex-1`, content `max-w-[860px] px-6`; below 1280 one side pane at a time (the choice in `localStorage['studio.panes']`; an empty workout opens the library); folded panes are 52px rails with 44px icon buttons | `StudioFrame.tsx`, `StudioContext.tsx` |
| Pane scrollers | `min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain` (`PANE_SCROLL`); headers outside the scroller; every pane measures `scrollWidth === clientWidth` | `StudioFrame.tsx` |
| Compact row | the row is the exercise (40×50 thumb, `font-display` name) and ONE wrapping line of `!h-10` `NumberInput`s and unit words — `[4] set × [6] reps @ [80] % av [1] RM · vila [180] s`; each number stays with its words (`whitespace-nowrap` groups), so a narrow pane breaks between groups only. Kinds change only in **Mer** (the inline `PrescriptionEditor`, never a dialog); a unit word opens Mer on its pills. Varied / API-written rows show their summary + a `FACT`. Mer sits at the right of the name line; ⇄ ≈ ⋯ ✕ appear on hover, selection and focus-within. Tab order: name → the numbers → actions | `studio/StudioRow.tsx` |
| Selection | click / Shift / ⌘ on the name; ↑/↓ (Shift extends), Alt+↑/↓ moves, Enter opens Mer, Delete removes, Esc steps back. A sticky toolbar with no layout shift: the heading, or "N markerade · Gruppera som superset · Dela upp · Ta bort · Avmarkera", or "Borttagen · Ångra" for 6 s | `studio/RowsPane.tsx` |
| Library list | search (`/` focuses it; Enter adds the first hit), movement pills as ONE sideways strip (`overflow-x-auto`, the wheel scrolls it), an inline Filter block; 72px rows in a `LIST_CARD`: 48×60 thumb, name, meta, "I passet", ▶ inline preview (`DemoVideo max-w-[220px]`), + (36px accent-tint) or **Byt** in swap mode; "Läggs in efter …" always visible; create inline (`QuickCreate compact`), never a sheet | `studio/LibraryPane.tsx` |
| Coach facts | the outline shows the server's coach script of the last SAVED version: totals as `FACT` chips, the equipment, the warnings as plain Swedish lines that open their row on the field they are about; dimmed with "Uppdateras när passet sparats" while saving | `studio/WorkoutOutline.tsx`, `studio/coach-view.ts` |
| Desktop sizes | pointer-first: 40px controls and 36px icon buttons are allowed inside the studio only; inputs keep 16px text | — |
| Program studio | the second studio (`studio/ProgramStudio.tsx`, switched in `ProgramEditorPage`): outline = the program (facts · Dagar / Detaljer / Dela tabs · the days) · middle = the selected day and its workout's rows (the same `RowsPane`) · right = two tabs on an inset track, **Övningar** (THE library, adds into the selected day's workout; disabled with the reason on a rest day) and **Pass** (your workouts, adds days). Both layouts share ONE `useProgramEditor`; the selected day is `?day=<id>` | `studio/ProgramStudio.tsx`, `programs/useProgramEditor.ts` |
| Program outline | sequence: soft `SortableRows` (Dag N eyebrow, title, meta; copy + ⋯ on hover/selection/focus; a 2px ink insertion line under the day a new day goes after; footer **+ Dag · + Vilodag**). weekly: an accordion card per week (N pass, copy = Duplicera veckan) with seven 40px weekday rows of chips — the selected chip `bg-ink` — and a dashed 32px + per weekday that targets that cell; footer = the week stepper. Tabs stay one line at 240px (`truncate`, short labels) | `studio/ProgramOutline.tsx`, `studio/program-target.ts` |
| Day panel | a soft card: eyebrow = the day's place ("Vecka 1, Måndag" / "Dag 3"), the title, **Öppna passet · Byt pass**, Duplicera dagen · Ta bort dagen; "Passet används på N dagar" + **Gör en egen kopia** when the workout is shared; the day's own fields behind ONE disclosure ("Rubrik, anteckning, flytta"; open for a rest day). Below it the workout's rows and its coach facts; switching days flushes the workout's autosave first, and a workout still saving shows "Sparar …" until the save lands | `studio/DayPanel.tsx` |
| Pass tab | search (Enter adds the first hit or creates), the target hint ("Läggs in efter Dag 2" / "Läggs in i vecka 1, Onsdag" / "Byter passet för …", ✕ when chosen by hand), a Vilodag row, 64px workout rows with +, and a dashed **Nytt pass "…"** that creates an empty workout (named after the search or the place) and adds it; adding selects the new day and turns to Övningar | `studio/WorkoutsPane.tsx`, `studio/RightTabs.tsx` |

## Core identity

- **One world, no floor change.** A visitor on `/` and a coach in the dashboard see the same
  paper, the same faces, the same green. `bg-paper` is the ground; never white as a full surface,
  never a full-bleed colour.
- **Typographic hierarchy.** Bricolage Grotesque (`font-display`, 600) for headings and big
  numbers, Inter (`font-body`) for everything else, system mono (`font-mono`) for eyebrows and
  meta. Never one where the other belongs.
- **Hairlines, not boxes.** Lists are rows on 1px `line` rules; forms sit in a hairline-framed
  panel on the paper; nothing has a fill *and* a border *and* a shadow. Nothing casts a shadow.
  No dark chrome: signed-in pages share `AppShell` — a *paper* sidebar on a hairline (desktop)
  and a paper bottom bar + Meny sheet (mobile). Never a dark sidebar.
- **Calm and legible over decorative.** Training happens in gyms, on phones, in sweat and bad
  light — contrast and size beat cleverness. High-contrast text, generous targets.
- **Numbers are the content.** Sets, reps, kilos, seconds: `tabular-nums`, large, aligned. The
  interface gets out of the way of the number.
- **Almost no explanatory text.** Pages show data and actions; they do not explain themselves.
  Helper prose lives behind an ⓘ `InfoDot` popover, never as an always-visible paragraph.
  (Empty states are the exception: one calm sentence + one action.)

## Tokens (`tailwind.config.ts` — full table and config in `../DESIGN.md`)

| Token | Value | Use |
|---|---|---|
| `paper` | `#f6f5f1` | the ground; inputs; text on green/dark |
| `paper-2` / `paper-3` | `#efede6` / `#e7e4db` | alt sections, disabled input ground / deeper inset, media placeholder |
| `ink` | `#1b1a16` | headings, body, primary hover, active segment |
| `muted` / `faint` | `#5f5b53` / `#98948c` | secondary prose / mono meta, inactive, placeholders |
| `dark` | `#21231d` | the start page footer only — never app chrome |
| `accent` | `#2f4739` | THE green — one primary action per screen, eyebrows, emphasis, success, focus outline |
| `line` / `line-soft` / `line-on-dark` | 12 % ink / 7 % ink / 16 % paper | every hairline |
| `danger` | `#a4402f` | error text + invalid input border only — never a button fill. Never on a requirement bar (Erik 2026-12-16: red is too negative) — under is ink, over is green. |

Typography: **Bricolage Grotesque** (`font-display`, 600 for headings, 700 wordmark, 500 numbers);
**Inter** (`font-body`, 400–600); **system mono** (`font-mono`) for eyebrows/meta. Exact recipes in
`../DESIGN.md` §Type — page heading `text-[clamp(2rem,1.3rem+2.4vw,3.2rem)]` (base `h1` styles do
the rest), panel heading `text-[clamp(1.35rem,1.15rem+0.8vw,1.75rem)] leading-[1.1]`, body
`text-[0.95rem] text-muted leading-[1.65]`, meta `font-mono text-[0.85rem] tracking-[0.04em]
text-faint`, eyebrow `.eyebrow` / `.eyebrow--faint`. Numbers always `tabular-nums lining-nums`.

## Component patterns (copy exactly — they exist in `src/components/ui/`)

| Component | Classes / rule |
|---|---|
| App shell (`components/shell/AppShell`) | THE signed-in chrome (`/`, `/konto`, `/o/:orgId/*` — outside an org URL it shows the last visited org's menu, `lib/nav-org.ts`). ≥ `lg`: paper sidebar `w-[248px] sticky top-0 h-[100dvh] border-r border-line-soft` — wordmark, `OrgSwitcher`, nav groups from `nav-tree.ts` (role-filtered), account footer. < `lg`: quiet top row + bottom bar (4 surface tabs + Meny → sheet with everything). Column `wide` (1180) or `narrow` (520). Full spec in `DESIGN.md` |
| Panel (`Card`) | `bg-paper border border-line rounded p-6 md:p-8` — forms and decisions, never data lists |
| Rows (`Rows` / `Row`) | list `border-t border-line`; row `border-b border-line py-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between md:gap-8` — every data list |
| Button (`Button`, `buttonClass()`) | start.css `.btn`: `text-[0.9rem] font-medium px-[1.5em] py-[0.85em] rounded border` · `primary` = `bg-accent text-paper hover:bg-ink` · `ghost` = `border-line text-ink hover:border-ink` · `light` (on dark) · `danger` = `text-danger border-danger/40` (confirm-remove only) |
| Primary button (athlete) | `size="athlete"`: `min-h-[52px] w-full text-[16px] active:scale-[0.99]` — the ONE green per screen |
| Secondary button (athlete) | `variant="ghost" size="athlete"` (≥52px, hairline) |
| Segmented (`Segmented`) | `inline-flex max-w-full flex-wrap rounded border border-line p-[2px]` (four long options wrap on a narrow screen), active `bg-ink text-paper rounded-sm` — **the replacement for native `<select>` up to 4 options** |
| Chips (`ChipGroup` single / `ChipMultiGroup` multi) | **the replacement for `<select>` / multi-select ABOVE 4 options** (movement pattern, equipment, list filters): `inline-flex rounded border px-[0.85em] py-[0.45em] text-[0.85rem] font-medium min-h-[36px]`, off `text-muted border-line hover:text-ink hover:border-ink`, on `bg-ink text-paper border-ink`, `aria-pressed`, wraps in `flex flex-wrap gap-2` — reference `features/build/exercises/ExercisesPage.tsx` (filters) + `ExerciseForm.tsx` |
| Textarea (`Textarea`) | the `Input` recipe as a textarea: `text-[16px] leading-[1.55]`, `resize-y`, invalid `border-danger` |
| Number input (`NumberInput`) | the `Input` recipe for numbers: `type="text"` + `inputMode="numeric"\|"decimal"` (right keypad, no spinner, comma accepted, never zooms), `tabular-nums text-right`; `widthClass="w-[88px]"` boxes short numbers — reference `features/build/workouts/PrescriptionEditor.tsx` |
| Builder row (`features/build/workouts/WorkoutRowsBuilder.tsx`; ≥ `lg`: `features/build/studio/StudioRow.tsx`) | an `<ol>` of hairline rows: `⋮⋮` drag handle (`SortableRows` / dnd-kit) + mono index left, name (`font-display text-[1.15rem]`) + superset `Badge` ("A1") + one-line mono summary, right: ghost "Redigera/Klar" + `min-h-[36px] min-w-[36px]` hairline ↑ ↓ × buttons; expanded = the inline `PrescriptionEditor` (`Segmented` target kind, `ChipGroup` load kind, `Segmented` "Samma alla set / Variera per set", `NumberInput`s; a `zone` load is not typed — each set line gets a second `ChipGroup` with the five level names under the eyebrow "Nivå" (`allowEmpty={false}`, starts on Lätt), and shows no RPE / RIR boxes unless a set carries one; a row whose sets do not share one target kind and one load kind (`RowDraft.raw`, typically written through the API) has NO editor — the muted note `rows.mixedNote`, its stored sets as a mono `<ol>` (`Set 1  20 min @ 75 % av maxpuls`) and one ghost button "Gör om raden från första setet"; it is saved untouched until that button is pressed) — no modal, ONE primary "Spara" for the whole page |
| Weekly grid (`features/build/programs/WeeklyGridEditor.tsx`) | `grid md:grid-cols-[88px_repeat(7,minmax(0,1fr))]` hairline cells (`md:border-l border-line`, `md:min-h-[96px]`), mono weekday header from `md`, each week stacks as weekday rows below `md` (never a horizontal page scroll); day chips are hairline buttons (`aria-pressed`, selected = `bg-ink text-paper`, rest = `border-line-soft text-muted`), a dashed `+` (32px) per cell opens the inline `WorkoutPicker` under that week; the selected day's editor (`DayFields` + week `NumberInput` + weekday `ChipGroup` + ↑ ↓ ×) renders under its week — no modal, ONE primary "Spara" |
| Sequence builder (`features/build/programs/SequenceDaysBuilder.tsx`) | the workout builder-row recipe with a mono "DAG N" index, `Badge`s for Vila / Valfritt, inline `DayFields` — the reference for any other ordered-days list |
| Media slot (`components/media/MediaSlot.tsx`) | `aspect-[4/3]` preview framed `rounded border border-line bg-paper-3` (`object-cover` image / `object-contain` video on `bg-ink`) + mono meta (`mime · size`) + ghost "Välj fil / Byt" + ghost "Ta bort" + one hint/error line; the `<input type=file>` is `sr-only`, triggered by the button |
| Demo video (`components/media/DemoVideo.tsx`) | An exercise's clip plays like a clip in the feed: `block w-full rounded bg-ink` in its own shape (Sara's clips are 4:5), `autoPlay muted loop playsInline`, **no control strip and never a black bar at the sides** — a tap pauses or plays it; the exercise image is its `poster`, and the image is shown on its own only when there is no video. Width comes from the box it sits in (`max-w-[420px]` on the exercise page, `max-w-[220px]` in the picker, the sheet width in Teknik). Where many clips sit on one page (a public program) the clip waits for a tap instead (`controls preload="none"`). Erik, 2026-11-27: "som det är i feedet så det räcker hela". Reference: `features/train/session/ExerciseDetail.tsx`. |
| Exercise picker row (`features/build/workouts/ExercisePicker.tsx`) | Picture first, on a hairline row `flex items-center gap-3 py-2.5 sm:gap-4`: the image `h-[60px] w-[48px] sm:h-[70px] sm:w-[56px] rounded overflow-hidden` (`object-cover`, no border; a clip shows a centred ink/55 play disc that darkens on hover; an exercise without media keeps the same frame as quiet `bg-paper-2`), then the name in `font-display text-[1.02rem] sm:text-[1.08rem] leading-[1.25]` (accent on hover) with the mono meta under it (`text-[0.72rem] tracking-[0.04em] text-faint`), then a hairline `h-9 w-9` "+" (a visual twin of the name button: `tabIndex={-1} aria-hidden`). A tap on the image opens ONE panel under the row — `rounded bg-paper-2 p-3 sm:p-4`, `sm:grid-cols-[200px_minmax(0,1fr)]`: the `DemoVideo`, the exercise's description and a ghost "Lägg till i passet"; the open image gets an ink outline. Media URLs come per row from `useExerciseMediaUrls` (at most 12 rows). |
| Tag (`Badge`) | `font-mono text-[0.68rem] uppercase tracking-[0.14em] rounded border px-[0.8em] py-[0.45em]`; `accent` / `ink` / `faint` |
| Field (`Field`) | `.eyebrow .eyebrow--faint` label; error `text-[0.85rem] text-danger` with `role="alert"` |
| Input (`Input`) | `text-[16px] bg-paper border border-line rounded px-[14px] py-[11px] focus:border-ink`; invalid `border-danger` |
| PageHeader | eyebrow + `h1` + actions over `border-b border-line pb-6 mb-8` |
| EmptyState | `border-y border-line py-9 text-center` + one sentence (`max-w-[46ch]`) + one action |
| InfoDot (when built) | `w-[26px] h-[26px] rounded-full flex items-center justify-center text-faint hover:text-ink` + Swedish `aria-label`; opens on **tap** |
| Number pad / stepper (athlete) | value `font-display font-medium text-[clamp(2.5rem,2rem+2vw,4rem)] leading-[0.9] tabular-nums text-ink` in a row, ± buttons `min-h-[52px] min-w-[52px] rounded border border-line` |
| Set row (athlete) | one `Row` per set: `min-h-[56px]`, prescribed → editable actual, single tap to mark done (done = `text-accent` mono check) |
| Bottom sheet (`components/ui/Sheet.tsx`) | THE overlay primitive: ink/20 scrim + `fixed inset-x-0 bottom-0 max-h-[85dvh] rounded-t-[3px] border-t border-line bg-paper`, dialog semantics, Escape/scrim close, body-scroll lock, content in `max-w-[560px]`. While the on-screen keyboard is open (iOS Safari and Android Chrome lay it over the page) the sheet is lifted onto the keyboard and capped from `window.visualViewport`, so the bottom of the sheet (the finish sheet's green button) never hides under the keys. AppShell's Meny and the athlete "Gör ett annat ▸" use it. Never a centered modal, never a second overlay implementation. |
| Zone bars (`components/ui/ZoneBars.tsx`) | How hard, at a glance: five rising bars filled up to the zone (`<ZoneBars zone={4} />`, 18px, `currentColor`, decorative). Always beside the level word, never alone. On paper and on white `className="text-accent"`; on the green clock it takes the paper colour by itself. |
| Save-on-leave form (`features/coach/abilities/AbilitiesPage.tsx` `MetricsForm`) | A short settings form with NO save button: fields in `grid gap-x-6 gap-y-6 border-y border-line py-7 sm:grid-cols-2 lg:grid-cols-5`, each a `Field` (unit in the label, one short hint) writing itself on blur / Enter — a number sets, an empty field clears; `SaveStatusChip` right of the section's `h2`. A field nobody is typing in shows the stored value (keep only the edits in state, never a copy of the server's values). An out-of-range number is not sent: the field turns `border-danger` with what it takes. |
| Data table (`AbilitiesPage.tsx` `ZoneTable`) | A real `<table className="w-full table-fixed border-collapse tabular-nums">` on hairlines: `th` cells hold a `<span className="eyebrow eyebrow--faint">` (`.eyebrow` is inline-block — put on the `th` itself it stops being a table cell), rows `border-b border-line`, cells `py-4 pr-4 text-[0.95rem]`, a missing value is a faint `—`. Below `md` the table is `hidden` and the same rows render as a stacked list (name, then a 2-column `dl`). |
| Column rows (`AbilitiesPage.tsx` `Strength`) | Rows that share columns without being a table: ONE grid recipe on the head row and on every row (`md:grid md:grid-cols-[…] md:items-start md:gap-x-6`), mono eyebrow heads above (`hidden` below `md`, where each cell shows its own eyebrow instead), the value that matters in `font-display text-[1.35rem]`, ONE ghost button per row. A row's form opens inline under it in a hairline panel (`rounded border border-line p-5 md:p-6`) — the only primary on the page while it is open. A hint the system gives ("the logs point at 95 kg") is a line with a `border-l-2 border-accent pl-4` rule and a ghost action. |
| Sortable rows (`components/ui/SortableRows.tsx`) | THE drag-to-reorder list: dnd-kit Pointer+Touch+Keyboard sensors, ⋮⋮ handle (`[touch-action:none]`, ≥44px), ↑/↓ hairline buttons as the keyboard/test path, hairline rows. Used by the athlete queue and the coach builders (`WorkoutRowsBuilder`, `SequenceDaysBuilder`) — native HTML5 DnD is forbidden (dead on touch); the studio's library drag shares SortableRows' DndContext (`external` mode: ONE `DndContext` around the three panes in `studio/StudioDnd.tsx`, THE sensors via `useSortableSensors()`) — still dnd-kit, never native DnD. In the studio a library item is dragged by its picture + name (mouse or thumb; + and Enter stay the keyboard path), floats as a paper card with `shadow-dock`, and lands where a 2px `bg-accent` line shows — before a row in its upper half, after it in its lower half, last in the dashed "Släpp här" zone under the list; a drop is one structural change and selects the new row, like +. |

## Rules — both surfaces

- Ground is `paper`; no white surfaces, no shadows, no rounded-18px cards, no dark chrome (the sidebar is paper). Data = rows, forms = hairline panel.
- No native `<select>`; `Segmented` for ≤4 options, `ChipGroup`/`ChipMultiGroup` above that.
- Focus = the global 2px green outline (`:focus-visible` in globals.css); inputs turn their hairline ink. Never a coloured border, never a glow.
- One green per screen (`primary`); never two primary buttons side by side, never green as decoration; errors are `text-danger`, never a red button.
- Headings in Bricolage 600; emphasis inside a heading = `text-accent not-italic`.
- Eyebrows and meta in `font-mono`, small, uppercase + tracked (eyebrows) or `tracking-[0.04em]` (meta).
- Icons 16×16 stroke 1.5, opacity 55–70 % in nav; full opacity only for the primary action.
- Hover/transition: colours 250ms, opacity 200ms, entrance `animate-fade-up` (0.8s, one per page). Easing `cubic-bezier(0.2,0.6,0.2,1)`.
- Swedish text via `t()`; proper å/ä/ö; no hardcoded strings.
- Loading = mono uppercase "Laddar…" (or a skeleton of rows), never a blank; errors = one calm sentence + retry.

## Rules — athlete surface (`/o/:orgId/train/*`) — NON-NEGOTIABLE

Each of these was earned by a real complaint in an earlier product — none is negotiable:

1. **Never navigate an athlete into a coach/desktop page.** Dead ends are bugs.
2. **The browser must never zoom.** Every `input`/`select`/`textarea` is **≥16px**
   (`text-[16px]`+); big value fields use the number recipe. `touch-action: manipulation` on
   tappables. Never "fix" zoom via the viewport meta.
3. **Text minimums:** inputs 16px · body/buttons/list rows 14px · secondary/captions 12px. Never
   shrink text to fit — restructure.
4. **The keyboard must never cover the focused field.** `min-h-[100dvh]` (never `100vh`); sticky
   footers accounted for; test by focusing the last input.
5. **No data tables, no columns, no horizontal page scroll — not by one pixel.** Stacked rows.
   Content column `max-w-[520px] mx-auto px-5`. How it is enforced, and the check to run:
   "The phone frame" above — it holds for full-screen layers and sheets too.
6. **Built for fingers:** tap targets ≥44px (`min-h-[44px]`), immediate `active:` feedback,
   nothing depends on hover, `inputMode="decimal"` for kilos, `"numeric"` for reps.
7. **One primary action per screen** ("Starta passet", "Klar", "Nästa"). The rest clock floats
   over the session (`CoachDock`) — never a page you leave the set for.
8. **Works offline-tolerant:** optimistic set logging with retry; a dropped connection mid-set
   never loses the tap (queue + replay in the hook).
9. **One overlay per surface:** the bottom `Sheet` — everything else is an inline panel (the
   complete-sheet pattern). Drag reorder always via `SortableRows`.

## Rules — coach dashboard (`/o/:orgId/coach/*`)

> 2026-12-17: the builders (exercises, workouts, programs) left this surface — see "The builders on
> the phone". What remains under `/coach` is Förmåga and API.

- Navigation is `AppShell` — the nav tree in `components/shell/nav-tree.ts` is the ONLY place a
  link is declared (sidebar, bottom bar and Meny sheet all render it). Coach group: Hem, Övningar,
  Pass, Program, Atleter, Medlemmar, API, Inställningar (owner/coach); Träna group for everyone;
  Konto · Logga ut in the footer. Org name as `.eyebrow .eyebrow--faint` above the `PageHeader`
  on desktop (it is the mobile top row). No dark surface.
- Builders (workout rows, program days) are drag-to-reorder `Rows` with inline prescription
  editors — no modals-in-modals.
- Weekly programs render as a **week × weekday grid** (hairline cells); sequence programs as
  ordered `Rows`. Never show both editors at once.
- Tables are allowed here (athletes list, exercise library) as hairline rows with columns; they
  collapse to stacked rows below `md`.

## Reference implementations

- **The start page:** `features/start/StartPage.tsx` + `start.css` — header, eyebrows, section
  heads, program-log rows, footer.
- **Coach:** `features/coach/CoachLayout.tsx` (AppShell, wide column) and `components/shell/*` + `features/coach/members/MembersPage.tsx`
  (rows + `Segmented` role control + ghost/danger confirm) + `features/coach/exercises/*` (search +
  chip filters + rows with meta and media marks; the ONE editor form with sections as eyebrows,
  media slots, inline delete confirm in the page header) + `features/coach/workouts/*` (the
  builder: `WorkoutRowsBuilder` drag/↑↓ rows with inline `PrescriptionEditor`, `ExercisePicker`
  inline over the library, meta + rows saved by ONE primary button, Duplicera/Ta bort in the header)
  + `features/coach/programs/*` (the two mode editors: `SequenceDaysBuilder` rows and the
  `WeeklyGridEditor` week × weekday grid — never both at once, mode locked once days exist).
- **Athlete:** `features/train/TrainLayout.tsx` (bottom bar Idag · Program · Favoriter · Flöde · Konto) + `features/train/today/TrainHomePage.tsx`
  (the assignment card: program name + mono position, the `DayCard` — display name, mono meta,
  note — Jimmy's note on a hairline, ONE athlete-size primary "Markera som klar") +
  `features/train/programs/TrainProgramsPage.tsx` (stacked rows, ghost athlete-size "Följ program") +
  `features/train/program/TrainProgramPage.tsx` (the plan: mono "Dag N"/weekday gutter, ✓ Klar in
  accent, "Idag" badge, two ghost athlete-size actions in a 2-col grid, inline confirm on Avsluta).
- **Athlete — the session (2026-11-23):** `features/train/session/SessionPage.tsx` — the player; see
  "Soft cards" above (`ExerciseCard`, `Stepper`, `CoachClockView`, `FinishSheet`). The same files are the
  reference for showing a person's own numbers (the guide row, the zone level, the clock on a zone). `features/sessions/SessionRecord.tsx`
  = the read-only record (hairline rows, sets as a `border-l-2` list, mono set labels — not moved to
  soft cards yet) shared by `/train/history/:id` (+ ghost "Rätta passet") and the coach's `CoachSessionPage`.
- **Athlete (slice 7b):** `features/train/favorites/FavoritesPage.tsx` — "Favoritpass": stacked rows
  (display name · mono meta · `FavoriteStar` · ghost athlete-size "Starta passet"), then the eyebrow
  section "Alla pass" with the same row; no primary on this screen (every action is a ghost like
  "Följ program"); the resume line is a hairline-framed sentence with a `link-arrow`. `FavoriteStar` =
  a 44×44 icon button (inline SVG star, `text-accent` filled when on, `text-faint` outline when off,
  `aria-pressed`), also in the active session header next to the progress label and on the record
  page next to the back link — never inside the shared `SessionRecord`.
- **Coach — a settings page (2026-11-23):** `features/coach/abilities/AbilitiesPage.tsx` ("Förmåga") — the
  reference for a dashboard page that is not a list or a builder: `PageHeader`, one lead sentence, then
  three sections under `h2`s (`font-display text-[1.35rem]`) `space-y-14` apart: a save-on-leave form
  (`MetricsForm`), a data table (`ZoneTable`), column rows with an inline form (`Strength`, `MaxForm`).
  No primary button until a form is open; the empty state carries it otherwise.
- **Coach (slice 6):** `features/coach/athletes/*` — `AthletesPage` rows (name · mono role/program/
  position), `AthletePage` (`AssignmentRow` with status `Badge` + ghost/danger actions and inline
  confirm; the `AssignForm` panel in a hairline frame with the `ProgramPicker` list recipe).
- **Auth / user-scoped:** `features/auth/AuthShell.tsx` (panel on paper) +
  `features/account/AccountPage.tsx` (AppShell with the nav org's menu, stacked panels, activity rows).
- **Org picker:** `features/orgs/OrgPickerPage.tsx` (rows with a `buttonClass()` link).

Rule: `Segmented` instead of a native `<select>` for ≤4 options — reference `MembersPage`'s role
control and `AccountPage`'s language switch.
