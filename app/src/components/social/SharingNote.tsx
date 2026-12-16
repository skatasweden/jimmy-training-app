import { useTranslation } from 'react-i18next'
import { SHARING_ITEMS, useProfile } from '@/hooks/useProfile'

/**
 * One line under Acceptera: what this follower will see by the current sharing ("Vad du delar"
 * on Kontoinställningar) — the posts always, plus each item shared with followers or everybody —
 * and that their AI can read the same. Nothing while the profile is loading.
 */
export function SharingNote({ name, className = '' }: { name: string; className?: string }) {
  const { t, i18n } = useTranslation('social')
  const profile = useProfile()
  const sharing = profile.data?.sharing
  if (!sharing) return null
  const items = [t('notifications.sees.posts'), ...SHARING_ITEMS.filter((i) => sharing[i] !== 'private').map((i) => t(`notifications.sees.${i}`))]
  const list = new Intl.ListFormat(i18n.language, { style: 'long', type: 'conjunction' }).format(items)
  return (
    <p className={`text-[0.85rem] leading-[1.5] text-muted ${className}`} data-testid="sharing-note">
      {t('notifications.seesWith', { name, items: list })}
    </p>
  )
}
