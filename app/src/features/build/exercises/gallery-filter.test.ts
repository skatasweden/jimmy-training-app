import { describe, expect, it } from 'vitest'
import type { Exercise } from '@/hooks/useExercises'
import { filterExercises, hasExactName, NO_FILTER, rankByName, sheetFilterCount, similarTo } from './gallery-filter'

const ex = (over: Partial<Exercise>): Exercise => ({
  id: over.id ?? 'x', org_id: null, slug: over.slug ?? 'x', name: over.name ?? 'X', name_en: null, translations: over.translations ?? {},
  description: null, movement_pattern: over.movement_pattern ?? 'other', primary_muscles: over.primary_muscles ?? [], secondary_muscles: over.secondary_muscles ?? [],
  equipment: over.equipment ?? [], load_type: over.load_type ?? 'weight', video_url: over.video_url ?? null,
  media: over.media ?? { image: null, video: null }, code: null, created_by: null, created_at: '', updated_at: '',
})

const video = { mime: 'video/mp4', size_bytes: 1 }
const all = [
  ex({ id: 'a', name: 'Armhävningar', slug: 'armhavningar', movement_pattern: 'push_h', load_type: 'bodyweight', equipment: ['bodyweight'], translations: { en: { name: 'Push-ups' } }, media: { image: null, video } }),
  ex({ id: 'b', name: 'Knäböj', slug: 'knaboj', movement_pattern: 'squat', equipment: ['barbell'] }),
  ex({ id: 'c', name: 'Kettlebellsving', slug: 'kettlebellsving', movement_pattern: 'hinge', equipment: ['kettlebell'], video_url: 'https://x' }),
]

describe('the gallery filter (all in the browser, over the one list)', () => {
  it('no filter keeps the list and its order', () => {
    expect(filterExercises(all, NO_FILTER).map((e) => e.id)).toEqual(['a', 'b', 'c'])
  })

  it('search finds any language, ignores accents and case, and needs every word', () => {
    expect(filterExercises(all, { ...NO_FILTER, q: 'push' }).map((e) => e.id)).toEqual(['a'])
    expect(filterExercises(all, { ...NO_FILTER, q: 'ARMHAV' }).map((e) => e.id)).toEqual(['a'])
    expect(filterExercises(all, { ...NO_FILTER, q: 'knä' }).map((e) => e.id)).toEqual(['b'])
    expect(filterExercises(all, { ...NO_FILTER, q: 'kettle sving' }).map((e) => e.id)).toEqual(['c'])
    expect(filterExercises(all, { ...NO_FILTER, q: 'kettle press' })).toEqual([])
  })

  it('movement, load, equipment and video narrow it together', () => {
    expect(filterExercises(all, { ...NO_FILTER, movement: 'squat' }).map((e) => e.id)).toEqual(['b'])
    expect(filterExercises(all, { ...NO_FILTER, load: 'bodyweight' }).map((e) => e.id)).toEqual(['a'])
    expect(filterExercises(all, { ...NO_FILTER, equipment: 'kettlebell' }).map((e) => e.id)).toEqual(['c'])
    expect(filterExercises(all, { ...NO_FILTER, video: 'present' }).map((e) => e.id)).toEqual(['a', 'c'])
    expect(filterExercises(all, { ...NO_FILTER, video: 'missing' }).map((e) => e.id)).toEqual(['b'])
    expect(filterExercises(all, { ...NO_FILTER, video: 'present', movement: 'hinge' }).map((e) => e.id)).toEqual(['c'])
    expect(sheetFilterCount({ ...NO_FILTER, load: 'weight', video: 'missing', movement: 'squat' })).toBe(2)
  })

  it('"Skapa" is not offered for a name that exists in any language', () => {
    expect(hasExactName(all, 'push-ups')).toBe(true)
    expect(hasExactName(all, ' Knaboj ')).toBe(true)
    expect(hasExactName(all, 'knä')).toBe(false)
    expect(hasExactName(all, '')).toBe(false)
  })

  it('similarTo: same movement only, itself excluded, ranked by shared primary (2) over secondary (1) muscles, then by name', () => {
    const target = ex({ id: 't', name: 'Knäböj', movement_pattern: 'squat', primary_muscles: ['quads', 'glutes'], secondary_muscles: ['core'] })
    const pool = [
      target,
      ex({ id: 'p1', name: 'Utfall', movement_pattern: 'squat', secondary_muscles: ['quads'] }), // 1
      ex({ id: 'p2', name: 'Frontböj', movement_pattern: 'squat', primary_muscles: ['quads', 'glutes'] }), // 4
      ex({ id: 'p3', name: 'Bulgarisk', movement_pattern: 'squat', primary_muscles: ['glutes'], secondary_muscles: ['glutes', 'core'] }), // 2 + 1 (glutes once, primary wins)
      ex({ id: 'p4', name: 'Benpress', movement_pattern: 'squat' }), // 0
      ex({ id: 'p5', name: 'Marklyft', movement_pattern: 'hinge', primary_muscles: ['quads', 'glutes'] }), // other pattern
      ex({ id: 'p6', name: 'Arton', movement_pattern: 'squat' }), // 0, sorts before Benpress
    ]
    expect(similarTo(target, pool).map((e) => e.id)).toEqual(['p2', 'p3', 'p1', 'p6', 'p4'])
  })

  it('similarTo: a target without muscles falls back to the movement pattern, by name', () => {
    const target = ex({ id: 't', name: 'Knäböj', movement_pattern: 'squat' })
    const pool = [ex({ id: 'b', name: 'Ö-böj', movement_pattern: 'squat', primary_muscles: ['quads'] }), ex({ id: 'a', name: 'Allböj', movement_pattern: 'squat' }), ex({ id: 'c', name: 'Rodd', movement_pattern: 'pull_h' })]
    expect(similarTo(target, pool).map((e) => e.id)).toEqual(['a', 'b'])
  })

  it('rankByName: the exact name first (any language, no accents), then names that start with the search, else the list order', () => {
    const pool = [ex({ id: 'g', name: 'Gobletknäböj' }), ex({ id: 'f', name: 'Frontböj' }), ex({ id: 'k', name: 'Knäböj' }), ex({ id: 'b', name: 'Knäböj (back)' })]
    expect(rankByName(pool, 'knaboj').map((e) => e.id)).toEqual(['k', 'b', 'g', 'f'])
    expect(rankByName(pool, 'böj').map((e) => e.id)).toEqual(['g', 'f', 'k', 'b'])
    expect(rankByName(pool, '').map((e) => e.id)).toEqual(['g', 'f', 'k', 'b'])
    expect(rankByName([ex({ id: 'p', name: 'Armhävningar' }), ex({ id: 'q', name: 'Push press', translations: {} }), ex({ id: 'a', name: 'Armhävning', translations: { en: { name: 'Push-ups' } } })], 'push-ups').map((e) => e.id)).toEqual(['a', 'p', 'q'])
  })
})
