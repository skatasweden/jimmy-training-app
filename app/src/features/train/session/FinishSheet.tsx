import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { POST_LIMITS, SESSION_LIMITS, useSession, type Session } from '@/hooks/useSessions'
import { formatClock, formatNumber } from '@/lib/coach'
import { breakAfterSlash } from '@/lib/text'
import { formatTitle, resultLine, rowBlocks } from '@/lib/wod'
import { Sheet } from '@/components/ui/Sheet'
import { Textarea } from '@/components/ui/Textarea'
import { DANGER_SMALL, PRIMARY, QUIET, QUIET_SMALL } from '@/components/soft/soft'
import { SessionMediaPicker } from './media/SessionMediaPicker'
import { isStale, lastActivity } from './stale'

/**
 * "Slutför passet" (spec 2026-11-26 social §5.4): what the session came to (time, sets, kilos
 * lifted), how heavy it felt (1–10, one tap), the DESCRIPTION the people who follow you see in the
 * feed, the SECRET note only you see, the images and videos (add from the library or take them
 * with the camera — they upload at once) — then the ONE green button, which waits while a file is
 * still on its way. Opens from the button at the bottom of the session, at any time — never by
 * itself; what is not logged yet stands first, so nothing is missed by mistake. A correction
 * ("Rätta") opens with the original's rating, note AND description filled in, so the person sees
 * what is already published and can change or clear it; the field is sent as it stands. Until the
 * original's description has loaded (or if it cannot be read) an untouched field is left out,
 * which keeps the original's.
 */
export interface FinishDraft { rpe?: number | null; notes?: string; description?: string }

/** What a session is finished with: what was written, else what it already had. No description at all = leave the post's as it is. */
export function finishInput(s: Session, draft: FinishDraft, published?: string | null): { rpe_session: number | null; athlete_notes: string | null; description?: string | null } {
  const description = draft.description ?? published
  return {
    rpe_session: draft.rpe === undefined ? s.rpe_session ?? null : draft.rpe,
    athlete_notes: (draft.notes ?? s.athlete_notes ?? '').trim() || null,
    ...(description === undefined ? {} : { description: description?.trim() || null }),
  }
}

