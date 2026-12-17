import { useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { apiErrorText } from '@/lib/api-errors'
import { formatClock } from '@/lib/coach'
import { parsePace } from '@/lib/pace'
import { parseNum } from '@/lib/session'
import {
  useResetOwnZone, useSetOwnZone, ZONE_MEASURE_RANGE,
  type OwnZoneInput, type ZoneMeasure, type ZoneRow,
} from '@/hooks/useAbilities'
import type { Range } from '@/hooks/useSessions'
import { Input } from '@/components/ui/Input'
import { Sheet } from '@/components/ui/Sheet'
import { PRIMARY, QUIET } from '@/components/soft/soft'
import { ZoneTable } from '@/features/coach/abilities/ZoneTable'

const MEASURES: ZoneMeasure[] = ['bpm', 'watts', 'pace_s_per_km']

/** "Dina zoner" you can change: the zone table, and a tap on a zone opens its sheet. Phone and computer. */
export function EditableZones({ orgId, zones, emptyText, stacked = false }: { orgId: string; zones: ZoneRow[]; emptyText?: string; stacked?: boolean }) {
  const [open, setOpen] = useState<number | null>(null)
  const zone = zones.find((z) => z.zone === open) ?? null
  return (
    <>
      <ZoneTable zones={zones} emptyText={emptyText} stacked={stacked} onEdit={(z) => setOpen(z.zone)} />
      {/* to <body>: the table sits inside an animated (transformed) block, which would pin a fixed sheet to it instead of the screen */}
      {zone ? createPortal(<ZoneSheet orgId={orgId} zone={zone} onClose={() => setOpen(null)} />, document.body) : null}
    </>
  )
}

/**
 * One zone by hand (Erik 2026-12-17: "Mina zoner" editable). Per measure a from–to pair, filled
 * with what is in use now. Spara sends only what changed: both fields filled = your own range
 * (in any order — the server wants min ≤ max, the sheet sorts), both empty = back to the range
 * worked out from your max heart rate / FTP / threshold pace. "Återställ zonen" puts every
 * measure of the zone back. Nothing is calculated here.
 */
export function ZoneSheet({ orgId, zone, onClose }: { orgId: string; zone: ZoneRow; onClose: () => void }) {
  const { t } = useTranslation(['abilities', 'workouts', 'common'])
  const save = useSetOwnZone(orgId)
  const reset = useResetOwnZone(orgId)
  const show = (m: ZoneMeasure, n: number) => (m === 'pace_s_per_km' ? formatClock(n) : String(n))
  const initial = Object.fromEntries(MEASURES.map((m) => {
    const r = zone[m]
    return [m, { min: r ? show(m, r.min) : '', max: r ? show(m, r.max) : '' }]
  })) as Record<ZoneMeasure, { min: string; max: string }>
  const [values, setValues] = useState(initial)
  const [error, setError] = useState<{ on: ZoneMeasure | 'save'; text: string } | null>(null)
  const set = (m: ZoneMeasure, end: 'min' | 'max', v: string) => { setValues((x) => ({ ...x, [m]: { ...x[m], [end]: v } })); setError(null) }
  const anyOwn = MEASURES.some((m) => zone.own?.[m])

  function parse(m: ZoneMeasure, raw: string): number | null {
    const n = m === 'pace_s_per_km' ? parsePace(raw) : parseNum(raw)
    const b = ZONE_MEASURE_RANGE[m]
    return n !== null && n >= b.min && n <= b.max ? Math.round(n) : null
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const input: OwnZoneInput = {}
    for (const m of MEASURES) {
      const v = values[m]
      if (v.min === initial[m].min && v.max === initial[m].max) continue
      if (!v.min.trim() && !v.max.trim()) { input[m] = null; continue }
      const a = parse(m, v.min)
      const b = parse(m, v.max)
      if (a === null || b === null) {
        const lim = ZONE_MEASURE_RANGE[m]
        return setError({ on: m, text: t('abilities:zones.sheet.errorRange', { min: show(m, lim.min), max: show(m, lim.max) }) })
      }
      input[m] = { min: Math.min(a, b), max: Math.max(a, b) } satisfies Range
    }
    if (Object.keys(input).length === 0) return onClose()
    try {
      await save.mutateAsync({ zone: zone.zone, input })
      onClose()
    } catch (err) { setError({ on: 'save', text: apiErrorText(err) }) }
  }

  async function resetZone() {
    setError(null)
    try {
      await reset.mutateAsync(zone.zone)
      onClose()
    } catch (err) { setError({ on: 'save', text: apiErrorText(err) }) }
  }

  const title = `${t('abilities:zones.zoneN', { n: zone.zone })} · ${t(`workouts:zone.${zone.level}`)}`
  const pending = save.isPending || reset.isPending
  return (
    <Sheet label={title} closeLabel={t('common:actions.close')} onClose={onClose}>
      <form onSubmit={submit} noValidate className="space-y-6 pt-4" data-testid="zone-sheet">
        <p className="text-[0.9rem] leading-[1.5] text-muted">{t('abilities:zones.sheet.lead')}</p>
        {MEASURES.map((m) => {
          const id = `zone-${zone.zone}-${m}`
          const pace = m === 'pace_s_per_km'
          return (
            <fieldset key={m} className="m-0 min-w-0 border-0 p-0">
              <legend className="mb-2 flex w-full items-baseline justify-between gap-3 text-[0.95rem] font-medium text-ink">
                <span>{t(`abilities:zones.sheet.${m}`)}</span>
                <span className="text-[0.8rem] font-normal text-muted">{zone.own?.[m] ? t('abilities:zones.sheet.own') : t('abilities:zones.sheet.worked')}</span>
              </legend>
              <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                <Input id={`${id}-min`} aria-label={`${t(`abilities:zones.sheet.${m}`)} ${t('abilities:zones.sheet.from')}`} inputMode={pace ? 'decimal' : 'numeric'} autoComplete="off" maxLength={6}
                  placeholder={pace ? '4:00' : ''} value={values[m].min} onChange={(e) => set(m, 'min', e.target.value)} invalid={error?.on === m} className="min-h-[48px] tabular-nums" />
                <span aria-hidden="true" className="text-muted">–</span>
                <Input id={`${id}-max`} aria-label={`${t(`abilities:zones.sheet.${m}`)} ${t('abilities:zones.sheet.to')}`} inputMode={pace ? 'decimal' : 'numeric'} autoComplete="off" maxLength={6}
                  placeholder={pace ? '4:30' : ''} value={values[m].max} onChange={(e) => set(m, 'max', e.target.value)} invalid={error?.on === m} className="min-h-[48px] tabular-nums" />
              </div>
              {error?.on === m ? <p role="alert" className="mt-2 text-[0.85rem] text-danger">{error.text}</p> : null}
            </fieldset>
          )
        })}
        <p className="text-[0.85rem] leading-[1.5] text-muted">{t('abilities:zones.sheet.emptyHint')}</p>
        {error?.on === 'save' ? <p role="alert" className="text-[0.85rem] text-danger">{error.text}</p> : null}
        <div className="space-y-2 pt-1">
          <button type="submit" className={PRIMARY} disabled={pending}>{save.isPending ? t('common:actions.saving') : t('common:actions.save')}</button>
          {anyOwn ? <button type="button" className={`${QUIET} w-full`} disabled={pending} onClick={() => void resetZone()} data-testid="zone-reset">{t('abilities:zones.sheet.reset')}</button> : null}
        </div>
      </form>
    </Sheet>
  )
}
