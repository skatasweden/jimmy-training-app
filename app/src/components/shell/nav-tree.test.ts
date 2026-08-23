import { describe, it, expect } from 'vitest'
import { buildNavTree, filterNavByRole, surfaceTabs } from './nav-tree'

const t = (key: string) => key

describe('nav-tree', () => {
  it('org mode: coach/owner get both groups, every leaf is org-scoped', () => {
    const groups = filterNavByRole(buildNavTree(t, { orgId: 'o1' }), 'coach')
    expect(groups.map((g) => g.id)).toEqual(['coach', 'train'])
    const coach = groups[0]!
    expect(coach.leaves.map((l) => l.key)).toEqual(['home', 'exercises', 'workouts', 'programs', 'athletes', 'members', 'api', 'settings'])
    expect(coach.leaves[0]!.to).toBe('/o/o1/coach')
    expect(coach.leaves[0]!.end).toBe(true)
    expect(groups[1]!.leaves.map((l) => l.to)).toEqual(['/o/o1/train', '/o/o1/train/programs', '/o/o1/train/favorites', '/o/o1/train/history'])
  })

  it('org mode: an athlete gets only the train group (coach group removed entirely)', () => {
    const groups = filterNavByRole(buildNavTree(t, { orgId: 'o1' }), 'athlete')
    expect(groups.map((g) => g.id)).toEqual(['train'])
  })

  it('owner sees the same as coach', () => {
    expect(filterNavByRole(buildNavTree(t, { orgId: 'o1' }), 'owner').map((g) => g.id)).toEqual(['coach', 'train'])
  })

  it('no-org mode: one "orgs" group with a leaf per membership at its role landing', () => {
    const groups = buildNavTree(t, {
      orgId: null,
      orgs: [
        { id: 'a', name: 'Alpha', role: 'owner' },
        { id: 'b', name: 'Beta', role: 'athlete' },
      ],
    })
    expect(groups.map((g) => g.id)).toEqual(['orgs'])
    expect(groups[0]!.leaves.map((l) => [l.label, l.to])).toEqual([
      ['Alpha', '/o/a/coach'],
      ['Beta', '/o/b/train'],
    ])
    // No role filtering applies outside an org: nothing is dropped.
    expect(filterNavByRole(groups, null)).toEqual(groups)
  })

  it('surface tabs: 4 per surface, org-scoped, and the no-org pair', () => {
    expect(surfaceTabs(t, 'coach', 'o1').map((l) => l.to)).toEqual(['/o/o1/coach', '/o/o1/coach/athletes', '/o/o1/coach/workouts', '/o/o1/coach/programs'])
    expect(surfaceTabs(t, 'train', 'o1').map((l) => l.to)).toEqual(['/o/o1/train', '/o/o1/train/programs', '/o/o1/train/favorites', '/o/o1/train/history'])
    expect(surfaceTabs(t, 'none', null).map((l) => l.to)).toEqual(['/', '/konto'])
  })
})
