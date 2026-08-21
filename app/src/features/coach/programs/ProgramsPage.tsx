import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { usePrograms, type ProgramSummary } from '@/hooks/usePrograms'
import { Badge } from '@/components/ui/Badge'
import { buttonClass } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Input } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'
import { Row, Rows } from '@/components/ui/Rows'
import { CoverImage } from '@/components/media/CoverImage'

/**
 * The program list (coach): search over the org's live programs, hairline rows (name · mode ·
 * N dagar / N veckor · Mall), "Nytt program" as the one primary action.
 */
export function ProgramsPage() {
  const { t } = useTranslation(['programs', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const [q, setQ] = useState('')
  const filtered = !!q.trim()
  const list = usePrograms(orgId, { q })
  const items = list.data ?? []
  const showHeaderAction = !(list.data && items.length === 0 && !filtered)

  return (
    <>
      <PageHeader
        title={t('programs:list.title')}
        eyebrow={list.data ? t('programs:list.count', { count: items.length }) : undefined}
        actions={showHeaderAction ? <Link to={href('/coach/programs/new')} className={buttonClass({ variant: 'primary' })}>{t('programs:list.new')}</Link> : null}
      />

      <div className="mb-8 flex flex-wrap items-center gap-4">
        <label className="block w-full max-w-[420px]">
          <span className="sr-only">{t('programs:list.search')}</span>
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('programs:list.searchPlaceholder')} autoComplete="off" />
        </label>
        {filtered ? <button type="button" onClick={() => setQ('')} className="link-arrow cursor-pointer">{t('programs:list.clearFilters')}</button> : null}
      </div>

      {list.isLoading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
      {list.isError ? <p className="text-[0.85rem] text-danger">{apiErrorText(list.error)}</p> : null}
      {list.data && items.length === 0 ? (
        <EmptyState
          text={filtered ? t('programs:list.emptyFiltered') : t('programs:list.empty')}
          action={filtered ? null : <Link to={href('/coach/programs/new')} className={buttonClass({ variant: 'primary' })}>{t('programs:list.new')}</Link>}
        />
      ) : null}
      {items.length > 0 ? (
        <Rows className="animate-fade-up">
          {items.map((p) => (
            <ProgramRow key={p.id} program={p} to={href(`/coach/programs/${p.id}`)} />
          ))}
        </Rows>
      ) : null}
    </>
  )
}

function ProgramRow({ program, to }: { program: ProgramSummary; to: string }) {
  const { t } = useTranslation('programs')
  const meta = [t(`mode.${program.schedule_mode}`)]
  if (program.schedule_mode === 'weekly' && program.length_weeks) meta.push(t('list.weeks', { count: program.length_weeks }))
  meta.push(t('list.days', { count: program.day_count }))
  return (
    <Row>
      <div className="flex min-w-0 items-center gap-4">
        <CoverImage variant="thumb" url={program.cover_url} name={program.name} />
        <div className="min-w-0 flex flex-col gap-1">
          <Link to={to} className="font-display text-[1.2rem] leading-[1.15] text-ink hover:text-accent transition-colors duration-[250ms]">
            {program.name}
          </Link>
          <div className="font-mono text-[0.85rem] tracking-[0.02em] text-faint">{meta.join(' · ')}</div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {program.is_template ? <Badge variant="faint">{t('list.template')}</Badge> : null}
        <Link to={to} className={buttonClass({ variant: 'ghost' })}>{t('list.open')}</Link>
      </div>
    </Row>
  )
}
