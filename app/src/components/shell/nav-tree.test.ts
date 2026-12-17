import { describe, it, expect } from 'vitest'
import { accountMenu, bottomTabs, buildNavTree, connectAiLink, settingsLink } from './nav-tree'

const t = (k: string) => k

describe('nav-tree (one account = one space)', () => {
  it('one tree for everyone: Träna (with Flöde, keeping Historik) + Bygg, every leaf inside the space', () => {
    const groups = buildNavTree(t, 's1')
    expect(groups.map((g) => g.id)).toEqual(['train', 'build'])
    expect(groups[0]!.leaves.map((l) => l.key)).toEqual(['today', 'programs', 'favorites', 'feed', 'history'])
    expect(groups[1]!.leaves.map((l) => l.key)).toEqual(['build-programs', 'build-workouts', 'build-exercises', 'abilities', 'profiles', 'api'])
    for (const g of groups) for (const l of g.leaves) expect(l.to.startsWith('/o/s1/')).toBe(true)
    expect(groups[1]!.leaves.find((l) => l.key === 'profiles')).toMatchObject({ to: '/o/s1/train/profiles', label: 'profiles:title' })
    expect(groups[0]!.leaves[0]).toMatchObject({ to: '/o/s1/train', end: true })
    expect(groups[0]!.leaves.find((l) => l.key === 'feed')).toMatchObject({ to: '/o/s1/train/feed', label: 'nav.feed' })
  })

  it('building is desktop-only: the Bygg group is marked and none of it is a bottom-bar tab or a Konto row', () => {
    const groups = buildNavTree(t, 's1')
    expect(groups.find((g) => g.id === 'build')!.desktopOnly).toBe(true)
    expect(bottomTabs(t, 's1').some((l) => l.to.includes('/coach/'))).toBe(false)
    expect(accountMenu(t, 's1').some((l) => l.to.includes('/coach/'))).toBe(false)
  })

  it('the phone bottom bar is five tabs with training icons: Idag · Program · Favoriter · Flöde · Konto', () => {
    const tabs = bottomTabs(t, 's1')
    expect(tabs.map((l) => l.key)).toEqual(['today', 'programs', 'favorites', 'feed', 'account'])
    expect(tabs.map((l) => l.icon)).toEqual(['dumbbell', 'plan', 'star', 'feed', 'user'])
    expect(tabs.map((l) => l.to)).toEqual(['/o/s1/train', '/o/s1/train/programs', '/o/s1/train/favorites', '/o/s1/train/feed', '/konto'])
    expect(tabs.filter((l) => l.menu).map((l) => l.key)).toEqual(['account'])
  })

  it('Konto opens a sheet with exactly Skapa · Förmåga · Kravprofiler · Kontoinställningar · Historik · Koppla din AI', () => {
    const menu = bottomTabs(t, 's1').find((l) => l.key === 'account')!.menu!
    expect(menu).toEqual(accountMenu(t, 's1'))
    expect(menu.map((l) => [l.key, l.label, l.to])).toEqual([
      ['build', 'nav.create', '/o/s1/train/build'],
      ['abilities', 'nav.abilities', '/o/s1/train/abilities'],
      ['profiles', 'nav.profiles', '/o/s1/train/profiles'],
      ['settings', 'nav.settings', '/konto'],
      ['history', 'nav.history', '/o/s1/train/history'],
      ['connect', 'nav.connectAi', '/o/s1/train/connect'],
    ])
    expect(connectAiLink(t, 's1')).toMatchObject({ icon: 'link', to: '/o/s1/train/connect' })
    expect(menu.every((l) => l.icon)).toBe(true)
    expect(settingsLink(t)).toMatchObject({ label: 'nav.settings', to: '/konto' })
  })

  it('with the account known, Skapa comes first (building on the phone, 2026-12-17), then Min profil', () => {
    const menu = bottomTabs(t, 's1', 'u1').find((l) => l.key === 'account')!.menu!
    expect(menu[0]).toMatchObject({ key: 'build', label: 'nav.create', to: '/o/s1/train/build', icon: 'plus' })
    expect(menu[1]).toMatchObject({ key: 'me', label: 'nav.myProfile', to: '/o/s1/train/people/u1', icon: 'user' })
    expect(menu.slice(2).map((l) => l.key)).toEqual(['abilities', 'profiles', 'settings', 'history', 'connect'])
  })

  it('no space yet: no groups, the bar offers Konto with only the settings', () => {
    expect(buildNavTree(t, null)).toEqual([])
    const tabs = bottomTabs(t, null)
    expect(tabs.map((l) => l.key)).toEqual(['account'])
    expect(tabs[0]!.menu!.map((l) => l.to)).toEqual(['/konto'])
  })
})
