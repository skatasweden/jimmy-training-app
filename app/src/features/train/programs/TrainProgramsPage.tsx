import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { ApiError } from '@/lib/api-client'
import { apiErrorText } from '@/lib/api-errors'
import { categoriesOf, programMeta, usePrograms, type ProgramSummary } from '@/hooks/usePrograms'
import { localToday, useMyAssignments, useSelfAssign } from '@/hooks/useAssignments'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { ChipGroup } from '@/components/ui/ChipGroup'
import { EmptyState } from '@/components/ui/EmptyState'
import { CoverImage } from '@/components/media/CoverImage'

/**
 * `/train/programs` — the org's programs with "Följ program" (self-assign, start = today). A
 * program the athlete already follows shows "Följer". Category chips filter the list. Mobile: an
 * image-forward single-column feed (large 3:2 cover on top). Desktop (md+): hairline rows with a
 * small thumb. ≥44px targets, no table.
 */
export function TrainProgramsPage() {
  const { t } = useTranslation(['assignments', 'programs', 'common'])
  const { orgId } = useActiveOrg()
  const programs = usePrograms(orgId)
  const mine = useMyAssignments(orgId)
  const followed = new Set((mine.data ?? []).map((a) => a.program_id))
  const [category, setCategory] = useState<string | null>(null)
  const all = programs.data ?? []
  const categories = useMemo(() => categoriesOf(all), [all])
  const activeCategory = category && categories.includes(category) ? category : null
  const list = activeCategory ? all.filter((p) => p.category === activeCategory) : all

  return (
    <>
      <h1 className="text-[clamp(2rem,1.5rem+2vw,2.6rem)] mt-4 mb-6">{t('assignments:trainPrograms.title')}</h1>
      {categories.length > 0 ? (
        <div className="mb-6">
          <ChipGroup options={categories} value={activeCategory} onChange={setCategory} label={t('programs:list.filterCategory')} render={(c) => c} />
        </div>
      ) : null}
      {programs.isLoading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
      {programs.isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(programs.error)}</p> : null}
      {programs.data && all.length === 0 ? <EmptyState text={t('assignments:trainPrograms.empty')} /> : null}
      {list.length > 0 ? (
        <ul className="flex max-w-[520px] list-none flex-col gap-10 p-0 m-0 animate-fade-up md:max-w-none md:gap-0 md:border-t md:border-line">
          {list.map((p) => <ProgramRow key={p.id} orgId={orgId} program={p} following={followed.has(p.id)} />)}
        </ul>
      ) : null}
      <p className="mt-8">
        <Link to="/utforska" className="link-arrow text-[0.9rem]">{t('common:nav.explore')}</Link>
      </p>
    </>
  )
}

function ProgramRow({ orgId, program: p, following }: { orgId: string; program: ProgramSummary; following: boolean }) {
  const { t } = useTranslation(['assignments', 'programs'])
  const { t: tp } = useTranslation('programs')
  const href = useOrgHref()
  const navigate = useNavigate()
  const follow = useSelfAssign(orgId)
  const [error, setError] = useState<string | null>(null)
  const meta = programMeta(p, tp)

  async function onFollow() {
    setError(null)
    try {
      await follow.mutateAsync({ program_id: p.id, start_date: localToday() })
      navigate(href('/train'))
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'already_assigned' ? t('assignments:errors.already_assigned') : t('assignments:errors.generic'))
    }
  }

  const action = following ? (
    <div><Badge variant="accent">{t('assignments:actions.following')}</Badge></div>
  ) : (
    <Button type="button" variant="ghost" size="athlete" onClick={() => void onFollow()} loading={follow.isPending}>{t('assignments:actions.follow')}</Button>
  )

  return (
    <li className="md:border-b md:border-line md:py-5" data-testid="train-program-row">
      {/* Mobile: the image-forward feed card. */}
      <div className="flex flex-col gap-3 md:hidden">
        <CoverImage variant="card" url={p.cover_url} name={p.name} />
        <div className="min-w-0 flex flex-col gap-1">
          <span className="font-display text-[1.45rem] leading-[1.15] text-ink">{p.name}</span>
          <span className="font-mono text-[0.85rem] tracking-[0.02em] text-faint">{meta}</span>
          {p.description ? <p className="text-[0.95rem] leading-[1.6] text-muted">{p.description}</p> : null}
        </div>
        {action}
      </div>
      {/* Desktop: hairline row with a small thumb. */}
      <div className="hidden md:flex md:items-start md:justify-between md:gap-6">
        <div className="flex min-w-0 items-start gap-4">
          <CoverImage variant="thumb" url={p.cover_url} name={p.name} />
          <div className="min-w-0 flex flex-col gap-1">
            <span className="font-display text-[1.25rem] leading-[1.15] text-ink">{p.name}</span>
            <span className="font-mono text-[0.85rem] tracking-[0.02em] text-faint">{meta}</span>
            {p.description ? <p className="text-[0.95rem] leading-[1.6] text-muted">{p.description}</p> : null}
          </div>
        </div>
        <div className="shrink-0">{action}</div>
      </div>
      {error ? <p role="alert" className="mt-2 text-[0.9rem] text-danger">{error}</p> : null}
    </li>
  )
}
