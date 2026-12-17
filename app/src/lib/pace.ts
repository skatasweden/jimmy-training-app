/** A pace typed as "4:10" (or "4.10", or whole minutes "4") → seconds per km. null = not a pace. */
export function parsePace(raw: string): number | null {
  const m = /^(\d{1,2})(?:[:.,](\d{1,2}))?$/.exec(raw.trim())
  if (!m) return null
  const seconds = m[2] === undefined ? 0 : Number(m[2])
  return seconds < 60 ? Number(m[1]) * 60 + seconds : null
}
