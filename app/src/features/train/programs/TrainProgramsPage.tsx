import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { categoryName, programMeta, usePrograms, type ProgramSummary } from '@/hooks/usePrograms'
import { useMyAssignments } from '@/hooks/useAssignments'
import { useProfile } from '@/hooks/useProfile'
import { useExploreCategories, useExplorePrograms, type ExploreCreator, type ExploreProgramSummary, type ExploreScope, type ExploreSort, type RatingSummary } from '@/hooks/useExplore'
import { EmptyState } from '@/components/ui/EmptyState'
import { Input } from '@/components/ui/Input'
import { Sheet } from '@/components/ui/Sheet'
import { Avatar } from '@/components/social/Avatar'
import { ProgramPoster } from '@/components/media/ProgramPoster'
import { RatingLine } from '@/components/rating/Stars'
import { PRIMARY, QUIET } from '@/components/soft/soft'
import { ProgramStar } from '../favorites/FavoriteStar'
import { FollowControl, type FollowTarget } from './FollowControl'
import { useContentName } from '@/hooks/useContentName'

/**
 * `/train/programs` — Program: every program as a post, as in Flöde (spec 2026-11-27, Erik: "alla
 * program borde synas likt så i feedet … super bra UX för mobil").
 *
 *   1. On top: the search, and **Filter** (a sheet: sort by newest or best rating, and category).
 *   2. Under it, always in sight: **Alla · Vänner · Mina** — everybody's public programs, those of
 *      the people who accepted you in Flöde, and every program of your own space (built or
 *      followed, public or private): the one you follow first, then the paused ones.
 *   3. The posts: who made it → the cover edge to edge → name with the star, meta, the rating (a
 *      link to the reviews), the description → **Visa innehåll** and **Följ** (or **Följer ✓**,
 *      or **Återuppta**) side by side.
 *
 * The circles row is gone: your programs are under Mina, and the plan you follow opens from Idag
 * or from Följer.
 */
type View = 'all' | 'friends' | 'mine'
const VIEWS: readonly View[] = ['all', 'friends', 'mine']

/** One post, whichever list it comes from. */
interface FeedItem {
  key: string
  name: string
  description: string | null
  category: string | null
  meta: ProgramSummary | ExploreProgramSummary
  cover_url: string | null
  creator: Pick<ExploreCreator, 'name' | 'avatar_url' | 'user_id'>
  rating: RatingSummary | null
  badge: string | null
  contentHref: string
  reviewsHref: string | null
  target: FollowTarget
}

