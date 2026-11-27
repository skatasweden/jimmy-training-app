import { useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query'
import { apiErrorText } from '@/lib/api-errors'
import { QUIET } from '@/components/soft/soft'
import type { PostPage } from '@/hooks/useSocial'
import { PostCard } from './PostCard'

/**
 * A list of post cards, 20 at a time (the feed, a profile). The next page loads by itself when the
 * end of the list comes near (an IntersectionObserver a screen ahead); the "Visa fler" button under
 * the list does the same for a browser without one, or a reader who got there first.
 */
export function PostList({ query, empty }: { query: UseInfiniteQueryResult<InfiniteData<PostPage>>; empty: ReactNode }) {
  const { t } = useTranslation(['social', 'common'])
  const end = useRef<HTMLDivElement>(null)
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query
  useEffect(() => {
    const el = end.current
    if (!el || !hasNextPage || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting) && !isFetchingNextPage) void fetchNextPage()
    }, { rootMargin: '800px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage])

  if (query.isLoading) return <p className="text-[0.95rem] text-muted">{t('social:feed.loading')}</p>
  // a refresh or the next page that fails keeps the posts already on screen (the button below asks again)
  if (!query.data) return query.isError ? <p role="alert" className="text-[0.95rem] text-danger">{apiErrorText(query.error)}</p> : <>{empty}</>
  const posts = query.data.pages.flatMap((p) => p.posts)
  if (posts.length === 0) return <>{empty}</>
  return (
    <div>
      <ol className="m-0 list-none space-y-2 p-0 min-[560px]:space-y-5" data-testid="post-list">
        {posts.map((p) => <li key={p.id}><PostCard post={p} /></li>)}
      </ol>
      <div ref={end} className="mt-6 flex justify-center">
        {hasNextPage ? (
          <button type="button" className={QUIET} disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
            {isFetchingNextPage ? t('common:loading') : t('social:feed.loadMore')}
          </button>
        ) : posts.length > 3 ? <p className="text-[0.85rem] text-faint">{t('social:feed.end')}</p> : null}
      </div>
    </div>
  )
}
