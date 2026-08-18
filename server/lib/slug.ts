/** URL-safe slug from a display name (organizations, exercises, later workouts/programs). Deterministic; uniqueness (per org) is handled by each create engine with slugSuffix(). */
const FOLD: Record<string, string> = { å: 'a', ä: 'a', ö: 'o', æ: 'ae', ø: 'o', é: 'e', è: 'e', ü: 'u' }
export const SLUG_MAX = 40

/** `fallback` is used when nothing slug-able remains ("---" → 'org' / 'exercise'). */
export function slugify(name: string, fallback = 'org'): string {
  const folded = name
    .toLowerCase()
    .replace(/[åäöæøéèü]/g, (ch) => FOLD[ch] ?? ch)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
  let slug = folded.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (slug.length > SLUG_MAX) slug = slug.slice(0, SLUG_MAX).replace(/-+$/g, '')
  return slug || fallback
}

/** 4 hex chars from crypto — appended on a slug clash ("finsk-sisu-3f9a"). */

export function slugSuffix(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(2))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
