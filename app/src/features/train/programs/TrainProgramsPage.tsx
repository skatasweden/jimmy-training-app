import { useCallback, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { programMeta, usePrograms, type ProgramSummary } from '@/hooks/usePrograms'
import { localToday, useAssignmentTransition, useMyAssignments, useSelfAssign, type Assignment } from '@/hooks/useAssignments'
import { useExplorePrograms, useFollowProgram, type ExploreProgramSummary } from '@/hooks/useExplore'
import { Button, buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Input } from '@/components/ui/Input'
import { Sheet } from '@/components/ui/Sheet'
import { ProgramPoster } from '@/components/media/ProgramPoster'

/**
 * `/train/programs` — the ONE place for programs, laid out as a feed (Erik 2026-11-22: "more
 * like Instagram", spec 2026-11-22 §4.2):
 *
 *   1. Your programs as a row of circles on top. A ringed circle is one you follow. Tapping a
 *      circle opens a sheet with its big actions: open the plan, stop following, or follow.
 *   2. Everybody's public programs as posts: who made it + a "Följ" button, the cover edge to
 *      edge (or a typographic poster when there is none), then the name and what it is.
 *      "Följ" copies the program into your space and takes you to Idag; the cover opens it.
 *
 * Unfollow cancels the assignment; the program stays in your space and can be followed again.
 */
export function TrainProgramsPage() {
  const { t } = useTranslation(['assignments', 'explore', 'programs', 'common'])
  const { orgId } = useActiveOrg()
  const programs = usePrograms(orgId)
  const mine = useMyAssignments(orgId)
  const [q, setQ] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const explore = useExplorePrograms({ q })
  const byProgram = new Map((mine.data ?? []).map((a) => [a.program_id, a]))
  const own = programs.data ?? []
  // Never show a program twice: your own published ones and the ones you already have a copy of
  // are in the row on top.
  const copied = new Set(own.map((p) => p.source_program_id).filter((id): id is string => !!id))
  const found = (explore.data ?? []).filter((p) => p.creator.org_id !== orgId && !copied.has(p.id))
  // When the feed is empty, say why: a search with no hits, only your own programs are public
  // (they are in the row on top and others see them here), or nothing is public yet.
  const ownPublic = (explore.data ?? []).filter((p) => p.creator.org_id === orgId).length
  const emptyText = q.trim()
    ? t('explore:list.noMatch')
    : ownPublic > 0 ? t('explore:list.emptyOnlyOwn', { count: ownPublic }) : t('explore:list.empty')
  const open = own.find((p) => p.id === openId) ?? null
  const close = useCallback(() => setOpenId(null), [])

  return (
    <>
      <h1 className="sr-only">{t('assignments:trainPrograms.title')}</h1>

      <section aria-labelledby="my-programs-title" className="pt-3">
        <h2 id="my-programs-title" className="sr-only">{t('assignments:trainPrograms.mine')}</h2>
        {programs.isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(programs.error)}</p> : null}
        {own.length > 0 ? (
          <ul className="-mx-5 m-0 flex list-none gap-4 overflow-x-auto px-5 pb-4 pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-testid="my-programs-row" data-swipe-own="">
            {own.map((p) => (
              <li key={p.id} className="shrink-0">
                <ProgramCircle program={p} following={byProgram.has(p.id)} onOpen={() => setOpenId(p.id)} />
              </li>
            ))}
          </ul>
        ) : null}
        {programs.data && own.length === 0 ? <p className="pb-4 pt-1 text-[0.95rem] leading-[1.6] text-muted">{t('assignments:trainPrograms.empty')}</p> : null}
      </section>

      <section aria-labelledby="find-programs-title" className="-mx-5 border-t border-line">
        <h2 id="find-programs-title" className="sr-only">{t('assignments:trainPrograms.find')}</h2>
        <label className="block px-5 py-4">
          <span className="sr-only">{t('explore:list.search')}</span>
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('explore:list.searchPlaceholder')} autoComplete="off" className="min-h-[48px] text-[16px]" />
        </label>
        {explore.isLoading ? <p className="px-5 text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
        {explore.isError ? <p className="px-5 text-[0.9rem] text-danger">{apiErrorText(explore.error)}</p> : null}
        {explore.data && found.length === 0 ? <div className="px-5"><EmptyState text={emptyText} /></div> : null}
        {found.length > 0 ? (
          <ul className="m-0 list-none p-0">
            {found.map((p) => <ProgramPost key={p.id} program={p} />)}
          </ul>
        ) : null}
      </section>

      {open ? <MyProgramSheet orgId={orgId} program={open} assignment={byProgram.get(open.id) ?? null} onClose={close} /> : null}
    </>
  )
}

