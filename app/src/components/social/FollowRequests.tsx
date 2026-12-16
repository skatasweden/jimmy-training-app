import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Avatar } from '@/components/social/Avatar'
import { ACCEPT_SMALL, QUIET_SMALL } from '@/components/soft/soft'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { timeAgo } from '@/lib/time-ago'
import { SharingNote } from './SharingNote'
import { useAcceptFollower, useDeclineFollower, type FollowRequest, type Person } from '@/hooks/useSocial'

/**
 * The follow requests waiting for your answer, each answered right where it is shown with
 * Acceptera / Avböj — on the notification page and on top of Flöde (a request nobody sees is a
 * friend who never sees your training). Who said yes while the page is open gets a calm
 * confirmation in its place ("Testa Två följer dig nu").
 */
export function useAcceptedOnThisVisit() {
  const [accepted, setAccepted] = useState<Person[]>([])
  const onAccepted = useCallback((p: Person) => setAccepted((xs) => (xs.some((x) => x.id === p.id) ? xs : [...xs, p])), [])
  return { accepted, onAccepted }
}

export function FollowRequests({ requests, accepted, onAccepted, hint = false }: {
  requests: FollowRequest[]
  accepted: Person[]
  onAccepted: (p: Person) => void
  /** Say what accepting does — on Flöde, where the row is a surprise. */
  hint?: boolean
}) {
  const { t } = useTranslation('social')
  // The live region exists while there is something to answer, so the "följer dig nu" lands in it.
  if (requests.length === 0 && accepted.length === 0) return null
  return (
    <>
      <div role="status" aria-live="polite">
        {accepted.length > 0 ? (
          <ul className="m-0 mb-6 list-none space-y-2 p-0" data-testid="accepted-confirmations">
            {accepted.map((p) => (
              <li key={p.id} className="flex items-center gap-3 rounded-full bg-accent-tint py-2 pl-2 pr-4 text-[0.92rem] font-medium text-accent">
                <Avatar name={p.display_name} url={p.avatar_url} size={32} />
                <span className="min-w-0 flex-1">{t('notifications.acceptedNow', { name: p.display_name })}</span>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5 10 17.5 19 7" /></svg>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {requests.length > 0 ? (
        <section aria-labelledby="requests-heading" className="mb-8">
          <h2 id="requests-heading" className="mb-1 text-[0.9rem] font-semibold text-accent">{t('notifications.requests')}</h2>
          {hint ? <p className="mb-2 text-[0.88rem] leading-[1.5] text-muted">{t('notifications.requestsHint')}</p> : null}
          <ul className="m-0 list-none divide-y divide-line-soft border-y border-line-soft p-0" data-testid="follow-requests">
            {requests.map((r) => <RequestRow key={r.person.id} person={r.person} at={r.requested_at} onAccepted={onAccepted} />)}
          </ul>
        </section>
      ) : null}
    </>
  )
}

/** A follow request: who, when, and the two answers (Acceptera is the solid green one). */
function RequestRow({ person, at, onAccepted }: { person: Person; at: string; onAccepted: (p: Person) => void }) {
  const { t, i18n } = useTranslation('social')
  const href = useOrgHref()
  const accept = useAcceptFollower()
  const decline = useDeclineFollower()
  const busy = accept.isPending || decline.isPending
  const error = accept.error ?? decline.error
  return (
    <li className="py-3">
      <div className="flex items-center gap-3">
        <Link to={href(`/train/people/${person.id}`)} className="shrink-0" tabIndex={-1} aria-hidden="true">
          <Avatar name={person.display_name} url={person.avatar_url} size={48} />
        </Link>
        <p className="min-w-0 flex-1 text-[0.95rem] leading-[1.4] text-ink">
          <Link to={href(`/train/people/${person.id}`)} className="font-semibold text-ink">{person.display_name}</Link> {t('notifications.kinds.follow_request')}
          <span className="block text-[0.82rem] text-faint">{timeAgo(at, i18n.language)}</span>
        </p>
      </div>
      <div className="mt-3 flex gap-2 pl-[60px]">
        <button
          type="button"
          className={`${ACCEPT_SMALL} flex-1`}
          disabled={busy}
          // mutateAsync: the confirmation must land even though this row is gone once the list refetches.
          onClick={() => { accept.mutateAsync(person.id).then(() => onAccepted(person), () => {}) }}
        >{t('notifications.accept')}</button>
        <button type="button" className={`${QUIET_SMALL} flex-1`} disabled={busy} onClick={() => decline.mutate(person.id)}>{t('notifications.decline')}</button>
      </div>
      <SharingNote name={person.display_name} className="mt-2 pl-[60px]" />
      {error ? <p role="alert" className="mt-2 pl-[60px] text-[0.85rem] text-danger">{apiErrorText(error)}</p> : null}
    </li>
  )
}
