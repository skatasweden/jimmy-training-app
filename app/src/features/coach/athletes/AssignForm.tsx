import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '@/lib/api-client'
import { ASSIGNMENT_LIMITS, localToday, useCreateAssignment } from '@/hooks/useAssignments'
import type { ProgramSummary } from '@/hooks/usePrograms'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { Input } from '@/components/ui/Input'
import { Textarea } from '@/components/ui/Textarea'
import { ProgramPicker } from './ProgramPicker'

/**
 * "Tilldela program" — the inline assign panel on the athlete page: pick a program, a start date
 * (default today; weekly programs count week 1 from that week's Monday) and an optional note →
 * POST /api/assignments/:orgId. The server enforces one open assignment per program (409 →
 * a calm sentence, never a modal).
 */
export function AssignForm({ orgId, athleteUserId, followedProgramIds, onDone }: { orgId: string; athleteUserId: string; followedProgramIds: Set<string>; onDone: () => void }) {
  const { t } = useTranslation(['assignments', 'common'])
  const create = useCreateAssignment(orgId)
  const [program, setProgram] = useState<ProgramSummary | null>(null)
  const [startDate, setStartDate] = useState(localToday())
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!program) { setError(t('assignments:assign.pick')); return }
    try {
      await create.mutateAsync({ program_id: program.id, athlete_user_id: athleteUserId, start_date: startDate, notes: notes.trim() || null })
      setProgram(null)
      setNotes('')
      onDone()
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'generic'
      setError(t(`assignments:errors.${['already_assigned', 'invalid_athlete', 'invalid_program', 'invalid_start_date'].includes(code) ? code : 'generic'}`))
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-6" data-testid="assign-form" noValidate>
      <p className="eyebrow">{t('assignments:assign.title')}</p>
      <ProgramPicker orgId={orgId} selectedId={program?.id ?? null} disabledIds={followedProgramIds} onPick={setProgram} />
      <div className="grid gap-6 md:grid-cols-2">
        <Field label={t('assignments:assign.date')} htmlFor="assign-start" hint={program?.schedule_mode === 'weekly' ? t('assignments:assign.dateHint') : undefined}>
          <Input id="assign-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
        </Field>
        <Field label={t('assignments:assign.notes')} htmlFor="assign-notes" hint={t('assignments:assign.notesHint')}>
          <Textarea id="assign-notes" rows={2} maxLength={ASSIGNMENT_LIMITS.notesMax} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
      {error ? <p role="alert" className="text-[0.85rem] text-danger">{error}</p> : null}
      <Button type="submit" loading={create.isPending} disabled={!program}>{t('assignments:assign.submit')}</Button>
    </form>
  )
}
