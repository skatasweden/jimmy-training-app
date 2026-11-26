/**
 * "5 min" / "3 tim" / "2 d" / "1 v" — how long ago something happened (notifications, posts,
 * comments), in the reader's language, in one short form for every unit (Instagram's shape). We do
 * not use `Intl.RelativeTimeFormat` here: CLDR's Swedish short data mixes "sen" and "sedan" between
 * units, which reads as two styles side by side. Under a minute is "nu" / "now"; older than four
 * weeks is the date.
 */
type Unit = 'minute' | 'hour' | 'day' | 'week'

const UNITS: Array<[Unit, number]> = [
  ['minute', 60],
  ['hour', 60 * 60],
  ['day', 24 * 60 * 60],
  ['week', 7 * 24 * 60 * 60],
]

const WORDS: Record<'sv' | 'en', { now: string } & Record<Unit, string>> = {
  sv: { now: 'nu', minute: 'min', hour: 'tim', day: 'd', week: 'v' },
  en: { now: 'now', minute: 'min', hour: 'h', day: 'd', week: 'w' },
}

export function timeAgo(iso: string, lang: string, now: number = Date.now()): string {
  const key = lang === 'en' ? 'en' : 'sv'
  const words = WORDS[key]
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
  if (seconds < 60) return words.now
  if (seconds >= 28 * 24 * 60 * 60) {
    const locale = key === 'en' ? 'en-GB' : 'sv-SE'
    return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso))
  }
  let unit: Unit = 'minute'
  let size = 60
  for (const [u, s] of UNITS) if (seconds >= s) { unit = u; size = s }
  return `${Math.floor(seconds / size)} ${words[unit]}`
}
