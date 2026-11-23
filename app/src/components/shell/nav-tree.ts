import type { TFunction } from 'i18next'
import type { NavIconName } from './icons'

/**
 * THE navigation tree (spec `docs/superpowers/specs/2026-11-22-one-space-open-api-design.md`
 * §4.2). One account = one space, so there is ONE tree for everyone — no roles, no surfaces.
 * Declared once, rendered three ways — desktop sidebar, phone bottom bar, phone Meny sheet — so
 * they can never drift apart. Pure data: no hooks, no JSX.
 *
 * The phone only trains: follow a program, stop following, do the workout. Building (programs,
 * workouts, exercises, your abilities, the API key) is `desktopOnly` and never rendered below `lg`. The phone's
 * whole navigation is the bottom bar: five icons, no menu behind them.
 */
export interface NavLeaf {
  key: string
  label: string
  to: string
  /** `NavLink end` — exact match only (index routes). */
  end?: boolean
  /** The bottom-bar icon (phone). Sidebar links are text. */
  icon?: NavIconName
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
    { key: 'history', label: t('nav.history'), to: `${base}/history`, icon: 'chart' },
  ]
}

function buildLeaves(t: T, spaceId: string): NavLeaf[] {
  const base = `/o/${spaceId}/coach`
  return [
    { key: 'build-programs', label: t('nav.programs'), to: `${base}/programs` },
    { key: 'build-workouts', label: t('nav.workouts'), to: `${base}/workouts` },
    { key: 'build-exercises', label: t('nav.exercises'), to: `${base}/exercises` },
    { key: 'abilities', label: t('nav.abilities'), to: `${base}/abilities` },
    { key: 'api', label: t('nav.api'), to: `${base}/api` },
  ]
}

/** The tree for the signed-in account's space. No space yet (first seconds of a new account) → no groups, only the account footer. */
export function buildNavTree(t: T, spaceId: string | null): NavGroup[] {
  if (spaceId === null) return []
  return [
    { id: 'train', label: t('nav.trainSection'), leaves: trainLeaves(t, spaceId) },
    { id: 'build', label: t('nav.buildSection'), leaves: buildLeaves(t, spaceId), desktopOnly: true },
  ]
}

/**
 * The phone's bottom bar: Idag · Program · Favoriter · Historik · Konto — five training icons
 * with their name under them, each a fifth of the screen wide. Konto is where the account, the install note and Logga ut live, so
 * there is no menu sheet.
 */
export function bottomTabs(t: T, spaceId: string | null): NavLeaf[] {
  const account: NavLeaf = { key: 'account', label: t('nav.account'), to: '/konto', icon: 'user' }
  if (spaceId === null) return [account]
  return [...trainLeaves(t, spaceId), account]
}
