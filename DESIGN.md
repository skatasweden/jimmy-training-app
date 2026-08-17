# Design

<!-- The durable visual world of the training app. Self-contained: everything
     needed to build correct UI is in this file and design-library/. The
     page-level, copy-paste rulebook for the two surfaces is
     app/DESIGN_SYSTEM.md; on any conflict, DESIGN_SYSTEM.md wins and this file
     is corrected. Recorded 2026-08-17 (Erik). -->

## World

Warm Swedish paper-and-ink. Beige is the desk (`#f0e9df`), brown is the ink
(`#1a0f09` / `#362318` / `#62493e`), white surfaces float on the beige, and
one signal red (`#f04e3e`) is spent sparingly — the single most important
action on a screen, badges, emphasis. Rounded corners and cards are the
product's own language (Erik's explicit preference; anti-card rhetoric is
rejected). Borders are 1.5px `#d9cec4` and barely visible; hierarchy comes
from typography and space, never from boxes or heavy chrome.

**Three layers:**

| Layer | Look | Carries |
|---|---|---|
| Desk | beige `bg` | the page ground — never white as a full surface |
| Sheet (ark) | white, **sharp** corners, hairline ink rules | data & numbers: tables, set rows, logs, reports |
| Card | white, `rounded-[18px]`, 1.5px border, floats | decisions & panels: actions, dropdowns, forms, empty states |

**Numbers never sit directly on beige.** Kilos, reps, sets, seconds, volume,
1RM — always on a white sheet or card, `tabular-nums`, right-aligned in
columns, large on the athlete surface.

## Palette

| Token | Hex | Use |
|---|---|---|
| `bg` | `#f0e9df` | page background (beige desk) |
| `bg-alt` | `#e6ddd2` | secondary background, ground-tone hover (`bg-bg-alt/50`) |
| `white` | `#ffffff` | sheets, cards, dropdowns only |
| `brown` | `#1a0f09` | headings, primary text, primary button |
| `brown-mid` | `#362318` | secondary dark text (body default color) |
| `text-body` | `#62493e` | body text |
| `text-muted` | `#7a6358` | muted text (use with opacity, e.g. `/45`, `/55`) |
| `border` | `#d9cec4` | 1.5px subtle borders |
| `table-header` | `#f8f4ef` | sheet header row |
| `table-row-alt` | `#faf8f5` | zebra row |
| `table-expanded` | `#f5f0ea` | expanded row / inset panel ground |
| `accent` | `#f04e3e` | THE red — one primary action, emphasis, warning |
| `accent-dark` | `#c93526` | red hover; text on `accent-light` |
| `accent-light` | `#fce0dd` | badges, icon containers, callouts |
| `pass` | `#2d7a4f` | success — completed set, PR, checks passed |
| `fail` | `#f04e3e` | failure (same red; never a second red) |

Hairline ink rules on sheets: `rule-1 rgba(26,15,9,.13)` · `rule-2
rgba(26,15,9,.26)` · `rule-3 rgba(26,15,9,.52)`.

Shadows: `card-hover: 0 16px 40px rgba(30,19,12,.08)` (the only hover
shadow); `deep: 0 20px 52px rgba(30,19,12,.22)` reserved for modals/panels
lifted above everything.

There is **no dark mode**. The dark-ink sidebar on the coach dashboard is a
component, not a theme.

## Type — binding, do not swap

| Role | Face | Weights | Notes |
|---|---|---|---|
| `font-display` | **Fraunces** (Georgia, serif fallback) | 700 / 800 / 900, italic 800 | headings, emphasis, wordmark. `font-variation-settings: "WONK" 0` globally on `.font-display` (kills the curled J/g/y). |
| `font-body` | **DM Sans** (system-ui fallback) | 400 / 500 / 600 / 700 | everything else; body default `color: #362318` |
| `font-mono` | **Azeret Mono** (ui-monospace fallback) | 400 / 500 | sheet labels, codes, tiny uppercase eyebrows on data surfaces |

Emphasis inside a display heading is always **accent + italic**
(`<em className="text-accent italic">…</em>`).

Exact scale (copy exactly):

