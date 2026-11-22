import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { programMeta, usePrograms, type ProgramSummary } from '@/hooks/usePrograms'
import { localToday, useAssignmentTransition, useMyAssignments, useSelfAssign, type Assignment } from '@/hooks/useAssignments'
import { useExplorePrograms, type ExploreProgramSummary } from '@/hooks/useExplore'
import { Button, buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Input } from '@/components/ui/Input'
import { CoverImage } from '@/components/media/CoverImage'

/**
 * `/train/programs` — the ONE place for programs on the phone (spec 2026-11-22 §4.2):
 *
 *   1. "Mina program" — every program in your space (built by you, or your copy of one you
 *      followed). Following → open the plan or "Sluta följa"; not following → "Följ program".
 *   2. "Hitta program" — everybody's public programs, with search. A row opens the program's
 *      page, where "Följ programmet" copies it into your space.
 *
 * Unfollow cancels the assignment; the program itself stays in your space (nothing you edited is
 * lost) and can be followed again. ≥44px targets, no table.
 */
export function TrainProgramsPage() {
  const { t } = useTranslation(['assignments', 'explore', 'programs', 'common'])
  const { orgId } = useActiveOrg()
  const programs = usePrograms(orgId)
  const mine = useMyAssignments(orgId)
  const [q, setQ] = useState('')
  const explore = useExplorePrograms({ q })
  const byProgram = new Map((mine.data ?? []).map((a) => [a.program_id, a]))
  const own = programs.data ?? []
  // Never list a program twice: your own published ones and the ones you already have a copy of
  // are in "Mina program".
  const copied = new Set(own.map((p) => p.source_program_id).filter((id): id is string => !!id))
  const found = (explore.data ?? []).filter((p) => p.creator.org_id !== orgId && !copied.has(p.id))

  return (
    <>
      <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-4 mb-6">{t('assignments:trainPrograms.title')}</h1>

      <section aria-labelledby="my-programs-title">
        <h2 id="my-programs-title" className="eyebrow eyebrow--faint mb-3 block">{t('assignments:trainPrograms.mine')}</h2>
        {programs.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
        {programs.isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(programs.error)}</p> : null}
        {programs.data && own.length === 0 ? <EmptyState text={t('assignments:trainPrograms.empty')} /> : null}
        {own.length > 0 ? (
          <ul className="m-0 list-none border-t border-line p-0 animate-fade-up">
            {own.map((p) => <MyProgramRow key={p.id} orgId={orgId} program={p} assignment={byProgram.get(p.id) ?? null} />)}
          </ul>
        ) : null}
      </section>

      <section aria-labelledby="find-programs-title" className="mt-12">
        <h2 id="find-programs-title" className="eyebrow eyebrow--faint mb-3 block">{t('assignments:trainPrograms.find')}</h2>
        <label className="mb-4 block">
          <span className="sr-only">{t('explore:list.search')}</span>
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('explore:list.searchPlaceholder')} autoComplete="off" />
        </label>
        {explore.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
        {explore.isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(explore.error)}</p> : null}
        {explore.data && found.length === 0 ? <EmptyState text={t('explore:list.empty')} /> : null}
        {found.length > 0 ? (
          <ul className="m-0 list-none border-t border-line p-0">
            {found.map((p) => <FoundProgramRow key={p.id} program={p} />)}
          </ul>
        ) : null}
      </section>
    </>
  )
}

function MyProgramRow({ orgId, program: p, assignment }: { orgId: string; program: ProgramSummary; assignment: Assignment | null }) {
  const { t } = useTranslation(['assignments', 'programs'])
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
    } catch {
      setError(t('assignments:errors.generic'))
    }
  }

  return (
    <li className="border-b border-line py-4" data-testid="train-program-row">
      <div className="flex items-center gap-4">
        <CoverImage variant="thumb" url={p.cover_url} name={p.name} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-[1.1rem] font-semibold leading-[1.2] text-ink">{p.name}</p>
          <p className="truncate font-mono text-[0.82rem] tracking-[0.02em] text-faint">{programMeta(p, tp)}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {assignment ? (
          <>
            <Link to={href(`/train/program/${assignment.id}`)} className={buttonClass({ variant: 'ghost', size: 'athlete' })}>{t('assignments:actions.viewPlan')}</Link>
            <Button type="button" variant="ghost" size="athlete" onClick={() => void onUnfollow()} loading={transition.isPending}>{t('assignments:actions.unfollow')}</Button>
          </>
        ) : (
          <Button type="button" variant="primary" size="athlete" onClick={() => void onFollow()} loading={follow.isPending}>{t('assignments:actions.follow')}</Button>
        )}
      </div>
      {error ? <p role="alert" className="mt-2 text-[0.9rem] text-danger">{error}</p> : null}
    </li>
  )
}

function FoundProgramRow({ program: p }: { program: ExploreProgramSummary }) {
  const { t } = useTranslation('programs')
  return (
    <li className="border-b border-line" data-testid="found-program-row">
      <Link to={`/utforska/${p.id}`} className="flex min-h-[56px] items-center gap-4 py-4 transition-colors duration-250 hover:bg-paper-2/50">
        <CoverImage url={p.cover_url} name={p.name} variant="thumb" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-[1.05rem] font-semibold">{p.name}</p>
          <p className="truncate font-mono text-[0.82rem] tracking-[0.02em] text-faint">{programMeta(p, t)}</p>
          <p className="truncate text-[0.85rem] text-muted">{p.creator.name}</p>
        </div>
        <span aria-hidden="true" className="shrink-0 text-faint">→</span>
      </Link>
    </li>
  )
}
