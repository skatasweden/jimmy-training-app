# Design

<!-- The durable visual world of the training app. Self-contained: everything
     needed to build correct UI is in this file and design-library/. The
     page-level, copy-paste rulebook for the two surfaces is
     app/DESIGN_SYSTEM.md; on any conflict, DESIGN_SYSTEM.md wins and this file
     is corrected. Edition 1 recorded 2026-08-17 (paper-and-ink, Fraunces);
     Edition 2 recorded 2026-08-18 (Erik): THE PUBLIC START PAGE IS THE
     REFERENCE DESIGN FOR THE WHOLE PRODUCT — every surface inherits its
     world. -->

## World

**The start page (`/`, `app/src/features/start/`) is the design.** Its palette, faces, radius,
hairlines and motion are the product's; every app surface — auth, org picker, coach dashboard,
athlete surface, account, 404, e-mails — is built from the same material so a visitor who lands on
`/` and then logs in never feels the floor change.

Paper and ink with one green. Paper is the ground (`#f6f5f1`), ink is the text (`#1b1a16`), and
one deep green (`#2f4739`) is spent on the single most important action on a screen, on eyebrows
and on emphasis. Hierarchy comes from **type and hairlines**, never from boxes: headings are set
in Bricolage Grotesque, labels are small uppercase monospace with wide tracking, and content is
separated by 1px `line` rules (12 % ink). Corners are almost square (**3px**). Nothing casts a
shadow. Panels, when a form needs a field to stand on, are the paper itself framed by a
hairline. Signed-in surfaces share ONE chrome, `AppShell` (2026-08-23, identical on `/`, `/konto` and inside an org — the last visited org's menu outside an org URL): on desktop a *paper*
sidebar on a right hairline — wordmark, the organization's name as the switcher, grouped quiet
links, account footer; on mobile a paper bottom bar whose last tab, Meny, opens a sheet with the
same tree. **No dark chrome**: the one dark surface is `dark` (`#21231d`), the start page's
footer; it never becomes a chrome element inside the app (Erik, 2026-08-18: a dark sidebar read
as "green" and broke the resemblance to the start page — the sidebar returned on 2026-08-23 in
paper, not dark).

**Three layers:**

| Layer | Look | Carries |
|---|---|---|
| Ground | `paper` | the page — never white, never a full-bleed colour |
| Rows | hairlines (`border-line`) on the ground | data & lists: members, logs, set rows, activity — the start page's "program log" |
| Panel | paper + 1px `line` frame, 3px radius, no fill, no shadow | forms & decisions: auth card, settings, create-org, account sections |

**Numbers stand in rows.** Kilos, reps, sets, seconds, volume, 1RM live in hairline rows or a
panel, `tabular-nums`, right-aligned in columns, large on the athlete surface — never floating on
the ground without a rule to sit on.

## Palette

The hex values are copied from `start.css` unchanged. `tailwind.config.ts` mirrors them 1:1.

| Token | Value | start.css | Use |
|---|---|---|---|
| `paper` | `#f6f5f1` | `--paper` | the ground; inputs; text on green/dark |
| `paper-2` | `#efede6` | `--paper-2` | alt sections (start page "how it works"), disabled input ground |
| `paper-3` | `#e7e4db` | `--paper-3` | media placeholders, deeper inset |
| `ink` | `#1b1a16` | `--ink` | headings, body text, primary hover, active segment |
| `muted` | `#5f5b53` | `--muted` | secondary prose, descriptions, hints |
| `faint` | `#98948c` | `--faint` | meta (mono), inactive tabs, faint eyebrows, placeholders |
| `dark` | `#21231d` | `--dark` | the dark surface: the start page footer only — never app chrome |
| `accent` | `#2f4739` | `--accent` | THE green — one primary action per screen, eyebrows, emphasis, success, focus ring |
| `accent-soft` | `#46533a` | `--accent-soft` | secondary green (reserved; hover tints on dark) |
| `line` | `#1b1a161f` (12 % ink) | `--line` | every hairline: rows, panel edges, ghost buttons, inputs |
| `line-soft` | `#1b1a1612` (7 % ink) | `--line-soft` | the softer hairline: scrolled header, faint tags |
| `line-on-dark` | `#f6f5f129` (16 % paper) | `--line-on-dark` | hairlines on `dark` |
| `danger` | `#a4402f` | — | **error text and invalid borders only** — never a button fill, never decoration |

Success is `accent` (green is the product's colour); failure is `danger`, text-only. There is
**no red button** anywhere. There is **no dark mode** — `dark` is a component surface, not a theme.

## Type — binding, do not swap

| Role | Face | Weights | Notes |
|---|---|---|---|
| `font-display` | **Bricolage Grotesque** (Inter, system-ui fallback) | 400 / 500 / 600 / 700 / 800 | headings (600), wordmark (700, `tracking-[0.04em]`), big numbers (500), quotes (500) |
| `font-body` | **Inter** (system-ui fallback) | 400 / 500 / 600 | everything else; body default `color: ink`, `line-height: 1.65` |
| `font-mono` | **system mono** (`ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace`) | — | eyebrows, meta, dates, e-mails, codes, loading text — always small, usually uppercase + tracked |

Emphasis inside a display heading is **green, upright** (`<em className="text-accent not-italic">…</em>`,
start.css `.intro__statement em`). Never italic, never a second colour.

Exact scale (copy exactly):

| Element | Classes |
|---|---|
| Page heading (`h1`) | `text-[clamp(2rem,1.3rem+2.4vw,3.2rem)]` — base `h1` styles apply: `font-display font-semibold tracking-[-0.025em] leading-none text-ink` |
| Section / panel heading (`h2`) | `text-[clamp(1.35rem,1.15rem+0.8vw,1.75rem)] leading-[1.1]` |
| Row title (list item) | `font-display text-[1.2rem] leading-[1.15] text-ink` (org name in the picker: `text-[clamp(1.25rem,1.05rem+0.9vw,1.75rem)]`) |
| Auth heading | `text-[clamp(1.6rem,1.2rem+1.4vw,2.1rem)]` |
| Lead | `text-[clamp(1.15rem,1rem+0.8vw,1.5rem)] leading-[1.55] text-muted max-w-[46ch]` |
| Body | `text-[0.95rem] text-muted leading-[1.65]` (default ink when it is the content itself) |
| Secondary / hint | `text-[0.85rem] text-muted` |
| Meta (mono) | `font-mono text-[0.85rem] tracking-[0.04em] text-faint` (dates, e-mails, counts) |
| Eyebrow | `.eyebrow` = `font-mono text-[0.72rem] uppercase tracking-[0.18em] text-accent`; `.eyebrow--faint` (`text-faint`) for labels; `.eyebrow--light` on dark |
| Nav link | `.nav-link` = `text-[0.86rem] opacity-70 hover:opacity-100` + 1px underline that grows from the left; `aria-current="page"` keeps it drawn |
| Inline text link | `.link` = `text-ink border-b border-line hover:border-ink` |
| Uppercase arrow link | `.link-arrow` = `font-mono text-[0.8rem] uppercase tracking-[0.08em] border-b border-line hover:border-ink hover:gap-[0.75em]` |
| Loading | `font-mono text-[0.8rem] uppercase tracking-[0.08em] text-muted` |
| Number (athlete) | `font-display font-medium text-[clamp(2.5rem,2rem+2vw,4rem)] leading-[0.9] tabular-nums text-ink` |
| Wordmark | `font-display font-bold text-[1.45rem] tracking-[0.04em]` (`text-paper` on dark, `text-ink` on paper) |

Numbers are always `tabular-nums lining-nums`, right-aligned in columns, Swedish decimal comma
(`82,5 kg`), space as thousands separator.

## Radii, borders, shadows

| Token | Value | Use |
|---|---|---|
| `rounded` | **3px** | everything with a corner: buttons, inputs, panels, tags, media, dialogs |
| `rounded-sm` | 2px | the active segment inside a 3px frame; focus outline |
| `rounded-full` | — | dots only (live indicator); never buttons |
| border | `border border-line` (1px) | the only border; on dark `border-line-on-dark`; softer `border-line-soft` |
| shadow | **none** | nothing casts a shadow. Depth = a hairline or a `paper-2` band, never a drop shadow. |

## Components (copy exactly — the files in `app/src/components/ui/`)

| Component | Classes |
|---|---|
| Panel (`Card.tsx`) | `bg-paper border border-line rounded p-6 md:p-8` |
| Rows (`Rows.tsx`) | list `border-t border-line`; row `border-b border-line py-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between md:gap-8` |
| Tag (`Badge.tsx`) | `inline-block font-mono text-[0.68rem] uppercase tracking-[0.14em] rounded border px-[0.8em] py-[0.45em]` + `accent` (`text-accent border-accent/30`) / `ink` (`text-ink border-line`) / `faint` |
| Field (`Field.tsx`) | label `.eyebrow .eyebrow--faint mb-2 block`; error `mt-2 text-[0.85rem] text-danger` (`role="alert"`); hint `text-muted` |
| Input (`Input.tsx`) | `w-full font-body text-[16px] text-ink bg-paper border border-line rounded px-[14px] py-[11px] outline-none focus:border-ink placeholder:text-faint disabled:opacity-60 disabled:bg-paper-2`; invalid → `border-danger` |
| Segmented (`Segmented.tsx`) | frame `inline-flex rounded border border-line p-[2px]`; segment `rounded-sm px-3 py-1 text-[0.85rem] font-medium`; active `bg-ink text-paper`, idle `text-muted hover:text-ink`; `role="group"` + `aria-pressed` — **the replacement for native `<select>` up to 4 options** |
| PageHeader (`PageHeader.tsx`) | `mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6` — eyebrow + `h1` + actions |
| EmptyState (`EmptyState.tsx`) | `border-y border-line py-9 text-center` + body text `max-w-[46ch]` + optional one action |
| App shell (`components/shell/AppShell.tsx`) | Desktop ≥ `lg`: sidebar `sticky top-0 h-[100dvh] w-[248px] border-r border-line-soft bg-paper px-6 py-6` — wordmark, `OrgSwitcher` (display-font name + chevron, paper popover on a hairline), groups as `.eyebrow--faint` heading + links `border-l pl-3` (active `border-ink text-ink font-medium`, idle `border-transparent text-muted`), account footer on a top hairline. Content column: coach `max-w-[1180px]`, athlete `max-w-[520px]`. No icons, no `accent` in the nav |
| Dark surface (start page footer only) | `bg-dark text-paper`; hairlines `border-line-on-dark`; quiet links `text-paper/70 hover:text-paper` |
| Bottom bar + Meny sheet (mobile < `lg`, every surface) | `fixed inset-x-0 bottom-0 border-t border-line bg-paper pb-[env(safe-area-inset-bottom)]`; 4 surface tabs + Meny, tab `min-h-[56px] text-[0.8rem] font-medium`, active `text-ink`, idle `text-faint`. Meny sheet: scrim `bg-ink/20`, panel `rounded-t-[3px] border-t border-line bg-paper max-h-[85dvh]` with the org switcher inline, every group as rows on hairlines, Konto · Logga ut |

Buttons — `app/src/components/ui/Button.tsx` is start.css `.btn` verbatim. `buttonClass()` is
exported for `<Link>`s that must look like buttons:

```
base     inline-flex items-center justify-center gap-[0.5em] font-body font-medium tracking-[0.01em]
         rounded border transition-[background-color,color,border-color,transform] duration-[250ms]
         cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed [touch-action:manipulation]
default  text-[0.9rem] px-[1.5em] py-[0.85em]
athlete  text-[16px] min-h-[52px] w-full px-[1.5em] active:scale-[0.99]
primary  bg-accent text-paper border-transparent hover:bg-ink          ← the ONE green per screen
ghost    bg-transparent text-ink border-line hover:border-ink           ← secondary / cancel
light    bg-paper text-ink border-transparent hover:bg-transparent hover:text-paper hover:border-line-on-dark   ← on dark
danger   bg-transparent text-danger border-danger/40 hover:border-danger  ← confirm-remove only, always next to a ghost cancel
```

An arrow inside a button is `<span aria-hidden="true">→</span>` after the label (start.css
`.arrow` slides 4px right on hover — add `group` + `group-hover:translate-x-1` when it matters).

## Motion

One easing family: `cubic-bezier(0.2, 0.6, 0.2, 1)` (`ease-out` in the Tailwind config).
Entrances: `animate-fade-up` (0.8s, 18px) with the staggered `-100 … -400` variants — one
entrance per page, on the list or the panel, never on every row. Colour/border hovers 250ms
(`.btn`), opacity 200ms (`.nav-link`), media zoom 1s `scale(1.04)`. `blink` (1s step-end) for a
live dot / rest-timer colon only. Nothing bounces, nothing spins, no shadow lifts;
`prefers-reduced-motion` respected (globals.css disables the entrance).

Focus is the start page's: `:focus-visible { outline: 2px solid accent; outline-offset: 3px }`.
Inputs replace it with the hairline turning ink (`focus:border-ink`, no ring).

## Erik's standing preferences (why the rules look like they do)

- **The start page is the standard** (2026-08-18: "startsidan är svinsnygg — efterlikna den
  överallt"). When a new surface needs a pattern, look for it in `start.css` first; only then
  invent, and add it here.
- **Hairlines, not boxes.** Lists are rows on rules; forms get a hairline-framed panel on the
  paper; nothing gets a fill *and* a border *and* a shadow. Rounded 18px cards, white sheets on
  beige, drop shadows and the *dark* sidebar are retired — do not bring them back (the paper
  sidebar is the chrome).
- **Contrast first.** Text never lighter than `faint` for anything that must be read; numbers
  in rows or panels, large on the phone.
- **No AI-slop.** Gradient heroes, three-icon feature grids, purple accents, coloured focus
  rings other than the one green outline, default `duration-200`, native `<select>`, helper
  paragraphs under headings — rejected. Hierarchy through type and space.
- **One green.** Never two primary buttons side by side; never green as a full surface; errors
  are `danger` text, not red buttons.
- **The page does not explain itself.** Data surfaces show data; prose lives behind an ⓘ dot
  with a Swedish `aria-label`. Exception: long-form legal pages and single calm empty states.
- **Swedish with å ä ö**, always via `t('…')` keys with Swedish as source.
- **Icons** 16×16, stroke 1.5, 55–70 % opacity in the desktop nav; full opacity only for the primary action. The phone is different since 2026-11-22: a five-tab bottom bar of training icons with labels, solid = current — `app/DESIGN_SYSTEM.md` "The phone" is the rule there.

## The law book — twelve laws

1. **Paper is the ground.** The page is `paper`, never white. On it: hairline rows (data) and
   hairline-framed panels (forms). No dark chrome — `dark` is the start page footer only.
2. **Numbers stand in rows.** Every numeric surface — set log, session summary, volume/1RM,
   program grid — is a hairline row or a panel, never text floating on the ground.
3. **Everything adds up.** Session volume = Σ sets × reps × load, exactly. Estimated 1RM uses
   the one formula in `server/`. A design with wrong math is a wrong design, however pretty.
4. **Text fits its shape.** Nothing leaves its background, truncates by accident or collides.
   Headings `text-wrap: balance`, prose measure in `ch`, wide tables scroll in their own
   container — never the page. On the phone the page is exactly the screen's width, full-screen
   layers and sheets included: `app/DESIGN_SYSTEM.md` "The phone frame" has the mechanics and
   the 320/375 check.
5. **Numbers are tabular.** `tabular-nums lining-nums`, right-aligned, Swedish decimal comma.
   Kilos to one decimal (`82,5`), reps and seconds as integers.
6. **Green is consequence.** The one most important action, the eyebrow, the emphasis, success.
   Never decoration, never whole surfaces, never two green buttons. Errors are `danger` text.
7. **Focus is the green outline.** 2px `accent`, 3px offset — the start page's. Inputs: the
   hairline turns ink. Never a coloured border, never a glow.
8. **Never native select.** ≤4 options → `Segmented`; more → a paper panel with rows.
9. **The page does not explain itself.** Surfaces show data; prose lives behind an ⓘ dot with a
   Swedish `aria-label`. Exception: legal long-form pages, one-sentence empty states.
10. **Swedish, with å ä ö.** All UI text is `t('…')` keys, Swedish source, English added in the
    same PR. Training terms follow `app/src/locales/GLOSSARY.md`.
11. **The human decides.** (Phase 2+, when AI features arrive:) AI output is always a proposal
    awaiting approval; no surface may imply the system programs or logs on its own.
12. **One motion per page.** The entrance is the page's single animation, on
    `cubic-bezier(.2,.6,.2,1)`. Hovers fade or darken quietly. Nothing bounces, nothing spins,
    `prefers-reduced-motion` respected. On mobile a row stacks its columns — the wide row is a
    desktop format.

## The two surfaces

Same tokens, same laws — different density:

- **Coach dashboard** (`/o/:orgId/coach/*`) — desktop-first, `AppShell` (paper sidebar ≥ lg;
  bottom bar Hem · Atleter · Pass · Program + Meny below) around a `max-w-[1180px]` column with
  the org name as a faint eyebrow; hairline rows for data (members, exercise library, logs),
  hairline panels for builders and settings, `.btn` default size.
- **Athlete surface** (`/o/:orgId/train/*`) — mobile-first, one thing per screen,
  `max-w-[520px]`, mono eyebrow header, rows and panels, numbers in Bricolage, inputs
  `text-[16px]`, targets ≥44px, one green button per screen (`size="athlete"`: "Starta passet",
  "Klar", "Nästa"), `AppShell` with the bottom bar Idag · Program · Favoriter · Historik + Meny
  (the same sidebar on desktop — a coach who taps Träna is never locked in).
- **Wordmark** — Bricolage Grotesque 700, `tracking-[0.04em]`, "Finsk Sisu" (start.css
  `.wordmark`).

## Reference specimens (in this repo)

- **The start page itself** — `app/src/features/start/StartPage.tsx` + `start.css`. The
  reference for everything: header, eyebrows, section heads, the program-log rows, the two
  cards, the footer.
- [`design-library/README.md`](design-library/README.md) — index of the design library
- [`design-library/brandbook.html`](design-library/brandbook.html) — the self-contained
  brandbook: material (palette, type, radii, motion), building blocks (every component with its
  exact class string, incl. error/disabled/empty states), full product specimens for both
  surfaces, and the twelve laws. Give an AI session this file and it can build a correct page.
- `app/DESIGN_SYSTEM.md` — the page-level rulebook; names the reference page for each surface.

## Bootstrapping — the exact files (all shipped; kept here so a fresh clone can be checked)

`tailwind.config.ts` (repo root, Vite root is `app/`):

```ts
import type { Config } from 'tailwindcss'

const config: Config = {
  content: ['./app/index.html', './app/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#f6f5f1',
        'paper-2': '#efede6',
        'paper-3': '#e7e4db',
        ink: '#1b1a16',
        muted: '#5f5b53',
        faint: '#98948c',
        dark: '#21231d',
        accent: '#2f4739',
        'accent-soft': '#46533a',
        line: '#1b1a161f',
        'line-soft': '#1b1a1612',
        'line-on-dark': '#f6f5f129',
        danger: '#a4402f',
      },
      fontFamily: {
        display: ['"Bricolage Grotesque"', 'Inter', 'system-ui', 'sans-serif'],
        body: ['Inter', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        mono: ['ui-monospace', '"SF Mono"', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      borderRadius: { DEFAULT: '3px', sm: '2px' },
      transitionTimingFunction: { out: 'cubic-bezier(0.2, 0.6, 0.2, 1)' },
      keyframes: {
        fadeUp: { from: { opacity: '0', transform: 'translateY(18px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
        blink: { '0%, 100%': { opacity: '1' }, '50%': { opacity: '0' } },
      },
      animation: {
        'fade-up': 'fadeUp 0.8s cubic-bezier(0.2, 0.6, 0.2, 1) both',
        'fade-up-100': 'fadeUp 0.8s cubic-bezier(0.2, 0.6, 0.2, 1) 0.08s both',
        'fade-up-200': 'fadeUp 0.8s cubic-bezier(0.2, 0.6, 0.2, 1) 0.16s both',
        'fade-up-300': 'fadeUp 0.8s cubic-bezier(0.2, 0.6, 0.2, 1) 0.24s both',
        'fade-up-400': 'fadeUp 0.8s cubic-bezier(0.2, 0.6, 0.2, 1) 0.4s both',
        blink: 'blink 1s step-end infinite',
      },
    },
  },
  plugins: [],
}

export default config
```

`app/index.html` `<head>` (fonts — the ONE link, shared by the start page and the app):

```html
<meta name="theme-color" content="#f6f5f1" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link rel="stylesheet"
      href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400;12..96,500;12..96,600;12..96,700;12..96,800&family=Inter:wght@400;500;600&display=swap" />
```

`app/src/globals.css` — base (`html` paper/ink/Inter, `h1–h3` Bricolage 600 −0.025em, green
`::selection`, the green `:focus-visible` outline) + the component classes `.eyebrow`,
`.eyebrow--faint`, `.eyebrow--light`, `.link`, `.link-arrow`, `.nav-link` + the reduced-motion
guard. Read the file; it is short.

`supabase/templates/*.html` — the four auth e-mails use the same values inline
(`#f6f5f1` ground, `#efede6` panel, `#1b1a16` / `#5f5b53` / `#98948c` text, `#2f4739` links,
3px radius, `#e7e4db` OTP box).

Checklist for a fresh surface:

- [ ] ground `paper`, no white, no shadow
- [ ] `h1` via `PageHeader` (eyebrow + Bricolage + hairline)
- [ ] chrome via `AppShell` (the page never draws its own header/nav); data as `Rows`, forms in `Card` (hairline panel)
- [ ] one `primary` button; secondaries `ghost`; errors `text-danger`
- [ ] labels as `.eyebrow--faint`, meta in `font-mono`
- [ ] Swedish `t()` keys, English added