| Element | Classes |
|---|---|
| Page heading | `font-display font-black text-[clamp(32px,4vw,54px)] tracking-[-0.04em] text-brown leading-[1.05]` |
| Card heading | `font-display font-extrabold text-[18px] text-brown tracking-[-0.02em]` |
| Body | `text-sm font-medium text-text-body leading-[1.62]` |
| Secondary | `text-[13px] font-medium text-text-muted` |
| Eyebrow / label | `text-[11px] font-bold text-text-muted/45 tracking-[0.08em] uppercase` |
| Nav link | `text-sm font-medium text-text-body hover:text-brown transition-colors duration-150` |
| Number (athlete) | `font-body font-bold text-[24px] tabular-nums lining-nums text-brown` |

Numbers are always `tabular-nums lining-nums`, right-aligned in columns,
Swedish decimal comma (`82,5 kg`), space as thousands separator.

## Radii, borders, shadows

| Token | Value | Use |
|---|---|---|
| `rounded-card` | 18px | cards, dropdown panels |
| `rounded-stat` | 20px | stat boxes, long-form chapters |
| `rounded-[12px]` | 12px | icon containers, inset panels, callouts |
| `rounded-badge` | 6px | badges |
| `rounded-pill` | 9999px | buttons, nav pills |
| sheet | **0** | data sheets are sharp-cornered |
| border | `border-[1.5px] border-border` | the only border; near-invisible variants `border-border/30` |

## Components (copy exactly)

| Component | Classes |
|---|---|
| Card | `bg-white border-[1.5px] border-border rounded-[18px] p-7` |
| Card hover | `transition-all duration-[220ms] ease-[cubic-bezier(0.16,1,0.3,1)] hover:-translate-y-[5px] hover:shadow-card-hover` |
| Dropdown panel | `bg-white border-[1.5px] border-border rounded-[18px] shadow-card-hover` |
| Badge | `inline-block bg-accent-light text-accent-dark text-[11px] font-bold tracking-[0.08em] uppercase rounded-[6px] px-3 py-[5px]` |
| Icon container | `w-[42px] h-[42px] bg-accent-light rounded-[12px] flex items-center justify-center` |
| Stat box | `bg-white border-[1.5px] border-border rounded-[20px] p-7 text-center` |
| Inset panel | `rounded-[12px] border-[1.5px] border-border bg-bg-alt/40` |
| Callout | `rounded-[12px] border-[1.5px] border-border bg-accent-light/45` |
| InfoDot | `w-[26px] h-[26px] rounded-full flex items-center justify-center text-text-muted/55 hover:bg-bg-alt/50 transition-colors duration-150` + Swedish `aria-label` |
| Sheet (data) | `bg-white border-y border-[rgba(26,15,9,.13)]` (no radius), header row `bg-table-header`, zebra `bg-table-row-alt` |

Buttons — `app/src/components/ui/Button.tsx` (the file, verbatim):

```tsx
import { type ButtonHTMLAttributes } from 'react'
import { useTranslation } from 'react-i18next'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'outline' | 'accent'
  size?: 'default' | 'athlete'
  loading?: boolean
}

export function Button({
  variant = 'primary',
  size = 'default',
  loading,
  className = '',
  children,
  disabled,
  ...props
}: ButtonProps) {
  const { t } = useTranslation('common')
  const base =
    'font-body font-semibold rounded-pill transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer [touch-action:manipulation]'
  const sizes: Record<string, string> = {
    default: 'text-sm px-6 py-2',
    athlete: 'text-[16px] min-h-[52px] px-6 w-full active:scale-[0.99]',
  }
  const variants: Record<string, string> = {
    primary: 'bg-brown text-white hover:bg-brown/90',
    outline: 'bg-white text-brown border border-brown hover:bg-brown/5',
    accent:
      'bg-accent text-white font-bold hover:bg-accent-dark hover:-translate-y-0.5 disabled:hover:translate-y-0',
  }
  return (
    <button
      className={`${base} ${sizes[size]} ${variants[variant]} ${className}`}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? t('common:loading') : children}
    </button>
  )
}
```

`accent` is the one red per screen. On the athlete surface every button uses
`size="athlete"` (≥52px primary, ≥44px secondary), text 16px.

## Motion

One easing family: `cubic-bezier(0.16, 1, 0.3, 1)`. Entrances: staggered
`fadeUp` (0.7s; delays .05 / .15 / .25 / .40s) — one entrance per page.
Hovers: 220ms card lift −5px + `card-hover` shadow, or a ground-tone tint.
`blink` (1s step-end) for live dots / rest-timer colons only. Nothing bounces
or spins; respect `prefers-reduced-motion`.

