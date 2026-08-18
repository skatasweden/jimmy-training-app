/** URL-safe org slug from a display name. Deterministic; uniqueness is handled by create.ts. */
const FOLD: Record<string, string> = { å: 'a', ä: 'a', ö: 'o', æ: 'ae', ø: 'o', é: 'e', è: 'e', ü: 'u' }
export const SLUG_MAX = 40

const COMBINING_MARKS = new RegExp('[̀-ͯ]', 'g')

export function slugify(name: string): string {
  const folded = name
    .toLowerCase()
    .replace(/[åäöæøéèü]/g, (ch) => FOLD[ch] ?? ch)
    .normalize('NFKD')
    .replace(COMBINING_MARKS, '')
  let slug = folded.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (slug.length > SLUG_MAX) slug = slug.slice(0, SLUG_MAX).replace(/-+$/g, '')
  return slug || 'org'
}

/** 4 hex chars from crypto — appended on a slug clash ("finsk-sisu-3f9a"). */
export function slugSuffix(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(2))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
