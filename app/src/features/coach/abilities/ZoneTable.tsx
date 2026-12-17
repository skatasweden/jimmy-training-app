import { useTranslation } from 'react-i18next'
import { LIST_CARD, LIST_ROW_PAD, QUIET_SMALL } from '@/components/soft/soft'
import { ZoneBars } from '@/components/ui/ZoneBars'
import { formatClock } from '@/lib/coach'
import type { Range } from '@/hooks/useSessions'
import type { ZoneRow } from '@/hooks/useAbilities'

const H2 = 'font-display text-[1.35rem] leading-[1.15] text-ink'
const META = 'font-mono text-[0.8rem] tracking-[0.02em] text-faint'
const range = (r: Range | null, one: (n: number) => string = String) => (r ? `${one(r.min)}–${one(r.max)}` : null)

/**
 * The five zones in the person's own units. A unit the person has no ability for is a dash. Also
 * the phone's read-only view: `stacked` keeps the one-zone-per-row list at every width (its column
 * is 520px — too narrow for the table), `emptyText` says where to fill the numbers in.
 */
export function ZoneTable({ zones, emptyText, stacked = false, onEdit }: { zones: ZoneRow[]; emptyText?: string; stacked?: boolean; onEdit?: (z: ZoneRow) => void }) {
  const { t } = useTranslation(['abilities', 'workouts'])
  const none = zones.every((z) => !z.bpm && !z.watts && !z.pace_s_per_km)
  /** "egen" after a range the person set by hand. */
  const mark = (own: boolean | undefined) => (own ? <span className="ml-1.5 whitespace-nowrap align-middle text-[0.7rem] font-medium uppercase tracking-[0.06em] text-accent">{t('abilities:zones.ownMark')}</span> : null)
  const cell = (text: string | null, own?: boolean) => (text
    ? <span className="text-ink"><span className="whitespace-nowrap">{text}</span>{mark(own)}</span>
    : <span className="text-faint">—</span>)
  // `.eyebrow` is inline-block, so it sits in a span — a th must stay a table cell. A head may wrap
  // ("PULS (SLAG/MIN)" is wider than its column on a narrow desktop) and sits on the bottom line.
  const th = (text: string, first = false) => <th scope="col" className={`pb-3 pr-4 text-left align-bottom font-normal ${first ? 'w-[32%]' : ''}`}><span className="eyebrow eyebrow--faint">{text}</span></th>
  return (
    <section aria-labelledby="abilities-zones">
      <h2 id="abilities-zones" className={`mb-5 ${H2}`}>{t('abilities:zones.title')}</h2>
      {/* below md the columns stack: one zone per row, its numbers under its name (dashboard rule: tables collapse) */}
      <ul className={`${LIST_CARD} tabular-nums ${stacked ? '' : 'md:hidden'}`} data-testid="zone-list">
        {zones.map((z) => {
          const body = (
            <>
              <p className="flex items-center gap-3">
                <ZoneBars zone={z.zone} className="text-accent" />
                <span className="font-display text-[1.1rem] leading-[1.15] text-ink">{t(`workouts:zone.${z.level}`)}</span>
                <span className={META}>{t('abilities:zones.zoneN', { n: z.zone })}</span>
              </p>
              <dl className="m-0 mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-[0.95rem]">
                {/* "PULS (SLAG/MIN)" wraps at 320 px next to "WATT", so the list says "PULS" and puts the unit after the value */}
                {([['bpmShort', range(z.bpm), t('abilities:zones.bpmUnit'), z.own?.bpm], ['watts', range(z.watts), null, z.own?.watts], ['pace', range(z.pace_s_per_km, formatClock), null, z.own?.pace_s_per_km], ['rpe', range(z.rpe), null, false]] as const).map(([k, text, unit, own]) => (
                  <div key={k} className="flex flex-col justify-end">
                    <dt className="eyebrow eyebrow--faint mb-1 block">{t(`abilities:zones.${k}`)}</dt>
                    <dd className="m-0">{cell(text)}{text && unit ? <span className="whitespace-nowrap text-[0.8rem] text-faint"> {unit}</span> : null}{text ? mark(own) : null}</dd>
                  </div>
                ))}
              </dl>
            </>
          )
          return (
            <li key={z.zone}>
              {onEdit ? (
                <button type="button" aria-haspopup="dialog" onClick={() => onEdit(z)} data-testid={`zone-edit-${z.zone}`}
                  aria-label={t('abilities:zones.editZone', { n: z.zone })}
                  className={`block w-full cursor-pointer ${LIST_ROW_PAD} py-4 text-left [touch-action:manipulation] active:bg-paper-2`}>
                  {body}
                </button>
              ) : <div className={`${LIST_ROW_PAD} py-4`}>{body}</div>}
            </li>
          )
        })}
      </ul>
      {stacked ? null : (
        <div className="hidden md:block">
          <table className="w-full table-fixed border-collapse tabular-nums" data-testid="zone-table">
            <thead>
              <tr className="border-b border-line">
                {th(t('abilities:zones.zone'), true)}
                {th(t('abilities:zones.bpm'))}
                {th(t('abilities:zones.watts'))}
                {th(t('abilities:zones.pace'))}
                {th(t('abilities:zones.rpe'))}
                {onEdit ? <th scope="col" className="w-[96px] pb-3"><span className="sr-only">{t('abilities:zones.edit')}</span></th> : null}
              </tr>
            </thead>
            <tbody>
              {zones.map((z) => (
                <tr key={z.zone} className="border-b border-line" data-testid={`zone-row-${z.zone}`}>
                  <th scope="row" className="py-4 pr-4 text-left font-normal">
                    <span className="flex items-center gap-3">
                      <ZoneBars zone={z.zone} className="text-accent" />
                      <span className="font-display text-[1.1rem] leading-[1.15] text-ink">{t(`workouts:zone.${z.level}`)}</span>
                      <span className={META}>{t('abilities:zones.zoneN', { n: z.zone })}</span>
                    </span>
                  </th>
                  <td className="py-4 pr-4 text-[0.95rem]">{cell(range(z.bpm), z.own?.bpm)}</td>
                  <td className="py-4 pr-4 text-[0.95rem]">{cell(range(z.watts), z.own?.watts)}</td>
                  <td className="py-4 pr-4 text-[0.95rem]">{cell(range(z.pace_s_per_km, formatClock), z.own?.pace_s_per_km)}</td>
                  <td className="py-4 text-[0.95rem] text-muted">{range(z.rpe)}</td>
                  {onEdit ? (
                    <td className="py-4 text-right">
                      <button type="button" aria-haspopup="dialog" onClick={() => onEdit(z)} className={QUIET_SMALL} aria-label={t('abilities:zones.editZone', { n: z.zone })}>{t('abilities:zones.edit')}</button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {none ? <p className="mt-4 max-w-[60ch] text-[0.9rem] leading-[1.6] text-muted">{emptyText ?? t('abilities:zones.empty')}</p> : null}
      {onEdit ? <p className="mt-3 max-w-[60ch] text-[0.85rem] leading-[1.5] text-muted">{t('abilities:zones.ownHint')}</p> : null}
    </section>
  )
}
