import type { TFunction } from 'i18next'
import type { MemberRole } from '@/hooks/useOrganizations'
import { roleLanding } from '@/lib/auth'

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
  id: 'coach' | 'train' | 'orgs'
  label: string
  leaves: NavLeaf[]
  /** Roles that may see the group. Undefined = everyone. */
  roles?: readonly MemberRole[]
}

export type Surface = 'coach' | 'train' | 'none'

export interface NavOrgRef { id: string; name: string; role: MemberRole }

export type NavContext =
  | { orgId: string }
  | { orgId: null; orgs: readonly NavOrgRef[] }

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
    { key: 'favorites', label: t('nav.favorites'), to: `${base}/favorites` },
    { key: 'history', label: t('nav.history'), to: `${base}/history` },
  ]
}

export function buildNavTree(t: T, ctx: NavContext): NavGroup[] {
  if (ctx.orgId === null) {
    return [
      {
        id: 'orgs',
        label: t('nav.orgs'),
        leaves: ctx.orgs.map((o) => ({ key: `org:${o.id}`, label: o.name, to: roleLanding(o.id, o.role) })),
      },
    ]
  }
  return [
    { id: 'coach', label: t('nav.coachSection'), roles: COACH_ROLES, leaves: coachLeaves(t, ctx.orgId) },
    { id: 'train', label: t('nav.trainSection'), leaves: trainLeaves(t, ctx.orgId) },
  ]
}

/** Drops groups/leaves the role may not see; a group with no leaves left disappears. `role === null` = no org → nothing filtered. */
export function filterNavByRole(groups: NavGroup[], role: MemberRole | null): NavGroup[] {
  if (role === null) return groups
  return groups
    .filter((g) => !g.roles || g.roles.includes(role))
    .map((g) => ({ ...g, leaves: g.leaves.filter((l) => !l.roles || l.roles.includes(role)) }))
    .filter((g) => g.leaves.length > 0)
}

/** The 4 bottom-bar tabs of a surface (the 5th, Meny, is added by the bar itself). */
export function surfaceTabs(t: T, surface: Surface, orgId: string | null): NavLeaf[] {
  if (surface === 'coach' && orgId) {
    const all = coachLeaves(t, orgId)
    return ['home', 'athletes', 'workouts', 'programs'].map((k) => all.find((l) => l.key === k)!)
  }
  if (surface === 'train' && orgId) return trainLeaves(t, orgId)
  return [
    { key: 'orgs', label: t('nav.orgs'), to: '/', end: true },
    { key: 'account', label: t('nav.account'), to: '/konto' },
  ]
}
