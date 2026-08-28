import { describe, it, expect } from 'vitest'
import { buildNavTree, filterNavByRole, surfaceForRole, surfaceTabs } from './nav-tree'

const t = (key: string) => key

describe('nav-tree', () => {
  it('org mode: coach/owner get both groups, every leaf is org-scoped', () => {
    const groups = filterNavByRole(buildNavTree(t, 'o1'), 'coach')
    expect(groups.map((g) => g.id)).toEqual(['coach', 'train'])
    const coach = groups[0]!
    expect(coach.leaves.map((l) => l.key)).toEqual(['home', 'exercises', 'workouts', 'programs', 'explore', 'athletes', 'members', 'api', 'settings'])
    expect(coach.leaves[0]!.to).toBe('/o/o1/coach')
    expect(coach.leaves[0]!.end).toBe(true)
    expect(coach.leaves.find((l) => l.key === 'explore')!.to).toBe('/utforska')
    expect(groups[1]!.leaves.map((l) => l.to)).toEqual(['/o/o1/train', '/o/o1/train/programs', '/utforska', '/o/o1/train/favorites', '/o/o1/train/history'])
  })

  it('org mode: an athlete gets only the train group (coach group removed entirely)', () => {
    const groups = filterNavByRole(buildNavTree(t, 'o1'), 'athlete')
    expect(groups.map((g) => g.id)).toEqual(['train'])
  })

  it('owner sees the same as coach', () => {
    expect(filterNavByRole(buildNavTree(t, 'o1'), 'owner').map((g) => g.id)).toEqual(['coach', 'train'])
  })

  it('no org (zero memberships): no groups at all', () => {
    expect(buildNavTree(t, null)).toEqual([])
  })

  it('surfaceForRole: athlete → train, owner/coach → coach', () => {
    expect(surfaceForRole('athlete')).toBe('train')
    expect(surfaceForRole('coach')).toBe('coach')
    expect(surfaceForRole('owner')).toBe('coach')
  })

  it('surface tabs: 4 per surface, org-scoped, and the no-org pair', () => {
    expect(surfaceTabs(t, 'coach', 'o1').map((l) => l.to)).toEqual(['/o/o1/coach', '/o/o1/coach/athletes', '/o/o1/coach/workouts', '/o/o1/coach/programs'])
    expect(surfaceTabs(t, 'train', 'o1').map((l) => l.to)).toEqual(['/o/o1/train', '/o/o1/train/programs', '/o/o1/train/favorites', '/o/o1/train/history'])
    expect(surfaceTabs(t, 'coach', null).map((l) => l.to)).toEqual(['/', '/konto'])
  })

  it('a personal org hides Atleter and Medlemmar and swaps the athletes tab for explore', () => {
    const groups = filterNavByRole(buildNavTree(t, 'o1', { isPersonal: true }), 'owner')
    const coach = groups.find((g) => g.id === 'coach')!
    expect(coach.leaves.map((l) => l.key)).toEqual(['home', 'exercises', 'workouts', 'programs', 'explore', 'api', 'settings'])
    const tabs = surfaceTabs(t, 'coach', 'o1', { isPersonal: true })
    expect(tabs.map((l) => l.key)).toEqual(['home', 'workouts', 'programs', 'explore'])
  })

  it('the train bottom bar keeps its 4 org tabs (explore stays a menu leaf)', () => {
    expect(surfaceTabs(t, 'train', 'o1').map((l) => l.key)).toEqual(['today', 'programs', 'favorites', 'history'])
  })
})
