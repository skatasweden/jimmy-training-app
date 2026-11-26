import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { POST_LIMITS, SESSION_LIMITS, useSession, type Session } from '@/hooks/useSessions'
import { formatClock, formatNumber } from '@/lib/coach'
import { Sheet } from '@/components/ui/Sheet'
import { Textarea } from '@/components/ui/Textarea'
import { PRIMARY } from '@/components/soft/soft'
import { SessionMediaPicker } from './media/SessionMediaPicker'

/**
 * "Slutför passet" (spec 2026-11-26 social §5.4): what the session came to (time, sets, kilos
 * lifted), how heavy it felt (1–10, one tap), the DESCRIPTION the people who follow you see in the
 * feed, the SECRET note only you see, the images and videos (add from the library or take them
 * with the camera — they upload at once) — then the ONE green button, which waits while a file is
 * still on its way. Opens by itself when the last set is ticked, and from the button at the bottom
 * of the session at any time. A correction ("Rätta") opens with the original's rating, note AND
 * description filled in, so the person sees what is already published and can change or clear
 * it; the field is sent as it stands. Until the original's description has loaded (or if it
 * cannot be read) an untouched field is left out, which keeps the original's.
 */
export function FinishSheet({ orgId, session: s, allDone, pending, onClose, onComplete }: {
  orgId: string
  session: Session
  allDone: boolean
  pending: boolean
  onClose: () => void
  onComplete: (input: { rpe_session: number | null; athlete_notes: string | null; description?: string | null }) => void
}) {
  const { t, i18n } = useTranslation(['sessions', 'common'])
  const [rpe, setRpe] = useState<number | null>(s.rpe_session ?? null)
  const [notes, setNotes] = useState(s.athlete_notes ?? '')
  // A correction's post is still the original's: read it to show what is already published.
  const original = useSession(orgId, s.corrects_session_id ?? undefined)
  const originalDescription = s.corrects_session_id ? original.data?.post?.description ?? null : null
  const [edited, setEdited] = useState<string | null>(null)
  const description = edited ?? originalDescription ?? ''
  const descriptionKnown = !s.corrects_session_id || edited !== null || original.isSuccess
  const [uploading, setUploading] = useState(false)
  const onBusy = useCallback((busy: boolean) => setUploading(busy), [])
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
        {/* The sheet's own title row already says "Slutför passet" — the big line is only the praise. */}
        {allDone
          ? <p className="font-display text-[1.7rem] font-semibold leading-[1.1] text-ink">{t('sessions:finish.titleDone')}</p>
          : <p className="text-[0.95rem] text-muted">{t('sessions:complete.hint')}</p>}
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
          <span className="block text-[0.95rem] font-medium text-ink">{t('sessions:complete.description')}</span>
          <span className="mb-2 block text-[0.85rem] text-muted">{t('sessions:complete.descriptionHint')}</span>
          <Textarea rows={3} className="!resize-none !rounded-control !border-transparent !bg-surface shadow-card" value={description} maxLength={POST_LIMITS.descriptionMax} onChange={(e) => setEdited(e.target.value)} placeholder={t('sessions:complete.descriptionPlaceholder')} data-testid="finish-description" />
        </label>
        <label className="block">
          <span className="flex items-center gap-1.5 text-[0.95rem] font-medium text-ink"><LockIcon />{t('sessions:complete.notes')}</span>
          <span className="mb-2 block text-[0.85rem] text-muted">{t('sessions:complete.notesHint')}</span>
          <Textarea rows={2} className="!resize-none !rounded-control !border-transparent !bg-surface shadow-card" value={notes} maxLength={SESSION_LIMITS.athleteNotesMax} onChange={(e) => setNotes(e.target.value)} placeholder={t('sessions:complete.notesPlaceholder')} data-testid="finish-notes" />
        </label>
        <div>
          <p className="mb-2 text-[0.95rem] font-medium text-ink">{t('sessions:media.title')}</p>
          <SessionMediaPicker orgId={orgId} session={s} onBusyChange={onBusy} />
        </div>
        <button
          type="button" disabled={pending || uploading}
          onClick={() => onComplete({ rpe_session: rpe, athlete_notes: notes.trim() || null, ...(descriptionKnown ? { description: description.trim() || null } : {}) })}
          className={PRIMARY}
        >
          {pending ? t('common:loading') : uploading ? t('sessions:complete.waitingForUpload') : t('sessions:actions.complete')}
        </button>
      </div>
    </Sheet>
  )
}

/** A small padlock beside the secret note's name. */
function LockIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-muted">
      <rect x="5" y="11" width="14" height="9.5" rx="2.5" /><path d="M8.5 11V8a3.5 3.5 0 017 0v3" />
    </svg>
  )
}
