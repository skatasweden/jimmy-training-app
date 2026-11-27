import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Sheet } from '@/components/ui/Sheet'
import { Textarea } from '@/components/ui/Textarea'
import { Avatar } from '@/components/social/Avatar'
import { DANGER_SMALL, PRIMARY, QUIET, QUIET_SMALL } from '@/components/soft/soft'
import { apiErrorText } from '@/lib/api-errors'
import { useMySpace } from '@/hooks/useOrganizations'
import { timeAgo } from '@/lib/time-ago'
import { REVIEW_LIMITS, useProgramReviews, useRemoveReview, useSaveReview, type Review } from '@/hooks/useExplore'
import { Stars, formatAverage } from './Stars'

/**
 * "Betyg och recensioner" of a public program (spec 2026-11-27 §5.4): the average large with its
 * stars and count, ONE button for you — "Betygsätt" / "Ändra din recension" when you follow or have
 * followed it, otherwise a calm line saying why not — then the newest reviews. Anchored at
 * `#recensioner`, which the rating line of a post links to.
 */
export function ProgramReviews({ programId }: { programId: string }) {
  const { t, i18n } = useTranslation('explore')
  const reviews = useProgramReviews(programId)
  const [writing, setWriting] = useState(false)
  const close = useCallback(() => setWriting(false), [])
  // The rating line of a post links here (`…#recensioner`), but the section only exists once the
  // reviews have loaded — after the browser has already tried the hash. Scroll once, when it appears.
  const { hash } = useLocation()
  const scrolled = useRef(false)
  const loaded = !!reviews.data
  useEffect(() => {
    if (!loaded || scrolled.current || hash !== '#recensioner') return
    scrolled.current = true
    document.getElementById('recensioner')?.scrollIntoView({ block: 'start' })
  }, [loaded, hash])
  // A program that is no longer public (a copy whose source went private) has no reviews to show.
  if (reviews.isError || !reviews.data) return null
  const r = reviews.data

  return (
    <section id="recensioner" aria-labelledby="reviews-title" className="scroll-mt-20 border-t border-line pt-6 pb-10" data-testid="program-reviews">
      <h2 id="reviews-title" className="font-display text-[1.35rem] font-semibold text-ink">{t('reviews.title')}</h2>
      <div className="mt-4 flex items-center gap-4">
        <span className="font-display text-[2.6rem] font-semibold leading-none text-ink">
          {r.rating.average !== null ? formatAverage(r.rating.average, i18n.language) : '–'}
        </span>
        <span className="min-w-0">
          <Stars value={r.rating.average ?? 0} size={20} />
          <span className="mt-1 block text-[0.88rem] text-muted">{r.rating.count ? t('rating.count', { count: r.rating.count }) : t('rating.none')}</span>
        </span>
      </div>

      <div className="mt-5">
        {r.can_review ? (
          <button type="button" onClick={() => setWriting(true)} aria-haspopup="dialog" className={r.mine ? QUIET : PRIMARY} data-testid="write-review">
            {r.mine ? t('reviews.edit') : t('reviews.write')}
          </button>
        ) : (
          <p className="text-[0.9rem] leading-[1.55] text-muted">{r.reason === 'own_program' ? t('reviews.ownProgram') : t('reviews.followFirst')}</p>
        )}
      </div>

      {r.items.length > 0 ? (
        <ul className="m-0 mt-6 list-none divide-y divide-line-soft p-0">
          {r.items.map((item) => <ReviewItem key={item.id} review={item} mine={item.id === r.mine?.id} />)}
        </ul>
      ) : null}

      {writing ? <ReviewSheet programId={programId} mine={r.mine} onClose={close} /> : null}
    </section>
  )
}

function ReviewItem({ review: r, mine }: { review: Review; mine: boolean }) {
  const { t, i18n } = useTranslation('explore')
  // Used on /utforska/:id too (outside the space routes), so the profile link is built from your space.
  const space = useMySpace()
  const profile = space ? `/o/${space.id}/train/people/${r.author.id}` : null
  return (
    <li className="flex gap-3 py-4" data-testid="review-item">
      {profile ? (
        <Link to={profile} className="shrink-0" aria-label={r.author.display_name}>
          <Avatar name={r.author.display_name} url={r.author.avatar_url} size={40} />
        </Link>
      ) : <Avatar name={r.author.display_name} url={r.author.avatar_url} size={40} />}
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          {profile
            ? <Link to={profile} className="min-w-0 truncate font-semibold text-ink">{r.author.display_name}</Link>
            : <span className="min-w-0 truncate font-semibold text-ink">{r.author.display_name}</span>}
          {mine ? <span className="text-[0.8rem] text-muted">{t('reviews.you')}</span> : null}
          <span className="text-[0.8rem] text-faint">{timeAgo(r.updated_at, i18n.language)}</span>
        </p>
        <p className="mt-1 flex items-center gap-2" aria-label={t('reviews.stars', { count: r.rating })}>
          <Stars value={r.rating} size={14} />
        </p>
        {r.body ? <p className="mt-1.5 whitespace-pre-line text-[0.95rem] leading-[1.55] text-ink">{r.body}</p> : null}
      </div>
    </li>
  )
}

