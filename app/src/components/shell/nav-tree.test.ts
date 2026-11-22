import { describe, it, expect } from 'vitest'
import { bottomTabs, buildNavTree, phoneGroups } from './nav-tree'

const t = (k: string) => k

describe('nav-tree (one account = one space)', () => {
  it('one tree for everyone: Träna + Bygg, every leaf inside the space', () => {
    const groups = buildNavTree(t, 's1')
    expect(groups.map((g) => g.id)).toEqual(['train', 'build'])
    expect(groups[0]!.leaves.map((l) => l.key)).toEqual(['today', 'programs', 'favorites', 'history'])
    expect(groups[1]!.leaves.map((l) => l.key)).toEqual(['build-programs', 'build-workouts', 'build-exercises', 'api'])
    for (const g of groups) for (const l of g.leaves) expect(l.to.startsWith('/o/s1/')).toBe(true)
    expect(groups[0]!.leaves[0]).toMatchObject({ to: '/o/s1/train', end: true })
  })

  it('building is desktop-only: the phone sheet shows the training group alone', () => {
    const groups = buildNavTree(t, 's1')
    expect(groups.find((g) => g.id === 'build')!.desktopOnly).toBe(true)
    expect(phoneGroups(groups).map((g) => g.id)).toEqual(['train'])
  })

  it('the phone bottom bar is Idag · Program · Historik', () => {
    expect(bottomTabs(t, 's1').map((l) => l.key)).toEqual(['today', 'programs', 'history'])
    expect(bottomTabs(t, 's1').map((l) => l.to)).toEqual(['/o/s1/train', '/o/s1/train/programs', '/o/s1/train/history'])
  })

  it('no space yet: no groups, the bar offers the account page', () => {
    expect(buildNavTree(t, null)).toEqual([])
    expect(bottomTabs(t, null).map((l) => l.to)).toEqual(['/konto'])
  })
})
