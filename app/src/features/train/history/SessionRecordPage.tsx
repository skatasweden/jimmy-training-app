import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { POST_LIMITS, useCorrectSession, useSession, useUpdatePost, type Session } from '@/hooks/useSessions'
import { Textarea } from '@/components/ui/Textarea'
import { SessionMediaPicker } from '@/features/train/session/media/SessionMediaPicker'
import { useStartFlow } from '@/features/train/session/useStartFlow'
import { Button, buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { SessionRecord } from '@/features/sessions/SessionRecord'
import { FavoriteStar } from '@/features/train/favorites/FavoriteStar'

/**
 * `/train/history/:sessionId` — the record + "Rätta passet" for a completed session (POST correct
 * → a new in-progress session → the session page). An in-progress id lands on the session page
 * instead. "Ändra inlägget" (social 2026-11-26) opens the post in place: its description and the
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
  const [error, setError] = useState<string | null>(null)

  async function onCorrect() {
    setError(null)
    await flow.begin(() => correct.mutateAsync(sessionId), (err) => {
      setError(t(`sessions:errors.${err instanceof ApiError && ['session_in_progress', 'invalid_transition'].includes(err.code) ? err.code : 'generic'}`))
    })
  }

  if (q.isLoading) return <p className="mt-6 text-[0.9rem] text-muted">{t('common:loading')}</p>
  if (q.isError || !q.data) {
    return <div className="mt-6"><EmptyState text={t('sessions:history.notFound')} action={<Link to={href('/train/history')} className={buttonClass({ variant: 'ghost' })}>{t('sessions:history.title')}</Link>} /></div>
  }
  const s = q.data
  return (
    <div className="mt-4 pb-8">
      <div className="flex items-center justify-between gap-3">
        <Link to={href('/train/history')} className="link-arrow inline-flex min-h-[44px] items-center">{t('sessions:history.title')}</Link>
        {s.workout_id ? <FavoriteStar orgId={orgId} workoutId={s.workout_id} onError={() => setError(t('sessions:errors.generic'))} /> : null}
      </div>
      <div className="mt-4"><SessionRecord session={s} /></div>
      {s.status === 'in_progress' ? (
        <div className="mt-8"><Link to={href(`/train/session/${s.id}`)} className={buttonClass({ size: 'athlete' })}>{t('sessions:actions.resume')}</Link></div>
      ) : null}
      {s.status === 'completed' ? <PostEditor orgId={orgId} session={s} /> : null}
      {s.status === 'completed' ? (
        <div className="mt-8 space-y-2">
          <Button type="button" variant="ghost" size="athlete" onClick={() => void onCorrect()} loading={flow.busy}>{t('sessions:actions.correct')}</Button>
          <p className="text-[0.85rem] text-faint">{t('sessions:actions.correctHint')}</p>
          {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
          {flow.sheet}
        </div>
      ) : null}
    </div>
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
