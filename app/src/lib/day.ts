/**
 * `YYYY-MM-DD` of the device's own calendar day — the day a person means by "today". Never
 * `toISOString().slice(0, 10)`: that is the UTC day, so a value saved at 00:30 Swedish time would
 * be dated yesterday. Used for `measured_on` on every in-app ability save.
 */
export function localDay(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
