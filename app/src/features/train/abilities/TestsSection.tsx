import { useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { apiErrorText } from '@/lib/api-errors'
import { formatNumber } from '@/lib/number'
import { localDay } from '@/lib/day'
import { CLOCK_FROM_S, formatClock, isClock, parseTestValue } from '@/lib/test-time'
import {
  ABILITY_CATEGORIES, catalogText, useAbilityCatalog, useAbilityTests, useRecordTest, useRemoveTest, useRestoreTest,
  type CatalogEntry, type TestInput, type TestResult,
} from '@/hooks/useAbilityTests'
import { Input } from '@/components/ui/Input'
import { Sheet } from '@/components/ui/Sheet'
import { LIST_CARD, LIST_ROW_PAD, PRIMARY, QUIET_SMALL } from '@/components/soft/soft'
import { BIG, MeasuredOnField, SheetField, useMeasuredOn } from './AbilitySheets'

const H2 = 'font-display text-[1.35rem] leading-[1.15] text-ink'
const META = 'font-mono text-[0.8rem] tracking-[0.02em] text-faint'
const ROW_BUTTON = `flex w-full min-h-[64px] cursor-pointer items-center gap-4 ${LIST_ROW_PAD} py-3 text-left [touch-action:manipulation] active:bg-paper-2`
const Chevron = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-faint"><path d="m9 6 6 6-6 6" /></svg>
/** "Testa igen" shows from this many days before the day is due. */
export const RETEST_SOON_DAYS = 14

const shortDay = (iso: string, locale: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(`${iso.slice(0, 10)}T12:00:00`))
const longDay = (iso: string, locale: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${iso.slice(0, 10)}T12:00:00`))

function addDays(isoDay: string, days: number): string {
  const d = new Date(`${isoDay}T12:00:00`)
  d.setDate(d.getDate() + days)
  return localDay(d)
}

/** The unit as the reader says it — the catalog stores "poäng" for the squat score. */
export function useUnit() {
  const { t } = useTranslation('abilities')
  return (unit: string) => (unit === 'poäng' ? t('tests.points') : unit)
}

/** "32 cm", or "V 12 · H 11 cm" for a test done on each side; null when never tested. */
export function useCurrentText() {
  const { t, i18n } = useTranslation('abilities')
  const unitOf = useUnit()
  return (e: CatalogEntry): string | null => {
    const c = e.current
    if (!c) return null
    const n = (x: number) => (isClock(x, e.unit) ? formatClock(x) : formatNumber(x, i18n.language))
    const unit = unitOf(e.unit)
    if (e.sided) {
      const parts = [c.left !== null ? `${t('tests.leftShort')} ${n(c.left)}` : null, c.right !== null ? `${t('tests.rightShort')} ${n(c.right)}` : null].filter(Boolean)
      return parts.length ? `${parts.join(' · ')} ${unit}` : null
    }
    return c.value !== null ? (isClock(c.value, e.unit) ? n(c.value) : `${n(c.value)} ${unit}`) : null
  }
}

/**
 * "Tester" on Förmåga (the owner's list 2026-12-16 §4): the standard tests, grouped by category —
 * each row the name, the current value (or "Inte testat", never 0), left/right for a test done on
 * each side and "Testa igen <dag>" when it is due or nearly. A row opens the test's sheet: how to do
 * it, the result(s), the day, and every earlier result with Ta bort / Ångra.
 */
export function TestsSection({ orgId }: { orgId: string }) {
  const { t, i18n } = useTranslation(['abilities', 'common'])
  const catalog = useAbilityCatalog(orgId)
  const [open, setOpen] = useState<string | null>(null)
  const current = useCurrentText()
  // the standard tests, plus every other test that is yours or has a result — a sport's own test an
  // AI recorded for a requirement profile (climbing, Erik 2026-12-17) must be here to see and change
  const tests = (catalog.data ?? []).filter((e) => e.storage === 'test' && (e.is_standard || e.own || e.current !== null))
  const soon = addDays(localDay(), RETEST_SOON_DAYS)
  const openEntry = tests.find((e) => e.key === open) ?? null

  if (catalog.isLoading) return <p className="text-[0.9rem] text-muted">{t('common:loading')}</p>
  if (catalog.isError) return <p className="text-[0.9rem] text-danger">{apiErrorText(catalog.error)}</p>
  if (tests.length === 0) return null
  return (
    <section aria-labelledby="phone-abilities-tests" data-testid="phone-tests">
      <h2 id="phone-abilities-tests" className={`mb-2 ${H2}`}>{t('abilities:tests.title')}</h2>
      <p className="mb-6 text-[0.95rem] leading-[1.6] text-muted">{t('abilities:tests.lead')}</p>
      <div className="space-y-8">
        {ABILITY_CATEGORIES.map((cat) => {
          const rows = tests.filter((e) => e.category === cat)
          if (rows.length === 0) return null
          return (
            <div key={cat}>
              <h3 className="mb-3 px-1 text-[0.9rem] font-semibold text-accent">{t(`abilities:tests.categories.${cat}`)}</h3>
              <ul className={LIST_CARD}>
                {rows.map((e) => {
                  const value = current(e)
                  const due = e.current?.retest_due_on ?? null
                  const dueSoon = due !== null && due <= soon
                  return (
                    <li key={e.key} data-testid="test-row">
                      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(e.key)} className={ROW_BUTTON}>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[0.98rem] font-medium leading-[1.3] text-ink">{catalogText(e, i18n.language).name}</span>
                          {dueSoon ? (
                            <span className="mt-1 block text-[0.85rem] font-medium text-accent" data-testid="retest-due">{t('abilities:tests.retest', { date: shortDay(due, i18n.language) })}</span>
                          ) : e.current?.measured_on ? (
                            <span className={`mt-1 block ${META}`}>{t('abilities:tests.testedOn', { date: shortDay(e.current.measured_on, i18n.language) })}</span>
                          ) : null}
                        </span>
                        <span className={`shrink-0 text-right ${value ? 'font-display text-[1.15rem] tabular-nums text-ink' : 'text-[0.9rem] text-faint'}`}>{value ?? t('abilities:tests.notTested')}</span>
                        <Chevron />
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })}
      </div>
      {/* portalled: the page's fade-up wrapper keeps a transform, which would pin a fixed sheet inside it */}
      {openEntry ? createPortal(<TestSheet orgId={orgId} entry={openEntry} onClose={() => setOpen(null)} />, document.body) : null}
    </section>
  )
}

/** A result field: a big number; a test whose results can be below zero gets the full keyboard (a phone's decimal pad has no minus). */
function ResultInput({ id, value, onChange, invalid, negative }: { id: string; value: string; onChange: (v: string) => void; invalid: boolean; negative: boolean }) {
  return (
    <Input
      id={id} type="text" inputMode={negative ? 'text' : 'decimal'} autoComplete="off" maxLength={7}
      value={value} onChange={(e) => onChange(e.target.value)} invalid={invalid}
      className={`tabular-nums text-right ${BIG}`}
    />
  )
}

/** One test: how to do it, the result (or one per side), the day, Spara — and the earlier results. */
export function TestSheet({ orgId, entry, onClose }: { orgId: string; entry: CatalogEntry; onClose: () => void }) {
  const { t, i18n } = useTranslation(['abilities', 'common'])
  const record = useRecordTest(orgId)
  const unit = useUnit()(entry.unit)
  const text = catalogText(entry, i18n.language)
  const [value, setValue] = useState('')
  const [left, setLeft] = useState('')
  const [right, setRight] = useState('')
  const measured = useMeasuredOn()
  const [error, setError] = useState<{ on: 'value' | 'day' | 'save'; text: string } | null>(null)
  const id = (s: string) => `test-${entry.key}-${s}`
  // a result below zero, or a time typed as a clock ("7:45"), needs the full keyboard: a phone's decimal pad has neither a minus nor a colon
  const negative = entry.min < 0 || (entry.unit === 's' && entry.max >= CLOCK_FROM_S)
  const rangeText = t('abilities:tests.errors.range', { min: formatNumber(entry.min, i18n.language), max: formatNumber(entry.max, i18n.language), unit })

  /** A filled field as a number in range; undefined when empty; null when it is not a number in range. */
  function read(raw: string): number | undefined | null {
    if (raw.trim() === '') return undefined
    const n = parseTestValue(raw)
    return n !== null && n >= entry.min && n <= entry.max ? n : null
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    let body: TestInput
    const day = measured.checked()
    if (entry.sided) {
      const l = read(left)
      const r = read(right)
      if (l === null || r === null) return setError({ on: 'value', text: rangeText })
      if (l === undefined && r === undefined) return setError({ on: 'value', text: t('abilities:tests.errors.side') })
      if (!day) return setError({ on: 'day', text: t('abilities:phone.errors.future') })
      body = { ability: entry.key, tested_on: day, ...(l !== undefined ? { left: l } : {}), ...(r !== undefined ? { right: r } : {}) }
    } else {
      const v = read(value)
      if (v === null || v === undefined) return setError({ on: 'value', text: rangeText })
      if (!day) return setError({ on: 'day', text: t('abilities:phone.errors.future') })
      body = { ability: entry.key, tested_on: day, value: v }
    }
    setError(null)
    try {
      await record.mutateAsync(body)
      onClose()
    } catch (err) { setError({ on: 'save', text: apiErrorText(err) }) }
  }

  const valueError = error?.on === 'value' ? error.text : null
  return (
    <Sheet label={text.name} closeLabel={t('common:actions.close')} onClose={onClose}>
      <div className="space-y-6 pt-4" data-testid="test-sheet">
        {text.instructions ? <p className="text-[0.95rem] leading-[1.6] text-ink" data-testid="test-instructions">{text.instructions}</p> : null}
        <form onSubmit={submit} noValidate className="space-y-5">
          {entry.sided ? (
            <div>
              <div className="grid grid-cols-2 gap-3">
                <SheetField label={t('abilities:tests.left', { unit })} htmlFor={id('left')}>
                  <ResultInput id={id('left')} value={left} onChange={(v) => { setLeft(v); setError(null) }} invalid={!!valueError} negative={negative} />
                </SheetField>
                <SheetField label={t('abilities:tests.right', { unit })} htmlFor={id('right')}>
                  <ResultInput id={id('right')} value={right} onChange={(v) => { setRight(v); setError(null) }} invalid={!!valueError} negative={negative} />
                </SheetField>
              </div>
              {valueError ? <p role="alert" className="mt-2 text-[0.85rem] text-danger">{valueError}</p> : <p className="mt-2 text-[0.85rem] text-muted">{t('abilities:tests.sidedHint')}</p>}
            </div>
          ) : (
            <SheetField label={t('abilities:tests.result', { unit })} htmlFor={id('value')} error={valueError}>
              <ResultInput id={id('value')} value={value} onChange={(v) => { setValue(v); setError(null) }} invalid={!!valueError} negative={negative} />
            </SheetField>
          )}
          <MeasuredOnField id={id('day')} value={measured.day} onChange={measured.setDay} error={error?.on === 'day' ? error.text : null} />
          {error?.on === 'save' ? <p role="alert" className="text-[0.85rem] text-danger">{error.text}</p> : null}
          <button type="submit" className={PRIMARY} disabled={record.isPending}>{record.isPending ? t('common:actions.saving') : t('common:actions.save')}</button>
        </form>
        <TestHistory orgId={orgId} entry={entry} unit={unit} />
      </div>
    </Sheet>
  )
}

/** Every earlier result, newest first; Ta bort takes one away and leaves "Ångra" in its place. */
function TestHistory({ orgId, entry, unit }: { orgId: string; entry: CatalogEntry; unit: string }) {
  const { t, i18n } = useTranslation(['abilities', 'common'])
  const results = useAbilityTests(orgId, entry.key)
  const remove = useRemoveTest(orgId)
  const restore = useRestoreTest(orgId)
  /** Removed on this visit — shown in place with "Ångra" until the sheet closes. */
  const [removed, setRemoved] = useState<TestResult[]>([])
  const [error, setError] = useState<string | null>(null)
  const list = [...(results.data ?? []), ...removed.filter((r) => !(results.data ?? []).some((x) => x.id === r.id))]
    .sort((a, b) => b.tested_on.localeCompare(a.tested_on) || b.created_at.localeCompare(a.created_at))
  const isRemoved = (id: string) => removed.some((r) => r.id === id)

  async function onRemove(r: TestResult) {
    setError(null)
    try { await remove.mutateAsync(r.id); setRemoved((xs) => [...xs, r]) } catch (err) { setError(apiErrorText(err)) }
  }
  async function onRestore(r: TestResult) {
    setError(null)
    try { await restore.mutateAsync(r.id); setRemoved((xs) => xs.filter((x) => x.id !== r.id)) } catch (err) { setError(apiErrorText(err)) }
  }

  const sideWord = (r: TestResult) => (r.side === 'left' ? t('abilities:tests.leftWord') : r.side === 'right' ? t('abilities:tests.rightWord') : null)
  return (
    <section aria-labelledby={`test-${entry.key}-history`} className="border-t border-line pt-5">
      <h3 id={`test-${entry.key}-history`} className="mb-2 text-[0.95rem] font-semibold text-ink">{t('abilities:tests.history')}</h3>
      {results.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {results.data && list.length === 0 ? <p className="text-[0.9rem] text-muted">{t('abilities:tests.historyEmpty')}</p> : null}
      {list.length > 0 ? (
        <ul className="m-0 list-none divide-y divide-line-soft p-0" data-testid="test-history">
          {list.map((r) => (
            <li key={r.id} className="flex min-h-[56px] items-center gap-3 py-2" data-testid="test-result">
              <span className={`min-w-0 flex-1 ${isRemoved(r.id) ? 'text-faint line-through' : ''}`}>
                <span className="block font-display text-[1.1rem] tabular-nums text-ink">{isClock(r.value, entry.unit) ? formatClock(r.value) : `${formatNumber(r.value, i18n.language)} ${unit}`}{sideWord(r) ? <span className="font-sans text-[0.85rem] text-muted"> · {sideWord(r)}</span> : null}</span>
                <span className={`block ${META}`}>{longDay(r.tested_on, i18n.language)}</span>
              </span>
              {isRemoved(r.id)
                ? <button type="button" className={QUIET_SMALL} disabled={restore.isPending} onClick={() => void onRestore(r)}>{t('abilities:tests.undo')}</button>
                : <button type="button" className={QUIET_SMALL} disabled={remove.isPending} onClick={() => void onRemove(r)} aria-label={t('abilities:tests.removeLabel', { value: isClock(r.value, entry.unit) ? formatClock(r.value) : `${formatNumber(r.value, i18n.language)} ${unit}`, date: longDay(r.tested_on, i18n.language) })}>{t('abilities:tests.remove')}</button>}
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-[0.85rem] text-danger">{error}</p> : null}
    </section>
  )
}
