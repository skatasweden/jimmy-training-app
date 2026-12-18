import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SoftCard } from '@/components/soft/SoftCard'
import { PRIMARY, QUIET } from '@/components/soft/soft'
import type { ProgramEditor } from './useProgramEditor'

/**
 * "Dela offentligt": publish / unpublish with its own confirm and its own error (the 400
 * empty_program answer is shown here) — never through the autosave. The phone's card under the
 * program, the studio's middle on its own view.
 */
export function ProgramShare({ editor }: { editor: ProgramEditor }) {
  const { t } = useTranslation(['programs', 'common'])
  const [confirm, setConfirm] = useState(false)
  const { program, shareBusy, shareError } = editor
  return (
    <SoftCard className="space-y-4">
      {program.visibility === 'public' ? (
        <>
          <p className="text-[0.95rem] leading-[1.6] text-muted">{t('programs:share.publicState')}</p>
          <button type="button" className={`${QUIET} w-full`} onClick={() => void editor.onShare('private')} disabled={shareBusy}>{t('programs:share.unpublish')}</button>
        </>
      ) : confirm ? (
        <>
          <p className="text-[0.95rem] leading-[1.6] text-muted">{t('programs:share.confirmText')}</p>
          <button type="button" className={PRIMARY} onClick={() => void editor.onShare('public').then((ok) => { if (ok) setConfirm(false) })} disabled={shareBusy}>{t('programs:share.confirm')}</button>
          <button type="button" className={`${QUIET} w-full`} onClick={() => setConfirm(false)}>{t('common:actions.cancel')}</button>
        </>
      ) : (
        <button type="button" className={`${QUIET} w-full`} onClick={() => setConfirm(true)}>{t('programs:share.publish')}</button>
      )}
      {shareError ? <p role="alert" className="text-[0.9rem] text-danger">{shareError}</p> : null}
    </SoftCard>
  )
}
