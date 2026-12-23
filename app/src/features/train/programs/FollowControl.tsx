import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Sheet } from '@/components/ui/Sheet'
import { ACCEPT_TIGHT, DANGER_SMALL, PRIMARY, QUIET, QUIET_SMALL, QUIET_TIGHT } from '@/components/soft/soft'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { progressLabel } from '@/lib/schedule'
import { useAssignmentTransition, useMyAssignments, useSelfAssign, type Assignment } from '@/hooks/useAssignments'
import { usePrograms } from '@/hooks/usePrograms'
import { useFollowProgram } from '@/hooks/useExplore'
import { useStopProgram } from './useStopProgram'
import { useSwitchProgram } from './useSwitchProgram'

/**
 * What "Följ" means for one program, worked out from YOUR space (spec 2026-11-27 §5.2):
 *
 *   - a program of your own space (one you built, or the copy you got when you followed) →
 *     start it on itself (self-assign);
 *   - your own published program seen in the feed → the same, on the original;
 *   - somebody else's public program → the copy into your space (the explore follow, which reuses
 *     the copy you already have).
 *
 * "Följer" = the active assignment on that program (or on your copy of it). A paused one goes on
 * where it was ("Återuppta") — never a second copy, never from day 1. One program at a time (spec
 * 2026-12-23 §E): when another one is active, `useSwitchProgram` asks once first.
 */
export type FollowTarget =
  | { kind: 'own'; programId: string }
  | { kind: 'public'; programId: string; creatorOrgId: string }

export function useFollowState(spaceId: string | null | undefined, target: FollowTarget) {
  const programs = usePrograms(spaceId ?? undefined)
  const mine = useMyAssignments(spaceId ?? undefined)
  const selfAssign = useSelfAssign(spaceId ?? '')
  const followPublic = useFollowProgram()
  const transition = useAssignmentTransition(spaceId ?? '')
  const own = target.kind === 'own' || target.creatorOrgId === spaceId
  const copy = !own ? (programs.data ?? []).find((p) => p.source_program_id === target.programId) ?? null : null
  const localId = own ? target.programId : copy?.id ?? null
  const assignment: Assignment | null = localId ? (mine.data ?? []).find((a) => a.program_id === localId) ?? null : null

  async function follow() {
    if (assignment?.status === 'paused') await transition.mutateAsync({ assignmentId: assignment.id, transition: 'resume' })
    else if (own) await selfAssign.mutateAsync({ program_id: target.programId })
    else await followPublic.mutateAsync(target.programId)
  }
  return {
    assignment, localId, follow,
    pending: selfAssign.isPending || followPublic.isPending || transition.isPending,
    // not before we know what is followed: the tap could need the question, or be a resume
    ready: !!spaceId && !mine.isLoading && (own || !programs.isLoading),
  }
}

/**
 * The two actions under a program: **Visa innehåll** (quiet) and **Följ** (green) side by side, or,
 * when you already follow it, **Följer ✓** (quiet) that opens a sheet with the plan and the way
 * back; a paused one has **Återuppta** (green) and a line "Pausat · 12 av 48 klara" with the way to
 * its plan. On a program's own page (`contentHref` left out) the button is alone, full width.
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
  const { t, i18n } = useTranslation(['explore', 'assignments'])
  const state = useFollowState(spaceId, target)
  const swap = useSwitchProgram(spaceId)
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

  const paused = state.assignment?.status === 'paused' ? state.assignment : null
  const progress = paused ? progressLabel(paused.plan, t, i18n.language) : ''

  const followButton = state.assignment && !paused ? (
    <button type="button" onClick={() => setSheet(true)} aria-haspopup="dialog" className={wide ? QUIET : QUIET_TIGHT} data-testid="following-button">
      <CheckIcon />
      {t('explore:post.following')}
    </button>
  ) : (
    <button type="button" onClick={() => swap.begin(state.localId, () => void onFollow())} disabled={state.pending || !state.ready} className={wide ? PRIMARY : ACCEPT_TIGHT} data-testid="follow-button" aria-label={t(paused ? 'explore:post.resumeAria' : 'explore:post.followAria', { name })}>
      {state.pending ? t('explore:post.followPending') : paused ? t('assignments:actions.resume') : t('explore:post.follow')}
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
      {paused && spaceId ? (
        <p className="mt-1 flex flex-wrap items-center gap-x-3 text-[0.9rem] text-muted" data-testid="paused-line">
          <span className="tabular-nums">{t('assignments:status.paused')}{progress ? ` · ${progress}` : ''}</span>
          <Link to={`/o/${spaceId}/train/program/${paused.id}`} className="inline-flex min-h-[44px] items-center font-semibold text-accent underline underline-offset-4">{t('assignments:actions.openProgram')}</Link>
        </p>
      ) : null}
      {justFollowed && state.assignment && !paused && spaceId ? (
        <p role="status" className="mt-2 text-[0.9rem] text-ink">
          {t('explore:post.followed')}{' '}
          <Link to={`/o/${spaceId}/train`} className="font-semibold text-accent underline underline-offset-4">{t('explore:detail.goToToday')}</Link>
        </p>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-[0.9rem] text-danger">{error}</p> : null}
      {sheet && state.assignment && !paused && spaceId ? <FollowingSheet spaceId={spaceId} name={name} assignment={state.assignment} onClose={close} /> : null}
      {swap.sheet}
    </div>
  )
}

/**
 * "Du följer {name}": the plan, Pausa (your place is kept) or Sluta följa. Stopping loses your place,
 * so it asks once — and when a session of the program is in progress, the same question asks what to
 * do with it. The program stays in your space either way.
 */
