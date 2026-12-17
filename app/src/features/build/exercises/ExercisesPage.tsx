import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useActiveOrg } from '@/lib/org-context'
import { useOrgHref } from '@/lib/org-href'
import { START_SMALL } from '@/components/soft/soft'
import { PlusIcon } from '@/features/train/session/icons'
import { BuildTop } from '../ui'
import { ExerciseGallery } from './ExerciseGallery'

/**
 * `/o/:orgId/train/build/exercises` — the shared exercise list as a gallery (Erik 2026-12-17:
 * "extremt mycket snyggare, som ett galleri som man kan filtrera enkelt"). Everybody's exercises;
 * a tile opens one; when the one you look for is missing, the last tile creates it.
 */
export function ExercisesPage() {
  const { t } = useTranslation(['exercises', 'build'])
  const { orgId } = useActiveOrg()
  const href = useOrgHref()
  return (
    <>
      <BuildTop
        back="/train/build"
        title={t('exercises:list.title')}
        lead={t('exercises:list.sharedLead')}
        action={<Link to={href('/train/build/exercises/new')} className={START_SMALL}><PlusIcon size={16} />{t('build:new')}</Link>}
      />
      <ExerciseGallery orgId={orgId} mode="browse" />
    </>
  )
}
