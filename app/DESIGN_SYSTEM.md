# Design System — MANDATORY

Two surfaces, one product: the **coach dashboard** (Jimmy builds things — dense, desktop-first,
still usable on a tablet) and the **athlete surface** (an athlete trains — dead simple, mobile-first,
one thing per screen). Both share tokens and components; they differ in density and navigation.

**Visual language is decided** (Erik, 2026-08-17): warm paper-and-ink — beige desk, white
sheets and rounded cards, brown ink, one signal red, Fraunces + DM Sans. The full record
(palette, type, radii, motion, law book, bootstrapping files) lives in
[`../DESIGN.md`](../DESIGN.md) and the visual specimens in
[`../design-library/brandbook.html`](../design-library/brandbook.html). Only the product
name/wordmark is still chosen with Jimmy. This file holds the page-level, copy-paste-executable
rules for the two surfaces.

## This is a living document — the contract

Owned by the designer (Erik until someone else takes it). Its purpose is that **any AI session,
given only this file, produces UI the designer would approve without corrections.**

1. **New pattern → new rule, same PR.** A pattern that lives only in one page's code is an
   accident waiting to be violated.
2. **Repeated correction = broken rule.** Correcting the AI the same way twice means the rule is
   missing or unclear — fix the rule, not just the page.
3. **Rules are copy-paste executable.** Exact Tailwind classes, exact tokens, a named reference
   file — never taste words alone.

When adding a rule include: the rule, exact classes/tokens, one reference implementation, and
delete any rule it replaces.

## Core identity

