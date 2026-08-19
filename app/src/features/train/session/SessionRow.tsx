import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ActualSetInput, SetLog, SnapshotRow, VerdictInput } from '@/hooks/useSessions'
import { summarizePrescription } from '@/lib/prescription'
import { verdictLabel, verdictOf } from '@/lib/session'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Textarea } from '@/components/ui/Textarea'
import { AdjustForm } from './AdjustForm'
import { ExerciseDetail } from './ExerciseDetail'

/**
 * One exercise of the session: name · superset letter · one-line prescription · verdict mark.
 * Tapping expands it — the exercise's description/video and the three verdict actions (Klar
 * primary · Justera · Hoppade över). Klar/Justera/Hoppade över write the whole row through ONE
 * PUT; a verdict can be changed until the session is completed. ≥44px targets, stacked.
 */
export function SessionRow({ orgId, row, logs, supersetLabel, pending, onVerdict }: {
  orgId: string
  row: SnapshotRow
  logs: SetLog[]
  supersetLabel: string | null
  pending: boolean
  onVerdict: (position: number, verdict: VerdictInput) => Promise<void>
}) {
  const { t } = useTranslation(['sessions', 'workouts'])
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<'verdict' | 'adjust' | 'skip'>('verdict')
  const [skipNote, setSkipNote] = useState('')
  const verdict = verdictOf(logs, row.position)
  const summary = summarizePrescription(row.prescription, t as never)
  const mark = verdict === 'done' ? '✓' : verdict === 'adjusted' ? '≈' : verdict === 'skipped' ? '–' : ''

  async function send(v: VerdictInput) {
    await onVerdict(row.position, v)
    setMode('verdict')
    setOpen(false)
  }

  return (
    <li className="border-b border-line" data-testid="session-row" data-verdict={verdict ?? 'unanswered'}>
      <button
        type="button"
        onClick={() => { setOpen((o) => !o); setMode('verdict') }}
        aria-expanded={open}
        className="flex w-full min-h-[64px] items-center gap-4 py-4 text-left [touch-action:manipulation]"
      >
        <span className={`w-7 shrink-0 text-center font-mono text-[1.1rem] ${verdict === 'done' || verdict === 'adjusted' ? 'text-accent' : 'text-faint'}`} aria-hidden>{mark}</span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-display text-[1.15rem] leading-[1.2] text-ink">{row.exercise.name}</span>
            {supersetLabel ? <Badge variant="faint">{supersetLabel}</Badge> : null}
          </span>
          {summary ? <span className="mt-1 block font-mono text-[0.82rem] tracking-[0.02em] text-faint">{summary}</span> : null}
          {row.prescription.notes ? <span className="mt-1 block text-[0.9rem] text-muted">{row.prescription.notes}</span> : null}
        </span>
        <span className={`shrink-0 font-mono text-[0.72rem] uppercase tracking-[0.12em] ${verdict ? 'text-ink' : 'text-faint'}`}>{verdictLabel(verdict, t)}</span>
      </button>

      {open ? (
        <div className="pb-6 pl-11 space-y-5 animate-fade-up">
          <ExerciseDetail orgId={orgId} exerciseId={row.exercise_id} />
          {mode === 'verdict' ? (
            <div className="space-y-3">
              <Button type="button" size="athlete" onClick={() => void send({ outcome: 'done' })} loading={pending}>{t('sessions:actions.done')}</Button>
              <div className="grid grid-cols-2 gap-3">
                <Button type="button" variant="ghost" size="athlete" onClick={() => setMode('adjust')}>{t('sessions:actions.adjust')}</Button>
                <Button type="button" variant="ghost" size="athlete" onClick={() => setMode('skip')}>{t('sessions:actions.skip')}</Button>
              </div>
            </div>
          ) : null}
          {mode === 'adjust' ? (
            <AdjustForm
              row={row}
              logs={logs}
              pending={pending}
              onCancel={() => setMode('verdict')}
              onSave={(sets: ActualSetInput[], note: string) => void send({ outcome: 'adjusted', sets, adjustment_note: note || null })}
            />
          ) : null}
          {mode === 'skip' ? (
            <div className="space-y-3" data-testid="skip-form">
              <Textarea rows={2} value={skipNote} maxLength={280} onChange={(e) => setSkipNote(e.target.value)} placeholder={t('sessions:adjust.notePlaceholder')} aria-label={t('sessions:adjust.note')} />
              <div className="grid grid-cols-2 gap-3">
                <Button type="button" variant="ghost" size="athlete" onClick={() => setMode('verdict')}>{t('sessions:actions.close')}</Button>
                <Button type="button" size="athlete" onClick={() => void send({ outcome: 'skipped', adjustment_note: skipNote.trim() || null })} loading={pending}>{t('sessions:actions.skip')}</Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}
