import { useState, type ReactElement } from 'react'
import { CARD, LIST_CARD, LIST_ROW_PAD, QUIET, QUIET_SMALL } from '@/components/soft/soft'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { formatDate, sessionTitle, summaryLabel } from '@/lib/session'
import { itemName } from '@/lib/schedule'
import { apiErrorText } from '@/lib/api-errors'
import { useDeletedSessions, useMySessionHistory, type SessionListItem } from '@/hooks/useSessions'
import { useMySkippedItems } from '@/hooks/usePlan'
import type { SkippedItem } from '@/hooks/useAssignments'
import { Badge } from '@/components/ui/Badge'
import { EmptyState } from '@/components/ui/EmptyState'
import { useContentName } from '@/hooks/useContentName'
import { useBringBack } from './useBringBack'

/**
 * `/train/history` — my sessions AND skipped plan items merged into one chronological timeline
 * (newest first), stacked rows (title · date · "5 av 6 klara" · a badge for abandoned / in
 * progress). Tapping a session opens the record; an in-progress one resumes. Skipped items render
 * as a quiet, unlinked row (spec §4.2) — they never had a session.
 */
export function HistoryPage() {
  const { t } = useTranslation(['sessions', 'assignments', 'common'])
  const names = useContentName()
  const { orgId } = useActiveOrg()
  const list = useMySessionHistory(orgId)
  const skipped = useMySkippedItems(orgId)
  const isLoading = list.isLoading || skipped.isLoading
  const isError = (list.isError && !list.data) || skipped.isError
  const sessions = list.data?.pages.flat() ?? []
  // while older sessions are left to show, the skipped items stop where the sessions do
  const oldest = list.hasNextPage ? sessions[sessions.length - 1]?.started_at ?? '' : ''

  const rows: Array<{ at: string; el: ReactElement }> = [
    ...sessions.map((s) => ({ at: s.started_at, el: <HistoryRow key={`s-${s.id}`} orgId={orgId} session={s} /> })),
    ...(skipped.data ?? []).filter((i) => (i.status_changed_at ?? '') >= oldest).map((i) => ({ at: i.status_changed_at ?? '', el: <SkippedRow key={`k-${i.id}`} item={i} /> })),
  ].sort((a, b) => b.at.localeCompare(a.at))

  const loaded = list.data && skipped.data
  return (
    <>
      <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-4 mb-6">{t('sessions:history.title')}</h1>
      <UndoDelete orgId={orgId} />
      {isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(list.error ?? skipped.error)}</p> : null}
      {loaded && rows.length === 0 ? <EmptyState text={t('sessions:history.empty')} /> : null}
      {rows.length > 0 ? (
        <ul className={`${LIST_CARD} animate-fade-up`}>
          {rows.map((r) => r.el)}
        </ul>
      ) : null}
      {list.hasNextPage ? (
        <div className="mt-6 flex flex-col items-center gap-2">
          <button type="button" className={QUIET} disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage ? t('common:loading') : t('sessions:history.more')}</button>
          {list.isFetchNextPageError ? <p role="alert" className="text-[0.9rem] text-danger">{apiErrorText(list.error)}</p> : null}
        </div>
      ) : null}
      <DeletedSessions orgId={orgId} />
    </>
  )
}

/** "Passet raderades · Ångra" — shown once after a delete (the record page navigates here with the id). */
function UndoDelete({ orgId }: { orgId: string }) {
  const { t } = useTranslation(['sessions'])
  const location = useLocation()
  const navigate = useNavigate()
  const back = useBringBack(orgId, () => navigate(location.pathname, { replace: true, state: null }))
  const { deletedSessionId, unfinished } = (location.state ?? {}) as { deletedSessionId?: string; unfinished?: boolean }
  if (!deletedSessionId) return null
  return (
    <>
      <div role="status" data-testid="undo-delete" className={`${CARD} mb-6 p-4`}>
        <div className="flex items-center justify-between gap-3">
          <span className="text-[0.95rem] text-ink">{t('sessions:delete.done')}</span>
          <button type="button" className={QUIET_SMALL} disabled={back.busy} onClick={() => void back.bringBack(deletedSessionId, !!unfinished)}>{t('sessions:delete.undo')}</button>
        </div>
        {back.error ? <p role="alert" className="mt-2 text-[0.9rem] text-danger">{back.error.text}</p> : null}
      </div>
      {back.sheet}
    </>
  )
}

