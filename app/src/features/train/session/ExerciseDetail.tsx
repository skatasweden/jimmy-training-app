import { useTranslation } from 'react-i18next'
import { useExercise, useExerciseMediaUrls } from '@/hooks/useExercises'

/**
 * How to perform the exercise — read LIVE from the catalog (description, external video link,
 * uploaded image/video via the signed-URL endpoint). The snapshot froze the prescription, not the
 * cues (spec D5). A soft-deleted exercise answers 404 → nothing but the name is shown.
 */
export function ExerciseDetail({ orgId, exerciseId }: { orgId: string; exerciseId: string }) {
  const { t } = useTranslation('sessions')
  const ex = useExercise(orgId, exerciseId)
  const hasMedia = !!(ex.data?.media.image || ex.data?.media.video)
  const urls = useExerciseMediaUrls(orgId, exerciseId, hasMedia)
  if (ex.isLoading) return <p className="text-[0.9rem] text-muted">{t('detail.loading')}</p>
  if (!ex.data) return null
  const e = ex.data
  return (
    <div className="space-y-4" data-testid="exercise-detail">
      {urls.data?.video ? (
        // The clip in its own shape (the demo clips are 4:5, some wider): looped and muted like a
        // demo, the image as its poster, never taller than most of the screen.
        <video src={urls.data.video} poster={urls.data.image ?? undefined} autoPlay muted loop controls playsInline preload="metadata" className="mx-auto block max-h-[60vh] w-full rounded bg-ink object-contain" />
      ) : urls.data?.image ? (
        <img src={urls.data.image} alt="" className="w-full rounded object-cover" />
      ) : null}
      {e.description ? <p className="text-[0.95rem] leading-[1.6] text-ink whitespace-pre-line">{e.description}</p> : <p className="text-[0.9rem] text-muted">{t('detail.noDescription')}</p>}
      {e.video_url ? (
        <a href={e.video_url} target="_blank" rel="noopener noreferrer" className="link-arrow inline-flex min-h-[44px] items-center">{t('detail.video')}</a>
      ) : null}
    </div>
  )
}
