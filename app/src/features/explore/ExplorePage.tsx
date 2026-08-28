import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { AppShell } from '@/components/shell/AppShell'
import { PageHeader } from '@/components/ui/PageHeader'
import { Input } from '@/components/ui/Input'
import { ChipGroup } from '@/components/ui/ChipGroup'
import { EmptyState } from '@/components/ui/EmptyState'
import { CoverImage } from '@/components/media/CoverImage'
import { apiErrorText } from '@/lib/api-errors'
import { programMeta } from '@/hooks/usePrograms'
import { useExplorePrograms, type ExploreProgramSummary } from '@/hooks/useExplore'

/**
 * `/utforska` — every public program, for any signed-in user (spec 2026-08-28 §2.2). USER-scoped
 * like `/konto`: no OrgProvider, no org hooks — links are plain paths. Search hits the server;
 * category/creator chips filter the loaded page client-side (the same stance as the program list).
 */
export function ExplorePage() {
  const { t } = useTranslation(['explore', 'programs', 'common'])
  const [q, setQ] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const [creator, setCreator] = useState<string | null>(null)
  const list = useExplorePrograms({ q })
  const items = list.data ?? []
  const categories = useMemo(
    () => Array.from(new Set(items.map((p) => p.category).filter((c): c is string => !!c))).sort((a, b) => a.localeCompare(b, 'sv')),
    [items],
  )
  const creators = useMemo(() => {
    const seen = new Map<string, string>()
    for (const p of items) if (!seen.has(p.creator.org_id)) seen.set(p.creator.org_id, p.creator.name)
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1], 'sv'))
  }, [items])
  const activeCategory = category && categories.includes(category) ? category : null
  const activeCreator = creator && creators.some(([id]) => id === creator) ? creator : null
  const visible = items.filter((p) => (!activeCategory || p.category === activeCategory) && (!activeCreator || p.creator.org_id === activeCreator))

  return (
    <AppShell column="wide">
      <PageHeader title={t('explore:list.title')} eyebrow={list.data ? t('explore:list.count', { count: visible.length }) : undefined} />
      <div className="mb-8 space-y-4">
        <label className="block w-full max-w-[420px]">
          <span className="sr-only">{t('explore:list.search')}</span>
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('explore:list.searchPlaceholder')} autoComplete="off" />
        </label>
        {categories.length > 0 ? <ChipGroup options={categories} value={activeCategory} onChange={setCategory} label={t('explore:list.filterCategory')} render={(c) => c} /> : null}
        {creators.length > 1 ? (
          <ChipGroup
            options={creators.map(([id]) => id)}
            value={activeCreator}
            onChange={setCreator}
            label={t('explore:list.filterCreator')}
            render={(id) => creators.find(([cid]) => cid === id)?.[1] ?? id}
          />
        ) : null}
      </div>
      {list.isLoading ? <p className="font-mono text-[0.85rem] uppercase tracking-[0.04em] text-faint">{t('common:loading')}</p> : null}
      {list.isError ? <p className="text-[0.9rem] text-danger">{apiErrorText(list.error)}</p> : null}
      {list.data && visible.length === 0 ? <EmptyState text={t('explore:list.empty')} /> : null}
      {visible.length > 0 ? (
        <ol className="border-t border-line animate-fade-up">
          {visible.map((p) => <ExploreRow key={p.id} program={p} />)}
        </ol>
      ) : null}
    </AppShell>
  )
}

function ExploreRow({ program: p }: { program: ExploreProgramSummary }) {
  const { t } = useTranslation('programs')
  return (
    <li className="border-b border-line">
      <Link to={`/utforska/${p.id}`} className="flex items-center gap-4 py-4 transition-colors duration-250 hover:bg-paper-2/50">
        <div className="w-[72px] shrink-0"><CoverImage url={p.cover_url} name={p.name} variant="thumb" /></div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-[1.05rem] font-semibold">{p.name}</p>
          <p className="truncate font-mono text-[0.85rem] tracking-[0.04em] text-faint">{programMeta(p, t)}</p>
        </div>
        <span className="shrink-0 font-mono text-[0.8rem] uppercase tracking-[0.1em] text-muted">{p.creator.name}</span>
      </Link>
    </li>
  )
}