function FollowingSheet({ spaceId, name, assignment, onClose }: { spaceId: string; name: string; assignment: Assignment; onClose: () => void }) {
  const { t } = useTranslation(['explore', 'assignments', 'common'])
  const transition = useAssignmentTransition(spaceId)
  const stop = useStopProgram(spaceId, assignment.id)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = transition.isPending || stop.pending

  async function run(action: () => Promise<unknown>) {
    setError(null)
    try {
      await action()
      onClose()
    } catch (err) {
      setError(apiErrorText(err))
    }
  }

  return (
    <Sheet label={t('explore:post.followingSheet')} closeLabel={t('common:actions.close')} onClose={onClose}>
      <div className="py-5" data-testid="following-sheet">
        <p className="font-display text-[1.4rem] font-semibold leading-[1.15] text-ink">{name}</p>
        <div className="mt-5 space-y-3">
          <Link to={`/o/${spaceId}/train/program/${assignment.id}`} className={PRIMARY}>{t('assignments:actions.openProgram')}</Link>
          <button type="button" onClick={() => void run(() => transition.mutateAsync({ assignmentId: assignment.id, transition: 'pause' }))} disabled={busy} className={`${QUIET} w-full`}>
            {t('assignments:actions.pause')}
          </button>
          {!asking ? (
            <button type="button" onClick={() => setAsking(true)} disabled={busy || !stop.ready} className={`${QUIET} w-full`}>{t('assignments:actions.unfollow')}</button>
          ) : (
            <div className="rounded-control bg-danger/10 p-4" data-testid="stop-program">
              <p className="text-[0.95rem] leading-[1.5] text-ink">{t('assignments:stop.unfollow')}</p>
              {stop.session ? (
                <>
                  <p className="mt-2 text-[0.95rem] leading-[1.5] text-ink">{t('assignments:stop.session')}{stop.hasMedia ? ` ${t('assignments:stop.media')}` : ''}</p>
                  <div className="mt-3 space-y-2">
                    <button type="button" onClick={() => void run(() => stop.stop('cancel', 'finish'))} disabled={busy} className={`${QUIET_SMALL} w-full`}>{t('assignments:stop.save')}</button>
                    <button type="button" onClick={() => void run(() => stop.stop('cancel', 'discard'))} disabled={busy} className={`${DANGER_SMALL} w-full`}>{t('assignments:stop.discard')}</button>
                    <button type="button" onClick={() => setAsking(false)} disabled={busy} className={`${QUIET_SMALL} w-full`}>{t('common:actions.cancel')}</button>
                  </div>
                </>
              ) : (
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => setAsking(false)} disabled={busy} className={QUIET_SMALL}>{t('common:actions.cancel')}</button>
                  <button type="button" onClick={() => void run(() => stop.stop('cancel'))} disabled={busy} className={DANGER_SMALL}>{t('assignments:actions.unfollow')}</button>
                </div>
              )}
            </div>
          )}
        </div>
        {!asking ? <p className="mt-3 text-[0.85rem] leading-[1.55] text-muted">{t('explore:post.unfollowLead')}</p> : null}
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
