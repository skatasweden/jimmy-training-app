import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { useSession } from '@/hooks/useSessions'
import { EmptyState } from '@/components/ui/EmptyState'
import { SessionRecord } from '@/features/sessions/SessionRecord'

/** `/coach/athletes/:userId/sessions/:sessionId` — the athlete's session record in coach chrome (read-only; a coach never writes a log). */
export function CoachSessionPage() {
  const { userId = '', sessionId = '' } = useParams<{ userId: string; sessionId: string }>()
  const { t } = useTranslation(['sessions', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const q = useSession(orgId, sessionId)
  return (
    <div>
      <Link to={href(`/coach/athletes/${userId}`)} className="link-arrow">{t('common:actions.back')}</Link>
      <div className="mt-6 max-w-[720px]">
        {q.isLoading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
        {q.isError || (q.isFetched && !q.data) ? <EmptyState text={t('sessions:session.notFound')} /> : null}
        {q.data ? (
          <>
            <p className="eyebrow eyebrow--faint mb-3">{q.data.athlete.display_name}</p>
            <SessionRecord session={q.data} />
          </>
        ) : null}
      </div>
    </div>
  )
}
