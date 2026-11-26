import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SESSION_LIMITS, type Session } from '@/hooks/useSessions'
import { formatClock, formatNumber } from '@/lib/coach'
import { Sheet } from '@/components/ui/Sheet'
import { Textarea } from '@/components/ui/Textarea'
import { PRIMARY } from '@/components/soft/soft'

/**
 * "Slutför passet": what the session came to (time, sets, kilos lifted), how heavy it felt
 * (1–10, one tap) and a note — then the ONE green button. Opens by itself when the last set is
 * ticked, and from the button at the bottom of the session at any time. A correction ("Rätta")
 * opens with the original's rating and note filled in.
 */
export function FinishSheet({ session: s, allDone, pending, onClose, onComplete }: {
  session: Session
  allDone: boolean
  pending: boolean
  onClose: () => void
  onComplete: (input: { rpe_session: number | null; athlete_notes: string | null }) => void
}) {
  const { t, i18n } = useTranslation(['sessions', 'common'])
  const [rpe, setRpe] = useState<number | null>(s.rpe_session ?? null)
  const [notes, setNotes] = useState(s.athlete_notes ?? '')
  const performed = s.logs.filter((l) => l.outcome !== 'skipped')
  const lifted = performed.reduce((sum, l) => sum + (l.reps ?? 0) * (l.weight_kg ?? 0), 0)
  const seconds = Math.max(0, Math.round((Date.now() - new Date(s.started_at).getTime()) / 1000))
  const stats: Array<[string, string]> = [
    [t('sessions:finish.time'), formatClock(seconds)],
    [t('sessions:finish.sets'), String(performed.length)],
    ...(lifted > 0 ? [[t('sessions:finish.lifted'), `${formatNumber(Math.round(lifted), i18n.language)} kg`] as [string, string]] : []),
  ]
  return (
    <Sheet label={t('sessions:complete.title')} closeLabel={t('sessions:actions.close')} onClose={onClose}>
      <div className="space-y-5 pt-4" data-testid="complete-sheet">
        <p className="font-display text-[1.7rem] font-semibold leading-[1.1] text-ink">{allDone ? t('sessions:finish.titleDone') : t('sessions:complete.title')}</p>
        {!allDone ? <p className="text-[0.95rem] text-muted">{t('sessions:complete.hint')}</p> : null}
        <dl className="m-0 grid gap-2" style={{ gridTemplateColumns: `repeat(${stats.length}, minmax(0, 1fr))` }}>
          {stats.map(([label, value]) => (
            <div key={label} className="rounded-control bg-surface px-1 py-3.5 text-center shadow-card min-[360px]:px-2">
              {/* three cards across 320px are 88px each: a five-digit "10800 kg" needs the smaller size to stay inside */}
              <dd className="m-0 whitespace-nowrap font-display text-[1.05rem] font-medium leading-none tabular-nums text-ink min-[360px]:text-[1.3rem]">{value}</dd>
              <dt className="mt-1.5 text-[0.8rem] text-muted">{label}</dt>
            </div>
          ))}
        </dl>
        <div>
          <p className="mb-2 text-[0.95rem] font-medium text-ink">{t('sessions:complete.rpe')}</p>
          <div className="grid grid-cols-5 gap-2" role="radiogroup" aria-label={t('sessions:complete.rpe')}>
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
              <button
                key={n} type="button" role="radio" aria-checked={rpe === n} onClick={() => setRpe(rpe === n ? null : n)}
                className={`h-12 rounded-full text-[1rem] font-semibold tabular-nums transition-colors duration-150 [touch-action:manipulation] ${rpe === n ? 'bg-ink text-paper' : 'bg-paper-2 text-ink active:bg-paper-3'}`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
        <label className="block">
          <span className="mb-2 block text-[0.95rem] font-medium text-ink">{t('sessions:complete.notes')}</span>
          <Textarea rows={3} className="!rounded-control !border-transparent !bg-surface shadow-card" value={notes} maxLength={SESSION_LIMITS.athleteNotesMax} onChange={(e) => setNotes(e.target.value)} placeholder={t('sessions:complete.notesPlaceholder')} />
        </label>
        <button type="button" disabled={pending} onClick={() => onComplete({ rpe_session: rpe, athlete_notes: notes.trim() || null })} className={PRIMARY}>
          {pending ? t('common:loading') : t('sessions:actions.complete')}
        </button>
      </div>
    </Sheet>
  )
}
