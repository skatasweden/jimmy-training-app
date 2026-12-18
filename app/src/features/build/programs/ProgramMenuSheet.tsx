import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Sheet } from '@/components/ui/Sheet'
import { DANGER_SMALL, QUIET, QUIET_SMALL } from '@/components/soft/soft'
import type { ProgramEditor } from './useProgramEditor'

/**
 * The program's ⋯ menu: Duplicera / Ta bort with an inline confirm (never a second dialog).
 * THE `Sheet`, shared by the phone editor and the desktop studio.
 */
export function ProgramMenuSheet({ editor, label, onClose }: { editor: ProgramEditor; label: string; onClose: () => void }) {
  const { t } = useTranslation(['programs', 'common'])
  const [confirming, setConfirming] = useState(false)

  async function onDelete() {
    if (!(await editor.onDelete())) setConfirming(false)
  }

  return (
    <Sheet label={label} closeLabel={t('common:actions.close')} onClose={() => { setConfirming(false); onClose() }}>
      <div className="mt-4 space-y-2" data-testid="editor-menu-sheet">
        {confirming ? (
          <div className="space-y-4 rounded-control bg-surface p-4">
            <p className="text-[0.95rem] leading-[1.6] text-ink">{t('programs:editor.deleteConfirm', { name: editor.program.name })}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={DANGER_SMALL} onClick={() => void onDelete()} disabled={editor.deleting}>{t('programs:editor.delete')}</button>
              <button type="button" className={QUIET_SMALL} onClick={() => setConfirming(false)}>{t('common:actions.cancel')}</button>
            </div>
          </div>
        ) : (
          <>
            <button type="button" className={`${QUIET} w-full`} onClick={() => { onClose(); void editor.onDuplicate() }} disabled={editor.duplicating}>{t('programs:editor.duplicate')}</button>
            <button type="button" className={`${QUIET} w-full text-danger`} onClick={() => setConfirming(true)}>{t('programs:editor.delete')}</button>
          </>
        )}
      </div>
    </Sheet>
  )
}
