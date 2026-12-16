import { useCallback, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Avatar } from '@/components/social/Avatar'
import { EmptyState } from '@/components/ui/EmptyState'
import { Sheet } from '@/components/ui/Sheet'
import { ACCEPT_SMALL, CARD, PRIMARY, QUIET, QUIET_SMALL } from '@/components/soft/soft'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { ApiError } from '@/lib/api-client'
import { formatNumber, formatTotal } from '@/lib/number'
import {
  useAcceptFollower, useDeclineFollower, useFollow, usePerson, usePersonPosts, useRemoveFollower, useUnfollow, type PersonProfile, type ProfileContent,
} from '@/hooks/useSocial'
import { PostList } from '@/components/social/PostList'
import { SharingNote } from '@/components/social/SharingNote'
import { Metrics, Strength } from '@/features/train/abilities/TrainAbilitiesPage'

/**
 * `/o/:orgId/train/people/:userId` — a person's profile (spec 2026-11-26 social §5.2, §5.3).
 * Everybody sees who they are: picture, name, bio and the follow button — Följ / Förfrågan skickad
 * / Följer. What they have done shows only once they ACCEPTED you (the server sends `content` only
 * then — `canSeeAuthor`); before that the page says so in one calm line. A request from them to
 * you sits on top with Acceptera / Avböj.
 *
 * After acceptance (§5.5), in this order: the numbers (sessions, the last 30 days, total time, total
 * kilos, followers, following), their abilities — one "Styrka" list, where an entered max also says
 * what the logs point to, so a lift never shows twice with two numbers — and their completed
 * sessions as the same post cards as the feed. Your own profile is the same page.
 */
export function PersonPage() {
  const { t } = useTranslation(['social', 'common'])
  const { userId } = useParams<{ userId: string }>()
  const href = useOrgHref()
  const person = usePerson(userId)

  if (person.isLoading) return <p className="mt-10 text-center text-muted">{t('common:loading')}</p>
  if (!person.data) {
    const missing = person.error instanceof ApiError && person.error.status === 404
    return (
      <div className="mt-8 space-y-6">
        <Link to={href('/train/feed')} className="link-arrow">{t('common:actions.back')}</Link>
        <EmptyState text={missing ? t('social:person.notFound') : apiErrorText(person.error)} />
      </div>
    )
  }
  const p = person.data
  return (
    <div className="pb-6">
      <div className="mt-4">
        <Link to={href('/train/feed')} className="link-arrow">{t('common:actions.back')}</Link>
      </div>
      <ProfileHeader profile={p} />
      {p.follows_you === 'pending' ? <IncomingRequest profile={p} /> : null}
      {/* what they share with you (with followers, or with everybody) shows even before they accepted you; their posts only after */}
      {p.content ? <Content profile={p} content={p.content} /> : null}
      {!p.can_see ? <Locked profile={p} /> : null}
    </div>
  )
}

function ProfileHeader({ profile }: { profile: PersonProfile }) {
  const { t } = useTranslation('social')
  const { person } = profile
  return (
    <header className="mt-6 flex flex-col items-center text-center" data-testid="person-header">
      <Avatar name={person.display_name} url={person.avatar_url} size={96} />
      <h1 className="mt-4 max-w-full text-[clamp(1.75rem,1.4rem+1.6vw,2.2rem)] leading-[1.1]">{person.display_name}</h1>
      {profile.follows_you === 'accepted' && !profile.is_self ? (
        <p className="mt-2 text-[0.85rem] font-medium text-muted">{t('follow.followsYou')}</p>
      ) : null}
      {person.bio ? <p className="mt-3 max-w-[36ch] text-[0.98rem] leading-[1.55] text-ink">{person.bio}</p> : null}
      <div className="mt-6 w-full">
        {profile.is_self ? <SelfActions /> : <FollowButton profile={profile} />}
      </div>
    </header>
  )
}

function SelfActions() {
  const { t } = useTranslation(['social'])
  return (
    <div className="space-y-3">
      <p className="text-[0.9rem] text-muted">{t('social:person.self')}</p>
      <Link to="/konto" className={QUIET}>{t('social:person.editProfile')}</Link>
    </div>
  )
}

/**
 * Följ (the green action) → Förfrågan skickad → Följer. The last two open a sheet with the one way
 * back (Ta tillbaka förfrågan / Sluta följa), so a stray tap never undoes anything. Like a private
 * Instagram account: you see nothing until they say yes.
 *
 * The other direction lives in the same sheet: when they follow you (accepted), "Ta bort som
 * följare" stops them seeing your training (spec §5.3 remove-follower). If you do not follow them
 * back, a quiet link under Följ opens the sheet with just that row.
 */
