# App shell & navigation — design

**Date:** 2026-08-23 · **Status:** approved in chat (Erik, 2026-08-23) · **Scope:** frontend only

## 1. Problem

The signed-in app has three unrelated "chromes" and no way to move between them:

| Surface | Today | Dead end |
|---|---|---|
| `/` (signed in) | `OrgPickerPage` under `AppHeader` (Konto, Logga ut) | reachable only via the wordmark |
| `/o/:orgId/coach/*` | `CoachLayout`: `AppHeader` with 8 section links + Träna/Konto/Logga ut; below `md` the links scroll horizontally | no org switch |
| `/o/:orgId/train/*` | `TrainLayout`: 4-tab paper bottom bar, header with Konto | **no link back to coach or `/`** |
| `/konto` | `AppHeader` with "← Tillbaka" → `/` | — |

Erik (2026-08-23): "det är som vi har tre dashboards som inte går att enkelt komma emellan" — wants
keyholder's desktop sidebar, a mobile menu inspired by keyholder's bottom toolbar, all in the Jimmy
design world.

## 2. Decision

**One `AppShell`, one nav tree, two renderings.**

- **Desktop (≥ `lg`, 1024 px):** a light *paper* sidebar, keyholder's structure (wordmark →
  org switcher → grouped links → account footer) in Jimmy's tokens: `bg-paper`, `border-r
  border-line-soft`, ink text, no icons, no dark surface. Sticky, full height, 248 px.
- **Mobile (< `lg`):** a slim top row (org name eyebrow) + the surface's bottom bar: 4 surface
  tabs + a 5th tab **Meny** that opens a paper sheet listing *everything* (org switcher, every
  role-allowed link, Konto, Logga ut). The sheet is the same on every surface — nobody is ever
  locked in.
- The nav tree is **declared once** (`nav-tree.ts`) and drives the sidebar, the bottom bar and
  the Meny sheet, role-filtered by `filterNavByRole()`. They cannot drift apart.
- **Design law update:** DESIGN.md / DESIGN_SYSTEM.md currently say "never a sidebar" because the
  2026-08-18 *dark* sidebar read as green. The rule becomes "no dark chrome": a paper sidebar on a
  hairline is the desktop chrome; the dark surface stays start-page-footer-only.

## 3. Components (`app/src/components/shell/`)

| File | Responsibility |
|---|---|
| `nav-tree.ts` | `buildNavTree(t, ctx)` → `NavGroup[]`; `filterNavByRole(groups, role)`; `NavLeaf { key, label, to, end?, roles? }`, `NavGroup { id, label, leaves }`. Pure, unit-tested. |
| `AppShell.tsx` | Layout: `<div class="lg:flex min-h-[100dvh]">` → `<Sidebar>` (hidden < lg) + `<main>`; `<MobileTopRow>` + `<BottomBar>` (hidden ≥ lg). Props: `surface: 'coach' \| 'train' \| 'none'` (picks the bottom tabs via `surfaceTabs()`), `column: 'wide' \| 'narrow'` (coach 1180 / train 520), `children`. Reads the URL's org via `useOptionalActiveOrg()`; outside `/o/:orgId` (`/`, `/konto`) it uses the **nav org** — the last visited org (`lib/nav-org.ts`, `localStorage['nav:orgId']`, remembered whenever an org page renders), else the first membership — so the chrome is the SAME everywhere (Erik, 2026-08-23: "organisationsmenyn borde ha samma meny som coach"). Zero memberships → only the account footer. Page content never reads the nav org; a chrome link is an explicit click into `/o/:orgId/…`, so the URL still owns the tenant. |
| `Sidebar` / `BottomBar` / `MenuSheet` (in `AppShell.tsx`) + `NavLinks.tsx` | Wordmark (Link `/`), `<OrgSwitcher>`, groups with eyebrow headings, `NavLink`s, footer (email, Konto, Logga ut). |
| `OrgSwitcher.tsx` | Org name (display font) + chevron → popover (desktop) / inline list (sheet) of `useOrganizations()` with role eyebrow, current one marked; the "all organizations" page (`/`) is a visible footer row, not hidden in the switcher (Erik, 2026-08-23). Each org links to `roleLanding(org.id, org.role)`. |
| `BottomBar` | `fixed inset-x-0 bottom-0 border-t border-line bg-paper`, `pb-[env(safe-area-inset-bottom)]`, 5 equal tabs `min-h-[56px] text-[0.8rem]`, active `text-ink` idle `text-faint`; 5th = Meny button. |
| `MenuSheet` | `role="dialog"` bottom sheet: scrim `fixed inset-0 bg-ink/20`, panel `bg-paper border-t border-line max-h-[85dvh] overflow-y-auto`, rounded 3 px top; content = `<OrgSwitcher inline>` + every filtered group + Konto + Logga ut; closes on scrim tap, Esc, and on navigation. |

`useOptionalActiveOrg()` is added to `app/src/lib/org-context.tsx` (returns `null` outside
`OrgProvider`) so the shell can serve `/`, `/konto` and `/o/:orgId/*`.

## 4. Nav tree

```
[org mode]
  <OrgSwitcher>
  Coach   (roles owner|coach)  Hem · Övningar · Pass · Program · Atleter · Medlemmar · API · Inställningar
  Träna                        Idag · Program · Favoriter · Historik
  ——
  Organisationer · Konto · Logga ut   (footer — `/` lists memberships, open orgs, create)

[`/`, `/konto`]                 the SAME tree for the nav org (last visited, else first membership)
[zero memberships]             nothing above the footer
  ——
  Organisationer · Konto · Logga ut
```

Bottom tabs per surface (4 + Meny): coach → Hem · Atleter · Pass · Program; train → Idag ·
Program · Favoriter · Historik; outside `/o/:orgId` the nav org's role decides (athlete → train,
else coach); zero memberships → Organisationer (`/`) · Konto.

Active state: `NavLink` `aria-current` → `text-ink font-medium` + a 1 px ink marker on the left
(sidebar) / underline (bottom bar). One green per screen stays reserved for the page's primary
action — the nav never uses `accent`.

## 5. Wiring

- `CoachLayout` → `<AppShell surface="coach" column="wide"><Outlet/></AppShell>` (keeps the
  org-name eyebrow above content on desktop; it moves to the top row on mobile).
- `TrainLayout` → `<AppShell surface="train" column="narrow"><Outlet/></AppShell>`. Athlete
  rules unchanged: ≥44 px targets, ≥16 px inputs, `100dvh`, `pb` clears the bar.
- `OrgPickerPage` and `AccountPage` → `<AppShell column="wide">` (surface derived from the nav org); `AppHeader`
  is no longer used by signed-in pages (component deleted once unused — single source).
- `roleLanding()` unchanged. Route tree in `App.tsx` unchanged.
- Locale keys added (sv + en): `nav.menu`, `nav.orgs`, `nav.switchOrg`, `nav.coachSection`,
  `nav.trainSection`, `nav.closeMenu`.

## 6. Tests (`app/src/components/shell/*.test.tsx`, jsdom)

- `nav-tree`: coach/owner gets both groups; athlete gets only Träna; no org → no groups.
- `AppShell`: renders sidebar + bottom bar + Meny (both DOM branches present; visibility is CSS);
  Meny opens on click, lists every filtered link, closes on navigation and Esc; `OrgSwitcher`
  lists orgs and links to `roleLanding`; outside `/o/:orgId` the last visited org's menu shows (first
  membership as fallback; stale remembered id falls back; zero memberships → footer only).
- Existing `OrgPickerPage.test.tsx` scopes its org-name lookup to `<main>` (the sidebar lists the same name).
- `npm run typecheck`, `npm run test:app`, `npx vite build` green.

## 7. Docs to update in the same PR

`DESIGN.md` (§ chrome rule + "The two surfaces"), `app/DESIGN_SYSTEM.md` (lines 43, 101, 135-138),
`app/FRONTEND.md` (shell section), `ARCHITECTURE_PRD.md` (frontend shell row),
`app/src/locales/GLOSSARY.md` if a new term appears.

## 8. Out of scope

Icons, collapsible sidebar, persisted expand state, a `/m/*` mobile lane (keyholder's route-based
split is deliberately *not* copied — one canonical route per capability), notification badges.
