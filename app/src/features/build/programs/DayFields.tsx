import { useTranslation } from 'react-i18next'
import { PROGRAM_LIMITS } from '@/hooks/usePrograms'
import type { DayDraft } from '@/lib/program-days'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { Textarea } from '@/components/ui/Textarea'
import { TranslationFields } from '@/components/language/TranslationFields'

/** The per-day fields shared by the sequence builder and the weekly grid: label (and its other languages) · notes · valfritt. Controlled. */
export function DayFields({ draft, onChange, error }: { draft: DayDraft; onChange: (d: DayDraft) => void; error?: string | null }) {
  const { t } = useTranslation('programs')
  const idBase = `day-${draft.key}`
  return (
    <div className="space-y-4">
      <Field label={t('days.label')} htmlFor={`${idBase}-label`} hint={t('days.labelHint')} error={error ?? null}>
        <Input id={`${idBase}-label`} maxLength={PROGRAM_LIMITS.labelMax} value={draft.label} onChange={(e) => onChange({ ...draft, label: e.target.value })} invalid={!!error} />
      </Field>
      {draft.label.trim() ? <TranslationFields idPrefix={`${idBase}-label`} value={draft.translations ?? {}} onChange={(translations) => onChange({ ...draft, translations })} nameMax={PROGRAM_LIMITS.labelMax} /> : null}
      <Field label={t('days.notes')} htmlFor={`${idBase}-notes`} hint={t('days.notesHint')}>
        <Textarea id={`${idBase}-notes`} maxLength={PROGRAM_LIMITS.notesMax} rows={2} value={draft.notes} onChange={(e) => onChange({ ...draft, notes: e.target.value })} />
      </Field>
      <label className="flex items-center gap-3 cursor-pointer">
        <input type="checkbox" className="h-4 w-4 accent-accent" checked={draft.is_optional} onChange={(e) => onChange({ ...draft, is_optional: e.target.checked })} />
        <span className="text-[0.95rem] text-ink">{t('days.optional')}</span>
      </label>
    </div>
  )
}
