import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { formatDate, sessionTitle, summaryLabel } from '@/lib/session'
import { apiErrorText } from '@/lib/api-errors'
import { useMySessions, type SessionListItem } from '@/hooks/useSessions'
import { Badge } from '@/components/ui/Badge'
import { EmptyState } from '@/components/ui/EmptyState'

/**
 * `/train/history` — my sessions newest first as stacked rows (title · date · "5 av 6 klara" ·
 * a badge for abandoned / in progress). Tapping opens the record; an in-progress row resumes.
 */
export function HistoryPage() {
  const { t } = useTranslation(['sessions', 'common'])
  const { orgId } = useActiveOrg()
  const list = useMySessions(orgId, { limit: '100' })
  const rows = list.data ?? []
  return (
    <>
      <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-4 mb-6">{t('sessions:history.title')}</h1>
      {list.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {list.isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(list.error)}</p> : null}
      {list.data && rows.length === 0 ? <EmptyState text={t('sessions:history.empty')} /> : null}
      {rows.length > 0 ? (
        <ul className="border-t border-line list-none p-0 m-0 animate-fade-up">
          {rows.map((s) => <HistoryRow key={s.id} orgId={orgId} session={s} />)}
        </ul>
      ) : null}
    </>
  )
}

function HistoryRow({ session: s }: { orgId: string; session: SessionListItem }) {
  const { t, i18n } = useTranslation(['sessions'])
  const href = useOrgHref()
  const to = s.status === 'in_progress' ? href(`/train/session/${s.id}`) : href(`/train/history/${s.id}`)
  return (
    <li className="border-b border-line" data-testid="history-row">
      <Link to={to} className="flex min-h-[64px] items-center justify-between gap-4 py-4 [touch-action:manipulation]">
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-display text-[1.15rem] leading-[1.2] text-ink">{sessionTitle(s, t)}</span>
            {s.status !== 'completed' ? <Badge variant={s.status === 'in_progress' ? 'accent' : 'faint'}>{t(`sessions:status.${s.status}`)}</Badge> : null}
          </span>
          <span className="mt-1 block font-mono text-[0.78rem] tracking-[0.04em] uppercase text-faint">{formatDate(s.started_at, i18n.language)}{s.program ? ` · ${s.program.name}` : ''}</span>
        </span>
        <span className="shrink-0 font-mono text-[0.8rem] text-muted">{summaryLabel(s.summary, t)}</span>
      </Link>
    </li>
  )
}
