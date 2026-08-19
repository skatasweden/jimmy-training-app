import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { useCorrectSession, useSession } from '@/hooks/useSessions'
import { Button, buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { SessionRecord } from '@/features/sessions/SessionRecord'
import { FavoriteStar } from '@/features/train/favorites/FavoriteStar'

/**
 * `/train/history/:sessionId` — the read-only record + "Rätta passet" for a completed session
 * (POST correct → a new in-progress session → the session page). An in-progress id lands on the
 * session page instead.
 */
export function SessionRecordPage() {
  const { sessionId = '' } = useParams<{ sessionId: string }>()
  const { t } = useTranslation(['sessions', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const navigate = useNavigate()
  const q = useSession(orgId, sessionId)
  const correct = useCorrectSession(orgId)
  const [error, setError] = useState<string | null>(null)

  async function onCorrect() {
    setError(null)
    try {
      const s = await correct.mutateAsync(sessionId)
      navigate(href(`/train/session/${s.id}`))
    } catch (err) {
      if (err instanceof ApiError && err.code === 'session_in_progress') {
        const open = (err.body as { session_id?: string } | undefined)?.session_id
        if (open) { navigate(href(`/train/session/${open}`)); return }
      }
      setError(t(`sessions:errors.${err instanceof ApiError && ['session_in_progress', 'invalid_transition'].includes(err.code) ? err.code : 'generic'}`))
    }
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
      {s.status === 'completed' ? (
        <div className="mt-8 space-y-2">
          <Button type="button" variant="ghost" size="athlete" onClick={() => void onCorrect()} loading={correct.isPending}>{t('sessions:actions.correct')}</Button>
          <p className="text-[0.85rem] text-faint">{t('sessions:actions.correctHint')}</p>
          {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
        </div>
      ) : null}
    </div>
  )
}
