/** A number the way it is typed here: "62,5" in Swedish, "62.5" in English; no thousands separator. */
export function formatNumber(n: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2, useGrouping: false }).format(n)
}