/** One of your programs: a 72px circle (cover or initial) with its name under it. Ringed in green when you follow it. */
function ProgramCircle({ program: p, following, onOpen }: { program: ProgramSummary; following: boolean; onOpen: () => void }) {
  const { t } = useTranslation('assignments')
  const initial = (p.name.trim()[0] ?? '?').toUpperCase()
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="program-circle"
      data-following={following ? 'true' : 'false'}
      aria-label={following ? t('trainPrograms.circleFollowing', { name: p.name }) : t('trainPrograms.circle', { name: p.name })}
      className="flex w-[76px] flex-col items-center gap-1.5 [touch-action:manipulation] transition-transform duration-150 active:scale-95"
    >
      <span className={`flex h-[76px] w-[76px] items-center justify-center rounded-full p-[3px] ${following ? 'border-2 border-accent' : 'border border-line'}`}>
        <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-paper-3">
          {p.cover_url ? (
            <img src={p.cover_url} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" />
          ) : (
            <span className="font-display text-[1.6rem] font-semibold leading-none text-muted">{initial}</span>
          )}
        </span>
      </span>
      <span className="w-full truncate text-center text-[0.78rem] leading-[1.2] text-ink">{p.name}</span>
    </button>
  )
}

/** The actions of one of your programs, in a bottom sheet: big buttons, one per row. */
function MyProgramSheet({ orgId, program: p, assignment, onClose }: { orgId: string; program: ProgramSummary; assignment: Assignment | null; onClose: () => void }) {
  const { t } = useTranslation(['assignments', 'programs', 'common'])
  const { t: tp } = useTranslation('programs')
  const href = useOrgHref()
  const navigate = useNavigate()
  const follow = useSelfAssign(orgId)
  const transition = useAssignmentTransition(orgId)
  const [error, setError] = useState<string | null>(null)

  async function onFollow() {
    setError(null)
    try {
      await follow.mutateAsync({ program_id: p.id, start_date: localToday() })
      navigate(href('/train'))
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'already_assigned' ? t('assignments:errors.already_assigned') : t('assignments:errors.generic'))
    }
  }

  async function onUnfollow() {
    if (!assignment) return
    setError(null)
    try {
      await transition.mutateAsync({ assignmentId: assignment.id, transition: 'cancel' })
      onClose()
    } catch {
      setError(t('assignments:errors.generic'))
    }
  }

  return (
    <Sheet label={t('assignments:trainPrograms.mine')} closeLabel={t('common:actions.close')} onClose={onClose}>
      <div className="py-5" data-testid="my-program-sheet">
        <p className="font-display text-[1.5rem] font-semibold leading-[1.15] text-ink">{p.name}</p>
        <p className="mt-1 text-[0.9rem] text-muted">{programMeta(p, tp)}</p>
        <div className="mt-5 space-y-3">
          {assignment ? (
            <>
              <Link to={href(`/train/program/${assignment.id}`)} className={buttonClass({ variant: 'primary', size: 'athlete' })}>{t('assignments:actions.openProgram')}</Link>
              <Button type="button" variant="ghost" size="athlete" onClick={() => void onUnfollow()} loading={transition.isPending}>{t('assignments:actions.unfollow')}</Button>
            </>
          ) : (
            <Button type="button" variant="primary" size="athlete" onClick={() => void onFollow()} loading={follow.isPending}>{t('assignments:actions.follow')}</Button>
          )}
        </div>
        {error ? <p role="alert" className="mt-3 text-[0.9rem] text-danger">{error}</p> : null}
      </div>
    </Sheet>
  )
}

/** One public program as a post: maker + Följ, the cover edge to edge, then name and description. */
function ProgramPost({ program: p }: { program: ExploreProgramSummary }) {
  const { t } = useTranslation(['explore', 'programs'])
  const { t: tp } = useTranslation('programs')
  const href = useOrgHref()
  const navigate = useNavigate()
  const follow = useFollowProgram()
  const [error, setError] = useState<string | null>(null)
  const initial = (p.creator.name.trim()[0] ?? '?').toUpperCase()

  async function onFollow() {
    setError(null)
    try {
      await follow.mutateAsync(p.id)
      navigate(href('/train'))
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'already_assigned' ? t('explore:detail.alreadyFollowing') : apiErrorText(err))
    }
  }

  return (
    <li className="border-b border-line pb-5" data-testid="found-program-row">
      <div className="flex items-center gap-3 px-5 py-3">
        <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-paper-3 font-display text-[1rem] font-semibold text-muted">{initial}</span>
        <span className="min-w-0 flex-1 truncate text-[0.95rem] font-semibold text-ink">{p.creator.name}</span>
        <Button type="button" variant="primary" onClick={() => void onFollow()} loading={follow.isPending} className="min-h-[44px] shrink-0 px-6 text-[0.95rem]">{t('explore:post.follow')}</Button>
      </div>
      <Link to={`/utforska/${p.id}`} aria-label={t('explore:post.open', { name: p.name })} className="block transition-opacity duration-150 active:opacity-80">
        <ProgramPoster name={p.name} url={p.cover_url} />
      </Link>
      <div className="px-5 pt-3">
        <Link to={`/utforska/${p.id}`} className="font-display text-[1.25rem] font-semibold leading-[1.2] text-ink">{p.name}</Link>
        <p className="mt-0.5 text-[0.9rem] text-muted">{programMeta(p, tp)}</p>
        {p.description ? <p className="mt-2 line-clamp-3 text-[0.95rem] leading-[1.55] text-ink">{p.description}</p> : null}
        {error ? <p role="alert" className="mt-2 text-[0.9rem] text-danger">{error}</p> : null}
      </div>
    </li>
  )
}
