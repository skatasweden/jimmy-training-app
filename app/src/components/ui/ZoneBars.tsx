/**
 * How hard, at a glance: the five effort zones as five rising bars, filled up to the zone
 * (zone 2 "Lätt" = two bars, zone 4 "Hårt" = four). Decorative — the level word beside it carries
 * the meaning. `currentColor`, so it sits on paper, on a white card and on the green clock alike.
 */
export function ZoneBars({ zone, size = 18, className = '' }: { zone: number; size?: number; className?: string }) {
  return (
    <svg width={(size * 21) / 20} height={size} viewBox="0 0 21 20" aria-hidden="true" className={`shrink-0 ${className}`} data-testid="zone-bars" data-zone={zone}>
      {[1, 2, 3, 4, 5].map((i) => {
        const h = 4 + i * 3.2
        return <rect key={i} x={(i - 1) * 4.5} y={20 - h} width={3} height={h} rx={1.5} fill="currentColor" opacity={i <= zone ? 1 : 0.22} />
      })}
    </svg>
  )
}