export function TrainProgramsPage() {
  const names = useContentName()
  const { t } = useTranslation(['explore', 'assignments', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const [view, setView] = useState<View>('all')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<ExploreSort>('recent')
  const [category, setCategory] = useState('')
  const [filtering, setFiltering] = useState(false)
  const closeFilter = useCallback(() => setFiltering(false), [])

  const scope: ExploreScope = view === 'friends' ? 'friends' : 'all'
  // Mina reads your own space; the public list still feeds it the ratings (yours and your copies' sources).
  const explore = useExplorePrograms(view === 'mine' ? {} : { q, sort, category, scope })
  const programs = usePrograms(orgId)
  const mine = useMyAssignments(orgId)
  const profile = useProfile()

  const items = useMemo<FeedItem[]>(() => {
    const pub = explore.data ?? []
    if (view !== 'mine') {
      return pub.map((p) => ({
        key: p.id, name: names.program(p), description: names.description(p.description, p.translations), category: p.category, meta: p, cover_url: p.cover_url,
        creator: p.creator, rating: p.rating, badge: p.creator.org_id === orgId ? t('explore:post.badgeYours') : null,
        contentHref: `/utforska/${p.id}`, reviewsHref: `/utforska/${p.id}#recensioner`,
        target: { kind: 'public', programId: p.id, creatorOrgId: p.creator.org_id },
      }))
    }
    const byId = new Map(pub.map((p) => [p.id, p]))
    const me = { name: profile.data?.display_name ?? '', avatar_url: profile.data?.avatar_url ?? null, user_id: profile.data?.id ?? null }
    const needle = q.trim().toLocaleLowerCase('sv')
    const cat = category.trim().toLocaleLowerCase('sv')
    const list = (programs.data ?? [])
      .filter((p) => !needle || p.name.toLocaleLowerCase('sv').includes(needle))
      .filter((p) => !cat || (p.category ?? '').trim().toLocaleLowerCase('sv') === cat)
      .map((p): FeedItem => {
        const source = p.source_program_id ? byId.get(p.source_program_id) ?? null : null
        const ratedId = p.visibility === 'public' ? p.id : source?.id ?? null
        const rated = ratedId ? byId.get(ratedId) ?? null : null
        return {
          key: p.id, name: names.program(p), description: names.description(p.description, p.translations), category: p.category, meta: p, cover_url: p.cover_url,
          creator: source?.creator ?? me,
          rating: rated?.rating ?? null,
          badge: p.source_program_id ? t('explore:post.badgeCopy') : p.visibility === 'private' ? t('explore:post.badgePrivate') : t('explore:post.badgePublic'),
          contentHref: href(`/train/programs/${p.id}`),
          reviewsHref: ratedId ? href(`/train/programs/${p.id}#recensioner`) : null,
          target: { kind: 'own', programId: p.id },
        }
      })
    if (sort === 'rating') {
      list.sort((a, b) => (b.rating?.average ?? -1) - (a.rating?.average ?? -1) || (b.rating?.count ?? 0) - (a.rating?.count ?? 0))
    } else {
      // this is where a paused program is found again: active, then paused, then the rest in their order
      const status = new Map((mine.data ?? []).map((a) => [a.program_id, a.status]))
      const place = (id: string) => (status.get(id) === 'active' ? 0 : status.get(id) === 'paused' ? 1 : 2)
      list.sort((a, b) => place(a.key) - place(b.key))
    }
    return list
  }, [view, explore.data, programs.data, mine.data, profile.data, q, category, sort, orgId, href, t])

  const loading = view === 'mine' ? programs.isLoading : explore.isLoading
  const error = view === 'mine' ? programs.error : explore.error
  const filtered = !!q.trim() || !!category
  const emptyText = filtered
    ? t('explore:list.noMatch')
    : view === 'friends' ? t('explore:list.emptyFriends') : view === 'mine' ? t('explore:list.emptyMine') : t('explore:list.empty')
  const activeFilters = (sort !== 'recent' ? 1 : 0) + (category ? 1 : 0)

  return (
    <>
      <h1 className="sr-only">{t('assignments:trainPrograms.title')}</h1>

      <div className="flex gap-2 pt-4">
        <label className="min-w-0 flex-1">
          <span className="sr-only">{t('explore:list.search')}</span>
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('explore:list.searchPlaceholder')} autoComplete="off" className="min-h-[48px] text-[16px]" />
        </label>
        <button
          type="button" onClick={() => setFiltering(true)} aria-haspopup="dialog" data-testid="filter-button"
          aria-label={activeFilters ? t('explore:filter.buttonActive', { count: activeFilters }) : t('explore:filter.button')}
          className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded border border-line text-ink transition-transform duration-150 active:scale-95 active:bg-paper-2 [touch-action:manipulation]"
        >
          <FilterIcon />
          {activeFilters ? (
            <span aria-hidden="true" className="absolute -right-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1 text-[0.7rem] font-semibold leading-none text-paper ring-2 ring-paper">{activeFilters}</span>
          ) : null}
        </button>
      </div>

      <div role="tablist" aria-label={t('explore:views.label')} className="mt-3 grid grid-cols-3 gap-1 rounded-full bg-paper-2 p-1" data-testid="views">
        {VIEWS.map((v) => (
          <button
            key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} data-testid={`view-${v}`}
            className={`min-h-[44px] min-w-0 truncate rounded-full px-2 text-[0.92rem] font-semibold transition-colors duration-150 [touch-action:manipulation] ${view === v ? 'bg-surface text-ink shadow-card' : 'text-muted active:text-ink'}`}
          >
            {t(`explore:views.${v}`)}
          </button>
        ))}
      </div>

      {activeFilters ? (
        <div className="mt-3 flex flex-wrap gap-2" data-testid="active-filters">
          {sort === 'rating' ? <FilterChip label={t('explore:filter.sortRating')} onRemove={() => setSort('recent')} removeLabel={t('explore:filter.remove', { name: t('explore:filter.sortRating') })} /> : null}
          {category ? <FilterChip label={categoryName(category, (k, o) => t(`programs:${k}`, o) as string)} onRemove={() => setCategory('')} removeLabel={t('explore:filter.remove', { name: category })} /> : null}
        </div>
      ) : null}

      <section aria-label={t(`explore:views.${view}`)} className="mt-4 pb-6">
        {loading ? <p className="text-[0.9rem] text-muted">{t('common:loading')}</p> : null}
        {error ? <p className="text-[0.9rem] text-danger">{apiErrorText(error)}</p> : null}
        {!loading && !error && items.length === 0 ? (
          <EmptyState
            text={emptyText}
            action={view === 'friends' && !filtered ? <Link to={href('/train/feed')} className={QUIET}>{t('explore:list.findPeople')}</Link> : undefined}
          />
        ) : null}
        {items.length > 0 ? (
          <ul className="m-0 list-none space-y-2 p-0 min-[560px]:space-y-5">
            {items.map((item) => <ProgramPost key={item.key} item={item} spaceId={orgId} />)}
          </ul>
        ) : null}
      </section>

      {filtering ? (
        <FilterSheet
          sort={sort} category={category} onSort={setSort} onCategory={setCategory}
          onClear={() => { setSort('recent'); setCategory('') }} onClose={closeFilter}
        />
      ) : null}
    </>
  )
}

