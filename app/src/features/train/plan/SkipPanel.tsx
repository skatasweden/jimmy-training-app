import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { ChipGroup } from '@/components/ui/ChipGroup'

const REASONS = ['sjuk', 'ont', 'ingentid', 'annat'] as const
type Reason = (typeof REASONS)[number]

/**
 * The inline skip confirm (spec §4.1): optional one-line reason as chips + 2-col Avbryt / Hoppa
 * över. An inline panel — never an overlay. The stored note is the rendered Swedish text.
 */
export function SkipPanel({ pending, onCancel, onSkip }: { pending: boolean; onCancel: () => void; onSkip: (reason: string | null) => void }) {
  const { t } = useTranslation(['assignments', 'common'])
  const [reason, setReason] = useState<Reason | null>(null)
  return (
    <div className="rounded border border-line p-4 space-y-4 animate-fade-up" data-testid="skip-panel">
      <p className="eyebrow eyebrow--faint">{t('assignments:queue.skipReasonLabel')}</p>
      <ChipGroup options={REASONS} value={reason} onChange={setReason} label={t('assignments:queue.skipReasonLabel')} render={(r) => t(`assignments:queue.skipReasons.${r}`)} />
      <div className="grid grid-cols-2 gap-3">
        <Button type="button" variant="ghost" size="athlete" onClick={onCancel}>{t('common:actions.cancel')}</Button>
        <Button type="button" size="athlete" onClick={() => onSkip(reason ? t(`assignments:queue.skipReasons.${reason}`) : null)} loading={pending}>{t('assignments:queue.skip')}</Button>
      </div>
    </div>
  )
}
