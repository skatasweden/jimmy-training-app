import { useCallback } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/ui/EmptyState'
import { PostCard } from '@/components/social/PostCard'
import { useOrgHref } from '@/lib/org-href'
import { apiErrorText } from '@/lib/api-errors'
import { ApiError } from '@/lib/api-client'
import { usePost } from '@/hooks/useSocial'

/**
 * `/o/:orgId/train/posts/:postId` — one post on its own (spec 2026-11-26 social §5.5): where a like
 * or a comment notification leads. `?comments=1` opens the comments at once, and closing them drops
 * the parameter (a replace, so a reload or Back does not open them again). A post that is gone,
 * or not shared with you, is one calm line. Deleting your own free post here goes back to the feed.
 */
export function PostPage() {
  const { t } = useTranslation(['social', 'common'])
  const { postId } = useParams<{ postId: string }>()
  const [params, setParams] = useSearchParams()
  const dropCommentsParam = useCallback(() => {
    setParams((p) => { if (!p.has('comments')) return p; const next = new URLSearchParams(p); next.delete('comments'); return next }, { replace: true })
  }, [setParams])
  const href = useOrgHref()
  const navigate = useNavigate()
  const post = usePost(postId)
  const backToFeed = useCallback(() => navigate(href('/train/feed'), { replace: true }), [navigate, href])
  return (
    <div className="pb-6">
      <div className="mt-4 mb-6">
        <Link to={href('/train/feed')} className="link-arrow">{t('social:post.backToFeed')}</Link>
      </div>
      {post.isLoading ? <p className="text-muted">{t('common:loading')}</p> : null}
      {post.isError ? (
        <EmptyState text={post.error instanceof ApiError && post.error.status === 404 ? t('social:post.notFound') : apiErrorText(post.error)} />
      ) : null}
      {post.data ? <PostCard post={post.data} initialComments={params.get('comments') === '1'} onCommentsClose={dropCommentsParam} onDeleted={backToFeed} /> : null}
    </div>
  )
}
