import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { supersetLabels } from '@/lib/prescription'
import { formatTime, parseNum, sessionTitle } from '@/lib/session'
import { SESSION_LIMITS, useAbandonSession, useCompleteSession, useRecordVerdict, useSession, type Session, type VerdictInput } from '@/hooks/useSessions'
import { Button, buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Textarea } from '@/components/ui/Textarea'
import { SessionRecord } from '@/features/sessions/SessionRecord'
import { SessionRow } from './SessionRow'
import { FavoriteStar } from '@/features/train/favorites/FavoriteStar'
import { CoverImage } from '@/components/media/CoverImage'

/**
 * `/train/session/:sessionId` — the athlete performs a pass: the snapshot's exercises as tappable
 * rows (SessionRow: detail + Klar / Justera / Hoppade över), and at the bottom "Slutför passet"
 * (ghost until every row has a verdict, then the ONE primary) → the completion sheet (RPE 1–10 +
 * note) → POST complete → back to Idag. A session that is no longer in progress renders as its
 * read-only record instead (one URL, both states). "Avbryt passet" is a small secondary action.
 */
export function SessionPage() {
  const { sessionId = '' } = useParams<{ sessionId: string }>()
  const { t } = useTranslation(['sessions', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const q = useSession(orgId, sessionId)

  if (q.isLoading) return <p className="mt-6 text-[0.9rem] text-muted">{t('common:loading')}</p>
  if (q.isError || !q.data) {
    return (
      <div className="mt-6">
        <EmptyState text={t('sessions:session.notFound')} action={<Link to={href('/train')} className={buttonClass({ variant: 'ghost' })}>{t('common:nav.today')}</Link>} />
      </div>
    )
  }
  if (q.data.status !== 'in_progress') {
    return (
      <div className="mt-4">
        <Link to={href('/train/history')} className="link-arrow inline-flex min-h-[44px] items-center">{t('sessions:history.title')}</Link>
        <div className="mt-4"><SessionRecord session={q.data} /></div>
      </div>
    )
  }
  return <ActiveSession orgId={orgId} session={q.data} />
}

function ActiveSession({ orgId, session: s }: { orgId: string; session: Session }) {
  const { t, i18n } = useTranslation(['sessions', 'common'])
  const href = useOrgHref()
  const navigate = useNavigate()
  const verdict = useRecordVerdict(orgId, s.id)
  const complete = useCompleteSession(orgId, s.id)
  const abandon = useAbandonSession(orgId)
  const [error, setError] = useState<string | null>(null)
  const [sheet, setSheet] = useState(false)
  const [confirmAbandon, setConfirmAbandon] = useState(false)
  const [rpe, setRpe] = useState('')
  const [notes, setNotes] = useState('')
  const labels = supersetLabels(s.snapshot.rows.map((r) => r.superset_group))
  const allAnswered = s.summary.rows_total > 0 && s.summary.rows_logged >= s.summary.rows_total

  function fail(err: unknown) {
    const code = err instanceof ApiError ? err.code : 'generic'
    setError(t(`sessions:errors.${['cursor_moved', 'not_in_progress', 'invalid_transition'].includes(code) ? code : 'generic'}`))
  }

  async function onVerdict(position: number, v: VerdictInput) {
    setError(null)
    try {
      await verdict.mutateAsync({ position, verdict: v })
    } catch (err) {
      fail(err)
    }
  }

  async function onComplete() {
    setError(null)
    const n = parseNum(rpe)
    try {
      await complete.mutateAsync({ rpe_session: n, athlete_notes: notes.trim() || null })
      navigate(href('/train'))
    } catch (err) {
      fail(err)
    }
  }

  async function onAbandon() {
    setError(null)
    try {
      await abandon.mutateAsync(s.id)
      navigate(href('/train'))
    } catch (err) {
      fail(err)
    }
  }

  return (
    <div className="pb-8">
      <div className="mt-4 flex items-baseline justify-between gap-4">
        <h1 className="text-[clamp(1.7rem,1.3rem+1.6vw,2.4rem)] leading-[1.1]">{sessionTitle(s, t)}</h1>
        <div className="flex shrink-0 items-center gap-1">
          <span className="font-mono text-[0.78rem] tracking-[0.04em] uppercase text-faint">{t('sessions:session.progressShort', { done: s.summary.rows_logged, total: s.summary.rows_total })}</span>
          {s.workout_id ? <FavoriteStar orgId={orgId} workoutId={s.workout_id} onError={() => setError(t('sessions:errors.generic'))} /> : null}
        </div>
      </div>
      <p className="mt-2 font-mono text-[0.8rem] tracking-[0.04em] uppercase text-faint">
        {s.program ? `${s.program.name} · ` : ''}{s.day?.label && s.day.label !== s.workout.name ? `${s.workout.name} · ` : ''}{t('sessions:session.startedAt', { time: formatTime(s.started_at, i18n.language) })}
      </p>
      <CoverImage variant="hero" url={s.workout_cover_url} name={s.workout.name} className="mt-4" />
      {s.snapshot.day?.notes ? <p className="mt-3 text-[0.95rem] leading-[1.6] text-muted whitespace-pre-line">{s.snapshot.day.notes}</p> : null}
      {s.snapshot.workout.description ? <p className="mt-3 text-[0.95rem] leading-[1.6] text-muted whitespace-pre-line">{s.snapshot.workout.description}</p> : null}
      <p className="mt-4 text-[0.85rem] text-faint">{t('sessions:session.tapForDetail')}</p>

      <ul className="mt-2 border-t border-line list-none p-0 m-0">
        {s.snapshot.rows.map((row, i) => (
          <SessionRow key={row.position} orgId={orgId} row={row} logs={s.logs} supersetLabel={labels[i]} pending={verdict.isPending} onVerdict={onVerdict} />
        ))}
      </ul>

      {error ? <p role="alert" className="mt-4 text-[0.9rem] text-danger">{error}</p> : null}

      <div className="mt-8 space-y-4">
        {!sheet ? (
          <Button type="button" size="athlete" variant={allAnswered ? 'primary' : 'ghost'} onClick={() => setSheet(true)}>{t('sessions:actions.complete')}</Button>
        ) : (
          <div className="rounded border border-line p-5 space-y-4 animate-fade-up" data-testid="complete-sheet">
            <p className="font-display text-[1.3rem] leading-[1.15] text-ink">{t('sessions:complete.title')}</p>
            {!allAnswered ? <p className="text-[0.9rem] text-muted">{t('sessions:complete.hint')}</p> : null}
            <div>
              <p className="eyebrow eyebrow--faint mb-2">{t('sessions:complete.rpe')}</p>
              <RpeScale value={rpe} onChange={setRpe} />
            </div>
            <label className="block">
              <span className="eyebrow eyebrow--faint mb-2 block">{t('sessions:complete.notes')}</span>
              <Textarea rows={3} value={notes} maxLength={SESSION_LIMITS.athleteNotesMax} onChange={(e) => setNotes(e.target.value)} placeholder={t('sessions:complete.notesPlaceholder')} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <Button type="button" variant="ghost" size="athlete" onClick={() => setSheet(false)}>{t('sessions:actions.close')}</Button>
              <Button type="button" size="athlete" onClick={() => void onComplete()} loading={complete.isPending}>{t('sessions:actions.completeConfirm')}</Button>
            </div>
          </div>
        )}
        {!confirmAbandon ? (
          <button type="button" onClick={() => setConfirmAbandon(true)} className="block min-h-[44px] w-full text-center text-[0.9rem] text-muted hover:text-danger [touch-action:manipulation]">
            {t('sessions:actions.abandon')}
          </button>
        ) : (
          <div className="rounded border border-danger/40 p-4 space-y-3">
            <p className="text-[0.9rem] text-ink">{t('sessions:actions.abandonConfirm')}</p>
            <div className="grid grid-cols-2 gap-3">
              <Button type="button" variant="ghost" size="athlete" onClick={() => setConfirmAbandon(false)}>{t('common:actions.cancel')}</Button>
              <Button type="button" variant="danger" size="athlete" onClick={() => void onAbandon()} loading={abandon.isPending}>{t('sessions:actions.abandon')}</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/** 1–10 as ten ≥44px cells — one tap, no keyboard. */
function RpeScale({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="grid grid-cols-5 gap-2" role="radiogroup">
      {Array.from({ length: 10 }, (_, i) => String(i + 1)).map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          onClick={() => onChange(value === n ? '' : n)}
          className={`min-h-[44px] rounded border font-mono text-[0.95rem] tabular-nums transition-colors duration-200 [touch-action:manipulation] ${value === n ? 'bg-ink text-paper border-ink' : 'border-line text-ink hover:border-ink'}`}
        >
          {n}
        </button>
      ))}
    </div>
  )
}