## Erik's standing preferences (why the rules look like they do)

- **Rounded corners and white cards on beige are liked.** Do not "modernise"
  them away into flat borderless layouts.
- **Contrast first.** Numbers and dense data on white, never on beige. Text
  never lighter than `text-muted` at 45 % opacity for anything that must be
  read.
- **No AI-slop.** Generic gradient heroes, three-icon feature grids, purple
  accents, colored focus rings, default `duration-200`, native `<select>`,
  helper paragraphs under headings — all rejected. Hierarchy through type
  and space.
- **One red.** Never two accent buttons side by side; never red as
  decoration or as a full surface.
- **Focus without ring.** Focus/interaction shows as a denser line, paper
  tint or soft shadow — never `ring-*`, never a colored border.
- **The page does not explain itself.** Data surfaces show data; prose lives
  behind an ⓘ InfoDot with a Swedish `aria-label`. Exception: long-form
  legal pages and single calm empty states.
- **Swedish with å ä ö**, always via `t('…')` keys with Swedish as source.
- **Icons** 16×16, stroke 1.5, 55–65 % opacity in nav; full opacity only for
  the primary action.

## The law book — twelve laws

1. **Beige is the desk.** The page ground is `bg`, never white. White exists
   in two forms on top: the sheet (sharp — data) and the card (rounded 18px —
   decisions and panels).
2. **Numbers stand on white.** Every numeric surface — set log, session
   summary, volume/1RM stat, program grid — sits on a white sheet or card;
   never numbers directly on beige. A data table is never a card; what
   requires an action lives in a card.
3. **Everything adds up.** Session volume = Σ sets × reps × load, exactly.
   Estimated 1RM uses the one formula in `server/`. A design with wrong
   math is a wrong design, however pretty.
4. **Text fits its shape.** Nothing leaves its background, truncates by
   accident or collides. Headings `text-wrap: balance`, prose measure in
   `ch`, wide tables scroll in their own container — never the page.
5. **Numbers are tabular.** `tabular-nums lining-nums`, right-aligned,
   Swedish decimal comma. Kilos to one decimal (`82,5`), reps and seconds as
   integers.
6. **Red is consequence.** The one most important action, the warning, the
   emphasis. Never decoration, never whole surfaces, never two red buttons.
7. **Focus without ring.** Denser line, paper tint or soft shadow. Never
   `ring`, never a colored border.
8. **Never native select.** Dropdowns are card panels with drawn icons.
9. **The page does not explain itself.** Surfaces show data; prose lives
   behind an ⓘ dot with a Swedish `aria-label`. Exception: legal long-form
   pages, one-sentence empty states.
10. **Swedish, with å ä ö.** All UI text is `t('…')` keys, Swedish source,
    English added in the same PR. Training terms follow
    `app/src/locales/GLOSSARY.md`.
11. **The human decides.** (Phase 2+, when AI features arrive:) AI output is
    always a proposal awaiting approval; no surface may imply the system
    programs or logs on its own.
12. **One motion per page.** The entrance is the page's single animation,
    on `cubic-bezier(.16,1,.3,1)`. Hover fades or lifts quietly. Nothing
    bounces, nothing spins, `prefers-reduced-motion` respected. On mobile
    the sheet's rows stack as cards — the sheet is a desktop format.

## The two surfaces

Same tokens, same laws — different density:

- **Coach dashboard** (`/o/:orgId/coach/*`) — desktop-first, dark-ink
  sidebar, sheets for data (exercise library, athletes, logs), cards for
  builders and panels, pill buttons `text-sm`.
- **Athlete surface** (`/o/:orgId/train/*`) — mobile-first, one thing per
  screen, `max-w-[520px]`, cards and set rows instead of sheets, numbers
  `text-[24px]`, inputs `text-[16px]`, targets ≥44px, one red button per
  screen ("Starta passet", "Klar", "Nästa"). Green `pass` marks a completed
  set or a PR — still never a full surface.
- **Wordmark** — set in Fraunces 900 with the emphasis-italic-red pattern once
  the product name is decided with Jimmy.

## Reference specimens (in this repo)

- [`design-library/README.md`](design-library/README.md) — index of the design library
- [`design-library/brandbook.html`](design-library/brandbook.html) — the self-contained brandbook: material (palette, type, radii, motion), building blocks (every component with its exact class string, incl. error/disabled/empty states), full product specimens for both surfaces, and the twelve laws. Give an AI session this file and it can build a correct page.
- `app/DESIGN_SYSTEM.md` — the page-level rulebook; names the reference page for each surface once built.