const LABELS = ['', 'reviews.label1', 'reviews.label2', 'reviews.label3', 'reviews.label4', 'reviews.label5'] as const

/**
 * Write or change your review: five big stars (48px targets), what the chosen number means, an
 * optional text, a line saying that everybody sees it, then the one green Spara. Your existing
 * review can be removed from here — with one more question first.
 */
function ReviewSheet({ programId, mine, onClose }: { programId: string; mine: Review | null; onClose: () => void }) {
  const { t } = useTranslation(['explore', 'common'])
  const [rating, setRating] = useState(mine?.rating ?? 0)
  const [body, setBody] = useState(mine?.body ?? '')
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = useSaveReview(programId)
  const remove = useRemoveReview(programId)

  async function onSave() {
    if (rating < 1) return
    setError(null)
    try {
      await save.mutateAsync({ rating, body: body.trim() || null })
      onClose()
    } catch (err) {
      setError(apiErrorText(err))
    }
  }

  async function onRemove() {
    setError(null)
    try {
      await remove.mutateAsync()
      onClose()
    } catch (err) {
      setError(apiErrorText(err))
    }
  }

  return (
    <Sheet label={mine ? t('explore:reviews.edit') : t('explore:reviews.write')} closeLabel={t('common:actions.close')} onClose={onClose}>
      <div className="py-5" data-testid="review-sheet">
        <div role="radiogroup" aria-label={t('explore:reviews.ratingLabel')} className="flex justify-center gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={rating === n}
              aria-label={t('explore:reviews.stars', { count: n })}
              onClick={() => setRating(n)}
              className={`flex h-14 w-14 items-center justify-center rounded-full transition-transform duration-150 active:scale-90 [touch-action:manipulation] ${n <= rating ? 'text-accent' : 'text-line'}`}
              data-testid={`star-${n}`}
            >
              <svg width={36} height={36} viewBox="0 0 24 24" aria-hidden="true">
                <path d="m12 3.4 2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6-4.4-4.2 6-.8L12 3.4Z" fill={n <= rating ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.75} strokeLinejoin="round" />
              </svg>
            </button>
          ))}
        </div>
        <p className="mt-2 min-h-[1.5em] text-center text-[0.95rem] font-medium text-ink" aria-live="polite">
          {rating > 0 ? t(`explore:${LABELS[rating]}`) : t('explore:reviews.pick')}
        </p>

        <label htmlFor="review-body" className="mt-5 block text-[0.9rem] font-medium text-ink">{t('explore:reviews.bodyLabel')}</label>
        <Textarea
          id="review-body" value={body} onChange={(e) => setBody(e.target.value)} maxLength={REVIEW_LIMITS.bodyMax} rows={4}
          placeholder={t('explore:reviews.bodyPlaceholder')} className="mt-2"
        />
        <p className="mt-2 text-[0.82rem] text-muted">{t('explore:reviews.public')}</p>

        <button type="button" onClick={() => void onSave()} disabled={rating < 1 || save.isPending} className={`${PRIMARY} mt-5`} data-testid="save-review">
          {save.isPending ? t('common:loading') : t('explore:reviews.save')}
        </button>
        {error ? <p role="alert" className="mt-3 text-[0.9rem] text-danger">{error}</p> : null}

        {mine ? (
          confirmRemove ? (
            <div className="mt-5 rounded border border-line p-4">
              <p className="text-[0.95rem] text-ink">{t('explore:reviews.removeQuestion')}</p>
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={() => void onRemove()} disabled={remove.isPending} className={`${DANGER_SMALL} flex-1`}>{t('explore:reviews.removeYes')}</button>
                <button type="button" onClick={() => setConfirmRemove(false)} className={`${QUIET_SMALL} flex-1`}>{t('common:actions.cancel')}</button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmRemove(true)} className="mt-5 block min-h-[44px] w-full text-center text-[0.9rem] text-muted underline underline-offset-4">
              {t('explore:reviews.remove')}
            </button>
          )
        ) : null}
      </div>
    </Sheet>
  )
}