- **Warm, not cold.** Beige `bg-bg` (#f0e9df) is the desk, never white as a full surface. White
  is for sheets (data, sharp corners) and cards (decisions, `rounded-[18px]`) floating on it.
- **Typographic hierarchy.** Fraunces (`font-display`, WONK 0) for headings and emphasis, DM Sans
  (`font-body`) for everything else. Never one where the other belongs.
- **Calm and legible over decorative.** Training happens in gyms, on phones, in sweat and bad
  light — contrast and size beat cleverness. High-contrast text, generous targets.
- **Numbers are the content.** Sets, reps, kilos, seconds: `tabular-nums`, large, aligned. The
  interface gets out of the way of the number.
- **Almost no explanatory text.** Pages show data and actions; they do not explain themselves.
  Helper prose lives behind an ⓘ `InfoDot` popover, never as an always-visible paragraph.
  (Empty states are the exception: one calm sentence + one action.)
- **Three layers:** beige desk → white sharp-cornered sheets for
  numbers and data → white rounded cards for decisions and panels. **Numbers never sit directly
  on beige.**

## Tokens (`tailwind.config.ts` — full table and config in `../DESIGN.md`)

| Token | Hex | Use |
|---|---|---|
| `bg` | `#f0e9df` | page background (beige desk; never white as a full surface) |
| `bg-alt` | `#e6ddd2` | secondary background, ground-tone hover (`bg-bg-alt/50`) |
| `white` | `#ffffff` | sheets, cards, dropdowns only |
| `brown` | `#1a0f09` | headings, primary text, primary button |
| `brown-mid` | `#362318` | secondary dark text (body default color) |
| `text-body` | `#62493e` | body |
| `text-muted` | `#7a6358` | secondary (use with opacity `/45`, `/55`) |
| `border` | `#d9cec4` | 1.5px subtle borders |
| `table-header` / `table-row-alt` / `table-expanded` | `#f8f4ef` / `#faf8f5` / `#f5f0ea` | sheet header, zebra row, expanded row |
| `accent` | `#f04e3e` | THE red — one primary action per screen, emphasis, warning |
| `accent-dark` / `accent-light` | `#c93526` / `#fce0dd` | red hover + text on light red / badges, icon containers |
| `pass` / `fail` | `#2d7a4f` / `#f04e3e` | completed set / PR · failure (same red, never a second red) |

Typography: **Fraunces** (`font-display`, weights 700/800/900 + italic 800, `"WONK" 0`) for
headings and emphasis; **DM Sans** (`font-body`, 400–700) for everything else; optional
**Azeret Mono** (`font-mono`) for sheet labels. Exact class recipes in `../DESIGN.md` §Type —
page heading `font-display font-black text-[clamp(32px,4vw,54px)] tracking-[-0.04em] text-brown
leading-[1.05]`, card heading `font-display font-extrabold text-[18px] text-brown
tracking-[-0.02em]`, body `text-sm font-medium text-text-body leading-[1.62]`. Numbers always
`tabular-nums lining-nums`.

## Component patterns (copy exactly once they exist in `components/ui/`)

| Component | Classes / rule |
|---|---|
| Card | `bg-white border-[1.5px] border-border rounded-[18px] p-6 md:p-7` |
| Card hover | `transition-all duration-[220ms] ease-[cubic-bezier(0.16,1,0.3,1)] hover:-translate-y-[5px] hover:shadow-card-hover` |
| Sheet (data, coach) | `bg-white` **no radius**, hairline rules `border-[rgba(26,15,9,.13)]`, header `bg-table-header`, zebra `bg-table-row-alt` |
| Button (coach) | `Button.tsx`: base `font-body font-semibold text-sm rounded-pill px-6 py-2`; `primary` = `bg-brown text-white hover:bg-brown/90` · `outline` = `bg-white text-brown border border-brown hover:bg-brown/5` · `accent` = `bg-accent text-white font-bold hover:bg-accent-dark hover:-translate-y-0.5` |
| Primary button (athlete) | `min-h-[52px] rounded-pill bg-accent text-white font-bold text-[16px] px-6 active:bg-accent-dark` — the ONE red per screen |
| Secondary button (athlete) | `min-h-[44px] rounded-pill bg-white text-brown border border-brown text-[16px] active:bg-brown/5` |
| Dropdown | custom panel `bg-white border-[1.5px] border-border rounded-[18px] shadow-card-hover` — **no native `<select>`** |
| Stat box | `bg-white border-[1.5px] border-border rounded-[20px] p-7 text-center` |
| Icon container | `w-[42px] h-[42px] bg-accent-light rounded-[12px] flex items-center justify-center` |
| Badge | `inline-block bg-accent-light text-accent-dark text-[11px] font-bold tracking-[0.08em] uppercase rounded-[6px] px-3 py-[5px]` |
| InfoDot | `w-[26px] h-[26px] rounded-full flex items-center justify-center text-text-muted/55 hover:bg-bg-alt/50` + Swedish `aria-label`; opens on **tap** |
| Number pad / stepper (athlete) | big `font-bold text-[24px] tabular-nums lining-nums text-brown` value on white, ± buttons `min-h-[52px] min-w-[52px]` |
| Set row (athlete) | one row per set: `min-h-[56px]`, prescribed → editable actual, single tap to mark done |

## Rules — both surfaces

- No white full surfaces; white is for sheets and cards. Numbers never directly on beige.
- No native `<select>`; custom dropdowns.
- No colored borders/outlines for focus — subtle shadow, denser line or ground-tone change.
- One red per screen (`accent`); never two accent buttons side by side, never red as decoration.
- Heavy display headings in Fraunces; emphasis inside a heading = `text-accent italic`.
- Icons 16×16 stroke 1.5, opacity 55–65 % in nav; full opacity only for the primary action.
- Hover/transition easing `duration-[220ms] ease-[cubic-bezier(0.16,1,0.3,1)]`.
- Swedish text via `t()`; proper å/ä/ö; no hardcoded strings.
- Loading = skeleton, never a blank; errors = one calm sentence + retry.

## Rules — athlete surface (`/o/:orgId/train/*`) — NON-NEGOTIABLE

Each of these was earned by a real complaint in an earlier product — none is negotiable:

1. **Never navigate an athlete into a coach/desktop page.** Dead ends are bugs.
2. **The browser must never zoom.** Every `input`/`select`/`textarea` is **≥16px**
   (`text-[16px]`+); big value fields `text-[24px]`. `touch-action: manipulation` on tappables.
   Never "fix" zoom via the viewport meta.
3. **Text minimums:** inputs 16px · body/buttons/list rows 14px · secondary/captions 12px. Never
   shrink text to fit — restructure.
4. **The keyboard must never cover the focused field.** `min-h-[100dvh]` (never `100vh`); sticky
   footers accounted for; test by focusing the last input.
5. **No data tables, no columns, no horizontal page scroll — not by one pixel.** Stacked cards /
   list rows. Content column `max-w-[520px] mx-auto px-4`.
6. **Built for fingers:** tap targets ≥44px (`min-h-[44px]`), immediate `active:` feedback,
   nothing depends on hover, `inputMode="decimal"` for kilos, `"numeric"` for reps.
7. **One primary action per screen** ("Starta passet", "Klar", "Nästa"). Rest timer visible
   without leaving the set row.
8. **Works offline-tolerant:** optimistic set logging with retry; a dropped connection mid-set
   never loses the tap (queue + replay in the hook).

## Rules — coach dashboard (`/o/:orgId/coach/*`)

- Sidebar navigation (dark-ink sidebar — a white sidebar reads "cheap"); content on `bg`.
- Builders (workout rows, program days) are drag-to-reorder lists with inline prescription
  editors — no modals-in-modals.
- Weekly programs render as a **week × weekday grid**; sequence programs as an **ordered list**.
  Never show both editors at once.
- Tables are allowed here (athletes list, exercise library) but must collapse to cards below
  `md`.

## Reference implementations

- **Coach:** `features/coach/members/MembersPage.tsx` — sheet-style list + inline role control.
- **Athlete:** `features/train/today/TrainHomePage.tsx`.
- **Auth / user-scoped:** `features/auth/AuthShell.tsx` + `features/account/AccountPage.tsx`.

Rule: segmented pill group instead of a native `<select>` for ≤4 options — reference
`MembersPage`'s role control (`role="group"` of pill buttons, `aria-pressed` on the active role).
