import { useState, type ReactElement } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { formatDate, sessionTitle, summaryLabel } from '@/lib/session'
import { itemName } from '@/lib/schedule'
import { apiErrorText } from '@/lib/api-errors'
import { useDeletedSessions, useMySessions, useRestoreSession, type SessionListItem } from '@/hooks/useSessions'
import { Button } from '@/components/ui/Button'
import { useMySkippedItems } from '@/hooks/usePlan'
import type { SkippedItem } from '@/hooks/useAssignments'
import { Badge } from '@/components/ui/Badge'
import { EmptyState } from '@/components/ui/EmptyState'
import { useContentName } from '@/hooks/useContentName'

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
  const list = useMySessions(orgId, { limit: '100' })
  const skipped = useMySkippedItems(orgId)
  const isLoading = list.isLoading || skipped.isLoading
  const isError = list.isError || skipped.isError

  const rows: Array<{ at: string; el: ReactElement }> = [
    ...(list.data ?? []).map((s) => ({ at: s.started_at, el: <HistoryRow key={`s-${s.id}`} orgId={orgId} session={s} /> })),
    ...(skipped.data ?? []).map((i) => ({ at: i.status_changed_at ?? '', el: <SkippedRow key={`k-${i.id}`} item={i} /> })),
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
        <ul className="border-t border-line list-none p-0 m-0 animate-fade-up">
          {rows.map((r) => r.el)}
        </ul>
      ) : null}
      <DeletedSessions orgId={orgId} />
    </>
  )
}

/** "Passet raderades · Ångra" — shown once after a delete (the record page navigates here with the id). */
function UndoDelete({ orgId }: { orgId: string }) {
  const { t } = useTranslation(['sessions'])
  const names = useContentName()
  const location = useLocation()
  const navigate = useNavigate()
  const restore = useRestoreSession(orgId)
  const deletedId = (location.state as { deletedSessionId?: string } | null)?.deletedSessionId
  if (!deletedId) return null
  const dismiss = () => navigate(location.pathname, { replace: true, state: null })
  return (
    <div role="status" data-testid="undo-delete" className="mb-6 flex items-center justify-between gap-3 border border-line px-4 py-3">
      <span className="text-[0.95rem] text-ink">{t('sessions:delete.done')}</span>
      <Button type="button" variant="ghost" loading={restore.isPending} onClick={() => void restore.mutateAsync(deletedId).then(dismiss, () => undefined)}>{t('sessions:delete.undo')}</Button>
    </div>
  )
}

/** "Raderade pass" — closed by default; each one can be brought back. */
function DeletedSessions({ orgId }: { orgId: string }) {
  const { t, i18n } = useTranslation(['sessions'])
  const names = useContentName()
  const [open, setOpen] = useState(false)
  const deleted = useDeletedSessions(open ? orgId : undefined)
  const restore = useRestoreSession(orgId)
  return (
    <section className="mt-10" data-testid="deleted-sessions">
      <button type="button" className="link-arrow inline-flex min-h-[44px] items-center" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{t('sessions:delete.listTitle')}</button>
      {open && deleted.data ? (
        deleted.data.length === 0 ? <p className="mt-2 text-[0.9rem] text-muted">{t('sessions:delete.listEmpty')}</p> : (
          <ul className="mt-2 border-t border-line list-none p-0 m-0">
            {deleted.data.map((s) => (
              <li key={s.id} className="flex min-h-[56px] items-center justify-between gap-4 border-b border-line py-3">
                <span className="min-w-0">
                  <span className="block text-[0.95rem] text-muted">{sessionTitle(s, t, names)}</span>
                  <span className="mt-1 block font-mono text-[0.78rem] tracking-[0.04em] uppercase text-faint">{formatDate(s.started_at, i18n.language)}</span>
                </span>
                <Button type="button" variant="ghost" loading={restore.isPending && restore.variables === s.id} onClick={() => void restore.mutateAsync(s.id).catch(() => undefined)}>{t('sessions:delete.restore')}</Button>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </section>
  )
}

function HistoryRow({ session: s }: { orgId: string; session: SessionListItem }) {
  const { t, i18n } = useTranslation(['sessions'])
  const names = useContentName()
  const href = useOrgHref()
  const to = s.status === 'in_progress' ? href(`/train/session/${s.id}`) : href(`/train/history/${s.id}`)
  return (
    <li className="border-b border-line" data-testid="history-row">
      <Link to={to} className="flex min-h-[64px] items-center justify-between gap-4 py-4 [touch-action:manipulation]">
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
    <li className="border-b border-line" data-testid="skipped-row">
      <div className="flex min-h-[56px] items-center justify-between gap-4 py-4 opacity-70">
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
