import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { usePrograms, type ProgramSummary } from '@/hooks/usePrograms'
import { localToday, useMyAssignments, useSelfAssign } from '@/hooks/useAssignments'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { CoverImage } from '@/components/media/CoverImage'

/**
 * `/train/programs` — the org's programs with "Följ program" (self-assign, start = today). A
 * program the athlete already follows shows "Följer". Stacked rows, ≥44px targets, no table.
 */
export function TrainProgramsPage() {
  const { t } = useTranslation(['assignments', 'programs', 'common'])
  const { orgId } = useActiveOrg()
  const programs = usePrograms(orgId)
  const mine = useMyAssignments(orgId)
  const followed = new Set((mine.data ?? []).map((a) => a.program_id))
  const list = programs.data ?? []

  return (
    <>
      <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-4 mb-6">{t('assignments:trainPrograms.title')}</h1>
      {programs.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {programs.isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(programs.error)}</p> : null}
      {programs.data && list.length === 0 ? <EmptyState text={t('assignments:trainPrograms.empty')} /> : null}
      {list.length > 0 ? (
        <ul className="border-t border-line list-none p-0 m-0 animate-fade-up">
          {list.map((p) => <ProgramRow key={p.id} orgId={orgId} program={p} following={followed.has(p.id)} />)}
        </ul>
      ) : null}
    </>
  )
}

function ProgramRow({ orgId, program: p, following }: { orgId: string; program: ProgramSummary; following: boolean }) {
  const { t } = useTranslation(['assignments', 'programs'])
  const href = useOrgHref()
  const navigate = useNavigate()
  const follow = useSelfAssign(orgId)
  const [error, setError] = useState<string | null>(null)
  const meta = [t(`programs:mode.${p.schedule_mode}`)]
  if (p.schedule_mode === 'weekly' && p.length_weeks) meta.push(t('programs:list.weeks', { count: p.length_weeks }))
  meta.push(t('programs:list.days', { count: p.day_count }))

  async function onFollow() {
    setError(null)
    try {
      await follow.mutateAsync({ program_id: p.id, start_date: localToday() })
      navigate(href('/train'))
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'already_assigned' ? t('assignments:errors.already_assigned') : t('assignments:errors.generic'))
    }
  }

  return (
    <li className="border-b border-line py-5 flex flex-col gap-3" data-testid="train-program-row">
      <div className="flex items-start gap-4">
        <CoverImage variant="thumb" url={p.cover_url} name={p.name} />
        <div className="min-w-0 flex flex-col gap-1">
          <span className="font-display text-[1.25rem] leading-[1.15] text-ink">{p.name}</span>
          <span className="font-mono text-[0.85rem] tracking-[0.02em] text-faint">{meta.join(' · ')}</span>
          {p.description ? <p className="text-[0.95rem] leading-[1.6] text-muted">{p.description}</p> : null}
        </div>
      </div>
      {following ? (
        <div><Badge variant="accent">{t('assignments:actions.following')}</Badge></div>
      ) : (
        <Button type="button" variant="ghost" size="athlete" onClick={() => void onFollow()} loading={follow.isPending}>{t('assignments:actions.follow')}</Button>
      )}
      {error ? <p role="alert" className="text-[0.9rem] text-danger">{error}</p> : null}
    </li>
  )
}
