import { useTranslation } from 'react-i18next'
import { MediaSlot } from '@/components/media/MediaSlot'
import { SoftCard } from '@/components/soft/SoftCard'
import type { Workout } from '@/hooks/useWorkouts'
import { WorkoutMetaFields } from './WorkoutForm'
import type { WorkoutEditor } from './useWorkoutEditor'

/** "Om passet": the meta fields and the cover — the phone's card under the rows, the studio's middle on its own tab. */
export function WorkoutAbout({ editor, workout }: { editor: WorkoutEditor; workout: Workout }) {
  const { t } = useTranslation('common')
  return (
    <SoftCard className="space-y-8">
      <WorkoutMetaFields values={editor.values} onChange={editor.onValues} error={editor.error} />
      <div className="space-y-3">
        <p className="text-[0.95rem] font-medium text-ink">{t('common:media.coverSection')}</p>
        <MediaSlot
          kind="image"
          current={workout.cover}
          url={workout.cover_url}
          busy={editor.cover.busy}
          label={t('common:media.cover')}
          hint={t('common:media.coverHint')}
          inputId="workoutCover"
          onUpload={editor.cover.upload}
          onRemove={editor.cover.remove}
        />
      </div>
    </SoftCard>
  )
}
