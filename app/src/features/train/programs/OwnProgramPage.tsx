import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/ui/EmptyState'
import { buttonClass } from '@/components/ui/Button'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { useOwnProgramContent } from '@/hooks/useExplore'
import { ProgramContent } from '@/features/explore/ProgramContent'
import { ProgramStar } from '../favorites/FavoriteStar'
import { FollowControl } from './FollowControl'
import { useContentName } from '@/hooks/useContentName'

/**
 * `/o/:orgId/train/programs/:programId` — "Visa innehåll" for one of YOUR programs (spec 2026-11-27
 * §5.3), whatever its visibility: the same view as a public program. The reviews shown are those
 * of the public program behind it — yours when you published it, the original when it is your copy.
 */
export function OwnProgramPage() {
  const names = useContentName()
  const { t } = useTranslation(['explore', 'common'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  const { programId } = useParams<{ programId: string }>()
  const content = useOwnProgramContent(orgId, programId)
  const back = href('/train/programs')

  if (content.isLoading) return <p className="mt-8 font-mono text-[0.85rem] uppercase tracking-[0.04em] text-faint">{t('common:loading')}</p>
  if (content.isError || !content.data) {
    return (
      <div className="mt-8">
        <EmptyState text={t('explore:detail.notFoundOwn')} action={<Link to={back} className={buttonClass({ variant: 'ghost' })}>{t('explore:detail.back')}</Link>} />
      </div>
    )
  }
  // Your copy shows who made the original; the rest of it is yours.
  const p = content.data.source_creator ? { ...content.data, creator: content.data.source_creator } : content.data
  const reviewsProgramId = p.visibility === 'public' ? p.id : p.source_program_id
  const badge = p.source_program_id ? t('explore:post.badgeCopy') : p.visibility === 'private' ? t('explore:post.badgePrivate') : t('explore:post.badgePublic')
  return (
    <ProgramContent
      program={p}
      back={{ to: back, label: t('explore:detail.back') }}
      reviewsProgramId={reviewsProgramId}
      badge={badge}
      actions={(
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1"><FollowControl spaceId={orgId} target={{ kind: 'own', programId: p.id }} name={names.program(p)} wide /></div>
          <span className="-mr-2.5 pt-1"><ProgramStar orgId={orgId} programId={p.id} /></span>
        </div>
      )}
    />
  )
}
