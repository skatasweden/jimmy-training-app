import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { categoriesOf, programMeta, usePrograms, type ProgramSummary } from '@/hooks/usePrograms'
import { Badge } from '@/components/ui/Badge'
import { buttonClass } from '@/components/ui/Button'
import { ChipGroup } from '@/components/ui/ChipGroup'
import { EmptyState } from '@/components/ui/EmptyState'
import { Input } from '@/components/ui/Input'
import { PageHeader } from '@/components/ui/PageHeader'
import { Row, Rows } from '@/components/ui/Rows'
import { CoverImage } from '@/components/media/CoverImage'

/**
 * The program list (coach): search + category chips over the org's live programs. Mobile: an
 * image-forward single-column feed (large 3:2 cover on top). Desktop (md+): hairline rows with a
 * small thumb. "Nytt program" as the one primary action.
 */
export function ProgramsPage() {
  const { t } = useTranslation(['programs', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const [q, setQ] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const list = usePrograms(orgId, { q })
  const items = list.data ?? []
  const categories = useMemo(() => categoriesOf(items), [items])
  // A selection that no longer exists (search narrowed the list) silently falls back to "all".
  const activeCategory = category && categories.includes(category) ? category : null
  const visible = activeCategory ? items.filter((p) => p.category === activeCategory) : items
  const filtered = !!q.trim() || !!activeCategory
  const showHeaderAction = !(list.data && items.length === 0 && !filtered)

  return (
    <>
      <PageHeader
        title={t('programs:list.title')}
        eyebrow={list.data ? t('programs:list.count', { count: visible.length }) : undefined}
        actions={showHeaderAction ? <Link to={href('/coach/programs/new')} className={buttonClass({ variant: 'primary' })}>{t('programs:list.new')}</Link> : null}
      />

      <nav aria-label={t('programs:list.surfaces')} className="mb-6 inline-flex rounded border border-line p-[2px] text-[0.85rem] font-medium">
        <span aria-current="page" className="rounded-sm bg-ink px-[0.85em] py-[0.45em] text-paper">{t('programs:list.mine')}</span>
        <Link to="/utforska" className="px-[0.85em] py-[0.45em] text-muted transition-colors duration-[250ms] hover:text-ink">{t('common:nav.explore')}</Link>
      </nav>

      <div className="mb-8 space-y-4">
        <div className="flex flex-wrap items-center gap-4">
          <label className="block w-full max-w-[420px]">
            <span className="sr-only">{t('programs:list.search')}</span>
            <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('programs:list.searchPlaceholder')} autoComplete="off" />
          </label>
          {filtered ? <button type="button" onClick={() => { setQ(''); setCategory(null) }} className="link-arrow cursor-pointer">{t('programs:list.clearFilters')}</button> : null}
        </div>
        {categories.length > 0 ? (
          <ChipGroup options={categories} value={activeCategory} onChange={setCategory} label={t('programs:list.filterCategory')} render={(c) => c} />
        ) : null}
      </div>

      {list.isLoading ? <p className="text-[0.85rem] text-muted">{t('common:loading')}</p> : null}
      {list.isError ? <p className="text-[0.85rem] text-danger">{apiErrorText(list.error)}</p> : null}
      {list.data && items.length === 0 ? (
        <EmptyState
          text={filtered ? t('programs:list.emptyFiltered') : t('programs:list.empty')}
          action={filtered ? null : <Link to={href('/coach/programs/new')} className={buttonClass({ variant: 'primary' })}>{t('programs:list.new')}</Link>}
        />
      ) : null}
      {visible.length > 0 ? (
        <>
          {/* Mobile: the image-forward feed. */}
          <div className="flex max-w-[520px] flex-col gap-10 animate-fade-up md:hidden">
            {visible.map((p) => (
              <ProgramCard key={p.id} program={p} to={href(`/coach/programs/${p.id}`)} />
            ))}
          </div>
          {/* Desktop: hairline rows with a small thumb. */}
          <div className="hidden md:block">
            <Rows className="animate-fade-up">
              {visible.map((p) => (
                <ProgramRow key={p.id} program={p} to={href(`/coach/programs/${p.id}`)} />
              ))}
            </Rows>
          </div>
        </>
      ) : null}
    </>
  )
}

function ProgramCard({ program, to }: { program: ProgramSummary; to: string }) {
  const { t } = useTranslation('programs')
  return (
    <article className="group relative flex flex-col gap-3">
      <CoverImage variant="card" url={program.cover_url} name={program.name} />
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-3">
          {/* Stretched link: the whole card is clickable while the accessible name stays the program name. */}
          <Link to={to} className="font-display text-[1.45rem] leading-[1.15] text-ink transition-colors duration-[250ms] group-hover:text-accent after:absolute after:inset-0">
            {program.name}
          </Link>
          {program.visibility === 'public' ? <Badge variant="accent">{t('list.publicBadge')}</Badge> : null}
          {program.is_template ? <Badge variant="faint">{t('list.template')}</Badge> : null}
        </div>
        <div className="font-mono text-[0.85rem] tracking-[0.02em] text-faint">{programMeta(program, t)}</div>
      </div>
    </article>
  )
}

function ProgramRow({ program, to }: { program: ProgramSummary; to: string }) {
  const { t } = useTranslation('programs')
  return (
    <Row>
      <div className="flex min-w-0 items-center gap-4">
        <CoverImage variant="thumb" url={program.cover_url} name={program.name} />
        <div className="min-w-0 flex flex-col gap-1">
          <Link to={to} className="font-display text-[1.2rem] leading-[1.15] text-ink hover:text-accent transition-colors duration-[250ms]">
            {program.name}
          </Link>
          <div className="font-mono text-[0.85rem] tracking-[0.02em] text-faint">{programMeta(program, t)}</div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {program.visibility === 'public' ? <Badge variant="accent">{t('list.publicBadge')}</Badge> : null}
        {program.is_template ? <Badge variant="faint">{t('list.template')}</Badge> : null}
        <Link to={to} className={buttonClass({ variant: 'ghost' })}>{t('list.open')}</Link>
      </div>
    </Row>
  )
}
