import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { PageColumn } from '@/components/shell/AppShell'
import { EmptyState } from '@/components/ui/EmptyState'
import { buttonClass } from '@/components/ui/Button'
import { useMySpace } from '@/hooks/useOrganizations'
import { useExploreProgram } from '@/hooks/useExplore'
import { ProgramStar } from '@/features/train/favorites/FavoriteStar'
import { FollowControl } from '@/features/train/programs/FollowControl'
import { ProgramContent } from './ProgramContent'
import { useContentName } from '@/hooks/useContentName'

/**
 * `/utforska/:programId` — ONE public program, read-only (`ProgramContent`): its days → workouts →
 * prescriptions → exercises, then its rating and reviews. "Följ" copies it into your own space
 * (or starts it, when it is your own); "Följer" opens the plan; the star beside it saves the program
 * for later. The back link returns to Program.
 */
export function ExploreProgramPage() {
  const names = useContentName()
  const { t } = useTranslation(['explore', 'common'])
  const { programId } = useParams<{ programId: string }>()
  const detail = useExploreProgram(programId)
  const space = useMySpace()
  const back = space ? `/o/${space.id}/train/programs` : '/'

  if (detail.isLoading) {
    return (
      <PageColumn column="narrow">
        <p className="mt-8 font-mono text-[0.85rem] uppercase tracking-[0.04em] text-faint">{t('common:loading')}</p>
      </PageColumn>
    )
  }
  if (!detail.data) {
    return (
      <PageColumn column="narrow">
        <div className="mt-8">
          <EmptyState text={t('explore:detail.notFound')} action={<Link to={back} className={buttonClass({ variant: 'ghost' })}>{t('explore:detail.back')}</Link>} />
        </div>
      </PageColumn>
    )
  }
  const p = detail.data
  return (
    <PageColumn column="narrow">
      <ProgramContent
        program={p}
        back={{ to: back, label: t('explore:detail.back') }}
        reviewsProgramId={p.id}
        actions={(
          <>
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1"><FollowControl spaceId={space?.id} target={{ kind: 'public', programId: p.id, creatorOrgId: p.creator.org_id }} name={names.program(p)} wide /></div>
              {space ? <span className="-mr-2.5 pt-1"><ProgramStar orgId={space.id} programId={p.id} /></span> : null}
            </div>
            <p className="mt-2 text-[0.85rem] leading-[1.6] text-muted">{t('explore:detail.followLead')}</p>
          </>
        )}
      />
    </PageColumn>
  )
}
