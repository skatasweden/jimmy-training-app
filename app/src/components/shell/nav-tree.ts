import type { TFunction } from 'i18next'
import { matchPath } from 'react-router-dom'
import type { NavIconName } from './icons'

/**
 * THE navigation tree (spec `docs/superpowers/specs/2026-11-22-one-space-open-api-design.md`
 * §4.2). One account = one space, so there is ONE tree for everyone — no roles, no surfaces.
 * Declared once, rendered three ways — desktop sidebar, phone bottom bar, the phone's Konto sheet —
 * so they can never drift apart. Pure data: no hooks, no JSX.
 *
 * The phone follows, trains, sees what the people it follows did — and builds (Erik 2026-12-17):
 * programs, workouts and exercises are reached from the Konto sheet's Skapa row on the phone and
 * from the Bygg group (`desktopOnly`, the sidebar) on a computer — the same pages under
 * `/train/build`. The phone's navigation is the bottom bar: five icons, the last of which (Konto)
 * opens a small sheet — `accountMenu()` — instead of navigating (spec
 * `docs/superpowers/specs/2026-11-26-social-feed-design.md` §5.1).
 */
export interface NavLeaf {
  key: string
  label: string
  to: string
  /** `NavLink end` — exact match only (index routes). */
  end?: boolean
  /** The bottom-bar icon (phone). Sidebar links are text. */
  icon?: NavIconName
  /**
   * A bottom-bar tab that opens a sheet with these rows instead of navigating (Konto). It counts
   * as the page you are on when any of the rows' routes is active; `to` is then only a fallback.
   */
  menu?: NavLeaf[]
  /** Other route patterns on which this link also counts as the page you are on (desktop Förmåga on the phone's `/train/abilities`, Flöde on a person's profile). */
  alsoActive?: string[]
}

export interface NavGroup {
  id: 'train' | 'build'
  label: string
  leaves: NavLeaf[]
  /** Shown in the desktop sidebar only — never in the phone Meny sheet. */
  desktopOnly?: boolean
}

/** `t` is the `common` namespace. */
type T = TFunction | ((key: string) => string)

function trainLeaves(t: T, spaceId: string): NavLeaf[] {
  const base = `/o/${spaceId}/train`
  return [
    { key: 'today', label: t('nav.today'), to: base, end: true, icon: 'dumbbell' },
    { key: 'programs', label: t('nav.programs'), to: `${base}/programs`, icon: 'plan' },
    { key: 'favorites', label: t('nav.favorites'), to: `${base}/favorites`, icon: 'star' },
    // a person's profile is reached from Flöde (search, your own picture), so it lights Flöde
    { key: 'feed', label: t('nav.feed'), to: `${base}/feed`, icon: 'feed', alsoActive: [`${base}/people/*`, `${base}/posts/*`] },
    { key: 'history', label: t('nav.history'), to: `${base}/history`, icon: 'chart' },
  ]
}

function buildLeaves(t: T, spaceId: string): NavLeaf[] {
  const base = `/o/${spaceId}/coach`
  const build = `/o/${spaceId}/train/build`
  return [
    { key: 'build-programs', label: t('nav.programs'), to: `${build}/programs` },
    { key: 'build-workouts', label: t('nav.workouts'), to: `${build}/workouts` },
    { key: 'build-exercises', label: t('nav.exercises'), to: `${build}/exercises` },
    // the phone's read-only Förmåga (`/train/abilities`) is the same subject: on a wide screen it lights this link
    { key: 'abilities', label: t('nav.abilities'), to: `${base}/abilities`, alsoActive: [`/o/${spaceId}/train/abilities`] },
    // requirement profiles live on the training side (phone first); on a wide screen they are a Bygg link of their own
    { key: 'profiles', label: t('profiles:title'), to: `/o/${spaceId}/train/profiles` },
    { key: 'api', label: t('nav.api'), to: `${base}/api` },
  ]
}

/** Is this link the page you are on? `to` (exact when `end`), or any of its `alsoActive` patterns. Sidebar and bottom bar both ask this. */
export function isLeafActive(leaf: NavLeaf, pathname: string): boolean {
  return [leaf.to, ...(leaf.alsoActive ?? [])].some((path, i) => matchPath({ path, end: i === 0 ? (leaf.end ?? false) : false }, pathname) !== null)
}

/** The tree for the signed-in account's space. No space yet (first seconds of a new account) → no groups, only the account footer. */
export function buildNavTree(t: T, spaceId: string | null): NavGroup[] {
  if (spaceId === null) return []
  return [
    { id: 'train', label: t('nav.trainSection'), leaves: trainLeaves(t, spaceId) },
    { id: 'build', label: t('nav.buildSection'), leaves: buildLeaves(t, spaceId), desktopOnly: true },
  ]
}

/** Kontoinställningar (`/konto`) — user-scoped, outside the space: a row of the Konto sheet and the desktop sidebar's footer link. */
export function settingsLink(t: T): NavLeaf {
  return { key: 'settings', label: t('nav.settings'), to: '/konto', icon: 'sliders' }
}

/**
 * Koppla din AI (`/o/:id/train/connect`, owner list 2026-12-16 §11) — the same page on the phone
 * (a row of the Konto sheet) and on the computer (the sidebar's footer, above the settings).
 */
export function connectAiLink(t: T, spaceId: string): NavLeaf {
  return { key: 'connect', label: t('nav.connectAi'), to: `/o/${spaceId}/train/connect`, icon: 'link' }
}

/**
 * The phone's Konto sheet: Skapa (the builders, Erik 2026-12-17) · Min profil (your own profile page, the one others see — Erik
 * 2026-12-16; only once the account is known) · Förmåga (editing lives on the desktop's `/coach/abilities` too) ·
 * Kravprofiler (a place of its own, Erik 2026-12-16) · Kontoinställningar · Historik (ERIK,
 * spec §2.1) · Koppla din AI (2026-12-16 §11).
 * No space yet → only the settings.
 */
export function accountMenu(t: T, spaceId: string | null, userId?: string | null): NavLeaf[] {
  if (spaceId === null) return [settingsLink(t)]
  const base = `/o/${spaceId}/train`
  const me: NavLeaf[] = userId ? [{ key: 'me', label: t('nav.myProfile'), to: `${base}/people/${userId}`, icon: 'user' }] : []
  // Skapa (Erik 2026-12-17): building lives on the phone too — the top row, above Min profil.
  const create: NavLeaf = { key: 'build', label: t('nav.create'), to: `${base}/build`, icon: 'plus' }
  return [
    create,
    ...me,
    { key: 'abilities', label: t('nav.abilities'), to: `${base}/abilities`, icon: 'gauge' },
    { key: 'profiles', label: t('nav.profiles'), to: `${base}/profiles`, icon: 'target' },
    settingsLink(t),
    { key: 'history', label: t('nav.history'), to: `${base}/history`, icon: 'chart' },
    connectAiLink(t, spaceId),
  ]
}

/**
 * The phone's bottom bar: Idag · Program · Favoriter · Flöde · Konto — five training icons with
 * their name under them, each a fifth of the screen wide. Konto opens the `accountMenu()` sheet.
 */
export function bottomTabs(t: T, spaceId: string | null, userId?: string | null): NavLeaf[] {
  const account: NavLeaf = { key: 'account', label: t('nav.account'), to: '/konto', icon: 'user', menu: accountMenu(t, spaceId, userId) }
  if (spaceId === null) return [account]
  return [...trainLeaves(t, spaceId).filter((l) => l.key !== 'history'), account]
}