/**
 * One program as a post (DESIGN_SYSTEM.md "Program post"): edge to edge below 560 px like a Flöde
 * post, a white card above it. Maker → cover (a link to the content) → name and star, meta, rating,
 * description → Visa innehåll · Följ.
 */
function ProgramPost({ item, spaceId }: { item: FeedItem; spaceId: string }) {
  const { t } = useTranslation(['explore', 'programs'])
  const { t: tp } = useTranslation('programs')
  const href = useOrgHref()
  const maker = item.creator.user_id ? href(`/train/people/${item.creator.user_id}`) : null
  const who = (
    <>
      <Avatar name={item.creator.name} url={item.creator.avatar_url} size={40} />
      <span className="min-w-0 truncate text-[0.95rem] font-semibold text-ink">{item.creator.name}</span>
    </>
  )
  return (
    <li className="bg-surface pb-4 max-[559px]:-mx-5 min-[560px]:overflow-hidden min-[560px]:rounded-card min-[560px]:shadow-card" data-testid="program-post">
      <div className="flex items-center gap-3 px-5 py-3">
        {maker
          ? <Link to={maker} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3">{who}</Link>
          : <span className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3">{who}</span>}
        {item.badge ? <span className="shrink-0 rounded-chip bg-paper-2 px-2.5 py-1 text-[0.78rem] font-medium text-muted" data-testid="post-badge">{item.badge}</span> : null}
      </div>
      <Link to={item.contentHref} aria-label={t('explore:post.open', { name: item.name })} className="block transition-opacity duration-150 active:opacity-80">
        <ProgramPoster name={item.name} url={item.cover_url} />
      </Link>
      <div className="px-5 pt-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <Link to={item.contentHref} className="block font-display text-[1.25rem] font-semibold leading-[1.2] text-ink">{item.name}</Link>
            <p className="mt-0.5 text-[0.9rem] text-muted">{programMeta(item.meta, tp)}</p>
          </div>
          <span className="-mr-2.5 -mt-2 shrink-0"><ProgramStar orgId={spaceId} programId={item.key} /></span>
        </div>
        {item.rating && item.reviewsHref ? (
          <Link to={item.reviewsHref} className="mt-1 inline-flex min-h-[32px] items-center" data-testid="post-rating">
            <RatingLine rating={item.rating} />
          </Link>
        ) : null}
        {item.description ? <p className="mt-1.5 line-clamp-3 text-[0.95rem] leading-[1.55] text-ink">{item.description}</p> : null}
        <div className="mt-3">
          <FollowControl spaceId={spaceId} target={item.target} name={item.name} contentHref={item.contentHref} />
        </div>
      </div>
    </li>
  )
}

function FilterChip({ label, onRemove, removeLabel }: { label: string; onRemove: () => void; removeLabel: string }) {
  return (
    <button
      type="button" onClick={onRemove} aria-label={removeLabel}
      className="inline-flex min-h-[36px] max-w-full items-center gap-1.5 rounded-full bg-accent-tint pl-3 pr-2 text-[0.88rem] font-medium text-accent transition-transform duration-150 active:scale-95 [touch-action:manipulation]"
    >
      <span className="min-w-0 truncate">{label}</span>
      <svg width={16} height={16} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0"><path d="M7 7l10 10M17 7 7 17" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" /></svg>
    </button>
  )
}

/** Filter: sort (Senaste / Bäst betyg) and category (the ones in use). Changes apply at once; Visa closes. */
function FilterSheet({
  sort, category, onSort, onCategory, onClear, onClose,
}: {
  sort: ExploreSort
  category: string
  onSort: (s: ExploreSort) => void
  onCategory: (c: string) => void
  onClear: () => void
  onClose: () => void
}) {
  const { t } = useTranslation(['explore', 'common'])
  const categories = useExploreCategories()
  const choice = (on: boolean) =>
    `inline-flex min-h-[44px] max-w-full items-center rounded-full px-4 text-[0.92rem] font-medium transition-transform duration-150 active:scale-95 [touch-action:manipulation] ${on ? 'bg-ink text-paper' : 'bg-paper-2 text-ink'}`
  return (
    <Sheet label={t('explore:filter.title')} closeLabel={t('common:actions.close')} onClose={onClose}>
      <div className="py-5" data-testid="filter-sheet">
        <h3 className="text-[0.95rem] font-semibold text-ink">{t('explore:filter.sort')}</h3>
        <div role="radiogroup" aria-label={t('explore:filter.sort')} className="mt-3 flex flex-wrap gap-2">
          {(['recent', 'rating'] as const).map((s) => (
            <button key={s} type="button" role="radio" aria-checked={sort === s} onClick={() => onSort(s)} className={choice(sort === s)} data-testid={`sort-${s}`}>
              {s === 'recent' ? t('explore:filter.sortRecent') : t('explore:filter.sortRating')}
            </button>
          ))}
        </div>

        <h3 className="mt-6 text-[0.95rem] font-semibold text-ink">{t('explore:filter.category')}</h3>
        <div role="radiogroup" aria-label={t('explore:filter.category')} className="mt-3 flex flex-wrap gap-2">
          <button type="button" role="radio" aria-checked={!category} onClick={() => onCategory('')} className={choice(!category)}>{t('explore:filter.allCategories')}</button>
          {(categories.data ?? []).map((c) => {
            const on = category.toLocaleLowerCase('sv') === c.name.toLocaleLowerCase('sv')
            return (
              <button key={c.name} type="button" role="radio" aria-checked={on} onClick={() => onCategory(c.name)} className={choice(on)} data-testid="category-choice">
                <span className="min-w-0 truncate">{categoryName(c.name, (k, o) => t(`programs:${k}`, o) as string)}</span>
                <span className={`ml-1.5 text-[0.8rem] ${on ? 'text-paper/70' : 'text-muted'}`}>{c.count}</span>
              </button>
            )
          })}
        </div>
        {categories.data && categories.data.length === 0 ? <p className="mt-2 text-[0.88rem] text-muted">{t('explore:filter.noCategories')}</p> : null}

        <div className="mt-7 space-y-3">
          <button type="button" onClick={onClose} className={PRIMARY} data-testid="filter-done">{t('explore:filter.done')}</button>
          <button type="button" onClick={onClear} className={`${QUIET} w-full`}>{t('explore:filter.clear')}</button>
        </div>
      </div>
    </Sheet>
  )
}

/** Three sliders — the filter (drawn on the product's 24 grid, stroke 1.75, like the bar's icons). */
function FilterIcon() {
  return (
    <svg width={22} height={22} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round">
      <path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1" />
      <circle cx={15} cy={7} r={2} />
      <circle cx={9} cy={12} r={2} />
      <circle cx={17} cy={17} r={2} />
    </svg>
  )
}