/** "Raderade pass" — closed by default; each one can be brought back. */
function DeletedSessions({ orgId }: { orgId: string }) {
  const { t, i18n } = useTranslation(['sessions'])
  const names = useContentName()
  const [open, setOpen] = useState(false)
  const deleted = useDeletedSessions(open ? orgId : undefined)
  const back = useBringBack(orgId)
  return (
    <section className="mt-10" data-testid="deleted-sessions">
      <button type="button" className="link-arrow inline-flex min-h-[44px] items-center" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{t('sessions:delete.listTitle')}</button>
      {open && deleted.data ? (
        deleted.data.length === 0 ? <p className="mt-2 text-[0.9rem] text-muted">{t('sessions:delete.listEmpty')}</p> : (
          <ul className={`mt-2 ${LIST_CARD}`}>
            {deleted.data.map((s) => (
              <li key={s.id} className={`${LIST_ROW_PAD} py-3`} data-testid="deleted-row">
                <div className="flex min-h-[44px] items-center justify-between gap-4">
                  <span className="min-w-0">
                    <span className="block text-[0.95rem] text-muted">{sessionTitle(s, t, names)}</span>
                    <span className="mt-1 block font-mono text-[0.78rem] tracking-[0.04em] uppercase text-faint">{formatDate(s.started_at, i18n.language)}</span>
                  </span>
                  <button type="button" className={QUIET_SMALL} disabled={back.busy} onClick={() => void back.bringBack(s.id, s.status !== 'completed')}>{t('sessions:delete.restore')}</button>
                </div>
                {back.error?.id === s.id ? <p role="alert" className="mt-1 text-[0.9rem] text-danger">{back.error.text}</p> : null}
              </li>
            ))}
          </ul>
        )
      ) : null}
      {back.sheet}
    </section>
  )
}

function HistoryRow({ session: s }: { orgId: string; session: SessionListItem }) {
  const { t, i18n } = useTranslation(['sessions'])
  const names = useContentName()
  const href = useOrgHref()
  const to = s.status === 'in_progress' ? href(`/train/session/${s.id}`) : href(`/train/history/${s.id}`)
  return (
    <li data-testid="history-row">
      <Link to={to} className={`flex min-h-[64px] items-center justify-between gap-4 ${LIST_ROW_PAD} py-4 [touch-action:manipulation] active:bg-paper-2`}>
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-display text-[1.15rem] leading-[1.2] text-ink">{sessionTitle(s, t, names)}</span>
            {s.status !== 'completed' ? <Badge variant={s.status === 'in_progress' ? 'accent' : 'faint'}>{t(`sessions:status.${s.status}`)}</Badge> : null}
            {s.is_test ? <Badge variant="faint">{t('sessions:history.testBadge')}</Badge> : null}
          </span>
          <span className="mt-1 block font-mono text-[0.78rem] tracking-[0.04em] uppercase text-faint">{formatDate(s.started_at, i18n.language)}{s.program ? ` · ${names.program(s.program)}` : ''}</span>
        </span>
        <span className="shrink-0 font-mono text-[0.8rem] text-muted">{summaryLabel(s.summary, t)}</span>
      </Link>
    </li>
  )
}

/** Quiet "Hoppade över · Träning 5" row with the reason on its own line ("Ont – knät") — merged into the timeline, never a session, never a link. */
function SkippedRow({ item }: { item: SkippedItem }) {
  const { t, i18n } = useTranslation(['assignments', 'sessions'])
  const names = useContentName()
  return (
    <li data-testid="skipped-row">
      <div className={`flex min-h-[56px] items-center justify-between gap-4 ${LIST_ROW_PAD} py-4 opacity-70`}>
        <span className="min-w-0">
          <span className="text-[0.95rem] text-muted">
            {t('assignments:queue.skippedRow')} · {itemName(item, t, names)}
          </span>
          {item.skip_note ? <span className="mt-0.5 block break-words text-[0.95rem] text-ink" data-testid="skip-note">{item.skip_note}</span> : null}
          <span className="mt-1 block font-mono text-[0.78rem] tracking-[0.04em] uppercase text-faint">
            {item.status_changed_at ? formatDate(item.status_changed_at, i18n.language) : ''}{item.program ? ` · ${names.program(item.program)}` : ''}
          </span>
        </span>
      </div>
    </li>
  )
}
