import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { ChipGroup } from '@/components/ui/ChipGroup'
import { Input } from '@/components/ui/Input'

const REASONS = ['annat', 'sjuk', 'ont', 'ingentid'] as const
type Reason = (typeof REASONS)[number]

/** The server keeps at most 280 characters (`SKIP_NOTE_MAX`): the longest reason + " – " + this. */
const COMMENT_MAX = 260

/**
 * The inline skip confirm (spec §4.1): a reason as chips — "Annat" chosen from the start, always
 * one chosen — an optional one-line comment, and 2-col Avbryt / Hoppa över. An inline panel —
 * never an overlay. The stored note is the rendered Swedish reason, plus " – comment" when one is
 * written ("Ont – knät"); Historik shows it.
 */
export function SkipPanel({ pending, onCancel, onSkip }: { pending: boolean; onCancel: () => void; onSkip: (reason: string | null) => void }) {
  const { t } = useTranslation(['assignments', 'common'])
  const [reason, setReason] = useState<Reason>('annat')
  const [comment, setComment] = useState('')
  const note = () => {
    const label = t(`assignments:queue.skipReasons.${reason}`)
    const c = comment.trim()
    return c ? `${label} – ${c}` : label
  }
  return (
    <div className="space-y-4 rounded-control bg-paper-2/70 p-4" data-testid="skip-panel">
      <p className="eyebrow eyebrow--faint">{t('assignments:queue.skipReasonLabel')}</p>
      <ChipGroup options={REASONS} value={reason} onChange={(r) => { if (r) setReason(r) }} allowEmpty={false} label={t('assignments:queue.skipReasonLabel')} render={(r) => t(`assignments:queue.skipReasons.${r}`)} />
      <Input
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        maxLength={COMMENT_MAX}
        placeholder={t('assignments:queue.skipCommentPlaceholder')}
        aria-label={t('assignments:queue.skipCommentPlaceholder')}
        data-testid="skip-comment"
      />
      <div className="grid grid-cols-2 gap-3">
        <Button type="button" variant="ghost" size="athlete" onClick={onCancel}>{t('common:actions.cancel')}</Button>
        <Button type="button" size="athlete" onClick={() => onSkip(note())} loading={pending}>{t('assignments:queue.skip')}</Button>
      </div>
    </div>
  )
}
