import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ActualSetInput, SetLog, SnapshotRow } from '@/hooks/useSessions'
import { SESSION_LIMITS } from '@/hooks/useSessions'
import { actualFields, parseNum, prefillFromPrescribed, type ActualField } from '@/lib/session'
import { Button } from '@/components/ui/Button'
import { NumberInput } from '@/components/ui/NumberInput'
import { Textarea } from '@/components/ui/Textarea'

interface SetDraft { reps: string; weight_kg: string; time_s: string; distance_m: string; rpe: string; rir: string }

const str = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n))
const draftOf = (a: ActualSetInput): SetDraft => ({ reps: str(a.reps), weight_kg: str(a.weight_kg), time_s: str(a.time_s), distance_m: str(a.distance_m), rpe: str(a.rpe), rir: str(a.rir) })

/** Starting values: the existing adjusted logs when there are any, else the prescription (mirrors the server's "done" copy). */
function initialDrafts(row: SnapshotRow, logs: SetLog[]): SetDraft[] {
  const existing = logs.filter((l) => l.position === row.position && l.outcome === 'adjusted').sort((a, b) => a.set_number - b.set_number)
  if (existing.length > 0) return existing.map((l) => draftOf({ reps: l.reps, weight_kg: l.weight_kg, time_s: l.time_s, distance_m: l.distance_m, rpe: l.rpe, rir: l.rir }))
  const sets = row.prescription.sets?.length ? row.prescription.sets : [null]
  return sets.map((s) => draftOf(prefillFromPrescribed(s)))
}

/**
 * "Justera": one editable line per set, prefilled from the prescription — the athlete changes only
 * what differed. Inputs are 16px (never zoom), `inputMode` numeric/decimal (DESIGN_SYSTEM athlete
 * rule 2/6). Add/remove sets; a note "what I did instead". Values are strings until save.
 */
export function AdjustForm({ row, logs, pending, onSave, onCancel }: {
  row: SnapshotRow
  logs: SetLog[]
  pending: boolean
  onSave: (sets: ActualSetInput[], note: string) => void
  onCancel: () => void
}) {
  const { t } = useTranslation('sessions')
  const [sets, setSets] = useState<SetDraft[]>(() => initialDrafts(row, logs))
  const [note, setNote] = useState(() => logs.find((l) => l.position === row.position && l.outcome === 'adjusted')?.adjustment_note ?? '')
  const fields = actualFields(row)

  function update(i: number, key: keyof SetDraft, value: string) {
    setSets((prev) => prev.map((s, idx) => (idx === i ? { ...s, [key]: value } : s)))
  }
  function submit() {
    const out: ActualSetInput[] = sets.map((s) => ({
      reps: parseNum(s.reps), weight_kg: parseNum(s.weight_kg), time_s: parseNum(s.time_s), distance_m: parseNum(s.distance_m), rpe: parseNum(s.rpe), rir: parseNum(s.rir),
    }))
    onSave(out, note.trim())
  }

  const label: Record<ActualField, string> = { reps: t('adjust.reps'), weight_kg: t('adjust.kg'), time_s: t('adjust.time'), distance_m: t('adjust.distance') }
  const mode = (f: ActualField | 'rpe' | 'rir') => (f === 'weight_kg' || f === 'rpe' ? 'decimal' : 'numeric')

  return (
    <div className="space-y-4" data-testid="adjust-form">
      <div className="space-y-3">
        {sets.map((s, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <span className="w-full font-mono text-[0.72rem] uppercase tracking-[0.12em] text-faint">{t('adjust.set', { n: i + 1 })}</span>
            {fields.map((f) => (
              <label key={f} className="flex flex-col gap-1">
                <span className="text-[0.75rem] text-muted">{label[f]}</span>
                <NumberInput mode={mode(f)} value={s[f]} onChange={(e) => update(i, f, e.target.value)} widthClass="w-[92px]" aria-label={`${t('adjust.set', { n: i + 1 })} ${label[f]}`} />
              </label>
            ))}
            <label className="flex flex-col gap-1">
              <span className="text-[0.75rem] text-muted">{t('adjust.rpe')}</span>
              <NumberInput mode="decimal" value={s.rpe} onChange={(e) => update(i, 'rpe', e.target.value)} widthClass="w-[72px]" aria-label={`${t('adjust.set', { n: i + 1 })} ${t('adjust.rpe')}`} />
            </label>
            {sets.length > 1 ? (
              <button type="button" onClick={() => setSets((prev) => prev.filter((_, idx) => idx !== i))} className="min-h-[44px] px-2 text-[0.85rem] text-muted hover:text-danger [touch-action:manipulation]">
                {t('adjust.removeSet')}
              </button>
            ) : null}
          </div>
        ))}
      </div>
      {sets.length < SESSION_LIMITS.setsMax ? (
        <button type="button" onClick={() => setSets((prev) => [...prev, prev[prev.length - 1] ?? draftOf({})])} className="link-arrow inline-flex min-h-[44px] items-center">
          {t('adjust.addSet')}
        </button>
      ) : null}
      <label className="block">
        <span className="eyebrow eyebrow--faint mb-2 block">{t('adjust.note')}</span>
        <Textarea rows={2} value={note} maxLength={SESSION_LIMITS.adjustmentNoteMax} onChange={(e) => setNote(e.target.value)} placeholder={t('adjust.notePlaceholder')} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <Button type="button" variant="ghost" size="athlete" onClick={onCancel}>{t('actions.close')}</Button>
        <Button type="button" size="athlete" onClick={submit} loading={pending}>{t('actions.save')}</Button>
      </div>
    </div>
  )
}
