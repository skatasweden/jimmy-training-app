import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { categoriesOf, categoryName, programMeta, usePrograms, type ProgramSummary } from '@/hooks/usePrograms'
import { useContentName } from '@/hooks/useContentName'
import { SoftCard } from '@/components/soft/SoftCard'
import { FACT, LIST_CARD, PRIMARY, SEARCH, START_SMALL } from '@/components/soft/soft'
import { PlusIcon } from '@/features/train/session/icons'
import { BuildTop, Chevron, ROW, Thumb } from '../ui'

/**
 * `/o/:orgId/train/build/programs` — your programs (Skapa, 2026-12-17): a white round search, the
 * categories as pills, then one white card of rows — cover · name · what it is · Publikt · chevron.
 */
export function ProgramsPage() {
  const { t } = useTranslation(['programs', 'build', 'common'])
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
  const empty = !!list.data && items.length === 0 && !filtered
  const catName = (c: string) => categoryName(c, (k, o) => t(`programs:${k}`, o) as string)

  return (
    <div className="mx-auto max-w-[640px]">
      <BuildTop
        back="/train/build"
        title={t('programs:list.title')}
        action={empty ? null : <Link to={href('/train/build/programs/new')} className={START_SMALL}><PlusIcon size={16} />{t('build:new')}</Link>}
      />
      {empty ? (
        <SoftCard className="text-center">
          <p className="text-[0.95rem] leading-[1.6] text-muted">{t('programs:list.empty')}</p>
          <Link to={href('/train/build/programs/new')} className={`${PRIMARY} mt-4`}>{t('programs:list.new')}</Link>
        </SoftCard>
      ) : (
        <>
          <label className="block">
            <span className="sr-only">{t('programs:list.search')}</span>
            <input type="search" className={SEARCH} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('programs:list.searchPlaceholder')} autoComplete="off" enterKeyHint="search" />
          </label>
          {categories.length > 0 ? (
            <div role="group" aria-label={t('programs:list.filterCategory')} data-swipe-own className="-mx-5 mt-3 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:mx-0 lg:flex-wrap lg:px-0">
              {[null, ...categories].map((c) => {
                const on = activeCategory === c
                return (
                  <button key={c ?? 'all'} type="button" aria-pressed={on} onClick={() => setCategory(c)}
                    className={`min-h-[44px] shrink-0 whitespace-nowrap rounded-full px-4 text-[0.95rem] font-medium [touch-action:manipulation] active:scale-[0.97] ${on ? 'bg-ink text-paper' : 'bg-surface text-ink shadow-card'}`}>
                    {c === null ? t('build:gallery.all') : catName(c)}
                  </button>
                )
              })}
            </div>
          ) : null}
          {list.isLoading ? <p className="mt-6 text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
          {list.isError ? <p className="mt-6 text-[0.9rem] text-danger">{apiErrorText(list.error)}</p> : null}
          {list.data && visible.length === 0 ? <p className="mt-6 text-[0.95rem] text-muted">{t('programs:list.emptyFiltered')}</p> : null}
          {visible.length > 0 ? (
            <ul className={`${LIST_CARD} mt-4`} data-testid="program-list">
              {visible.map((p) => <ProgramRow key={p.id} program={p} to={href(`/train/build/programs/${p.id}`)} />)}
            </ul>
          ) : null}
        </>
      )}
    </div>
  )
}

function ProgramRow({ program, to }: { program: ProgramSummary; to: string }) {
  const names = useContentName()
  const { t } = useTranslation('programs')
  const name = names.program(program)
  return (
    <li>
      <Link to={to} className={ROW}>
        <Thumb url={program.cover_url} name={name} shape="wide" />
        <span className="min-w-0 flex-1">
          <span className="block font-display text-[1.12rem] leading-[1.2] text-ink [overflow-wrap:anywhere]">{name}</span>
          <span className="mt-1 block text-[0.85rem] text-muted">{programMeta(program, t)}</span>
          {program.visibility === 'public' || program.is_template ? (
            <span className="mt-1.5 flex flex-wrap gap-1.5">
              {program.visibility === 'public' ? <span className={FACT}>{t('list.publicBadge')}</span> : null}
              {program.is_template ? <span className={FACT}>{t('list.template')}</span> : null}
            </span>
          ) : null}
        </span>
        <Chevron />
      </Link>
    </li>
  )
}
