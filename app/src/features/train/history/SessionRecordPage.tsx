import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { POST_LIMITS, useCorrectSession, useDeleteSession, useSession, useUpdatePost, useUpdateSessionNotes, type Session } from '@/hooks/useSessions'
import { NumberInput } from '@/components/ui/NumberInput'
import { Textarea } from '@/components/ui/Textarea'
import { SessionMediaPicker } from '@/features/train/session/media/SessionMediaPicker'
import { useStartFlow } from '@/features/train/session/useStartFlow'
import { Button, buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { SessionRecord } from '@/features/sessions/SessionRecord'
import { FavoriteStar } from '@/features/train/favorites/FavoriteStar'
import { SessionQuestions } from './SessionQuestions'
import { useBringBack } from './useBringBack'

/**
 * `/train/history/:sessionId` — the record + "Rätta passet" for a completed session (POST correct
 * → a new in-progress session → the session page). An in-progress id lands on the session page
 * instead; one that was stopped is continued from here ("Fortsätt passet": restored, in progress
 * again). "Ändra inlägget" (social 2026-11-26) opens the post in place: its description and the
 * images / videos — the logged training itself is changed only through "Rätta".
 */
export function SessionRecordPage() {
  const { sessionId = '' } = useParams<{ sessionId: string }>()
  const { t } = useTranslation(['sessions', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const q = useSession(orgId, sessionId)
  const correct = useCorrectSession(orgId)
  const flow = useStartFlow(orgId)
  const back = useBringBack(orgId)
  const [error, setError] = useState<string | null>(null)

  async function onCorrect() {
    setError(null)
    await flow.begin(() => correct.mutateAsync(sessionId), (err) => {
      setError(t(`sessions:errors.${err instanceof ApiError && ['session_in_progress', 'invalid_transition'].includes(err.code) ? err.code : 'generic'}`))
    })
  }

  if (q.isLoading) return <p className="mt-6 text-[0.9rem] text-muted">{t('common:loading')}</p>
  if (!q.data) {
    return <div className="mt-6"><EmptyState text={t('sessions:history.notFound')} action={<Link to={href('/train/history')} className={buttonClass({ variant: 'ghost' })}>{t('sessions:history.title')}</Link>} /></div>
  }
  const s = q.data
  return (
    <div className="mt-4 pb-8">
      <div className="flex items-center justify-between gap-3">
        <Link to={href('/train/history')} className="link-arrow inline-flex min-h-[44px] items-center">{t('sessions:history.title')}</Link>
        {s.workout_id ? <FavoriteStar orgId={orgId} workoutId={s.workout_id} onError={() => setError(t('sessions:errors.generic'))} /> : null}
      </div>
      {/* the questions first: the person came here to answer them (Erik 2026-12-17) */}
      {s.status === 'completed' && !s.is_test ? <SessionQuestions orgId={orgId} sessionId={s.id} onCorrect={() => void onCorrect()} /> : null}
      <div className="mt-4"><SessionRecord session={s} /></div>
      {s.status === 'completed' ? <TestToggle orgId={orgId} session={s} /> : null}
      {s.status === 'in_progress' ? (
        <div className="mt-8"><Link to={href(`/train/session/${s.id}`)} className={buttonClass({ size: 'athlete' })}>{t('sessions:actions.resume')}</Link></div>
      ) : null}
      {s.status === 'abandoned' ? (
        <div className="mt-8 space-y-2">
          <Button type="button" size="athlete" onClick={() => void back.bringBack(s.id, true)} loading={back.busy}>{t('sessions:actions.resume')}</Button>
          {back.error ? <p role="alert" className="text-[0.9rem] text-danger">{back.error.text}</p> : null}
          {back.sheet}
        </div>
      ) : null}
      {s.status === 'completed' ? <NotesEditor orgId={orgId} session={s} /> : null}
      {s.status === 'completed' ? <PostEditor orgId={orgId} session={s} /> : null}
      {s.status === 'completed' ? (
        <div className="mt-8 space-y-2">
          <Button type="button" variant="ghost" size="athlete" onClick={() => void onCorrect()} loading={flow.busy}>{t('sessions:actions.correct')}</Button>
          <p className="text-[0.85rem] text-faint">{t('sessions:actions.correctHint')}</p>
          {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
          {flow.sheet}
        </div>
      ) : null}
      {s.status !== 'in_progress' ? <DeleteSession orgId={orgId} session={s} /> : null}
    </div>
  )
}

/**
 * "Det här var ett test" — a test run is kept but counts in nothing: not in the statistics, not in
 * the abilities (no question, no estimate from its sets) and not in the feed. A switch, saved at once.
 */
export function TestToggle({ orgId, session: s }: { orgId: string; session: Session }) {
  const { t } = useTranslation(['sessions'])
  const save = useUpdateSessionNotes(orgId, s.id)
  const [error, setError] = useState<string | null>(null)
  const on = s.is_test
  async function toggle() {
    setError(null)
    try { await save.mutateAsync({ is_test: !on }) } catch { setError(t('sessions:errors.generic')) }
  }
  return (
    <div className="mt-8 border-t border-line pt-2" data-testid="test-toggle">
      <button
        type="button" role="switch" aria-checked={on} disabled={save.isPending} onClick={() => void toggle()}
        className="flex min-h-[64px] w-full cursor-pointer items-center gap-4 py-3 text-left [touch-action:manipulation] active:bg-paper-2 disabled:opacity-60"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[0.98rem] font-medium text-ink">{t('sessions:record.isTest')}</span>
          <span className="mt-0.5 block text-[0.85rem] leading-[1.45] text-muted">{t('sessions:record.isTestHint')}</span>
        </span>
        <span aria-hidden="true" className={`relative h-7 w-12 shrink-0 rounded-full transition-colors duration-200 ${on ? 'bg-accent' : 'bg-paper-3'}`}>
          <span className={`absolute top-1 h-5 w-5 rounded-full bg-surface shadow-card transition-[left] duration-200 ${on ? 'left-6' : 'left-1'}`} />
        </span>
      </button>
      {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
    </div>
  )
}

/** "Radera passet" — asks once, then back to the history with "Ångra" on top (the delete is soft). */
function DeleteSession({ orgId, session: s }: { orgId: string; session: Session }) {
  const { t } = useTranslation(['sessions'])
  const href = useOrgHref()
  const navigate = useNavigate()
  const del = useDeleteSession(orgId)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onDelete() {
    setError(null)
    try {
      await del.mutateAsync(s.id)
      navigate(href('/train/history'), { state: { deletedSessionId: s.id, unfinished: s.status !== 'completed' } })
    } catch {
      setError(t('sessions:errors.generic'))
    }
  }

  return (
    <div className="mt-10 border-t border-line pt-6 space-y-3" data-testid="delete-session">
      {asking ? (
        <>
          <p className="text-[0.95rem] text-ink">{t('sessions:delete.confirm')}</p>
          <div className="flex flex-wrap gap-3">
            <Button type="button" variant="danger" onClick={() => void onDelete()} loading={del.isPending}>{t('sessions:delete.yes')}</Button>
            <Button type="button" variant="ghost" onClick={() => setAsking(false)}>{t('sessions:actions.back')}</Button>
          </div>
        </>
      ) : (
        <Button type="button" variant="danger" size="athlete" onClick={() => setAsking(true)}>{t('sessions:delete.action')}</Button>
      )}
      {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
    </div>
  )
}

/** The note and how hard it felt, changed directly — the sets and the date stay (no "Rätta"). */
function NotesEditor({ orgId, session: s }: { orgId: string; session: Session }) {
  const { t } = useTranslation(['sessions', 'common'])
  const save = useUpdateSessionNotes(orgId, s.id)
  const [open, setOpen] = useState(false)
  const [notes, setNotes] = useState(s.athlete_notes ?? '')
  const [rpe, setRpe] = useState(s.rpe_session === null ? '' : String(s.rpe_session))
  const [error, setError] = useState<string | null>(null)

  async function onSave() {
    setError(null)
    const n = rpe.trim() === '' ? null : Number(rpe.replace(',', '.'))
    if (n !== null && (!Number.isFinite(n) || n < 1 || n > 10 || Math.round(n * 2) !== n * 2)) {
      setError(t('sessions:record.rpeInvalid'))
      return
    }
    try {
      await save.mutateAsync({ athlete_notes: notes.trim() || null, rpe_session: n })
      setOpen(false)
    } catch {
      setError(t('sessions:errors.generic'))
    }
  }

  if (!open) {
    return (
      <div className="mt-8">
        <Button type="button" variant="ghost" size="athlete" data-testid="edit-notes" onClick={() => { setNotes(s.athlete_notes ?? ''); setRpe(s.rpe_session === null ? '' : String(s.rpe_session)); setOpen(true) }}>{t('sessions:record.editNotes')}</Button>
      </div>
    )
  }
  return (
    <section className="mt-8 space-y-5 border-t border-line pt-6" data-testid="notes-editor" aria-label={t('sessions:record.editNotes')}>
      <label className="block">
        <span className="mb-2 block text-[0.95rem] font-medium text-ink">{t('sessions:record.notesSecret')}</span>
        <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <label className="block max-w-[12rem]">
        <span className="mb-2 block text-[0.95rem] font-medium text-ink">{t('sessions:record.rpeLabel')}</span>
        <NumberInput mode="decimal" widthClass="w-[88px]" value={rpe} onChange={(e) => setRpe(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-3">
        <Button type="button" onClick={() => void onSave()} loading={save.isPending}>{t('common:actions.save')}</Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>{t('sessions:actions.close')}</Button>
      </div>
      {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
    </section>
  )
}

/** The post of a completed session, edited in place: the description (Spara) and the media (live). */
function PostEditor({ orgId, session: s }: { orgId: string; session: Session }) {
  const { t } = useTranslation(['sessions', 'common'])
  const update = useUpdatePost(orgId, s.id)
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(s.post?.description ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const dirty = text.trim() !== (s.post?.description ?? '')

  async function onSave() {
    setError(null)
    setSaved(false)
    try {
      await update.mutateAsync(text.trim() || null)
      setSaved(true)
    } catch {
      setError(t('sessions:errors.generic'))
    }
  }

  if (!open) {
    return (
      <div className="mt-8">
        <Button type="button" variant="ghost" size="athlete" onClick={() => { setText(s.post?.description ?? ''); setOpen(true) }} data-testid="edit-post">{t('sessions:record.editPost')}</Button>
      </div>
    )
  }
  return (
    <section className="mt-8 space-y-5 border-t border-line pt-6" data-testid="post-editor" aria-label={t('sessions:record.editPost')}>
      <label className="block">
        <span className="block text-[0.95rem] font-medium text-ink">{t('sessions:complete.description')}</span>
        <span className="mb-2 block text-[0.85rem] text-muted">{t('sessions:complete.descriptionHint')}</span>
        <Textarea rows={3} value={text} maxLength={POST_LIMITS.descriptionMax} onChange={(e) => { setText(e.target.value); setSaved(false) }} placeholder={t('sessions:complete.descriptionPlaceholder')} />
      </label>
      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => void onSave()} loading={update.isPending} disabled={!dirty}>{t('common:actions.save')}</Button>
        {saved && !dirty ? <span className="text-[0.9rem] text-accent" role="status">{t('sessions:record.saved')}</span> : null}
      </div>
      {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
      <div>
        <p className="mb-2 text-[0.95rem] font-medium text-ink">{t('sessions:media.title')}</p>
        <SessionMediaPicker orgId={orgId} session={s} look="plain" />
      </div>
      <Button type="button" variant="ghost" size="athlete" onClick={() => setOpen(false)}>{t('sessions:actions.close')}</Button>
    </section>
  )
}
