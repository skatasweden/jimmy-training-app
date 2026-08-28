import { useTranslation } from 'react-i18next'
import type { AutosaveStatus } from '@/hooks/useAutosave'

/**
 * The autosave status chip — replaces the editors' "Spara" button (spec 2026-08-28, decision D1).
 * Quiet muted text for the normal states; the failure states get role="alert" and a retry action.
 */
export function SaveStatusChip({ status, onRetry }: { status: AutosaveStatus; onRetry: () => void }) {
  const { t } = useTranslation('common')
  if (status === 'error' || status === 'offline') {
    return (
      <span role="alert" className="inline-flex items-center gap-2 text-[0.85rem] text-danger">
        {t(status === 'offline' ? 'autosave.offline' : 'autosave.error')}
        <button type="button" onClick={onRetry} className="underline underline-offset-2">{t('autosave.retry')}</button>
      </span>
    )
  }
  const text = status === 'saving' ? t('autosave.saving') : status === 'invalid' ? t('autosave.invalid') : t('autosave.saved')
  return <span aria-live="polite" className="text-[0.85rem] text-muted">{text}</span>
}
