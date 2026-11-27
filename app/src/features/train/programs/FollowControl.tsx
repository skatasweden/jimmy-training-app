import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Sheet } from '@/components/ui/Sheet'
import { ACCEPT_TIGHT, PRIMARY, QUIET, QUIET_TIGHT } from '@/components/soft/soft'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { localToday, useAssignmentTransition, useMyAssignments, useSelfAssign, type Assignment } from '@/hooks/useAssignments'
import { usePrograms } from '@/hooks/usePrograms'
import { useFollowProgram } from '@/hooks/useExplore'

/**
 * What "Följ" means for one program, worked out from YOUR space (spec 2026-11-27 §5.2):
 *
 *   - a program of your own space (one you built, or the copy you got when you followed) →
 *     start it on itself (self-assign);
 *   - your own published program seen in the feed → the same, on the original;
 *   - somebody else's public program → the copy into your space (the explore follow, which reuses
 *     the copy you already have).
 *
 * "Följer" = an open assignment on that program (or on your copy of it).
 */
export type FollowTarget =
  | { kind: 'own'; programId: string }
  | { kind: 'public'; programId: string; creatorOrgId: string }

export function useFollowState(spaceId: string | null | undefined, target: FollowTarget) {
  const programs = usePrograms(spaceId ?? undefined)
  const mine = useMyAssignments(spaceId ?? undefined)
  const selfAssign = useSelfAssign(spaceId ?? '')
  const followPublic = useFollowProgram()
  const own = target.kind === 'own' || target.creatorOrgId === spaceId
  const copy = !own ? (programs.data ?? []).find((p) => p.source_program_id === target.programId) ?? null : null
  const localId = own ? target.programId : copy?.id ?? null
  const assignment: Assignment | null = localId ? (mine.data ?? []).find((a) => a.program_id === localId) ?? null : null

  async function follow() {
    if (own) await selfAssign.mutateAsync({ program_id: target.programId, start_date: localToday() })
    else await followPublic.mutateAsync(target.programId)
  }
  return { assignment, follow, pending: selfAssign.isPending || followPublic.isPending, ready: !!spaceId && !mine.isLoading }
}

/**
 * The two actions under a program: **Visa innehåll** (quiet) and **Följ** (green) side by side, or,
 * when you already follow it, **Följer ✓** (quiet) that opens a sheet with the plan and the way
 * back. On a program's own page (`contentHref` left out) the follow button is alone, full width.
 */
export function FollowControl({
  spaceId, target, name, contentHref, wide = false,
}: {
  spaceId: string | null | undefined
  target: FollowTarget
  name: string
  contentHref?: string
  wide?: boolean
}) {
  const { t } = useTranslation(['explore', 'assignments'])
  const state = useFollowState(spaceId, target)
  const [error, setError] = useState<string | null>(null)
  const [justFollowed, setJustFollowed] = useState(false)
  const [sheet, setSheet] = useState(false)
  const close = useCallback(() => setSheet(false), [])

  async function onFollow() {
    setError(null)
    try {
      await state.follow()
      setJustFollowed(true)
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'already_assigned' ? t('explore:detail.alreadyFollowing') : apiErrorText(err))
    }
  }

  const followButton = state.assignment ? (
    <button type="button" onClick={() => setSheet(true)} aria-haspopup="dialog" className={wide ? QUIET : QUIET_TIGHT} data-testid="following-button">
      <CheckIcon />
      {t('explore:post.following')}
    </button>
  ) : (
    <button type="button" onClick={() => void onFollow()} disabled={state.pending || !spaceId} className={wide ? PRIMARY : ACCEPT_TIGHT} data-testid="follow-button" aria-label={t('explore:post.followAria', { name })}>
      {state.pending ? t('explore:post.followPending') : t('explore:post.follow')}
    </button>
  )

  return (
    <div>
      {contentHref ? (
        <div className="flex gap-2">
          <Link to={contentHref} className={QUIET_TIGHT} data-testid="show-content" aria-label={t('explore:post.showContentAria', { name })}>
            {t('explore:post.showContent')}
          </Link>
          {followButton}
        </div>
      ) : followButton}
      {justFollowed && state.assignment && spaceId ? (
        <p role="status" className="mt-2 text-[0.9rem] text-ink">
          {t('explore:post.followed')}{' '}
          <Link to={`/o/${spaceId}/train`} className="font-semibold text-accent underline underline-offset-4">{t('explore:detail.goToToday')}</Link>
        </p>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-[0.9rem] text-danger">{error}</p> : null}
      {sheet && state.assignment && spaceId ? <FollowingSheet spaceId={spaceId} name={name} assignment={state.assignment} onClose={close} /> : null}
    </div>
  )
}

/** "Du följer {name}": the plan, or stop following (the program stays in your space and can be followed again). */
function FollowingSheet({ spaceId, name, assignment, onClose }: { spaceId: string; name: string; assignment: Assignment; onClose: () => void }) {
  const { t } = useTranslation(['explore', 'assignments', 'common'])
  const transition = useAssignmentTransition(spaceId)
  const [error, setError] = useState<string | null>(null)

  async function onUnfollow() {
    setError(null)
    try {
      await transition.mutateAsync({ assignmentId: assignment.id, transition: 'cancel' })
      onClose()
    } catch {
      setError(t('assignments:errors.generic'))
    }
  }

  return (
    <Sheet label={t('explore:post.followingSheet')} closeLabel={t('common:actions.close')} onClose={onClose}>
      <div className="py-5" data-testid="following-sheet">
        <p className="font-display text-[1.4rem] font-semibold leading-[1.15] text-ink">{name}</p>
        <div className="mt-5 space-y-3">
          <Link to={`/o/${spaceId}/train/program/${assignment.id}`} className={PRIMARY}>{t('assignments:actions.openProgram')}</Link>
          <button type="button" onClick={() => void onUnfollow()} disabled={transition.isPending} className={`${QUIET} w-full`}>
            {transition.isPending ? t('common:loading') : t('assignments:actions.unfollow')}
          </button>
        </div>
        <p className="mt-3 text-[0.85rem] leading-[1.55] text-muted">{t('explore:post.unfollowLead')}</p>
        {error ? <p role="alert" className="mt-3 text-[0.9rem] text-danger">{error}</p> : null}
      </div>
    </Sheet>
  )
}

function CheckIcon() {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
