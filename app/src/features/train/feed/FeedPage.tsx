import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/ui/EmptyState'
import { Input } from '@/components/ui/Input'
import { Avatar } from '@/components/social/Avatar'
import { PlusIcon } from '@/components/social/icons'
import { PostComposer } from '@/components/social/PostComposer'
import { START_SMALL } from '@/components/soft/soft'
import { useAuth } from '@/lib/auth'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { useProfile } from '@/hooks/useProfile'
import { SEARCH_MIN, searchTerm, useFeed, useNotifications, usePeopleSearch, type PersonResult } from '@/hooks/useSocial'
import { PostList } from '@/components/social/PostList'
import { FollowRequests, useAcceptedOnThisVisit } from '@/components/social/FollowRequests'

/**
 * `/o/:orgId/train/feed` — "Flöde" (spec `docs/superpowers/specs/2026-11-26-social-feed-design.md`
 * §5.1, §5.2, §5.5): the training of the people you follow. The search for people sits on top at
 * all times; a hit opens their profile, where you ask to follow them. Your own picture in the
 * header opens your own profile. Under the search: the posts of everybody who accepted you and your
 * own, newest first, 20 at a time (§5.5) — or, before there are any, the line that says how to
 * find people. "Nytt inlägg" in the header writes a post without a session (§8.3): the composer
 * sheet; a shared post lands at the top of the feed. Follow requests waiting for your answer sit on
 * top of it all, answered right here — Flöde is what you open, the bell is easy to miss.
 */
export function FeedPage() {
  const { t } = useTranslation('social')
  const feed = useFeed()
  const [composing, setComposing] = useState(false)
  const closeComposer = useCallback(() => setComposing(false), [])
  const notifications = useNotifications()
  const { accepted, onAccepted } = useAcceptedOnThisVisit()
  return (
    <>
      <div className="mt-4 mb-6 flex items-center justify-between gap-3">
        <h1 className="min-w-0 text-[clamp(2rem,1.5rem+2vw,2.6rem)]">{t('feed.title')}</h1>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button" onClick={() => setComposing(true)} aria-haspopup="dialog" aria-label={t('feed.newPost')} data-testid="new-post"
            className={`${START_SMALL} max-[359px]:w-11 max-[359px]:px-0`}
          >
            <PlusIcon size={20} />
            <span className="max-[359px]:sr-only">{t('feed.newPost')}</span>
          </button>
          <OwnProfileLink />
        </div>
      </div>
      {composing ? <PostComposer onClose={closeComposer} /> : null}
      <FollowRequests requests={notifications.data?.requests ?? []} accepted={accepted} onAccepted={onAccepted} hint />
      <PeopleSearch />
      <div className="mt-6 pb-6">
        <PostList query={feed} empty={<EmptyState text={t('feed.empty')} />} />
      </div>
    </>
  )
}

/** Your own round picture → your profile as others see it. */
function OwnProfileLink() {
  const { t } = useTranslation('social')
  const { user } = useAuth()
  const href = useOrgHref()
  const profile = useProfile()
  if (!user) return null
  const name = profile.data?.display_name ?? user.email ?? '?'
  return (
    <Link
      to={href(`/train/people/${user.id}`)}
      aria-label={t('feed.yourProfile')}
      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full [touch-action:manipulation] transition-transform duration-150 active:scale-95"
    >
      <Avatar name={name} url={profile.data?.avatar_url} size={40} />
    </Link>
  )
}

/** Waits until typing pauses, so every key press is not a request. */
function useDebounced(value: string, ms = 250): string {
  const [v, setV] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return v
}

/**
 * The search field at the top of the feed (spec §5.2): by display name, at least two letters,
 * never yourself. A magnifier on the left says what the field is; once something is typed, our
 * own clear button (ink on paper — the native WebKit one is hidden in globals.css) empties it and
 * keeps the focus. The hits are 64px rows: picture, name, bio, and where you stand with them.
 */
function PeopleSearch() {
  const { t } = useTranslation(['social', 'common'])
  const [q, setQ] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const term = useDebounced(searchTerm(q))
  const search = usePeopleSearch(term)
  const typed = searchTerm(q)
  const settled = term === typed && !search.isFetching
  let status = ''
  if (q.trim().length > 0 && typed.length < SEARCH_MIN) status = t('social:feed.searchHint')
  else if (typed.length >= SEARCH_MIN && search.isError) status = apiErrorText(search.error)
  else if (typed.length >= SEARCH_MIN && !settled && !search.data) status = t('social:feed.searching')
  else if (typed.length >= SEARCH_MIN && settled && search.data?.length === 0) status = t('social:feed.noResults')
  const hits = typed.length >= SEARCH_MIN ? search.data ?? [] : []
  return (
    <div>
      <form role="search" onSubmit={(e) => { e.preventDefault(); input.current?.blur() }}>
        <label htmlFor="people-search" className="sr-only">{t('social:feed.searchLabel')}</label>
        <div className="relative">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true" className="pointer-events-none absolute left-[14px] top-1/2 -translate-y-1/2 text-faint">
            <circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" />
          </svg>
          <Input
            ref={input}
            id="people-search"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('social:feed.searchPlaceholder')}
            autoComplete="off"
            enterKeyHint="search"
            maxLength={60}
            className="min-h-[48px] pl-[42px] pr-[48px]"
          />
          {q ? (
            <button
              type="button"
              onClick={() => { setQ(''); input.current?.focus() }}
              aria-label={t('common:actions.clear')}
              className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-muted [touch-action:manipulation] hover:text-ink active:bg-paper-2"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          ) : null}
        </div>
      </form>
      <p role="status" className="empty:hidden mt-3 text-[0.9rem] leading-[1.6] text-muted">{status}</p>
      {hits.length > 0 ? (
        <ul aria-label={t('social:feed.results')} className="m-0 mt-2 list-none divide-y divide-line-soft border-y border-line-soft p-0" data-testid="people-results">
          {hits.map((p) => <PersonRow key={p.id} person={p} />)}
        </ul>
      ) : null}
    </div>
  )
}

function PersonRow({ person }: { person: PersonResult }) {
  const { t } = useTranslation('social')
  const href = useOrgHref()
  const state = person.following === 'accepted' ? t('follow.following') : person.following === 'pending' ? t('follow.requested') : null
  return (
    <li>
      <Link
        to={href(`/train/people/${person.id}`)}
        className="flex min-h-[64px] items-center gap-3 px-1 py-2 [touch-action:manipulation] active:bg-paper-2"
      >
        <Avatar name={person.display_name} url={person.avatar_url} size={44} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[1rem] font-semibold text-ink">{person.display_name}</span>
          {person.bio ? <span className="block truncate text-[0.88rem] text-muted">{person.bio}</span> : null}
        </span>
        {state ? <span className="shrink-0 whitespace-nowrap text-[0.85rem] font-medium text-muted">{state}</span> : null}
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-faint"><path d="m9 6 6 6-6 6" /></svg>
      </Link>
    </li>
  )
}
