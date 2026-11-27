import { useTranslation } from 'react-i18next'
import type { RatingSummary } from '@/hooks/useExplore'

/** The star of the product (the Favoriter star), on the same 24 grid. */
const STAR = 'm12 3.4 2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6-4.4-4.2 6-.8L12 3.4Z'

function Row({ size, solid }: { size: number; solid: boolean }) {
  return (
    <span className="flex shrink-0">
      {[0, 1, 2, 3, 4].map((i) => (
        <svg key={i} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
          <path d={STAR} fill={solid ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.75} strokeLinejoin="round" />
        </svg>
      ))}
    </span>
  )
}

/**
 * Five stars filled to `value` (0–5, a part of a star too: 4.6 fills 4 and 60 % of the fifth) —
 * the outline row in faint ink with the solid row clipped over it in the one green. Decorative:
 * the text beside it says the number.
 */
export function Stars({ value, size = 16 }: { value: number; size?: number }) {
  const pct = Math.max(0, Math.min(100, (value / 5) * 100))
  return (
    <span aria-hidden="true" className="relative inline-flex shrink-0 text-line" data-testid="stars">
      <Row size={size} solid={false} />
      <span className="absolute inset-y-0 left-0 overflow-hidden text-accent" style={{ width: `${pct}%` }}>
        <Row size={size} solid />
      </span>
    </span>
  )
}

/** "4,6" in the reader's language — one decimal, always. */
export function formatAverage(average: number, lang: string): string {
  return average.toLocaleString(lang === 'sv' ? 'sv-SE' : 'en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
}

/** The rating line of a program: ★★★★☆ 4,6 · 12 betyg — or "Inga betyg än". */
export function RatingLine({ rating, className = '' }: { rating: RatingSummary; className?: string }) {
  const { t, i18n } = useTranslation('explore')
  if (!rating.count || rating.average === null) {
    return <span className={`text-[0.85rem] text-muted ${className}`}>{t('rating.none')}</span>
  }
  const avg = formatAverage(rating.average, i18n.language)
  return (
    <span className={`inline-flex items-center gap-1.5 text-[0.88rem] ${className}`} aria-label={t('rating.aria', { average: avg, count: rating.count })}>
      <Stars value={rating.average} size={15} />
      <span aria-hidden="true" className="font-semibold text-ink">{avg}</span>
      <span aria-hidden="true" className="text-muted">· {t('rating.count', { count: rating.count })}</span>
    </span>
  )
}
