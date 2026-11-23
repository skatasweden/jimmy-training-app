import { describe, it, expect } from 'vitest'
import { bottomTabs, buildNavTree } from './nav-tree'

const t = (k: string) => k

describe('nav-tree (one account = one space)', () => {
  it('one tree for everyone: Träna + Bygg, every leaf inside the space', () => {
    const groups = buildNavTree(t, 's1')
    expect(groups.map((g) => g.id)).toEqual(['train', 'build'])
    expect(groups[0]!.leaves.map((l) => l.key)).toEqual(['today', 'programs', 'favorites', 'history'])
    expect(groups[1]!.leaves.map((l) => l.key)).toEqual(['build-programs', 'build-workouts', 'build-exercises', 'abilities', 'api'])
    for (const g of groups) for (const l of g.leaves) expect(l.to.startsWith('/o/s1/')).toBe(true)
    expect(groups[0]!.leaves[0]).toMatchObject({ to: '/o/s1/train', end: true })
  })

  it('building is desktop-only: the Bygg group is marked and none of it is a bottom-bar tab', () => {
    const groups = buildNavTree(t, 's1')
    expect(groups.find((g) => g.id === 'build')!.desktopOnly).toBe(true)
    expect(bottomTabs(t, 's1').some((l) => l.to.includes('/coach/'))).toBe(false)
  })

  it('the phone bottom bar is five tabs with training icons: Idag · Program · Favoriter · Historik · Konto', () => {
    const tabs = bottomTabs(t, 's1')
    expect(tabs.map((l) => l.key)).toEqual(['today', 'programs', 'favorites', 'history', 'account'])
    expect(tabs.map((l) => l.icon)).toEqual(['dumbbell', 'plan', 'star', 'chart', 'user'])
    expect(tabs.map((l) => l.to)).toEqual(['/o/s1/train', '/o/s1/train/programs', '/o/s1/train/favorites', '/o/s1/train/history', '/konto'])
  })

  it('no space yet: no groups, the bar offers the account page', () => {
    expect(buildNavTree(t, null)).toEqual([])
    expect(bottomTabs(t, null).map((l) => l.to)).toEqual(['/konto'])
  })
})