export function FinishSheet({ orgId, session: s, allDone, missing, pending, error, draft, onDraft, uncounted, onCount, onClose, onComplete, onLater, onDiscard, onKeep, discarding = false }: {
  orgId: string
  session: Session
  allDone: boolean
  /** What is not logged, card by card: "Knäböj", "set 3 och 4 saknas". */
  missing: Array<{ key: string; name: string; what: string }>
  pending: boolean
  /** Why the last save (or a tick) did not go through. */
  error: string | null
  draft: FinishDraft
  onDraft: (change: FinishDraft) => void
  /** "As many as possible" sets that are done without a number, and the way to the first of them. */
  uncounted: number
  onCount: () => void
  onClose: () => void
  onComplete: (input: ReturnType<typeof finishInput>) => void
  onLater: () => void
  onDiscard: () => void
  /** "Avbryt" on the question: a discard that has not gone out yet is taken back. */
  onKeep: () => void
  discarding?: boolean
}) {
  const { t, i18n } = useTranslation(['sessions', 'workouts', 'common'])
  const results = rowBlocks(s.snapshot.rows, s.snapshot.blocks).flatMap(({ group, format, rows }) => {
    const r = format ? s.block_results?.[group!] : undefined
    return format && r ? [{ group, title: formatTitle(format, rows, t as never), score: resultLine(format, rows, r, t as never) }] : []
  })
  const rpe = draft.rpe === undefined ? s.rpe_session ?? null : draft.rpe
  // A correction's post is still the original's: read it to show what is already published.
  const original = useSession(orgId, s.corrects_session_id ?? undefined)
  const published = !s.corrects_session_id ? null : original.isSuccess ? original.data?.post?.description ?? null : undefined
  const [uploading, setUploading] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const onBusy = useCallback((busy: boolean) => setUploading(busy), [])
  const performed = s.logs.filter((l) => l.outcome !== 'skipped')
  const lifted = performed.reduce((sum, l) => sum + (l.reps ?? 0) * (l.weight_kg ?? 0), 0)
  const seconds = trainingSeconds(s)
  const stats: Array<[string, string]> = [
    [t('sessions:finish.time'), formatClock(seconds)],
    [t('sessions:finish.sets'), String(performed.length)],
    ...(lifted > 0 ? [[t('sessions:finish.lifted'), `${formatNumber(Math.round(lifted), i18n.language)} kg`] as [string, string]] : []),
  ]
  return (
    <Sheet label={t('sessions:player.end')} closeLabel={t('sessions:actions.close')} onClose={onClose}>
      <div className="space-y-5 pt-4" data-testid="complete-sheet">
        {/* The sheet's own title row already says "Slutför passet" — the big line is only the praise. */}
        {allDone
          ? <p className="font-display text-[1.7rem] font-semibold leading-[1.1] text-ink">{t('sessions:finish.titleDone')}</p>
          : (
            <div data-testid="finish-missing">
              <p className="font-display text-[1.5rem] font-semibold leading-[1.15] text-ink">{t('sessions:view.missingTitle')}</p>
              <p className="mt-1 text-[0.95rem] text-muted">{t('sessions:view.missingHint')}</p>
              <ul className="m-0 mt-3 list-none divide-y divide-line-soft rounded-control bg-surface px-4 py-1 shadow-card">
                {missing.map((m) => (
                  <li key={m.key} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2.5 text-[0.95rem] leading-[1.35]">
                    <span className="min-w-0 text-ink">{breakAfterSlash(m.name)}</span><span className="tabular-nums text-muted">{m.what}</span>
                  </li>
                ))}
              </ul>
              <button type="button" onClick={onClose} className={`${QUIET} mt-3 w-full`}>{t('sessions:view.backToSession')}</button>
            </div>
          )}
        <dl className="m-0 grid gap-2" style={{ gridTemplateColumns: `repeat(${stats.length}, minmax(0, 1fr))` }}>
          {stats.map(([label, value]) => (
            <div key={label} className="rounded-control bg-surface px-1 py-3.5 text-center shadow-card min-[360px]:px-2">
              {/* three cards across 320px are 88px each: a five-digit "10800 kg" needs the smaller size to stay inside */}
              <dd className="m-0 whitespace-nowrap font-display text-[1.05rem] font-medium leading-none tabular-nums text-ink min-[360px]:text-[1.3rem]">{value}</dd>
              <dt className="mt-1.5 text-[0.8rem] text-muted">{label}</dt>
            </div>
          ))}
        </dl>
        {results.length > 0 ? (
          <ul className="m-0 list-none space-y-2 rounded-control bg-surface p-4 shadow-card" data-testid="finish-results">
            {results.map((r) => (
              <li key={r.group} className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="text-[0.95rem] text-muted">{r.title}</span>
                <span className="font-display text-[1.15rem] font-semibold tabular-nums text-ink">{r.score}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {uncounted > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-control bg-surface p-4 shadow-card" data-testid="finish-uncounted">
            <p className="min-w-0 flex-1 basis-[60%] text-[0.95rem] text-ink">{t('sessions:finish.uncounted', { count: uncounted })}</p>
            <button type="button" onClick={onCount} className={QUIET_SMALL}>{t('sessions:finish.count')}</button>
          </div>
        ) : null}
        <div>
          <p className="mb-2 text-[0.95rem] font-medium text-ink">{t('sessions:complete.rpe')}</p>
          <div className="grid grid-cols-5 gap-2" role="radiogroup" aria-label={t('sessions:complete.rpe')}>
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
              <button
                key={n} type="button" role="radio" aria-checked={rpe === n} onClick={() => onDraft({ rpe: rpe === n ? null : n })}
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
          <Textarea rows={3} className="!resize-none !rounded-control !border-transparent !bg-surface shadow-card" value={draft.description ?? published ?? ''} maxLength={POST_LIMITS.descriptionMax} onChange={(e) => onDraft({ description: e.target.value })} placeholder={t('sessions:complete.descriptionPlaceholder')} data-testid="finish-description" />
        </label>
        <label className="block">
          <span className="flex items-center gap-1.5 text-[0.95rem] font-medium text-ink"><LockIcon />{t('sessions:complete.notes')}</span>
          <span className="mb-2 block text-[0.85rem] text-muted">{t('sessions:complete.notesHint')}</span>
          <Textarea rows={2} className="!resize-none !rounded-control !border-transparent !bg-surface shadow-card" value={draft.notes ?? s.athlete_notes ?? ''} maxLength={SESSION_LIMITS.athleteNotesMax} onChange={(e) => onDraft({ notes: e.target.value })} placeholder={t('sessions:complete.notesPlaceholder')} data-testid="finish-notes" />
        </label>
        <div>
          <p className="mb-2 text-[0.95rem] font-medium text-ink">{t('sessions:media.title')}</p>
          <SessionMediaPicker orgId={orgId} session={s} onBusyChange={onBusy} />
        </div>
        {error ? <p role="alert" className="rounded-control bg-danger/10 px-4 py-3 text-[0.95rem] text-danger">{error}</p> : null}
        <button
          type="button" disabled={pending || uploading}
          onClick={() => onComplete(finishInput(s, draft, published))}
          className={PRIMARY}
        >
          {pending ? t('common:loading') : uploading ? t('sessions:complete.waitingForUpload') : t('sessions:player.save')}
        </button>
        <div className="space-y-2" data-testid="finish-other-ways">
          <button type="button" onClick={onLater} className={`${QUIET} w-full`}>{t('sessions:player.later')}</button>
          {!confirmDiscard ? (
            <button type="button" onClick={() => setConfirmDiscard(true)} className="block min-h-[44px] w-full text-center text-[0.95rem] text-muted underline decoration-line underline-offset-4 [touch-action:manipulation]">{t('sessions:player.discard')}</button>
          ) : (
            // the question opens at the foot of a long sheet — bring it into view so the answer is on screen
            <div ref={intoView} className="rounded-control bg-danger/10 p-4" data-testid="discard-confirm">
              <p className="text-[0.95rem] text-ink">{t('sessions:player.discardConfirm')}</p>
              {(s.media?.length ?? 0) > 0 ? <p className="mt-1 text-[0.95rem] text-ink" data-testid="abandon-media-note">{t('sessions:actions.abandonMedia')}</p> : null}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" onClick={() => { onKeep(); setConfirmDiscard(false) }} className={QUIET_SMALL}>{t('common:actions.cancel')}</button>
                <button type="button" onClick={onDiscard} disabled={discarding} className={DANGER_SMALL}>{t('sessions:player.discardYes')}</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Sheet>
  )
}

/**
 * The time the session came to: start to now — or, for a session that stood open, start to its
 * last set (the server dates it the same way: server/session/times.ts).
 */
function trainingSeconds(s: Session): number {
  const start = new Date(s.started_at).getTime()
  const end = isStale(s) ? lastActivity(s) : Date.now()
  return Math.max(0, Math.round((end - start) / 1000))
}

/** A stable ref callback: runs once when the element mounts. */
const intoView = (el: HTMLElement | null) => el?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })

/** A small padlock beside the secret note's name. */
function LockIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-muted">
      <rect x="5" y="11" width="14" height="9.5" rx="2.5" /><path d="M8.5 11V8a3.5 3.5 0 017 0v3" />
    </svg>
  )
}
