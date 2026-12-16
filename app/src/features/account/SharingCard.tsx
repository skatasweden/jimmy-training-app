import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiErrorText } from '@/lib/api-errors'
import { SHARING_ITEMS, SHARING_LEVELS, useProfile, useUpdateProfile, type SharingItem, type SharingLevel } from '@/hooks/useProfile'
import { Card } from '@/components/ui/Card'
import { Segmented } from '@/components/ui/Segmented'

/**
 * "Vad du delar" (the owner's list 2026-12-16 §7): body weight, abilities, statistics and sessions,
 * each Bara jag / Följare / Alla — saved at once. Whoever can see something can also let their AI
 * read it, so the card says so. What is not shared looks as if it was never entered.
 */
export function SharingCard() {
  const { t } = useTranslation('account')
  const profile = useProfile()
  const update = useUpdateProfile()
  const [error, setError] = useState<string | null>(null)
  const sharing = profile.data?.sharing

  async function set(item: SharingItem, level: SharingLevel) {
    setError(null)
    try { await update.mutateAsync({ sharing: { [item]: level } }) } catch (err) { setError(apiErrorText(err)) }
  }

  return (
    <Card data-testid="sharing-card" className="max-sm:px-4">
      <h2 className="text-[clamp(1.35rem,1.15rem+0.8vw,1.75rem)] leading-[1.1] mb-3">{t('sharing.title')}</h2>
      <p className="text-[0.95rem] leading-[1.65] text-muted">{t('sharing.lead')}</p>
      <p className="mt-2 text-[0.95rem] leading-[1.65] text-muted">{t('sharing.ai')}</p>
      {sharing ? (
        <ul className="m-0 mt-5 list-none divide-y divide-line-soft border-t border-line p-0">
          {SHARING_ITEMS.map((item) => (
            <li key={item} className="py-4" data-testid={`sharing-${item}`}>
              <p className="text-[0.98rem] font-medium text-ink">{t(`sharing.items.${item}.label`)}</p>
              <p className="mb-3 mt-0.5 text-[0.85rem] leading-[1.5] text-muted">{t(`sharing.items.${item}.hint`)}</p>
              <Segmented<SharingLevel>
                size="lg" options={SHARING_LEVELS} value={sharing[item]} disabled={update.isPending}
                onChange={(level) => { if (level !== sharing[item]) void set(item, level) }}
                label={t(`sharing.items.${item}.label`)} render={(l) => t(`sharing.levels.${l}`)}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-[0.85rem] text-danger">{error}</p> : null}
    </Card>
  )
}
