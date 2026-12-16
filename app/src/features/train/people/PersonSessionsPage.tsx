import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { ApiError } from '@/lib/api-client'
import { formatDate, sessionTitle, summaryLabel } from '@/lib/session'
import { useContentName } from '@/hooks/useContentName'
import { usePerson, usePersonSession, usePersonSessions } from '@/hooks/useSocial'
import { EmptyState } from '@/components/ui/EmptyState'
import { SessionRecord } from '@/features/sessions/SessionRecord'

/**
 * `/o/:orgId/train/people/:userId/sessions` — the sessions of somebody who shares them with you
 * (the owner's list 2026-12-16 §7): newest first, the same rows as Historik. Never the secret note.
 * Not shared (or not any more) → the server answers 404 and the page says so calmly.
 */
export function PersonSessionsPage() {
  const { t, i18n } = useTranslation(['social', 'sessions', 'common'])
  const names = useContentName()
  const { userId = '' } = useParams<{ userId: string }>()
  const href = useOrgHref()
  const person = usePerson(userId)
  const list = usePersonSessions(userId)
  const hidden = list.error instanceof ApiError && list.error.status === 404
  return (
    <div className="pb-6">
      <div className="mt-4">
        <Link to={href(`/train/people/${userId}`)} className="link-arrow inline-flex min-h-[44px] items-center">{person.data?.person.display_name ?? t('common:actions.back')}</Link>
      </div>
      <h1 className="mt-4 mb-6 text-[clamp(2rem,1.5rem+2vw,2.6rem)]">{t('social:person.sessions')}</h1>
      {list.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {list.isError ? <EmptyState text={hidden ? t('social:person.sessionsHidden') : apiErrorText(list.error)} /> : null}
      {list.data && list.data.length === 0 ? <EmptyState text={t('social:person.sessionsEmpty')} /> : null}
      {list.data && list.data.length > 0 ? (
        <ul className="m-0 list-none border-t border-line p-0" data-testid="person-sessions">
          {list.data.map((s) => (
            <li key={s.id} className="border-b border-line">
              <Link to={href(`/train/people/${userId}/sessions/${s.id}`)} className="flex min-h-[64px] items-center justify-between gap-4 py-4 [touch-action:manipulation] active:bg-paper-2">
                <span className="min-w-0">
                  <span className="block font-display text-[1.15rem] leading-[1.2] text-ink">{sessionTitle(s, t, names)}</span>
                  <span className="mt-1 block font-mono text-[0.78rem] uppercase tracking-[0.04em] text-faint">{formatDate(s.started_at, i18n.language)}{s.program ? ` · ${names.program(s.program)}` : ''}</span>
                </span>
                <span className="shrink-0 font-mono text-[0.8rem] text-muted">{summaryLabel(s.summary, t)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/** `/o/:orgId/train/people/:userId/sessions/:sessionId` — one of their sessions, set by set: what was planned and done, how hard it felt. */
export function PersonSessionPage() {
  const { t } = useTranslation(['social', 'common'])
  const { userId = '', sessionId = '' } = useParams<{ userId: string; sessionId: string }>()
  const href = useOrgHref()
  const q = usePersonSession(userId, sessionId)
  const hidden = q.error instanceof ApiError && q.error.status === 404
  return (
    <div className="pb-8">
      <div className="mt-4">
        <Link to={href(`/train/people/${userId}/sessions`)} className="link-arrow inline-flex min-h-[44px] items-center">{t('social:person.sessions')}</Link>
      </div>
      {q.isLoading ? <p className="mt-6 text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {q.isError ? <div className="mt-6"><EmptyState text={hidden ? t('social:person.sessionsHidden') : apiErrorText(q.error)} /></div> : null}
      {q.data ? <div className="mt-4"><SessionRecord session={{ ...q.data, athlete_notes: null }} /></div> : null}
    </div>
  )
}