## Bootstrapping — the exact files for the first frontend PR

`app/tailwind.config.ts`:

```ts
import type { Config } from 'tailwindcss'
import containerQueries from '@tailwindcss/container-queries'

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#f0e9df',
        'bg-alt': '#e6ddd2',
        accent: '#f04e3e',
        'accent-dark': '#c93526',
        'accent-light': '#fce0dd',
        brown: '#1a0f09',
        'brown-mid': '#362318',
        'text-body': '#62493e',
        'text-muted': '#7a6358',
        border: '#d9cec4',
        'table-header': '#f8f4ef',
        'table-row-alt': '#faf8f5',
        'table-expanded': '#f5f0ea',
        pass: '#2d7a4f',
        fail: '#f04e3e',
      },
      fontFamily: {
        display: ['Fraunces', 'Georgia', 'serif'],
        body: ['DM Sans', 'system-ui', 'sans-serif'],
        mono: ['Azeret Mono', 'ui-monospace', 'SF Mono', 'Menlo', 'monospace'],
      },
      borderRadius: {
        card: '18px',
        stat: '20px',
        badge: '6px',
        pill: '9999px',
      },
      boxShadow: {
        'card-hover': '0 16px 40px rgba(30, 19, 12, 0.08)',
        deep: '0 20px 52px rgba(30, 19, 12, 0.22)',
      },
      keyframes: {
        fadeUp: {
          from: { opacity: '0', transform: 'translateY(24px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        blink: { '0%, 100%': { opacity: '1' }, '50%': { opacity: '0' } },
        fadeIn: { from: { opacity: '0' }, to: { opacity: '1' } },
        slideUp: { from: { transform: 'translateY(100%)' }, to: { transform: 'translateY(0)' } },
        panelUp: {
          from: { opacity: '0', transform: 'translateY(16px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'fade-up': 'fadeUp 0.7s cubic-bezier(0.16, 1, 0.3, 1) both',
        'fade-up-100': 'fadeUp 0.7s cubic-bezier(0.16, 1, 0.3, 1) 0.05s both',
        'fade-up-200': 'fadeUp 0.7s cubic-bezier(0.16, 1, 0.3, 1) 0.15s both',
        'fade-up-300': 'fadeUp 0.7s cubic-bezier(0.16, 1, 0.3, 1) 0.25s both',
        'fade-up-400': 'fadeUp 0.7s cubic-bezier(0.16, 1, 0.3, 1) 0.40s both',
        blink: 'blink 1s step-end infinite',
      },
    },
  },
  plugins: [containerQueries],
}

export default config
```

`app/index.html` `<head>` (fonts):

```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet"
      href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,700;0,9..144,800;0,9..144,900;1,9..144,800&family=DM+Sans:wght@400;500;600;700&family=Azeret+Mono:wght@400;500&display=swap">
```

`app/src/globals.css`:

```css
@tailwind base;
@tailwind components;
@tailwind utilities;

body {
  background: #f0e9df;
  font-family: 'DM Sans', system-ui, sans-serif;
  color: #362318;
}

/* Fraunces' WONK axis defaults to on (curled J/g/y). Off for display text. */
.font-display {
  font-variation-settings: "WONK" 0;
}

.tabular-nums {
  font-variant-numeric: tabular-nums lining-nums;
}

/* Scroll reveal utility — the one page entrance */
.reveal {
  opacity: 0;
  transform: translateY(28px);
  transition: opacity 700ms cubic-bezier(0.16, 1, 0.3, 1),
              transform 700ms cubic-bezier(0.16, 1, 0.3, 1);
}
.reveal.in {
  opacity: 1;
  transform: none;
}

@media (prefers-reduced-motion: reduce) {
  .reveal, .animate-fade-up, [class*='animate-fade-up-'] {
    animation: none;
    transition: none;
    opacity: 1;
    transform: none;
  }
}
```

Checklist:

- [ ] `app/tailwind.config.ts` as above
- [ ] `app/index.html` fonts as above
- [ ] `app/src/globals.css` as above
- [ ] `app/src/components/ui/Button.tsx` as above
- [ ] name the first page of each surface as the reference implementation in `app/DESIGN_SYSTEM.md`
