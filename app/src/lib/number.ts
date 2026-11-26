/** A number the way it is typed here: "62,5" in Swedish, "62.5" in English; no thousands separator. */
export function formatNumber(n: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2, useGrouping: false }).format(n)
}

/**
 * A number to read, not to type: grouped the way the language writes it — "5 040" in Swedish (the
 * no-break space Intl gives, so "5 040 kg" never breaks across lines), "5,040" in English.
 */
export function formatTotal(n: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(n)
}
