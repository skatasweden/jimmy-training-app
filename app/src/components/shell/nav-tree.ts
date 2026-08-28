import type { TFunction } from 'i18next'
import type { MemberRole } from '@/hooks/useOrganizations'

/**
 * THE navigation tree (spec `docs/superpowers/specs/2026-08-23-app-shell-navigation-design.md`).
 * Declared once, rendered three ways — desktop sidebar, mobile bottom bar, mobile Meny sheet —
 * so they can never drift apart. Pure data: no hooks, no JSX.
 */
export interface NavLeaf {
  key: string
  label: string
  to: string
  /** `NavLink end` — exact match only (index routes). */
  end?: boolean
  /** Roles that may see the leaf. Undefined = everyone in the org. */
  roles?: readonly MemberRole[]
}

export interface NavGroup {
  id: 'coach' | 'train'
  label: string
  leaves: NavLeaf[]
  /** Roles that may see the group. Undefined = everyone. */
  roles?: readonly MemberRole[]
}

export type Surface = 'coach' | 'train'

/** Outside `/o/:orgId` the bottom bar shows the nav org's landing surface. */
export function surfaceForRole(role: MemberRole): Surface {
  return role === 'athlete' ? 'train' : 'coach'
}

export interface NavOrgRef { id: string; name: string; role: MemberRole; is_personal?: boolean }

/** Personal spaces drop the member-facing leaves — Atleter/Medlemmar are meaningless alone (spec 2026-08-28 §1.3). */
export interface NavTreeOpts { isPersonal?: boolean }

const COACH_ROLES: readonly MemberRole[] = ['owner', 'coach']

/** `t` is `common` namespace. */
type T = TFunction | ((key: string) => string)

function coachLeaves(t: T, orgId: string): NavLeaf[] {
  const base = `/o/${orgId}/coach`
  return [
    { key: 'home', label: t('nav.home'), to: base, end: true },
    { key: 'exercises', label: t('nav.exercises'), to: `${base}/exercises` },
    { key: 'workouts', label: t('nav.workouts'), to: `${base}/workouts` },
    { key: 'programs', label: t('nav.programs'), to: `${base}/programs` },
    // User-scoped (spec 2026-08-28 §2.2): the explore surface lives outside /o/:orgId.
    { key: 'explore', label: t('nav.explore'), to: '/utforska' },
    { key: 'athletes', label: t('nav.athletes'), to: `${base}/athletes` },
    { key: 'members', label: t('nav.members'), to: `${base}/members` },
    { key: 'api', label: t('nav.api'), to: `${base}/api` },
    { key: 'settings', label: t('nav.settings'), to: `${base}/settings` },
  ]
}

function trainLeaves(t: T, orgId: string): NavLeaf[] {
  const base = `/o/${orgId}/train`
  return [
    { key: 'today', label: t('nav.today'), to: base, end: true },
    { key: 'programs', label: t('nav.programs'), to: `${base}/programs` },
    // User-scoped (spec 2026-08-28 §2.2) — menu/sheet leaf only, never a bottom-bar tab.
    { key: 'explore', label: t('nav.explore'), to: '/utforska' },
    { key: 'favorites', label: t('nav.favorites'), to: `${base}/favorites` },
    { key: 'history', label: t('nav.history'), to: `${base}/history` },
  ]
}

/** The tree for ONE org (the URL's org, or the chrome's nav org outside `/o/:orgId` — see `lib/nav-org.ts`). No org → no groups, only the account footer. */
export function buildNavTree(t: T, orgId: string | null, opts: NavTreeOpts = {}): NavGroup[] {
  if (orgId === null) return []
  const drop = opts.isPersonal ? new Set(['athletes', 'members']) : new Set<string>()
  return [
    { id: 'coach', label: t('nav.coachSection'), roles: COACH_ROLES, leaves: coachLeaves(t, orgId).filter((l) => !drop.has(l.key)) },
    { id: 'train', label: t('nav.trainSection'), leaves: trainLeaves(t, orgId) },
  ]
}

/** Drops groups/leaves the role may not see; a group with no leaves left disappears. */
export function filterNavByRole(groups: NavGroup[], role: MemberRole): NavGroup[] {
  return groups
    .filter((g) => !g.roles || g.roles.includes(role))
    .map((g) => ({ ...g, leaves: g.leaves.filter((l) => !l.roles || l.roles.includes(role)) }))
    .filter((g) => g.leaves.length > 0)
}

/** The 4 bottom-bar tabs of a surface (the 5th, Meny, is added by the bar itself). No org (zero memberships) → Organisationer · Konto. */
export function surfaceTabs(t: T, surface: Surface, orgId: string | null, opts: NavTreeOpts = {}): NavLeaf[] {
  if (orgId === null) {
    return [
      { key: 'orgs', label: t('nav.orgs'), to: '/', end: true },
      { key: 'account', label: t('nav.account'), to: '/konto' },
    ]
  }
  if (surface === 'coach') {
    const all = coachLeaves(t, orgId)
    // A personal space has no athletes — its 4th tab is the explore surface instead.
    const keys = opts.isPersonal ? ['home', 'workouts', 'programs', 'explore'] : ['home', 'athletes', 'workouts', 'programs']
    return keys.map((k) => all.find((l) => l.key === k)!)
  }
  return trainLeaves(t, orgId).filter((l) => l.key !== 'explore')
}