function FollowButton({ profile }: { profile: PersonProfile }) {
  const { t } = useTranslation(['social', 'common'])
  const follow = useFollow()
  const unfollow = useUnfollow()
  const removeFollower = useRemoveFollower()
  const [sheet, setSheet] = useState(false)
  const close = useCallback(() => setSheet(false), [])
  const id = profile.person.id
  const busy = follow.isPending || unfollow.isPending || removeFollower.isPending
  const error = follow.error ?? unfollow.error ?? removeFollower.error
  const followsYou = profile.follows_you === 'accepted'
  return (
    <>
      {profile.following === 'none' ? (
        <button type="button" className={PRIMARY} disabled={busy} onClick={() => follow.mutate(id)} data-testid="follow-button">
          {t('social:follow.follow')}
        </button>
      ) : (
        <button type="button" className={`${QUIET} w-full`} disabled={busy} onClick={() => setSheet(true)} aria-haspopup="dialog" data-testid="follow-button">
          {profile.following === 'pending' ? t('social:follow.requested') : t('social:follow.following')}
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
        </button>
      )}
      {profile.following === 'none' && followsYou ? (
        <button
          type="button"
          className="mt-3 inline-flex min-h-[44px] items-center px-2 text-[0.9rem] font-medium text-muted underline decoration-line underline-offset-4 [touch-action:manipulation] hover:text-ink"
          disabled={busy}
          onClick={() => setSheet(true)}
          aria-haspopup="dialog"
          data-testid="remove-follower-link"
        >
          {t('social:person.removeFollower')}
        </button>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-[0.85rem] text-danger">{apiErrorText(error)}</p> : null}
      {sheet ? (
        <Sheet label={profile.person.display_name} closeLabel={t('common:actions.close')} onClose={close}>
          {/* Each action carries its own note right under it, so a note never reads as describing the other button. */}
          <div className="mt-4 space-y-6 pb-2">
            {profile.following !== 'none' ? (
              <div>
                <button
                  type="button"
                  className={`${QUIET} w-full`}
                  onClick={() => { unfollow.mutate(id); close() }}
                  data-testid="unfollow-button"
                >
                  {profile.following === 'pending' ? t('social:follow.cancelRequest') : t('social:follow.unfollow')}
                </button>
                <p className="mt-2 text-center text-[0.85rem] leading-[1.5] text-muted">
                  {profile.following === 'pending'
                    ? t('social:follow.cancelRequestHint', { name: profile.person.display_name })
                    : t('social:follow.unfollowHint', { name: profile.person.display_name })}
                </p>
              </div>
            ) : null}
            {followsYou ? (
              <div>
                <button
                  type="button"
                  className={`${QUIET} w-full`}
                  onClick={() => { removeFollower.mutate(id); close() }}
                  data-testid="remove-follower-button"
                >
                  {t('social:person.removeFollower')}
                </button>
                <p className="mt-2 text-center text-[0.85rem] leading-[1.5] text-muted">
                  {t('social:person.removeFollowerHint', { name: profile.person.display_name })}
                </p>
              </div>
            ) : null}
          </div>
        </Sheet>
      ) : null}
    </>
  )
}

/** Their request to follow you, answered right here. */
function IncomingRequest({ profile }: { profile: PersonProfile }) {
  const { t } = useTranslation('social')
  const accept = useAcceptFollower()
  const decline = useDeclineFollower()
  const busy = accept.isPending || decline.isPending
  const error = accept.error ?? decline.error
  return (
    <section className={`${CARD} mt-6 p-5`} data-testid="incoming-request">
      <p className="text-[1rem] font-semibold text-ink">{t('person.requestTitle', { name: profile.person.display_name })}</p>
      <div className="mt-4 flex gap-2">
        <button type="button" className={`${ACCEPT_SMALL} flex-1`} disabled={busy} onClick={() => accept.mutate(profile.person.id)}>{t('notifications.accept')}</button>
        <button type="button" className={`${QUIET_SMALL} flex-1`} disabled={busy} onClick={() => decline.mutate(profile.person.id)}>{t('notifications.decline')}</button>
      </div>
      <SharingNote name={profile.person.display_name} className="mt-3" />
      {error ? <p role="alert" className="mt-2 text-[0.85rem] text-danger">{apiErrorText(error)}</p> : null}
    </section>
  )
}

/** Before they accepted you: one calm line, nothing of their training (the server sent none). */
function Locked({ profile }: { profile: PersonProfile }) {
  const { t } = useTranslation('social')
  const name = profile.person.display_name
  return (
    <div className="mt-8" data-testid="profile-locked">
      <div className="flex flex-col items-center gap-3 border-y border-line py-8 px-1 text-center">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-faint">
          <rect x="5" y="10.5" width="14" height="10" rx="2" /><path d="M8.5 10.5V7.75a3.5 3.5 0 0 1 7 0v2.75" />
        </svg>
        <p className="mx-auto max-w-[40ch] text-[0.95rem] leading-[1.65] text-muted">
          {profile.following === 'pending' ? t('person.privatePending', { name }) : t('person.private', { name })}
        </p>
      </div>
    </div>
  )
}

/**
 * After acceptance (and on your own profile): numbers, abilities, posts (session posts and free
 * posts alike — a free post is not training, so the list is "Inlägg", not "Pass"). The best estimated lifts
 * (`best_lifts`, kept in the API) are the `estimated` of the same exercises, so the Styrka list
 * shows them in place instead of a second list.
 */
function Content({ profile, content }: { profile: PersonProfile; content: ProfileContent }) {
  const { t } = useTranslation('social')
  const posts = usePersonPosts(profile.person.id, profile.can_see)
  const prefix = `person-${profile.person.id}`
  const href = useOrgHref()
  return (
    <div className="mt-8 space-y-12">
      {content.stats ? <Stats stats={content.stats} /> : null}
      {content.sessions_shared ? (
        <Link to={href(`/train/people/${profile.person.id}/sessions`)} className={`${CARD} flex min-h-[64px] items-center gap-4 px-5 py-3 [touch-action:manipulation] active:bg-paper-2`} data-testid="person-sessions-link">
          <span className="min-w-0 flex-1">
            <span className="block font-display text-[1.15rem] text-ink">{t('person.sessions')}</span>
            <span className="mt-0.5 block text-[0.85rem] text-muted">{t('person.sessionsHint')}</span>
          </span>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-faint"><path d="m9 6 6 6-6 6" /></svg>
        </Link>
      ) : null}
      {content.abilities ? (
        <div className="space-y-12" data-testid="profile-abilities">
          <Metrics metrics={content.abilities.metrics} idPrefix={prefix} />
          {content.abilities.exercises.length > 0 ? <Strength exercises={content.abilities.exercises} idPrefix={prefix} /> : null}
        </div>
      ) : null}
      {profile.can_see ? (
        <section aria-labelledby={`${prefix}-posts`} data-testid="profile-posts">
          <h2 id={`${prefix}-posts`} className={`mb-4 ${H2}`}>{t('person.posts')}</h2>
          <PostList query={posts} empty={<EmptyState text={t('person.postsEmpty')} />} />
        </section>
      ) : null}
    </div>
  )
}

const H2 = 'font-display text-[1.35rem] leading-[1.15] text-ink'

/** The big total: "45 min" under an hour, "1,3 h" under ten, then whole hours ("38 h"). */
function totalTime(seconds: number, locale: string): { value: string; unit: string } {
  if (seconds < 3600) return { value: String(Math.round(seconds / 60)), unit: 'min' }
  if (seconds < 36000) return { value: formatNumber(Math.round(seconds / 360) / 10, locale), unit: 'h' }
  return { value: formatTotal(Math.round(seconds / 3600), locale), unit: 'h' }
}

/** The numbers in a 2-column grid of hairline cells; a unit sits small beside its number so "12 450 kg" fits a 320px cell. */
function Stats({ stats: s }: { stats: NonNullable<ProfileContent['stats']> }) {
  const { t, i18n } = useTranslation('social')
  const time = totalTime(s.total_time_s, i18n.language)
  const cells: Array<[string, string, string | null]> = [
    [t('person.stats.sessions'), formatTotal(s.sessions_completed, i18n.language), null],
    [t('person.stats.last30'), formatTotal(s.sessions_last_30_days, i18n.language), null],
    [t('person.stats.totalTime'), time.value, time.unit],
    [t('person.stats.totalKg'), formatTotal(s.total_kg, i18n.language), 'kg'],
    [t('person.stats.followers'), formatTotal(s.followers, i18n.language), null],
    [t('person.stats.following'), formatTotal(s.following, i18n.language), null],
  ]
  return (
    <dl className={`${CARD} overflow-hidden`} data-testid="profile-stats">
      <div className="grid grid-cols-2 gap-px bg-line-soft">
      {cells.map(([label, value, unit]) => (
        <div key={label} className="flex min-w-0 flex-col-reverse items-center justify-end gap-1 bg-surface px-2 py-5 text-center">
          <dt className="text-[0.85rem] text-muted">{label}</dt>
          <dd className="m-0 whitespace-nowrap font-display text-[clamp(1.5rem,1.2rem+1.4vw,1.9rem)] font-semibold leading-none tabular-nums text-ink">
            {value}{unit ? <span className="ml-1 font-sans text-[0.85rem] font-medium text-muted">{unit}</span> : null}
          </dd>
        </div>
      ))}
      </div>
    </dl>
  )
}
