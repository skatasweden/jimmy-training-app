import type { Equipment, Exercise, LoadType, MovementPattern } from '@/hooks/useExercises'

/** What the gallery is narrowed to. Every filter is applied in the browser over the ONE list — typing or tapping a filter never calls the server. */
export interface GalleryFilter {
  q: string
  movement: MovementPattern | null
  load: LoadType | null
  equipment: Equipment | null
  video: 'present' | 'missing' | null
}

export const NO_FILTER: GalleryFilter = { q: '', movement: null, load: null, equipment: null, video: null }

/** Lowercase, without accents — "armhävning" is found by "armhavning" too. */
export function fold(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
}

/** Every name the exercise has in every language, and its slug. */
function haystack(ex: Exercise): string {
  return fold([ex.name, ex.slug, ex.name_en ?? '', ...Object.values(ex.translations ?? {}).map((t) => t.name)].join(' '))
}

export function hasVideo(ex: Pick<Exercise, 'media' | 'video_url'>): boolean {
  return !!ex.media?.video || !!ex.video_url
}

/** The exercises that match, in the list's own order. Each word of the search must be found. */
export function filterExercises(all: readonly Exercise[], f: GalleryFilter): Exercise[] {
  const words = fold(f.q.trim()).split(/\s+/).filter(Boolean)
  return all.filter((ex) => {
    if (f.movement && ex.movement_pattern !== f.movement) return false
    if (f.load && ex.load_type !== f.load) return false
    if (f.equipment && !ex.equipment.includes(f.equipment)) return false
    if (f.video === 'present' && !hasVideo(ex)) return false
    if (f.video === 'missing' && hasVideo(ex)) return false
    if (words.length) {
      const h = haystack(ex)
      if (!words.every((w) => h.includes(w))) return false
    }
    return true
  })
}

/**
 * The hits in the order Enter should take them: an exact name (any language) first, then names that
 * start with the search, then the rest — each group in the list's own order. Typing "Knäböj" and
 * pressing Enter adds Knäböj, never "Gobletknäböj" that sorts before it.
 */
export function rankByName(hits: readonly Exercise[], q: string): Exercise[] {
  const n = fold(q.trim())
  if (!n) return [...hits]
  const names = (ex: Exercise) => [ex.name, ex.name_en ?? '', ...Object.values(ex.translations ?? {}).map((t) => t.name)].filter(Boolean).map(fold)
  const rank = (ex: Exercise) => { const ns = names(ex); return ns.includes(n) ? 0 : ns.some((x) => x.startsWith(n)) ? 1 : 2 }
  return hits.map((ex, i) => ({ ex, i, r: rank(ex) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.ex)
}

/** How many of the filters in the filter sheet are on (the movement row and the search show themselves). */
export function sheetFilterCount(f: GalleryFilter): number {
  return [f.load, f.equipment, f.video].filter(Boolean).length
}

/** An exact name match (any language) — then "Skapa" is not offered: the exercise exists. */
export function hasExactName(all: readonly Exercise[], q: string): boolean {
  const n = fold(q.trim())
  if (!n) return false
  return all.some((ex) => fold(ex.name) === n || Object.values(ex.translations ?? {}).some((t) => fold(t.name) === n))
}

/**
 * "Hitta liknande" (spec 2026-12-18 §6.3.2): every other exercise with the same movement pattern,
 * ranked by the muscles it shares with `target` — 2 points for a muscle that is primary for both,
 * 1 for any other shared muscle (a muscle counts once; primary wins) — then by name. A target without
 * muscles ranks by name alone.
 */
export function similarTo(target: Exercise, all: readonly Exercise[]): Exercise[] {
  const primary = new Set(target.primary_muscles)
  const any = new Set([...target.primary_muscles, ...target.secondary_muscles])
  const score = (ex: Exercise) => {
    let n = 0
    const own = new Set(ex.primary_muscles)
    for (const m of new Set([...ex.primary_muscles, ...ex.secondary_muscles])) {
      if (own.has(m) && primary.has(m)) n += 2 // primary for both
      else if (any.has(m)) n += 1 // shared, as a secondary on one side
    }
    return n
  }
  return all
    .filter((ex) => ex.id !== target.id && ex.movement_pattern === target.movement_pattern)
    .map((ex) => ({ ex, s: score(ex) }))
    .sort((a, b) => b.s - a.s || a.ex.name.localeCompare(b.ex.name, 'sv'))
    .map((x) => x.ex)
}
