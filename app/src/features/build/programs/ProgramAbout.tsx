import { useTranslation } from 'react-i18next'
import { MediaSlot } from '@/components/media/MediaSlot'
import { SoftCard } from '@/components/soft/SoftCard'
import { ProgramMetaFields } from './ProgramForm'
import type { ProgramEditor } from './useProgramEditor'

/** "Om programmet": the meta fields and the cover — the phone's card under the days, the studio's middle on its own view. */
export function ProgramAbout({ editor }: { editor: ProgramEditor }) {
  const { t } = useTranslation('common')
  const { program } = editor
  return (
    <SoftCard className="space-y-8">
      <ProgramMetaFields values={editor.values} onChange={editor.onValues} error={editor.error} modeLocked={editor.modeLocked} categorySuggestions={editor.categorySuggestions} />
      <div className="space-y-3">
        <p className="text-[0.95rem] font-medium text-ink">{t('common:media.coverSection')}</p>
        <MediaSlot
          kind="image"
          current={program.cover}
          url={program.cover_url}
          busy={editor.cover.busy}
          label={t('common:media.cover')}
          hint={t('common:media.coverHint')}
          inputId="programCover"
          onUpload={editor.cover.upload}
          onRemove={editor.cover.remove}
        />
      </div>
    </SoftCard>
  )
}
