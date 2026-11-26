import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Avatar } from '@/components/social/Avatar'
import { EmptyState } from '@/components/ui/EmptyState'
import { ACCEPT_SMALL, QUIET_SMALL } from '@/components/soft/soft'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { timeAgo } from '@/lib/time-ago'
import {
  useAcceptFollower, useDeclineFollower, useMarkNotificationsRead, useNotifications, type NotificationItem, type NotificationPost, type Person,
} from '@/hooks/useSocial'

/**
 * `/o/:orgId/train/notifications` — "Notiser" (spec 2026-11-26 social §5.3): the follow requests on
 * top, each answered right here with Acceptera / Avböj, then everything else newest first (accepted
 * requests, likes and comments — a like or a comment opens the post). Looking at the page reads everything — the badge on
 * the bell goes to zero, while this visit still marks what was new. A background tab reads nothing.
 */
export function NotificationsPage() {
  const { t } = useTranslation(['social', 'common'])
  const list = useNotifications()
  const markRead = useMarkNotificationsRead()
  // Looking at the page reads everything — what is there when it opens and what Realtime brings in
  // while somebody is actually looking. A tab left open in the background (or a window without
  // focus) reads nothing, so it never swallows the badge on another device; it reads once it is
  // looked at again. What was unread stays marked "new" for this visit (the refetch after the
  // read carries read_at).
  const seen = useDocumentSeen()
  const fresh = useRef(new Set<string>())
  const reading = useRef(false)
  // A cached list from an earlier visit may be out of date (read since, on this or another device).
  // While the refetch on opening is on its way, it neither marks anything new nor reads anything:
  // only what is unread on THIS visit gets the dot.
  const [openedAt] = useState(() => Date.now())
  const cachedOnly = list.isFetching && list.dataUpdatedAt < openedAt
  useEffect(() => {
    if (!list.data || cachedOnly) return
    for (const n of list.data.items) if (n.read_at === null) fresh.current.add(n.id)
    if (seen && list.data.unread > 0 && !reading.current) {
      reading.current = true
      markRead.mutate(undefined, { onSettled: () => { reading.current = false } })
    }
  }, [list.data, cachedOnly, markRead, seen])
  // Who said yes on this visit: a calm confirmation where their request was ("Testa Två följer dig nu").
  const [accepted, setAccepted] = useState<Person[]>([])
  const onAccepted = useCallback((p: Person) => setAccepted((xs) => (xs.some((x) => x.id === p.id) ? xs : [...xs, p])), [])

  const data = list.data
  return (
    <>
      <h1 className="mt-4 mb-6 text-[clamp(2rem,1.5rem+2vw,2.6rem)]">{t('social:notifications.title')}</h1>
      {list.isLoading ? <p className="text-muted">{t('common:loading')}</p> : null}
      {list.isError ? <p role="alert" className="text-danger">{apiErrorText(list.error)}</p> : null}
      {data && data.requests.length === 0 && data.items.length === 0 && accepted.length === 0 ? <EmptyState text={t('social:notifications.empty')} /> : null}
      <div role="status" aria-live="polite">
        {accepted.length > 0 ? (
          <ul className="m-0 mb-6 list-none space-y-2 p-0" data-testid="accepted-confirmations">
            {accepted.map((p) => (
              <li key={p.id} className="flex items-center gap-3 rounded-full bg-accent-tint py-2 pl-2 pr-4 text-[0.92rem] font-medium text-accent">
                <Avatar name={p.display_name} url={p.avatar_url} size={32} />
                <span className="min-w-0 flex-1">{t('social:notifications.acceptedNow', { name: p.display_name })}</span>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5 10 17.5 19 7" /></svg>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {data && data.requests.length > 0 ? (
        <section aria-labelledby="requests-heading" className="mb-8">
          <h2 id="requests-heading" className="mb-2 text-[0.9rem] font-semibold text-accent">{t('social:notifications.requests')}</h2>
          <ul className="m-0 list-none divide-y divide-line-soft border-y border-line-soft p-0" data-testid="follow-requests">
            {data.requests.map((r) => <RequestRow key={r.person.id} person={r.person} at={r.requested_at} onAccepted={onAccepted} />)}
          </ul>
        </section>
      ) : null}
      {data && data.items.length > 0 ? (
        <section aria-labelledby="list-heading">
          <h2 id="list-heading" className="mb-2 text-[0.9rem] font-semibold text-muted">{t('social:notifications.list')}</h2>
          <ul className="m-0 list-none divide-y divide-line-soft border-y border-line-soft p-0" data-testid="notification-list">
            {data.items.map((n) => <ItemRow key={n.id} item={n} isNew={fresh.current.has(n.id) || n.read_at === null} />)}
          </ul>
        </section>
      ) : null}
    </>
  )
}

/** True while the page is on screen in the window that has the focus — somebody is looking at it. */
function isSeen(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus()
}
function useDocumentSeen(): boolean {
  const [seen, setSeen] = useState(isSeen)
  useEffect(() => {
    const update = () => setSeen(isSeen())
    document.addEventListener('visibilitychange', update)
    window.addEventListener('focus', update)
    window.addEventListener('blur', update)
    return () => {
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('focus', update)
      window.removeEventListener('blur', update)
    }
  }, [])
  return seen
}

function PersonLink({ person, className = '' }: { person: Person; className?: string }) {
  const href = useOrgHref()
  return <Link to={href(`/train/people/${person.id}`)} className={`font-semibold text-ink ${className}`}>{person.display_name}</Link>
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
          <PersonLink person={person} /> {t('notifications.kinds.follow_request')}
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
      {error ? <p role="alert" className="mt-2 pl-[60px] text-[0.85rem] text-danger">{apiErrorText(error)}</p> : null}
    </li>
  )
}

/** "24 nov." — the day a session was done, under the notice about it. */
const postDay = (iso: string, lang: string) => new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'sv-SE', { day: 'numeric', month: 'short' }).format(new Date(iso))

/** A free post without text, named by what it shows: "En bild", "3 filmer", "2 bilder och filmer". */
function mediaName(post: NotificationPost, t: TFunction<'social'>): string | null {
  const count = post.images + post.videos
  if (count === 0) return null
  const key = post.videos === 0 ? 'images' : post.images === 0 ? 'videos' : 'mixed'
  return t(`notifications.media.${key}`, { count })
}

/**
 * Anything else that happened: the person, what they did, when — a green dot while it is new. A
 * like or a comment names the post — a session by the workout and the day (so two likes in a row
 * differ), a free post by the start of its text (or, without text, by its images and videos) —
 * opens the post (a comment with its comments open) and quotes the comment. The
 * whole row is the tap target for the post (the link's ::after covers it); only the avatar and the
 * name sit above it and open the profile.
 */
function ItemRow({ item, isNew }: { item: NotificationItem; isNew: boolean }) {
  const { t, i18n } = useTranslation('social')
  const href = useOrgHref()
  const unread = isNew
  const postHref = item.post_id ? href(`/train/posts/${item.post_id}${item.kind === 'comment' ? '?comments=1' : ''}`) : null
  const what = item.post?.kind === 'free' && (item.kind === 'like' || item.kind === 'comment') ? t(`notifications.kindsFree.${item.kind}`) : t(`notifications.kinds.${item.kind}`)
  const postName = !item.post ? null : item.post.kind === 'free'
    ? item.post.excerpt ?? mediaName(item.post, t)
    : [item.post.workout_name || t('post.untitled'), item.post.completed_at ? postDay(item.post.completed_at, i18n.language) : null].filter(Boolean).join(' · ')
  return (
    <li className="relative flex min-h-[64px] items-center gap-3 py-2" data-unread={unread ? 'true' : undefined}>
      <Link to={href(`/train/people/${item.actor.id}`)} className="relative z-10 shrink-0" tabIndex={-1} aria-hidden="true">
        <Avatar name={item.actor.display_name} url={item.actor.avatar_url} size={44} />
      </Link>
      <p className="min-w-0 flex-1 text-[0.95rem] leading-[1.4] text-ink">
        <PersonLink person={item.actor} className="relative z-10" />{' '}
        {postHref ? (
          <Link
            to={postHref}
            className="text-ink underline decoration-line underline-offset-4 [touch-action:manipulation] after:absolute after:inset-0 after:content-[''] hover:decoration-ink active:after:bg-ink/[0.04]"
          >{what}</Link>
        ) : what}
        {postName ? (
          <span className="mt-0.5 block truncate text-[0.9rem] font-medium text-ink" data-testid="notification-post">{postName}</span>
        ) : null}
        {item.comment_body ? <span className="mt-0.5 block truncate text-[0.9rem] text-muted">”{item.comment_body}”</span> : null}
        <span className="block text-[0.82rem] text-faint">{timeAgo(item.created_at, i18n.language)}</span>
      </p>
      {unread ? <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-accent" role="img" aria-label={t('notifications.new')} /> : null}
    </li>
  )
}
