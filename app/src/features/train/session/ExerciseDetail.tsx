import { useTranslation } from 'react-i18next'
import { useExercise } from '@/hooks/useExercises'
import { useOwnText } from '@/hooks/useOwnText'

/**
 * How to perform the exercise in words — read LIVE from the catalog (description, external video
 * link); its film is on the card (Clip.tsx). The snapshot froze the prescription, not the cues (spec
 * D5). A soft-deleted exercise answers 404 → nothing is shown.
 */
export function ExerciseDetail({ orgId, exerciseId }: { orgId: string; exerciseId: string }) {
  const { t } = useTranslation('sessions')
  const own = useOwnText()
  const ex = useExercise(orgId, exerciseId)
  if (ex.isLoading) return <p className="text-[0.9rem] text-muted">{t('detail.loading')}</p>
  if (!ex.data) return null
  const e = ex.data
  return (
    <div className="space-y-2" data-testid="exercise-detail">
      {e.description ? <p className="whitespace-pre-line text-[0.95rem] leading-[1.6] text-ink">{own.description(e.description, e.translations)}</p> : <p className="text-[0.9rem] text-muted">{t('detail.noDescription')}</p>}
      {e.video_url ? (
        <a href={e.video_url} target="_blank" rel="noopener noreferrer" className="link-arrow inline-flex min-h-[44px] items-center">{t('detail.video')}</a>
      ) : null}
    </div>
  )
}
